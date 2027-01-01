"""用布尔变量表示位置，整数变量表示星数。用独立结算器核对最终解。"""

import random
from itertools import chain, combinations, permutations, zip_longest
import time
from collections import Counter, defaultdict, deque
from card_db import active_library
from card_cp import PlacementCompiler
from star_bounds import metric_bounds, upper_stars
from trade import affordable_order, available_stock, constrain_trade, trade_rank
from rules import (
    BLOCK,
    BOXES,
    CORNERS,
    MAX_LINEUP,
    using_library,
    WEIGHTS,
    focus_points,
    rating,
    N4,
    TYPES,
    lineup_count,
    open_cells,
    order,
    score,
    validate,
    check,
)


def trim(d, result):
    """只删除不影响机体、卡牌及解锁路径的空格。"""
    occupied = set(result["cards"])
    for a in result["people"]:
        occupied.update(BLOCK[a["pos"]])
    for p in reversed(result["unlock"][:]):
        if p not in occupied:
            try:
                result["unlock"] = order(d, set(result["unlock"]) - {p})
            except ValueError:
                continue
    return result


def _plan_rank(mode, result, value=None):
    """与求解目标同序。仅配队偏好在总星相同时优先激活更多种特性。"""
    if value is None:
        value = result["values"][mode]
    traits = result["metrics"]["traits"] if mode == "team" else 0
    return value, result["total"], traits, -len(result["unlock"]), *trade_rank(result)


def score_floors(d):
    if d["mode"] != "mix":
        return {}
    return {k: round(v * 10000) for k, v in d.get("minScores", {}).items() if v > 0}


def mix_value(result, reference, floors):
    parts = rating(result["metrics"], reference)
    # 未达标的试摆按总缺口排序，便于继续换卡。最终只接受非负分。
    if floors:
        gap = sum(max(0, v - parts[k]) for k, v in floors.items())
        if gap:
            return -gap
    return sum(parts.values())


def finish_mix(result, limits, floors):
    # 搜索期间基准可能提高，必须按最终基准复核，包括限时回退的试摆。
    parts = rating(result["metrics"], limits)
    check(
        all(parts[k] >= v for k, v in floors.items()),
        "限时内未找到满足各项最低分的摆法，请降低要求或延长搜索时间",
    )
    result["parts"] = {k: v / 10000 for k, v in parts.items()}
    result["values"]["mix"] = sum(parts.values()) / 10000
    result["reference"] = limits


def swaps(cards, avail, stock):
    for a, b in combinations(sorted(avail), 2):
        if cards.get(a) != cards.get(b):
            yield {b if p == a else a if p == b else p: k for p, k in cards.items()}
    if stock:
        used = Counter(cards.values())
        for code, (qty, _) in stock.items():
            if used[code] < qty:
                for p in sorted(avail):
                    if cards.get(p) != code:
                        yield cards | {p: code}


