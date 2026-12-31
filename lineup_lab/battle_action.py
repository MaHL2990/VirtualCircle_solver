"""5.1 行动规则的独立核算步骤。使用顺序和未还原的事件见 docs/battle-action.md。

输入为普通数值。AP 仅覆盖整数扣费。PP 乘除按 Q32.32 运算。
所有入口都不触发其他技能、抽样或推进整局。
"""
from dataclasses import asdict, dataclass, replace
from typing import Iterable

from .battle_fp import ONE, div, fp, mul

CHAPTER_ID = 100001
ROUND_AP = (2, 2, 3, 5, 6)
PP_PER_AP = 100
PP_MIN = -9999


def _number(raw: int) -> int | float:
    return raw // ONE if raw % ONE == 0 else raw / ONE


@dataclass(frozen=True)
class Budget:
    """一个阵营的普通资源。average_pp 取当前主力 #167，切换时须更新。"""
    ap: int
    ap_cap: int
    average_pp: float
    pp: float = 0
    cached: float = 0
    used_rest: bool = False

    def __post_init__(self):
        if type(self.ap) is not int or type(self.ap_cap) is not int or not 0 <= self.ap <= self.ap_cap:
            raise ValueError("仅试算 0 到上限之间的整数 AP")
        if fp(self.average_pp) < 0 or fp(self.pp) < fp(PP_MIN):
            raise ValueError("平均 PP 需非负，当前 PP 不能低于战斗下限")
        fp(self.cached)

    def snapshot(self) -> dict:
        return asdict(self)

    @property
    def has_pp(self) -> bool:
        return fp(self.pp) // ONE > 0  # GetPp() 先取整

    @property
    def has_chance(self) -> bool:
        return self.ap > 0 or (not self.used_rest and fp(self.cached) > fp(self.average_pp))


def init_round(round_no: int, *, average_pp: float, pp=0, cached=0) -> Budget:
    """仅接受章节 100001 明列的轮次。InitAP 本身不负责清掉前态 PP 和缓存。"""
    if type(round_no) is not int or not 1 <= round_no <= len(ROUND_AP):
        raise ValueError("章节 100001 只核实了第 1 至 5 轮")
    ap = ROUND_AP[round_no - 1]
    return Budget(ap, ap, average_pp, pp, cached)


def change_ap(state: Budget, delta: int) -> Budget:
    """普通整点追加可抬高上限。扣除时保留上限。"""
    if type(delta) is not int:
        raise ValueError("仅试算整数 AP 变动")
    ap = max(0, state.ap + delta)
    return replace(state, ap=ap, ap_cap=max(state.ap_cap, ap))


def _fill(state: Budget, charge: int) -> Budget:
    """UseAP 成功后 FillPP。charge 是触发前置事件后的实际申请量。"""
    if type(charge) is not int or charge < 0:
        raise ValueError("仅试算非负整数 AP 扣费")
    filled = max(fp(PP_MIN), fp(PP_PER_AP) + fp(state.cached))
    return replace(state, ap=max(0, state.ap - charge), pp=_number(filled), cached=0)


def begin_turn(state: Budget, *, charge=1) -> Budget:
    """已经取得普通出手权且应执行 RealUseAP 时调用一次。"""
    if state.has_pp:
        return state
    if state.ap > 0:
        return _fill(state, charge)
    if not state.has_chance:
        raise ValueError("普通出手需要 AP 或满足条件的剩余 PP")
    return replace(state, pp=state.cached, cached=0, used_rest=True)


def pp_cost(base: float, rate: float) -> float:
    """默认 #81 × #88。输入有效倍率，不能直接拿 #87 当倍率。"""
    return _number(max(0, mul(fp(base), fp(rate))))


def spend_pp(state: Budget, cost: float, *, payer_average=None, charge=1) -> Budget:
    """一次 DefaultUsePP，cost 为 PreUsePP 后的最终值。允许出现负缓存。"""
    fee = fp(cost)
    if fee < 0:
        raise ValueError("仅试算非负 PP 消耗，直接回复另走数值修改")
    if fee == 0:
        return state
    if fp(state.pp) <= 0 and state.ap > 0:
        state = _fill(state, charge)
    left = max(fp(PP_MIN), fp(state.pp) - fee)
    average = state.average_pp if payer_average is None else payer_average
    if left < div(fp(average), fp(2)):
        return replace(state, pp=0, cached=_number(left))
    return replace(state, pp=_number(left))


def convert_pp(state: Budget) -> Budget:
    """把正 PP 加入已有缓存。调用方负责选对阵营。"""
    if fp(state.pp) <= 0:
        return state
    return replace(state, pp=0, cached=_number(fp(state.cached) + fp(state.pp)))


