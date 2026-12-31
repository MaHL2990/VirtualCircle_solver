"""单次出手的四维判定小算例。输入外部抽样值，不生成战斗、动作或随机序列。

依据 2026-12-24 的 VirtualCircle 快照。外部面板顺序一律为破招、格挡、会心、闪避。
内部用 Q32.32 整数，比照 docs/battle-roll.md 的执行顺序和概率单位。
"""
from dataclasses import dataclass

from .battle_fp import MAX_VALUE as _MAX, ONE as _ONE, div as _div, fp as _fp, mul as _mul


PANEL = ("破招", "格挡", "会心", "闪避")
SPECIAL = ("会心", "破招", "闪避", "格挡")  # 也是最高项并列时的优先顺序
IDS = {"普通": 1, "闪避": 2, "格挡": 3, "会心": 4, "破招": 5, "直伤": 6}
# Tables/constant_tbconstant.json，原值保留万分制，供本地快照校对。
CONSTANTS = {
    "RoundTable_ProbabilityK": 2400,
    "RoundTable_SpecialCapPermyriad": 7500,
    "RoundTable_MinimumRetainedPermyriad": 3333,
    "RoundTable_AdvantageWeightPermyriad": 3000,
    "RoundTable_CounterGrowthThreshold": 400,
    "RoundTable_SuppressionSoftnessPermyriad": 5000,
    "RoundTable_SpecialDebtStrengthPermyriad": 5000,
}


def _fraction(name):
    return _div(CONSTANTS["RoundTable_" + name + "Permyriad"], 10000)


_K = CONSTANTS["RoundTable_ProbabilityK"] * _ONE
_THRESHOLD = CONSTANTS["RoundTable_CounterGrowthThreshold"] * _ONE
_CAP = _fraction("SpecialCap")
_FLOOR = _fraction("MinimumRetained")
_ADV = _fraction("AdvantageWeight")
_SOFT = _fraction("SuppressionSoftness")
_STRENGTH = _fraction("SpecialDebtStrength")
_EN6 = _div(1, 1_000_000)


def final_attribute(value, *, add=0, pct=0, final_add=0, final_pct=0,
                    minimum=0, maximum=9_999_999):
    """四维 110/112/114/116 的通用终值，pct 和 final_pct 用比例，例如 10% 写 .10。"""
    lo, hi = _fp(minimum), _fp(maximum)
    if lo > hi:
        raise ValueError("最低属性值不能高于上限")
    first = _mul(_fp(value) + _fp(add), _ONE + _fp(pct))
    raw = _mul(first + _fp(final_add), _ONE + _fp(final_pct))
    return min(hi, max(raw, lo) + _EN6) // _ONE


def _clip(v):
    return min(_ONE, max(0, v))


def _power(c):
    c = max(0, c)
    if c <= _THRESHOLD:
        return c
    factor = _div(c, _THRESHOLD)
    return _MAX if c > _div(_MAX, factor) else _mul(c, factor)


def _effective(x, counter):
    x = max(0, x)
    diff = _power(counter) - x
    if diff <= 0:
        return x
    width = _mul(x, _SOFT)
    # 两种写法在实数相同，但定点舍入位置不同。
    if width == 0:
        suppression = _ONE
    elif diff >= width:
        suppression = _div(_ONE, _ONE + _div(width, diff))
    else:
        t = _div(diff, width)
        suppression = _div(t, _ONE + t)
    return max(_mul(x, _FLOOR), _mul(x, _ONE - _mul(_ONE - _FLOOR, suppression)))


def _prob(x):
    x = max(0, x)
    if x > 2147483647 * _ONE - _K:
        return _div(_ONE, _ONE + _div(_K, x))
    return _div(x, x + _K)


def _biased(weights, labels, highest, advantage):
    total = sum(weights)
    if not total:
        return (0, 0)
    scaled = [_mul(w, _ONE + advantage) if name == highest else w
              for name, w in zip(labels, weights)]
    return tuple(_div(_mul(total, w), sum(scaled)) for w in scaled)


