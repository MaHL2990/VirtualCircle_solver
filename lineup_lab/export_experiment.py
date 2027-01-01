"""Generate the read-only numeric catalog used by the experiment editor.

Run after build.py on the same local MasterData. No graph or source text is
copied to the browser. A short label describes each parameter, while its exact
source key is kept for version comparisons.
"""
import argparse
from collections import Counter, defaultdict
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3

if __package__:
    from . import balance
else:
    import balance


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MASTER = ROOT / "local/battle-audit/MasterData"
DEFAULT_DB = ROOT / "local/lineup-lab"
OUTPUT = ROOT / "static/role-values.js"
STATS = {1: "闪避", 2: "格挡", 3: "会心", 4: "破招", 5: "攻击", 7: "抗压"}

# Glosses are intentionally conservative. E.g. percent, fraction and flat
# values coexist in the same game tables, sometimes under the very same key.
LABELS = {
    "nSmallStarInitCnt": "初始星星层数", "fpHitAmount": "每层属性值",
    "fpUpState": "升级状态", "fpBaseCounterRate": "基础反击概率",
    "fpExtraCounterRate": "额外反击概率", "fpThCnt": "数量门槛", "nThCnt": "数量门槛",
    "nCostCnt": "消耗数量", "fpCostCnt": "消耗数量", "bState": "状态开关",
    "fpManaBonusMul": "连携加成倍率", "fpManaBasePct": "连携基础百分数",
    "fpDmgTeamChance": "转伤概率", "fpDmgSelfRatio": "自身转伤比例",
    "fpDmgEnemyRatio": "对方伤害比例", "nGainCnt": "获得数量", "nHitCnt": "命中次数",
    "fpGateState": "触发状态", "nBaseCostCnt": "基础消耗", "nLvUpCostCnt": "升级消耗",
    "fpTriggerChance": "触发概率", "fAgainstBonusRatio": "对抗加成比例",
    "fpExtraTriggerRate": "额外触发概率", "nWinLimit": "获胜次数上限",
    "fpRefundChance": "返还概率", "fpBlockStarPerAP": "每点行动值获得星数",
    "fpAtkAddPerStarRat": "每星攻击加成", "fpBlkStarTotalCnt": "黑星总数",
    "fpGainRatio": "获取比例", "fpFollowupChance": "追击概率", "fpGainCnt": "获得数量",
    "fpDmgAddRatio": "伤害加成比例", "fpTriggerCnt": "触发次数",
    "fpBlkStarExtThCnt": "黑星额外门槛", "bEnemyBreakState": "对方破防状态",
    "fpBlackStarCostLimit": "黑星消耗上限", "fpExtAtkSegGainCnt": "追加攻击段数",
    "fpHealPerStarRatio": "每星回复比例", "fpBaseTriggerRate": "基础触发概率",
    "fpGuardLossTrgRat": "抗压损失门槛", "fpGLBaseRatio": "基础损失比例",
    "fpBlockAddRatio": "格挡加成比例", "fpGLAddRatio": "额外损失比例",
    "fpAoyiUpState": "奥义升级状态", "fpCounterChance": "反击概率",
    "fpCrushValAdd": "破招增量", "fpGuardHealRatio": "抗压回复比例",
    "fpBaseHealRatio": "基础回复比例", "fpSelfGainAmount": "自身获得数值",
    "fpSelfGLBaseRatio": "自身基础损失比例", "fpSelfGLAddRatio": "自身额外损失比例",
    "fpTokenCnt": "状态层数", "QH_Counter": "反击参数", "QH_Follow": "追击参数",
    "fpState": "状态值", "NewValue": "预留参数", "nUnusedTokenCnt": "未消耗层数",
    "fpGuardAddRatio": "抗压加成比例", "fpGuardHealMul": "抗压回复倍率",
    "fpGuardHitAddPercent": "受击抗压加成", "fpTriggerRatio": "触发比例",
    "fpAtkAddStkRatio": "每层攻击加成", "fpDmgReduceRatio": "伤害减免比例",
    "fpBrChGainCnt": "破防获得数量", "fpBiteAtkOffset": "攻击偏移",
    "fpUnusedTokenAmt": "未消耗层数", "fpMaxRedMaxRatio": "上限降低比例",
    "fpMaxRedMaxAmount": "上限降低数值", "fpMaxReductionCap": "最大降幅",
    "fpSecondThCnt": "第二档门槛", "fpBaseState": "基础状态", "fpThRatio": "比例门槛",
    "fpManaReduceRatio": "连携降低比例", "fpManaPercentRatio": "连携比例",
    "fpGuardMaxRatio": "抗压上限比例", "fpSecGuardMaxRatio": "第二档抗压上限比例",
    "fpTerGuardMaxRatio": "第三档抗压上限比例", "fpDodgeMultiplier": "闪避倍率",
    "fpManaRedMaxRatio": "连携最大降幅", "fpManaMaxRatio": "连携上限比例",
    "fpManaMaxRedRatio": "连携上限降幅", "EvadePerStack": "每档闪避次数",
    "TokenGain": "获得层数", "BlockPerStack": "每档格挡次数", "EvadeCntZero": "闪避计数初值",
    "RandRate": "随机概率", "DamageDown": "减伤比例", "MaxHurt": "受击上限",
    "TokenUse": "使用层数", "TokenAdd": "增加层数", "TokenUseCost": "消耗层数",
    "fpGainAmount": "获得数值", "InitialTokenAdd": "初始增加层数", "TokenDelta": "层数变化",
    "nBattleTriggerLimitCnt": "每场触发上限", "ExitTokenAdd": "退出时增加层数",
    "ExtraAoyiRate": "追加奥义概率", "ChargeNeed": "充能需求", "SplashPct": "溅射百分数",
    "HpPct": "生命百分数", "HpPctPerToken": "每层生命百分数", "extraPer": "额外百分数",
    "fpSoloDmgBonus": "单人伤害加成", "ManaGetDown": "连携获取降幅",
    "nSwapTriggerLimitCnt": "切换触发上限", "fpDmgAdd": "伤害加成", "nLinkLimit": "连携次数上限",
    "fpGainPerCnt": "每次获得数量", "fpTeamBaseAmount": "全队基础数值",
    "nTriggerCnt": "触发次数", "fpFollowupGateSt": "追击触发状态",
    "fpBreakGateState": "破招触发状态", "fpCritGateState": "会心触发状态",
    "fpBreakGainCnt": "破招增加量", "fpCritGainCnt": "会心增加量",
    "fpExtraThCnt": "额外门槛", "CrushOK": "破招状态", "fpCalcMultiplier": "计算倍率",
    "fpSelfBaseAmount": "自身基础数值", "fpBaseGateState": "基础触发状态",
    "fpHealPercentRatio": "回复比例", "fpTeamGateState": "全队触发状态",
    "fpSelfHealPerRatio": "自身每层回复比例", "fpTeamHealPerRatio": "队伍每层回复比例",
    "fpSelfGainRatio": "自身获得比例", "fpGuardLossStepPct": "每档抗压损失百分数",
    "fpDodgePerStep": "每档闪避增量", "fpDodgeBasePerStack": "每层基础闪避",
    "fpDmgHealRatio": "伤害回复比例", "nExitGainCnt": "退场获得数量",
    "fpDmgTransferRatio": "伤害转移比例", "fpDmgMultiplier": "伤害倍率",
    "fpDmgTransferUpSt": "转伤升级状态", "fpDmgTransferUpMul": "升级转伤倍率",
    "fpDmgTransferUpRat": "升级转伤比例", "fpDashChance": "冲刺概率",
    "fpGuardRecRatio": "抗压回复比例", "fpDashUpState": "冲刺升级状态",
    "fpGuardRecUpRatio": "升级抗压回复比例", "fpDashDmgUpRatio": "升级冲刺增伤比例",
    "fpTeamHpEmptyTh": "队伍生命耗尽门槛", "fpAtkUpState": "攻击升级状态",
    "fpHitCount": "命中次数", "nTriggerLimit": "触发上限", "fpHealDamageRatio": "伤害转治疗比例",
    "SupportType": "援护类型", "fpAttrTransferRat": "属性转移比例",
    "fpDmgPerSoulRatio": "每层刃魂增伤", "fpSoulUpState": "刃魂升级状态",
    "fpSoulDodgePerCnt": "每层刃魂闪避", "fpSoulCritPerCnt": "每层刃魂会心",
    "fpSoulCtrChance": "刃魂反击概率", "fpSoulCounterUpTh": "强化反击门槛",
    "fpSoulGainPerCnt": "每次获得刃魂", "fpSoulDoubleEnSt": "刃魂翻倍状态",
    "fpQTEAoyi": "对抗奥义参数", "fpMinApGain": "最低行动值收益",
    "fpSoulAtkThCnt": "刃魂攻击门槛", "fpFollowupEnState": "追击启用状态",
    "fpFollowupCritAdd": "追击会心加成", "fpAtkGainMul": "攻击收益倍率",
    "fpSoulAtkGainTh": "刃魂攻击收益门槛", "fpSoulComboThCnt": "连击刃魂门槛",
    "fpComboUpState": "连击升级状态", "fpQteWinState": "对抗获胜状态",
    "fpQteSoulGainCnt": "对抗获得刃魂", "fpNormSoulGainCnt": "常态获得刃魂",
    "nHolyClothInitCnt": "初始层数", "fpHolyClothUseCnt": "消耗层数",
    "fpDALTokenValue": "状态数值", "fpDALTokenExtValue": "状态额外数值",
    "fpManaAddValue": "连携增量", "fpHolyClothCostTh": "累计消耗门槛",
    "nBattleTriggerLimit": "每场触发上限", "fpExtraGainCnt": "额外获得数量",
    "fpHolyClothExtraTh": "圣衣额外门槛", "fpExtraGainChance": "额外获得概率",
    "fpAtkAddAmount": "攻击加成", "fpMaxHealRatio": "回复比例上限",
    "nBonusTokenCount": "奖励层数", "fpExtraAtkLimitCnt": "额外攻击次数上限",
    "nBaseAoyiTriggerOrdinalCnt": "基础奥义触发序号", "nUpAoyiTriggerOrdinalCnt": "升级奥义触发序号",
    "fpEnhanceMultiplier": "强化倍率", "fpDodgeDmgRedRatio": "闪避减伤比例",
    "fpDodgeStep": "闪避分档间隔", "fpExitChance": "退场概率",
    "fpCritDmgAddRatio": "会心伤害加成", "fpDmgAddLimit": "伤害加成上限",
    "fpFocusStep": "会心分档间隔", "fpHolyClothCntMul": "层数倍率",
    "fpQteFailTargetCnt": "所需对抗失败次数", "fpGuardGapRatio": "抗压差额比例",
    "fpGuardAddPct": "抗压增幅", "fpGuardReducePct": "抗压降幅", "nTokenTrfCnt": "转移层数",
    "fpPunchDmgAdd": "拳击伤害加成", "fpGuardAddMaxRatio": "抗压上限增幅",
    "RandCur": "当前随机参数", "fpEnemyCtrChance": "敌方反击概率",
    "fpBlockChanceCap": "格挡概率上限", "fpMaxAddAmount": "上限增量",
    "fpAPTokenCnt": "行动值层数", "nTipState": "提示状态", "fpAPReqCnt": "行动值需求",
    "fpClashStatsAddRatio": "对抗属性增幅", "fpEnemyFUpChance": "敌方追击概率",
    "fpFollowupChanceCap": "追击概率上限", "nInitCnt": "初始数量",
    "nTransCnt": "转移数量", "fpFocusPerCnt": "每层会心", "fpProb": "触发概率",
    "nTokenAdd": "增加层数", "nEatTh": "吞吃门槛", "nEatLimit": "吞吃次数上限",
    "fpTactic": "策略状态", "fpTacticThresholdDiv": "策略门槛除数",
    "fpDmgAddStkRatio": "每层增伤比例", "fpNerfRatioHP": "生命削减比例",
    "fpNerfRatioAtk": "攻击削减比例", "fpGuardHeal": "抗压回复", "fpEatUpState": "吞吃升级状态",
    "fpGuardRatio": "抗压比例", "fpLv19State": "等级 19 状态", "fpEat": "吞吃参数",
    "fpDmgPerCnt": "每层伤害", "fpStealRatio": "夺取比例", "IntTempID": "临时编号",
    "fpSkillHeal": "技能治疗", "fpHealPerCnt": "每层治疗", "intEatCnt": "吞吃次数",
    "intTriggerCnt": "触发次数", "fpLv16State": "等级 16 状态", "fpAoyiUnlock": "奥义解锁状态",
    "fpUseCnt": "使用次数", "fpMoreTokenUpState": "额外层数升级状态",
    "fpAllyGuardHealRatio": "队友抗压回复比例", "IntTriggerCnt": "触发次数",
    "fpStrategyHeal": "策略治疗", "fpDuoZhiClear": "夺志清除参数",
    "fpDmgPerBlack": "每枚黑子伤害", "fpAoyiRate": "奥义倍率", "fpClearNum": "清除数量",
    "fpAllBlack": "全黑子状态", "fpDmg1rate": "伤害一倍率", "lvupdmg": "升级伤害",
    "nTokenAddTarget": "目标增加层数", "fpRat": "比例", "LvUp": "升级参数",
    "fpRoundCntState": "回合计数状态", "fpHpCostSelfRat": "己方同接消耗比例",
    "fpZhanShaBasicRat": "基础斩杀线", "fpZhanShaAddRat": "斩杀线增量",
    "fpZhanShaExtraRat": "额外斩杀比例", "Lv20Up": "等级 20 升级参数",
    "Lv20Unlock": "等级 20 解锁状态", "fTriggerRoundCnt": "触发回合",
    "nTipsState": "提示状态", "fpExecutePerStackRatio": "每层斩杀线增量",
    "fExecutePerStackRatio": "每层斩杀线增量", "fpGridAddSelfRat": "自身抗压增幅",
    "fpAssistChance": "援护概率", "fpBaseFollowupChance": "基础追击概率",
    "nCntToken": "状态层数", "fpGrdSelfMul": "自身抗压倍率", "fpGrdSelfRat": "自身抗压比例",
    "Lv6Up": "等级 6 升级参数", "nOpeningGreedStackMul": "开场贪心层数倍率",
    "fpAtkSelfChRat": "自身攻击概率", "nCntUseUsageCount": "使用计数",
    "fpDmgAddSelfRat": "自身伤害增幅", "fpHpSelfRat": "己方同接比例", "nDmg": "伤害值",
    "fpCritSelfRat": "自身会心比例", "nTokenSelf": "自身层数", "Lv16Up": "等级 16 升级参数",
    "nDmgAddRat": "伤害增幅", "nHpRecover": "同接回复", "nGridRecoverSelf": "自身抗压回复",
    "nGridRecoverChr2": "二号位抗压回复", "nGridRecoverChr3": "三号位抗压回复",
    "AoyiState": "奥义状态", "nGreedStackMul": "贪心层数倍率", "nCritAddSelf": "自身会心增量",
    "fpGridLossSelfRat": "自身抗压损失比例", "nLastGuardSelf": "上次自身抗压",
    "fGuardLossTriggerRatio": "抗压损失触发门槛", "CrushAdd": "加成比例",
    "MissCount": "未命中次数", "Prob": "触发概率", "Support": "援护参数",
    "ExtraTokenUse": "额外消耗层数", "nTokenAfterCast": "释放后层数", "fpTempID": "临时编号",
    "GuardPct": "抗压比例", "DeltaGuard": "抗压变化", "LastGuard": "上次抗压",
    "ManaGet": "连携获得值", "fpRatio": "比例", "bManaFull": "连携已满",
    "fpManaShareHits": "连携分摊段数", "nCnt": "数量", "fpTransfer": "转移参数",
    "fpTransferUpRatio": "升级转移比例", "fpGuardThPercent": "抗压门槛百分数",
    "TokenDmg": "每层伤害", "fpFullGuardRatio": "满抗压比例", "fpAoyiValue": "奥义数值",
    "fpCustomValueA": "自定义参数 A", "fpCustomValueB": "自定义参数 B",
    "fpChargeValue": "充能值", "fpCounterCostThreshold": "反击消耗门槛",
    "nCounterCostCharge": "反击充能消耗", "nUltimateCost": "奥义消耗",
    "nRoundLimit": "回合上限", "fpActionTriggerCnt": "行动触发次数",
    "fpQteFailTriggerCnt": "对抗失败触发次数", "fpManaGet": "连携获得值",
    "fpDmgPerTk": "每层伤害", "fpReviveMode": "复活模式", "fpReviveGuard": "复活抗压",
    "nExtraTk": "额外层数", "nBackupTriggerLimitCnt": "后备触发上限",
    "fpReviveBonusTotalPct": "复活加成总百分数", "fpHealRatio": "治疗比例",
    "costCharge": "消耗充能", "maxCharge": "充能上限",
    "fpFocusRat": "对抗属性比例", "fpCritRat": "会心比例", "fpChRat": "概率",
    "fpThCntGrd": "抗压门槛", "fpAtkRat": "攻击比例", "fpDefRat": "防御比例",
    "fpGrdRat": "抗压比例", "fpHpRat": "同接比例", "fpDmg": "伤害",
    "fpGridEnemyRat": "敌方抗压比例", "fpGridRecoverRat": "抗压回复比例",
    "Token": "状态层数",
}


