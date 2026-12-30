"""从摆放语法推导总星上界。用来限制模型变量范围和判优，不能用经验估计。"""

from collections import Counter

from card_db import active_library
from rules import BOXES, MAX_LINEUP, TYPES, box_bonus, lineup_count
from trade import available_stock


def _source(card, size, slots, kinds, stats, ring):
    """假定这一张已摆放，估计它对整盘发出的总星数（包括入盘星）。"""
    bindings, rules = active_library.get().programs[card["id"]]
    local = {}
    exact = {}

    def bounds(node):
        # 标量返回值域，集合返回基数范围。取过宽区间只会影响剪枝效率。
        op, args = node.op, node.args
        if op == "var":
            return local[args[0]]
        if op == "read":
            name = args[0]
            if name == "roster.sense":
                if stats["teamSense"] is not None:
                    return (stats["teamSense"],) * 2
                return sum(stats["sense"][:size]), sum(stats["sense"][-size:])
            if node.kind == "cards":
                if name in exact:
                    return exact[name], exact[name]
                area, _, kind = name.partition(".")
                if kind == "same":
                    kind = card["kindId"]
                available = slots
                if kind and kind != "special":
                    available = min(slots, kinds[kind])
                if area not in ("board", "self"):
                    # 非自身区域最多使用剩余的库存。未必同类时不扣该类型的副本。
                    available = min(slots - 1, kinds[kind] - 1 if kind == card["kindId"] else available)
                limit = 1 if ring and area == "n4" else node.hi
                return 0, min(limit, available)
            if name == "team":
                return size, size
            if name == "adj":
                return 0, size
            if name in ("self.base", "self.level"):
                value = card[name.split(".")[1]]
                return value, value
            if node.kind == "bool":
                if name in ("true", "false"):
                    return (int(name == "true"),) * 2
                return 0, 1
            return node.lo, node.hi
        if op == "literal":
            return node.lo, node.hi
        if op == "count" or op in ("tag", "card"):
            return bounds(args[0]) if op == "count" else (0, bounds(args[0])[1])
        if op in ("max", "sum") and len(args) == 1:
            scope, attr = args[0].args[0].split(".")
            values = stats[attr]
            if op == "max":
                return 0, values[-1]
            return (sum(values[:size]) if scope == "team" else 0), sum(values[-size:])
        a, b = bounds(args[0])
        if op == "not":
            return 1 - b, 1 - a
        c, d = bounds(args[1])
        if op == "choose":
            e, f = bounds(args[2])
            return (c, d) if a else (e, f) if not b else (min(c, e), max(d, f))
        if node.kind == "cards":
            if op == "|":
                return 0, min(b + d, slots)
            return 0, min(b, d) if op == "&" else b
        if op == "+":
            return a + c, b + d
        if op == "-":
            return a - d, b - c
        if op == "*":
            # 语法保证其中一侧是非负常量。
            return a * c, b * d
        if op == "//":
            return a // c, b // c
        if op in ("min", "and"):
            return min(a, c), min(b, d)
        if op in ("max", "or"):
            return max(a, c), max(b, d)
        if op == ">=":
            return a >= d, b >= c
        if op == ">":
            return a > d, b > c
        if op == "<=":
            return b <= c, a <= d
        if op == "<":
            return b < c, a < d
        if op == "==":
            return a == b == c == d, a <= d and c <= b
        if op == "!=":
            return b < c or d < a, not (a == b == c == d)
        raise ValueError(f"尚未实现此运算的星数上界：{op}")

    for key, expr in bindings.items():
        local[key] = bounds(expr)
    stars = card["base"]
    groups = {}
    for _, group, condition, effects in rules:
        if not bounds(condition)[1]:
            continue
        # 例如恰好有一张同行卡时，同行受益对象也最多只有一张。
        if condition.op == "==":
            left, right = condition.args
            if left.op == "count" and right.op == "literal":
                area = left.args[0]
                if area.op == "read" and area.kind == "cards":
                    exact[area.args[0]] = right.args[0]
        emitted = sum(bounds(to)[1] * bounds(value)[1] for to, value in effects)
        exact.clear()
        if group:
            groups[group] = max(groups.get(group, 0), emitted)
        else:
            stars += emitted
    return stars + sum(groups.values())


