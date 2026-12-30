"""Public catalog checks work without the private game snapshot or a browser."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import unittest

from lineup_lab import export_experiment as exp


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
            generated = exp.export(db, exp.DEFAULT_MASTER)
            self.assertEqual(self.entries, generated["entries"])
            n = db.execute("SELECT COUNT(*) FROM roster WHERE style_name IS NOT NULL").fetchone()[0]
            self.assertEqual(n, len(self.by_id))
            for gid, source in db.execute("SELECT id,passive_source FROM roster WHERE style_name IS NOT NULL AND passive IS NOT NULL"):
                skill = json.loads(source)
                args = [a for a in self.by_id[gid]["args"] if not a.get("damage")]
                self.assertEqual(args, exp.parameters(skill))


if __name__ == "__main__":
    unittest.main()
