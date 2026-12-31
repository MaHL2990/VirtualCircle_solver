"""独立行动节点回归，不运行游戏客户端。"""
import json
import unittest
from dataclasses import replace
from pathlib import Path

from lineup_lab import battle_action as action
from lineup_lab.battle_fp import ONE

READY = action.init_round(1, average_pp=5)
EMPTY = replace(READY, ap=0)


class ResourceTest(unittest.TestCase):
    def test_chapter_ap_and_transfer(self):
        states = [action.init_round(i, average_pp=14, pp=1, cached=-3) for i in range(1, 6)]
        self.assertEqual([x.ap for x in states], [2, 2, 3, 5, 6])
        self.assertTrue(all(x.ap_cap == x.ap and x.pp == 1 and x.cached == -3 and not x.used_rest
                            for x in states))
        for i in (0, -1, 6):
            with self.assertRaises(ValueError):
                action.init_round(i, average_pp=14)

    def test_ap_gain_cap_and_deduction(self):
        raised = action.change_ap(READY, 1)
        self.assertEqual((raised.ap, raised.ap_cap), (3, 3))
        self.assertEqual(action.change_ap(raised, -8), replace(EMPTY, ap_cap=3))
        self.assertEqual(action.change_ap(EMPTY, 1), replace(EMPTY, ap=1))
        with self.assertRaises(ValueError):
            action.change_ap(READY, 0.3)

    def test_begin_once_and_pp_cost(self):
        first = action.begin_turn(READY)
        self.assertEqual(first, replace(READY, ap=1, pp=100))
        self.assertEqual(action.begin_turn(first), first)
        self.assertEqual(action.begin_turn(READY, charge=0).ap, 2)
        self.assertEqual(action.begin_turn(READY, charge=4).ap, 0)
        self.assertEqual(action.pp_cost(-25, 1), 0)
        self.assertEqual(action.pp_cost(25, 0.5), 12.5)
        for left in (75, 50, 25, 0):
            first = action.spend_pp(first, 25)
            self.assertEqual((first.pp, first.cached, first.ap), (left, 0, 1))

    def test_raw_pp_and_integer_getter_are_distinct(self):
        small = replace(READY, pp=0.75)
        self.assertFalse(small.has_pp)
        self.assertEqual(action.begin_turn(small).pp, 100)
        self.assertEqual(action.spend_pp(small, 0.25), replace(READY, cached=0.5))

    def test_default_use_zero_cost_debt_and_refill(self):
        self.assertEqual(action.spend_pp(READY, 0), READY)
        self.assertEqual(action.spend_pp(READY, 25), replace(READY, pp=75, ap=1))
        debt = action.spend_pp(replace(READY, pp=10), 14)
        self.assertEqual(debt, replace(READY, cached=-4))
        self.assertEqual(action.begin_turn(debt), replace(READY, ap=1, pp=96))
        self.assertEqual(action.spend_pp(EMPTY, 3).cached, -3)
        self.assertEqual(action.spend_pp(EMPTY, 10000).cached, -9999)
        with self.assertRaises(ValueError):
            action.spend_pp(READY, -1)

    def test_cache_boundary_and_convert_increment(self):
        before = replace(READY, pp=10, cached=1)
        self.assertEqual(action.spend_pp(before, 7.5), replace(before, pp=2.5))
        self.assertEqual(action.spend_pp(before, 7.5 + 1 / ONE), replace(READY, cached=2.5 - 1 / ONE))
        self.assertEqual(action.spend_pp(before, 4, payer_average=14), replace(READY, cached=6))
        self.assertEqual(action.convert_pp(before), replace(READY, cached=11))
        self.assertEqual(action.convert_pp(READY), READY)

    def test_rest_gate_is_strict_and_once(self):
        tied = replace(EMPTY, cached=5)
        self.assertFalse(tied.has_chance)
        with self.assertRaises(ValueError):
            action.begin_turn(tied)
        credit = replace(tied, cached=5 + 1 / ONE)
        self.assertTrue(credit.has_chance)
        used = action.begin_turn(credit)
        self.assertEqual(used, replace(EMPTY, used_rest=True, pp=credit.cached))
        self.assertFalse(action.convert_pp(used).has_chance)
        self.assertEqual(action.begin_turn(replace(credit, ap=1)).pp, 105 + 1 / ONE)

    def test_focus_only_and_demo(self):
        self.assertEqual(action.focus_recovery(20), (12, 8))
        self.assertEqual(sum(action.focus_recovery(7)), 7)
        sample = json.loads(json.dumps(action.demo(), allow_nan=False))
        self.assertEqual(sample["after_pp_25"]["pp"], 75)
        self.assertEqual(sample["next_fill"]["pp"], 96)