def caption(key):
    if key in LABELS:
        return LABELS[key]
    base, number = re.fullmatch(r"(.*?)(\d*)", key).groups()
    return f"{LABELS[base]} {number}" if base in LABELS else key


def value(x):
    """The FP table stores 32-bit fractional tails. Keep six decimal places."""
    if type(x) not in (float, int):
        raise ValueError(f"无效数值 {x!r}")
    n = round(x, 6)
    return int(n) if int(n) == n else n


def parameters(skill):
    result, seen = [], Counter()
    for arg in skill["graph_id"]["args"]:
        kind = arg["$type"].rsplit(".", 1)[-1]
        if kind not in ("BFP", "BInt", "BBool"):
            raise ValueError(f"请核查技能 {skill['id']} 的参数类型 {kind}")
        key, x = arg["name"], arg["value"]
        seen[key] += 1
        # The source sometimes repeats a key with different values. No guess
        # is made as to which one wins in a live battle.
        suffix = f"#{seen[key]}" if seen[key] > 1 else ""
        if kind == "BBool":
            if type(x) is not bool:
                raise ValueError(key)
            x = int(x)
        elif kind == "BInt" and type(x) is not int:
            raise ValueError(key)
        item = dict(key=key+suffix, name=caption(key)+suffix, value=value(x), integer=kind != "BFP")
        if kind == "BBool":
            item["bool"] = True
        result.append(item)
    if skill["costCharge"] or skill["maxCharge"]:
        for key in ("costCharge", "maxCharge"):
            result.append(dict(key=key, name=caption(key), value=value(skill[key]), integer=True))
    if len({a["key"] for a in result}) != len(result):
        raise ValueError(f"重复参数 {skill['id']}")
    return result


