"""买卖与配装联算。穷举时独立计算 PT，只让原结算器处理摆放效果。"""

import unittest
from collections import Counter
from copy import deepcopy
from itertools import product

from rules import WEIGHTS, rating, score, validate
from solver import solve, solve_browser
from test_optimizer import game


def market(stock, shop, pt, **options):
    # 只有 A1 可以放机体，C1、A3 都与它相邻，C1 是特殊格。
    return game([], stock, grid="OOTXXX" "OOXXXX" "OXXXXX" + "X" * 18,
                mode="star", shop=shop, pt=pt, **options)


class TestTrade(unittest.TestCase):
    def test_prices_and_exact_budget(self):
        for code, price in (("钢铁意志", 60), ("记仇", 120), ("限流", 360), ("战歌起", 1000)):
            with self.subTest(code=code):
                d = market({}, {code: 1}, price)
                trade = score(d, {0: 0}, {2: code}, [])["trade"]
                self.assertEqual(trade["buy"], {code: 1})
                self.assertEqual((trade["pt"], trade["cost"], trade["balance"]), (price, price, 0))
                with self.assertRaises(ValueError):
                    score(dict(d, pt=price - 1), {0: 0}, {2: code}, [])
        d = market({}, {"战歌起": 1}, 600, prices={"30": 600})
        self.assertEqual(solve(d)["trade"]["cost"], 600)

    def test_buy_only_shortfall_and_respect_supply(self):
        # 调过星数上限也不改变购买单价。同名不同级别不能替代。
        pair = {2: "钢铁意志", 12: "钢铁意志"}
        d = market({"钢铁意志": [1, 30]}, {"钢铁意志": 1}, 600)
        before = deepcopy(d)
        self.assertEqual(score(d, {0: 0}, {2: "钢铁意志"}, [])["trade"]["buy"], {})
        result = solve(d)
        self.assertEqual(len(result["cards"]), 2)
        self.assertEqual(result["trade"]["buy"], {"钢铁意志": 1})
        self.assertEqual(result["trade"]["cost"], 60)
        self.assertEqual(d, before)
        d["stock"] = {"钢铁意志@2": [1, 15]}
        with self.assertRaises(ValueError):
            score(d, {0: 0}, pair, [])
        self.assertEqual(len(solve(dict(d, stock={}))["cards"]), 1)

    def test_no_selling_equipped_cards_or_new_purchases(self):
        d = market({"钢铁意志": [1, 15]}, {"摸头闪避": 2}, 90, allowSell=True)
        layout = {2: "钢铁意志", 12: "摸头闪避"}
        with self.assertRaises(ValueError):
            score(d, {0: 0}, layout, [])
        with self.assertRaises(ValueError):
            solve(d, ({0: 0}, layout, []))
        # 差 1 PT 也不能把新买的卡再算一次卖出收入。
        self.assertFalse(solve(dict(d, stock={}, pt=119))["cards"])
        for changes in ({"pt": 89}, {"allowSell": False}):
            with self.subTest(changes=changes):
                self.assertEqual(solve(dict(d, **changes))["trade"]["buy"], {})
        result = solve(d)
        self.assertEqual(result["trade"]["sell"], {"钢铁意志": 1})
        self.assertEqual(result["trade"]["buy"], {"摸头闪避": 1})
        self.assertEqual((result["trade"]["earned"], result["trade"]["balance"]), (30, 0))

    def test_minimum_sales(self):
        d = market({"钢铁意志": [5, 15]}, {"摸头闪避": 1}, 89, allowSell=True)
        result = solve(d)
        self.assertEqual(len(result["cards"]), 2)
        self.assertEqual(result["trade"]["sell"], {"钢铁意志": 2})
        self.assertEqual((result["trade"]["earned"], result["trade"]["balance"]), (60, 29))
        enough = solve(dict(d, pt=120))
        self.assertEqual(enough["trade"]["sell"], {})

    def test_sell_by_rarity_before_level_and_keep_equipped(self):
        held = {"战歌起": [1, 30], "限流": [1, 25], "记仇": [1, 20],
                "钢铁意志@9": [1, 15], "钢铁意志": [1, 30]}
        d = market(held, {"心之壁": 1}, 300, allowSell=True)
        # 绿色即使调高上限或升至 9 级也优先于蓝色。只保留方案中实际使用的副本。
        trade = score(d, {0: 0}, {2: "心之壁"}, [])["trade"]
        self.assertEqual(trade["sell"], {"钢铁意志": 1, "钢铁意志@9": 1})
        trade = score(d, {0: 0}, {2: "心之壁", 12: "钢铁意志"}, [])["trade"]
        self.assertEqual(trade["sell"], {"钢铁意志@9": 1, "记仇": 1})
        with self.assertRaises(ValueError):
            solve(market({}, {"限流": 1}, 0), ({0: 0}, {2: "限流"}, []))

    def test_equal_score_changes_disposition_to_save_rarer_card(self):
        # 把上限都设为 1，两种持卡上场效果相同。优先保留蓝卡，卖绿卡补差价。
        d = market({"钢铁意志": [1, 1], "记仇": [1, 1]}, {"摸头闪避": 1},
                   90, allowSell=True, required=["摸头闪避"])
        r = solve(d)
        self.assertTrue(r["optimal"])
        self.assertEqual(r["trade"]["sell"], {"钢铁意志": 1})
        self.assertEqual(r["trade"]["buy"], {"摸头闪避": 1})

    def test_free_tie_and_required_shop_trait(self):
        d = market({"钢铁意志": [2, 15]}, {"意志轰炸": 2}, 120)
        self.assertEqual(solve(d)["trade"]["buy"], {})
        d = market({}, {"摸头闪避": 1}, 120, required=["摸头闪避"])
        validate(d)
        for calculate in (solve, solve_browser):
            result = calculate(d)
            self.assertEqual(result["cards"][2]["code"], "摸头闪避")
            self.assertEqual(result["trade"]["cost"], 120)
        with self.assertRaises(ValueError):
            solve(dict(d, pt=119))

    def test_invalid_market_data(self):
        d = market({"钢铁意志": [1, 15]}, {"记仇": 1}, 120)
        for change in ({"pt": -1}, {"pt": True}, {"pt": 1.5}, {"allowSell": "false"},
                       {"shop": {"未知卡": 1}}, {"shop": {"钢铁意志": 0}},
                       {"shop": {"记仇": 33}}, {"shop": {"记仇": True}},
                       {"prices": {"20": -1}}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate(dict(d, **change))

    def test_exhaustive_market_all_modes(self):
        d = market({"意志避险": [1, 15], "意志轰炸": [1, 15]},
                   {"钢铁意志": 1, "摸头闪避": 1, "战歌起": 1}, 90, allowSell=True)
        d["people"][0]["base"] = [2, 4, 1, 0]
        prices = {"钢铁意志": 60, "摸头闪避": 120, "战歌起": 1000}
        all_cards = {**d["stock"], "钢铁意志": [1, 15], "摸头闪避": [1, 20], "战歌起": [1, 30]}
        plain = dict(d, stock=all_cards, shop={}, allowSell=False)
        candidates = []
        for pair in product([None, *all_cards], repeat=2):
            layout = {p: c for p, c in zip([2, 12], pair) if c}
            used = Counter(layout.values())
            if any(n > 1 for n in used.values()):
                continue
            cost = sum(prices.get(k, 0) for k in used)
            spare = len(d["stock"].keys() - used.keys())
            if cost <= 90 + spare * 30:
                candidates.append((score(plain, {0: 0}, layout, []), cost))
        limits = {k: max(a["metrics"][k] for a, _ in candidates) for k in WEIGHTS}
        for mode in ("star", "sum", "min", "top3", "mix"):
            with self.subTest(mode=mode):
                def rank(result, cost):
                    value = (sum(rating(result["metrics"], limits).values())
                             if mode == "mix" else result["values"][mode])
                    return value, result["total"], -cost

                r = solve(dict(d, mode=mode))
                self.assertEqual(rank(r, r["trade"]["cost"]), max(rank(*c) for c in candidates))
                if mode == "mix":
                    self.assertEqual(r["reference"], limits)
                layout = {p: c["code"] for p, c in r["cards"].items()}
                self.assertEqual(r["trade"], score(d, {0: 0}, layout, [])["trade"])
