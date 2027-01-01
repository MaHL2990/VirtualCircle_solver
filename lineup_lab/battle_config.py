"""动态试算的输入契约。前端、本机接口、命令行均在此处归一化，绝不改写输入。"""
from math import isfinite

from .battle_against import PANEL
from .battle_roll import IDS
from .battle_scenes import NAMES

VERSION = "5.2"
DEFAULTS = dict(reductionCap=.8, ppFloor=.01, ppCap=0, mana1=.5, mana2=.5,
                manaMax=40, supportPower=1, hitChance=1, reuse=True,
                swapOnBreak=True, swapPerRound=False, ultimateRound=3, guardRecovery=0)
LIMITS = dict(ppFloor=(.001, 5), ppCap=(0, 1000), manaMax=(1, 1000),
              supportPower=(0, 100), ultimateRound=(0, 5))
# 增伤取比例，小数 0.2 表示 20%。各数值来自已结算的面板，避免重复叠加。
STATS = {"27", "28", "29", "30", "87", "89", "99", "102", "103", "122", "161",
         "162", "163", "177", "230", "231", "232", "233", "234", "260"}
TRIGGERS = {"轮初", "拼点胜", "出招", "命中", "会心", "破招", "闪避", "格挡", "受伤", "破防", "连携", "奥义"}
FIELDS = {"attack", "guard", "pp", "mana", *PANEL, *STATS}


def _check(ok, message):
    if not ok:
        raise ValueError(message)


def _obj(x, keys, path):
    _check(isinstance(x, dict), f"{path} 应为对象")
    for k in x:
        _check(k in keys, f"{path} 存在不支持的字段 {str(k)[:64]}")
    return x


def _arr(x, lo, hi, path):
    _check(isinstance(x, list) and lo <= len(x) <= hi, f"{path} 需要 {lo} 至 {hi} 项")
    return x


def _text(x, path):
    _check(type(x) is str and x.strip() and len(x) <= 64
           and not any(0xd800 <= ord(ch) <= 0xdfff for ch in x), f"{path} 需要 1 至 64 个字符")
    return x.strip()


def _num(x, lo, hi, path, integer=False):
    _check(type(x) in (int, float) and lo <= x <= hi and isfinite(x)
           and (not integer or int(x) == x),
           f"{path} 应为 {lo} 至 {hi} 的{'整数' if integer else '数值'}")
    return int(x) if integer else x


def _flag(x, path):
    _check(type(x) is bool, f"{path} 应为布尔值")
    return x


def params_for(values):
    params = DEFAULTS.copy()
    for key, x in _obj(values, DEFAULTS, "params").items():
        if type(params[key]) is bool:
            params[key] = _flag(x, key)
        else:
            params[key] = _num(x, *LIMITS.get(key, (0, 1)), key, key == "ultimateRound")
    _check(not 0 < params["ppCap"] < 1, "ppCap 请填 0 或不小于 1 的上限")
    return params


def _panel(x, path):
    return [_num(v, 0, 99999, path, True) for v in _arr(x, 4, 4, path)]


def _effect(x, path):
    _obj(x, {"name", "when", "target", "stat", "value", "duration", "chance", "limit"}, path)
    when = _text(x.get("when"), path)
    stat = _text(x.get("stat"), path)
    target = x.get("target", "自身")
    _check(when in TRIGGERS and stat in FIELDS and target in ("自身", "对手", "全队"), f"{path} 的事件、属性或目标无效")
    _check(not (stat == "pp" and target == "全队"), "PP 由队伍共享，修改己方 PP 请选择自身")
    return dict(name=_text(x.get("name", when + stat), path), when=when, target=target, stat=stat,
                value=_num(x.get("value"), -99999, 99999, path),
                duration=_num(x.get("duration", 0), 0, 100, path, True),
                chance=_num(x.get("chance", 1), 0, 1, path),
                limit=_num(x.get("limit", 1), 1, 100, path, True))


