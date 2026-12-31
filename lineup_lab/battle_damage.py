"""单段命中与同接、抗压的离线复算。依据和输入约定见 docs/battle-damage.md。

公开输入为常规数值，百分比 25% 用 0.25。内部 Q32.32，输出供审阅。
不采样命中，不推断未给定的状态、技能次数或后续动作。
"""

from dataclasses import dataclass
from typing import Mapping, Sequence

from .battle_fp import ONE, div, fp, mul

RESULTS = {"普通": 1, "闪避": 2, "格挡": 3, "会心": 4, "破招": 5, "直伤": 6}
LIMIT = 9_999_999 * ONE  # numeric_tbnumeric 31、32 的默认上限


def opening_hp(team_bonus: int, fans: int, enemy_fans: int | None = None) -> int:
    """初始同接上限（未叠其他修饰）。无对手粉丝数时，原样使用队伍加值。"""
    base = 300 + team_bonus
    if enemy_fans is None:
        return base
    own, other = (min(5_000_000, max(0, f)) for f in (fans, enemy_fans))
    gap = div(abs(own - other), own + other + 2000)
    adjust = div(gap + 2 * mul(mul(gap, gap), gap), fp(9))
    scaled = mul(fp(base), ONE + (adjust if own >= other else -adjust))
    return (scaled + ONE // 2) // ONE


def final_value(base, *, add=0, pct=0, final_add=0, final_pct=0, lower=0, upper=9_999_999):
    """NumericInfo 常规终值。用于攻击、每段系数等，不含四维专用取整。"""
    n = mul(fp(base) + fp(add), ONE + fp(pct))
    n = mul(n + fp(final_add), ONE + fp(final_pct))
    return min(fp(upper), max(fp(lower), n)) / ONE


def per_hit(rows, damage_id: int, style: int, *, config_id=None):
    """只解析调用方提供的伤害表，不将 12/24 的旧伤害段冒充新公告值。"""
    if damage_id == -1:
        raise ValueError("伤害编号 -1 不写入新倍率，需要上一刻的数值 34")
    if damage_id == 0:
        if not config_id:
            raise ValueError("伤害编号 0 需要单位 ConfigId")
        damage_id = config_id
    options = {r["Style"]: r for r in rows if r["Id"] == damage_id}
    row = options.get(style, options.get(0))
    if row is None:
        raise ValueError(f"没有伤害配置 {damage_id}/{style}，不能推断新倍率")
    if row["DmgCnt"] <= 0:
        raise ValueError("零段占位不可作为有效命中")
    return div(fp(row["Damage"]), fp(row["DmgCnt"])) / ONE


@dataclass(frozen=True)
class Recipient:
    """当前抗压、分摊权重、锁定保留量。reserve=None 表示无角色锁。"""
    guard: float
    weight: float = 1
    reserve: float | None = None

    def __post_init__(self):
        if fp(self.guard) < 0 or fp(self.weight) <= 0:
            raise ValueError("当前抗压应非负，分摊权重应为正")
        if self.reserve is not None and fp(self.reserve) < 0:
            raise ValueError("锁定保留量应非负")


def _shares(target, others):
    """按已合并且存在的角色依次复算两轮归一化。"""
    members = [target, *others]
    total = sum(fp(t.weight) for t in members)
    parts = [(t, div(fp(t.weight), total)) for t in members if t.guard > 0]
    if len(parts) <= 1:
        return [(target, ONE)]
    if target.guard == 0:
        raise ValueError("原受击者为零抗压且有多名分摊者，需核验战斗现场")
    weight = sum(w for _, w in parts)
    return [(t, div(w, weight)) for t, w in parts]


def _settle_guard(t, damage, overflow, direct):
    cur = fp(t.guard)
    locked = t.reserve is not None and cur > 0
    available = max(0, cur - fp(t.reserve or 0))
    taken = min(available, max(0, damage))
    # 角色锁生效且结算前仍有抗压时，不向队伍转移其溢出。
    hp = direct + (0 if locked else overflow)
    return taken, hp


def _attack(a, other, team_bonus, result, main, other_main, chase, reduction_cap):
    """Formula.AttackDamage。a 与 other 都是已生效的数值编号到终值的映射。"""
    defense = fp(other.get(161 if other_main else 230, 0))
    if reduction_cap is None:
        if defense:
            raise ValueError("减伤上限待核。有百分比减伤时须显式给定 reduction_cap 假设")
    else:
        cap = fp(reduction_cap)
        if not 0 <= cap <= ONE:
            raise ValueError("假设的减伤上限应在 0 到 1 之间")
        defense = min(defense, cap)
    increase = fp(a.get(27, 0)) + fp(team_bonus) - defense
    factor = max(0, ONE + increase + fp(a.get(102 if main else 103, 0)))
    subtotal = mul(mul(fp(a[9]), fp(a[34])), factor)
    subtotal += fp(a.get(163, 0)) - fp(other.get(162, 0))
    bonus = a.get(231, 0) if result == "会心" else a.get(232, 0) if result == "破招" else 0
    raw = mul(subtotal, ONE + fp(bonus))
    if chase:
        raw = mul(raw, ONE + fp(a.get(233, 0)))
    return raw


def single_hit(attacker: Mapping[int, float], target: Recipient, hp: float, *,
               result="普通", other: Mapping[int, float] | None = None, team_bonus=0,
               main=True, other_main=True, chase=False, reduction_cap=None,
               main_hp_reduction=None, shares: Sequence[Recipient] = (), self_multi=1,
               script_guard_lock=False, script_hp_lock=False, hp_reserve=0,
               pre_guard=None, pre_hp=None, execute=None):
    """常规碰撞一次。pre_guard/pre_hp 是 PreDamage 后实测的 32/31 终值，可分别覆盖。

    execute=(最大同接, 阈值比例, 斩杀伤害) 只在已启用的斩杀分支传入。
    其他可选字段及默认值的适用范围见文档。输出将回调面板和实际扣量分开。
    """
    if result not in RESULTS:
        raise ValueError("不支持该命中判定")
    current = fp(hp)
    reserve = max(fp(hp_reserve), ONE if script_hp_lock else 0)
    if current < 0 or fp(hp_reserve) < 0 or fp(self_multi) < 0:
        raise ValueError("同接、保留值和分摊自乘系数应非负")
    available = max(0, current - reserve)
    other = other or {}
    a = attacker

    def report(path, raw, guard_in, direct_in, guard_event, hp_event, paid, total, leech=0):
        deducted = min(available, max(0, total))
        return dict(result=result, path=path, formula=raw / ONE,
                    guard_input=guard_in / ONE, hp_input=direct_in / ONE,
                    event_guard=guard_event / ONE, event_hp=hp_event / ONE,
                    guard_loss=[v / ONE for v in paid], hp_request=total / ONE,
                    hp_loss=deducted / ONE, remaining_hp=(current - deducted) / ONE,
                    guard_heal_request=mul(guard_event, leech) / ONE,
                    hp_heal_request=mul(hp_event, leech) / ONE)

    if result == "闪避":
        return report("dodge", 0, 0, 0, 0, 0, [0], 0)
    raw = _attack(a, other, team_bonus, result, main, other_main, chase, reduction_cap)
    guard_in = 0 if result == "格挡" else raw
    ratio = a.get(234, 0.5) if result == "破招" else a.get(122, 0)
    direct_in = mul(fp(ratio), guard_in)
    if execute is not None:
        maximum, line, amount = map(fp, execute)
        if maximum > 0 and current > 0 and div(current, maximum) <= line:
            return report("execute", raw, guard_in, direct_in, 0, amount, [0], amount)

    # 同接减伤总是读取防守方当前主战，必要时由调用者单独提供。
    if main_hp_reduction is None:
        if not other_main:
            raise ValueError("对方数值取后台时还需提供主战的 main_hp_reduction")
        main_hp_reduction = other.get(260, 0)
    keep = ONE - min(ONE, max(0, fp(main_hp_reduction)))
    guard_factor, hp_factor = ONE + fp(a.get(30, 0)), ONE + fp(a.get(29, 0))
    parts = _shares(target, shares)
    incoming = guard_in
    if len(parts) > 1:
        incoming = mul(incoming, mul(parts[0][1], fp(self_multi)))
    guard = mul(incoming, guard_factor)
    limit = fp(target.guard)
    first_overflow = max(0, guard - limit)
    guard = min(guard, limit)

    def hp_scale(value):
        n = mul(value, hp_factor)
        return mul(n, keep) if n > 0 else n

    direct = hp_scale(direct_in)
    hp_event = hp_scale(direct_in + first_overflow)
    # 31/32 的默认修饰为空。存在技能回调时可传入两项实测终值。
    guard = min(LIMIT, max(0, guard if pre_guard is None else fp(pre_guard)))
    hp_event = min(LIMIT, max(0, hp_event if pre_hp is None else fp(pre_hp)))
    hp_event += mul(max(0, guard - limit), keep)
    guard = min(guard, limit)
    if script_guard_lock:
        guard = min(guard, limit - ONE)
    kept_direct = min(hp_event, max(0, direct))
    taken, request = _settle_guard(target, guard, hp_event - kept_direct, kept_direct)
    paid = [taken]
    for member, weight in parts[1:]:
        hit = mul(mul(guard_in, weight), guard_factor)
        overflow = mul(max(0, hit - fp(member.guard)), keep)
        taken, extra = _settle_guard(member, hit, overflow, 0)
        request += extra
        paid.append(taken)
    return report("deal", raw, guard_in, direct_in, guard, hp_event, paid, request, fp(a.get(28, 0)))


def demo():
    """可手算的七海普攻输入。除表内 1.25、破招 0.5 外均为演算条件。"""
    a, target, other = {9: 80, 34: 1.25, 231: 0.5}, Recipient(60), {260: 0.25}
    cases = [single_hit(a, target, 1000, result=k, other=other) for k in RESULTS]
    return dict(damage_id=90004001, attacker=a, guard=target.guard, hp=1000, other=other, cases=cases)


if __name__ == "__main__":
    import json
    print(json.dumps(demo(), ensure_ascii=False, indent=2))
