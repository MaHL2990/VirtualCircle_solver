"""按原坐标核对实机星数，不重新排布，不改变库存、商店或开格状态。"""

from collections import Counter

from rules import BLOCK, LABEL, MAX_LINEUP, check, score, using_library, validate
from trade import star_cap


def review_board(payload):
    check(isinstance(payload, dict) and isinstance(payload.get("game"), dict), "缺少对局数据")
    d = payload["game"]
    with using_library(d) as library:
        return _review(d, payload, library.variants)


def _review(d, payload, variants):
    def integer(n, limit):
        return type(n) is int and 0 <= n <= limit

    team, cards = payload.get("units"), payload.get("cards")
    check(isinstance(team, list) and 1 <= len(team) <= MAX_LINEUP, f"请设置 1～{MAX_LINEUP} 台机体的位置")
    check(isinstance(cards, list) and len(cards) <= 32, "最多可放 32 张心得卡")
    check(isinstance(d.get("people"), list) and all(isinstance(a, dict) for a in d["people"]),
          "请先填写候选机体属性")
    # 实盘可以不符合寻优时设定的目标、技能、必激活和购买限制。
    game = dict(d, count=len(team), required=[], mode="star", budget=0, shop={}, strategy={},
                people=[dict(a, highest="") for a in d["people"]])
    check(isinstance(game.get("stock"), dict), "库存无效")
    validate(game)
    units, occupied = {}, set()
    for unit in team:
        check(isinstance(unit, dict), "机体位置格式无效")
        i, p = unit.get("index"), unit.get("pos")
        check(integer(i, len(game["people"]) - 1), "请选择对应的候选机体，缺少时先回主页添加")
        check(i not in units, "同一候选机体不能重复上阵")
        check(integer(p, 35) and p in BLOCK, "机体左上角必须在 A1 到 E5 范围内")
        check(not occupied.intersection(BLOCK[p]), "机体位置重叠，请检查 " + LABEL[p])
        units[i] = p
        occupied.update(BLOCK[p])

    placed, actual = {}, {}
    for card in cards:
        check(isinstance(card, dict) and integer(card.get("pos"), 35), "卡牌位置无效")
        p, code = card["pos"], card.get("code")
        check(p not in occupied, LABEL[p] + " 重复占用，请检查机体或卡牌位置")
        check(isinstance(code, str) and code in variants, LABEL[p] + " 请选择有效卡名和等级")
        stars = card.get("actual")
        check(stars is None or integer(stars, 99), LABEL[p] + " 实机星数应为 0～99 的整数")
        actual[p] = stars
        placed[p] = code
        occupied.add(p)
    check(not any(game["grid"][p] == "X" for p in occupied), "禁用格上有机体或卡牌，请调整位置或格子")
    # 手工复盘与推荐方案允许包含尚未购买的卡片和未解锁的格子，逐卡沿用手调上限。
    game["stock"] = {code: [n, star_cap(d["stock"], code)] for code, n in Counter(placed.values()).items()}
    game["grid"] = "".join({"L": "O", "S": "T"}.get(s, s) if i in occupied else s
                           for i, s in enumerate(game["grid"]))
    result = score(game, units, placed, [])
    for p, row in result["cards"].items():
        value = actual[p]
        row.update(actual=value, delta=None if value is None else row["star"] - value,
                   cap=game["stock"][row["code"]][1])
    total = payload.get("actualTotal")
    check(total is None or integer(total, 9999), "游戏总星应为 0～9999 的整数")
    subtotal = None if None in actual.values() else sum(actual.values()) + 3 * len(team)
    target = total if total is not None else subtotal
    result.update(actualTotal=target, observedSum=subtotal,
                  delta=None if target is None else result["total"] - target)
    return result
