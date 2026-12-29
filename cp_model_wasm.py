"""solver.py 用到的整数 CP-SAT 子集。以变量下标构造 CpModelProto，按批次交给 JS。"""

from types import SimpleNamespace

OPTIMAL, FEASIBLE, INFEASIBLE, MODEL_INVALID = "OPTIMAL", "FEASIBLE", "INFEASIBLE", "MODEL_INVALID"
MIN, MAX = -(1 << 63), (1 << 63) - 1


def linear(value):
    return value if isinstance(value, Expr) else Expr({}, value)


class Expr:
    __slots__ = ("terms", "offset")

    def __init__(self, terms, offset=0):
        self.terms, self.offset = terms, offset

    def __add__(self, other):
        if isinstance(other, int):
            return Expr(self.terms, self.offset + other)
        terms = self.terms.copy()
        for i, c in other.terms.items():
            terms[i] = terms.get(i, 0) + c
            if not terms[i]:
                del terms[i]
        return Expr(terms, self.offset + other.offset)

    __radd__ = __add__

    def __mul__(self, factor):
        if not isinstance(factor, int):
            return NotImplemented
        return Expr({i: c * factor for i, c in self.terms.items()} if factor else {}, self.offset * factor)

    __rmul__ = __mul__

    def __neg__(self):
        return self * -1

    def __sub__(self, other):
        return self + (-other)

    def __rsub__(self, other):
        return -self + other

    def proto(self):
        return dict(vars=list(self.terms), coeffs=list(self.terms.values()), offset=self.offset)

    def _compare(self, other, op):
        diff = self - other
        k = -diff.offset
        domain = {"==": [k, k], "!=": [MIN, k-1, k+1, MAX], "<": [MIN, k-1],
                  "<=": [MIN, k], ">": [k+1, MAX], ">=": [k, MAX]}[op]
        return dict(linear=dict(vars=list(diff.terms), coeffs=list(diff.terms.values()), domain=domain))

    def __eq__(self, other):
        return self._compare(other, "==")

    def __ne__(self, other):
        return self._compare(other, "!=")

    def __lt__(self, other):
        return self._compare(other, "<")

    def __le__(self, other):
        return self._compare(other, "<=")

    def __gt__(self, other):
        return self._compare(other, ">")

    def __ge__(self, other):
        return self._compare(other, ">=")


class Var(Expr):
    __slots__ = ("index",)

    def __init__(self, index):
        self.index = index
        # 否定文字的编号为 -i-1，作为线性项时等于 1-x。
        super().__init__({index: 1} if index >= 0 else {~index: -1}, int(index < 0))

    def __invert__(self):
        return Var(~self.index)


class Constraint:
    def __init__(self, model, proto):
        self.model, self.proto = model, proto

    def only_enforce_if(self, literal):
        self.proto.setdefault("enforcementLiteral", []).append(literal.index)
        self.model.cached = None
        return self


class CpModel:
    def __init__(self):
        self.variables, self.constraints = [], []
        self.hints = dict(vars=[], values=[])
        self.cached = None
        self.error = ""

    def new_int_var(self, lo, hi, name):
        self.cached = None
        self.variables.append(dict(domain=[lo, hi], name=name))
        return Var(len(self.variables) - 1)

    def new_bool_var(self, name):
        return self.new_int_var(0, 1, name)

    def add(self, proto):
        if isinstance(proto, bool):  # 空集合求和可在 Python 中直接化简为常量
            proto = {"boolAnd" if proto else "boolOr": dict(literals=[])}
        self.cached = None
        self.constraints.append(proto)
        return Constraint(self, proto)

    def add_bool_or(self, literals):
        return self.add(dict(boolOr=dict(literals=[v.index for v in literals])))

    def add_implication(self, a, b):
        return self.add_bool_or([b]).only_enforce_if(a)

    def _argument(self, kind, target, exprs):
        return self.add({kind: dict(target=linear(target).proto(), exprs=[linear(e).proto() for e in exprs])})

    def add_division_equality(self, target, numerator, denominator):
        return self._argument("intDiv", target, [numerator, denominator])

    def add_multiplication_equality(self, target, exprs):
        return self._argument("intProd", target, exprs)

    def add_max_equality(self, target, exprs):
        return self._argument("linMax", target, exprs)

    def add_min_equality(self, target, exprs):
        return self.add_max_equality(-target, (-e for e in exprs))

    def add_hint(self, var, value):
        self.cached = None
        self.hints["vars"].append(var.index)
        self.hints["values"].append(value)

    def clear_hints(self):
        self.cached = None
        self.hints = dict(vars=[], values=[])

    def maximize(self, expr):
        self.objective = dict(linear(-expr).proto(), scalingFactor=-1)

    def validate(self):
        return self.error

    def js_model(self):
        from js import Object
        from pyodide.ffi import to_js

        # to_js 保留 int64 区间端点为 BigInt，不能用普通 JSON.parse 传模型。
        if self.cached is None:
            proto = dict(variables=self.variables, constraints=self.constraints, solutionHint=self.hints)
            self.cached = to_js(proto, dict_converter=Object.fromEntries, create_pyproxies=False)
        self.cached.objective = to_js(self.objective, dict_converter=Object.fromEntries, create_pyproxies=False)
        return self.cached


class CpSolver:
    def __init__(self):
        self.parameters = SimpleNamespace(cp_model_presolve=True)

    async def solve(self, model):
        from js import solveCp

        p = self.parameters
        result = await solveCp(model.js_model(), p.num_search_workers, p.max_time_in_seconds, p.cp_model_presolve)
        self.solution = result.solution.to_py()
        self.best_objective_bound = result.bound
        self.wall_time = result.wall
        model.error = result.info
        return result.status

    def value(self, expr):
        expr = linear(expr)
        return expr.offset + sum(c * self.solution[i] for i, c in expr.terms.items())