def _move(x, path, special=False):
    _obj(x, {"name", "power", "hits", "cost", "mana", "weight", "cd", "reuse", "result",
             "postPerHit", "skill", "core", "chase", "priority", "hitChance"}, path)
    out = dict(name=_text(x.get("name", "普通攻击"), path), power=_num(x.get("power"), 0, 100, path+".power"),
               cost=_num(x.get("cost", 0 if special else 25), 0, 1000, path+".cost"),
               hits=_num(x.get("hits", 1), 1, 30, path+".hits", True),
               weight=_num(x.get("weight", 1), 1, 10000, path+".weight", True),
               mana=_num(x.get("mana", .25), 0, 10, path+".mana"),
               cd=_num(x.get("cd", 0), 0, 100, path+".cd", True),
               priority=_num(x.get("priority", 0), 0, 10000, path+".priority", True))
    for k in ("reuse", "skill", "core", "chase", "postPerHit"):
        if k in x:
            out[k] = _flag(x[k], path+"."+k)
    if "result" in x:
        result = _text(x["result"], path+".result")
        _check(result in IDS, f"{path} 未知强制结果")
        out["result"] = result
    if "hitChance" in x:
        out["hitChance"] = _num(x["hitChance"], 0, 1, path+".hitChance")
    _check(not special or not out["cost"], f"{path} 为额外演出，费用请设 0，附加扣费可用事件配置")
    return out


def _member(x, path):
    _obj(x, {"name", "role", "style", "panel", "attack", "guard", "averagePP", "moves", "stats",
             "support", "ultimate", "against", "effects", "share", "guardLock", "execute", "link"}, path)
    stats = {}
    for k, v in _obj(x.get("stats", {}), STATS, path+".stats").items():
        hi = 1 if k in {"161", "230", "260"} else 999999 if k in {"99", "162", "163"} else 100
        stats[k] = _num(v, -1 if k in {"27", "29", "30", "102", "103", "231", "232", "233"} else 0,
                        hi, path+".stats."+k)
    out = dict(name=_text(x.get("name"), path+".name"),
               role=_num(x.get("role", 0), 0, 999999999, path+".role", True),
               style=_num(x.get("style", 0), 0, 99, path+".style", True),
               panel=_panel(x.get("panel"), path+".panel"),
               attack=_num(x.get("attack"), 0, 999999, path+".attack"),
               guard=_num(x.get("guard"), 0, 999999, path+".guard"),
               averagePP=_num(x.get("averagePP", 10), 0, 1000, path+".averagePP"),
               moves=[_move(v, f"{path} 招式{i+1}") for i, v in enumerate(_arr(x.get("moves"), 1, 8, path+".moves"))],
               effects=[_effect(v, path+".effects") for v in _arr(x.get("effects", []), 0, 8, path+".effects")],
               stats=stats)
    for k in ("support", "ultimate"):
        if k in x:
            out[k] = _move(x[k], path+"."+k, True)
    if "link" in x:
        link = _obj(x["link"], {"maxRatio", "allyBreak", "enemyBreak"}, path+".link")
        out["link"] = dict(maxRatio=_num(link.get("maxRatio"), .001, 100, path+".link.maxRatio"),
                           allyBreak=_num(link.get("allyBreak", 0), 0, 99999, path+".link.allyBreak"),
                           enemyBreak=_num(link.get("enemyBreak", 0), 0, 99999, path+".link.enemyBreak"))
    if "against" in x:
        out["against"] = [_num(v, -99999, 99999, path) for v in _arr(x["against"], 4, 4, path)]
    if "share" in x:
        out["share"] = _num(x["share"], .001, 1000, path+".share")
    if "guardLock" in x:
        out["guardLock"] = _num(x["guardLock"], 0, out["guard"], path+".guardLock")
    if "execute" in x:
        ratio, amount = _arr(x["execute"], 2, 2, path+".execute")
        out["execute"] = [_num(ratio, 0, 1, path), _num(amount, 0, 9999999, path)]
    return out


