"""Public catalog checks work without the private game snapshot or a browser."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import unittest

from lineup_lab import export_experiment as exp
from lineup_lab import balance


def read_constant(path, name):
    raw = Path(path).read_text(encoding="utf-8").split(f"const {name}=", 1)[1]
    return json.JSONDecoder().raw_decode(raw)[0]


class ExperimentCatalog(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = read_constant(exp.OUTPUT, "RoleValues")
        cls.entries = cls.catalog["entries"]
        cls.by_id = {g["id"]: g for e in cls.entries for g in e["growth"]}

    def test_complete_and_consistent_with_workbench(self):
        roles = read_constant(exp.OUTPUT.with_name("roster.js"), "RoleCatalog")
        ref = {(r["id"], s["id"]): s["unlocks"] for r in roles for s in r["styles"]}
        self.assertEqual([(e["role"], e["style"]) for e in self.entries], list(ref))
        self.assertEqual(len(self.by_id), sum(len(e["growth"]) for e in self.entries))
        digest = hashlib.sha256(exp.compact(self.entries).encode()).hexdigest()
        self.assertEqual(self.catalog["version"], digest)
        for entry in self.entries:
            key, rows = (entry["role"], entry["style"]), entry["growth"]
            self.assertEqual(ref[key], [[g["will"], g["name"]] for g in rows if g["skill"]])
            self.assertEqual({1, 2}, {g["level"] for g in rows if g["kind"] == "ultimate"})
            hits = []
            for g in rows:
                self.assertIn(g["kind"], ("growth", "skill", "ultimate"))
                self.assertEqual(g["kind"] == "growth", not g["skill"])
                self.assertGreaterEqual(g["will"], 0)
                self.assertGreaterEqual(g["interval"], 0)
                for n in g["nums"]:
                    self.assertEqual(n["name"], exp.STATS[n["type"]])
                self.assertEqual(len(g["args"]), len({a["key"] for a in g["args"]}))
                labels = []
                for a in g["args"]:
                    self.assertRegex(a["name"], r"[\u4e00-\u9fff]|^P?Atk")
                    if a.get("bool"):
                        self.assertIn(a["value"], (0, 1))
                    if a["integer"]:
                        self.assertIs(type(a["value"]), int)
                    if a.get("damage"):
                        self.assertEqual(1, g["level"])
                        hits.append(a["key"])
                        labels.append(a["name"])
                self.assertEqual(len(labels), len(set(labels)))
            self.assertEqual(len(hits), len(set(hits)))

    def test_growth_including_mixed_and_team_bonuses(self):
        pressure = self.by_id[990003002]
        self.assertEqual((pressure["will"], pressure["interval"], pressure["others"]), (30, 10, False))
        self.assertEqual(pressure["nums"], [dict(type=7, name="抗压", value=15)])
        mixed = self.by_id[990006017]
        self.assertEqual(mixed["kind"], "skill")
        self.assertEqual(mixed["nums"], [dict(type=1, name="闪避", value=75)])
        self.assertTrue(any(g["interval"] == 20 and g["others"] for g in self.by_id.values()))

    def test_explicit_arguments_and_action_damage_are_distinct(self):
        def fields(gid):
            return {a["key"]: a["value"] for a in self.by_id[gid]["args"]}

        # In this snapshot the descriptive text mentions 25%, but the skill
        # argument overrides that value. Do not parse prose into rewards.
        self.assertEqual(fields(990003006)["fpDmgTeamChance"], 0.1)
        self.assertEqual(fields(990003001)["nSmallStarInitCnt"], 4)
        self.assertEqual(self.by_id[990003005]["kind"], "ultimate")
        volley = fields(990003005)
        self.assertAlmostEqual(sum(volley[f"damage.{i}"] for i in range(900038018, 900038030)), 18.06)
        # The same hit has a style override; both actions use the same key.
        self.assertEqual(fields(990005005)["damage.900050801"], 2.84)
        self.assertEqual(fields(990005025)["damage.900050801"], 2.5)
        repeated = fields(990010005)
        self.assertEqual((repeated["fpGainPerCnt"], repeated["fpGainPerCnt#2"]), (1, 0))

    def test_balance_notices_and_playable_styles(self):
        self.assertEqual(len(self.entries), 24)
        self.assertEqual(len(self.by_id), 480)
        self.assertFalse(any(e["role"] in balance.UNAVAILABLE for e in self.entries))
        self.assertEqual(balance.LABEL, self.catalog["label"])

        def args(i):
            return {a["key"]: a["value"] for a in self.by_id[990000000+i]["args"]}

        for i in (8007, 8012):
            self.assertEqual(args(i)["fpGainCnt"], 2)
        self.assertNotIn("fpExtraGainCnt", args(8007))
        self.assertEqual(args(8012)["fpExtraGainCnt"], 3)
        for i in (8025, 8031):
            self.assertEqual(args(i)["fpThCnt"], 5)
        for i in (13003, 13009):
            self.assertEqual(args(i)["MissCount"], 5)
        self.assertEqual(args(13001)["CrushAdd"], 0.004)
        self.assertEqual(args(13012)["fpLeopardReduction"], 0.004)
        self.assertNotIn("fpLeopardReduction", args(13007))
        self.assertEqual(args(13012)["GuardPct"], 0.3)
        for i in (13027, 13032):
            self.assertEqual(args(i)["fpThCnt"], 6)
        self.assertEqual(args(13027)["damage.900138024"], 2)
        self.assertEqual(args(13025)["fpThCnt"], 8)

        for i, extra in ((11025, 0.45), (11031, 0.65)):
            self.assertEqual(args(i)["fpAoyiRate"], 9.5)
            self.assertEqual(args(i)["fpManaBasePct"], 950)
            self.assertEqual(args(i)["fpDmgPerBlack"], extra)
            hits = [a for a in self.by_id[990000000+i]["args"] if a.get("singleHit") or a.get("damage")]
            self.assertEqual([a["value"] for a in hits], [9.5])
        self.assertEqual((args(9021)["nPillarBlock"], args(9021)["nGloomBlock"]), (250, -25))
        self.assertFalse({"fpGuardAddPct", "fpGuardReducePct"} & args(9021).keys())
        for i in (9027, 9032):
            self.assertEqual(args(i)["fpGuardHealRatio"], 0.08)
            self.assertNotIn("fpGuardAddMaxRatio", args(i))
        self.assertEqual(args(9026)["fpGuardAddMaxRatio"], 0.015)
        for i, ap in ((9005, 1), (9011, 2)):
            self.assertEqual((args(i)["fpAtkAddStkRatio"], args(i)["fpBaseHealRatio"]), (0.3, 0.3))
            self.assertEqual(args(i)["fpGainCnt"], ap)

    def test_action_pursuit_stack_cap_enhanced_support_and_breaks(self):
        def args(i):
            return {a["key"]: a["value"] for a in self.by_id[990000000+i]["args"]}

        for i in (10005, 10011):
            self.assertEqual((args(i)["nEatTh"], args(i)["fpEatChance"], args(i)["nEatLimit"]), (3, .5, 1))
        for i, trigger in ((10023, 3), (10029, 2)):
            self.assertEqual((args(i)["fpGainRatio"], args(i)["nGainStackCap"]), (.25, 2))
            self.assertEqual(args(i)["intTriggerCnt"], trigger)
        for i in (7003, 7009):
            self.assertEqual((args(i)["fpDashDamageRate"], args(i)["fpManaBasePct"]), (2, 200))
            self.assertFalse(any(k.startswith("damage.") for k in args(i)))
        self.assertEqual((args(9001)["fpMaxAddAmount"], args(9001)["nAllyBreakMana"]), (150, 20))
        self.assertEqual(args(9016), {"nEnemyBreakMana": 25})

    def test_previous_catalog_is_reproducible(self):
        old = read_constant(exp.OUTPUT, "RoleValuesLegacy")["recent"]
        entries = json.loads(exp.compact(self.entries))
        for e in entries:
            for g in e["growth"]:
                g["args"] = old["args"].get(str(g["id"]), g["args"])
        self.assertEqual(hashlib.sha256(exp.compact(entries).encode()).hexdigest(), old["version"])

    def test_unsupported_parameters_fail_closed(self):
        sample = dict(id=1, graph_id=dict(args=[{"$type": "future.BVector", "value": [1, 2]}]))
        with self.assertRaisesRegex(ValueError, "BVector"):
            exp.parameters(sample)

    @unittest.skipUnless((exp.DEFAULT_DB / "current.json").is_file() and
                         (exp.DEFAULT_MASTER / "Enums.json").is_file(), "需要本地快照")
    def test_reproducible_private_export(self):
        current = json.loads((exp.DEFAULT_DB / "current.json").read_bytes())
        db_path = exp.DEFAULT_DB / current["database"]
        if current["version"] != self.catalog["snapshot"]:
            self.skipTest("工作台与本地研究库版本不同")
        with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as db:
            history = {}
            generated = exp.export(db, exp.DEFAULT_MASTER, history=history)
            self.assertEqual(exp.script(generated, history), exp.OUTPUT.read_text(encoding="utf-8"))
            ids = {gid for gid, role in db.execute("SELECT id,role FROM roster WHERE style_name IS NOT NULL")
                   if role not in balance.UNAVAILABLE}
            self.assertEqual(ids, self.by_id.keys())
            for gid, source in db.execute("SELECT id,passive_source FROM roster WHERE style_name IS NOT NULL AND passive IS NOT NULL"):
                if gid not in ids:
                    continue
                skill = json.loads(source)
                raw = history.get("args", {}).get(gid, self.by_id[gid]["args"])
                args = [a for a in raw if not a.get("damage")]
                self.assertEqual(args, exp.parameters(skill))


if __name__ == "__main__":
    unittest.main()
