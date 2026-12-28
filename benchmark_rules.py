"""对比改造前 58 卡版或最初 50 卡版与当前工作树。运行 benchmark_rules.py --help。"""

import argparse
import asyncio
import gc
import importlib.util
import json
import os
import platform
import subprocess
import sys
import tempfile
from copy import deepcopy
from itertools import permutations
from pathlib import Path
from random import Random
from statistics import median
from time import perf_counter
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
BASE = "be6e9c298fd4f026e0b9896f368948fce2ce8466"
INITIAL = "531d259ffcf91d13c13d0b1ad505fb75c5314297"
SEED = 42
TIMER_KEYS = ("seed_ms", "model_ms", "solve_ms", "wall_ms")


def baseline(commit=BASE):
    """临时加载旧版。solver 导入时将 rules 绑定到同一提交，随后恢复当前进程。"""
    def module(path):
        spec = importlib.util.spec_from_file_location("_old_" + path.stem, path)
        obj = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(obj)
        return obj

    with tempfile.TemporaryDirectory(prefix="vc-bench-") as folder:
        tmp = Path(folder)
        for f in ("cards.json", "rules.py", "solver.py"):
            (tmp / f).write_bytes(subprocess.check_output(["git", "show", f"{commit}:{f}"], cwd=ROOT))
        rules = module(tmp / "rules.py")
        with patch.dict(sys.modules, {"rules": rules}):
            solver = module(tmp / "solver.py")
    return rules, solver


def cases(old, seconds):
    # 此处仅从基线取输入，确保卡牌顺序及试摆一致。
    def data(**kwargs):
        d = deepcopy(old.SAMPLE)
        d.update(box="通用", budget=0, mode="star", seconds=4)
        d.update(kwargs)
        return d

    stock = {"热血组合技": [1, 30], "洞察要害": [1, 15], "意志轰炸": [3, 15], "钢铁意志": [1, 15]}
    d = data(grid="O" * 36, stock=stock, count=2)
    d["people"] = [dict(d["people"][0], will=w) for w in (199, 400)]
    cards = {8: "热血组合技", 14: "洞察要害", 2: "钢铁意志", 20: "意志轰炸", 13: "意志轰炸", 15: "意志轰炸"}
    yield "fixed-48", d, ({0: 0, 1: 3}, cards, [])

    # 两个 32 卡固定盘合并覆盖全部种类。最初 50 卡版没有记录品质上限，
    # 用 58 卡基线的品质为两版输入指定相同上限。
    catalog = old.CARDS if all("cap" in c for c in old.CARDS.values()) else baseline()[0].CARDS
    stock = {k: [1, catalog[k]["cap"]] for k in old.CARDS}
    d = data(grid="OT" * 18, stock=stock, box="聚光灯++", mode="mix")
    d["people"][0].update(will=650, logic=710, sense=1550)
    rng = Random(SEED)
    for i, pos in enumerate((0, 14)):
        slots = sorted(set(range(36)) - old.BLOCK[pos])
        rng.shuffle(slots)
        selected = list(stock)[:32] if i == 0 else list(stock)[-32:]
        yield f"fixed-full-{i+1}", d, ({0: pos}, dict(zip(slots, selected)), [])

    grid = "".join("T" if p == 2 else "O" if p in (0, 1, 6, 7, 8, 12, 13) else "X" for p in range(36))
    d = data(grid=grid, stock={"限流": [1, 25], "贴贴": [1, 15], "鲸落": [1, 15], "精准格挡": [1, 20]})
    d["people"][0]["base"] = [10, 2, 0, 4]
    for mode in ("star", "sum", "top3", "min", "mix"):
        yield "small-" + mode, dict(d, mode=mode), None

    for mode in ("mix", "star"):
        yield "demo-" + mode, dict(old.SAMPLE, mode=mode, seconds=seconds), None
    yield "large-star", dict(old.SAMPLE, mode="star", seconds=seconds, stock=stock), None


def objective(old, r, mode, common):
    if mode == "mix":
        return sum(old.rating(r["metrics"], common).values()) / 10000
    return r["values"][mode]


