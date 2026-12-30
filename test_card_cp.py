"""V2 端到端测试，不写实际卡库。"""
from contextlib import contextmanager, ExitStack
from copy import deepcopy
from itertools import permutations
import json
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from app import app
import card_db
import rules
from solver import solve, upper_stars
from test_optimizer import game

ROOT = Path(__file__).resolve().parent


@contextmanager
def using(db):
    """经实际 JSON 载入器编译临时卡库，测试结束恢复所有字典。"""
    with TemporaryDirectory() as path, ExitStack() as patches:
        file = Path(path) / "cards.v2.json"
        file.write_text(json.dumps(db, ensure_ascii=False), encoding="utf8")
        _, cards, variants, programs, _ = card_db.load_database(file)
        plans = {k: rules._plan(program) for k, program in programs.items()}
        for target, value in ((rules.CARDS, cards), (rules.VARIANTS, variants),
                              (rules.PROGRAMS, programs), (rules._PLANS, plans)):
            patches.enter_context(patch.dict(target, value, clear=True))
        yield


def custom():
    db = deepcopy(card_db.DATABASE)
    db["cards"]["lab:combo"] = json.loads((ROOT/"docs/card-rules/advanced.card.json").read_text(encoding="utf8"))
    return db


class TestCompiler(unittest.TestCase):
    def test_region_knight_real_board(self):
        # 实盘已开 F3。保留两台机体各自感知，只给全队条件提供额外输入。
        cells = [1, 2, 6, 9, 12, 15, 16, 17, 19, 20, 29, 33]
        layout = dict(zip(cells, "限流 暴言 年功序列 记仇 限流 先手必胜 奖池叠加 正面压制 精准格挡 全面戒备 心眼 摸头闪避".split()))
        stock = {k: [1, rules.VARIANTS[k]["cap"]] for k in layout.values()}
        stock["限流"][0] = 2
        d = game([], stock, mode="star", box="区域骑士", count=2,
                 grid="LOOLSL" "OTOTLL" "TOOOOT" "LTTOOL" "SLLOOT" "LLSTOL",
                 people=[dict(logic=456, will=625, sense=295, base=[666,516,582,160], attack=337, pressure=5232),
                         dict(logic=435, will=302, sense=283, base=[562,127,443,296], attack=284, pressure=3920)])
        units = {0: 7, 1: 21}
        original = self.check_fixed(d, units, layout)
        self.assertEqual(original["teamSense"], 578)
        self.assertEqual(original["total"], 130)
        d["teamSense"] = 1382
        self.assertEqual(self.check_fixed(d, units, layout)["total"], 167)
        stock["记仇@3"] = stock.pop("记仇")
        layout[9] = "记仇@3"
        result = self.check_fixed(d, units, layout)
        self.assertEqual((result["total"], result["logic"], result["teamSense"]), (169, 891, 1382))
        self.assertEqual([result["cards"][p]["star"] for p in cells],
                         [14,12,10,18,17,11,12,12,16,17,13,11])
        self.assertEqual(result["cards"][9]["sources"]["骑士直觉"], 4)
        self.assertEqual(result["cards"][33]["sources"]["A2年功序列"], 1)
        self.assertEqual(result["best"], [1511, 854, 950, 465])

    def test_sense_scopes(self):
        db = custom()
        card = db["cards"]["lab:combo"]
        card["rules"] = [dict(id="scopes", effects=[dict(op="addStars", to="self",
            value="roster.sense // 300 + sum(team.sense) // 200 + max(adj.sense) // 100")])]
        k = card["name"]
        d = game([0,1,2,6,7], {k:[1,30]}, mode="star", teamSense=1382)
        d["people"][0]["sense"] = 295
        with using(db):
            for sense, expected in [(1199,10), (1200,11), (1382,11), (0,7)]:
                d["teamSense"] = sense
                result = solve(d)
                self.assertTrue(result["optimal"])
                self.assertEqual(result["total"], expected)
                self.assertLessEqual(expected, upper_stars(d))
        for bad in (-1, 39997, True, 1.5, None):
            with self.assertRaisesRegex(ValueError, "全队总感知"):
                rules.validate(dict(d, teamSense=bad))

    def check_fixed(self, d, units, layout):
        expected = rules.score(d, units, layout, [])
        self.assertLessEqual(expected["total"], upper_stars(d))
        actual = solve(d, (units, layout, []))
        self.assertTrue(actual["optimal"])
        self.assertFalse(actual["fallback"])
        self.assertEqual(actual["timing"]["calls"], 1)
        self.assertEqual(actual["cards"], expected["cards"])
        return actual

    def test_json_changes_model(self):
        db = deepcopy(card_db.DATABASE)
        card = db["cards"]["vc:94301"]
        card["name"] = "全新名称"
        d = game(range(36), {"全新名称":[1,30],"洞察要害":[1,15],"意志轰炸":[3,15],"钢铁意志":[1,15]},
                 count=2, mode="star")
        d["people"] = [dict(d["people"][0], will=w) for w in (199,400)]
        layout = {8:"全新名称",14:"洞察要害",2:"钢铁意志",20:"意志轰炸",13:"意志轰炸",15:"意志轰炸"}
        for stars, expected in [(5,48),(8,60)]:
            card["rules"][0]["effects"][0]["value"] = stars
            with using(db):
                r = self.check_fixed(d, {0:0,1:3}, layout)
                self.assertEqual(r["total"], expected)
                self.assertEqual(r["cards"][8]["sources"]["C2全新名称"], stars+4)

    def test_zero_base_shared_expression(self):
        db = custom()
        card = db["cards"]["lab:combo"]
        card["levels"][0]["stars"] = 0
        card["rules"] = [dict(id="shared", effects=[
            dict(op="addStars", to="self", value="count(n8)"),
            dict(op="addStars", to="self", value=1),
            dict(op="addStars", to="n8", value="count(n8)"),
        ])]
        name = card["name"]
        d = game([0, 1, 2, 6, 7, 8], {name: [2, 30]}, mode="star")
        with using(db):
            r = self.check_fixed(d, {0: 0}, {2: name, 8: name})
            self.assertEqual(r["total"], 9)

    def test_advanced_and_exclusive(self):
        db = custom()
        db["cards"]["vc:91303"]["tags"] = ["support"]
        name = "联动试验卡@2"
        grid = "O"*14+"T"+"O"*21
        d = game(range(36), {name:[1,30],"洞察要害":[1,15],"意志轰炸":[2,15],"钢铁意志":[1,15]},
                 count=2, mode="star", grid=grid)
        d["people"] = [dict(d["people"][0], will=w) for w in (199,9999)]
        layout = {8:name,14:"洞察要害",13:"意志轰炸",15:"意志轰炸"}
        with using(db):
            for block, expected in [(False,[6,6,3,3]),(True,[1,2,0,0])]:
                if block:
                    layout[2] = "钢铁意志"
                r = self.check_fixed(d, {0:0,1:3}, layout)
                self.assertEqual([r["cards"][p]["sources"].get("C2联动试验卡",0)
                                  for p in (8,14,13,15)], expected)

    def test_custom_optimum_by_enumeration(self):
        db = custom()
        card = db["cards"]["lab:combo"]
        card["let"]["others"] = "board.same - self"
        card["rules"].append(dict(id="extra", when="self.level != 1 and count(others) > 0",
            effects=[dict(op="addStars", to="others | card(n8, 'vc:91401')",
                          value="min(9, target.level + target.base + self.base)")]))
        stock = {"联动试验卡@2":[1,30],"洞察要害@4":[1,21],"意志轰炸":[1,15],"钢铁意志":[1,15]}
        cells = {0,1,2,6,7,8,12,13}
        d = game(cells,stock,mode="star",grid="OOT"+game(cells,{})["grid"][3:])
        with using(db):
            best = 0
            for anchor, block in rules.BLOCK.items():
                if not block <= cells:
                    continue
                for n in range(5):
                    for spots in permutations(cells-block,n):
                        for codes in permutations(stock,n):
                            row = rules.score(d,{0:anchor},dict(zip(spots,codes)),[])
                            best = max(best,row["total"])
            r = solve(d)
            self.assertTrue(r["optimal"])
            self.assertEqual(r["timing"]["calls"],1)
            self.assertEqual(r["total"],best)
            self.assertLessEqual(best, upper_stars(d))

    def test_expression_boundaries(self):
        db = custom()
        card = db["cards"]["lab:combo"]
        card["levels"][1]["bonuses"]["attack"]=1000
        card["rules"]=[dict(id="targets",when="count(team) <= 2 and not (sum(adj.logic) < 1)",
            effects=[dict(op="addStars", to="(board - self) & (n4 | row | col)",
                value="max(0, choose(target.level >= 2, max(team.sense), target.base) - 1) // 2"),
                dict(op="addStars",to="self",value="200000 * count(n8)"),
                dict(op="addStars",to="board.special",value="count(card(board, 'vc:91401'))")])]
        name = "联动试验卡@2"
        d = game(range(36),{name:[1,30],"洞察要害@4":[1,22],"意志轰炸":[1,15]},mode="mix",
                 grid="OOT"+"O"*33)
        d["people"][0].update(attack=9999,sense=11)
        with using(db):
            result = self.check_fixed(d,{0:0},{2:name,3:"洞察要害@4",8:"意志轰炸"})
            self.assertEqual(result["cards"][2]["star"],30)
            self.assertEqual(result["cards"][3]["sources"]["C1联动试验卡"],5)
            self.assertGreater(result["metrics"]["attack"],30000000)

    def test_random_fixed(self):
        rng = Random(123)
        for case in range(24):
            cells = set(range(36))
            units = {}
            for i in range(case%3+1):
                anchor = rng.choice([p for p,b in rules.BLOCK.items() if b<=cells])
                units[i] = anchor
                cells -= rules.BLOCK[anchor]
            layout = dict(zip(rng.sample(sorted(cells),8),rng.sample(list(rules.VARIANTS),8)))
            d = game(range(36),{k:[1,rng.choice((1,15,30,99))] for k in layout.values()},
                     count=len(units),mode="mix",grid="OT"*18)
            d["people"]=[dict(d["people"][0],will=rng.randrange(1000),sense=rng.randrange(2000),
                              logic=rng.randrange(2000)) for _ in units]
            self.check_fixed(d,units,layout)

    def test_reject_bad_input(self):
        db = custom()
        for value in ["max(adj.will) // 0","count(n4) * count(n8)","target.stars","missing",
                      "count(card(board, 'unknown:card'))","max(adj.will) - 1"]:
            db["cards"]["lab:combo"]["rules"][0]["effects"][0]["value"] = value
            with self.assertRaisesRegex(ValueError,"lab:combo"), using(db):
                self.fail(value)
        with app.test_client() as client:
            self.assertEqual(client.get("/data").json["dbVersion"],card_db.DB_VERSION)
            self.assertEqual(client.post("/solve",json=dict(rules.SAMPLE,dbVersion="old")).status_code,409)
