"""5.2 离线动态试算入口。运行 python -m lineup_lab.battle_sim --help。"""
import argparse
from copy import deepcopy
import json
from pathlib import Path

from .battle_config import VERSION, validate
from .battle_match import Match


def demo_config():
    """单场对照，面板为示例值。七海和星瞳普攻采用 5.1 表内样例。"""
    def unit(name, role, average, panel):
        return dict(name=name, role=role, style=2, panel=panel, attack=80, guard=240, averagePP=average,
                    moves=[dict(name=name+"普攻", power=1.25, cost=25, mana=.25, hits=1)],
                    ultimate=dict(name="假设奥义", power=3, hits=3, cost=0, skill=True, core=True))
    left = [unit("七海", 90004001, 14, [400]*4), unit("星瞳", 90003001, 5, [350, 450, 320, 480])]
    return dict(seed=73, repeats=1, rounds=3, scenarios=[], scenes=[8000401, 8000701, 8002101],
                teams=[dict(name="我方", hp=1800, tactics=["格挡", "破招", "会心"], members=left),
                       dict(name="敌方", hp=1800, tactics=["会心", "闪避", "格挡"], members=deepcopy(left))],
                params={})


def _summary(rows):
    n = len(rows)
    wins = sum(row["winner"] == 0 for row in rows)
    reverse = sum(row.get("reverse", False) for row in rows)
    reverse_wins = sum(row["winner"] == 0 and row.get("reverse", False) for row in rows)
    return dict(matches=n, wins=wins, rate=wins/n, avgHp=[sum(r["hp"][i] for r in rows)/n for i in (0, 1)],
                forwardMatches=n-reverse, forwardWins=wins-reverse_wins, reverseMatches=reverse,
                reverseWins=reverse_wins,
                avgRounds=sum(len(r["rounds"]) for r in rows)/n)


def simulate(config):
    cfg = validate(config)
    cases = cfg["scenarios"] or [dict(id="custom", label="手动双方", enemy=None)]
    batches, all_rows, work = [], [], [0]
    trace = None
    for case in cases:
        rows = []
        for rep in range(cfg["repeats"]):
            keep = case["id"] == cfg["trace"] and rep == 0
            seed = (cfg["seed"] + rep) % 2147483648
            try:
                row = Match(cfg, case, seed, keep, work).run()
                rows.append(row)
                if cfg["mirror"]:
                    back = Match(cfg, case, seed, False, work, reverse=True).run()
                    # 汇总保持工作台视角，事件流水只展示正向第一局。
                    rows.append(dict(winner=1-back["winner"], hp=back["hp"][::-1],
                                     rounds=back["rounds"], reverse=True))
            except ArithmeticError as exc:
                raise ValueError("计算超出定点范围，请减小倍率、面板或状态修正") from exc
            if keep:
                trace = row
        batches.append({**case, **_summary(rows)})
        all_rows.extend(rows)
    notes = ["仅统计给定配置下的模拟结果，不代表实战胜率。",
             "普通出手、连携、奥义及换人采用试算顺序。没有配置的技能或卡牌效果不自动触发。",
             "额外减伤上限、费用下限、援助分配和多段接触均按可调参数计算。"]
    if len(cases) > 1:
        notes.append("所有对手等权，同次重复共用种子。战报显示选中场景的第一局。")
    if cfg["mirror"]:
        notes.append("换边局先固定各自的面板和策略，再交换双方的队伍下标。两局同种子，汇总按我方视角统计。")
    if any(t["hp"] == t["hpLock"] for t in cfg["teams"]):
        notes.append("有队伍将同接下限设置为满值。")
    return dict(version=VERSION, params=cfg["params"], notes=notes, summary=_summary(all_rows),
                scenarios=batches, replay=trace)


def process(payload):
    """本机与静态版统一消息格式，输入为 JSON 对象。"""
    if isinstance(payload, dict) and payload.get("op") == "calibrate":
        from .battle_calibrate import calibrate
        obs = payload.get("observations")
        if set(payload) != {"op", "config", "observations"} or not isinstance(obs, dict):
            raise ValueError("请提交配置和观测表")
        for key, count in (("rows", 100), ("candidates", 8)):
            values = obs.get(key, [])
            if not isinstance(values, list) or len(values) > count:
                raise ValueError("网页每次最多对照 100 条观测和 8 组候选，请精简或使用命令行")
        return calibrate(payload["config"], obs)
    if not isinstance(payload, dict) or set(payload) != {"op", "config"}:
        raise ValueError("请提交模拟操作和配置")
    if payload["op"] == "validate":
        return validate(payload["config"])
    if payload["op"] == "simulate":
        return simulate(payload["config"])
    if payload["op"] == "template":
        from .battle_calibrate import template
        return template(payload["config"])
    raise ValueError("未知模拟操作")


def main():
    p = argparse.ArgumentParser(description="复算指定配置，无文件时使用演示配置")
    p.add_argument("config", nargs="?", type=Path, help="模拟配置或含 config 的战报")
    p.add_argument("--example", action="store_true", help="只输出示例配置")
    p.add_argument("--output", type=Path, help="写入新的 JSON 文件，默认输出到终端")
    args = p.parse_args()
    try:
        cfg = demo_config() if not args.config else json.loads(args.config.read_bytes())
        if isinstance(cfg, dict):
            cfg = cfg.get("config", cfg)
        cfg = validate(cfg)
        out = cfg if args.example else {"config": cfg, "result": simulate(cfg)}
        text = json.dumps(out, indent=2, ensure_ascii=False, allow_nan=False)
        if args.output:
            with args.output.open("x", encoding="utf-8") as handle:
                handle.write(text+"\n")
        else:
            print(text)
    except (OSError, ValueError, RecursionError) as exc:
        p.error(str(exc))


if __name__ == "__main__":
    main()
