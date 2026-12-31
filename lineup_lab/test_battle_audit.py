"""跨步骤核算和本地快照审计。"""
import json
import unittest

from lineup_lab.battle_audit import example, report
from lineup_lab.battle_snapshot import ROOT, clip_damage_id, verify


class AuditTests(unittest.TestCase):
    def test_single_event(self):
        sample = json.loads(json.dumps(report(), allow_nan=False))["example"]
        self.assertEqual([s["points"] for s in sample["opening"]["sides"]], [800, 400])
        self.assertEqual(sample["opening"]["opening_score"], [30, 0])
        states = [sample["resource"][key] for key in ("start", "ready", "after")]
        self.assertEqual([(s["ap"], s["pp"]) for s in states], [(2, 0), (1, 100), (1, 75)])
        self.assertEqual(sample["hit"]["result"], "会心")
        self.assertEqual(sample["damage"]["formula"], 150)
        self.assertEqual(sample["damage"]["guard_loss"], [60])
        self.assertEqual(sample["damage"]["remaining_hp"], 932.5)
        self.assertEqual(sample["points"], [30, 35])
        self.assertEqual(sample["settlement"]["winner"], 1)

    def test_score_is_independent_of_hp_loss(self):
        ordinary = example(rolls=(0.1,))
        self.assertEqual(ordinary["damage"]["hp_loss"], 30)
        self.assertEqual(ordinary["points"], [30, 0])
        self.assertEqual(ordinary["settlement"]["winner"], 0)
        high_guard = example(guard=200)
        self.assertEqual(high_guard["damage"]["hp_loss"], 0)
        self.assertEqual(high_guard["points"], [30, 35])

    def test_clip_only_overrides_masked_fields(self):
        base = {"serializedBaseSubSkill": {"__dmg_type": 111}}
        override = {"maskWords": [1 << 18], "values": {"__dmg_type": 0}}
        clip = {"serializedSubSkill": None, "serializedParamOverride": override}
        self.assertEqual(clip_damage_id(base, clip), (111, False))
        override["maskWords"] = [1 << 19]
        self.assertEqual(clip_damage_id(base, clip), (0, True))
        clip["serializedSubSkill"] = {"__dmg_type": 222}
        with self.assertRaises(ValueError):
            clip_damage_id(base, clip)

    @unittest.skipUnless((ROOT / "files.json").is_file(), "未提供本地快照索引")
    def test_snapshot(self):
        audit = verify()
        data = audit["timeline"]
        self.assertEqual((data["tracks"], data["overrides"], data["inherited"], data["disabled"]),
                         (733, 1948, 264, 42))
        self.assertEqual(data["missing_raw"], [900040607, 900040610])
        self.assertEqual(sum(map(len, data["missing_base_replacements"].values())), 25)
        self.assertEqual((data["positive_ids"], data["missing_effective"]), (1748, []))
        self.assertEqual(data["no_style_zero"], {i: [2] for i in range(900188107, 900188115)})
        self.assertEqual((data["default_by_actor"], data["keep_previous"]), (50, 0))
        self.assertEqual(sum(c["clips"] for c in data["default_candidates"] if c["styles"]), 38)
        self.assertEqual((len(audit["scenes"]["awards"]), audit["scenes"]["node_count"]), (24, 43))
        self.assertEqual((audit["growth"]["graphs"], len(audit["growth"]["unknown_nodes"])), (212, 5))
        sample = example(attack=audit["sample_attack"], average_pp=audit["average_pp"])
        self.assertEqual(sample["damage"], example()["damage"])