def seed(d, pool_results, floors, *, rng=None, deadline=None):
    """用几轮合法的试摆和交换提供初始下界，避免大盘限时搜索时没有结果。"""
    variants = active_library.get().variants
    if rng is None:
        rng = random.Random(42)
    best, key = None, d["mode"]
    mixing = key == "mix"
    thorough = key in ("mix", "star", "team")
    reference = dict.fromkeys(WEIGHTS, 0)

    # 只复用摆法，星数和合法性按当前对局重新结算。
    if key == "star" and d.get("starHint"):
        hint = d["starHint"]
        units, cards, extra = dict(hint["units"]), dict(hint["cards"]), hint["unlock"]
        check(all(type(p) is int and 0 <= p < 36 for p in [*units, *units.values(), *cards, *extra]))
        best = score(d, units, cards, extra)
        pool_results.append(best)

    market = bool(d.get("shop"))
    keep_layouts = key in ("star", "team") or (not mixing and d.get("plans", 1) > 1)

    def rank(r):
        if not r:
            return (float("-inf"),)
        if key == "star":
            value = 37 * r["total"] - len(r["unlock"])
        elif mixing:
            value = mix_value(r, reference, floors)
        else:
            value = r["values"][key]
        return _plan_rank(key, r, value) if market or key == "team" else (value,)

    # 部分试摆先向特殊格集中的位置扩展，剩余试摆保留随机性。
    anchors = []
    for p, block in BLOCK.items():
        ring = {q for x in block for q in N4[x]} - block
        if any(d["grid"][q] == "X" for q in block):
            continue
        value = sum(1 + 2 * (d["grid"][q] in "TS") for q in ring if d["grid"][q] != "X")
        anchors.append((value, p, ring))
    anchors.sort(reverse=True)

    stock = available_stock(d)
    pool = [k for k, (n, _) in stock.items() for _ in range(n)]
    required = set(d["required"])
    count = lineup_count(d)
    for attempt in range(54 if thorough else 35):
        if deadline is not None and time.perf_counter() >= deadline:
            break
        focus = (
            anchors[attempt % min(4, len(anchors)) if attempt % 2 else 0]
            if anchors and attempt % 3
            else None
        )
        avail, extra = open_cells(d), []
        for _ in range(d["budget"]):
            options = sorted(
                {q for p in avail for q in N4[p] if q not in avail and d["grid"][q] in "LS"}
            )
            if not options:
                break
            # 无锚点的试摆优先补足必激活所需的特殊格，其他轮次仍可探索不同路径。
            if required and not focus and sum(d["grid"][p] in "TS" for p in avail) < len(required):
                options = [q for q in options if d["grid"][q] == "S"] or options
            if focus:
                _, root, ring = focus
                rng.shuffle(options)
                pos = min(options, key=lambda q: 0 if q in BLOCK[root] else 1 if q in ring else 2)
            else:
                pos = rng.choice(options)
            avail.add(pos)
            extra.append(pos)
        n = count or attempt % min(len(d["people"]), MAX_LINEUP) + 1
        units = {}
        lineup = rng.sample(range(len(d["people"])), n)
        lead = d.get("strategy", {}).get("lead", -1)
        if lead >= 0 and lead not in lineup:
            lineup[0] = lead
        for i in lineup:
            valid = [p for p, b in BLOCK.items() if b <= avail]
            if not valid:
                break
            p = focus[1] if focus and focus[1] in valid else rng.choice(valid)
            units[i] = p
            avail -= BLOCK[p]
        if len(units) != n:
            continue
        near = {q for p in units.values() for x in BLOCK[p] for q in N4[x]}
        cells, names = list(avail), pool.copy()
        rng.shuffle(cells)
        rng.shuffle(names)
        cells.sort(key=lambda q: (q not in near, d["grid"][q] not in "TS"))
        if attempt % 2:
            names.sort(key=lambda k: not variants[k]["trait"])
        if required:
            # 每种必激活卡先留一张，分配到特殊格。
            special = [p for p in cells if d["grid"][p] in "TS"]
            if len(special) < len(required):
                continue
            chosen = {}
            for code in names:
                name = variants[code]["name"]
                if name in required:
                    chosen.setdefault(name, code)
            first = list(chosen.values())
            reserved = special[:len(first)]
            for code in first:
                names.remove(code)
            names = first + names
            cells = reserved + [p for p in cells if p not in reserved]
        if market:
            names = list(affordable_order(d, names))
        layout = dict(zip(cells, names))
        current = None
        for turn in range(21 if thorough else 8):
            trial = layout.copy()
            if turn and len(cells) > 1:
                a, b = rng.sample(cells, 2)
                if len(names) > len(layout) and turn % 4 == 0 and a in trial:
                    remaining = names.copy()
                    for value in trial.values():
                        remaining.remove(value)
                    trial[a] = rng.choice(remaining)
                else:
                    trial = {b if p == a else a if p == b else p: k for p, k in trial.items()}
            try:
                result = score(d, units, trial, extra)
            except ValueError:
                continue
            if mixing:
                for k, v in result["metrics"].items():
                    reference[k] = max(reference[k], v)
                pool_results.append(result)
            if rank(result) >= rank(current):
                layout, current = trial, result
            if not best or (rank(result), result["total"]) > (rank(best), best["total"]):
                best = result
        if keep_layouts and current:
            pool_results.append(current)
    improve = bool(pool_results) and (deadline is None or time.perf_counter() < deadline)
    if improve:
        # 对领先的不同布阵逐对换卡，让短时搜索也能利用已解锁的特殊格。
        leaders = []
        visited = set()
        for candidate in sorted(pool_results, key=rank, reverse=True):
            signature = (tuple(a["pos"] for a in candidate["people"]), tuple(sorted(candidate["cards"])))
            if signature in visited:
                continue
            visited.add(signature)
            leaders.append(candidate)
            if len(leaders) >= 5:
                break
        for i, candidate in enumerate(leaders):
            units = {a["index"]: a["pos"] for a in candidate["people"]}
            extra = candidate["unlock"]
            avail = open_cells(d).union(extra).difference(*(BLOCK[p] for p in units.values()))
            if len(avail) > 20:
                continue
            # 对总星最高的布阵再尝试换入库存里未上场的卡。
            reserves = stock if key == "star" and i == 0 else None
            for step in range(3):
                before = candidate
                cards = {p: a["code"] for p, a in candidate["cards"].items()}
                for trial in swaps(cards, avail, reserves):
                    if deadline is not None and time.perf_counter() >= deadline:
                        break
                    try:
                        r = score(d, units, trial, extra)
                    except ValueError:
                        continue
                    if mixing:
                        for k, v in r["metrics"].items():
                            reference[k] = max(reference[k], v)
                        pool_results.append(r)
                    if rank(r) > rank(candidate):
                        candidate = r
                if before is candidate:
                    break
            if keep_layouts:
                pool_results.append(candidate)
    if key == "team" and pool_results:
        # 试摆会先用满解锁额度。换卡结束后再删掉多开的空格，按实际需要比较。
        for candidate in pool_results:
            trim(d, candidate)
        return max(pool_results, key=rank)
    if improve:
        best = max(pool_results, key=rank)
    return trim(d, best) if best else None


def offense(d, result):
    """千分之一点。未指定主手时比较上阵者的平均攻击。"""
    lead = d.get("strategy", {}).get("lead", -1)
    if lead < 0:
        return result["metrics"]["attack"]
    return next(round(a["attack"] * 1000) for a in result["people"] if a["index"] == lead)


def deputy_attack(d, result):
    return sum(round(a["attack"] * 1000) for a in result["people"]
               if d["people"][a["index"]].get("deputy"))


EXPERIMENT_LIMIT = 64


def _special_sites(d, sizes):
    """补找不会被机体挡住的特殊格。每个可达格保留一条最短解锁路径，共用的路径只算一次。"""
    grid, opened = d["grid"], open_cells(d)
    paths = {p: set() for p in sorted(opened)}
    queue = deque(paths)
    while queue:
        p = queue.popleft()
        if len(paths[p]) >= d["budget"]:
            continue
        for q in N4[p]:
            if q not in paths and grid[q] in "LS":
                paths[q] = paths[p] | {q}
                queue.append(q)
    blocks = {p: set().union(*(paths[q] for q in block))
              for p, block in BLOCK.items() if block <= paths.keys()}
    specials = {p for p in paths if grid[p] in "TS"}
    rings = {p: set().union(*(N4[q] for q in BLOCK[p])) for p in blocks}
    for size in sizes:
        # 先筛机位，再为少数种子规划开格。普通求解已找到的布局另行保留。
        seeds = []
        for positions in combinations(blocks, size):
            used = set().union(*(BLOCK[p] for p in positions))
            if len(used) != 4 * size:
                continue
            extra = set().union(*(blocks[p] for p in positions))
            if len(extra) > d["budget"]:
                continue
            near = set().union(*(rings[p] for p in positions)) - used
            key = (len((opened & specials) - used) - len(extra),
                   len(near & specials), len(near & opened))
            seeds.append((key, positions, used, extra))
        best = None
        for _, positions, used, extra in sorted(seeds, reverse=True)[:6]:
            neighbors = {p: sum(p in rings[q] for q in positions) for p in paths.keys() - used}
            while len(extra) < d["budget"]:
                options = [(p not in specials, len(paths[p] - extra), -neighbors[p], p)
                           for p in neighbors.keys() - opened - extra
                           if len(paths[p] | extra) <= d["budget"]]
                if not options:
                    break
                extra.update(paths[min(options)[-1]])
            free = (opened | extra) - used
            key = (len(free & specials), sum(neighbors[p] for p in free))
            if best is None or key > best[0]:
                best = key, positions, extra
        if best:
            yield best[1], best[2]


