"""小盘分组估界与全量枚举对照。"""

from copy import deepcopy
from itertools import combinations, permutations, product
import unittest
from unittest.mock import patch

import rules
from small_solver import try_small
from solver import solve
from test_optimizer import game
from trade import trade_rank


def exhaustive(d):
    # 从原持卡、商店与所有锁格独立生成候选，保留留空。由实盘结算检查连通与交易。
    cards = [None, *(d["stock"].keys() | d.get("shop", {}).keys())]
    locked = [p for p, v in enumerate(d["grid"]) if v in "LS"]
    for n in range(d["budget"] + 1):
        for extra in combinations(locked, n):
            cells = rules.open_cells(d) | set(extra)
            anchors = [p for p, b in rules.BLOCK.items() if b <= cells]
            for loc in permutations(anchors, len(d["people"])):
                free = sorted(cells.difference(*(rules.BLOCK[p] for p in loc)))
                if len(free) != len(cells) - 4 * len(loc):
                    continue
                for hand in product(cards, repeat=len(free)):
                    placed = {p: k for p, k in zip(free, hand) if k}
                    try:
                        yield rules.score(d, dict(enumerate(loc)), placed, extra)
                    except ValueError:
                        pass


class TestSmallSolver(unittest.TestCase):
    def test_village_17(self):
        d = game([], {k: [1, rules.CARDS[k]["cap"]] for k in "钢铁意志 自在极意 意志避险 放手一搏 记仇".split()},
                 box="村好剑", grid=rules.BOXES["村好剑"]["pve"], budget=5, count=2, seconds=30,
                 pt=359, shop={k: 1 for k in "逃跑路线 掌控节奏 全防住了 奖池叠加 逻辑走位 洞察破绽".split()},
                 teamSense=331, people=[
                     dict(logic=167, will=152, sense=54, base=[145, 120, 95, 120], attack=111, pressure=1532),
                     dict(logic=225, will=187, sense=61, base=[348, 390, 338, 400], attack=112, pressure=1547)])
        original = deepcopy(d)
        mix = solve(d)
        self.assertEqual(mix["method"], "small")
        self.assertEqual(mix["reference"], dict(top3=1198, min=355, attack=139312, pressure=1985895, traits=3))
        self.assertEqual((mix["values"]["mix"], mix["total"], mix["trade"]["cost"]), (97.9541, 17, 120))
        self.assertTrue(mix["optimal"])
        self.assertLess(mix["timing"]["evaluated"], 500)
        star = try_small(dict(d, mode="star"))
        self.assertEqual((star["bound"], star["total"], star["trade"]["cost"]), (20, 20, 0))
        self.assertEqual(d, original)

    def check_all_modes(self, d):
        with rules.using_library(d):
            rules.validate(d)
            candidates = list(exhaustive(d))
            self.assertTrue(candidates)
            ref = {k: max(r["metrics"][k] for r in candidates) for k in rules.WEIGHTS}
            for mode in ("mix", "star", "sum", "top3", "min"):
                def rank(r):
                    if mode == "mix":
                        parts = rules.rating(r["metrics"], ref)
                        if any(parts[k] < round(v * 10000) for k, v in d.get("minScores", {}).items()):
                            return (-1,)
                        value = sum(parts.values())
                    else:
                        value = r["values"][mode]
                    return value, r["total"], -len(r["unlock"]), *trade_rank(r)

                with self.subTest(mode=mode, box=d["box"]):
                    result = try_small(dict(d, mode=mode))
                    self.assertIsNotNone(result)
                    self.assertEqual(rank(result), max(map(rank, candidates)))
                    self.assertTrue(result["optimal"])
                    if mode == "mix":
                        self.assertEqual(result["reference"], ref)
                        self.assertEqual(result["values"]["mix"], rank(result)[0] / 10000)

    def test_boxes_unlock_orders_trade_and_duplicate_traits(self):
        for box, count in [("通用", 1), ("聚光灯++", 1), ("村好剑", 2), ("区域骑士", 2),
                           ("三角进攻", 3), ("合锋破阵", 3)]:
            grid = ["X"] * 36
            for a in (0, 4, 24)[:count]:
                for p in rules.BLOCK[a]:
                    grid[p] = "O"
            grid[2], grid[8], grid[12], grid[13] = "T", "S", "L", "S"
            d = game([], {"记仇": [1, 20], "钢铁意志": [2, 15]}, grid="".join(grid), box=box,
                     budget=2, count=count, required=["记仇"], minScores={"traits": 15},
                     pt=90, allowSell=True, shop={"记仇@3": 1, "洞察破绽": 1}, teamSense=1382)
            d["people"] = [dict(logic=650, sense=80, will=210 * i, base=[2, 5, 7, i])
                           for i in range(count)]
            self.check_all_modes(d)

    def test_custom_rules_and_partial_placement(self):
        # 同样相邻、同样是普通格也有不同列关系，最优可能需要留空。
        custom = dict(name="试验", kind="crit", rarity="green", trait=None, levels=[
            dict(level=1, stars=1, bonuses={"attack": 1000, "pressure": 999})], rules=[
                dict(id="pair", when="count(col) == 0 and count(board) == 2",
                     effects=[dict(op="addStars", to="self", value=10)])])
        d = game([0, 1, 2, 6, 7, 8, 12], {"试验": [3, 15]}, cardOverrides={"user:pair": custom})
        d["people"][0].update(attack=9999, pressure=9999)
        self.check_all_modes(d)
        with rules.using_library(d):
            r = try_small(dict(d, mode="star"))
            self.assertEqual((r["total"], len(r["cards"])), (25, 2))

    def test_zero_reference_and_empty_stock(self):
        d = game([0, 1, 6, 7], {})
        d["people"][0].update(attack=0, pressure=0)
        self.check_all_modes(d)
        with self.assertRaisesRegex(ValueError, "最低分"):
            try_small(dict(d, minScores={"traits": 0.01}))

    def test_reject_unsupported_or_expired_cases(self):
        d = game([0, 1, 2, 6, 7], {"记仇": [2, 20]})
        self.assertIsNone(try_small(rules.SAMPLE))
        self.assertIsNone(try_small(dict(d, people=2 * d["people"], count=0)))
        self.assertIsNone(try_small(dict(d, people=[dict(d["people"][0], highest="破招")])))
        with patch("small_solver.perf_counter", side_effect=[0, 100]):
            self.assertIsNone(try_small(d))
        with patch("small_solver._MAX_EVALUATIONS", 0):
            self.assertIsNone(try_small(d))
        with patch("small_solver._MAX_GROUPS", 0):
            self.assertIsNone(try_small(d))
