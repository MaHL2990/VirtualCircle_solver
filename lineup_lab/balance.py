"""Player availability and reviewed balance changes over the 12/24 source.

Keep the local research database immutable. Key changes by growth ID, since
different ranks can share a passive ID and the same parameter name can mean
different things on other skills.
"""
from copy import deepcopy


UNAVAILABLE = {90019001}
UNAVAILABLE_TOKENS = {19001, 19002}
BASE_SNAPSHOT = "9eef54ddf89da4c39c5f11dbf9bbcc23d39d3070caf15766d2d46e1f3426cd4b"
BASE_VERSION = "ff806607f530856863a7b5bfbad74d6adb7b80c468c1d06725a00c816b9ae2e0"
LABEL = "虚环 2026-12-29 · 含屠龙单段调整"


def apply_notices(entries):
    """Apply both notices and the subsequent one-hit correction.

    Return only the old argument lists needed to validate a legacy player
    file. No disabled character data is included in the migration table.
    """
    by_id = {g["id"] - 990000000: g for e in entries for g in e["growth"]}
    previous = {}

    def args(i):
        g = by_id[i]
        if g["id"] not in previous:
            previous[g["id"]] = deepcopy(g["args"])
        return g["args"]

    def change(i, old_key, value, name, **extra):
        item = next(a for a in args(i) if a["key"] == old_key)
        item.update(name=name, value=value, **extra)

    # 12/27 and follow-up. The old hit IDs describe mutually exclusive
    # animations. The notice confirms one hit but supplies no new damage ID.
    # Use each rank's own multiplier as the only hit. The link divisor uses
    # percent units. Neither multiplier changes the extra damage per stone.
    for i in (11025, 11031):
        change(i, "fpAoyiRate", 9.5, "单段基础伤害倍率", singleHit=True)
        change(i, "fpManaBasePct", 950, "连携计算基准（%）")
    hits = args(11025)
    hits[:] = [a for a in hits if not a.get("damage")]

    # Give changed mechanics new keys so legacy percentages cannot become
    # flat points or healing amounts during import.
    change(9021, "fpGuardAddPct", 250, "菲柱喵 · 固定格挡变化（点）",
           key="nPillarBlock", integer=True)
    change(9021, "fpGuardReducePct", -25, "玉玉喵 · 固定格挡变化（点）",
           key="nGloomBlock", integer=True)
    for i in (9027, 9032):
        change(i, "fpGuardAddMaxRatio", 0.08, "恢复自身最大抗压的比例",
               key="fpGuardHealRatio", ratio=True)
    for i in (9005, 9011):
        change(i, "fpGainCnt", 1 if i == 9005 else 2, "连携攻击恢复行动值")
        change(i, "fpAtkAddStkRatio", 0.3, "解封后攻击力加成", ratio=True)
        change(i, "fpBaseHealRatio", 0.3, "解封后最大抗压加成", ratio=True)

    # 12/29. The higher award replaces the normal one on the upgraded branch.
    for i in (8007, 8012):
        change(i, "fpGainCnt", 2, "释放时获得圣衣层数")
    normal = args(8007)
    normal[:] = [a for a in normal if a["key"] != "fpExtraGainCnt"]
    change(8012, "fpExtraGainCnt", 3, "格挡最高时共获得圣衣层数")
    for i in (8025, 8031):
        change(i, "fpThCnt", 5, "队伍闪耀层数门槛")
    change(13001, "CrushAdd", 0.004, "每层豹击率 · 全队增伤", ratio=True)
    for i in (13003, 13009):
        change(i, "MissCount", 5, "累计未命中次数")
    # State 1 used to exist only in the token table. Expose it separately
    # from the trigger's GuardPct and from the ordinary damage bonus.
    args(13012).append(dict(key="fpLeopardReduction", name="每层豹击率 · 释放后全队减伤",
                            value=0.004, integer=False, ratio=True))
    for i in (13027, 13032):
        change(i, "fpThCnt", 6, "我方 1 号位豹复心层数门槛")
    change(13027, "damage.900138024", 2, "海豹信仰 · 基础伤害倍率")
    return previous


def token_changes(entries):
    """Token state defaults must match the editable player catalog."""
    args = {g["id"] - 990000000: {a["key"]: a["value"] for a in g.get("args", [])}
            for e in entries for g in e["growth"]}
    return {
        (13001, 0): (25, args[13001]["CrushAdd"]),
        (13001, 1): (20, args[13012]["fpLeopardReduction"]),
        (9002, 0): (2, args[9021]["nPillarBlock"]),
        (9003, 0): (2, args[9021]["nGloomBlock"]),
    }


def prepare_lab_view(ui):
    """Adapt the offline lab's name/value pairs after the raw database is saved."""
    ui["entries"] = [e for e in ui["entries"] if e["id"] not in UNAVAILABLE]
    ui["tokens"] = [t for t in ui["tokens"] if t["Type"] not in UNAVAILABLE_TOKENS]
    if ui["version"] != BASE_SNAPSHOT:
        return
    ui["label"] = LABEL
    for e in ui["entries"]:
        if e["id"] == 90009001 and e["style"] != 1:
            e["tokens"] = [t for t in e["tokens"] if t not in (9002, 9003)]
        for g in e["growth"]:
            if "args" in g:
                g["args"] = [dict(key=k, value=v) for k, v in g["args"]]
                # The research source doesn't include the action damage table.
                if g["id"] == 990013027:
                    g["args"].append(dict(key="damage.900138024"))
    apply_notices(ui["entries"])
    changes = token_changes(ui["entries"])
    for t in ui["tokens"]:
        change = changes.get((t["Type"], t["State"]))
        if change:
            t["num"] = [dict(Type=change[0], Value=change[1])]
    for e in ui["entries"]:
        for g in e["growth"]:
            if "args" in g:
                g["args"] = [[a["key"], a["value"]] for a in g["args"]]