def _trait(x, path):
    _obj(x, {"name", "event", "stat", "op", "side", "strategy", "amount", "cap", "winAmount",
             "winCap", "oncePerRound"}, path)
    keys = ("name", "event", "stat", "op", "side", "strategy")
    item = {k: _text(x.get(k), path+"."+k) for k in keys}
    event, stat, side, op = (item[k] for k in ("event", "stat", "side", "op"))
    _check(item["strategy"] in PANEL and side in ("ally", "enemy"), f"{path} 缺少特性方位或策略")
    allowed = ((event in ("attack", "support", "crit") and stat in PANEL and op == "ratio")
               or (side == "ally" and (
                   (op == "recover" and stat == "行动值" and event in
                    ("block", "break", "dodge", "crit", "enemyGuardBreak", "ultimate"))
                   or (op == "recoverRatio" and (event, stat) in
                       {("round", "连携"), ("block", "抗压"), ("block", "连携")})
                   or (op == "ratio" and (event, stat) in {("crit", "会心伤害"), ("break", "破招伤害"),
                       ("break", "同接伤害"), ("support", "援助伤害"), ("support", "会心伤害")})
               )))
    _check(allowed, f"{path} 尚不支持该特性的触发组合")
    for k in ("amount", "winAmount"):
        item[k] = _num(x.get(k), -100 if side == "enemy" else 0, 0 if side == "enemy" else 100, path+"."+k)
    if "cap" in x or "winCap" in x:
        for k in ("cap", "winCap"):
            item[k] = _num(x.get(k), 0, 100, path+"."+k)
    item["oncePerRound"] = _flag(x.get("oncePerRound", False), path)
    return item


def _team(x, path):
    _obj(x, {"name", "hp", "members", "tactics", "greatest", "priority", "hpLock", "bonus", "traits"}, path)
    tactics = _arr(x.get("tactics", ["自动"]), 1, 5, path+".tactics")
    greatest = _arr(x.get("greatest", []), 0, 4, path+".greatest")
    _check(all(v in (*PANEL, "自动") for v in tactics) and all(v in PANEL for v in greatest), f"{path} 策略无效")
    hp = _num(x.get("hp"), 1, 9999999, path+".hp")
    return dict(name=_text(x.get("name", path), path), hp=hp,
                traits=[_trait(t, path+".traits") for t in _arr(x.get("traits", []), 0, 24, path+".traits")],
                members=[_member(v, f"{path} 成员{i+1}") for i, v in enumerate(_arr(x.get("members"), 1, 3, path))],
                tactics=tactics.copy(), greatest=greatest.copy(), priority=_flag(x.get("priority", False), path),
                hpLock=_num(x.get("hpLock", 0), 0, hp, path+".hpLock"),
                bonus=_num(x.get("bonus", 0), -1, 100, path+".bonus"))


def validate(config):
    """返回全新配置。空 scenarios 表示手动双方，非空时只替换敌方普通四维。"""
    d = _obj(config, {"version", "params", "seed", "repeats", "rounds", "teams", "scenarios",
                      "scenes", "trace", "first", "ap", "mirror"}, "模拟配置")
    _check(d.get("version", VERSION) == VERSION, "模拟配置版本不兼容")
    rounds = _num(d.get("rounds", 3), 1, 5, "轮数", True)
    teams = [_team(t, name) for t, name in zip(_arr(d.get("teams"), 2, 2, "双方"), ("我方", "敌方"))]
    scenarios = []
    for item in _arr(d.get("scenarios", []), 0, 21, "对手场景"):
        _obj(item, {"id", "label", "enemy"}, "对手场景")
        key = _text(item.get("id"), "场景 ID")
        scenarios.append(dict(id=key, label=_text(item.get("label", key), "场景名"),
                              enemy=_panel(item.get("enemy"), "对手面板")))
    ids = {row["id"] for row in scenarios}
    _check(len(ids) == len(scenarios), "请勿重复场景 ID")
    trace = d.get("trace") or (scenarios[0]["id"] if scenarios else "custom")
    _check(type(trace) is str and trace in (ids or {"custom"}), "指定战报场景不存在")
    scenes = _arr(d.get("scenes", []), 0, 5, "爆点")
    _check(all(type(n) is int and (n in (-1, 0) or n in NAMES) for n in scenes), "爆点 ID 无效")
    out = dict(version=VERSION, seed=_num(d.get("seed", 73), 0, 2147483647, "种子", True),
               mirror=_flag(d.get("mirror", False), "换边复算"),
               repeats=_num(d.get("repeats", 1), 1, 10, "每场景局数", True), rounds=rounds,
               first=_num(d.get("first", 0), 0, 1, "首个普通出手方", True),
               params=params_for(d.get("params", {})), teams=teams, scenarios=scenarios, trace=trace,
               scenes=scenes.copy() + [0] * max(0, rounds - len(scenes)))
    if "ap" in d:
        out["ap"] = [_num(n, 1, 10, "AP", True) for n in _arr(d["ap"], rounds, 5, "AP")]
    return out
