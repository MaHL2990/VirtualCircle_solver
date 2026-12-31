"""5.1 单轮爆点图验算。只消费已通过事件来源和目标筛选的流水，见 docs/battle-scenes.md。"""
from .battle_against import SCENES as SINGLE_RESULTS, scene_points
from .battle_fp import ONE, div, fp, mul
from .battle_roll import IDS

NAMES = {
    8000101: "警惕", 8000201: "疑虑", 8000301: "嘲讽", 8000401: "爆怒",
    8000501: "失望", 8000601: "厌烦", 8000701: "嫉妒", 8000801: "轻蔑",
    8000901: "贪婪", 8001001: "压力", 8001101: "浮躁", 8001201: "质疑",
    8001301: "焦急", 8001401: "惊喜", 8001501: "兴奋", 8001601: "冷静",
    8001701: "振奋", 8001801: "崇拜", 8001901: "暗爽", 8002001: "信任",
    8002101: "共鸣", 8002201: "期待", 8002301: "鼓舞", 8002401: "着迷",
}
_SUPPORT = {8000301: 80, 8000701: 40, 8001201: 35}
_OFFENSE = {8000601: "破招", 8000901: "会心"}
_DEFENSE = {8001501: ("闪避", 2, 45), 8001601: ("格挡", 2, 45),
            8001801: ("闪避", 3, 100), 8001901: ("格挡", 3, 100)}
_GLOBAL = {1002, 1004, 1038}
_EVENTS = _GLOBAL | {1, 2, 8, 13, 20, 25, 26, 32, 43, 1026, 1029, 8004, "AttackHitPost"}


def _value(v):
    if type(v) not in (int, float) or not 0 <= v <= 9999999:
        raise ValueError("需提供 0 至 9999999 内的有效终值")
    return fp(v)


def _initial(values):
    if (not isinstance(values, (list, tuple)) or len(values) != 2 or
            any(not isinstance(row, (list, tuple)) or len(row) != 2 for row in values)):
        raise ValueError("警惕需要双方初始化时的 (同接, 同接上限)")
    pairs = [(_value(a), _value(b)) for a, b in values]
    if any(a > b for a, b in pairs):
        raise ValueError("初始化同接超过上限")
    return pairs


def tally(scene, events, *, initial_hp=None):
    """从一张爆点图初始化开始按原顺序计分。返回两队额外分及每个事件的分值增量。

    event 为 EBPTag 数字或 AttackHitPost。team 为事件所属队下标，攻击结算时为
    攻击队。流水必须已确认会分派给该图，尤其是破防、额外连携和登场事件。
    """
    if type(scene) is not int or scene not in NAMES:
        raise ValueError("未知爆点 ID")
    hp = _initial(initial_hp) if scene == 8000101 else None
    points, deltas = [0, 0], []
    # 每次调用只处理一张图。按队分开的槽位保存该图的档位、计数或开关。
    state = [0, 0]
    crush = [0, 0]  # 着迷的破招与会心各有一组独立计数器
    seen = set()
    opened = ended = False

    def count(slot, team, limit, award):
        slot[team] += 1
        if slot[team] == limit:
            slot[team] = 0
            return award
        return 0

    for index, row in enumerate(events):
        if ended:
            raise ValueError("轮结束后不可继续向同一张图输入事件")
        tag = row.get("event") if isinstance(row, dict) else None
        if type(tag) not in (int, str) or tag not in _EVENTS:
            raise ValueError(f"第 {index + 1} 条事件类型缺失或未覆盖")
        team = row.get("team")
        if tag not in _GLOBAL or "team" in row:
            if type(team) is not int or team not in (0, 1):
                raise ValueError(f"第 {index + 1} 条事件需要有效队伍下标")
        delta = [0, 0]
        if tag == 1004:
            ended = True
        elif tag == "AttackHitPost":
            result = row.get("result")
            if type(result) is not str or result not in IDS:
                raise ValueError("攻击结算需要明确的六种结果之一")
            defender = 1 - team
            if scene in SINGLE_RESULTS:
                delta = scene_points(scene, result, team)
            elif scene in (8000201, 8002001):
                if result in ("普通", "会心", "破招", "直伤"):
                    delta[team] = 30
            elif scene in _OFFENSE:
                if result == _OFFENSE[scene]:
                    delta[team] = count(state, team, 2, 100)
                else:
                    state[team] = 0
            elif scene in _DEFENSE:
                target, limit, award = _DEFENSE[scene]
                if result == target:
                    delta[defender] = count(state, defender, limit, award)
                elif result in ("闪避", "格挡"):
                    state[defender] = 0
            elif scene == 8001701 and result in ("闪避", "格挡"):
                state[defender] = 1
            elif scene == 8002401 and result in ("会心", "破招"):
                slot = state if result == "会心" else crush
                delta[team] = count(slot, team, 2, 45)
        elif scene in _DEFENSE and tag in (1, 2, 8):
            state[team] = 0
        elif scene in (8000201, 8002001) and tag == 8:
            delta[1 - team] = 35
        elif scene in _SUPPORT and tag in (32, 8004):
            delta[1 - team if scene == 8000301 else team] = _SUPPORT[scene]
        elif scene == 8000801 and tag == 13:
            delta[team] = count(state, team, 2, 60)
        elif scene == 8001001 and tag == 13:
            delta[team] = 40
        elif scene == 8001101 and tag == 1026:
            actor = row.get("actor")
            if type(actor) not in (str, int) or actor == "":
                raise ValueError("核心招式结束需提供角色实例标识 actor")
            if (team, actor) not in seen:
                seen.add((team, actor))
                delta[team] = 60
        elif scene == 8001301:
            if tag == 1002:
                state = [0, 0]
            elif tag == 1029:
                state[team] = 0
            elif tag == 43 and not state[team]:
                state[team] = 1
                delta[team] = 50
        elif scene == 8001401:
            if tag == 1038:
                opened = True
            elif tag == 1029 and opened:
                delta[team] = 80
        elif scene == 8001701 and tag == 13 and state[team]:
            state[team] = 0
            delta[team] = 45
        elif scene == 8000101 and tag == 20:
            start, maximum = hp[team]
            loss = start - _value(row.get("current"))
            if maximum > 0:
                tiers = max(state[team], loss * 10 // maximum)
                delta[1 - team] = (tiers - state[team]) * 45
                state[team] = tiers
        elif scene == 8002301:
            if tag == 25:
                maximum = _value(row.get("maximum"))
                current = _value(row.get("current"))
                recovery = _value(row.get("recovery"))
                if maximum > 0:
                    effective = max(0, min(maximum - current, recovery))
                    state[team] += div(mul(effective, fp(100)), maximum)
            elif tag == 26:
                tiers, state[team] = divmod(state[team], 10 * ONE)
                delta[team] = tiers * 45
        deltas.append(delta)
        points[0] += delta[0]
        points[1] += delta[1]
    return dict(scene=scene, name=NAMES[scene], points=points, deltas=deltas)


def demo():
    """同一段攻击结果在连续计数和独立累计两张图上的差异。"""
    events = [dict(event="AttackHitPost", team=0, result=v) for v in ("会心", "破招", "会心")]
    return dict(events=events, consecutive=tally(8000901, events), cumulative=tally(8002401, events))