def _experiment_trials(d, choices, stock, rank, consider):
    """保留原三方向，另行试摆技能相关的单卡、双卡和机位。提示只影响尝试顺序。"""
    deadline = time.perf_counter() + .35
    variants = active_library.get().variants
    codes = sorted(stock, key=lambda c: (c in d["stock"], variants[c]["level"], stock[c][1]),
                   reverse=True)
    traits = {}
    for code in codes:
        if variants[code]["trait"]:
            traits.setdefault(variants[code]["name"], code)
    raw = d.get("synergyHints")
    names = raw[:100] if isinstance(raw, list) else []
    hints = list(dict.fromkeys(n for n in names if isinstance(n, str) and n in traits))[:12]
    required = list(dict.fromkeys(d["required"]))
    targets = [n for n in dict.fromkeys([*hints, *traits]) if n not in required]
    lead = d.get("strategy", {}).get("lead", -1)
    count = lineup_count(d)
    sizes = [count] if count else range(1, min(MAX_LINEUP, len(d["people"])) + 1)
    teams = {n: [team for team in permutations(range(len(d["people"])), n)
                 if lead < 0 or lead in team] for n in sizes}

    anchors = {}
    for row in choices:
        n = len(row["people"])
        if n not in anchors or rank(row) > rank(anchors[n]):
            anchors[n] = row
    sites = list(_special_sites(d, sizes))
    for size, anchor in anchors.items():
        positions = tuple(a["pos"] for a in anchor["people"])
        cards = {p: c["code"] for p, c in anchor["cards"].items()}
        for team in teams[size]:
            consider(dict(zip(team, positions)), cards, anchor["unlock"])
        if (positions, set(anchor["unlock"])) not in sites:
            sites.append((positions, set(anchor["unlock"])))

    # 只换机位可能使另一成员违反严格最高，额外试摆相应类型的相邻卡。
    highest = {person.get("highest") for person in [*d["people"], d.get("strategy", {})]}
    focus = [[c for c in codes if variants[c]["kind"] == kind for _ in range(stock[c][0])]
             for kind in TYPES if kind in highest]

    def site_trials(positions, extra):
        # 每处机位先试提示卡组、关闭非必选特性的对照和严格最高项，再扩展单卡与双卡。
        size = len(positions)
        free = (open_cells(d) | extra).difference(*(BLOCK[p] for p in positions))
        cells = sorted(free, key=lambda p: (-sum(bool(BLOCK[q].intersection(N4[p]))
                                                for q in positions), p))
        special = [p for p in cells if d["grid"][p] in "TS"]
        room = len(special) - len(required)
        if room < 0:
            return
        preferred = [c["code"] for c in anchors.get(size, {}).get("cards", {}).values()]
        trials = [(targets[:room], preferred), (None, preferred)]
        trials.extend(([], group) for group in focus if group)
        rotate = len(trials)
        if room:
            trials.extend(([n], preferred) for n in targets)
        if room >= 2:
            trials.extend((pair, preferred) for pair in combinations(targets[:8], 2))
        for i, (trial, first) in enumerate(trials):
            if time.perf_counter() >= deadline:
                return
            order_codes = [traits[n] for n in required + list(trial or [])]
            reserved = special[:len(order_codes)]
            skip = special if trial is None else reserved
            slots = reserved + [p for p in cells if p not in skip]
            used = Counter(order_codes)
            for code in first:
                if len(order_codes) >= len(slots):
                    break
                if used[code] < stock[code][0]:
                    order_codes.append(code)
                    used[code] += 1
            remaining = (c for c in codes for _ in range(stock[c][0] - used[c]))
            pool = chain(order_codes, remaining)
            cards = dict(zip(slots, affordable_order(d, pool) if d.get("shop") else pool))
            group = teams[size]
            yield positions, sorted(extra), cards, group if i < rotate else [group[i % len(group)]]

    # 同轮先在各人数的机位上试同类模板。避免单人名单的全部单、双卡试算耗尽预算。
    for batch in zip_longest(*(site_trials(*site) for site in sites)):
        for item in batch:
            if item is None:
                continue
            positions, extra, cards, group = item
            for team in group:
                if time.perf_counter() >= deadline:
                    return hints
                consider(dict(zip(team, positions)), cards, extra)
    return hints


def _experiment_choices(d, choices, results, rank, hints):
    """分配名单、协同卡组、相邻卡受益人的名额，避免面板排序提前淘汰协同方案。"""
    def lineup(t):
        return frozenset(a["index"] for a in t["people"])

    def assignment(t):
        # 区域骑士可由机体直接覆盖特殊格而额外获得增伤，即使相邻卡相同也需区分。
        buffs = tuple(sorted((a["index"], tuple(sorted(a["buffs"].items()))) for a in t["people"]))
        return buffs, tuple(sorted(
            (c["code"], c["star"], c["lost"], c["active"], tuple(sorted(c["near"]))) for c in t["cards"].values()
        ))

    ranked = sorted(choices, key=rank, reverse=True)
    priority = {name: len(hints) - i for i, name in enumerate(hints)}
    synergy = sorted(ranked, key=lambda t: sum(priority.get(n, 0) for n in set(t["traits"])),
                     reverse=True) if hints else ranked
    extra = []
    seen = {assignment(t) for t in results}

    def add(t):
        if len(extra) == EXPERIMENT_LIMIT:
            return
        key = assignment(t)
        if key in seen:
            return
        seen.add(key)
        row = dict(t, optimal=False, fallback=False, bound=None, method="alternative",
                   directions=["experiment"], attackTarget=offense(d, t) / 1000,
                   deputyAttack=deputy_attack(d, t) / 1000)
        row.pop("provenMetrics", None)
        extra.append(row)

    def cover(pool, profile, limit=EXPERIMENT_LIMIT):
        covered = set()
        for t in pool:
            if len(extra) >= limit:
                break
            key = profile(t)
            if key not in covered:
                covered.add(key)
                add(t)

    cover(ranked, lineup)
    if hints:
        cover(synergy, lineup)
        missing = set(hints)
        for t in synergy:
            if missing.intersection(t["traits"]):
                add(t)
                missing.difference_update(t["traits"])
                if not missing:
                    break
    # 保留负协同的对照方案，随后给最多四名成员各留六个属性方向的名额。
    add(min(ranked, key=lambda t: t["metrics"]["traits"]))
    cover(synergy, lambda t: frozenset(t["traits"]), 40)
    # 每位成员的攻击、抗压、四种拼点都有机会单独发挥作用，尤其在更换风格与主手时。
    for i in range(len(d["people"])):
        rows = [((*a["values"], a["attack"], a["pressure"]), t)
                for t in ranked for a in t["people"] if a["index"] == i]
        if rows:
            for j in range(6):
                add(max(rows, key=lambda x: x[0][j])[1])
    cover(ranked, lambda t: frozenset(t["traits"]))
    cover(ranked, lambda t: tuple(sorted(c["code"] for c in t["cards"].values())))
    for t in ranked:
        if len(extra) >= EXPERIMENT_LIMIT:
            break
        add(t)
    return extra


