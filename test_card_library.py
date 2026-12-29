"""可视化编辑器的卡库接口、求解与请求隔离，全部数据仅驻留内存。"""
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier

from app import app
from card_db import DATABASE, DB_VERSION, DEFAULT_LIBRARY, active_library, compile_library
from rules import score, using_library
from solver import solve, solve_browser, upper_stars
from test_optimizer import game


def card(name="自定义卡", stars=1, bonus=3):
    return dict(
        name=name, kind="break", rarity="green",
        levels=[dict(level=1, stars=stars, bonuses={"attack": 2.8})], trait=None,
        rules=[dict(id="gain", effects=[dict(op="addStars", to="self", value=bonus)])],
    )


def single(stars):
    return game([0, 1, 2, 6, 7], {"自定义卡": [1, 15]}, mode="star", seconds=1,
                cardOverrides={"user:test": card(stars=stars)})


class TestCardLibrary(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def submit(self, overrides):
        return self.client.post("/card-library", json=dict(cardOverrides=overrides))

    def test_round_trip_all_builtin_cards(self):
        data = self.client.get("/data").json
        saved = self.submit(data["library"]["cards"]).json
        self.assertEqual(saved["cards"], data["cards"])
        self.assertEqual(saved["variants"], data["variants"])

    def test_view_version_and_restore(self):
        data = self.client.get("/data").json
        self.assertEqual(data["library"], DATABASE)
        empty = {k: data[k] for k in ("cards", "variants", "dbVersion")}
        overrides = {"vc:93401": card("新版暴言"), "user:test": card()}
        saved = self.submit(overrides).json
        self.assertNotIn("暴言", saved["cards"])
        self.assertNotIn("暴言@2", saved["variants"])
        self.assertEqual(saved["cards"]["新版暴言"]["id"], "vc:93401")
        self.assertEqual(saved["variants"]["自定义卡"]["bonuses"], {"攻击": 28})
        version = saved["dbVersion"]
        self.assertNotEqual(version, DB_VERSION)
        self.assertEqual(compile_library(dict(reversed(overrides.items()))).version, version)
        d = dict(single(1), dbVersion=version, cardOverrides=overrides)
        self.assertEqual(self.client.post("/solve", json=d).json["total"], 7)
        overrides["user:test"] = card(stars=2)
        stale = self.client.post("/solve", json=d)
        self.assertEqual(stale.status_code, 409)
        self.assertIn("卡库版本", stale.json["error"])
        self.assertEqual(self.submit({}).json, empty)
        self.assertEqual(self.client.get("/data").json, data)

    def test_custom_purchase_trait_and_cross_reference(self):
        supporter = card("后援")
        supporter["rules"][0].update(
            when="count(card(board, 'user:lead')) == 1",
            effects=[dict(op="addStars", to="card(board, 'user:lead')", value="2 * target.level")])
        lead = card("主攻", bonus="choose(self.special, 4, 0)")
        lead["cap"] = 40  # 自定星数上限不影响绿色卡的买入价。
        lead["levels"].append(dict(level=2, stars=3, bonuses={}))
        lead["trait"] = dict(activation="special", effect="开场", normal="", win="", params={})
        overrides = {"user:back": supporter, "user:lead": lead}
        saved = self.submit(overrides).json
        self.assertEqual(saved["variants"]["主攻@2"]["rarityCap"], 15)
        d = game([], {"后援": [1, 15]}, mode="star", grid="OOTXXX" "OOXXXX" "OXXXXX" + "X" * 18,
                 shop={"主攻@2": 1}, pt=60, required=["主攻"],
                 cardOverrides=overrides, dbVersion=saved["dbVersion"])
        result = self.client.post("/solve", json=d).json
        self.assertEqual(result["total"], 15)
        self.assertEqual(result["traits"], ["主攻"])
        self.assertEqual(result["trade"]["cost"], 60)
        self.assertEqual(result["cards"]["2"]["sources"]["A3后援"], 4)
        self.assertIn("引用不存在", self.submit({"user:back": supporter}).json["error"])

    def test_reject_bad_drafts_before_solving(self):
        cases = [
            None, [], {"user:test": {}}, {"wrong": card()}, {"user:x": card("记仇")},
            {"user:x": dict(card(), levels=[dict(level=1, stars=2, bonuses={"attack": 1.23})])},
            {"user:x": dict(card(), rules=card()["rules"] * 33)},
            {"user:x": dict(card(), extra="未知字段")},
            {"user:x": dict(card(), rules=[dict(id="x", effects=[{}])])},
            {"user:x": dict(card(), aliases=["甲" * 180000])},
            {"user:x": dict(card(), tags=["甲" * 20000], levels=[
                dict(level=i, stars=1, bonuses={}) for i in range(1, 100)
            ])},
        ]
        for name in (" ", "<b>伪造", "甲@3", "constructor", "__proto__", "toString", "隐\u202e藏"):
            cases.append({"user:test": card(name)})
        for i, overrides in enumerate(cases):
            with self.subTest(index=i):
                response = self.submit(overrides)
                self.assertEqual(response.status_code, 400)
                self.assertTrue(response.json["error"])
                d = dict(single(1), cardOverrides=overrides)
                self.assertEqual(self.client.post("/solve", json=d).status_code, 400)
        for bad in (b'{', b'{"cardOverrides":{},"cardOverrides":{}}', b'{"cardOverrides":NaN}'):
            response = self.client.post("/card-library", data=bad, content_type="application/json")
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.json["error"])
        for route in ("/card-library", "/solve"):
            response = self.client.post(route, data=b" " * (1024 * 1024 + 1), content_type="application/json")
            self.assertEqual(response.status_code, 413)
            self.assertIn("1 MiB", response.json["error"])
        invalid = card(bonus="__import__('os')")
        error = self.submit({"user:test": invalid}).json["error"]
        self.assertIn("第 1 条规则的第 1 个效果加星数", error)
        self.assertIn("rules[0].effects[0].value", error)

    def test_overlapping_scopes_and_fallback(self):
        ready = Barrier(2, timeout=5)

        def replay(stars):
            d = single(stars)
            with using_library(d):
                ready.wait()
                result = score(d, {0: 0}, {2: "自定义卡"}, [])
                self.assertEqual(upper_stars(d), result["total"])
                self.assertEqual(app.test_client().get("/data").json["dbVersion"], DB_VERSION)
                ready.wait()
            self.assertIs(active_library.get(), DEFAULT_LIBRARY)
            return result["total"]

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(list(pool.map(replay, [1, 4])), [7, 10])
        d = single(4)
        before = deepcopy(d)
        self.assertEqual(solve_browser(d)["total"], 10)
        self.assertEqual(d, before)
        with self.assertRaises(ValueError):
            solve(dict(d, required=["无效"]))
        self.assertIs(active_library.get(), DEFAULT_LIBRARY)
        self.assertNotIn("自定义卡", DEFAULT_LIBRARY.variants)


if __name__ == "__main__":
    unittest.main()
