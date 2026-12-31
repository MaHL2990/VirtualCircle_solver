"""5.1 策略拼点、爆点分与回合胜负试算。参见 docs/battle-against.md。

以执行前已结算的四维值为输入，顺序与工作台一致。调用方给出本次事件触发后
生效的旗标、是否成功登记演出等事实。这里不调度动作，不消耗随机数。
"""
from dataclasses import dataclass
from math import isfinite

from .battle_fp import ONE, fp

PANEL = ("破招", "格挡", "会心", "闪避")
TAGS = {"格挡": 1, "闪避": 2, "会心": 3, "破招": 4}
AGAINST_IDS = {"格挡": 186, "闪避": 185, "会心": 184, "破招": 187}
DIRECT_IDS = {"格挡": 114, "闪避": 112, "会心": 110, "破招": 116}
COUNTERS = {"格挡": "会心", "会心": "闪避", "闪避": "破招", "破招": "格挡"}
FIRST_POINTS = (30, 30, 30)
# 无额外加成的四种单结果场景。值为结果、受益方、每次分值。
SCENES = {8000401: ("会心", "attacker", 35), 8000501: ("破招", "attacker", 35),
          8002101: ("格挡", "defender", 35), 8002201: ("闪避", "defender", 35)}


def _side(idx):
    if type(idx) is not int or idx not in (0, 1):
        raise ValueError("队伍下标应为 0 或 1")
    return idx


def _pair(values):
    if len(values) != 2 or any(type(n) is not int for n in values):
        raise ValueError("应提供双方整数分")
    return values


def _validate_panel(values):
    if len(values) != 4 or any(type(v) not in (int, float) or not 0 <= v <= 9999999 for v in values):
        raise ValueError("按破招、格挡、会心、闪避给出四项有效终值")


@dataclass(frozen=True)
class Side:
    """panel 是当前主战的拼点终值，bench 是队友。raw 是另给的普通四维终值。

    拼点专属加成已经计入 panel 时，指定属性的后续对抗须以 raw 区分普通值。
    greatest、priority 均取判定前事件执行后的状态，不按机体名称猜测。
    """
    tactic: str
    panel: tuple
    bench: tuple = ()
    greatest: bool = False
    priority: bool = False
    raw: tuple | None = None

    def __post_init__(self):
        if self.tactic not in TAGS:
            raise ValueError("缺少当前轮合法策略，不推定自动选取最高项")
        if type(self.priority) is not bool or type(self.greatest) is not bool:
            raise ValueError("拼点标志应为布尔值")
        for row in (self.panel, *self.bench):
            _validate_panel(row)
        if self.raw is not None:
            _validate_panel(self.raw)
            if any(int(v) != v for v in self.raw):
                raise ValueError("普通四维终值应已取整，拼点辅值可保留小数")


def _points(mine, enemy, main_only, forced):
    if forced is not None:
        if mine.raw is None:
            raise ValueError("指定属性对抗需提供双方主战的普通四维终值 raw")
        value = mine.raw[PANEL.index(forced)]
        return dict(attribute=forced, numeric=DIRECT_IDS[forced], source="主战普通值",
                    before=value, multiplier=1, points=fp(value) / ONE)
    tag = mine.tactic
    attr = PANEL.index(tag)
    highest = mine.greatest and not main_only
    rows = (mine.panel, *mine.bench) if highest else (mine.panel,)
    value = max(row[attr] for row in rows)
    factor = 2 if COUNTERS[tag] == enemy.tactic else 1
    return dict(attribute=tag, numeric=AGAINST_IDS[tag], source="队内最高" if highest else "主战",
                before=value, multiplier=factor, points=fp(value) * factor / ONE)


