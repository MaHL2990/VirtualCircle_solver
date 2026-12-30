"""芯盒几何、数据检查、按实盘逐卡结算。格子以 A1=0 开始，按行排列。"""

from collections import Counter
from contextlib import contextmanager

from card_db import (
    CARDS, VARIANTS, PROGRAMS, CARD_PATH, DATABASE, DB_VERSION,
    DEFAULT_LIBRARY, active_library, compile_library,
)
from card_lang import BINARY, MAX_LINEUP, MAX_ROSTER, MAX_TEAM_SENSE
from trade import settle, star_cap, validate_trade

TYPES = ["破招", "格挡", "会心", "闪避"]
CELLS = range(36)
LABEL = ["ABCDEF"[p % 6] + str(p // 6 + 1) for p in CELLS]
ROW = [[q for q in CELLS if q != p and q // 6 == p // 6] for p in CELLS]
COL = [[q for q in CELLS if q != p and q % 6 == p % 6] for p in CELLS]
N4, N8, BLOCK = [], [], {}
for p in CELLS:
    y, x = divmod(p, 6)
    N4.append([q for q in CELLS if abs(q // 6 - y) + abs(q % 6 - x) == 1])
    N8.append([q for q in CELLS if q != p and max(abs(q // 6 - y), abs(q % 6 - x)) == 1])
    if x < 5 and y < 5:
        BLOCK[p] = {p, p + 1, p + 6, p + 7}


# 一位对应一格。集合运算在实盘上可直接按位进行，与整数约束编译器独立。
_BIT = [1 << p for p in CELLS]
_MASKS = {
    key: [sum(_BIT[q] for q in cells) for cells in area]
    for key, area in (("n4", N4), ("n8", N8), ("row", ROW), ("col", COL))
}
_MASKS["self"] = _BIT
_MASKS["board"] = [(1 << 36) - 1] * 36


def _read(name):
    area, _, field = name.partition(".")
    if name == "roster.sense":
        return lambda ctx: ctx.team_sense
    if name in ("true", "false"):
        return lambda ctx: name == "true"
    if name in ("adj", "team"):
        return (lambda ctx: ctx.near) if name == "adj" else (lambda ctx: ctx.team)
    if area in ("self", "target") and field in ("level", "base", "special"):
        if field == "special":
            if area == "self":
                return lambda ctx: bool(ctx.special & _BIT[ctx.p])
            return lambda ctx: bool(ctx.special & _BIT[ctx.q])
        if area == "self":
            return lambda ctx: ctx.card[field]
        return lambda ctx: ctx.cards[ctx.q][field]
    mask = _MASKS[area]
    if not field:
        return lambda ctx: mask[ctx.p] & ctx.occupied
    if field == "special":
        return lambda ctx: mask[ctx.p] & ctx.special
    if field == "same":
        return lambda ctx: mask[ctx.p] & ctx.kinds[ctx.card["kindId"]]
    return lambda ctx: mask[ctx.p] & ctx.kinds.get(field, 0)


def _compute(node):
    """将已检查的节点绑定到封闭的 Python 运算，不在试摆循环中反复解释文本。"""
    op, args = node.op, node.args
    if op == "literal":
        return lambda ctx: args[0]
    if op == "var":
        return lambda ctx: ctx.local[args[0]]
    if op == "read":
        return _read(args[0])
    if op in ("tag", "card"):
        select = _compute(args[0])
        key = args[1].args[0]
        if op == "tag":
            return lambda ctx: select(ctx) & sum(_BIT[p] for p, c in ctx.cards.items() if key in c["tags"])
        return lambda ctx: select(ctx) & sum(_BIT[p] for p, c in ctx.cards.items() if key == c["id"])
    if op in ("sum", "max") and args[0].kind == "series":
        area, attr = args[0].args[0].split(".")
        seq = _read(area)
        if op == "max":
            return lambda ctx: max((ctx.team[i][attr] for i in seq(ctx)), default=0)
        return lambda ctx: sum(ctx.team[i][attr] for i in seq(ctx))
    left = _compute(args[0])
    if op == "count":
        if args[0].kind == "cards":
            return lambda ctx: left(ctx).bit_count()
        return lambda ctx: len(left(ctx))
    if op == "not":
        return lambda ctx: not left(ctx)
    right = _compute(args[1])
    if op == "choose":
        other = _compute(args[2])
        return lambda ctx: right(ctx) if left(ctx) else other(ctx)
    if op == "-" and node.kind == "cards":
        return lambda ctx: left(ctx) & ~right(ctx)
    fn = min if op == "min" else max if op == "max" else BINARY[op]
    return lambda ctx: fn(left(ctx), right(ctx))


def _per_target(node):
    if node.op == "read":
        return node.args[0].startswith("target.")
    return any(_per_target(x) for x in node.args if hasattr(x, "op"))


def _plan(program):
    names, rules = program
    local = [(k, _compute(v)) for k, v in names.items()]
    steps = []
    for _, group, cond, effects in rules:
        condition = None if cond.op == "read" and cond.args == ("true",) else _compute(cond)
        actions = [(_compute(to), _compute(n), _per_target(n)) for to, n in effects]
        steps.append((group, condition, actions))
    return local, steps


_PLANS = DEFAULT_LIBRARY.plans
_PLANS.update({key: _plan(program) for key, program in PROGRAMS.items()})


class VersionMismatch(ValueError):
    """客户端还在使用其他版本的卡库。"""


@contextmanager
def using_library(d):
    """按请求绑定本次求解所用的规则、实盘结算和交易数据，异常时也恢复。"""
    check(isinstance(d, dict))
    library = compile_library(d.get("cardOverrides", {}))
    if d.get("dbVersion", library.version) != library.version:
        raise VersionMismatch("卡库版本已更新，请刷新页面后重新计算")
    if library is not DEFAULT_LIBRARY:
        library.plans.update(_PLANS)
        library.plans.update({k: _plan(library.programs[k]) for k in d["cardOverrides"]})
    token = active_library.set(library)
    try:
        yield library
    finally:
        active_library.reset(token)


class _Board:
    """局面快照仅属于本次 score 调用，不在求解任务之间共享计算状态。"""
    def __init__(self, placed, grid, team, team_sense, library):
        self.team = team
        self.team_sense = team_sense
        self.plans = library.plans
        self.cards = {p: library.variants[k] for p, k in placed.items()}
        self.kinds = {}
        self.local = {}
        self.occupied = self.special = 0
        for p, c in self.cards.items():
            self.occupied |= _BIT[p]
            if grid[p] in "TS":
                self.special |= _BIT[p]
            kind = c["kindId"]
            self.kinds[kind] = self.kinds.get(kind, 0) | _BIT[p]

    def distribute(self, p, near, sources):
        self.p, self.card, self.near = p, self.cards[p], near
        local, steps = self.plans[self.card["id"]]
        self.local.clear()
        for k, expr in local:
            self.local[k] = expr(self)
        label = LABEL[p] + self.card["name"]
        groups = set()
        for group, condition, effects in steps:
            if group in groups or (condition and not condition(self)):
                continue
            if group:
                groups.add(group)
            for select, amount, per_target in effects:
                scalar = None if per_target else amount(self)
                if scalar == 0:
                    continue
                mask = select(self)
                while mask:
                    bit = mask & -mask
                    mask ^= bit
                    self.q = bit.bit_length() - 1
                    gain = amount(self) if per_target else scalar
                    if gain:
                        row = sources[self.q]
                        row[label] = row.get(label, 0) + gain


WEIGHTS = {"top3": 45, "min": 10, "attack": 15, "pressure": 15, "traits": 15}


def focus_points(values, settings):
    """按重点属性双倍取均值，840 可整除 4 到 8，供独立结算和 CP 共用。"""
    focus = settings.get("focus", [])
    return sum(v * (2 if t in focus else 1) for t, v in zip(TYPES, values)) * (840 // (4 + len(focus)))


def team_points(d, people, best):
    policy = d.get("strategy", {})
    check(policy.get("lead", -1) in [-1] + [p["index"] for p in people], "指定主手必须上阵")
    weighted = total_weight = 0
    sums = [0] * 4
    for p in people:
        a = d["people"][p["index"]]
        w = a.get("weight", 1)
        weighted += focus_points(p["values"], a) * w
        total_weight += w
        for j, value in enumerate(p["values"]):
            sums[j] += w * value
    average = policy.get("scope") == "average"
    group = sums if average else best
    highest = policy.get("highest")
    if highest:
        j = TYPES.index(highest)
        check(all(group[j] > value for k, value in enumerate(group) if k != j), "全队最高属性不符合要求")
    group_score = focus_points(group, policy) // (total_weight if average else 1)
    share = policy.get("share", 40)
    return (weighted // total_weight * (100 - share) + group_score * share) // 840


def rating(metrics, reference):
    # 以万分之一分为单位，求解器和独立结算使用相同的四舍五入方式。
    return {
        key: (metrics[key] * weight * 10000 + reference[key] // 2) // reference[key]
        if reference[key]
        else 0
        for key, weight in WEIGHTS.items()
    }


# 社区版型来源见 README。逐行记录，O/T 为开放普通/特殊，L/S 为锁定普通/特殊，X 禁用。
BOXES = {
    "聚光灯++": dict(
        pve="LLSLLL" "LLSSLL" "OTOOSS" "TTOOSL" "LLSSLL" "LLLSLL",
        fixedCount=1, attackPerStar=2,
        note="仅上阵 1 台，从候选机体中择优。机体每满 200 意志给相邻卡 +1★，另有攻防和驻场增伤。",
    ),
    "村好剑": dict(
        pve="LLSLLL" "LLLSLL" "TOOOSL" "LSOOLS" "LLSLLL" "LLLSLL",
        attackPerStar=1,
        note="初心共鸣按相邻机体的最高意志计算，每满 200 点给这张卡 +1★。",
    ),
    "三角进攻": dict(
        pve="LSLLSL" "LLSSLL" "LSOOSL" "LSOOSL" "SLLLLS" "LSLLSL",
        pvp="LSLLSL" "LOTSLL" "LTOOSL" "LSOOTL" "SLLOOS" "LSLLSL",
        units=3, stars=10, attackPerStar=1,
        growth=dict(name="三段论", attr="logic", step=240, kinds=["会心", "闪避"]),
        note="同时相邻至少 2 台机体的卡",
    ),
    "合锋破阵": dict(
        pve="LLSSLL" "LOOSLL" "STOLSL" "LSLLSS" "LLSLLL" "LLSSLL",
        pvp="LLSSLL" "LOOSLL" "STOOSL" "LSOOTS" "LLSOOL" "LLSSLL",
        units=3, stars=5, attackPerStar=1,
        growth=dict(name="破阵推演", attr="sense", step=300, kinds=["破招", "会心"]),
        note="相邻角落机体的卡",
    ),
    "区域骑士": dict(
        pve="LLLLSL" "LSLSLL" "SLLLLS" "LSSOTL" "SLLOOS" "LLSSLL",
        pvp="LLLLSL" "LSLSLL" "SLOOLS" "LSTOTL" "SLLOOT" "LLSSOO",
        units=2, stars=4, attackPerStar=1,
        growth=dict(name="骑士直觉", attr="sense", step=300, kinds=["破招", "格挡"]),
        note="特殊格上的心得卡",
    ),
    "通用": dict(note="保留当前盘面，不计算芯盒专属加成。"),
}
# 用 2×2 机体左上格标记四个角落。
CORNERS = {0, 4, 24, 28}


def _sample_inventory():
    # 演示局按原表 ID 指定数量，改名仍可用，自定义库缺卡时跳过。
    sample = {"vc:91203": 2, "vc:92401": 1, "vc:93404": 1, "vc:91401": 1,
              "vc:93405": 1, "vc:91303": 1, "vc:92202": 1}
    codes = {v["id"]: code for code, v in VARIANTS.items() if v["level"] == 1}
    # 旧版演示局对这张卡手填 20 星，和品质默认的 25 星有别。
    overrides = {"vc:93405": 20}
    return {codes[k]: [n, overrides.get(k, VARIANTS[codes[k]]["cap"])]
            for k, n in sample.items() if k in codes}


SAMPLE = dict(
    grid="LLSLLLLLOOLLOOOOOSTOOOOLLLOOLLLLLSLL",
    budget=2,
    box="聚光灯++",
    logic=318,
    count=1,
    mode="mix",
    seconds=15,
    people=[dict(logic=300, will=400, sense=500, base=[0] * 4, attack=40, pressure=400, highest="")],
    stock=_sample_inventory(),
    required=[],
)
# 仅记录能够读到的格子和星数，不从图标反推卡名。
OBSERVED = {"C2": 5, "D2": 5, "B3": 8, "B4": 4, "E3": 6, "E4": 10, "C5": 4, "D5": 7}


def box_bonus(box, total, n):
    if box == "聚光灯++":
        check(n == 1, "聚光灯++仅可上阵 1 台机体")
    attack = total * BOXES[box].get("attackPerStar", 0)
    if not attack:
        return dict(attack=0, pressure=0, live=0, damage=0)
    breakthrough = box == "合锋破阵" and total >= 100
    bonus = dict(
        attack=attack,
        pressure=15 * attack + (3 * total if breakthrough else 0),
        live=30 * total + 30 * max(0, total - 50),
        damage=total / 10 if box == "聚光灯++" or breakthrough else 0,
    )
    if box == "三角进攻" and n == 3:
        bonus["assist"] = 20
    return bonus


def check(ok, msg="输入数据格式有误"):
    if not ok:
        raise ValueError(msg)


def lineup_count(d):
    """自动选择人数时也要遵守芯盒的上阵限制。"""
    fixed = BOXES[d["box"]].get("fixedCount")
    if fixed:
        check(d["count"] in (0, fixed), f'{d["box"]}仅可上阵 {fixed} 台机体')
    return fixed or d["count"]


def validate(d):
    def num(v, hi=9999):
        return type(v) is int and 0 <= v <= hi

    check(
        isinstance(d, dict)
        and isinstance(d["grid"], str)
        and len(d["grid"]) == 36
        and set(d["grid"]) <= set("OTLSX"),
        "请设置 6×6 芯盒",
    )
    check(isinstance(d["box"], str) and d["box"] in BOXES, "未知芯盒")
    check(num(d["budget"], 36) and num(d["seconds"], 120) and d["seconds"] >= 1)
    check(d["mode"] in ("star", "sum", "top3", "min", "mix", "team"))
    check(num(d.get("plans", 1), 3) and d.get("plans", 1) >= 1, "方案数应为 1 至 3")
    floors = d.get("minScores", {}) if d["mode"] == "mix" else {}
    check(isinstance(floors, dict) and floors.keys() <= WEIGHTS.keys(), "请检查最低分项目")
    for k, value in floors.items():
        check(
            type(value) in (int, float) and 0 <= value <= WEIGHTS[k] and round(value, 2) == value,
            f"最低分须在 0 到该项满分（{WEIGHTS[k]} 分）之间，最多两位小数",
        )
    check(isinstance(d["people"], list) and 1 <= len(d["people"]) <= MAX_ROSTER,
          f"请设置 1 至 {MAX_ROSTER} 台候选机体")
    if d["mode"] == "team" or "strategy" in d:
        policy = d.get("strategy", {})
        check(isinstance(policy, dict) and num(policy.get("share", 40), 100), "请检查全队权重")
        lead = policy.get("lead", -1)
        check(type(lead) is int and -1 <= lead < len(d["people"]), "请重新选择主手")
        check(all(isinstance(p, dict) and type(p.get("deputy", False)) is bool
                  and not (i == lead and p.get("deputy")) for i, p in enumerate(d["people"])),
              "同一人不能同时担任主手和副手")
        check(policy.get("scope", "peak") in ("peak", "average"), "全队统计方式无效")
        check(policy.get("highest", "") in [""] + TYPES, "全队最高属性无效")
        for item in [policy, *d["people"]]:
            focus = item.get("focus", [])
            check(isinstance(focus, list) and len(focus) <= 4 and all(t in TYPES for t in focus)
                  and len(set(focus)) == len(focus), "请检查优先属性")
        check(all(num(a.get("weight", 1), 10) and a.get("weight", 1) for a in d["people"]),
              "机体权重应为 1 至 10 的整数")
    if "teamSense" in d:
        check(num(d["teamSense"], MAX_TEAM_SENSE), f"全队总感知须为 0 至 {MAX_TEAM_SENSE} 的整数")
    check(num(d["count"], MAX_LINEUP), f"最多上阵 {MAX_LINEUP} 台机体")
    check(d["count"] <= len(d["people"]), "固定上阵数不能超过候选机体数")
    lineup_count(d)
    for a in d["people"]:
        check(all(num(a[k]) for k in ("logic", "will", "sense")))
        check(
            all(num(a.get(k, 400)) for k in ("attack", "pressure")), "请填写 0 至 9999 的基础攻击和抗压"
        )
        check(a.get("highest", "") in [""] + TYPES, "技能要求无效")
        check(isinstance(a["base"], list) and len(a["base"]) == 4 and all(num(x) for x in a["base"]))
    check(isinstance(d["stock"], dict))
    variants = active_library.get().variants
    for name, (n, cap) in d["stock"].items():
        check(
            name in variants and num(n, 32) and n and num(cap, 99) and cap, "请检查卡名、数量和星数上限"
        )
    validate_trade(d)
    offered = d["stock"].keys() | d.get("shop", {}).keys()
    offered_traits = {variants[c]["name"] for c in offered if variants[c]["trait"]}
    check(
        isinstance(d["required"], list)
        and all(k in offered_traits for k in d["required"]),
        "必选特性必须属于持有或商店可买的特性卡",
    )


def open_cells(d):
    return {p for p, c in enumerate(d["grid"]) if c in "OT"}


def order(d, extra):
    opened, todo, result = open_cells(d), set(extra), []
    check(len(todo) <= d["budget"] and all(d["grid"][p] in "LS" for p in todo), "解锁格子无效")
    while todo:
        p = next((p for p in sorted(todo) if opened.intersection(N4[p])), None)
        check(p is not None, "解锁路径不连通")
        result.append(p)
        opened.add(p)
        todo.remove(p)
    return result


def score(d, units, placed, extra):
    """独立按实际摆放结算，用于复核求解结果。"""
    unlock = order(d, extra)
    available = open_cells(d) | set(unlock)
    check(1 <= len(units) <= MAX_LINEUP and lineup_count(d) in (0, len(units)), "机体数量不符")
    for i, p in units.items():
        check(0 <= i < len(d["people"]) and p in BLOCK and BLOCK[p] <= available, "机体位置无效")
        available -= BLOCK[p]
    check(placed.keys() <= available, "卡牌位置无效")
    used = Counter(placed.values())
    if d.get("shop"):
        trade = settle(d, used)
    else:
        for name, qty in used.items():
            check(name in d["stock"] and qty <= d["stock"][name][0], "超出持卡数")
    team = {i: d["people"][i] for i in units}
    box = d["box"]
    preset = BOXES[box]
    # 全队总感知含未上阵成员。旧存档未提供时才用上阵值估算。
    sense = d["teamSense"] if "teamSense" in d else sum(a["sense"] for a in team.values())
    logic = sum(a["logic"] for a in team.values())
    growth = preset.get("growth")
    if growth:
        value = logic if growth["attr"] == "logic" else sense
        growth_stars = min(5, value // growth["step"])
    adjacent = {p: [i for i, q in units.items() if BLOCK[q].intersection(N4[p])] for p in placed}
    sources = {p: {} for p in placed}
    library = active_library.get()
    variants = library.variants
    kind = {p: variants[k]["kind"] for p, k in placed.items()}
    frame = _Board(placed, d["grid"], team, sense, library)
    for p, code in placed.items():
        card = variants[code]
        near = adjacent[p]
        row = sources[p]
        if card["base"]:
            row["入盘"] = card["base"]
        if growth and kind[p] in growth["kinds"] and growth_stars:
            row[growth["name"]] = growth_stars
        if box in ("聚光灯++", "村好剑"):
            stars = max((team[i]["will"] for i in near), default=0) // 200
            if stars:
                row["星光引力" if box == "聚光灯++" else "初心共鸣"] = stars
        elif len(team) == preset.get("units"):
            if (
                (box == "三角进攻" and len(near) >= 2)
                or (box == "合锋破阵" and any(units[i] in CORNERS for i in near))
                or (box == "区域骑士" and d["grid"][p] in "TS")
            ):
                row[box] = preset["stars"]
        frame.distribute(p, near, sources)
    cards, traits = {}, []
    for p, code in placed.items():
        card = variants[code]
        name = card["name"]
        raw = sum(sources[p].values())
        cap = star_cap(d["stock"], code)
        star = min(raw, cap)
        active = bool(card["trait"] and d["grid"][p] in "TS")
        if active:
            traits.append(name)
        cards[p] = dict(
            name=name,
            code=code,
            star=star,
            lost=raw - star,
            sources=sources[p],
            near=adjacent[p],
            active=active,
        )
    check(set(d["required"]) <= set(traits), "必选特性没有激活")
    total = 3 * len(units) + sum(c["star"] for c in cards.values())
    bonus = box_bonus(d["box"], total, len(units))
    people = []
    stats = {"attack": 0, "pressure": 0}
    for i, p in units.items():
        hits = [q for q in placed if i in adjacent[q]]
        buffs = Counter()
        for q in hits:
            buffs.update(variants[placed[q]]["bonuses"])
        if box == "区域骑士" and any(d["grid"][q] in "TS" for q in BLOCK[p]):
            buffs["区域联动驻场增伤"] = 200
        # 百分比先作用于基础面板，再加芯盒固定值。保留千分之一点。
        panel = {}
        for field, label in (("attack", "攻击"), ("pressure", "抗压")):
            raw = (
                team[i].get(field, 40 if field == "attack" else 400) * (1000 + buffs[label])
                + 1000 * bonus[field]
            )
            stats[field] += raw
            panel[field] = raw / 1000
        values = [
            base + total * sum(kind[q] == t for q in hits) for t, base in zip(TYPES, team[i]["base"])
        ]
        required = team[i].get("highest")
        if required:
            j = TYPES.index(required)
            check(all(values[j] > v for t, v in enumerate(values) if t != j), "技能要求未满足")
        people.append(
            dict(index=i, **panel, pos=p, values=values, buffs={k: v / 10 for k, v in buffs.items()})
        )
    best = [max(vals) for vals in zip(*(a["values"] for a in people))]
    metrics = dict(
        top3=sum(best) - min(best),
        min=min(best),
        traits=len(set(traits)),
        **{k: v // len(units) for k, v in stats.items()},
    )
    values = dict(
        sum=sum(best),
        min=min(best),
        star=total,
        top3=sum(best) - min(best),
    )
    if d["mode"] == "team" or "strategy" in d:
        # 主手与全队严格最高是上阵条件，切换优化方向也必须复核。
        points = team_points(d, people, best)
        if d["mode"] == "team":
            values["team"] = points
    return dict(
        total=total,
        people=people,
        cards=cards,
        unlock=unlock,
        best=best,
        metrics=metrics,
        logic=logic,
        teamSense=sense,
        bonus=bonus,
        values=values,
        traits=traits,
        **({"trade": trade} if d.get("shop") else {}),
    )
