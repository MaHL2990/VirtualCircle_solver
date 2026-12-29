"""读取一份 V2 卡库快照，并生成桌面和 Pyodide 共用的兼容数据视图。"""

import hashlib
import json
import os
import re
from contextvars import ContextVar
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path

from card_lang import compile_card, require


CARD_PATH = Path(os.getenv("VCIRCLE_CARDS") or Path(__file__).with_name("cards.v2.json")).resolve()
SCHEMA = json.loads(Path(__file__).with_name("cards.schema.json").read_text(encoding="utf-8"))
KINDS = {"break": "破招", "block": "格挡", "crit": "会心", "dodge": "闪避"}
TEMPLATE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\|(percent1|int|fixed2|points|pct)\}")
JSON_TYPE = {str: "string", int: "integer", float: "number", list: "array",
             dict: "object", type(None): "null", bool: "boolean"}


def _distinct(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "卡库包含重复的 JSON 键")
    return obj


def _number(raw):
    exact = Decimal(raw)
    number = float(exact)
    require(exact.is_finite() and Decimal(str(number)) == exact,
            f"数值 {raw} 不是两端可精确往返的有限数")
    return int(exact) if exact == exact.to_integral_value() else number


def _check(value, spec, path):
    """只解释随项目发布的 cards.schema.json 所用子集，不接受外部 Schema。"""
    if "$ref" in spec:
        _check(value, SCHEMA["$defs"][spec["$ref"].split("/")[-1]], path)
    kind = JSON_TYPE[type(value)]
    if "oneOf" in spec:
        # 内置 oneOf 都是互斥类型。先按类型选择，保留嵌套字段的精确报错路径。
        options = []
        for opt in spec["oneOf"]:
            if "$ref" in opt:
                opt = SCHEMA["$defs"][opt["$ref"].split("/")[-1]]
            if kind == opt["type"] or (kind == "integer" and opt["type"] == "number"):
                options.append(opt)
        require(len(options) == 1, f"{path} 数据类型不符")
        _check(value, options[0], path)
    if "type" in spec:
        expected = spec["type"]
        require(kind == expected or (kind == "integer" and expected == "number"),
                f"{path} 必须为 {expected}")
    if "const" in spec:
        require(type(value) is type(spec["const"]) and value == spec["const"],
                f"{path} 不支持 {value!r}")
    if "enum" in spec:
        require(value in spec["enum"] and kind != "boolean", f"{path} 不支持 {value!r}")
    if kind == "object":
        for name in spec.get("required", ()):
            require(name in value, f"{path} 缺少 {name}")
        fields = spec.get("properties", {})
        additional = spec.get("additionalProperties", True)
        for key, item in value.items():
            part = f"{path}.{key}"
            if "propertyNames" in spec:
                _check(key, spec["propertyNames"], part)
            child = fields.get(key, additional)
            require(child is not False, f"{part} 未知字段")
            if child is not True:
                _check(item, child, part)
    elif kind == "array":
        require(len(value) >= spec.get("minItems", 0), f"{path} 缺少元素")
        if "items" in spec:
            for i, item in enumerate(value):
                _check(item, spec["items"], f"{path}[{i}]")
        if spec.get("uniqueItems"):
            require(len(value) == len(set(value)), f"{path} 元素重复")
    elif kind == "string":
        if "pattern" in spec:
            pattern = spec["pattern"]
            match = re.fullmatch if pattern.startswith("^") else re.search
            require(match(pattern, value), f"{path} 格式无效")
        require(len(value) <= spec.get("maxLength", len(value)), f"{path} 字符串过长")
    elif kind in ("number", "integer"):
        require(abs(value) <= 2**53 - 1, f"{path} 数值超过浏览器可安全表示的范围")
        require(spec.get("minimum", value) <= value <= spec.get("maximum", value),
                f"{path} 数值越界")


