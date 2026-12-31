"""5.1 四维判定的边界、状态、快照和算术回归。"""
import json
import unittest
from itertools import product
from pathlib import Path

from lineup_lab import battle_roll as roll
from lineup_lab.battle_fp import ONE, MAX_VALUE, div, fp, mul

EVEN = [400] * 4
ZERO = [0] * 4
MASTER = Path(__file__).resolve().parents[1] / "local" / "battle-audit" / "MasterData"


class FixedPointTest(unittest.TestCase):
    def test_conversion_and_multiplication(self):
        self.assertEqual(fp(400), 400 << 32)
        self.assertEqual(fp(1.5 / ONE), 1)
        self.assertEqual(fp(-1.5 / ONE), -1)
        self.assertEqual(mul(1, ONE // 2), 0)
        self.assertEqual(mul(-1, ONE // 2), -1)
        self.assertEqual(mul(fp(-2.5), fp(-0.25)), fp(0.625))

    def test_division_and_bounds(self):
        self.assertEqual(div(1, 7), 613566757)
        self.assertEqual(div(1, 2 * ONE), 1)
        self.assertEqual(div(-1, 2 * ONE), -1)
        self.assertEqual(div(1, -2 * ONE), -1)
        self.assertEqual(div(MAX_VALUE, ONE), MAX_VALUE)
        self.assertRaises(ZeroDivisionError, div, ONE, 0)
        self.assertRaises(OverflowError, div, MAX_VALUE, ONE // 2)
        self.assertRaises(OverflowError, mul, MAX_VALUE, 2 * ONE)
        for n in (True, 2**31, -(2**31), float("nan"), float("inf")):
            self.assertRaises(ValueError, fp, n)


class RollTest(unittest.TestCase):
    def test_snapshot(self):
        if not (MASTER / "Tables" / "constant_tbconstant.json").is_file():
            self.skipTest("无本地战斗快照")
        def load(path):
            return json.loads((MASTER / path).read_bytes())
        constants = load("Tables/constant_tbconstant.json")[0]
        self.assertEqual({k: v for k, v in constants.items() if k.startswith("RoundTable_")},
                         roll.CONSTANTS)
        nums = {row["id"]: row for row in load("Tables/numeric_tbnumeric.json")}
        self.assertEqual([nums[k]["default"] for k in (179, 182)], [5, 5])
        for k in (110, 112, 114, 116):
            self.assertEqual((nums[k]["min"], nums[k]["max"]), (0, 9_999_999))
        enum = load("Enums.json")["cfg.skill.EAttackResult"]
        self.assertEqual(list(roll.IDS.values()),
                         [enum[k] for k in ("Hit", "Dodge", "Block", "Focus", "Crush", "UnAvoid")])

    def test_numeric_final(self):
        self.assertEqual(roll.final_attribute(400, add=10, pct=.1, final_add=4, final_pct=.2), 546)
        self.assertEqual(roll.final_attribute(99.9999995), 100)
        self.assertEqual(roll.final_attribute(99.999998), 99)
        self.assertEqual(roll.final_attribute(99.9999999, maximum=99.9999999), 99)
        self.assertEqual(roll.final_attribute(-10), 0)
        self.assertEqual(roll.final_attribute(10_000_000), 9_999_999)

    def test_opposition_cycle_and_growth(self):
        for who, field, target in [(1, 1, "会心"), (1, 3, "破招"), (0, 2, "闪避"), (0, 0, "格挡")]:
            panels = [EVEN.copy(), EVEN.copy()]
            for counter in (400, 401, 800, 9_999_999):
                panels[who][field] = counter
                report = roll.table(*panels)
                diff = min(counter**2 / 400, MAX_VALUE / ONE) - 400
                expected = 400 * (1 - .6667 * diff / (diff + 200))
                self.assertAlmostEqual(report["effective"][target], expected, places=5)
                self.assertEqual(sum(n < 400 for n in report["effective"].values()), int(counter > 400))
        self.assertEqual(roll._power(fp(400)), fp(400))
        self.assertEqual(roll._power(fp(800)), fp(1600))
        self.assertEqual(roll._power(fp(9_999_999)), MAX_VALUE)
        self.assertEqual(roll._effective(0, fp(800)), 0)

    def test_equal_panel_and_second_roll_tie_order(self):
        r = roll.table(EVEN, EVEN)
        self.assertEqual(r["highest"], {"攻方": "会心", "守方": "会心"})
        for name, p in {"普通": 3/7, "会心": 2/7 * 13/23, "破招": 2/7 * 10/23,
                        "闪避": 1/7, "格挡": 1/7}.items():
            self.assertAlmostEqual(r["probabilities"][name], p, places=8)
        for panel, expected in [([4, 4, 3, 4], "破招"), ([3, 4, 3, 4], "闪避"), ([1, 4, 3, 2], "格挡")]:
            self.assertEqual(roll.table(panel, EVEN)["highest"]["攻方"], expected)

    def test_probability_modification_before_cap(self):
        r = roll.table(EVEN, [400, 800, 400, 400], rates={"会心": .25})
        self.assertAlmostEqual(r["before_cap"]["会心"], .25 - 1/7 + 171.417142857 / 2571.417142857)
        # 对已压制的项目，0.05 的最终表达式减去原始概率后，圆桌率可截断为零。
        q = roll.table(EVEN, [400, 800, 400, 400], rates={"会心": .05}, suppress=["格挡"])
        self.assertEqual(q["base"]["会心"], 0)
        self.assertEqual(q["base"]["格挡"], 0)
        r = roll.table(EVEN, EVEN, rates={k: 4 for k in roll.SPECIAL}, debt=.5)
        self.assertEqual(set(r["before_cap"].values()), {1})
        self.assertEqual(set(r["base"].values()), {.1875})
        self.assertEqual(r["special"], 1)
        self.assertEqual(r["base_special"], .75)

    def test_advantage_only_changes_the_selected_group(self):
        a = roll.table(EVEN, EVEN)
        b = roll.table(EVEN, EVEN, attacker_weights=(0, 200), defender_weights=(50, 60))
        self.assertEqual(a["groups"], b["groups"])
        self.assertEqual(b["advantage"], {"攻方": 0, "守方": 0})
        self.assertEqual(b["second_weights"]["会心"], b["second_weights"]["破招"])
        c = roll.table([400, 700, 400, 400], EVEN)
        self.assertEqual(c["second_weights"]["会心"], c["second_weights"]["破招"])
        self.assertEqual(c["groups"], a["groups"])

    def test_history_uses_base_not_previous_adjustment(self):
        a = roll.resolve(EVEN, EVEN, rolls=(.1,))
        b = roll.resolve(EVEN, EVEN, rolls=(.6, .2))
        self.assertEqual((a["result"], a["rolls_used"], a["debt_raw"]), ("普通", 1, 2454267028))
        self.assertEqual((b["result"], b["rolls_used"], b["debt_raw"]), ("会心", 2, -1840700268))
        self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(.6, .2), debt=a["debt"])["result"], "闪避")
        self.assertFalse(any(a["expression_results"].values()))
        self.assertTrue(b["expression_results"]["会心"])
        self.assertAlmostEqual(roll.table(EVEN, EVEN, debt=a["debt"])["special"], 6/7)
        self.assertAlmostEqual(roll.table(EVEN, EVEN, debt=b["debt"])["special"], 5/14)
        c = roll.resolve(EVEN, EVEN, debt=a["debt"], rolls=(.65, .9))
        self.assertEqual(c["debt_raw"], a["debt_raw"] + b["debt_raw"])
        self.assertEqual(roll.table(ZERO, ZERO, debt=2)["special"], 0)
        self.assertEqual(roll.resolve(ZERO, ZERO, rolls=(1,), debt=2)["debt"], 2)
        self.assertEqual(roll.table(EVEN, EVEN, debt=-10)["special"], 0)
        self.assertEqual(roll.table(EVEN, EVEN, debt=10)["special"], 1)

    def test_roll_intervals_and_consumption(self):
        self.assertEqual(roll._pick(0, (0, 0)), -1)
        for sample, outcome in [(-.5, "普通"), (.2, "普通"), (.43, "会心"),
                                (.72, "闪避"), (1, "闪避"), (2, "闪避")]:
            self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(sample, 0))["result"], outcome)
        self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(.6, .6))["result"], "破招")
        self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(.8, .5))["result"], "格挡")
        self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(.8, 1))["result"], "格挡")
        edge = roll.table(EVEN, EVEN)["groups"]["普通"]
        self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(edge, 0))["result"], "会心")
        self.assertEqual(roll.resolve(EVEN, EVEN, rolls=(edge - 1/ONE,))["result"], "普通")
        self.assertRaises(ValueError, roll.resolve, EVEN, EVEN, rolls=(.8,))

    def test_early_returns_and_late_override(self):
        options = dict(reuse="会心", override="格挡", fake="闪避", unavoidable=True, debug="破招")
        for branch, result in [("reuse", "会心"), ("override", "格挡"), ("fake", "闪避"),
                               ("unavoidable", "直伤"), ("debug", "破招")]:
            r = roll.resolve(EVEN, EVEN, debt=.25, **options)
            self.assertEqual((r["result"], r["rolls_used"], r["debt"]), (result, 0, .25))
            self.assertEqual(bool(r["expression_results"]), branch == "debug")
            self.assertEqual(bool(r["token_requests"]), branch in ("debug", "unavoidable"))
            del options[branch]
        r = roll.resolve(EVEN, EVEN, rolls=(.1,), after_roll="闪避")
        self.assertEqual(r["drawn"], "普通")
        self.assertEqual(r["result"], "闪避")
        self.assertEqual(r["debt_raw"], 2454267028)
        self.assertTrue(r["expression_results"]["闪避"])

    def test_total_and_nonnegative_for_extremes(self):
        for x, y, debt in product((0, 1, 399, 400, 401, 800, 9_999_999), repeat=3):
            r = roll.table([x, 400, y, 0], [400, y, 1, x], debt=(debt-400) / 400)
            self.assertGreaterEqual(min(r["probabilities"].values()), 0)
            self.assertAlmostEqual(sum(r["probabilities"].values()), 1)
            self.assertLessEqual(r["base_special"], .75 + 2/ONE)
        json.dumps(roll.demo(), ensure_ascii=False, allow_nan=False)


if __name__ == "__main__":
    unittest.main()
