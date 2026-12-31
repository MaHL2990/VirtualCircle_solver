"""爆点图的已确认事件回放与重置边界。"""
import json
from pathlib import Path
import unittest

from lineup_lab.battle_scenes import NAMES, demo, tally


def hit(result, attacker=0):
    return dict(event="AttackHitPost", team=attacker, result=result)


def evt(tag, team=0, **kwargs):
    return dict(event=tag, team=team, **kwargs)


class SceneTest(unittest.TestCase):
    def check(self, scene, rows, points, **kwargs):
        result = tally(scene, rows, **kwargs)
        self.assertEqual(result["points"], points, scene)
        self.assertEqual(len(result["deltas"]), len(rows))
        self.assertEqual([sum(x) for x in zip(*result["deltas"])], points)
        return result["deltas"]

    def test_snapshot(self):
        root = Path(__file__).resolve().parents[1] / "local" / "battle-audit" / "MasterData"
        table = root / "Tables" / "passiveskill_tbpassiveskill.json"
        if not table.is_file():
            self.skipTest("无本地战斗快照")
        scenes = {x["id"]: x["name"] for x in json.loads(table.read_bytes())
                  if x["$type"] == "cfg.passiveSkill.ScenePassiveSkill"}
        self.assertEqual(scenes, NAMES)
        self.assertEqual(len(scenes), 24)
        count = 0
        for scene in scenes:
            path = root / "Configs" / "Buff" / f"{scene}.json"
            nodes = json.loads(path.read_bytes())["_graphSource"]["_nodes"]
            adds = [n for n in nodes if n["$type"].endswith(".TS_AddRoundSource")]
            self.assertTrue(adds, scene)
            count += len(adds)
        self.assertEqual(count, 43)

    def test_hp_new_tiers_only(self):
        hp = ((850, 1000), (600, 600))
        rows = [evt(20, current=v) for v in (751, 750, 640, 810, 650, 0)]
        rows += [evt(20, 1, current=540)]
        changes = self.check(8000101, rows, [45, 360], initial_hp=hp)
        self.assertEqual([x[1] for x in changes], [0, 45, 45, 0, 0, 270, 0])
        self.check(8000101, [evt(20, current=0)], [0, 0], initial_hp=((0, 0), (1, 1)))

    def test_hit_and_break_are_separate(self):
        rows = [hit(x) for x in ("普通", "直伤", "格挡", "闪避", "破招", "会心")]
        rows += [evt(8, 1), evt(8)]
        for scene in (8000201, 8002001):
            changes = self.check(scene, rows, [155, 35])
            self.assertEqual([x[0] for x in changes], [30, 30, 0, 0, 30, 30, 35, 0])

    def test_support_and_single_results(self):
        rows = [evt(32), evt(8004), evt(32, 1)]
        self.check(8000301, rows, [80, 160])
        self.check(8000701, rows, [80, 40])
        self.check(8001201, rows, [70, 35])
        for scene, outcome, expected in (
                (8000401, "会心", [0, 35]), (8000501, "破招", [0, 35]),
                (8002101, "格挡", [35, 0]), (8002201, "闪避", [35, 0])):
            self.check(scene, [hit("普通"), hit(outcome, 1)], expected)

    def test_offense_streak_reset_and_independent_counters(self):
        for scene, outcome in ((8000601, "破招"), (8000901, "会心")):
            rows = [hit(outcome), hit("闪避"), hit(outcome), hit(outcome, 1),
                    hit(outcome), hit(outcome), hit(outcome, 1)]
            changes = self.check(scene, rows, [100, 100])
            self.assertEqual([x[0] for x in changes], [0, 0, 0, 0, 100, 0, 0])
        rows = [hit("会心"), hit("破招"), hit("会心", 1), hit("普通"), hit("会心"), hit("破招")]
        self.check(8002401, rows * 2, [180, 45])
        self.assertEqual(demo()["cumulative"]["points"], [45, 0])
        self.assertEqual(demo()["consecutive"]["points"], [0, 0])

    def test_skills_and_unit_identity(self):
        rows = [evt(13), evt(13, 1), evt(13), evt(13), evt(13)]
        self.check(8000801, rows, [120, 0])
        self.check(8001001, rows, [160, 40])
        rows = [evt(1026, actor="a"), evt(1026, actor="a"), evt(1026, 1, actor="a"),
                evt(1026, actor="b")]
        self.check(8001101, rows, [120, 60])

    def test_assist_resets_and_entry_gate(self):
        rows = [evt(43), evt(43), evt(43, 1), evt(1029), evt(43, 1), evt(43),
                {"event": 1002}, evt(43), evt(43, 1)]
        self.check(8001301, rows, [150, 100])
        self.check(8001401, [evt(1029), {"event": 1038}, evt(1029), evt(1029, 1)], [80, 80])

    def test_defense_resets_are_team_specific(self):
        for scene, target, limit, amount in (
                (8001501, "闪避", 2, 45), (8001601, "格挡", 2, 45),
                (8001801, "闪避", 3, 100), (8001901, "格挡", 3, 100)):
            other = "格挡" if target == "闪避" else "闪避"
            for reset in (evt(1, 1), evt(2, 1), evt(8, 1), hit(other)):
                rows = [hit(target)] * (limit - 1) + [reset, hit(target), evt(2), hit("普通")]
                rows += [hit(target)] * (2 * limit - 1)
                changes = self.check(scene, rows, [0, amount * 2])
                self.assertEqual(changes[limit], [0, 0])
                self.assertEqual(changes[-1], [0, amount])

    def test_defense_followed_by_skill_consumes_one_flag(self):
        rows = [hit("格挡"), hit("闪避"), evt(13), evt(13, 1), evt(13, 1)]
        self.check(8001701, rows, [0, 45])

    def test_guard_cap_remainder_and_post_event(self):
        def heal(current, recovery, team=0, maximum=100):
            return evt(25, team, current=current, recovery=recovery, maximum=maximum)
        rows = [heal(95, 100), evt(26), heal(0, 4), evt(26), heal(0, 21),
                evt(26, 1), evt(26), evt(26), heal(0, 20, 1, 0), evt(26, 1)]
        changes = self.check(8002301, rows, [135, 0])
        self.assertEqual(changes[6], [135, 0])

    def test_missing_or_unsupported_inputs(self):
        for scene, rows in (
                (8002501, []), (8000101, []), (8002301, [evt(25)]), (8001101, [evt(1026)]),
                (8002101, [hit("未知")]), (8000801, [evt(13, True)]), (8001701, [evt(99)]),
                (8002401, [evt(1004), hit("会心")])):
            self.assertRaises(ValueError, tally, scene, rows)
