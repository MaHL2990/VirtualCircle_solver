"""实验候选仅取合法摆法，独立复核所有推荐及原三方向。"""
import json
import unittest
from itertools import combinations
from unittest.mock import patch

from rules import SAMPLE, VARIANTS, score
from solver import EXPERIMENT_LIMIT, _experiment_trials, finish_mix, score_floors, solve, solve_browser, with_plans
from test_optimizer import game
from trade import available_stock


def lineup(row):
    return tuple(sorted(p["index"] for p in row["people"]))


class TestExperimentPool(unittest.TestCase):
    def check_pool(self, d, root):
        json.dumps(root)
        seen = set()
        extra = root["experimentChoices"]
        self.assertLessEqual(len(extra), EXPERIMENT_LIMIT)
        for row in extra:
            self.assertEqual(row["directions"], ["experiment"])
            self.assertFalse(row["optimal"])
            self.assertEqual(row["elapsed"], root["elapsed"])
            self.assertNotIn("alternatives", row)
            self.assertNotIn("experimentChoices", row)
        rows = [root, *root["alternatives"], *extra]
        for row in rows:
            units = {a["index"]: a["pos"] for a in row["people"]}
            cards = {p: c["code"] for p, c in row["cards"].items()}
            signature = (tuple(sorted(units.items())), tuple(sorted(cards.items())), tuple(row["unlock"]))
            self.assertNotIn(signature, seen)
            seen.add(signature)
            checked = score(d, units, cards, row["unlock"])
            if d["mode"] == "mix":
                finish_mix(checked, root["reference"], score_floors(d))
            for key, value in checked.items():
                self.assertEqual(row[key], value, key)
        return rows

    def test_new_lineups_do_not_change_three_directions(self):
        # 第一名只差一次替换即可触达的名单不含 (2,3)，由实验枚举补齐。
        people = [dict(SAMPLE["people"][0], attack=i + 20) for i in range(4)]
        d = game([0, 1, 3, 4, 6, 7, 9, 10], {}, people=people, mode="team", count=2, plans=3)

        def run(**options):
            first = score(d, {0: 0, 1: 3}, {}, [])
            first.update(elapsed=0, optimal=False)
            return with_plans(dict(d, **options), first, [])

        normal = run()
        for result in (normal, run(experiment=1), run(experiment=True, plans=2)):
            self.assertNotIn("experimentChoices", result)
        root = run(experiment=True)
        rows = self.check_pool(d, root)
        self.assertEqual({lineup(row) for row in rows}, set(combinations(range(4), 2)))
        for result in (normal, root):
            for row in [result, *result["alternatives"]]:
                del row["elapsed"]
        del root["experimentChoices"]
        self.assertEqual(root, normal)

    def test_locked_lead_and_personal_highest(self):
        people = [dict(SAMPLE["people"][0], base=[99, 0, 0, 0]) for _ in range(4)]
        people[1]["highest"] = "格挡"
        d = game([0, 1, 3, 4, 6, 7, 9, 10], {}, people=people, mode="team", count=2, plans=3,
                 strategy=dict(lead=3, highest="破招"), experiment=True, seconds=1)
        for calculate in (solve, solve_browser):
            rows = self.check_pool(d, calculate(d))
            self.assertEqual({lineup(row) for row in rows}, {(0, 3), (2, 3)})

    def test_card_and_trait_variety_and_cap(self):
        stock = {code: [1, c["cap"]] for code, c in VARIANTS.items() if c["level"] == 1}
        d = game([0, 1, 2, 6, 7], stock, mode="star", plans=3, experiment=True)
        d["grid"] = "OOT" + d["grid"][3:]
        first = score(d, {0: 0}, {2: "钢铁意志"}, [])
        first.update(elapsed=0, optimal=False)
        root = with_plans(d, first, [])
        rows = self.check_pool(d, root)
        self.assertEqual({c["code"] for row in rows for c in row["cards"].values()}, set(stock))
        self.assertEqual(len({tuple(r["traits"]) for r in rows}), 47)

    def test_joint_hint_unlocks_new_special_and_reaches_every_lineup(self):
        # 原盘只有一格，单次换卡无法同时激活两张提示卡。增加一格后需重新分配机位。
        stock = {code: [1, c["cap"]] for code, c in VARIANTS.items() if c["level"] == 1}
        people = [dict(SAMPLE["people"][0], attack=40 + i) for i in range(4)]
        hints = ["放手一搏", "暴言"]
        d = game([], stock, people=people, mode="team", count=3, plans=3, experiment=True,
                 grid="OOTOOX" "OOSOOX" "OOXXXX" "OOXXXX" + "X" * 12, budget=1, synergyHints=hints)
        first = score(d, {0: 0, 1: 3, 2: 12}, {2: "钢铁意志"}, [])
        first.update(elapsed=0, optimal=False)
        root = with_plans(d, first, [])
        rows = self.check_pool(d, root)
        self.assertEqual(len(root["experimentChoices"]), 64)
        joint = [r for r in rows if set(hints) <= set(r["traits"])]
        self.assertEqual({lineup(r) for r in joint}, set(combinations(range(4), 3)))
        self.assertTrue(all(r["unlock"] == [8] for r in joint))
        self.assertGreaterEqual(len({tuple(sorted(c["near"])) for r in rows
                                     for c in r["cards"].values()}), 4)

    def test_required_and_shop_override_hint(self):
        for pt in (359, 360):
            d = game([], {"放手一搏": [1, 25]}, mode="star", plans=3, experiment=True,
                     shop={"暴言": 1}, pt=pt, grid="OOTXXX" "OOTXXX" + "X" * 24,
                     required=["放手一搏"], synergyHints=["旧名称", None, [], "暴言", "暴言"])
            first = score(d, {0: 0}, {2: "放手一搏"}, [])
            first.update(elapsed=0, optimal=False)
            rows = self.check_pool(d, with_plans(d, first, []))
            self.assertTrue(all("放手一搏" in r["traits"] and r["trade"]["balance"] >= 0 for r in rows))
            self.assertEqual(any("暴言" in r["traits"] for r in rows), pt == 360)

    def test_auto_count_can_find_sizes_absent_from_panel_pool(self):
        people = [dict(SAMPLE["people"][0], attack=i + 20) for i in range(4)]
        d = game([0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 18, 19], {}, people=people,
                 mode="team", count=0, plans=3, experiment=True, synergyHints=["暴言"])
        first = score(d, {0: 0}, {}, [])
        first.update(elapsed=0, optimal=False)
        rows = self.check_pool(d, with_plans(d, first, []))
        self.assertEqual({lineup(r) for r in rows},
                         {team for n in (1, 2, 3) for team in combinations(range(4), n)})

    def test_large_shop_rotates_sizes_before_time_runs_out(self):
        # 用试摆次数模拟截止时间，稳定复现先试完全部单人卡组导致三人组缺席的情况。
        people = [dict(SAMPLE["people"][0], attack=i + 20) for i in range(4)]
        d = game([], {}, people=people, mode="team", count=0, plans=3, experiment=True,
                 grid="TOOTOT" * 6, shop=dict.fromkeys(VARIANTS, 32), pt=1920,
                 synergyHints=["放手一搏", "暴言"])
        first = score(d, {0: 0}, {}, [])
        rows = []

        def consider(units, cards, extra):
            rows.append(score(d, units, cards, extra))

        with patch("solver.time") as clock:
            clock.perf_counter.side_effect = lambda: 0 if len(rows) < 50 else 1
            _experiment_trials(d, [first], available_stock(d), lambda t: t["total"], consider)
        self.assertEqual(len(rows), 50)
        self.assertEqual({lineup(r) for r in rows},
                         {team for n in (1, 2, 3) for team in combinations(range(4), n)})
        self.assertTrue(all(r["trade"]["balance"] >= 0 for r in rows))

    def test_new_member_requires_two_matching_neighbors(self):
        # 拿下任意一张格挡卡替换成破招都只能打平，必须同时更换两张。
        people = [SAMPLE["people"][0], dict(SAMPLE["people"][0], highest="破招")]
        d = game([0, 1, 2, 6, 7, 8], {"钢铁意志": [2, 15], "暴言": [2, 10]},
                 people=people, mode="team", count=1, plans=3, experiment=True)
        first = score(d, {0: 0}, {2: "钢铁意志", 8: "钢铁意志"}, [])
        first.update(elapsed=0, optimal=False)
        rows = self.check_pool(d, with_plans(d, first, []))
        self.assertTrue(any(lineup(r) == (1,) and [c["name"] for c in r["cards"].values()] ==
                            ["暴言", "暴言"] for r in rows))

    def test_mix_floors_and_chip_count(self):
        people = [dict(SAMPLE["people"][0], attack=n) for n in (20, 70, 80, 90)]
        d = game([0, 1, 6, 7], {}, people=people, box="聚光灯++", count=0,
                 mode="mix", minScores={"attack": 10}, plans=3, experiment=True, seconds=1)
        root = solve(d)
        rows = self.check_pool(d, root)
        self.assertEqual({lineup(row) for row in rows}, {(1,), (2,), (3,)})

    def test_mix_rechecks_every_plan_after_an_attack_record(self):
        people = [dict(SAMPLE["people"][0], attack=n) for n in (40, 60, 80, 100)]
        d = game([0, 1, 6, 7], {}, people=people, mode="mix", count=1, plans=3,
                 minScores={"attack": 10})

        def run(**options):
            first = score(d, {0: 0}, {}, [])
            finish_mix(first, first["metrics"].copy(), score_floors(d))
            first.update(elapsed=0, optimal=False, provenMetrics=["pressure"])
            return with_plans(dict(d, **options), first, [])

        # 关闭智能配队时沿用原先的基准与输出结构。
        ordinary = run()
        self.assertEqual(ordinary["reference"]["attack"], 40000)
        self.assertNotIn("experimentChoices", ordinary)
        root = run(experiment=True)
        rows = self.check_pool(d, root)
        self.assertEqual(root["reference"]["attack"], 100000)
        self.assertEqual(root["provenMetrics"], ["pressure"])
        self.assertFalse(root["optimal"])
        self.assertEqual({lineup(r): r["parts"]["attack"] for r in rows}, {(2,): 12, (3,): 15})

    def test_mix_record_only_found_when_adding_a_second_member(self):
        people = [dict(SAMPLE["people"][0], base=base) for base in ([100, 10, 10, 10], [10, 100, 10, 10])]
        d = game([0, 1, 3, 4, 6, 7, 9, 10], {}, people=people, mode="mix", count=0, plans=3,
                 experiment=True, minScores={"top3": 36})
        first = score(d, {0: 0}, {}, [])
        finish_mix(first, first["metrics"].copy(), score_floors(d))
        self.assertEqual(first["reference"]["top3"], 120)
        first.update(elapsed=0, optimal=False)
        root = with_plans(d, first, [])
        rows = self.check_pool(d, root)
        self.assertEqual(root["reference"]["top3"], 210)
        self.assertEqual({lineup(r) for r in rows}, {(0, 1)})

    def test_mix_record_invalidates_all_candidates(self):
        people = [dict(SAMPLE["people"][0], attack=a, pressure=p) for a, p in [(40, 600), (80, 200)]]
        d = game([0, 1, 6, 7], {}, people=people, mode="mix", count=1, plans=3,
                 experiment=True, minScores={"attack": 12, "pressure": 12})
        first = score(d, {0: 0}, {}, [])
        finish_mix(first, first["metrics"].copy(), score_floors(d))
        first.update(elapsed=0, optimal=False)
        # 第二人抗压不足，但仍需把攻击峰值更新为 80。更新后第一人的攻击分也不达标。
        with self.assertRaisesRegex(ValueError, "更新综合评分基准后.*最低分"):
            with_plans(d, first, [])


if __name__ == "__main__":
    unittest.main()
