"""配队目标的独立算例和多方案复核。"""
import unittest
from copy import deepcopy
from unittest.mock import patch

from rules import BLOCK, SAMPLE, score, validate
from solver import solve, solve_browser, upper_stars
from test_optimizer import game


def trait_game():
    # 机体只能放 B2，三个卡位都相邻。C1 是已开特殊格，A2 是普通格，D3 需要解锁。
    return game([], {"会心一击": [1, 1], "心眼": [1, 1]}, mode="team", budget=1,
                grid="XXTXXX" "OOOXXX" "XOOSXX" + "X" * 18)


class TestTeam(unittest.TestCase):
    def setUp(self):
        self.d = game([0, 1, 3, 4, 6, 7, 9, 10], {}, count=2, mode="team", plans=3,
                      strategy=dict(lead=0, scope="average", share=40, focus=["格挡"]))
        self.d["people"] = [
            dict(SAMPLE["people"][0], weight=2, focus=["破招"], base=[90, 0, 0, 0]),
            dict(SAMPLE["people"][0], weight=1, focus=["格挡", "会心"], base=[0, 120, 0, 0]),
        ]

    def test_average_and_peak(self):
        # 个人分 (36×2+40)/3，全队加权各项 [60,40,0,0] 再算得 28。
        d = self.d
        d["strategy"]["highest"] = "破招"
        r = solve(d)
        self.assertEqual(r["values"]["team"], 3360)
        self.assertTrue(r["optimal"])
        self.assertFalse(r["alternatives"])  # 互换机位不会产生新面板
        d["strategy"]["scope"] = "peak"
        with self.assertRaisesRegex(ValueError, "全队最高"):
            score(d, {0: 0, 1: 3}, {}, [])
        d["strategy"]["highest"] = "格挡"
        self.assertEqual(solve(d)["values"]["team"], 4880)
        d["strategy"].update(scope="average", share=100)
        d["people"][0]["weight"] = 1
        self.assertEqual(solve(d)["values"]["team"], 3300)

    def test_lead_and_priority(self):
        d = self.d
        d["count"] = 1
        d["strategy"].update(lead=-1, share=0)
        self.assertEqual(solve(d)["people"][0]["index"], 1)
        d["people"][1]["focus"] = []
        self.assertEqual(solve(d)["people"][0]["index"], 0)
        d["strategy"]["lead"] = 1
        result = solve(d)
        self.assertEqual(result["people"][0]["index"], 1)
        self.assertEqual(result["values"]["team"], 3000)
        self.assertFalse(result["alternatives"])

    def test_strict_and_ties(self):
        d = self.d
        d["strategy"].update(highest="会心", share=0)
        with self.assertRaises(ValueError):
            solve(d)
        d["strategy"].update(highest="破招", share=100)
        d["people"][0]["base"][0] = 60
        with self.assertRaises(ValueError):
            solve(d)

    def test_traits_before_unlocks(self):
        d = trait_game()
        for plans in (1, 3):
            with self.subTest(plans=plans):
                r = solve(dict(d, plans=plans))
                self.assertTrue(r["optimal"])
                self.assertEqual((r["values"]["team"], r["total"], r["bound"]), (250, 5, 250))
                self.assertEqual((r["metrics"]["traits"], r["unlock"]), (2, [15]))
        # 两个等级只算一种特性，第二张无需再开特殊格。其他模式仍优先省解锁。
        r = solve(dict(d, stock={"会心一击": [1, 1], "会心一击@2": [1, 1]}))
        self.assertEqual((r["metrics"]["traits"], r["unlock"]), (1, []))
        self.assertEqual(solve(dict(d, mode="sum", plans=3))["unlock"], [])

    def test_traits_do_not_override_preference_or_stars(self):
        # 唯一的卡位在特殊格。优先闪避时，偏好更高的无特性卡胜过高星特性卡。
        d = game([], {"逻辑走位": [1, 1], "会心一击": [1, 2]}, mode="team",
                 grid="OOTXXX" "OOXXXX" + "X" * 24, strategy=dict(share=100, focus=["闪避"]))
        r = solve(d)
        self.assertEqual((r["values"]["team"], r["total"], r["metrics"]["traits"]), (160, 4, 0))
        # 改为不相邻，两卡都不增加拼点。此时应选总星更高的无特性卡。
        d.update(grid="OOXXXX" "OOXXXX" "XXTXXX" + "X" * 18,
                 stock={"逻辑走位@2": [1, 2], "会心一击": [1, 1]})
        r = solve(d)
        self.assertEqual((r["values"]["team"], r["total"], r["metrics"]["traits"]), (0, 5, 0))

    def test_trade_keeps_distinct_traits(self):
        # 两张会心一击各 3 星，商店的心眼也为 3 星。省 PT 时应保留第二种特性。
        d = game([], {"会心一击": [2, 3]}, mode="team", pt=120, shop={"心眼": 1},
                 grid="XXTXXX" "XOOXXX" "XOOTXX" + "X" * 18)
        r = solve(d)
        self.assertEqual((r["total"], r["metrics"]["traits"], r["trade"]["cost"]), (9, 2, 120))

    def test_browser_trait_tie(self):
        # 只给回退搜索一批确定的候选，同时检查多方案复核不会换回省解锁的盘。
        def batch(d, candidates, *args, **kwargs):
            clock.perf_counter.return_value = d["seconds"]
            candidates.append(score(d, {0: 7}, {2: "会心一击", 15: "心眼"}, [15]))
            return score(d, {0: 7}, {2: "会心一击", 6: "心眼"}, [])

        with patch("solver.time") as clock, patch("solver.seed", side_effect=batch):
            for plans in (1, 3):
                clock.perf_counter.return_value = 0
                r = solve_browser(dict(trait_game(), plans=plans))
                self.assertEqual((r["metrics"]["traits"], r["unlock"]), (2, [15]))

    def test_independent_rescore(self):
        # 只有一个卡位，三张卡分别在破招、攻击、抗压领先。
        d = game([0, 1, 2, 6, 7],
                 {"钢铁意志": [1, 15], "洞察要害@2": [1, 25], "战歌起": [1, 25]},
                 mode="team", plans=3, count=1, people=self.d["people"], strategy=self.d["strategy"])
        d["people"][0]["highest"] = "破招"
        d["strategy"]["highest"] = "破招"
        root = solve(d)
        rows = [root, *root["alternatives"]]
        self.assertEqual(len(rows), 3)
        self.assertEqual(len({tuple(c["code"] for c in row["cards"].values()) for row in rows}), 3)
        self.assertEqual([row["directions"] for row in rows], [["overall"], ["output"], ["survival"]])
        self.assertEqual([row["cards"][2]["code"] for row in rows], ["战歌起", "洞察要害@2", "钢铁意志"])
        self.assertGreater(rows[1]["attackTarget"], rows[0]["attackTarget"])
        self.assertGreater(rows[2]["metrics"]["pressure"], rows[0]["metrics"]["pressure"])
        for row in rows:
            units = {a["index"]: a["pos"] for a in row["people"]}
            self.assertEqual(set(units), {0})
            cards = {p: c["code"] for p, c in row["cards"].items()}
            self.assertEqual(row["values"], score(d, units, cards, row["unlock"])["values"])
        self.assertFalse(any(r["optimal"] for r in root["alternatives"]))

    def test_overlap_and_empty_roles(self):
        d = self.d
        d["strategy"]["lead"] = -1
        d["people"][1]["attack"] = 100
        r = solve(d)
        self.assertEqual(r["directions"], ["overall", "output", "survival"])
        self.assertEqual(r["attackTarget"], 70)
        self.assertEqual(r["deputyAttack"], 0)
        self.assertFalse(r["alternatives"])
        d["strategy"]["lead"] = 0
        d["people"][1]["deputy"] = True
        r = solve(d)
        self.assertEqual(r["attackTarget"], 40)
        self.assertEqual(r["deputyAttack"], 100)
        d["people"][0]["deputy"] = True
        with self.assertRaises(ValueError):
            validate(d)

    def test_deputy_tie_and_other_modes(self):
        d = self.d
        d["people"].append(dict(d["people"][1], attack=90, deputy=True, base=[0,0,0,0]))
        d["strategy"].update(lead=0, highest="破招")
        for mode in ("team", "star", "mix"):
            r = solve(dict(d, mode=mode))
            for row in [r, *r["alternatives"]]:
                self.assertIn(0, [p["index"] for p in row["people"]])
                if "output" in row["directions"]:
                    self.assertEqual(row["deputyAttack"], 90)

    def test_no_lead_fallback(self):
        d = self.d
        d["strategy"]["lead"] = -1
        d["count"] = 1
        d["people"][0]["pressure"] = 900
        d["people"][1]["attack"] = 144
        r = solve_browser(dict(d, seconds=1))
        rows = [r, *r["alternatives"]]
        self.assertEqual(len(rows), 2)
        self.assertEqual(next(t for t in rows if "output" in t["directions"])["attackTarget"], 144)
        self.assertEqual(next(t for t in rows if "survival" in t["directions"])["metrics"]["pressure"], 900000)

    def test_mix_uses_same_reference(self):
        d = game([0, 1, 2, 6, 7], {"洞察要害": [1, 25], "直觉闪身": [1, 20]},
                 mode="mix", plans=3, minScores={"attack": 5})
        root = solve(d)
        self.assertTrue(root["alternatives"])
        for row in root["alternatives"]:
            self.assertEqual(row["reference"], root["reference"])
            self.assertGreaterEqual(row["parts"]["attack"], 5)

    def test_invalid(self):
        for changes in [dict(plans=4), dict(strategy=dict(lead=2)), dict(strategy=dict(share=101)),
                        dict(strategy=dict(scope="other")), dict(strategy=dict(focus=["格挡"]*2))]:
            with self.assertRaises(ValueError):
                validate(dict(self.d, **changes))
        d = deepcopy(self.d)
        d["people"][0]["weight"] = 0
        with self.assertRaises(ValueError):
            validate(d)

    def test_four_candidates_auto_and_fixed(self):
        # 盘面恰能放下四人，若模型错误地全选会得到 1000 分。
        cells = set().union(*(BLOCK[p] for p in (0, 3, 18, 21)))
        people = [dict(SAMPLE["people"][0], base=[(i+1)*100 if i==j else 0 for j in range(4)],
                       logic=i+1, sense=(i+1)*10) for i in range(4)]
        d = game(cells, {}, count=0, people=people, strategy=dict(lead=0), mode="sum", plans=3, seconds=1)
        self.assertEqual(upper_stars(d), 9)
        for calculate in (solve, solve_browser):
            result = calculate(d)
            self.assertEqual(result["values"]["sum"], 800)
            self.assertEqual({p["index"] for p in result["people"]}, {0, 2, 3})
            self.assertEqual((result["logic"], result["teamSense"]), (8, 80))
            for row in result["alternatives"]:
                self.assertLessEqual(len(row["people"]), 3)
                self.assertIn(0, [p["index"] for p in row["people"]])
        d.update(strategy=dict(lead=3), teamSense=39996)
        for count in (1, 2, 3):
            result = solve(dict(d, count=count))
            self.assertEqual({p["index"] for p in result["people"]}, set(range(4-count, 4)))
            self.assertEqual(result["teamSense"], 39996)
        result = solve(dict(d, box="聚光灯++"))
        self.assertEqual([p["index"] for p in result["people"]], [3])
        with self.assertRaisesRegex(ValueError, "最多上阵"):
            solve(dict(d, count=4))
        with self.assertRaisesRegex(ValueError, "机体数量"):
            score(d, {0: 0, 1: 3, 2: 18, 3: 21}, {}, [])
        with self.assertRaisesRegex(ValueError, "候选机体"):
            validate(dict(d, people=people+[people[0]]))
