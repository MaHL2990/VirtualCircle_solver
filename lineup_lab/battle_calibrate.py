"""5.2 单局观测对照。仅重放指定条件和有限参数组合，不更新任何默认值。"""
import argparse
from copy import deepcopy
import json
from math import isclose, isfinite
from pathlib import Path

from .battle_config import params_for, validate

_MATCH = {"round", "kind", "team", "turn", "seq", "actor", "actorId", "target", "move", "hit", "result", "scene"}
_FIELDS = {"hpLoss", "guardLoss", "cost", "winner", "formula"} | {
    f"{field}.{i}" for field in ("hp", "guard", "ap", "pp", "points", "cached") for i in (0, 1)
} | {f"mana.{team}.{slot}" for team in (0, 1) for slot in (0, 1, 2)}


def _number(v):
    try:
        return type(v) in (int, float) and isfinite(v)
    except OverflowError:
        return False


def _validate(row):
    if not isinstance(row, dict) or row.keys() - _MATCH - {"field", "value", "scale", "occurrence"}:
        raise ValueError("观测行含未知字段")
    for key in ("round", "occurrence", "hit", "turn", "seq", "team", "actorId", "scene"):
        minimum = 1 if key in ("round", "occurrence", "hit") else 0
        if key in row and (type(row[key]) is not int or row[key] < minimum):
            raise ValueError(f"无效观测序号 {key}")
    if row.get("team", 0) > 1 or "round" not in row or not row.get("kind"):
        raise ValueError("需指定轮次、事件类型，队伍下标应为 0 或 1")
    for key in ("kind", "actor", "target", "move", "result"):
        if key in row and (not isinstance(row[key], str) or not row[key].strip()):
            raise ValueError("事件、角色、招式和命中结果需用非空文字")
    if not isinstance(row.get("field"), str) or row["field"] not in _FIELDS:
        raise ValueError("未知观测指标")
    if not _number(row.get("value")) or not _number(row.get("scale", 1)) or row.get("scale", 1) <= 0:
        raise ValueError("观测值须为有限数字，误差尺度须为正数")


def _compare(replay, row):
    key = row["field"]
    by_round = row["kind"] == "轮末"
    filters = {k: row[k] for k in _MATCH if k in row and not (by_round and k == "kind")}
    events = replay["rounds" if by_round else "events"]
    matches = [e for e in events if all(e.get(k) == v for k, v in filters.items())]
    count = len(matches)
    if count > 1 and "occurrence" not in row:
        return dict(status="不唯一", count=count)
    nth = row.get("occurrence", 1)
    if count < nth:
        return dict(status="未匹配", count=count)
    event = matches[nth - 1]
    name, *indices = key.split(".")
    actual = event.get(name)
    for index in indices:
        if not isinstance(actual, (list, tuple)) or len(actual) <= int(index):
            return dict(status="缺指标", count=count)
        actual = actual[int(index)]
    if not _number(actual):
        return dict(status="缺指标", count=count)
    error = actual - row["value"]
    scale = row.get("scale", max(1, abs(row["value"])))
    loss = abs(error) / scale
    if not isfinite(loss):
        raise ValueError("误差尺度太小")
    return dict(status="已对齐", seq=event.get("seq"), predicted=actual, error=error, loss=loss)


def _single(config):
    target = validate(config)
    target["repeats"] = 1
    target["mirror"] = False
    target["scenarios"] = [s for s in target["scenarios"] if s["id"] == target["trace"]]
    return target


def template(config):
    """仅提取每轮首招、首段和分数的定位信息。实测值留空。"""
    from .battle_sim import simulate

    replay = simulate(_single(config))["replay"]
    rows = []
    for rnd in replay["rounds"]:
        number = rnd["round"]
        for kind, fields in (("出招", ["cost"]), ("命中", ["guardLoss", "hpLoss"])):
            event = next((e for e in replay["events"] if e["round"] == number and e["kind"] == kind), None)
            if event:
                match = {k: event[k] for k in ("round", "kind", "team", "turn", "actor", "target", "move", "hit", "result")
                         if event.get(k) is not None}
                rows.extend(dict(match, occurrence=1, field=k, value=None) for k in fields)
        rows.extend(dict(round=number, kind="轮末", scene=rnd["scene"], field=f"points.{i}", value=None)
                    for i in (0, 1))
    return dict(origin="", source="", gameVersion="", scenario=replay["scenario"], seed=replay["seed"],
                rows=rows, candidates=[])