def with_plans(d, primary, candidates):
    """每个方向只推荐在该项确有优势的解，同一解可以同时胜出多个方向。"""
    count = d.get("plans", 1)
    if count == 1:
        return primary
    start = time.perf_counter()
    mode, floors = d["mode"], score_floors(d)
    experiment = count == 3 and d.get("experiment") is True
    limits = primary["reference"].copy() if experiment and mode == "mix" else None
    choices = [primary]

    def layout(a):
        return ({u["index"]: u["pos"] for u in a["people"]},
                {p: c["code"] for p, c in a["cards"].items()}, a["unlock"])

    def signature(units, cards, extra):
        return tuple(sorted(units.items())), tuple(sorted(cards.items())), tuple(sorted(extra))

    seen = {signature(*layout(primary))}

    def consider(units, cards, extra):
        key = signature(units, cards, extra)
        if key in seen:
            return
        seen.add(key)
        try:
            t = trim(d, score(d, units, cards, extra))
            if mode == "mix":
                if limits is not None:
                    # 限时求得的分母不是硬上限。先记下所有合法盘的峰值，再按初始分母临时排序。
                    # 分母只增不减，现已不满足最低分的盘在最终复核时也不会达标。
                    for k, v in t["metrics"].items():
                        limits[k] = max(limits[k], v)
                elif any(v > primary["reference"][k] for k, v in t["metrics"].items()):
                    return
                finish_mix(t, primary["reference"], floors)
        except ValueError:
            return
        choices.append(t)

    # 独立求解的结果放最前，避免被限时复核截掉。浏览器回退也使用相同的方向选择。
    for candidate in candidates:
        if time.perf_counter() - start > .28 and len(seen) >= 4:
            break
        consider(*layout(candidate))

    def rank(t):
        return _plan_rank(mode, t), offense(d, t), deputy_attack(d, t), t["metrics"]["pressure"]

    def attack_rank(t):
        return offense(d, t), deputy_attack(d, t), *rank(t)

    def pressure_rank(t):
        return t["metrics"]["pressure"], *rank(t)

    # 继续改善各个方向的摆法，避免只从综合最优解附近取样。
    objectives = [("overall", rank), ("output", attack_rank), ("survival", pressure_rank)][:count]
    stock = available_stock(d)
    visited = set()
    for _, objective in objectives:
        anchor = max(choices, key=objective)
        if id(anchor) in visited:
            continue
        visited.add(id(anchor))
        units, cards, extra = layout(anchor)
        avail = (open_cells(d) | set(extra)).difference(*(BLOCK[p] for p in units.values()))
        for i in units:
            for j in range(len(d["people"])):
                if i != j:
                    changed = units.copy()
                    changed[j] = changed.pop(i)
                    if j in units:
                        changed[i] = units[j]
                    consider(changed, cards, extra)
        for n, trial in enumerate(swaps(cards, avail, stock)):
            if n >= 180 or time.perf_counter() - start > .48:
                break
            consider(units, trial, extra)

    # 保留原来的三个方向。仅在智能配队刷新综合分基准时，按新分母重新选出三个方向。
    standard = choices.copy() if experiment else choices
    if experiment:
        hints = _experiment_trials(d, choices, stock, rank, consider)
        if limits is not None and limits != primary["reference"]:
            primary["optimal"] = False
            primary["bound"] = None
            if "provenMetrics" in primary:
                primary["provenMetrics"] = [k for k in primary["provenMetrics"]
                                            if limits[k] == primary["reference"][k]]
            eligible = []
            for t in choices:
                try:
                    finish_mix(t, limits, floors)
                except ValueError:
                    continue
                eligible.append(t)
            check(eligible, "更新综合评分基准后，已找到的摆法均未达到各项最低分，请降低要求或延长搜索时间")
            standard = choices = eligible

    winner = max(standard, key=rank)
    if winner is not primary:
        # 只有原目标达到同样的值，才可以沿用该目标的最优性证明。
        for key in ("timing", "method", "provenMetrics", "bound", "fallback"):
            if key in primary:
                winner[key] = primary[key]
        winner["optimal"] = primary["optimal"] and _plan_rank(mode, winner) == _plan_rank(mode, primary)

    results = []
    for direction, objective in objectives:
        t = max(standard, key=objective)
        # 同一方向没有收益时合并标签，不靠降低其他指标补足三套。
        if direction == "output" and attack_rank(t)[:2] == attack_rank(winner)[:2]:
            t = winner
        elif direction == "survival":
            t = next((r for r in results if r["metrics"]["pressure"] == t["metrics"]["pressure"]), t)
        if "directions" not in t:
            t["directions"] = []
            if t is not winner:
                t.update(optimal=False, fallback=False, method="alternative", bound=None)
            results.append(t)
        t["directions"].append(direction)
        t["attackTarget"] = offense(d, t) / 1000
        t["deputyAttack"] = deputy_attack(d, t) / 1000
    extra_plans = []
    if experiment:
        extra_plans = _experiment_choices(d, choices, results, rank, hints)
        winner["experimentChoices"] = extra_plans
    elapsed = round(primary["elapsed"] + time.perf_counter() - start, 2)
    for t in [*results, *extra_plans]:
        t["elapsed"] = elapsed
    winner["alternatives"] = results[1:]
    return winner


def solve_browser(d):
    """浏览器无法加载 CP-SAT 时，在限时内反复试摆、换卡。"""
    with using_library(d):
        return _solve_browser(d)


