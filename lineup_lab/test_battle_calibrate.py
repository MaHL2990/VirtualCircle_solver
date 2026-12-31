"""校准只读对照，所有样本均由测试构造。"""
import contextlib
from copy import deepcopy
from io import StringIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from lineup_lab import battle_calibrate as calibration


def fixture(config):
    params = {"reductionCap": 0.8, "mana1": 0.5, **config["params"]}
    cap = params["reductionCap"]
    events = [dict(seq=1, round=1, team=0, kind="出招", turn=1, move="示例", cost=25, mana=[[0, 9], [0]])]
    for i in (1, 2):
        events.append(dict(seq=i+1, round=1, team=0, kind="命中", turn=1, move="示例",
                           hit=i, result="普通", guardLoss=100 - cap * 100,
                           hpLoss=i, pp=[75, 0]))
    replay = dict(scenario=config["scenarios"][0]["id"], seed=config["seed"], events=events,
                  rounds=[dict(round=1, scene=8000401, points=[30, 35], winner=1)])
    return dict(params=params, replay=replay)


class CalibrationTest(unittest.TestCase):
    def setUp(self):
        member = dict(name="测试角色", attack=80, guard=120, panel=[400]*4, moves=[{"power": 1.25}])
        self.config = dict(seed=53, params={"mana1": 0.2}, trace="b", repeats=8, mirror=True,
                           teams=[dict(hp=1000, members=[member]) for _ in range(2)],
                           scenarios=[dict(id="a", enemy=[400]*4), dict(id="b", enemy=[300]*4)])
        self.obs = dict(origin="示例", source="测试构造", gameVersion="假设版本",
                        candidates=[{"reductionCap": 0.5}, {"reductionCap": 0.6}], rows=[
                            dict(kind="出招", round=1, team=0, move="示例", field="cost", value=25),
                            dict(kind="命中", round=1, turn=1, hit=2, field="guardLoss", value=50, scale=5),
                            dict(kind="命中", round=1, occurrence=2, field="hpLoss", value=2),
                            dict(kind="命中", round=1, seq=2, field="pp.0", value=75),
                            dict(kind="轮末", round=1, field="points.1", value=35),
                        ])

    def check(self):
        with patch("lineup_lab.battle_sim.simulate", side_effect=fixture) as run:
            result = calibration.calibrate(self.config, self.obs)
        for call in run.call_args_list:
            test = call.args[0]
            self.assertEqual(test["repeats"], 1)
            self.assertIs(test["mirror"], False)
            self.assertEqual([s["id"] for s in test["scenarios"]], ["b"])
        return result

    def test_comparison_and_preserve_original(self):
        before = deepcopy((self.config, self.obs))
        result = self.check()
        self.assertEqual(before, (self.config, self.obs))
        self.assertEqual(result["ranking"], [1, 2, 0])
        self.assertEqual(result["proposal"], {"params": {"reductionCap": 0.5}})
        self.assertEqual(result["meta"]["origin"], "示例")
        self.assertEqual(result["meta"]["scenario"], "b")
        self.assertEqual(result["trials"][0]["comparisons"][1]["error"], -30)
        self.assertAlmostEqual(result["trials"][0]["score"], 1.2)
        self.assertEqual(result["trials"][1]["score"], 0)

    def test_missing_or_ambiguous_not_silently_dropped(self):
        for change, status in (({"hit": 3}, "未匹配"), ({"field": "cost"}, "缺指标"),
                               ({"occurrence": 2}, "未匹配"), ({}, "不唯一")):
            with self.subTest(change):
                row = self.obs["rows"][1]
                original = row.copy()
                if not change:
                    row.pop("hit")
                row.update(change)
                result = self.check()
                self.obs["rows"][1] = original
                self.assertIsNone(result["proposal"])
                self.assertEqual(result["ranking"], [])
                self.assertEqual(result["trials"][0]["comparisons"][1]["status"], status)
                self.assertIsNone(result["trials"][0]["score"])

    def test_indistinguishable_or_worse_returns_no_patch(self):
        self.obs["rows"][1]["value"] = 20
        self.assertIsNone(self.check()["proposal"])
        self.obs["rows"] = self.obs["rows"][:1]
        self.assertIsNone(self.check()["proposal"])

    def test_mana_index_respects_team_slot_count(self):
        self.obs["rows"] = [dict(kind="出招", round=1, field=f"mana.0.{i}", value=9) for i in (1, 2)]
        comparisons = self.check()["trials"][0]["comparisons"]
        self.assertEqual(comparisons[0]["error"], 0)
        self.assertEqual(comparisons[1]["status"], "缺指标")

    def test_template_contains_no_pretend_observations(self):
        with patch("lineup_lab.battle_sim.simulate", side_effect=fixture):
            self.obs = calibration.template(self.config)
        self.assertEqual((self.obs["scenario"], self.obs["seed"]), ("b", 53))
        self.assertEqual([row["value"] for row in self.obs["rows"]], [None] * 5)
        with self.assertRaises(ValueError):
            self.check()
        self.obs.update(origin="示例", source="本机测试", gameVersion="格式演示")
        for row, value in zip(self.obs["rows"], (25, 20, 1, 30, 35)):
            row["value"] = value
        self.assertEqual(self.check()["trials"][0]["score"], 0)

    def test_reject_bad_rows_and_wrong_replay(self):
        for change in ({"seed": 1}, {"origin": ""}, {"gameVersion": ""}, {"scenario": "a"},
                       {"rows": []}, {"candidates": [{"bad": 0.3}]}):
            with self.subTest(change), patch.dict(self.obs, change), self.assertRaises(ValueError):
                self.check()
        for change in ({"value": True}, {"scale": 0}, {"occurrence": 0}, {"field": "hp.2"},
                       {"team": 2}, {"round": 0}, {"movee": "错误"}):
            with self.subTest(change), patch.dict(self.obs["rows"][0], change), self.assertRaises(ValueError):
                self.check()

    def test_cli_accepts_browser_record_and_only_writes_new_file(self):
        with TemporaryDirectory() as folder:
            config, obs, output = (Path(folder) / f"{s}.json" for s in ("in", "obs", "out"))
            config.write_text(json.dumps({"config": self.config, "result": {"old": True}}), encoding="utf-8")
            obs.write_text(json.dumps(self.obs), encoding="utf-8")
            args = ["calibration", str(config), str(obs), "--export", str(output)]
            with (patch.object(sys, "argv", args), patch("lineup_lab.battle_sim.simulate", side_effect=fixture),
                  contextlib.redirect_stdout(StringIO()), contextlib.redirect_stderr(StringIO())):
                calibration.main()
                result = json.loads(output.read_bytes())
                self.assertEqual(result["params"], {"mana1": 0.2, "reductionCap": 0.5})
                self.assertEqual(result["repeats"], 8)
                self.assertIs(result["mirror"], True)
                with self.assertRaises(SystemExit):
                    calibration.main()
                params = Path(folder) / "params.json"
                args[-2:] = ["--patch", str(params)]
                calibration.main()
                self.assertEqual(json.loads(params.read_bytes()), {"params": {"reductionCap": 0.5}})
            self.assertEqual(json.loads(config.read_bytes())["config"], self.config)

    def test_actual_engine_example(self):
        report = calibration.demo()
        self.assertEqual(report["meta"]["origin"], "示例")
        self.assertEqual(report["proposal"], {"params": {"reductionCap": 0.5}})
        self.assertAlmostEqual(report["trials"][2]["score"], 0)