def _describe(node):
    """直接从已检查的语法树生成说明，保留集合与算术的先后关系。"""
    op, args = node.op, node.args
    if op in ("literal", "var", "key"):
        return str(args[0])
    if op == "read":
        if args[0] == "roster.sense":
            return "全队总感知"
        area, _, field = args[0].partition(".")
        prefix = {
            "self": "自身", "target": "目标", "adj": "相邻机体", "team": "上阵机体",
            "row": "同行其他", "col": "同列其他", "n4": "上下左右的", "n8": "周围八格的", "board": "全盘",
            "true": "总是", "false": "从不",
        }[area]
        if node.kind == "cards":
            filt = {"same": "同类", "special": "特殊格上的", **KINDS}.get(field, "")
            return prefix + filt + ("卡" if area != "self" or field else "")
        return prefix + {"": "", "logic": "逻辑", "will": "意志", "sense": "感知",
                         "level": "等级", "base": "基础星", "special": "在特殊格"}[field]
    a = [_describe(arg) for arg in args]
    if op == "count":
        return a[0] + "数量"
    if op == "sum":
        return a[0] + "合计"
    if op == "max" and len(a) == 1:
        return a[0] + "最高值"
    if op == "|":
        return "、".join(a)
    if op in ("==", ">=") and args[0].op == "count" and args[1].op == "literal":
        count = args[1].args[0]
        what = _describe(args[0].args[0])
        if op == "==" and count == 0:
            return f"{what}数量为零"
        unit = "台" if args[0].args[0].kind == "units" else "张"
        return f"{what}{'恰好' if op == '==' else '至少'} {count} {unit}"
    if op == "not":
        return "非（" + a[0] + "）"
    if op in ("tag", "card"):
        return f"{a[0]}中{'标签' if op == 'tag' else '编号'}为「{a[1]}」的卡"
    if op == "choose":
        return f"（若{a[0]}则{a[1]}，否则{a[2]}）"
    if op in ("min", "max"):
        return ("取小值" if op == "min" else "取大值") + f"（{a[0]}，{a[1]}）"
    if op == "//":
        return f"（{a[0]}每满 {a[1]} 算 1）"
    symbol = {"&": "交集", "-": "排除" if node.kind == "cards" else "-",
              "and": "且", "or": "或", "==": "=", ">=": "≥", "<=": "≤", "!=": "≠", "*": "×"}
    return f"（{a[0]} {symbol.get(op, op)} {a[1]}）"


def _describe_gain(to, amount):
    if amount.op == "*" and amount.args[0].op == "literal":
        factor, term = amount.args[0].args[0], amount.args[1]
    else:
        factor, term = 1, amount
    target = _describe(to)
    if term.op == "//":
        a, b = term.args
        return f"{_describe(a)}每满 {_describe(b)}，{target} +{factor}★"
    return f"{target} +{_describe(amount)}★"


def _describe_card(program, trait):
    names, rules = program
    parts = [f"{key} = {_describe(v)}" for key, v in names.items()]
    for _, group, cond, effects in rules:
        text = f"【{group} 组首个命中】" if group else ""
        if cond.op != "read" or cond.args != ("true",):
            text += _describe(cond) + "时，"
        parts.append(text + "，".join(_describe_gain(to, n) for to, n in effects))
    if trait:
        parts.append("放在特殊格上即可激活特性")
    return parts


def _buffs(values, stats):
    # 接口沿用十分之一百分点；同接减伤等两位小数属性允许半个单位。
    out = {}
    for code, raw in values.items():
        require(code in stats, f"未知属性 {code}")
        stat = stats[code]
        exact = Decimal(str(raw))
        units = exact * stat["scale"]
        require(units == units.to_integral_value(), f"{code} 超过属性精度")
        tenths = exact * 10
        if code in ("attack", "pressure"):
            require(tenths == tenths.to_integral_value() and tenths <= 10000,
                    f"{code} 需为 0～1000，最多一位小数")
        out[stat["name"]] = int(tenths) if tenths == tenths.to_integral_value() else float(tenths)
    return out


