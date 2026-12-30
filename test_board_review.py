"""固定实盘只读复算、商店同名上限和进度。"""

from copy import deepcopy
import unittest
from uuid import uuid4

from app import app, search_state
from board_review import review_board
from rules import BOXES, SAMPLE, VARIANTS
from solver import solve
from test_optimizer import game
from trade import available_stock


def region():
    codes = "限流 暴言 年功序列 记仇@3 限流 先手必胜 奖池叠加 正面压制 精准格挡 全面戒备 心眼 摸头闪避".split()
    cards = [dict(pos=p, code=k, actual=v) for p, k, v in zip(
        [1, 2, 6, 9, 12, 15, 16, 17, 19, 20, 29, 33], codes,
        [14, 12, 10, 18, 17, 11, 12, 12, 16, 17, 13, 11])]
    d = game([], {}, grid=BOXES["区域骑士"]["pve"], count=1, teamSense=1382, box="区域骑士",
             people=[dict(logic=456, will=625, sense=295, base=[666, 516, 582, 160]),
                     dict(logic=435, will=302, sense=283, base=[562, 127, 443, 296])])
    return dict(game=d, cards=cards, units=[dict(pos=7, index=0), dict(pos=21, index=1)], actualTotal=169)


class TestBoardReview(unittest.TestCase):
    def test_fourth_candidate_in_review(self):
        p = region()
        p["game"]["people"] *= 2
        p["units"][1]["index"] = 3
        checked = review_board(p)
        self.assertEqual(checked["total"], 169)
        self.assertEqual([u["index"] for u in checked["people"]], [0, 3])
        p["units"].extend([dict(pos=0, index=1), dict(pos=4, index=2)])
        with self.assertRaisesRegex(ValueError, "1～3 台"):
            review_board(p)

    def test_original_and_level_change(self):
        check = region()
        before = deepcopy(check)
        r = review_board(check)
        self.assertEqual((r["delta"], r["total"], r["observedSum"]), (0, 169, 169))
        self.assertTrue(all(c["delta"] == 0 for c in r["cards"].values()))
        self.assertEqual(check, before)
        check["cards"][3]["code"] = "记仇"
        r = review_board(check)
        self.assertEqual((r["delta"], r["cards"][9]["delta"]), (-2, -2))
        check["game"].pop("teamSense")
        self.assertEqual(review_board(check)["total"], 130)

    def test_unknown_and_zero(self):
        d = region()
        d.pop("actualTotal")
        self.assertEqual(review_board(d)["actualTotal"], 169)
        d["cards"][0]["actual"] = None
        r = review_board(d)
        self.assertIsNone(r["delta"])
        self.assertIsNone(r["cards"][1]["delta"])
        d["cards"][0]["actual"] = 0
        self.assertEqual(review_board(d)["delta"], 14)
        d["actualTotal"] = 169
        self.assertEqual(review_board(d)["observedSum"], 155)

    def test_review_endpoint(self):
        client = app.test_client()
        self.assertEqual(client.post("/review", json=region()).json["cards"]["9"]["star"], 18)
        self.assertEqual(client.post("/review", json={}).status_code, 400)
        d = region()
        d["game"]["dbVersion"] = "stale"
        self.assertEqual(client.post("/review", json=d).status_code, 409)
        for field, changes in [("cards", dict(pos=7)), ("cards", dict(pos=2)), ("cards", dict(actual=-2)),
                               ("cards", dict(actual=3.4)), ("cards", dict(code="不存在")),
                               ("units", dict(index=1)), ("units", dict(pos=35)), ("units", dict(index=None))]:
            p = region()
            p[field][0].update(changes)
            self.assertEqual(client.post("/review", json=p).status_code, 400)

    def test_custom_cap_and_shop(self):
        p = region()
        p["cards"][3]["code"] = "记仇"
        d = p["game"]
        d["stock"]["记仇@3"] = [1, 15]
        self.assertEqual(review_board(p)["cards"][9]["lost"], 1)
        placed = {c["pos"]: c["code"] for c in p["cards"]}
        d["grid"] = "LOOLSL" "OTOTLL" "TOOOOT" "LTTOTL" "SLLOOT" "LLSTOL"
        d.update(count=2, mode="star", shop={"记仇": 1}, pt=120)
        for code in placed.values():
            if code != "记仇":
                d["stock"].setdefault(code, [0, VARIANTS[code]["cap"]])[0] += 1
        self.assertEqual(available_stock(d)["记仇"], [1, 15])
        result = solve(d, ({0: 7, 1: 21}, placed, []))
        self.assertEqual((result["total"], result["trade"]["cost"]), (166, 120))
        self.assertEqual(result["cards"][9]["star"], 15)

    def test_progress_and_skip(self):
        d = game([0,1,2,6,7,8,12,13], {"限流":[1,25], "贴贴":[1,15], "鲸落":[1,15], "精准格挡":[1,20]})
        rows = []
        r = solve(d, progress=rows.append)
        self.assertTrue(r["optimal"])
        self.assertEqual(set(r["provenMetrics"]), set(r["metrics"]))
        self.assertLess(r["timing"]["calls"], 6)
        self.assertTrue(any(row["phase"] == "mix" and "value" in row for row in rows))
        token = str(uuid4())
        with app.test_client() as client:
            response = client.post("/solve", json=d, headers={"X-Search-Id":token})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(client.get("/progress/"+token).json, {})
        self.assertNotIn(token, search_state)
        bound = solve(dict(SAMPLE, mode="star"))
        self.assertEqual((bound["total"], bound["timing"]["calls"], bound["bound"]), (57, 0, 57))

    def test_zero_reference_still_optimizes_stars_and_cost(self):
        # 四个可放卡的孤立格均不接触机体，五项原始分为零。
        d = game([0,1,6,7,3,5,18,20], {}, shop={"钢铁意志": 1}, pt=60, mode="mix", seconds=2)
        d["people"][0].update(attack=0, pressure=0)
        r = solve(d)
        self.assertEqual((r["values"]["mix"], r["total"], r["trade"]["cost"]), (0, 4, 60))
        self.assertTrue(r["optimal"])
