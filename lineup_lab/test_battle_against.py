"""策略、场景和回合分开验证。"""
import unittest

from lineup_lab.battle_against import PANEL, Side, clash, demo, scene_points, settle_match, settle_round


class AgainstTests(unittest.TestCase):
    def test_all_tactic_pairs(self):
        # 顺序为破招、格挡、会心、闪避，左方倍数。右方取矩阵转置。
        m = ((1, 2, 1, 1), (1, 1, 2, 1), (1, 1, 1, 2), (2, 1, 1, 1))
        ids = (187, 186, 184, 185)
        for i, left in enumerate(PANEL):
            for j, right in enumerate(PANEL):
                a = clash(Side(left, (100, 101, 102, 103)), Side(right, (200, 201, 202, 203)))
                x, y = a["sides"]
                self.assertEqual((x["numeric"], y["numeric"]), (ids[i], ids[j]))
                self.assertEqual((x["points"], y["points"]), ((100+i)*m[i][j], (200+j)*m[j][i]))

    def test_primary_and_max_use_selected_dimension_only(self):
        enemy = Side("格挡", (1, 700, 2, 1))
        args = ("破招", (300, 999, 1, 0), ((400, 0, 0, 0), (100, 900, 0, 0)))
        self.assertEqual(clash(Side(*args), enemy)["winner"], 1)
        selected = clash(Side(*args, greatest=True), enemy, round_number=5)
        self.assertEqual(selected["sides"][0]["points"], 800)
        self.assertEqual(selected["opening_score"], [30, 0])
        self.assertEqual(clash(Side(*args, greatest=True), enemy, first=False,
                               expression=True)["winner"], 1)

    def test_priority_and_ties(self):
        stronger = Side("破招", (700,) * 4)
        weak = Side("破招", (100,) * 4, priority=True)
        self.assertEqual(clash(weak, stronger)["winner"], 0)
        self.assertEqual(clash(weak, stronger, first=False)["winner"], 1)
        rival = Side("破招", (700,) * 4, priority=True)
        self.assertEqual(clash(weak, rival)["winner"], 1)
        self.assertIsNone(clash(weak, weak)["winner"])
        self.assertEqual(clash(weak, weak, tie_pick=1)["opening_score"], [0, 30])
        self.assertEqual(clash(weak, weak, tie_pick=0)["opening_score"], [30, 0])

    def test_registration_and_expression(self):
        a = Side("破招", (500,) * 4, raw=(300, 0, 150, 30))
        b = Side("格挡", (400,) * 4, raw=(120, 0, 200, 90))
        failed = clash(a, b, registered=False)
        self.assertEqual(failed["candidate"], 0)
        self.assertIsNone(failed["winner"])
        self.assertFalse(failed["first_win_event"])
        self.assertEqual(failed["opening_score"], [0, 0])
        res = clash(a, b, first=False, expression=True, forced="会心")
        self.assertEqual(res["winner"], 1)
        self.assertEqual(res["opening_score"], [0, 0])
        self.assertEqual([s["points"] for s in res["sides"]], [150, 200])
        self.assertEqual(res["sides"][0]["numeric"], 110)
        self.assertFalse(res["first_win_event"])

    def test_point_event_direction(self):
        for k, event in ((8000401,"会心"), (8000501,"破招"), (8002101,"格挡"), (8002201,"闪避")):
            for attacker in (0,1):
                winner = attacker if event in ("会心","破招") else 1-attacker
                self.assertEqual(scene_points(k,event,attacker)[winner], 35)
                self.assertEqual(scene_points(k,"普通",attacker), [0,0])
        self.assertEqual(demo()["points"], [30,35])
        self.assertEqual(demo()["settlement"]["winner"], 1)

    def test_score_and_match_tie_are_different(self):
        self.assertEqual(settle_round((35, 35), 1, (2, 0))["round_wins"], [2,1])
        self.assertEqual(settle_round((42, 42), None)["winner"], 0)
        self.assertEqual(settle_match((20, 200), (1, 1))["winner"], 0)
        self.assertEqual(settle_match((20, 200), (1, 2))["winner"], 1)
        self.assertEqual(settle_match((0, 50), (2, 1))["winner"], 1)
        self.assertEqual(settle_match((20, 0), (0, 2))["winner"], 0)
        self.assertEqual(settle_match((0, 0), (2, 1))["winner"], 1)
        self.assertEqual(settle_match((0, 50), (2, 1), forced_index=0)["winner"], 0)

    def test_fail_closed(self):
        a = Side("会心", (300,)*4)
        self.assertEqual(clash(Side("会心", (300.5,)*4), a)["winner"], 0)
        with self.assertRaises(ValueError):
            Side("会心", (300,)*4, raw=(300.5,)*4)
        for kwargs in ({"forced":"会心"}, {"expression":True}, {"round_number":0},
                       {"tie_pick":2}, {"expression":True, "first":False, "forced":"会心"}):
            with self.assertRaises(ValueError):
                clash(a, a, **kwargs)
        with self.assertRaises(ValueError):
            scene_points(8000201, "普通", 0)
        with self.assertRaises(ValueError):
            Side("无", (500,)*4)
        with self.assertRaises(ValueError):
            Side("破招", (500,400,-1,20))
        with self.assertRaises(ValueError):
            settle_match((400,400), (0,0), forced_index=3)