def _register(db, key, card, cards, table, programs):
    name, kind, rarity = card["name"], card["kind"], card["rarity"]
    require(name not in cards and "@" not in name and name not in ("__proto__", "prototype", "constructor"),
            "当前库存接口需要唯一卡名，且不能含 @ 或使用保留名")
    require(kind in db["kinds"] and rarity in db["rarities"], "未定义的类型或品质")
    trait = card["trait"]
    if trait:
        for field in ("effect", "normal", "win"):
            for param, fmt in TEMPLATE.findall(trait[field]):
                require(param in trait["params"], f"trait.{field} 引用未定义参数 {param}")
            require(not re.search("[{}]", TEMPLATE.sub("", trait[field])), f"trait.{field} 模板无效")
    program = programs[key] = compile_card(db, card)
    description = _describe_card(program, trait)
    cap = card.get("cap", db["rarities"][rarity]["cap"])
    for lev in card["levels"]:
        level, stars = lev["level"], lev["stars"]
        code = name if level == 1 else f"{name}@{level}"
        require(code not in table, f"等级 {level} 重复")
        rule = "；".join([f"入盘 +{stars}★", *description]) + "。"
        table[code] = dict(
            id=key, kindId=kind, kind=KINDS[kind], name=name, tags=card.get("tags", []),
            level=level, base=stars, bonuses=_buffs(lev["bonuses"], db["stats"]),
            rule=rule, cap=cap, trait=bool(trait),
        )
        if "cap" in card:
            table[code]["rarityCap"] = db["rarities"][rarity]["cap"]
    lowest = min(x["level"] for x in card["levels"])
    first = name if lowest == 1 else f"{name}@{lowest}"
    cards[name] = dict(table[first], trait=trait)


def parse_json(data):
    """卡库文件、编辑器与求解请求采用同一套键及数值检查。"""
    try:
        return json.loads(data, object_pairs_hook=_distinct, parse_float=_number, parse_constant=_number)
    except (json.JSONDecodeError, UnicodeError, InvalidOperation, RecursionError) as exc:
        raise ValueError("JSON 格式、数值或嵌套层数无效") from exc


def _register_cards(db, entries, cards, table, programs):
    for key, card in entries.items():
        try:
            _register(db, key, card, cards, table, programs)
        except ValueError as exc:
            raise ValueError(f"cards[{key}] {card['name']} / {exc}") from exc


def load_database(path):
    data = Path(path).read_bytes()
    db = parse_json(data.decode("utf-8-sig"))
    _check(db, SCHEMA, "卡库")
    require(set(db["requires"]) == {"placement.v1", "traits.v1"}, "卡库能力缺失或不受支持")
    require(db["curveDefaults"]["step"] == 50, "当前页面仅支持步长为 50 的特性曲线")
    require(db["cards"], "卡库为空")
    require(db["kinds"].items() <= KINDS.items(), "当前拼点接口仅支持破招、格挡、会心、闪避")
    labels = set()
    for code, stat in db["stats"].items():
        name = stat["name"]
        require(name not in labels, f"重复的属性名 {name}")
        labels.add(name)
        for panel, label in (("attack", "攻击"), ("pressure", "抗压")):
            require((code == panel) == (name == label), f"属性 {panel} 必须对应 {label}")
        require((name in ("协同", "积极")) == (stat["unit"] == "points"), f"{name} 属性单位不兼容")
    cards, table, programs = {}, {}, {}
    _register_cards(db, db["cards"], cards, table, programs)
    version = f"{db['id']}@{db['revision']}:{hashlib.sha256(data).hexdigest()}"
    return db, cards, table, programs, version


DATABASE, CARDS, VARIANTS, PROGRAMS, DB_VERSION = load_database(CARD_PATH)


@dataclass(frozen=True)
class CardLibrary:
    cards: dict
    variants: dict
    programs: dict
    version: str
    plans: dict = field(default_factory=dict)

    def view(self):
        return dict(dbVersion=self.version, cards=self.cards, variants=self.variants)


# 每个线程、异步任务单独选库，默认库也供 /data 和静态打包直接读取。
DEFAULT_LIBRARY = CardLibrary(CARDS, VARIANTS, PROGRAMS, DB_VERSION)
active_library = ContextVar("active_library", default=DEFAULT_LIBRARY)

