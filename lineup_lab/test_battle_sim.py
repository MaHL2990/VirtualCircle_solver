"""5.2 整局状态推进、边界、可重放性和跨场景隔离。"""
from copy import deepcopy
import json
import unittest

from lineup_lab.battle_config import validate
from lineup_lab.battle_match import Match
from lineup_lab.battle_scenes import NAMES
from lineup_lab.battle_sim import demo_config, process, simulate


def fixture():
    def side(i):
        member = dict(name="甲乙"[i], panel=[400]*4, attack=80, guard=1000, averagePP=10,
                      moves=[dict(name="单击", power=1.25, cost=25, result="普通")])
        return dict(hp=5000, members=[member], tactics=[("格挡", "会心")[i]])
    return dict(rounds=1, ap=[1], scenes=[8000401], teams=[side(0), side(1)], params={})


def events(replay, kind, side=0):
    return [e for e in replay["events"] if e["team"] == side and e["kind"] == kind]


class DynamicTests(unittest.TestCase):
    def setUp(self):
        self.cfg = fixture()
        self.left, self.right = self.cfg["teams"]
        self.me = self.left["members"][0]
        self.other = self.right["members"][0]
        self.move = self.me["moves"][0]

    def play(self):
        return simulate(self.cfg)["replay"]

    def test_hand_calculation_and_fresh_start(self):
        self.other["moves"][0].update(result="会心", cost=100)
        self.other["stats"] = {"231": .5}
        self.me.update(guard=60, stats={"260": .25})
        self.left.update(hp=1000)
        replay = self.play()
        self.assertEqual(replay["events"][0]["hp"], [1000, 5000])
        self.assertEqual(replay["events"][0]["guard"], [60, 1000])
        self.assertEqual(events(replay, "出招")[0]["pp"], [75, 0])
        self.assertEqual(events(replay, "命中", 1)[0]["hpLoss"], 67.5)
        self.assertEqual(replay["hp"], [932.5, 5000])
        self.assertEqual(replay["rounds"][0]["points"], [30, 35])
        self.assertEqual((replay["roundWins"], replay["winner"]), ([0, 1], 1))

    def test_zero_hp_cancels_remaining_segments_and_round(self):
        self.cfg.update(rounds=3, ap=[1]*3)
        self.right["hp"] = 20
        self.other["guard"] = 0
        self.move.update(power=10, hits=4)
        replay = self.play()
        self.assertEqual(replay["turns"], 1)
        self.assertEqual(len(events(replay, "命中")), 1)
        self.assertEqual(replay["hp"], [5000, 0])
        self.assertEqual(replay["roundWins"], [0, 0])
        self.assertTrue(replay["rounds"][0]["interrupted"])

    def test_segments_share_one_cost_and_optional_post(self):
        self.move.update(power=3, hits=3, cost=100, result="会心")
        replay = self.play()
        self.assertEqual(len(events(replay, "出招")), 1)
        hits = events(replay, "命中")
        self.assertEqual([h["reused"] for h in hits], [False, True, True])
        self.assertEqual([h["formula"] for h in hits], [80]*3)
        self.assertEqual(replay["rounds"][0]["points"], [65, 0])
        self.move["postPerHit"] = True
        self.assertEqual(self.play()["rounds"][0]["points"], [135, 0])
        self.move["reuse"] = False
        self.assertFalse(any(h["reused"] for h in events(self.play(), "命中")))

    def test_no_contact_no_damage_no_score(self):
        self.cfg["params"]["hitChance"] = 0
        self.move["result"] = "会心"
        replay = self.play()
        self.assertEqual(replay["rounds"][0]["points"], [30, 0])
        self.assertEqual(len(events(replay, "未接触")), 4)
        self.assertEqual(replay["events"][-1]["guard"], [1000, 1000])

    def test_cooldown_weight_priority_and_empty_candidates(self):
        self.move.update(cd=5, priority=1)
        self.me["moves"].append(dict(name="备选", power=1, cd=4))
        replay = self.play()
        self.assertEqual([e["move"] for e in events(replay, "出招")], ["单击", "备选"])
        self.assertEqual(events(replay, "让出")[0]["pp"][0], 0)
        self.move["cost"] = 0
        self.assertEqual(len(events(self.play(), "出招")), 1)

    def test_cache_replenishment_caps_and_second_payment(self):
        self.cfg.update(ap=[2])
        self.me.update(averagePP=14, effects=[dict(when="出招", stat="pp", value=1, limit=10)])
        self.move["cost"] = 24.5
        replay = self.play()
        self.assertEqual(events(replay, "取权")[1]["pp"][0], 105)
        self.assertEqual(events(replay, "出招")[4]["pp"][0], 80.5)
        self.cfg["params"]["ppCap"] = 10
        self.me.update(averagePP=1, effects=[dict(when="出招", stat="pp", value=-10)])
        self.move["cost"] = 5
        first = events(self.play(), "出招")[0]
        self.assertEqual((first["ap"][0], first["pp"][0]), (0, 5))

    def test_swap_after_break_and_recovery(self):
        self.other["guard"] = 60
        self.right["members"].append(dict(deepcopy(self.other), name="丙", guard=1000))
        self.cfg.update(rounds=2, ap=[1, 1], scenes=[8002301, -1])
        self.cfg["params"]["guardRecovery"] = .2
        replay = self.play()
        hits = events(replay, "命中")
        self.assertEqual((hits[0]["target"], hits[1]["target"]), ("乙", "丙"))
        self.assertEqual(events(replay, "换人", 1)[0]["active"], [0, 1])
        self.assertEqual(replay["rounds"][0]["points"], [120, 180])
        self.cfg["params"]["swapOnBreak"] = False
        self.assertFalse(events(self.play(), "换人", 1))

    def test_status_one_turn_stack_and_expiry(self):
        self.me["effects"] = [dict(when="轮初", stat="attack", value=80, duration=1),
                              dict(when="命中", stat="attack", value=40, limit=2)]
        hits = events(self.play(), "命中")
        self.assertEqual([e["formula"] for e in hits], [200, 150, 200, 200])
        self.me["effects"] = [dict(when="轮初", stat="破招", value=2000, target="对手")]
        self.right["tactics"] = ["自动"]
        self.assertEqual(self.play()["events"][2]["clash"]["winner"], 1)

    def test_guard_share_locks_and_execute(self):
        self.right["members"].append(dict(deepcopy(self.other), name="丙", share=1))
        self.other.update(guardLock=980)
        h = events(self.play(), "命中")[0]
        self.assertEqual((h["shared"], h["guardLoss"]), ([50], 20))
        self.right["hpLock"] = 10
        self.me["execute"] = [1, 5000]
        replay = self.play()
        self.assertEqual((replay["hp"][1], events(replay, "命中")[0]["route"]), (10, "execute"))

    def test_support_ultimate_and_scoring(self):
        self.cfg["params"].update(manaMax=10, mana1=1, ultimateRound=1)
        self.cfg["scenes"] = [8000701]
        self.me["ultimate"] = dict(name="奥义", power=1)
        self.left["members"].append(dict(deepcopy(self.me), name="丙", support=dict(name="援助", power=1)))
        replay = self.play()
        self.assertEqual(events(replay, "奥义")[0]["turn"], 1)
        self.assertEqual(len(events(replay, "连携")), 2)
        self.assertEqual(len(events(replay, "出招")), 4)
        self.assertEqual(replay["rounds"][0]["points"], [110, 0])

    def test_link_breaks_follow_members_on_both_sides_and_after_swaps(self):
        for main, team, bonus in ((self.me, self.left, 25), (self.other, self.right, 0)):
            main["moves"][0].update(cost=100, mana=0)
            team["members"].append(dict(deepcopy(main), name=main["name"]+"援",
                                        link=dict(maxRatio=2.5, allyBreak=20, enemyBreak=bonus)))
            main["guard"] = 60
        for reverse in (False, True):
            match = Match(validate(self.cfg), dict(id="test", enemy=None), 73, True, [0], reverse=reverse)
            replay = match.run()
            own = events(replay, "连携回复", int(reverse))
            other = events(replay, "连携回复", 1-int(reverse))
            self.assertEqual([e["value"] for e in own], [20, 25] if reverse else [25, 20])
            self.assertEqual([e["value"] for e in other], [20])
            final = replay["events"][-1]
            self.assertEqual(final["manaMax"], [[100, 40], [100, 40]])
            self.assertEqual(final["mana"][int(reverse)], [45, 0])
            self.assertEqual(final["mana"][1-int(reverse)], [20, 0])

    def test_link_counts_shared_guard_breaks_once_and_reports_actual_gain(self):
        self.me["link"] = dict(maxRatio=2.5, enemyBreak=25)
        self.me["effects"] = [dict(when="轮初", stat="mana", value=60)]
        self.other["guard"] = 40
        self.right["members"].append(dict(deepcopy(self.other), name="丙", share=1))
        replay = self.play()
        gains = events(replay, "连携回复")
        self.assertEqual([(e["target"], e["value"]) for e in gains], [("乙", 25), ("丙", 15)])
        self.assertEqual(gains[-1]["mana"][0], [100])

    def test_link_uses_personal_cap_for_traits_charge_and_support(self):
        self.move["mana"] = 1
        self.left["members"].append(dict(deepcopy(self.me), name="丙", link=dict(maxRatio=2.5),
                                         effects=[dict(when="轮初", stat="mana", value=40)]))
        self.left["traits"] = [dict(name="贴贴", strategy="格挡", event="round", stat="连携",
                                    side="ally", op="recoverRatio", amount=.25, winAmount=.25)]
        replay = self.play()
        self.assertEqual(events(replay, "特性")[0]["mana"][0], [0, 65])
        self.assertEqual([e["mana"][0][1] for e in events(replay, "收招")], [77.5, 90, 100, 0, 12.5])
        self.assertEqual(len(events(replay, "连携")), 1)

    def test_optional_link_validation(self):
        self.assertNotIn("link", validate(self.cfg)["teams"][0]["members"][0])
        self.assertNotIn("manaMax", self.play()["events"][0])
        for invalid in (None, {}, {"maxRatio": 0}, {"maxRatio": True}, {"maxRatio": 101},
                        {"maxRatio": 1, "allyBreak": -1}, {"maxRatio": 1, "enemyBreak": float("nan")},
                        {"maxRatio": 1, "typo": 3}):
            self.me["link"] = invalid
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "link"):
                validate(self.cfg)
        self.me["link"] = dict(maxRatio=2.5, allyBreak=20)
        self.assertEqual(validate(self.cfg), validate(validate(self.cfg)))

    def test_all_scenes_and_temporal_consistency(self):
        for scene in (*NAMES, -1, 0):
            with self.subTest(scene=scene):
                self.cfg["scenes"] = [scene]
                replay = self.play()
                self.assertEqual(replay["rounds"][0]["points"], replay["events"][-1]["points"])
                self.assertEqual([e["seq"] for e in replay["events"]], list(range(1, len(replay["events"])+1)))
                for event in replay["events"]:
                    self.assertFalse(any(n < 0 for key in ("guard", "hp", "ap", "points") for n in event[key]))

    def test_trait_steps_and_opening_bonus(self):
        self.move.update(result="会心", skill=True)
        self.left["tactics"] = ["会心"]
        self.left["traits"] = [
            dict(name="会心一击", strategy="会心", event="crit", stat="会心伤害",
                 side="ally", op="ratio", amount=.1, winAmount=.25),
            dict(name="磨刀石", strategy="破招", event="attack", stat="破招",
                 side="ally", op="ratio", amount=.125, winAmount=.2, cap=.25, winCap=.4),
            dict(name="大发明家", strategy="会心", event="crit", stat="行动值", side="ally",
                 op="recover", amount=.1, winAmount=.25, oncePerRound=True)]
        replay = self.play()
        self.assertEqual([h["formula"] for h in events(replay, "命中")], [125]*5)
        rows = events(replay, "特性")
        self.assertEqual([r["value"] for r in rows if r["stat"] == "破招"], [.125, .125])
        self.assertEqual([r["pp"][0] for r in rows if r["stat"] == "行动值"], [100])

    def test_break_bonus_only_changes_direct_hp(self):
        self.me.update(panel=[800]*4)
        self.move.update(result="破招", cost=100)
        self.other.update(guard=60)
        self.left["traits"] = [dict(name="记仇", strategy="破招", event="break", stat="同接伤害",
                                    side="ally", op="ratio", amount=.5, winAmount=1)]
        h = events(self.play(), "命中")[0]
        self.assertEqual(h["hpLoss"], 115)  # 40 溢出 + 100 × 0.5 × 1.5

    def test_trait_block_guard_recovery_and_mana(self):
        self.right["members"].append(dict(deepcopy(self.other), name="丙"))
        self.right["traits"] = [
            dict(name="贴贴", strategy="会心", event="round", stat="连携",
                 side="ally", op="recoverRatio", amount=.2, winAmount=.5),
            dict(name="提前待机", strategy="格挡", event="block", stat="抗压",
                 side="ally", op="recoverRatio", amount=.1, winAmount=.2, cap=.05, winCap=.1)]
        self.move.update(cd=10, priority=1)
        self.me["moves"].append(dict(name="二击", power=1, result="格挡"))
        replay = self.play()
        self.assertEqual(events(replay, "特性", 1)[0]["mana"][1], [0, 8])
        self.assertEqual(events(replay, "命中")[2]["guard"][1], 950)

    def test_paired_mirror_preserves_enemy_and_prevents_order_bias(self):
        self.left["members"][0]["guard"] = self.right["members"][0]["guard"] = 0
        self.left["hp"] = self.right["hp"] = 50
        self.cfg.update(mirror=True, repeats=2)
        stats = simulate(self.cfg)["summary"]
        self.assertEqual((stats["wins"], stats["matches"], stats["rate"]), (2, 4, .5))
        self.assertEqual((stats["forwardWins"], stats["reverseWins"]), (2, 0))
        self.assertEqual(stats["avgHp"], [25, 25])
        self.cfg["first"] = 1
        self.assertEqual(simulate(self.cfg)["summary"]["reverseWins"], 2)
        self.cfg.update(scenarios=[dict(id="weak", enemy=[0]*4)], first=0)
        self.left["hp"] = self.right["hp"] = 5000
        self.left["tactics"] = ["会心"]
        self.right["tactics"] = ["格挡"]
        self.assertEqual(simulate(self.cfg)["summary"]["wins"], 4)

    def test_reproducible_and_isolated(self):
        data = demo_config()
        data.update(scenarios=[dict(id=str(i), enemy=[i*100]*4) for i in range(3)], trace="1", repeats=2)
        before = deepcopy(data)
        a = simulate(data)
        self.assertEqual(a, simulate(data))
        self.assertEqual(before, data)
        self.assertEqual(validate(data), validate(validate(data)))
        self.assertEqual(a["replay"], simulate(dict(data, scenarios=[data["scenarios"][1]]))["replay"])
        self.assertEqual(a["summary"], simulate(dict(data, trace="2"))["summary"])
        self.assertEqual(a["summary"]["matches"], 6)
        json.dumps(a, allow_nan=False)

    def test_web_operations(self):
        data = demo_config()
        tpl = process(dict(op="template", config=data))
        self.assertTrue(tpl["rows"] and all(r["value"] is None for r in tpl["rows"]))
        obs = dict(origin="示例", source="测试", gameVersion="v1", rows=[dict(tpl["rows"][0], value=25)])
        self.assertEqual(process(dict(op="calibrate", config=data, observations=obs))["ranking"], [0])
        obs["candidates"] = [{"manaMax": 60}]*9
        with self.assertRaises(ValueError):
            process(dict(op="calibrate", config=data, observations=obs))

    def test_validation_and_work_limits(self):
        for patch in ({"rounds": 0}, {"repeats": True}, {"seed": 1.1}, {"params": {"typo": 1}},
                      {"trace": "unknown"}, {"scenes": [8000001]}, {"params": {"ppCap": .5}},
                      {"params": {"manaMax": float("nan")}}, {"teams": []}, {"mirror": "false"},
                      {"hpRatio": .1}, {"scenarios": [{"id": "a", "enemy": [0]*4}]*2}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                simulate(dict(self.cfg, **patch))
        self.move.update(cost=.001, power=0)
        with self.assertRaisesRegex(ValueError, "400"):
            self.play()