def choose_executor(side0: Budget, side1: Budget, *, last=-1, locked=False, side0_count=0) -> int:
    """无当前执行方的普通轮换分支。locked 为前执行方主力 #177 取整后 > 0。"""
    if last not in (-1, 0, 1):
        raise ValueError("前一执行方应为 -1、0、1")
    if not side0.has_chance:
        return 1 if side1.has_chance else -1
    if not side1.has_chance:
        return 0
    if locked and last != -1:
        return last
    return 0 if side0_count <= 0 else 1


def requests_executor(side: Budget, other: Budget, *, perform_mode: int | None = None) -> bool:
    """AttackStart 是否尝试取得执行权。None 指普通攻击，整数为演出的 GetExecutant。"""
    if perform_mode is None or perform_mode in (1, 2):
        return True
    if perform_mode == 0:
        return False
    if perform_mode == 3:
        return not other.has_pp
    if perform_mode == 4:
        return side.has_pp or side.has_chance
    raise ValueError("未知的演出取权类型")


def in_cooldown(next_unused_turn: int, cd: int, used_turns: Iterable[int]) -> bool:
    """传入当前招式生效范围内的使用记录，含同组冷却。"""
    latest = max(-999, max(used_turns, default=-999))
    return next_unused_turn - latest <= cd


def combo_index(weights: Iterable[int], draw: int) -> int:
    """对已筛选候选按原顺序定位抽签结果。draw 由外部给定，范围 [0, 总权重)。"""
    weights = tuple(weights)
    if any(type(value) is not int or value <= 0 for value in weights):
        raise ValueError("应先排除无效候选，权重需为正整数")
    if type(draw) is not int or draw < 0:
        raise ValueError("抽签值需为非负整数")
    for index, weight in enumerate(weights):
        if draw < weight:
            return index
        draw -= weight
    raise ValueError("抽签值已超出候选总权重")


def can_support(side: Budget, other: Budget, *, in_battle: bool, active_assistant_full: bool,
                remaining_rounds: int) -> bool:
    """是否出现协助检查的合格成员。成员需在场、非主力、援助值已满。"""
    window = side.has_chance or other.has_chance or side.has_pp or remaining_rounds <= 0
    return in_battle and active_assistant_full and window


def keep_combo(side: Budget, *, support: bool, turn_count: int, next_same_group_perform: bool) -> bool:
    """CheckCombo 事件后是否保留既有执行方。"""
    return side.has_pp or support or turn_count == 0 or next_same_group_perform


def can_end_round(side0: Budget, side1: Budget, *, executor: int, turns_done: bool,
                  waiting=False, special_chapter=False, pending_perform=False, pending_special=False) -> bool:
    """turns_done 包含已越过列表和最后一项已标记结束两种情况。"""
    return (turns_done and executor == -1 and not waiting and not special_chapter
            and not pending_perform and not pending_special and not side0.has_chance and not side1.has_chance)


def focus_recovery(amount: float) -> tuple[float, float]:
    """仅会心额外回复的两份增量，依次为队内索引 1 和 2。"""
    first = div(mul(fp(amount), fp(3)), fp(5))
    return _number(first), _number(fp(amount) - first)


@dataclass(frozen=True)
class Trigger:
    """已登记的演出触发器。填写优先级表匹配后的有效字段。"""
    reg_id: int
    turn: int = 0
    priority: int = 0
    type_priority: int = 0
    must_continue: bool = False
    continuing: bool = False
    round_perform: bool = False
    first_against: bool = False

    def sort_key(self):
        return (not self.continuing, not self.round_perform, not self.first_against,
                -self.type_priority, not self.must_continue, self.turn if self.must_continue else 0,
                -self.priority, self.reg_id)


def ordered_triggers(triggers: Iterable[Trigger], *, next_unused_turn: int) -> list[Trigger]:
    """SortPerformTriggerList 排序并去除过期或失去连续机会的项目。"""
    result = []
    seen_ordinary = False
    for item in sorted(triggers, key=Trigger.sort_key):
        if item.must_continue and item.turn < next_unused_turn:
            continue
        if not item.first_against and not item.round_perform:
            if seen_ordinary and item.must_continue:
                continue
            seen_ordinary = True
        result.append(item)
    return result


def demo() -> dict:
    start = init_round(1, average_pp=5)
    ready = begin_turn(start)
    after = spend_pp(ready, pp_cost(25, 1))
    debt = spend_pp(replace(ready, pp=10), 14)
    return {
        "chapter_id": CHAPTER_ID,
        "round_ap": list(ROUND_AP),
        "opening": start.snapshot(),
        "ready": ready.snapshot(),
        "after_pp_25": after.snapshot(),
        "pp_10_minus_14": debt.snapshot(),
        "next_fill": begin_turn(debt).snapshot(),
        "focus_bonus_20_slots_1_2": list(focus_recovery(20)),
    }