def exhaustive(old, d):
    """穷举小盘的所有落位（含空位），兼顾最优值、总星和归一化基准。"""
    cells = old.open_cells(d)
    rows = []
    for pos, occupied in old.BLOCK.items():
        if occupied <= cells:
            for n in range(len(d["stock"]) + 1):
                for places in permutations(sorted(cells - occupied), n):
                    for keys in permutations(d["stock"], n):
                        rows.append(old.score(d, {0: pos}, dict(zip(places, keys)), []))
    common = {k: max(r["metrics"][k] for r in rows) for k in old.WEIGHTS}
    expected = {mode: max((objective(old, r, mode, common), r["total"]) for r in rows)
                for mode in ("star", "sum", "top3", "min", "mix")}
    return len(rows), common, expected


def verify(old, d, result, fixed):
    """双方均交给原版复核，可接受同分不同摆法。"""
    units = {u["index"]: u["pos"] for u in result["people"]}
    placed = {p: c["code"] for p, c in result["cards"].items()}
    if fixed is not None and (units, placed, result["unlock"]) != fixed:
        raise AssertionError("固定布局发生改变")
    ref = old.score(d, units, placed, result["unlock"])
    for k in ("metrics", "total", "people", "best", "bonus", "unlock"):
        if ref[k] != result[k]:
            raise AssertionError((k, ref[k], result[k]))
    for p, c in ref["cards"].items():
        for field in ("star", "lost", "active", "sources"):
            if c[field] != result["cards"][p][field]:
                raise AssertionError((p, field, c[field], result["cards"][p][field]))
    if d["mode"] == "mix":
        ref["values"]["mix"] = objective(old, ref, "mix", result["reference"])
    if ref["values"] != result["values"]:
        raise AssertionError((ref["values"], result["values"]))


class Meter:
    """只读统计建模规模，两个版本都使用相同的 OR-Tools 后端。"""
    def __init__(self, cp):
        self.cp = cp
        self.statuses = []
        self.solve_ms = 0
        self.variables = self.constraints = 0

        class Solver(cp.CpSolver):
            def __init__(inner):
                super().__init__()
                inner.parameters.random_seed = SEED

            def solve(inner, model, *args, **kwargs):
                self.variables = len(model.proto.variables)
                self.constraints = len(model.proto.constraints)
                status = super().solve(model, *args, **kwargs)
                self.solve_ms += inner.wall_time * 1000
                self.statuses.append(status.name)
                return status

        self.CpSolver = Solver

    def __getattr__(self, attr):
        return getattr(self.cp, attr)


async def measure(old, solver, cp, d, fixed, workers):
    meter = Meter(cp)
    data, layout = deepcopy((d, fixed))
    gc.collect()
    started = perf_counter()
    if hasattr(solver, "solve_shared"):
        r = await solver.solve_shared(data, meter, workers, layout)
    else:
        # 原始 50 卡版只有同步 solve，内部固定六线程，没有分段计时。
        with patch.object(cp, "CpSolver", meter.CpSolver):
            r = solver.solve(data, layout)
    wall_ms = (perf_counter() - started) * 1000
    verify(old, d, r, fixed)
    timing = r.get("timing", dict(seed_ms=None, model_ms=None, solve_ms=round(meter.solve_ms, 2)))
    status = ("fallback" if r["fallback"] else "optimal" if r["optimal"] else "candidate")
    return dict(wall_ms=round(wall_ms, 3), seed_ms=timing["seed_ms"], model_ms=timing["model_ms"],
                solve_ms=timing["solve_ms"], variables=meter.variables, constraints=meter.constraints,
                status=status, stages=meter.statuses, stars=r["total"], unlocks=len(r["unlock"]),
                native_value=r["values"][d["mode"]], reference=r.get("reference"), metrics=r["metrics"])