def clash(left, right, *, first=True, expression=False, forced=None, tie_pick=None, registered=True,
          round_number=1):
    """expression 为非首次且调用者提供了 atkTeam 的表达式路径。

    tie_pick 表示已经抽到的队伍下标。未提供就保留平手未决状态。
    registered=True 表示演出登记成功的条件算例，不能据此推断实际登记一定成功。
    """
    if type(round_number) is not int or round_number <= 0:
        raise ValueError("轮次从 1 开始")
    if any(type(v) is not bool for v in (first, expression, registered)):
        raise ValueError("对抗分支标志应为布尔值")
    if first and expression:
        raise ValueError("首次对抗不走指定属性的后续表达式路径")
    if forced is not None and (forced not in DIRECT_IDS or not expression):
        raise ValueError("仅后续表达式路径可指定四维中的一项")
    if tie_pick is not None:
        _side(tie_pick)
    sides = [_points(left, right, expression, forced), _points(right, left, expression, forced)]
    a, b = (s["points"] for s in sides)
    if first and left.priority != right.priority:
        winner, reason = (0 if left.priority else 1), "唯一优先标志"
    elif a != b:
        winner, reason = (0 if a > b else 1), "拼点较高"
    else:
        winner, reason = tie_pick, ("平手待抽取" if tie_pick is None else "外部平手抽取")
    final = winner if registered else None
    points = [0, 0]
    if first and final is not None:
        points[final] = FIRST_POINTS[min(round_number, len(FIRST_POINTS)) - 1]
    return dict(sides=sides, reason=reason, candidate=winner, winner=final, opening_score=points,
                first_win_event=bool(first and final is not None))


def scene_points(scene, result, attacker):
    """仅覆盖四张单一判定触发的爆点图，调用一次对应一次命中后事件。"""
    _side(attacker)
    if scene not in SCENES:
        raise ValueError("未还原的爆点图不能直接折算为零")
    if result not in ("会心", "破招", "闪避", "格挡", "普通", "直伤"):
        raise ValueError("未知攻击结果")
    event, owner, amount = SCENES[scene]
    points = [0, 0]
    if result == event:
        points[attacker if owner == "attacker" else 1 - attacker] = amount
    return points


def settle_round(points, first_winner, previous=(0, 0)):
    """只在本轮所有分数事件都已落账后调用一次。first_winner=None 表示从未登记。"""
    a, b = _pair(points)
    scores = list(_pair(previous))
    if first_winner is not None:
        _side(first_winner)
    if a != b:
        winner, reason = (0 if a > b else 1), "当轮分高"
    elif first_winner is not None:
        winner, reason = first_winner, "当轮同分，首次对抗胜方"
    else:
        winner, reason = 0, "当轮同分且无首次胜方，列表下标 0"
    scores[winner] += 1
    return dict(winner=winner, round_wins=scores, reason=reason)


def settle_match(hp, round_wins, *, forced_index=None):
    """终局 GetWinnerTeam 的决胜顺序，不负责决定何时调用。强制队伍 ID 须先映射为列表下标。"""
    a, b = _pair(round_wins)
    if len(hp) != 2 or any(type(v) not in (int, float) or not isfinite(v) for v in hp):
        raise ValueError("应提供两队真实同接终值")
    if forced_index is not None:
        return dict(winner=_side(forced_index), reason="强制胜方")
    if hp[0] <= 0 or hp[1] <= 0:
        return dict(winner=1 if hp[0] <= 0 else 0, reason="先检查下标 0 的同接，再检查下标 1")
    return dict(winner=0 if a >= b else 1, reason="按已获胜轮数，持平取下标 0")


def demo():
    """用同一对队伍说明开场先得分不保证赢下该轮。示例数值人为指定。"""
    a = Side("格挡", (300, 300, 300, 300))
    b = Side("会心", (400, 400, 550, 400))
    opening = clash(a, b)
    extra = scene_points(8000401, "会心", 1)
    points = [x + y for x, y in zip(opening["opening_score"], extra)]
    return dict(opening=opening, scene_8000401=extra, points=points,
                settlement=settle_round(points, opening["winner"]),
                tie=clash(Side("破招", (400,) * 4), Side("会心", (400,) * 4)),
                forced_later=clash(Side("格挡", a.panel, raw=a.panel),
                                   Side("会心", b.panel, raw=b.panel),
                                   first=False, expression=True, forced="会心"))
