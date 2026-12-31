"""规则复算与私有快照交叉检查。"""
import json
from pathlib import Path
import unittest

from lineup_lab.battle_damage import Recipient, demo, final_value, opening_hp, per_hit, single_hit
from lineup_lab.battle_fp import ONE


class BattleDamage(unittest.TestCase):
    def test_opening_fans(self):
        self.assertEqual(opening_hp(700, 1000), 1000)
        self.assertEqual(opening_hp(700, 1000, 1000), 1000)
        self.assertEqual(opening_hp(700, 1000, 0), 1045)
        self.assertEqual(opening_hp(700, 0, 1000), 955)
        self.assertEqual(opening_hp(700, 8_000_000, -4), opening_hp(700, 5_000_000, 0))

    def test_numeric_order_and_lookup(self):
        self.assertEqual(final_value(80, add=20, pct=.25, final_add=5, final_pct=.5), 195)
        self.assertEqual(final_value(.875, upper=.75), .75)
        rows = [dict(Id=101, Style=0, Damage=5, DmgCnt=7),
                dict(Id=101, Style=2, Damage=6, DmgCnt=7),
                dict(Id=102, Style=0, Damage=0, DmgCnt=0)]
        self.assertEqual(per_hit(rows, 101, 1), round(5*ONE/7)/ONE)
        self.assertEqual(per_hit(rows, 0, 2, config_id=101), round(6*ONE/7)/ONE)
        for key in (0, -1, 102, 999):
            with self.assertRaises(ValueError):
                per_hit(rows, key, 0)

    def test_six_outcomes(self):
        cases = {r["result"]: r for r in demo()["cases"]}
        self.assertEqual(cases["闪避"]["path"], "dodge")
        self.assertEqual(cases["格挡"]["path"], "deal")
        for outcome, hp in (("普通", 30), ("直伤", 30), ("会心", 67.5),
                            ("破招", 67.5), ("格挡", 0), ("闪避", 0)):
            self.assertEqual(cases[outcome]["hp_loss"], hp)
            self.assertEqual(cases[outcome]["guard_loss"], [60 if hp else 0])
        self.assertEqual(cases["格挡"]["guard_input"], 0)
        self.assertEqual(cases["破招"]["hp_input"], 50)

    def test_modifier_order_crit_and_chase(self):
        a = {9: 80, 34: 1.25, 27: .25, 163: 10, 231: .5, 233: .25, 102: .25, 103: .5}
        args = dict(other={161: .75, 162: 5, 230: .25}, team_bonus=.25, result="会心")
        with self.assertRaisesRegex(ValueError, "上限待核"):
            single_hit(a, Recipient(500), 500, **args)
        # (100 × (1 + .25 + .25 − .5 + .25) + 10 − 5) × 1.5 × 1.25
        r = single_hit(a, Recipient(500), 500, chase=True, reduction_cap=.5, **args)
        self.assertEqual(r["formula"], 243.75)
        r = single_hit(a, Recipient(500), 500, main=False, other_main=False,
                       main_hp_reduction=0, reduction_cap=.5, **args)
        self.assertEqual(r["formula"], 270)

    def test_crush_substitutes_direct_channel(self):
        a = {9: 100, 34: 1, 122: .125, 234: .5, 232: .25}
        self.assertEqual(single_hit(a, Recipient(500), 500)["hp_loss"], 12.5)
        r = single_hit(a, Recipient(500), 500, result="破招")
        self.assertEqual(r["hp_loss"], 62.5)
        self.assertEqual(r["guard_loss"], [125])

    def test_second_overflow_does_not_reapply_hp_bonus(self):
        a = {9: 100, 34: 1, 29: .5, 30: .25}
        # 第一次溢出 25×1.5×.75，第二次 20×.75。
        r = single_hit(a, Recipient(100), 1000, other={260: .25}, pre_guard=120)
        self.assertEqual(r["hp_loss"], 43.125)
        self.assertEqual(r["guard_loss"], [100])
        triggered = single_hit(a, Recipient(100), 1000, result="格挡", pre_hp=6)
        self.assertEqual(triggered["hp_loss"], 6)
        self.assertEqual(single_hit(a, Recipient(100), 1000, result="闪避", pre_hp=6)["hp_loss"], 0)

    def test_shares_and_steal(self):
        # 破招 50 + 主目标溢出 20 一起乘 1.5×.75，队友溢出 30 只乘 .75。
        r = single_hit({9: 100, 34: 1, 29: .5, 28: .25}, Recipient(30), 1000,
                       result="破招", other={260: .25}, shares=[Recipient(20)])
        self.assertEqual(r["guard_loss"], [30, 20])
        self.assertEqual(r["event_hp"], 78.75)
        self.assertEqual(r["hp_loss"], 101.25)
        self.assertEqual(r["hp_heal_request"], 78.75 * .25)
        self.assertEqual(r["guard_heal_request"], 7.5)
        r = single_hit({9: 100, 34: 1}, Recipient(100), 500, shares=[Recipient(100)], self_multi=.5)
        self.assertEqual(r["guard_loss"], [25, 50])

    def test_script_lock_differs_from_character_lock(self):
        a = {9: 100, 34: 1}
        r = single_hit(a, Recipient(60, reserve=10), 1000, result="破招")
        self.assertEqual(r["event_hp"], 90)
        self.assertEqual(r["hp_loss"], 50)
        self.assertEqual(r["guard_loss"], [50])
        r = single_hit(a, Recipient(60), 1000, result="破招", script_guard_lock=True)
        self.assertEqual(r["hp_loss"], 90)
        self.assertEqual(r["guard_loss"], [59])
        self.assertEqual(single_hit(a, Recipient(0, reserve=10), 1000)["hp_loss"], 100)

    def test_execute_threshold_and_hp_locks(self):
        opts = dict(execute=(200, .25, 90), other={260: 1})
        a = {9: 100, 34: 1}
        r = single_hit(a, Recipient(60), 50, script_hp_lock=True, **opts)
        self.assertEqual((r["path"], r["hp_request"], r["remaining_hp"]), ("execute", 90, 1))
        self.assertEqual(r["guard_loss"], [0])
        self.assertEqual(single_hit(a, Recipient(60), 50, hp_reserve=12, **opts)["remaining_hp"], 12)
        self.assertEqual(single_hit(a, Recipient(60), 51, **opts)["path"], "deal")

    def test_private_snapshot_when_available(self):
        root = Path(__file__).resolve().parents[1] / "local/battle-audit/MasterData"
        try:
            rows = json.loads((root / "Tables/skill_tbdamagedefine.json").read_bytes())
            stats = json.loads((root / "Tables/numeric_tbnumeric.json").read_bytes())
            enums = json.loads((root / "Enums.json").read_bytes())
        except (FileNotFoundError, PermissionError):
            self.skipTest("本地战斗快照不可读")
        self.assertEqual(len(rows), 3882)
        self.assertEqual(sum(r["DmgCnt"] == 0 for r in rows), 1)
        self.assertEqual(per_hit(rows, 90004001, 2), demo()["attacker"][34])
        self.assertAlmostEqual(per_hit(rows, 90004102, 2), 6/7)
        self.assertAlmostEqual(per_hit(rows, 90004102, 1), 5/7)
        num = {r["id"]: r for r in stats}
        self.assertEqual(num[234]["default"], .5)
        self.assertEqual(num[31]["max"], 9_999_999)
        for key in (27, 28, 29, 30, 102, 103, 122, 161, 162, 163, 230, 231, 232, 233, 260):
            self.assertEqual(num[key]["default"], 0)
        self.assertEqual(1035940587 * 1056997283 % 2**32, enums["cfg.numeric.ENumericId"]["DamageReduce"])
        self.assertEqual(0x663CB294 ^ 1715253903, enums["cfg.numeric.ENumericId"]["AtkMulti"])
        self.assertEqual(0x7FE0CA88 ^ 2145438343, enums["cfg.numeric.EExpression"]["AttackDamage"])


if __name__ == "__main__":
    unittest.main()