def _solve_browser(d):
    validate(d)
    start = time.perf_counter()
    deadline = start + d["seconds"]
    rng = random.Random(42)
    limits = dict.fromkeys(WEIGHTS, 0)
    leaders = []
    mode = d["mode"]
    floors = score_floors(d)

    def rank(a):
        value = mix_value(a, limits, floors) if mode == "mix" else a["values"][mode]
        return _plan_rank(mode, a, value)

    while time.perf_counter() < deadline:
        batch = []
        best = seed(d, batch, floors, rng=rng, deadline=deadline)
        if not best:
            continue
        if mode == "mix":
            for k in limits:
                limits[k] = max(limits[k], max(a["metrics"][k] for a in batch))
        pool = [*leaders, best, *batch]
        leaders = sorted(pool, key=rank, reverse=True)[:12]
        if d.get("plans", 1) > 1:
            legal = [a for a in pool if rank(a)[0] >= 0]
            if legal:
                leaders.extend([max(legal, key=lambda a: (offense(d, a), deputy_attack(d, a), rank(a))),
                                max(legal, key=lambda a: (a["metrics"]["pressure"], rank(a)))])
    check(leaders, "限时内未找到摆法，请检查技能和必激活条件、延长搜索时间或改用本机版")
    result = trim(d, leaders[0])
    if mode == "mix":
        finish_mix(result, limits, floors)
    result.update(optimal=False, fallback=True, elapsed=round(time.perf_counter() - start, 2))
    return with_plans(d, result, leaders)


def solve(d, fixed=None, *, progress=None):
    import asyncio
    from ortools.sat.python import cp_model

    return asyncio.run(solve_shared(d, cp_model, 6, fixed, progress=progress))


async def solve_shared(d, cp_model, workers, fixed=None, *, progress=None):
    """两端共用建模与复核。仅 WASM 的 solve 返回可等待的 Promise 包装。"""
    with using_library(d) as library:
        candidates = []
        result = await _solve_shared(d, cp_model, workers, fixed, library.variants, progress, candidates)
        return result if fixed is not None else with_plans(d, result, candidates)