MAX_OVERRIDE_BYTES = 512 * 1024
RESERVED_NAMES = {
    "__proto__", "prototype", "constructor", "hasOwnProperty", "isPrototypeOf",
    "propertyIsEnumerable", "toString", "toLocaleString", "valueOf",
    "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
}
INVALID_NAME = re.compile(r"""[@<>&"'\\\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]""")


def _check_overrides(overrides):
    require(type(overrides) is dict, "cardOverrides 必须为以卡牌 ID 为键的对象")
    require(len(overrides) <= 128, "自定义及修改的卡牌合计不能超过 128 张")
    require(all(type(k) is str and len(k) <= 96 for k in overrides), "卡牌 ID 须为 1～96 字符")
    try:
        raw = json.dumps(overrides, sort_keys=True, ensure_ascii=False, allow_nan=False,
                         separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError, RecursionError) as exc:
        raise ValueError("自定义卡库包含无效字符、数值或过深嵌套") from exc
    require(len(raw) <= MAX_OVERRIDE_BYTES, "自定义卡库不能超过 512 KiB，请勿包含图片")
    # 先检查字段类型，后面的数量限制和编译器才可安全访问嵌套对象。
    _check(overrides, SCHEMA["properties"]["cards"], "自定义卡库")
    expanded = 0
    for key, card in overrides.items():
        name = card["name"]
        require(len(name) <= 48 and name == name.strip() and name not in RESERVED_NAMES
                and not INVALID_NAME.search(name),
                f"{key} 卡名须为 1～48 字，不能有首尾空白、保留名或 @、尖括号、引号等特殊字符")
        require(len(card["levels"]) <= 99, f"{key} 等级数量超过 99")
        require(len(card["rules"]) <= 32, f"{key} 规则超过 32 条")
        require(sum(len(rule["effects"]) for rule in card["rules"]) <= 64,
                f"{key} 效果超过 64 条")
        # 这些内容会随每级变体重复输出，不能仅按原始 JSON 大小限制。
        repeated = [card.get("tags"), card.get("let"), card["rules"]]
        expanded += len(card["levels"]) * len(json.dumps(repeated, ensure_ascii=False).encode("utf-8"))
        require(expanded <= 4 * 1024 * 1024, "按等级展开的自定义规则过大，请精简规则或减少等级")
    return raw


def _editor_error(exc):
    """保留精确数据路径，同时用从 1 开始的序号指明表单位置。"""
    message = str(exc)
    match = re.search(r"rules\[(\d{1,6})\](?:\(\w+\))?(?:\.effects\[(\d{1,6})\])?(?:\.(\w+))?", message)
    if not match:
        return message
    i, j, field = match.groups()
    where = f"第 {int(i) + 1} 条规则"
    if j is not None:
        where += f"的第 {int(j) + 1} 个效果"
    label = {"when": "触发条件", "to": "加星对象", "value": "加星数值", "op": "动作", "id": "编号"}
    return f"{where}{label.get(field, '')}有误。{message}"


def compile_library(overrides):
    """合并整个草稿后再解析引用。无文件写入，无跨请求缓存。"""
    if type(overrides) is dict and not overrides:
        return DEFAULT_LIBRARY
    try:
        raw = _check_overrides(overrides)
        db = {**DATABASE, "cards": {**DATABASE["cards"], **overrides}}
        # 旧规则只按 ID 引用其他卡，每个内置 ID 仍存在，故可复用未改动的编译结果。
        cards = {n: c for n, c in CARDS.items() if c["id"] not in overrides}
        variants = {n: c for n, c in VARIANTS.items() if c["id"] not in overrides}
        programs = PROGRAMS.copy()
        _register_cards(db, overrides, cards, variants, programs)
    except ValueError as exc:
        raise ValueError(_editor_error(exc)) from exc
    version = DB_VERSION + "+" + hashlib.sha256(raw).hexdigest()
    return CardLibrary(cards, variants, programs, version)