def _groups(attack, defense, debt):
    total = attack + defense
    if total == 0:
        return (_ONE, 0, 0)
    if total > _ONE:
        # 防御式归一化。在当前上限 75% 的表值下不应进入此分支。
        scale = _div(_ONE, total)
        attack = _mul(attack, scale)
        total = _ONE
    special = _clip(total + _mul(_STRENGTH, debt))
    attack = _div(_mul(special, attack), total)
    return (_ONE - special, attack, special - attack)


def _pick(roll, weights):
    """零权重永不入选。分界落入下一区间，1 及以上回退到最后的正权项。"""
    if sum(weights) <= 0:
        return -1
    pos = _mul(max(0, roll), sum(weights))
    last = -1
    for i, weight in enumerate(weights):
        if weight:
            last = i
            if pos < weight:
                return i
            pos -= weight
    return last


def _public(values, labels=SPECIAL):
    return {k: v / _ONE for k, v in zip(labels, values)}


@dataclass(frozen=True)
class _Distribution:
    effective: tuple
    rates: tuple
    base: tuple
    groups: tuple
    split: tuple
    highest: tuple
    advantage: tuple

    def report(self):
        p = {"普通": self.groups[0] / _ONE}
        for group, labels, weights in zip(self.groups[1:], (SPECIAL[:2], SPECIAL[2:]), self.split):
            # 连续均匀抽样下的等效分布，不用于判定边界。两项同为零时按调用端选择第二项。
            first = weights[0] / sum(weights) if sum(weights) else 0
            p[labels[0]] = group / _ONE * first
            p[labels[1]] = group / _ONE * (1 - first)
        return {
            "effective": _public(self.effective),
            "before_cap": _public(self.rates),
            "base": _public(self.base),
            "base_special": sum(self.base) / _ONE,
            "groups": _public(self.groups, ("普通", "特殊攻击", "特殊防守")),
            "special": sum(self.groups[1:]) / _ONE,
            "highest": dict(zip(("攻方", "守方"), self.highest)),
            "advantage": _public(self.advantage, ("攻方", "守方")),
            "second_weights": _public(self.split[0] + self.split[1]),
            "probabilities": p,
        }


def _calculate(attacker, defender, *, debt, rates=None, attacker_weights=(5, 5),
               defender_weights=(5, 5), suppress=()):
    a, b = [dict(zip(PANEL, (final_attribute(v) * _ONE for v in panel), strict=True))
            for panel in (attacker, defender)]
    highest = tuple(max(SPECIAL, key=panel.get) for panel in (a, b))
    raw = (a["会心"], a["破招"], b["闪避"], b["格挡"])
    counters = (b["格挡"], b["闪避"], a["会心"], a["破招"])
    effective = tuple(_effective(v, c) for v, c in zip(raw, counters))
    rates = {} if rates is None else rates
    suppress = set(suppress)
    if not isinstance(rates, dict) or (set(rates) | suppress) - set(SPECIAL):
        raise ValueError("概率修正或屏蔽项应使用会心、破招、闪避、格挡")
    before = []
    for k, value, adjusted in zip(SPECIAL, raw, effective):
        default = _prob(value)
        expression = _clip(_fp(rates[k])) if k in rates else default
        if k in suppress:
            expression = 0
        before.append(_clip(_prob(adjusted) + expression - default))
    base = tuple(before)
    if sum(base) > _CAP:
        scale = _div(_CAP, sum(base))
        base = tuple(_mul(p, scale) for p in base)
    groups = _groups(sum(base[:2]), sum(base[2:]), debt)
    attack_plus, attack_minus = map(_fp, attacker_weights)
    defense_plus, defense_minus = map(_fp, defender_weights)
    advantage = tuple(max(0, _ADV + _div(delta, 100 * _ONE))
                      for delta in (attack_plus - defense_minus, defense_plus - attack_minus))
    split = (_biased(base[:2], SPECIAL[:2], highest[0], advantage[0]),
             _biased(base[2:], SPECIAL[2:], highest[1], advantage[1]))
    return _Distribution(effective, tuple(before), base, groups, split, highest, advantage)


