"""将 placement.v1 的有类型表达式编译到原生 OR-Tools / 浏览器共同整数子集。

对每个落点以库存位集表示允许的目标副本集合。一个格子至多放一张卡，
所以并、交、差可以在建模时完成，无需给每个选择器创建布尔变量。
"""
from collections import defaultdict
from card_db import active_library
from card_lang import COMPARE
from rules import N4, N8, ROW, COL


def invert(b):
    return 1 - b if isinstance(b, int) else ~b


class PlacementCompiler:
    def __init__(self, model, x, has, adj, used, people, grid, team_sense=None):
        self.m = model
        self.x, self.has, self.adj, self.used = x, has, adj, used
        self.people = people
        self.team_sense = team_sense
        self.cells = tuple(x)
        self.codes = tuple(x[self.cells[0]])
        library = active_library.get()
        self.variants = {k: library.variants[k] for k in self.codes}
        self.programs = library.programs
        self.all = (1 << len(self.codes)) - 1
        self.masks = defaultdict(int)
        for i, v in enumerate(self.variants.values()):
            self.masks[v["kindId"]] |= 1 << i
            self.masks["card", v["id"]] |= 1 << i
            for tag in v["tags"]:
                self.masks["tag", tag] |= 1 << i
        self.special = {p for p in self.cells if grid[p] in "ST"}
        self.selected = {}
        self.deps = {}
        self.cache = {}
        self.by_mask = defaultdict(list)
        self.aggregates = {}

    def gate(self, b, amount, hi, lo=0):
        if isinstance(b, int):
            return amount if b else 0
        if isinstance(amount, int):
            return b * amount if amount else 0
        v = self.m.new_int_var(min(0, lo), max(0, hi), "")
        self.m.add(v == amount).only_enforce_if(b)
        self.m.add(v == 0).only_enforce_if(~b)
        return v

    def compare(self, a, op, b):
        if isinstance(a, int) and isinstance(b, int):
            return int(COMPARE[op](a, b))
        v = self.m.new_bool_var("")
        opposite = {"==": "!=", "!=": "==", "<": ">=", "<=": ">", ">": "<=", ">=": "<"}
        self.m.add(COMPARE[op](a, b)).only_enforce_if(v)
        self.m.add(COMPARE[opposite[op]](a, b)).only_enforce_if(~v)
        return v

    def logical(self, a, op, b):
        if isinstance(a, int):
            return (b if a else 0) if op == "and" else (1 if a else b)
        if isinstance(b, int):
            return self.logical(b, op, a)
        return self.compare(a + b, ">=", 2 if op == "and" else 1)

    def member(self, q, mask):
        """一格的成员指示量是互斥放置变量之和。"""
        if mask == self.all:
            return self.has[q]
        key = q, mask
        if key not in self.selected:
            self.selected[key] = sum(x for i, x in enumerate(self.x[q].values()) if mask >> i & 1)
        return self.selected[key]

    def area(self, p, name, field, kind):
        if name == "self":
            cells = (p,)
        elif name == "board":
            cells = self.cells
        else:
            cells = {"n4": N4, "n8": N8, "row": ROW, "col": COL}[name][p]
        if field == "special":
            return {q: self.all for q in cells if q in self.special}
        mask = self.masks[kind if field == "same" else field] if field else self.all
        return {q: mask for q in cells if q in self.x} if mask else {}

    def selection(self, node, p, code):
        op, args = node.op, node.args
        if op == "read":
            name, _, field = args[0].partition(".")
            return self.area(p, name, field, self.variants[code]["kindId"])
        a = self.expr(args[0], p, code)
        if op in ("card", "tag"):
            mask = self.masks[op, args[1].args[0]]
            return {q: m & mask for q, m in a.items() if m & mask}
        b = self.expr(args[1], p, code)
        if op == "|":
            result = a.copy()
            for q, mask in b.items():
                result[q] = result.get(q, 0) | mask
            return result
        if op == "&":
            return {q: m & b[q] for q, m in a.items() if m & b.get(q, 0)}
        if op == "-":
            return {q: m & ~b.get(q, 0) for q, m in a.items() if m & ~b.get(q, 0)}
        raise ValueError(f"未实现的集合运算 {op}")

    def aggregate(self, op, series, p, step=1):
        scope, attr = series.split(".")
        key = (op, series, p if scope == "adj" else None, step)
        if key not in self.aggregates:
            flags = self.used if scope == "team" else [self.adj[p, i] for i in range(len(self.people))]
            nums = [a[attr] // step for a in self.people]
            terms = [f * n for f, n in zip(flags, nums) if n]
            if op == "sum" or len(terms) < 2:
                result = sum(terms)
            else:
                result = self.m.new_int_var(0, max(nums), "")
                self.m.add_max_equality(result, terms)
            self.aggregates[key] = result
        return self.aggregates[key]

    def dependencies(self, node):
        """按 AST 共享子式。只有依赖来源或目标的节点才细分缓存键。"""
        if node not in self.deps:
            flags = 0
            if node.op == "var":
                flags = 3  # 绑定可能间接读取来源类型、等级或基础星
            elif node.op == "read":
                field = node.args[0]
                if field.startswith("target."):
                    flags = 4
                elif field in ("self.level", "self.base"):
                    flags = 2
                elif field.endswith(".same"):
                    flags = 1
            elif node.op not in ("literal", "key"):
                for a in node.args:
                    flags |= self.dependencies(a)
            self.deps[node] = flags
        return self.deps[node]

    def expr(self, node, p, code, q=None):
        if node.op == "literal":
            return node.args[0]
        flags = self.dependencies(node)
        scope = code if flags & 2 else self.variants[code]["kindId"] if flags & 1 else None
        key = (node, p, scope, q if flags & 4 else None)
        if key not in self.cache:
            self.cache[key] = self.translate(node, p, code, q)
        return self.cache[key]

    def translate(self, node, p, code, q):
        op, a = node.op, node.args
        if op == "var":
            bindings, _ = self.programs[self.variants[code]["id"]]
            return self.expr(bindings[a[0]], p, code)
        if node.kind == "cards":
            return self.selection(node, p, code)
        if op == "read":
            name = a[0]
            if name == "roster.sense":
                if self.team_sense is not None:
                    return self.team_sense
                return self.aggregate("sum", "team.sense", p)
            if name in ("true", "false"):
                return int(name == "true")
            source, field = name.split(".")
            if field == "special":
                return int((p if source == "self" else q) in self.special)
            if source == "self":
                return self.variants[code][field]
            # 空格上也须满足属性的静态下界，未落牌时最终贡献由 cap=0 消去。
            return node.lo + sum((self.variants[k][field] - node.lo) * b for k, b in self.x[q].items())
        if op == "count":
            if a[0].kind == "units":
                if a[0].args[0] == "team":
                    return sum(self.used)
                return sum(self.adj[p, i] for i in range(len(self.people)))
            return sum(self.member(j, mask) for j, mask in self.expr(a[0], p, code).items())
        if op in ("max", "sum") and len(a) == 1:
            return self.aggregate(op, a[0].args[0], p)
        if op == "//" and a[0].op == "max" and len(a[0].args) == 1:
            # 非负整数的最高值整除可在常量属性上预先完成。
            return self.aggregate("max", a[0].args[0].args[0], p, a[1].args[0])
        u = self.expr(a[0], p, code, q)
        if op == "not":
            return invert(u)
        v = self.expr(a[1], p, code, q)
        if op in COMPARE:
            return self.compare(u, op, v)
        if op in ("and", "or"):
            return self.logical(u, op, v)
        if op == "+":
            return u + v
        if op == "-":
            return u - v
        if op == "*":
            return u * v
        if op == "choose":
            w = self.expr(a[2], p, code, q)
            if isinstance(u, int):
                return v if u else w
            value = self.m.new_int_var(node.lo, node.hi, "")
            self.m.add(value == v).only_enforce_if(u)
            self.m.add(value == w).only_enforce_if(~u)
            return value
        if op in ("min", "max", "//"):
            if isinstance(u, int) and isinstance(v, int):
                return u // v if op == "//" else (min if op == "min" else max)(u, v)
            value = self.m.new_int_var(node.lo, node.hi, "")
            if op == "//":
                self.m.add_division_equality(value, u, v)
            else:
                method = self.m.add_min_equality if op == "min" else self.m.add_max_equality
                method(value, [u, v])
            return value
        raise ValueError(f"未实现的数值运算 {op}")

    def emit(self, income, growth, growth_stars):
        for p in self.cells:
            for i, (code, placed) in enumerate(self.x[p].items()):
                variant = self.variants[code]
                own = variant["base"]
                own_hi = own
                if growth and variant["kind"] in growth["kinds"]:
                    own = own + growth_stars
                    own_hi += 5
                groups = {}
                for _, group, when, effects in self.programs[variant["id"]][1]:
                    test = self.expr(when, p, code)
                    if group:
                        prev = groups.get(group, 0)
                        groups[group] = self.logical(prev, "or", test)
                        test = self.logical(invert(prev), "and", test)
                    if isinstance(test, int) and not test:
                        continue
                    for to, value in effects:
                        targets = self.expr(to, p, code)
                        per_target = self.dependencies(value) & 4
                        shared = None
                        for q, mask in targets.items():
                            if p == q and not (mask >> i & 1):
                                continue
                            if per_target or shared is None:
                                amount = self.expr(value, p, code, q)
                                shared = self.gate(test, amount, value.hi)
                                outgoing = None
                            if p == q:
                                # 0 + 表达式可能返回缓存对象本身，原地加法会改写后续效果。
                                own = own + shared
                                own_hi += value.hi
                                continue
                            if outgoing is None:
                                outgoing = self.gate(placed, shared, value.hi)
                            if mask == self.all:
                                income[q].append(outgoing)
                            else:
                                self.by_mask[q, mask].append((outgoing, value.hi))
                income[p].append(self.gate(placed, own, own_hi))

        # 同一受益集合的贡献先合并，只做一次目标门控，避免每对来源和目标建变量。
        for (q, mask), amounts in self.by_mask.items():
            enabled = self.compare(self.member(q, mask), ">=", 1)
            income[q].append(self.gate(enabled, sum(a for a, _ in amounts), sum(h for _, h in amounts)))