def calibrate(config, observations):
    """仅对齐首个或 trace 对应场景的第一次重放，输入和工作台存档保持不变。"""
    from .battle_sim import simulate

    if not isinstance(config, dict) or not isinstance(observations, dict):
        raise ValueError("配置和观测应为 JSON 对象")
    meta = {k: observations.get(k) for k in ("origin", "source", "gameVersion")}
    if meta["origin"] not in ("实测", "示例") or not all(
            isinstance(v, str) and v.strip() for v in meta.values()):
        raise ValueError("请标明来源类型（实测或示例）、来源说明和游戏版本")
    rows = observations.get("rows")
    candidates = observations.get("candidates", [])
    if not isinstance(rows, list) or not 1 <= len(rows) <= 500:
        raise ValueError("每场对照需提供 1 至 500 条观测")
    for row in rows:
        _validate(row)
    if not isinstance(candidates, list) or len(candidates) > 64:
        raise ValueError("请列出至多 64 组候选参数")
    target = _single(config)
    for patch in candidates:
        if not isinstance(patch, dict) or not patch:
            raise ValueError("候选需为已知模拟参数的非空对象")
        params_for(patch)
    trials = []
    for patch in [{}, *candidates]:
        replay = simulate(dict(target, params={**target["params"], **patch}))["replay"]
        if not trials:
            for key in ("scenario", "seed"):
                meta[key] = replay[key]
                if observations.get(key, meta[key]) != meta[key]:
                    raise ValueError(f"观测记录的 {key} 与复盘不一致")
        comparisons = [_compare(replay, row) for row in rows]
        losses = [c["loss"] for c in comparisons if "loss" in c]
        score = sum(x / len(rows) for x in losses) if len(losses) == len(rows) else None
        trials.append(dict(patch=patch, aligned=len(losses), score=score, comparisons=comparisons))
    ranking = sorted((i for i, t in enumerate(trials) if t["score"] is not None),
                     key=lambda i: trials[i]["score"])
    proposal = None
    if 0 not in ranking or len(ranking) < 2:
        note = "缺少可完整对照的基线或候选"
    elif isclose(trials[ranking[0]]["score"], trials[ranking[1]]["score"], abs_tol=1e-12):
        note = "最低误差并列，当前记录不足以区分参数"
    elif ranking[0] == 0:
        note = "已对齐的候选没有改善基线"
    else:
        proposal = {"params": trials[ranking[0]]["patch"]}
        note = "该候选在当前记录上误差较小，需用其他独立记录复核"
    return dict(meta=meta, baseline=target["params"], rows=rows, trials=trials,
                ranking=ranking, proposal=proposal, note=note)


def demo():
    """由模拟构造对照，真实对局数据不参与。"""
    from .battle_sim import simulate

    member = dict(name="样本", attack=80, guard=3000, panel=[400] * 4, stats={"161": 0.75},
                  moves=[dict(name="普攻", power=1.25, cost=25, result="普通")])
    config = dict(rounds=1, scenes=[8000401], params={"reductionCap": 0.8},
                  teams=[dict(hp=1000, members=[member]) for _ in range(2)])
    reference = simulate(dict(config, params={"reductionCap": 0.5}))["replay"]
    first = next(e for e in reference["events"] if e["kind"] == "命中" and e["guardLoss"] > 0)
    rows = [dict(round=first["round"], kind="命中", seq=first["seq"], team=first["team"],
                 move=first["move"], result=first["result"], field="guardLoss", value=first["guardLoss"])]
    observations = dict(origin="示例", source="由模拟器构造的首段抗压损失", gameVersion="合成样本",
                        rows=rows, candidates=[{"reductionCap": 0.4}, {"reductionCap": 0.5}])
    return calibrate(config, observations)


def _save(path, data):
    text = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False)
    with path.open("x", encoding="utf-8") as out:
        out.write(text + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", nargs="?", type=Path, help="模拟配置或工作台导出")
    parser.add_argument("observations", nargs="?", type=Path, help="观测记录 JSON")
    parser.add_argument("--demo", action="store_true", help="使用合成样本")
    parser.add_argument("--template", type=Path, help="据模拟生成空白观测表")
    exports = parser.add_mutually_exclusive_group()
    exports.add_argument("--export", type=Path, help="另存带建议参数的完整配置，不覆盖已有文件")
    exports.add_argument("--patch", type=Path, help="只导出建议参数，导入工作台时保留阵容")
    args = parser.parse_args()
    try:
        if args.demo:
            if args.config or args.observations or args.export or args.patch or args.template:
                parser.error("示例模式只输出演示报告")
            report = demo()
        else:
            if not args.config or not (args.observations or args.template):
                parser.error("请指定配置和观测文件或使用 --demo")
            raw = json.loads(args.config.read_bytes())
            config = raw["config"] if isinstance(raw, dict) and "config" in raw else raw
            if args.template:
                if args.observations or args.export or args.patch:
                    parser.error("生成模板时仅需模拟配置和新文件名")
                _save(args.template, template(config))
                print(args.template)
                return
            report = calibrate(config, json.loads(args.observations.read_bytes()))
            if args.export or args.patch:
                if not report["proposal"]:
                    parser.error(report["note"])
                adjusted = deepcopy(config) if args.export else {}
                adjusted.setdefault("params", {}).update(report["proposal"]["params"])
                _save(args.export or args.patch, adjusted)
        print(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