def upper_stars(d, source_limits=None):
    """枚举允许的上场人数，取逐卡封顶上界与来源上界中较小的一个。"""
    team = d["people"]
    size = lineup_count(d)
    stats = {attr: sorted(u[attr] for u in team) for attr in ("logic", "will", "sense")}
    stats["teamSense"] = d.get("teamSense")
    variants = active_library.get().variants
    pool = available_stock(d)
    stock = [(variants[key], n, cap) for key, (n, cap) in pool.items()]
    kinds = Counter()
    for card, n, _ in stock:
        kinds[card["kindId"]] += n
    caps = sorted((cap for _, n, cap in stock for _ in range(n)), reverse=True)
    preset = BOXES[d["box"]]
    cells = sum(t in "OT" for t in d["grid"]) + min(d["budget"], sum(t in "LS" for t in d["grid"]))

    def ceiling(u):
        slots = min(len(caps), max(0, cells - 4 * u))
        if slots == 0:
            return 3 * u

        def sources(ring=False):
            values = []
            for key, (card, n, _) in zip(pool, stock):
                value = _source(card, u, slots, kinds, stats, ring)
                if source_limits is not None and size and not ring:
                    # 固定上阵数才能复用逐来源系数。此处不包含芯盒加成。
                    source_limits[key] = min(value, 99 * slots)
                values.extend([value] * min(n, slots))
            return sum(sorted(values, reverse=True)[:slots])

        total = sources()
        growth = preset.get("growth")
        if growth:
            attr = growth["attr"]
            value = d["teamSense"] if attr == "sense" and "teamSense" in d else sum(stats[attr][-u:])
            amount = value // growth["step"]
            targets = sum(n for card, n, _ in stock if card["kind"] in growth["kinds"])
            total += min(5, amount) * min(slots, targets)
        if d["box"] in ("聚光灯++", "村好剑"):
            per_card = stats["will"][-1] // 200
            total += min(slots, 8 * u) * per_card
            if u == 1 and slots <= 8 and per_card:
                # 2×2 外围八格组成四对。若拿满相邻奖励，每张卡最多一张四邻卡；
                # 否则至少少一份相邻奖励。两种布局分别放宽，取其中较大值。
                total = max(sources(ring=True) + slots * per_card, total - per_card)
        elif preset.get("units") == u:
            total += slots * preset["stars"]
        return 3 * u + min(sum(caps[:slots]), total)

    return max(ceiling(u) for u in ([size] if size else range(1, min(len(team), MAX_LINEUP) + 1)))


def metric_bounds(d, stock, slots, max_star):
    """只使用必要条件推导分项上界，达到上界的已有解可直接证明该分项。"""
    team = d["people"]
    count = lineup_count(d)
    variants = active_library.get().variants
    grid = d["grid"]
    special = grid.count("T") + min(d["budget"], grid.count("S"))
    traits = {variants[k]["id"] for k in stock if variants[k]["trait"]}
    base = [max(a["base"][j] for a in team) for j in range(4)]
    # 同一类只取一个人的最高拼点，故同一张卡即使接触两人也最多贡献一次。
    hits = [min(8, slots, sum(n for k, (n, _) in stock.items() if variants[k]["kind"] == t))
            for t in TYPES]
    max_hits = min(slots, sum(hits), 8 * (count or min(len(team), MAX_LINEUP)))
    caps = dict(star=max_star, traits=min(slots, special, len(traits)),
                min=min(v + n * max_star for v, n in zip(base, hits)),
                sum=sum(base) + max_hits * max_star,
                top3=sum(base) - min(base) + min(max_hits, sum(hits)-min(hits)) * max_star)
    extra = box_bonus(d["box"], max_star, count or 1)
    for key, label, default in [("attack", "攻击", 40), ("pressure", "抗压", 400)]:
        boosts = sorted((variants[k]["bonuses"].get(label, 0)
                         for k, (n, _) in stock.items() for _ in range(min(8, n))), reverse=True)
        bases = sorted((a.get(key, default) for a in team), reverse=True)[:count or 1]
        caps[key] = (sum(bases) * (1000 + sum(boosts[:min(8, slots)])) // len(bases)
                     + 1000 * extra[key])
    return caps, hits, max_hits
