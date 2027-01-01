"""Public coverage and reference checks. Only regeneration needs the local DB."""
from contextlib import closing
import json
import sqlite3
import unittest

from lineup_lab import export_synergy as sy


class SkillIndexTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.values = sy.catalog()
        cls.rules = sy.read_rules()
        cls.js = sy.OUTPUT.read_text(encoding="utf-8")
        cls.data = json.JSONDecoder().raw_decode(cls.js.split("const SkillMechanics=", 1)[1])[0]
        cls.items = {int(k): v for k, v in cls.data["entries"].items()}

    def test_all_styles_levels_and_strategies(self):
        self.assertEqual(self.values["version"], self.data["version"])
        self.assertEqual(self.values["snapshot"], self.data["snapshot"])
        expected = set()
        for style in self.values["entries"]:
            rows = []
            for unlock in style["growth"]:
                key = unlock["id"]
                if not unlock["skill"]:
                    self.assertNotIn(key, self.items)
                    continue
                self.assertNotIn(key, expected)
                expected.add(key)
                item = self.items[key]
                rows.append(item)
                for name in ("id", "name", "level", "kind", "will", "skill"):
                    self.assertEqual(item[name], unlock[name], (key, name))
                for name in ("role", "style"):
                    self.assertEqual(item[name], style[name], (key, name))
                for name, value in self.rules[key].items():
                    self.assertEqual(value, item[name], (key, name))
                self.assertTrue(item["summary"] and item["source"]["graph"])
                self.assertEqual(item["status"], "partial" if item["notes"] else "indexed")
                if item["source"]["unresolved"] or not item["source"]["described"]:
                    self.assertEqual(item["status"], "partial")
            self.assertEqual(sum(r["strategy"] for r in rows), 1)
            self.assertEqual({r["level"] for r in rows if r["kind"] == "ultimate"}, {1, 2})
        self.assertEqual(expected, self.items.keys())
        self.assertEqual(expected, self.rules.keys())
        self.assertEqual(sy.script(self.data), self.js)

    def test_only_key_references_and_known_stats(self):
        for e in self.values["entries"]:
            for g in e["growth"]:
                if not g["skill"]:
                    continue
                row = self.items[g["id"]]
                args = {a["key"] for a in g["args"] if not a.get("damage")}
                graph = set(row["source"]["variables"])
                notice = sy.NOTICE_PARAMS.get(g["id"]-sy.OFFSET, set())
                for field in sy.PARAMETERS:
                    self.assertLessEqual(set(row[field]), args)
                    self.assertLessEqual(set(row[field]), graph | notice | {"maxCharge", "costCharge"})
                for field in ("attributes", "enemyAttributes", "affected", "strategies"):
                    self.assertLessEqual(set(row[field]), set(sy.STATS))
                for key in row["tokenIds"]:
                    token = self.data["tokens"][str(key)]
                    self.assertIn(token["name"].split("·")[0], row["resources"])
        # These parameters are declared in the original table but not wired
        # to the graph. Do not expose them as active trigger inputs.
        self.assertEqual(self.items[990004023]["probabilities"], ["fpCounterChance"])
        self.assertNotIn("fpDodgeStep", self.items[990008026]["thresholds"])
        self.assertEqual(self.items[990005001]["thresholds"], ["EvadePerStack"])

    def test_target_and_branch_identity(self):
        current, upgraded = self.items[990003027], self.items[990003032]
        self.assertEqual(current["skill"], upgraded["skill"])
        self.assertEqual(current["enemyAttributes"], ["格挡"])
        self.assertEqual(current["attributes"], [])
        self.assertEqual(current["probabilities"], ["fpFollowupChance"])
        self.assertEqual(upgraded["probabilities"], ["fpExtraTriggerRate"])
        self.assertNotIn("最高", current["summary"])
        self.assertIn("最高", upgraded["summary"])
        self.assertEqual(self.items[990004027]["attributes"], ["破招"])
        self.assertEqual(self.items[990004027]["enemyAttributes"], ["格挡"])
        self.assertEqual(self.items[990004023]["source"]["eventTags"], [33])
        self.assertEqual(self.items[990006003]["source"]["attrChecks"],
                         [dict(enemyAttr=0, mineAttr=2, op=3, target=0)])
        # These graph IDs are deliberately crossed in the published snapshot.
        self.assertEqual(self.items[990010026]["source"]["graph"], 990010033)
        self.assertEqual(self.items[990010033]["source"]["graph"], 990010026)

    def test_notice_conditions_and_sources(self):
        for i in (990010005, 990010011):
            self.assertIn("出手", self.items[i]["events"])
            self.assertEqual(self.items[i]["probabilities"], ["fpEatChance"])
            self.assertNotIn("fpEatChance", self.items[i]["source"]["variables"])
        for i in (990010023, 990010029):
            self.assertIn("nGainStackCap", self.items[i]["limits"])
            self.assertEqual(set(self.items[i]["affected"]), set(sy.STATS))
        for i in (990010027, 990010032):
            self.assertEqual(self.items[i]["events"], ["抗压耗尽"])
            self.assertEqual(self.items[i]["effects"][:3], ["吐出队友", "释放反击", "该队友登场"])
        self.assertEqual(self.items[990009016]["limits"], [])
        self.assertEqual(self.items[990009016]["events"], ["破防"])

    def test_style_specific_resources_and_caps(self):
        self.assertEqual(self.items[990011001]["tokenIds"], [11001, 11002])
        self.assertEqual(self.items[990011021]["tokenIds"], [11003, 11004])
        self.assertEqual(self.items[990005001]["tokenIds"], [5001])
        self.assertEqual(self.items[990005021]["tokenIds"], [5002])
        tokens = self.data["tokens"]
        self.assertEqual(tokens["5001"]["states"]["0"], dict(cap=6, target="自身", values={"格挡": 40}))
        self.assertEqual(tokens["5002"]["states"]["0"], dict(cap=10, target="我方", values={"破招": 20}))
        self.assertEqual(tokens["10001"]["states"]["0"]["cap"], 15)
        self.assertEqual(tokens["10001"]["states"]["1"]["cap"], 40)

    @unittest.skipUnless((sy.DB_DIR / "current.json").is_file(), "需要本地角色快照")
    def test_regeneration_and_reject_incomplete_rules(self):
        current = json.loads((sy.DB_DIR / "current.json").read_bytes())
        if self.values["snapshot"] != current["version"]:
            self.skipTest("工作台与本地角色快照版本不同")
        path = sy.DB_DIR / current["database"]
        self.assertEqual(sy.script(sy.generate(path)), self.js)
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            with self.assertRaisesRegex(ValueError, "不匹配"):
                sy.export(db, self.values, {})
            with self.assertRaisesRegex(ValueError, "不一致"):
                sy.export(db, dict(self.values, snapshot="outdated"), self.rules)


if __name__ == "__main__":
    unittest.main()