def summarize(old, name, d, samples, oracle):
    runs = [r for group in samples.values() for r in group]
    mode = d["mode"]
    result = dict(seconds=d["seconds"], stock_types=len(d["stock"]))
    if mode == "mix":
        common = {k: max(r["reference"][k] for r in runs) for k in old.WEIGHTS}
        result["common_reference"] = common
    exact = set()
    for r in runs:
        r["value"] = objective(old, r, mode, common) if mode == "mix" else r["native_value"]
        if r["status"] == "optimal":
            exact.add((r["value"], r["stars"], r["unlocks"]))
            if mode == "mix" and r["reference"] != common:
                raise AssertionError((name, "最优解分项基准不一致"))
        if name.startswith("small-"):
            if (r["status"] != "optimal" or (r["value"], r["stars"]) != oracle[2][mode]
                    or (mode == "mix" and common != oracle[1])):
                raise AssertionError((name, "小盘未证最优或与穷举不符", r, oracle))
            result["enumerated"] = oracle[0]
        if name.startswith("fixed-") and r["status"] != "optimal":
            raise AssertionError((name, "固定布局未得到最优状态", r))
        if name == "fixed-48" and r["stars"] != 48:
            raise AssertionError("热血组合技原始样例应为 48 星")
        del r["metrics"]
        del r["reference"]
    if len(exact) > 1:
        raise AssertionError((name, "最优目标或同分优先规则不一致", exact))
    for side, rows in samples.items():
        summary = {k: round(median(r[k] for r in rows), 4) if rows[0][k] is not None else None
                   for k in (*TIMER_KEYS, "value", "stars", "variables", "constraints")}
        summary["statuses"] = {s: sum(r["status"] == s for r in rows)
                               for s in ("optimal", "candidate", "fallback")}
        summary["samples"] = rows
        result[side] = summary
    return result


async def run(args):
    import ortools
    from ortools.sat.python import cp_model
    import solver as candidate

    commit = INITIAL if args.baseline == "initial" else BASE
    old, original = baseline(commit)
    engines = {"original": original, "current": candidate}
    selected = set(args.cases or [])
    tests = {name: (d, fixed) for name, d, fixed in cases(old, args.seconds)}
    if selected - tests.keys():
        raise ValueError(f"可选场景 {', '.join(tests)}")
    table = {}
    report = dict(baseline=commit, python=platform.python_version(), ortools=ortools.__version__,
                  seed=SEED, workers=args.workers, repeats=args.repeats, cases=table)
    # 预热导入与底层库，不把进程启动和独立复核计入耗时。
    tiny, fixed = tests["fixed-48"]
    for solver in engines.values():
        await measure(old, solver, cp_model, tiny, fixed, args.workers)
    need_oracle = not selected or any(n.startswith("small-") for n in selected)
    oracle = exhaustive(old, tests["small-star"][0]) if need_oracle else None
    for i, (name, (d, fixed)) in enumerate(tests.items()):
        if selected and name not in selected:
            continue
        samples = {side: [] for side in engines}
        for repeat in range(args.repeats):
            order = list(engines)
            if (repeat + i) % 2:
                order.reverse()
            for side in order:
                samples[side].append(await measure(old, engines[side], cp_model, d, fixed, args.workers))
        row = table[name] = summarize(old, name, d, samples, oracle)
        if args.output:
            print(name, "original/current", *(f"{row[s]['wall_ms']}ms:{row[s]['value']}" for s in engines), flush=True)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", choices=("fork", "initial"), default="fork",
                        help="fork 为改造前 58 卡版，initial 为最初 50 卡版，后者仅支持六线程")
    parser.add_argument("--workers", type=int, default=1, help="每次求解的并发线程数")
    parser.add_argument("--repeats", type=int, default=3, help="每组重复次数")
    parser.add_argument("--seconds", type=int, default=1, help="演示盘和全库存盘的求解秒数")
    parser.add_argument("--cases", nargs="+", help="限定场景名，例如 small-mix demo-mix")
    parser.add_argument("--output", type=Path, help="JSON 报告路径，未指定则输出到终端")
    args = parser.parse_args()
    if args.baseline == "initial" and args.workers != 6:
        parser.error("最初 50 卡版固定使用六线程，请设置 --workers 6")
    if min(args.workers, args.repeats, args.seconds) < 1 or args.seconds > 120:
        parser.error("线程数、重复数须为正整数，时限须为 1–120 秒")
    if os.environ.get("PYTHONHASHSEED") != "0":
        # 固定散列表遍历顺序，不更改用户环境。
        raise SystemExit(subprocess.call([sys.executable, "-B", "-X", "utf8", *sys.argv],
                                         env={**os.environ, "PYTHONHASHSEED": "0"}))
    report = asyncio.run(run(args))
    data = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)
    if args.output:
        args.output.write_text(data + "\n", encoding="utf-8")
    else:
        print(data)


if __name__ == "__main__":
    main()