class OrderTest(unittest.TestCase):
    def test_cd_includes_last_turn_of_window(self):
        self.assertFalse(action.in_cooldown(0, 4, []))
        self.assertTrue(action.in_cooldown(7, 4, [1, 3]))
        self.assertFalse(action.in_cooldown(8, 4, [1, 3]))

    def test_combo_weight_intervals(self):
        self.assertEqual([action.combo_index([2, 1, 3], draw) for draw in range(6)], [0, 0, 1, 2, 2, 2])
        for weights, draw in (([], 0), ([1], -1), ([2, 1], 3), ([0], 0)):
            with self.assertRaises(ValueError):
                action.combo_index(weights, draw)

    def test_candidates_and_lock(self):
        self.assertEqual(action.choose_executor(EMPTY, EMPTY), -1)
        self.assertEqual(action.choose_executor(EMPTY, READY, last=0, locked=True), 1)
        self.assertEqual(action.choose_executor(READY, EMPTY, side0_count=2), 0)
        self.assertEqual(action.choose_executor(READY, READY, last=1), 0)
        self.assertEqual(action.choose_executor(READY, READY, last=1, locked=True), 1)
        self.assertEqual(action.choose_executor(READY, READY, side0_count=1), 1)
        self.assertEqual(action.choose_executor(READY, READY, last=0, locked=True, side0_count=1), 0)

    def test_perform_request_modes(self):
        loaded = replace(EMPTY, pp=1)
        self.assertTrue(action.requests_executor(READY, READY))
        for side, other, expected in (
            (EMPTY, loaded, [False, True, True, False, False]),
            (loaded, EMPTY, [False, True, True, True, True]),
            (READY, loaded, [False, True, True, False, True]),
        ):
            self.assertEqual([action.requests_executor(side, other, perform_mode=m) for m in range(5)], expected)

    def test_support_window(self):
        def check(a, b, remain=1, full=True, active=True):
            return action.can_support(a, b, remaining_rounds=remain, in_battle=active, active_assistant_full=full)
        self.assertFalse(check(EMPTY, EMPTY))
        self.assertTrue(check(EMPTY, EMPTY, 0))
        self.assertTrue(check(EMPTY, READY))
        self.assertTrue(check(replace(EMPTY, pp=1), EMPTY))
        self.assertFalse(check(EMPTY, replace(EMPTY, pp=1)))
        self.assertFalse(check(READY, READY, full=False))
        self.assertFalse(check(READY, READY, active=False))

    def test_combo_and_round_end_gates(self):
        def keep(side, support=False, count=1, same=False):
            return action.keep_combo(side, support=support, turn_count=count, next_same_group_perform=same)
        self.assertFalse(keep(READY))
        self.assertTrue(keep(replace(EMPTY, pp=1)))
        self.assertTrue(keep(EMPTY, support=True))
        self.assertTrue(keep(EMPTY, count=0))
        self.assertTrue(keep(EMPTY, same=True))
        opts = dict(executor=-1, turns_done=True)
        self.assertTrue(action.can_end_round(EMPTY, EMPTY, **opts))
        self.assertFalse(action.can_end_round(EMPTY, READY, **opts))
        for key, value in dict(executor=0, turns_done=False, waiting=True, special_chapter=True,
                               pending_perform=True, pending_special=True).items():
            self.assertFalse(action.can_end_round(EMPTY, EMPTY, **{**opts, key: value}))

    def test_trigger_order_and_expiry(self):
        t = action.Trigger
        entries = [t(5), t(3, priority=5), t(9, type_priority=50), t(1, round_perform=True),
                   t(2, first_against=True), t(6, continuing=True), t(4, priority=5)]
        self.assertEqual([i.reg_id for i in action.ordered_triggers(entries, next_unused_turn=2)],
                         [6, 1, 2, 9, 3, 4, 5])
        must = t(7, turn=3, must_continue=True)
        group = [t(1, round_perform=True), t(2, first_against=True), must,
                 replace(must, reg_id=8, turn=2), replace(must, reg_id=9, turn=1), t(3, priority=10)]
        self.assertEqual([i.reg_id for i in action.ordered_triggers(group, next_unused_turn=2)], [1, 2, 8, 3])
        self.assertEqual([i.reg_id for i in action.ordered_triggers([t(4, type_priority=1), must],
                                                                    next_unused_turn=2)], [4])


class SnapshotTest(unittest.TestCase):
    def test_local_tables(self):
        tables = Path(__file__).resolve().parents[1] / "local" / "battle-audit" / "MasterData" / "Tables"

        def load(name):
            try:
                return json.loads((tables / (name + ".json")).read_text(encoding="utf-8"))
            except (FileNotFoundError, PermissionError):
                self.skipTest("本机未提供可读的离线行动表")

        chapter = load("action_tbchapter")
        self.assertEqual([(r["ID"], r["Round"], r["MinAP"], r["MaxAP"], r["MinPveAP"], r["MaxPveAP"])
                          for r in chapter], [(action.CHAPTER_ID, n, ap, ap, ap, ap)
                                              for n, ap in enumerate(action.ROUND_AP, 1)])
        numeric = {r["id"]: r["default"] for r in load("numeric_tbnumeric")}
        self.assertEqual((numeric[37], numeric[80], numeric[168]), (action.PP_PER_AP, 0, 0))
        stats = {r["id"]: r["numeric_map"] for r in load("numeric_tbcharacternumeric")}
        self.assertEqual((stats[1003]["167"], stats[1004]["167"]), (5, 14))
        attacks = {(r["Id"], r["Style"]): r for r in load("skill_tbdamagedefine")}
        for actor in (90003001, 90004001):
            attack = attacks[actor, 0]
            self.assertEqual((attack["PPCost"], attack["ManaAdd"], attack["DmgCnt"]), (25, 0.25, 1))
        modes = load("action_tbperform")
        self.assertEqual(len(modes), 68)
        self.assertEqual([(r["type"], r["GetExecutant"]) for r in modes if r["GetExecutant"]], [(37, 1)])
        combo = next(r for r in load("action_tbattackcombo") if r["ownerID"] == 90003001 and r["id"] == 9000101)
        self.assertEqual((combo["cd"], combo["bTeamCD"], combo["bGlobalCD"]), (4, False, False))
