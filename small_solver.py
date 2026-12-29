"""本机小盘精确搜索。按几何关系批量估界，所有候选的实际得分仍由 rules.score 计算。"""

from collections import Counter, defaultdict
from itertools import combinations, combinations_with_replacement, permutations
from math import comb
from time import perf_counter

import numpy as np

from card_db import active_library
from rules import BLOCK, N4, TYPES, WEIGHTS, box_bonus, check, lineup_count, open_cells, rating, score
from star_bounds import upper_stars
from trade import available_stock, settle, trade_rank


# 分别限制开格搜索、保留的布局、上界矩阵和完整结算缓存。超限不会截去某些候选继续判优。
_MAX_LAYER = 12000
_MAX_LAYOUTS = 40000
_MAX_HANDS = 750
_MAX_GROUPS = 250000
_MAX_EVALUATIONS = 4096


class _UseCP(Exception):
    """超过小盘的工作量或时间限制，不作最优性判断，回到通用求解器。"""


def _geometry(d, count, slots, deadline):
    # 逐层拓展四邻，合并同一开放集合的不同开格顺序。含不新增格和有空位的布局。
    start = frozenset(open_cells(d))
    layer = {start}
    groups = [defaultdict(list) for _ in range(slots + 1)]
    layouts = 0
    for depth in range(d["budget"] + 1):
        if not layer:
            break
        following = set()
        for opened in layer:
            if perf_counter() > deadline or len(following) > _MAX_LAYER:
                raise _UseCP
            if depth < d["budget"]:
                following.update(opened | {q} for p in opened for q in N4[p]
                                 if q not in opened and d["grid"][q] in "LS")
            if len(opened) < 4 * count:
                continue
            anchors = [a for a, block in BLOCK.items() if block <= opened]
            extra = sorted(opened - start)
            for positions in permutations(anchors, count):
                blocks = [BLOCK[a] for a in positions]
                occupied = set().union(*blocks)
                if len(occupied) != 4 * count:
                    continue
                units = dict(enumerate(positions))
                free = sorted(opened - occupied)
                flags = {p: tuple(bool(b.intersection(N4[p])) for b in blocks)
                         + (d["grid"][p] in "TS",) for p in free}
                for n in range(min(slots, len(free)) + 1):
                    for loc in combinations(free, n):
                        # 只合并估界。同行、同列、邻格、机体角落等条件仍需要每组内的原始坐标。
                        profile = tuple(flags[p] for p in loc)
                        groups[n][profile, depth].append((units, loc, extra))
                        layouts += 1
                        if layouts > _MAX_LAYOUTS:
                            raise _UseCP
        layer = following
    return groups


def _hands(d, pool, n, deadline):
    # 一个无序组合只结算一次交易、算一次上界。按等级编码统计副本，排列时去掉等价重复。
    for hand in combinations_with_replacement(pool, n):
        if perf_counter() > deadline:
            raise _UseCP
        used = Counter(hand)
        if any(qty > pool[k][0] for k, qty in used.items()):
            continue
        try:
            trade = settle(d, used) if d.get("shop") else None
        except ValueError:  # 若合买超出预算，即使单独都买得起也必须跳过。
            continue
        stock = {k: [qty, pool[k][1]] for k, qty in used.items()}
        cap = upper_stars(dict(d, stock=stock, shop={}))
        cost, loss = trade_rank({"trade": trade})
        for codes in dict.fromkeys(permutations(hand)):
            yield codes, cap, cost, loss


def _bounds(d, group, hands):
    """各列是一种有序配卡，各行是一种几何关系。依次界定总星、拼点、攻防和特性。"""
    team = d["people"]
    variants = active_library.get().variants
    codes, stars, cost, loss = zip(*hands)
    cards = [[variants[k] for k in hand] for hand in codes]
    profiles = np.array([key[0] for key in group], dtype=np.int64).reshape(
        len(group), len(codes[0]), len(team) + 1)
    stars = np.array(stars, dtype=np.int64)
    depth = np.array([key[1] for key in group])[:, None]
    bounds = dict(star=stars, cost=cost, loss=loss, unlock=-depth)

    def hits(i, value):
        effects = np.array([[value(c) for c in hand] for hand in cards], dtype=np.int64)
        return profiles[:, :, i] @ effects.T

    # 同名多张可能高估特性数，故这里只用作上界。实际结算会去重。
    bounds["traits"] = hits(-1, lambda c: c["trait"])
    valid = np.ones((len(group), len(hands)), dtype=bool)
    for name in set(d["required"]):
        valid &= hits(-1, lambda c: c["trait"] and c["name"] == name) > 0
    bounds["valid"] = valid

    points = []
    for j, kind in enumerate(TYPES):
        points.append(np.maximum.reduce([
            u["base"][j] + stars * hits(i, lambda c: c["kind"] == kind)
            for i, u in enumerate(team)
        ]))
    bounds["min"] = np.minimum.reduce(points)
    bounds["sum"] = sum(points)
    bounds["top3"] = bounds["sum"] - bounds["min"]
    if d["mode"] == "mix":
        bonuses = [box_bonus(d["box"], int(total), len(team)) for total in stars]
        for key, label, default in (("attack", "攻击", 40), ("pressure", "抗压", 400)):
            raw = sum(u.get(key, default) * (1000 + hits(i, lambda c: c["bonuses"].get(label, 0)))
                      for i, u in enumerate(team))
            bounds[key] = raw // len(team) + 1000 * np.array([b[key] for b in bonuses])
    return {k: np.broadcast_to(v, valid.shape).ravel() for k, v in bounds.items()}