def table(attacker, defender, *, debt=0, rates=None, attacker_weights=(5, 5),
          defender_weights=(5, 5), suppress=()):
    """给定两张最终面板，计算普通圆桌路径的两次抽样权重。无随机副作用。

    rates 是按名称提供的最终表达式概率（0～1），并非加成。省略时用未压制面板换算。
    两方 weights 均为该单位的（优势修正点数，劣势修正点数），5 表示 5 个百分点。
    """
    return _calculate(attacker, defender, debt=_fp(debt), rates=rates,
                      attacker_weights=attacker_weights, defender_weights=defender_weights,
                      suppress=suppress).report()


def resolve(attacker, defender, *, rolls=(), debt=0, reuse=None, override=None, fake=None,
            unavoidable=False, debug=None, after_roll=None, **options):
    """复算一次结果。rolls 传入首抽、次抽样本，普通结果只消费首抽。

    reuse 表示外层已经决定复用，override、fake、debug、after_roll 仅在相应分支确实
    生效时传入结果名称。after_roll 表示测试会话的事后替换，不回溯改变已更新的偏差。
    """
    value = _fp(debt)

    def result(name, route, count=0):
        if name not in IDS:
            raise ValueError(f"未识别的结果 {name}")
        # 仅列本次调用中表达式的成功标志和申请消耗的编号。库存及失败计数由外层维护。
        flags = {k: k == name for k in SPECIAL} if route in ("table", "after_roll", "debug") else {}
        requested = {} if route in ("reuse", "override", "fake") else {"攻方": [9, 7], "守方": [10, 8]}
        return {"result": name, "id": IDS[name], "route": route,
                "debt": value / _ONE, "debt_raw": value, "rolls_used": count,
                "expression_results": flags, "token_requests": requested}

    for route, outcome in (("reuse", reuse), ("override", override), ("fake", fake),
                           ("direct", "直伤" if unavoidable else None), ("debug", debug)):
        if outcome is not None:
            return result(outcome, route)

    dist = _calculate(attacker, defender, debt=value, **options)
    samples = iter(rolls)

    def draw(weights):
        try:
            return _pick(_fp(next(samples)), weights)
        except StopIteration as exc:
            raise ValueError("缺少实际判定使用的抽样值") from exc

    group = draw(dist.groups)
    value += sum(dist.base) - (_ONE if group != 0 else 0)
    outcome = "普通"
    if group:
        index = 0 if draw(dist.split[group - 1]) == 0 else 1
        outcome = SPECIAL[2 * (group - 1) + index]
    record = result(after_roll if after_roll is not None else outcome,
                    "table" if after_roll is None else "after_roll", 1 + int(group != 0))
    record["drawn"] = outcome
    return record


def demo():
    """无外部文件即可复核的样本，含首抽普通和特殊之后的下一次特殊总权重。"""
    same = [400] * 4
    normal = resolve(same, same, rolls=[0.1])
    special = resolve(same, same, rolls=[0.6, 0.2])
    return {
        "equal_400": table(same, same),
        "after_hit": {**normal, "next_special": table(same, same, debt=normal["debt"])["special"]},
        "after_special": {**special, "next_special": table(same, same, debt=special["debt"])["special"]},
        "asymmetric": table([400, 300, 400, 300], [400, 800, 400, 400]),
        "forced": resolve(same, same, override="格挡", unavoidable=True, debt=normal["debt"]),
    }


if __name__ == "__main__":
    import json
    print(json.dumps(demo(), ensure_ascii=False, indent=2))