def damage_ids(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "__dmg_type" and type(v) is int and v > 0:
                yield v
            elif isinstance(v, (list, dict)):
                yield from damage_ids(v)
    elif isinstance(obj, list):
        for child in obj:
            yield from damage_ids(child)


def action_damage(graph, port):
    """Follow only the requested input's flow edges, never sibling inputs."""
    nodes = {n["_ID"]: n for n in graph["_nodes"]}
    next_nodes, pending, visited = defaultdict(list), [], set()
    for edge in graph["_connections"]:
        if not edge["$type"].endswith(".BinderConnection"):
            continue
        src, dst = edge["sourceNodeID"], edge["targetNodeID"]
        if nodes[src]["$type"].endswith(".TS_SwitchInput"):
            if edge["_sourcePortID"] == port:
                pending.append(dst)
        else:
            next_nodes[src].append(dst)
    while pending:
        current = pending.pop()
        if current in visited:
            continue
        visited.add(current)
        node = nodes[current]
        if node["$type"].endswith(".GS_PlayTimeline"):
            yield from damage_ids(node)
        if not node["$type"].endswith(".Finish"):
            pending.extend(next_nodes[current])


def hit_label(label, port):
    group = re.search(r"伤害组\s*(\d+)\s*第\s*(\d+)\s*段\s*\[[\da-f]+/(\d+)]", label)
    if group:
        return f"组{group[1]} · 第{group[2]}段 · {group[3]}"
    action = re.search(r"((?:P?Atk\d+|ChangeAtk_(?:New|Old)|Timeline\d+)[^[]*?-第\d+下[^[]*)", label)
    if action:
        return (action[1].replace("Timeline", "时序").replace("ChangeAtk_New", "换入攻击")
                .replace("ChangeAtk_Old", "换出攻击").replace("+PAtk", "/").replace("-", " · "))
    if "奥义" in label and not re.search(r"\d{8}", label):
        return label.split("奥义", 1)[1].strip("-").replace("-", " · ") or port
    segment = re.search(r"反击第\d+段", label)
    return segment[0] if segment else port


class DamageTable:
    def __init__(self, root):
        def table(name):
            return json.loads((root / "Tables" / f"{name}.json").read_bytes())

        self.root = root
        self.rows = defaultdict(dict)
        for d in table("skill_tbdamagedefine"):
            rows = self.rows[d["Character"], d["Style"]]
            if d["Id"] in rows:
                raise ValueError(f"重复伤害编号 {d['Id']}")
            rows[d["Id"]] = d
        self.perform = {a["type"]: a["PerformGroups"] for a in table("action_tbperform")}
        self.inputs = defaultdict(set)
        for a in table("action_tbperformaction"):
            self.inputs[a["ownerID"], a["actionType"]].update(re.findall(r"pa(\d+)", a["InputList"]))
        self.keymap = {r["id"]: r["skill_map"] for r in table("character_tbvkeyskill")}
        self.keys = json.loads((root / "Enums.json").read_bytes())["cfg.vkey.EInputKey"]

    def branches(self, role, effect):
        # Skill -> perform -> execution action -> input key -> playback graph.
        # No trigger probabilities or hit counts are inferred by this lookup.
        for node in effect["_nodes"]:
            if not node["$type"].endswith(".TS_TriggerSkillPerform"):
                continue
            for group in self.perform.get(node["perform"], []):
                for key in sorted(self.inputs[role, group["AtkPerformAction"]]):
                    port = "PAtk" + key
                    action = self.keymap[role].get(str(self.keys[port]))
                    if not action:
                        continue
                    path = self.root / "Configs" / "Skill" / f"{int(action)}.json"
                    graph = json.loads(path.read_bytes())["_graphSource"]
                    for d in action_damage(graph, port):
                        yield d, port

    def attach(self, role, style, growth, effects):
        # A style-specific definition supersedes the common one, per hit ID.
        rows = self.rows[role, 0] | self.rows[role, style]
        assigned = set()
        # A shared damage row appears just once per style, on the first rank.
        # Prefer the ultimate over other skills referring to the same action.
        first = sorted((g for g in growth if g["level"] == 1), key=lambda g: g["kind"] != "ultimate")
        for g in first:
            ports = dict(self.branches(role, effects[g["skill"]])) if g["kind"] == "ultimate" else {}
            hits = []
            for did, row in sorted(rows.items()):
                if did in assigned:
                    continue
                # Old labels occasionally refer to a different skill with the
                # same number. Require matching number AND name or graph evidence.
                label = row["Name"]
                if did not in ports and not (str(g["skill"]) in label and g["name"] in label):
                    continue
                assigned.add(did)
                detail = hit_label(label, ports.get(did, "伤害段"))
                hits.append((did, detail, value(row["Damage"])))
            counts = Counter(label for _, label, _ in hits)
            for did, label, amount in hits:
                if counts[label] > 1:
                    label += " #" + str(did)[-5:]
                g["args"].append(dict(key=f"damage.{did}", name=label, value=amount,
                                      integer=False, damage=True))


def compact(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def export(db, master, *, history=None):
    meta = dict(db.execute("SELECT key,value FROM metadata"))
    for path, fingerprint in db.execute("SELECT path,sha256 FROM sources WHERE path LIKE 'Tables/%' OR path='Enums.json'"):
        if hashlib.sha256((master / path).read_bytes()).hexdigest() != fingerprint:
            raise ValueError(f"角色库和参数表版本不一致，请先重新构建角色库。{path}")
    damage = DamageTable(master)
    entries = []
    for role, style in db.execute("SELECT role,style FROM styles WHERE name IS NOT NULL ORDER BY role,style"):
        growth, effects = [], {}
        for raw, source, graph in db.execute(
            "SELECT source,passive_source,graph FROM roster WHERE role=? AND style=? ORDER BY will,id",
            (role, style),
        ):
            g, p = json.loads(raw), json.loads(source) if source else None
            kind = "ultimate" if g["bSuperSkill"] else "skill" if p else "growth"
            nums = [dict(type=n["Type"], name=STATS[n["Type"]], value=value(n["Value"])) for n in g["num"]]
            if kind == "ultimate" and p and p["level"] == 1:
                effects[p["id"]] = json.loads(db.execute("SELECT source FROM effects WHERE id=?", (graph,)).fetchone()[0])
            growth.append(dict(id=g["id"], name=g["name"], will=g["unlockValue"],
                               interval=g["NumericStarInterval"], others=g["NumOtherCoreboxCharacters"],
                               nums=nums, kind=kind, skill=p["id"] if p else 0, level=p["level"] if p else 0,
                               args=parameters(p) if p else []))
        damage.attach(role, style, growth, effects)
        entries.append(dict(role=role, style=style, growth=growth))
    label = meta["label"] or meta["version"][:16]
    if meta["version"] == balance.BASE_SNAPSHOT:
        if hashlib.sha256(compact(entries).encode()).hexdigest() != balance.BASE_VERSION:
            raise ValueError("公告对应的旧版数值已变化，请先复核角色和伤害定义。")
        recent = {}
        prior_args = balance.apply_notices(entries, recent=recent)
        if history is not None:
            history.update(version=balance.BASE_VERSION, label=label, args=prior_args,
                           excluded=sorted(balance.UNAVAILABLE), recent=recent)
        label = balance.LABEL
    entries = [e for e in entries if e["role"] not in balance.UNAVAILABLE]
    if not entries:
        raise ValueError("没有可用角色")
    version = hashlib.sha256(compact(entries).encode()).hexdigest()
    return dict(version=version, snapshot=meta["version"], label=label, entries=entries)


def script(catalog, history=None):
    header = compact({k: v for k, v in catalog.items() if k != "entries"})
    rows = ",\n".join(compact(entry) for entry in catalog["entries"])
    return ("// Generated by lineup_lab/export_experiment.py. Keep player edits separate.\n"
            "const RoleValues=" + header[:-1] + ',"entries":[\n' + rows + "\n]}\n"
            "const RoleValuesLegacy=" + compact(history or None) + "\n"
            "if(typeof module!=='undefined'&&module.exports)module.exports=RoleValues\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, nargs="?")
    parser.add_argument("--master", type=Path, default=DEFAULT_MASTER)
    parser.add_argument("--out", type=Path, default=OUTPUT)
    args = parser.parse_args()
    database = args.database or DEFAULT_DB / json.loads((DEFAULT_DB / "current.json").read_bytes())["database"]
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        history = {}
        catalog = export(db, args.master, history=history)
    args.out.write_text(script(catalog, history), encoding="utf-8")
    print(len(catalog["entries"]), "styles,", catalog["version"])