def _solve(d, pool, slots, deadline, timing):
    groups = _geometry(d, len(d["people"]), slots, deadline)
    batches = []
    columns = defaultdict(list)
    size = 0
    for n, group in enumerate(groups):
        if not group or n < len(set(d["required"])):
            continue
        hands = list(_hands(d, pool, n, deadline))
        if not hands:
            continue
        size += len(group) * len(hands)
        if size > _MAX_GROUPS or perf_counter() > deadline:
            raise _UseCP
        for key, values in _bounds(d, group, hands).items():
            columns[key].append(values)
        batches.append((list(group.values()), [h[0] for h in hands]))
    if not size:
        return None
    upper = {k: np.concatenate(v) for k, v in columns.items()}
    del columns
    valid = upper["valid"]
    timing.update(groups=size, evaluated=0)
    search_start = perf_counter()
    cache = {}

    def resolve(index):
        if index in cache:
            return cache[index]
        offset = index
        for layouts, hands in batches:
            span = len(layouts) * len(hands)
            if offset < span:
                row, col = divmod(offset, len(hands))
                break
            offset -= span

        # 同组内相邻关系、特性和花费相同，拼点与攻防随总星单调不降。
        # 逐一验算组内坐标，达到上界即可结束。跨组共享这一结论会漏解。
        best = None
        for units, loc, extra in layouts[row]:
            if timing["evaluated"] >= _MAX_EVALUATIONS or perf_counter() > deadline:
                raise _UseCP
            timing["evaluated"] += 1
            r = score(d, units, dict(zip(loc, hands[col])), extra)
            if best is None or r["total"] > best["total"]:
                best = r
            if r["total"] == upper["star"][index]:
                break
        cache[index] = best
        return best

    def maximize(keys, exact):
        # 多键排序避免将综合分、总星、PT 等相乘导致整数溢出。
        if perf_counter() > deadline:
            raise _UseCP
        indices = np.flatnonzero(valid)
        if not len(indices):
            return None
        order = np.lexsort(tuple(-key[indices] for key in reversed(keys)))
        best = result = None
        for index in indices[order]:
            if best is not None and tuple(key[index] for key in keys) <= best:
                break
            r = resolve(int(index))
            value = exact(r)
            if value is not None and (best is None or value > best):
                best, result = value, r
        return result

    mode = d["mode"]
    if mode == "mix":
        reference = {}
        for key in WEIGHTS:
            winner = maximize([upper[key]], lambda r: (r["metrics"][key],))
            if winner is None:
                return None
            reference[key] = winner["metrics"][key]
        floors = {k: round(v * 10000) for k, v in d.get("minScores", {}).items() if v > 0}
        # 先取得不加最低分限制的共同基准，再应用分项下限。基准为零时该项固定得零。
        parts = rating({k: np.minimum(upper[k], reference[k]) for k in WEIGHTS}, reference)
        for k, floor in floors.items():
            valid &= parts[k] >= floor
        upper["mix"] = sum(parts.values(), np.zeros(size, dtype=np.int64))

    def rank(r):
        if mode == "mix":
            parts = rating(r["metrics"], reference)
            if any(parts[k] < floor for k, floor in floors.items()):
                return None
            value = sum(parts.values())
        else:
            value = r["values"][mode]
        return value, r["total"], -len(r["unlock"]), *trade_rank(r)

    result = maximize([upper[k] for k in (mode, "star", "unlock", "cost", "loss")], rank)
    if result is None:
        # 分项最高值已经精确求得，不能退回可能使用较低分母的限时搜索。
        if mode == "mix" and floors:
            raise ValueError("没有同时满足各项最低分的摆法，请降低要求")
        return None
    if mode == "mix":
        parts = rating(result["metrics"], reference)
        result["parts"] = {k: v / 10000 for k, v in parts.items()}
        result["values"]["mix"] = sum(parts.values()) / 10000
        result["reference"] = reference
    timing["solve_ms"] = round((perf_counter() - search_start) * 1000, 2)
    return result


def try_small(d):
    """调用者已绑定本次卡库并校验输入。只返回完整搜索结果，其他情况交还 CP-SAT。"""
    policy = d.get("strategy", {})
    if d["mode"] == "team" or d.get("plans", 1) > 1 or policy.get("lead", -1) >= 0 or policy.get("highest"):
        return None
    start = perf_counter()
    count = len(d["people"])
    if count != (lineup_count(d) or 1) or any(u.get("highest") for u in d["people"]):
        return None
    slots = len(open_cells(d)) + min(d["budget"], sum(c in "LS" for c in d["grid"])) - 4 * count
    if not 0 <= slots <= 3:
        return None
    pool = available_stock(d)
    slots = min(slots, sum(q for q, _ in pool.values()))
    if comb(len(pool) + slots, slots) > _MAX_HANDS:
        return None
    if d["mode"] == "star" and d.get("starHint"):
        # 和普通搜索一致，只验证旧摆法，不采信客户端传来的成绩。
        hint = d["starHint"]
        units, cards, extra = dict(hint["units"]), dict(hint["cards"]), hint["unlock"]
        check(all(type(p) is int and 0 <= p < 36 for p in [*units, *units.values(), *cards, *extra]))
        score(d, units, cards, extra)
    timing = dict(seed_ms=0.0, call_ms=0.0, calls=0, workers=1)
    try:
        result = _solve(d, pool, slots, start + min(1.0, d["seconds"] * .30), timing)
    except _UseCP:
        return None
    if result is None:
        return None
    elapsed = perf_counter() - start
    timing["model_ms"] = round(elapsed * 1000 - timing["solve_ms"], 2)
    result.update(method="small", timing=timing, optimal=True, fallback=False,
                  bound=None if d["mode"] == "mix" else result["values"][d["mode"]],
                  elapsed=round(elapsed, 2))
    return result
