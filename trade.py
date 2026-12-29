"""本轮商店的购买、回收和独立结算。同一张持卡不能同时上场和回收。"""

from collections import Counter

from card_db import active_library

# 索引使用卡库原生品质上限，手动修改持卡的星数上限不影响单价。
PRICES = {"15": 60, "20": 120, "25": 360, "30": 1000}
SELL_PRICE = 30


def rarity_cap(code):
    card = active_library.get().variants[code]
    return card.get("rarityCap", card["cap"])


def validate_trade(d):
    pt = d.get("pt", 0)
    if type(pt) is not int or not 0 <= pt <= 9_999_999:
        raise ValueError("可用 PT 须为 0 到 9999999 的整数")
    if type(d.get("allowSell", False)) is not bool:
        raise ValueError("请检查是否允许卖出持卡")
    prices = d.get("prices", {})
    if not isinstance(prices, dict) or not all(
        k in PRICES and type(p) is int and 1 <= p <= 99999 for k, p in prices.items()
    ):
        raise ValueError("价格须为 1 到 99999 的整数，请核对四种品质")
    shop = d.get("shop", {})
    if not isinstance(shop, dict) or not all(
        code in active_library.get().variants and type(n) is int and 1 <= n <= 32
        and str(rarity_cap(code)) in PRICES for code, n in shop.items()
    ):
        raise ValueError("请检查商店卡名、品质和可买数量（每种 1 至 32 张）")


def price(d, code):
    key = str(rarity_cap(code))
    return d.get("prices", {}).get(key, PRICES[key])


def spending_limit(d):
    """不考虑上场占用时，玩家最多能动用的 PT。"""
    pt = d.get("pt", 0)
    if d.get("allowSell"):
        pt += SELL_PRICE * sum(n for n, _ in d["stock"].values())
    return pt


def star_cap(stock, code):
    """库存有同名其他等级时，商店新副本沿用该卡的手动上限。"""
    if code in stock:
        return stock[code][1]
    variants = active_library.get().variants
    card = variants[code]
    return next((cap for k, (_, cap) in stock.items() if variants[k]["id"] == card["id"]), card["cap"])


def available_stock(d):
    """建模和上界用的候选池。只排除单独买也买不起的副本，组合预算在模型里约束。"""
    if not d.get("shop"):
        return d["stock"]
    pool = d["stock"].copy()
    limit = spending_limit(d)
    for code, n in d["shop"].items():
        held = pool.get(code, (0,))[0]
        # 买同一等级的额外副本，必须先用尽该等级持卡。
        cash = limit - (held * SELL_PRICE if d.get("allowSell") else 0)
        extra = min(n, cash // price(d, code), 32 - held)
        if extra:
            pool[code] = [held + extra, star_cap(d["stock"], code)]
    return pool


def affordable_order(d, names):
    """按试摆顺序保留能负担的卡，每使用一张持卡就少一份潜在回收收入。"""
    funds = spending_limit(d)
    sale = SELL_PRICE if d.get("allowSell") else 0
    used = Counter()
    for code in names:
        charge = sale if used[code] < d["stock"].get(code, (0,))[0] else price(d, code)
        if charge <= funds:
            used[code] += 1
            funds -= charge
            yield code


def settle(d, used):
    """独立从最终上场数量反推买入量，只回收补足差额所需的最少张数。"""
    held = d["stock"]
    pt = d.get("pt", 0)
    buy, sell = {}, {}
    for code, n in used.items():
        need = n - held.get(code, (0,))[0]
        if need > d["shop"].get(code, 0):
            raise ValueError("超出持卡和商店可买数量")
        if need > 0:
            buy[code] = need
    cost = sum(price(d, k) * n for k, n in buy.items())
    missing = max(0, cost - pt)
    count = (missing + SELL_PRICE - 1) // SELL_PRICE
    if count and d.get("allowSell"):
        # 同价回收时先卖低品质、同品质低等级的闲卡，最后按稳定 ID 排序。
        def priority(k):
            card = active_library.get().variants[k]
            return rarity_cap(k), card["level"], card["id"]

        for code in sorted(held, key=priority):
            n = min(count, held[code][0] - used.get(code, 0))
            if n > 0:
                sell[code] = n
                count -= n
                if not count:
                    break
    if count:
        raise ValueError("PT 不足，无法完成该摆法的交易")
    earned = sum(sell.values()) * SELL_PRICE
    return dict(pt=pt, buy=buy, sell=sell, cost=cost, earned=earned, balance=pt + earned - cost)


def trade_rank(result):
    """战力、星数及解锁相同时，优先少花 PT，再尽量少损失稀有卡。"""
    trade = result.get("trade")
    if not trade:
        return 0, 0
    loss = sum((rarity_cap(k) - 15) // 5 * n for k, n in trade["sell"].items())
    return -trade["cost"], -loss


def constrain_trade(model, d, counts):
    """按上场量精确计算买入数。所有闲置持卡等价，预算约束只需其总数。"""
    if not d.get("shop"):
        return 0, 0
    purchases = {}
    for code, qty in d["shop"].items():
        if code not in counts:
            continue
        owned = d["stock"].get(code, (0,))[0]
        if not owned:
            purchases[code] = counts[code]
        else:
            bought = model.new_int_var(0, qty, "")
            model.add_max_equality(bought, [0, counts[code] - owned])
            purchases[code] = bought
    if not purchases:
        return 0, 0
    cost = sum(price(d, k) * n for k, n in purchases.items())
    # 只计入原持卡中未上场的部分。新买的卡不能回收套现。
    used_owned = sum(counts.values()) - sum(purchases.values())
    committed = SELL_PRICE * used_owned if d.get("allowSell") else 0
    model.add(cost + committed <= spending_limit(d))
    if not d.get("allowSell"):
        return cost, cost

    # 按品质从低到高回收。各档剩余缺口分别等于至少要卖的蓝及以上、
    # 紫及以上、黄卡张数的下界。第二阶段最小化时各下界恰好取到。
    owned = sum(qty for qty, _ in d["stock"].values())
    rare = []
    for cap in (15, 20, 25):
        spare = sum(qty - counts[k] + purchases.get(k, 0)
                    for k, (qty, _) in d["stock"].items() if rarity_cap(k) <= cap)
        higher = model.new_int_var(0, owned, "")
        model.add(SELL_PRICE * (spare + higher) >= cost - d.get("pt", 0))
        rare.append(higher)
    return cost, cost * (3 * owned + 1) + sum(rare)