async def _solve_shared(d, cp_model, workers, fixed, variants, progress, candidates):
    validate(d)
    start = time.perf_counter()
    native = hasattr(cp_model, "CpSolverSolutionCallback")
    if native and fixed is None:
        from small_solver import try_small
        if progress:
            progress(dict(phase="small"))
        result = try_small(d)
        if result is not None:
            return result
    if progress:
        progress(dict(phase="seed"))
    mode = d["mode"]
    mixing = mode == "mix"
    prefer_traits = mode == "team"
    floors = score_floors(d)
    initial = seed(d, candidates, floors) if fixed is None else None
    model_start = time.perf_counter()
    timing = dict(seed_ms=round((model_start - start) * 1000, 2), model_ms=0, solve_ms=0,
                  call_ms=0, calls=0, workers=workers)
    people, stock, grid = d["people"], available_stock(d), d["grid"]
    required_count = lineup_count(d)
    sources = {}
    max_star = upper_stars(d, sources)
    space = len(open_cells(d)) + min(d["budget"], sum(t in "SL" for t in grid))
    slots = min(sum(n for n, _ in stock.values()), max(0, space - 4 * (required_count or 1)))
    limits_by_mode, hit_limits, max_hits = metric_bounds(d, stock, slots, max_star)
    if prefer_traits:
        limits_by_mode["team"] = (9999 + 8 * max_star) * 100
    multi = d.get("plans", 1) > 1 and fixed is None
    policy = d.get("strategy", {})
    lead = policy.get("lead", -1)
    if (initial and not mixing and not multi and not initial["unlock"] and not initial.get("trade", {}).get("cost")
            and (not prefer_traits or initial["metrics"]["traits"] == limits_by_mode["traits"])
            and initial["total"] == max_star and initial["values"][d["mode"]] == limits_by_mode[d["mode"]]):
        timing["model_ms"] = round((time.perf_counter() - model_start) * 1000, 2)
        initial.update(method="bound", timing=timing, optimal=True, bound=limits_by_mode[d["mode"]],
                       elapsed=round(time.perf_counter() - start, 2), fallback=False)
        return initial
    if progress:
        progress(dict(phase="model", stars=initial and initial["total"]))
    m = cp_model.CpModel()
    new = lambda: m.new_bool_var("")

    def atleast(expr, k=1):
        if isinstance(expr, int):
            return int(expr >= k)
        b = new()
        m.add(expr >= k).only_enforce_if(b)
        m.add(expr < k).only_enforce_if(~b)
        return b

    def gate(b, expr, maximum=1):
        if isinstance(expr, int):
            return b * expr
        v = m.new_int_var(0, maximum, "")
        m.add(v == expr).only_enforce_if(b)
        m.add(v == 0).only_enforce_if(~b)
        return v

    # 解锁必须有一个更早开放的上下左右邻格，深度严格递减可排除孤岛。
    opened = open_cells(d)
    cells = opened.copy()
    for _ in range(d["budget"]):
        cells |= {q for p in cells for q in N4[p] if grid[q] in "LS"}
    cells = sorted(cells)
    extra = {p: new() for p in cells if p not in opened}
    m.add(sum(extra.values()) <= d["budget"])
    depth = {p: m.new_int_var(1, d["budget"], "") for p in extra}
    for p in extra:
        if not opened.intersection(N4[p]):
            earlier = []
            for q in N4[p]:
                if q in extra:
                    link = new()
                    m.add_implication(link, extra[q])
                    m.add(depth[q] < depth[p]).only_enforce_if(link)
                    earlier.append(link)
            m.add_bool_or(earlier).only_enforce_if(extra[p])

    positions = {p: b for p, b in BLOCK.items() if b <= set(cells) and len(b - opened) <= d["budget"]}
    check(positions, "没有可用的 2×2 机体位置，请检查已开放格与解锁次数")
    ids = range(len(people))
    unit = [{p: new() for p in positions} for i in ids]
    used = [new() for i in ids]
    for i in ids:
        m.add(sum(unit[i].values()) == used[i])
    m.add(sum(used) == required_count if required_count else sum(used) >= 1)
    if not required_count and len(people) > MAX_LINEUP:
        m.add(sum(used) <= MAX_LINEUP)
    if lead >= 0:
        m.add(used[lead] == 1)
    x = {p: {k: new() for k in stock} for p in cells}
    has, typ, adj = {}, {}, {}
    for p in cells:
        has[p] = new()
        m.add(sum(x[p].values()) == has[p])
        occupied = sum(unit[i][q] for q, b in positions.items() if p in b for i in ids)
        m.add(has[p] + occupied <= extra.get(p, 1))
        for t in TYPES:
            typ[p, t] = sum(v for k, v in x[p].items() if variants[k]["kind"] == t)
        for i in ids:
            adj[p, i] = new()
            m.add(
                adj[p, i]
                == sum(unit[i][q] for q, b in positions.items() if p not in b and b.intersection(N4[p]))
            )
    counts = {k: sum(x[p][k] for p in cells) for k in stock}
    m.add(sum(has.values()) + 4 * sum(used) <= len(opened) + sum(extra.values()))
    m.add(sum(has.values()) <= slots)
    for name, (qty, _) in stock.items():
        m.add(counts[name] <= qty)
    cost, expense = constrain_trade(m, d, counts)

    if fixed is not None:
        cards0 = fixed[1]
        # 无法负担的商品可能已从建模池剔除，固定盘面必须明确拒绝。
        check(all(k in stock for k in cards0.values()), "固定摆法含未持有且无法购买的卡牌")
    def apply_hint(candidate):
        if candidate is not None:
            m.clear_hints()
            anchors = {u["index"]: u["pos"] for u in candidate["people"]}
            layout = {p: c["code"] for p, c in candidate["cards"].items()}
            unlocks = candidate["unlock"]
        else:
            anchors, layout, unlocks = fixed

        def hint(v, b):
            if fixed is not None:
                m.add(v == int(b))
            else:
                m.add_hint(v, int(b))

        for i in ids:
            for p, v in unit[i].items():
                hint(v, anchors.get(i) == p)
        for p in cells:
            for k, v in x[p].items():
                hint(v, layout.get(p) == k)
        for p, v in extra.items():
            hint(v, p in unlocks)

    if fixed is not None or initial:
        apply_hint(initial)

    compiler = PlacementCompiler(m, x, has, adj, used, people, grid, d.get("teamSense"))
    income = defaultdict(list)
    active = defaultdict(list)
    box = d["box"]
    preset = BOXES[box]
    growth = preset.get("growth")
    if growth:
        attr, step = growth["attr"], growth["step"]
        if attr == "sense" and "teamSense" in d:
            growth_stars = min(5, d["teamSense"] // step)
        else:
            amount = compiler.aggregate("sum", "team." + attr, None)
            tier = m.new_int_var(0, sum(a[attr] for a in people) // step, "")
            m.add_division_equality(tier, amount, step)
            growth_stars = m.new_int_var(0, 5, "")
            m.add_min_equality(growth_stars, [5, tier])
    if "units" in preset:
        enabled = new()
        m.add(sum(used) == preset["units"]).only_enforce_if(enabled)
        m.add(sum(used) != preset["units"]).only_enforce_if(~enabled)
    for p in cells:
        n = sum(adj[p, i] for i in ids)
        if grid[p] in "TS":
            for code, b in x[p].items():
                card = variants[code]
                if card["trait"]:
                    active[card["name"]].append(b)
        if box == "聚光灯++":
            income[p].append(sum(a["will"] // 200 * adj[p, i] for i, a in enumerate(people)))
        elif box == "三角进攻":
            income[p].append(preset["stars"] * gate(enabled, atleast(n, 2)))
        elif box == "合锋破阵":
            corners = [q for q in CORNERS & positions.keys() if BLOCK[q].intersection(N4[p])]
            touched = sum(unit[i][q] for q in corners for i in ids)
            income[p].append(preset["stars"] * gate(enabled, atleast(touched)))
        elif box == "区域骑士" and grid[p] in "TS":
            income[p].append(preset["stars"] * enabled)

        if box == "村好剑":
            income[p].append(compiler.aggregate("max", "adj.will", p, 200))

    compiler.emit(income, growth, growth_stars if growth else 0)
    del compiler  # 搜索前释放本次建模的表达式和选择器缓存
    for k in d["required"]:
        m.add(sum(active[k]) >= 1)
    stars = {}
    max_cap = max((cap for _, cap in stock.values()), default=0)
    for p in cells:
        stars[p] = m.new_int_var(0, max_cap, "")
        cap = sum(stock[k][1] * v for k, v in x[p].items())
        m.add_min_equality(stars[p], [sum(income[p]), cap])
    total = m.new_int_var(3, max_star, "")
    m.add(total == sum(stars.values()) + 3 * sum(used))
    if sources and len(cells) >= 12:
        # 一张卡可给其他卡加星，按“发出”的上界合计，不能把它误当作自身封顶。
        box_limit = 0
        if growth:
            limit = growth_stars if isinstance(growth_stars, int) else 5
            box_limit += limit * sum(counts[k] for k in stock if variants[k]["kind"] in growth["kinds"])
        if box in ("聚光灯++", "村好剑"):
            box_limit += max(a["will"] for a in people) // 200 * sum(has.values())
        elif required_count == preset.get("units"):
            if box == "区域骑士":
                box_limit += preset["stars"] * sum(has[p] for p in cells if grid[p] in "TS")
            else:
                box_limit += preset["stars"] * sum(has.values())
        m.add(total <= 3 * required_count + box_limit + sum(sources[k] * counts[k] for k in stock))
    best = []
    individual = [[] for i in ids]
    if d["mode"] != "star" or policy.get("highest") or any(a.get("highest") for a in people):
        base_bound = sum(max(a["base"][j] for a in people) for j in range(4))
        for j, t in enumerate(TYPES):
            per_unit = []
            for i, a in enumerate(people):
                hits = m.new_int_var(0, hit_limits[j], "")
                m.add(hits == sum(gate(adj[p, i], typ[p, t]) for p in cells))
                points = m.new_int_var(0, hit_limits[j] * max_star, "")
                m.add_multiplication_equality(points, [hits, total])
                per_unit.append(points + used[i] * a["base"][j])
                individual[i].append(per_unit[-1])
            high = m.new_int_var(0, 8 * max_star + 9999, "")
            m.add_max_equality(high, per_unit)
            best.append(high)
        m.add(sum(best) <= base_bound + max_hits * total)
        low = m.new_int_var(0, 8 * max_star + 9999, "")
        m.add_min_equality(low, best)
        for i, a in enumerate(people):
            if a.get("highest"):
                ix = TYPES.index(a["highest"])
                for j, other in enumerate(individual[i]):
                    if j != ix:
                        m.add(individual[i][ix] > other).only_enforce_if(used[i])
        options = {"sum": sum(best), "min": low, "top3": sum(best) - low, "star": total}
        weights = [a.get("weight", 1) for a in people]
        group = best
        if policy.get("scope") == "average" and (d["mode"] == "team" or policy.get("highest")):
            group = [sum(weights[i] * individual[i][j] for i in ids) for j in range(4)]
        if policy.get("highest"):
            ix = TYPES.index(policy["highest"])
            for j in range(4):
                if j != ix:
                    m.add(group[ix] > group[j])
        if d["mode"] == "team":
            denominator = m.new_int_var(1, sum(weights), "")
            m.add(denominator == sum(weights[i] * used[i] for i in ids))

            def average(numerator):
                mean = m.new_int_var(0, (9999 + 8 * max_star) * 840, "")
                m.add_division_equality(mean, numerator, denominator)
                return mean

            group_score = focus_points(group, policy)
            if policy.get("scope") == "average":
                group_score = average(group_score)
            mean = average(sum(focus_points(individual[i], people[i]) * weights[i] for i in ids))
            share = policy.get("share", 40)
            team = m.new_int_var(0, limits_by_mode["team"], "")
            m.add_division_equality(team, mean * (100 - share) + group_score * share, 840)
            options["team"] = team
    else:
        options = {"star": total}
    if mixing or prefer_traits:
        # 同名卡的不同等级和副本共用一个激活标记。
        options["traits"] = sum(atleast(sum(v)) for v in active.values())
    if mixing or multi:
        # 多人攻防取上阵角色平均，避免多放机体直接抬高面板。
        count_units = required_count or m.new_int_var(1, min(len(people), MAX_LINEUP), "")
        if not required_count:
            m.add(count_units == sum(used))
        flat = total * preset.get("attackPerStar", 0)
        # 锋芒毕露达到门槛后按全部星数增加抗压。
        extra_pressure = 3 * gate(atleast(total, 100), total, max_star) if box == "合锋破阵" else 0
        stats = {"attack": [], "pressure": []}
        peaks = {label: max((variants[k]["bonuses"].get(label, 0) for k in stock), default=0)
                 for label in ("攻击", "抗压")}
        for i, a in enumerate(people):
            atk = a.get("attack", 40)
            hp = a.get("pressure", 400)
            attack_terms = [atk * 1000 * used[i]]
            stats["pressure"].append(hp * 1000 * used[i])
            for p in cells:
                for label, key, base in (("攻击", "attack", atk), ("抗压", "pressure", hp)):
                    bonus = sum(variants[k]["bonuses"].get(label, 0) * v for k, v in x[p].items())
                    # 此处用真实峰值过小的离散域会显著拖慢多机体的求解初始化。
                    # 上界略放宽不改变约束，等式仍只允许该格的真实加成或 0。
                    if base and peaks[label]:
                        terms = attack_terms if key == "attack" else stats[key]
                        terms.append(base * gate(adj[p, i], bonus, max(128, peaks[label])))
            stats["attack"].extend(attack_terms)
            if i == lead:
                options["leadAttack"] = sum(attack_terms) + flat * 1000
        for key, bonus in (("attack", flat), ("pressure", 15 * flat + extra_pressure)):
            # 每台 2×2 机体至多接触八张卡。自定义库不受旧面板常数限制。
            label = "攻击" if key == "attack" else "抗压"
            peak = peaks[label]
            base_max = max(a.get(key, 40 if key == "attack" else 400) for a in people)
            mean = m.new_int_var(0, base_max * (1000 + 8 * peak), "")
            m.add_division_equality(mean, sum(stats[key]), count_units)
            options[key] = mean + bonus * 1000

    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = workers
    if len(stock) * len(cells) >= 240:
        solver.parameters.cp_model_presolve = False

    timing["model_ms"] = (time.perf_counter() - model_start) * 1000

    async def search(expr, seconds, phase, *, constrained=False):
        objective_start = time.perf_counter()
        m.maximize(expr)
        solver.parameters.max_time_in_seconds = max(0.02, seconds)
        callback = None
        if progress:
            progress(dict(phase=phase))
            if native and phase != "expense":
                class Updates(cp_model.CpSolverSolutionCallback):
                    def on_solution_callback(self):
                        value, bound = round(self.objective_value), round(self.best_objective_bound)
                        if phase in ("mix", "primary"):
                            value, bound = (value + 36) // tie, (bound + 36) // tie
                        progress(dict(phase=phase, value=value, bound=max(value, bound),
                                      stars=self.value(total)))
                callback = Updates()
        before = time.perf_counter()
        timing["model_ms"] += (before - objective_start) * 1000
        status = solver.solve(m, callback) if callback else solver.solve(m)
        if hasattr(status, "__await__"):
            status = await status
        timing["call_ms"] += (time.perf_counter() - before) * 1000
        timing["solve_ms"] += solver.wall_time * 1000
        timing["calls"] += 1
        timing.setdefault("stages", []).append(dict(phase=phase, ms=round(solver.wall_time * 1000, 2),
                                                   proven=status == cp_model.OPTIMAL))
        if status == cp_model.INFEASIBLE:
            if constrained:
                raise ValueError("没有同时满足各项最低分的摆法，请降低要求")
            if initial:
                raise RuntimeError("Seed conflicts with model")
            if d.get("shop"):
                raise ValueError("没有合法摆法，请检查可用 PT、卖卡开关、必选特性和解锁格数")
            raise ValueError("没有合法摆法，请检查主手、最高属性、技能要求、必选特性和可解锁格数")
        if status == cp_model.MODEL_INVALID:
            raise RuntimeError(m.validate())
        if status not in (cp_model.FEASIBLE, cp_model.OPTIMAL):
            return None, False
        read = solver.value
        units = {i: p for i in ids for p, v in unit[i].items() if read(v)}
        placed = {p: k for p in cells for k, v in x[p].items() if read(v)}
        result = score(d, units, placed, [p for p, v in extra.items() if read(v)])
        if (
            read(total) != result["total"]
            or (d.get("shop") and read(cost) != result["trade"]["cost"])
            or any(read(stars[p]) != c["star"] for p, c in result["cards"].items())
            or (mixing and any(read(options[k]) != v for k, v in result["metrics"].items()))
            or (prefer_traits and read(options["traits"]) != result["metrics"]["traits"])
            or (multi and (read(options["pressure"]) != result["metrics"]["pressure"]
                           or read(options["leadAttack" if lead >= 0 else "attack"]) != offense(d, result)))
        ):
            raise RuntimeError("Independent evaluation failed")
        return result, status == cp_model.OPTIMAL

    # 盘面最多解锁 36 格。低一层的最大差距始终小于高一层的 1 个单位。
    trait_limit = limits_by_mode["traits"] if prefer_traits else 0
    star_step = 37 * (trait_limit + 1)
    tie = star_step * (max_star + 1)

    def objective(value, stars, traits, unlocks):
        return value * tie + stars * star_step + (traits * 37 if prefer_traits else 0) - unlocks

    exact = True
    deadline = time.perf_counter() + d["seconds"]

    async def specialties():
        if not multi:
            return
        # 复用同一组硬约束。在加入主目标下界前分开求解，避免互相锁死。
        goals = [("output", options["leadAttack" if lead >= 0 else "attack"]),
                 ("survival", options["pressure"])][:d["plans"] - 1]
        budget = max(.02, (deadline - time.perf_counter()) / (len(goals) + 2))
        for phase, expr in goals:
            candidate, _ = await search(expr, budget, phase, constrained=bool(floors))
            if candidate:
                candidates.insert(0, candidate)

    if mixing:
        # 对各分项分别找可行基准，再把剩余预算用于综合目标。小盘可证明全部基准最优。
        proven = []
        for k in WEIGHTS:
            if fixed is not None:
                break
            peak = max((a["metrics"][k] for a in candidates), default=-1)
            if peak == limits_by_mode[k]:
                proven.append(k)
                continue
            remaining = deadline - time.perf_counter()
            if remaining < d["seconds"] * .55:
                exact = False
                continue
            r, ok = await search(options[k], min(d["seconds"] * 0.08, remaining), k)
            if ok or (r and r["metrics"][k] == limits_by_mode[k]):
                proven.append(k)
                ok = True
            exact &= ok
            if r:
                candidates.append(r)

        def maxima():
            return {k: max((a["metrics"][k] for a in candidates), default=0) for k in WEIGHTS}

        reference = maxima()
        model_start = time.perf_counter()
        terms = []
        for k, weight in WEIGHTS.items():
            limit = reference[k]
            if not limit:
                # 基准为零时，只有找到正值才可能满足该项最低分。
                if k in floors:
                    m.add(options[k] >= 1)
                continue
            term = m.new_int_var(0, 10**11, "")
            m.add_division_equality(term, options[k] * (weight * 10000) + limit // 2, limit)
            if k in floors:
                m.add(term >= floors[k])
            terms.append(term)
        # 五项基准全为零时综合分为零，总星仍作为独立的次级目标。
        target = sum(terms) if terms else m.new_int_var(0, 0, "")
        await specialties()
        leader = max(candidates, key=lambda a: _plan_rank(mode, a, mix_value(a, reference, floors)), default=None)
        lower = mix_value(leader, reference, floors) if leader else -1
        if lower >= 0:
            m.add(target >= lower)
            if leader is not initial:
                apply_hint(leader)
        timing["model_ms"] += (time.perf_counter() - model_start) * 1000
        r, ok = await search(
            objective(target, total, 0, sum(extra.values())),
            deadline - time.perf_counter(),
            "mix",
            constrained=bool(floors),
        )
        if r:
            candidates.append(r)
        check(candidates, "限时内没有找到可行解，请检查技能要求或延长搜索时间")
        limits = maxima()
        exact &= ok and (reference == limits or fixed is not None)

        def rank(a):
            return _plan_rank(mode, a, mix_value(a, limits, floors))

        result = max(candidates, key=rank)
        finish_mix(result, limits, floors)
        bound = None
    else:
        target = options[mode]
        primary_goal = objective(target, total, options.get("traits", 0), sum(extra.values()))
        await specialties()
        if multi and candidates:
            initial = max(candidates, key=lambda a: _plan_rank(mode, a))
            apply_hint(initial)
        if initial:
            model_start = time.perf_counter()
            m.add(primary_goal >= objective(initial["values"][mode], initial["total"],
                                            initial["metrics"]["traits"], len(initial["unlock"])))
            timing["model_ms"] += (time.perf_counter() - model_start) * 1000
        r, exact = await search(primary_goal, deadline - time.perf_counter(), "primary")
        result = r or initial
        if r and initial and d.get("shop") and _plan_rank(mode, initial) > _plan_rank(mode, r):
            result = initial
        check(result, "限时内没有找到可行解，请延长搜索时间或检查条件")
        if r and solver.value(target) != result["values"][d["mode"]]:
            raise RuntimeError("Target mismatch")
        bound = limits_by_mode[d["mode"]]
        if r:
            bound = min(bound, (round(solver.best_objective_bound) + 36) // tie)
    # 固定前面各层目标，在剩余时间内再省 PT，避免直接放大综合目标系数导致整数溢出。
    if fixed is None and result.get("trade", {}).get("cost"):
        spare_time = deadline - time.perf_counter()
        if r and spare_time > .03 and (not mixing or reference == limits):
            goal = sum(rating(result["metrics"], limits).values()) if mixing else result["values"][d["mode"]]
            m.add(target == goal)
            m.add(total == result["total"])
            if prefer_traits:
                m.add(options["traits"] == result["metrics"]["traits"])
            m.add(sum(extra.values()) == len(result["unlock"]))
            apply_hint(result)
            cheaper, economy_optimal = await search(-expense, spare_time, "expense")
            if cheaper and trade_rank(cheaper) > trade_rank(result):
                if mixing:
                    # 交易阶段也可能提高此前未证最优的基准。统一重评后再比较。
                    candidates.append(cheaper)
                    limits = maxima()
                    exact &= limits == reference
                    result = max(candidates, key=rank)
                    finish_mix(result, limits, floors)
                else:
                    result = cheaper
            exact &= economy_optimal
        else:
            exact = False
    for key in ("model_ms", "call_ms", "solve_ms"):
        timing[key] = round(timing[key], 2)
    if mixing and fixed is None:
        result["provenMetrics"] = proven
    result.update(
        timing=timing, method="cp",
        optimal=exact, bound=bound, elapsed=round(time.perf_counter() - start, 2), fallback=r is None
    )
    return trim(d, result) if fixed is None else result
