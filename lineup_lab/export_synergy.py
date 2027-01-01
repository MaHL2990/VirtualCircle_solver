"""Build the skill index from the reviewed branches and the roster snapshot.

Run python lineup_lab/export_synergy.py after exporting role-values.js.
Each row of skill_rules.psv describes one unlock, including the effects still
available after upgrading. An index entry is not an executable battle graph.
"""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3

if __package__:
    from . import balance
else:
    import balance


ROOT = Path(__file__).resolve().parents[1]
RULES = Path(__file__).with_name("skill_rules.psv")
ROLE_VALUES = ROOT / "static/role-values.js"
OUTPUT = ROOT / "static/skill-mechanics.js"
DB_DIR = ROOT / "local/lineup-lab"
OFFSET = 990000000
FIELDS = ("events", "conditions", "effects", "targets", "resources")
STATS = ("破招", "格挡", "会心", "闪避")

# Explicit dependency tags. A test on an opponent's block value does not imply
# the caster benefits from block. Strategy choices are a separate input.
SELF = {
    "破招": {4021, 4023, 4026, 4027, 4029, 4032, 4033, 4039, 4040, 6003, 6009, 6019,
           7009, 7012, 7019, 10023, 10029, 11021, 12005, 12016, 13021},
    "格挡": {3003, 3009, 4003, 4006, 4007, 4009, 4012, 4016, 4019, 5003, 5009, 7009, 7012,
           7019, 8001, 8003, 8009, 8012, 8016, 8019, 9023, 9026, 9029, 9032, 9040, 18013,
           18019},
    "会心": {3003, 3007, 3009, 3012, 3019, 6007, 6013, 6017, 6019, 7009, 7012, 7019, 7026,
           8036, 10001, 10009, 11021, 12003, 12006, 12009, 13021, 18025, 18030},
    "闪避": {3003, 3009, 3013, 3019, 5001, 6023, 6029, 7009, 7012, 7019, 7023, 7026,
           7029, 8001, 8026, 11007, 11012},
}
ANY_ENEMY = {3003, 3007, 3009, 3012, 4019, 4033, 8019}
ENEMY = {
    "破招": ANY_ENEMY | {8009, 13021},
    "格挡": ANY_ENEMY | {3027, 3032, 4027, 6007, 6013, 7007, 7012, 10007, 10013, 11021, 12007, 12013},
    "会心": ANY_ENEMY | {10016, 13021, 18025, 18030},
    "闪避": ANY_ENEMY | {3023, 3033, 4032, 4039, 6003, 6009, 7007, 7012, 10013, 11021},
}
STRATEGIES = {
    "破招": {4040, 6020, 9020, 10040, 12040, 13040},
    "格挡": {4020, 5020, 8020, 11020, 11040, 13020, 18020},
    "会心": {3040, 7040, 8039, 10020, 11040, 12020, 13040},
    "闪避": {3020, 9040, 11020},
}
AFFECTED = {
    "破招": {4006, 5021, 6006, 7020, 11021, 12011, 12013},
    "格挡": {3001, 4001, 4006, 5001, 7020, 9021, 10011, 18001, 18016},
    "会心": {4006, 6016, 7020, 7032, 10001, 10011, 11021, 18021, 18026},
    "闪避": {3001, 4006, 6001, 6021, 6026, 7020, 7032, 9001, 9021},
}
for affected in AFFECTED.values():
    affected.update((10023, 10029))

# These are references to RoleValues arguments, never hardcoded percentages.
# A skill can have multiple probability branches, including disabled branches.
PROBABILITIES = set("""
fpBaseCounterRate fpExtraCounterRate fpDmgTeamChance fpTriggerChance fpExtraTriggerRate
fpRefundChance fpFollowupChance fpBaseTriggerRate fpCounterChance RandRate ExtraAoyiRate
fpDashChance fpSoulCtrChance fpExtraGainChance fpExitChance fpEnemyCtrChance
fpEnemyFUpChance fpProb fpEatChance fpChRat1 fpChRat2 fpChRat3 fpChRat4 fpChRat5 fpChRat6
fpAssistChance fpBaseFollowupChance fpAtkSelfChRat Prob fpRat fpRat1 fpRat2 fpRat3
""".split())
LIMITS = set("""
maxCharge nWinLimit fpBlackStarCostLimit fpMaxRedMaxRatio fpMaxRedMaxAmount fpMaxReductionCap
fpManaMaxRatio fpManaMaxRedRatio MaxHurt nBattleTriggerLimitCnt nSwapTriggerLimitCnt nLinkLimit
nTriggerLimit nBattleTriggerLimit fpMaxHealRatio fpExtraAtkLimitCnt fpDmgAddLimit fpGuardAddMaxRatio
fpMaxAddAmount fpBlockChanceCap fpFollowupChanceCap nEatLimit nGainStackCap nRoundLimit nBackupTriggerLimitCnt
""".split())
THRESHOLDS = set("""
fpThCnt nThCnt nHitCnt fpTriggerCnt fpBlkStarExtThCnt fpGuardLossTrgRat fpSecondThCnt
fpThRatio fpGuardMaxRatio fpSecGuardMaxRatio fpTerGuardMaxRatio fpDodgeMultiplier
EvadePerStack BlockPerStack ChargeNeed HpPct HpPctPerToken nTriggerCnt fpExtraThCnt
fpTeamHpEmptyTh fpHitCount fpSoulCounterUpTh fpSoulAtkThCnt fpSoulAtkGainTh fpSoulComboThCnt
fpHolyClothCostTh fpHolyClothExtraTh fpDodgeStep fpFocusStep fpQteFailTargetCnt
nEatTh fpTacticThresholdDiv intTriggerCnt IntTriggerCnt fpThCnt1 fpThCnt2 fpThCnt3 fpThCnt4
fGuardLossTriggerRatio MissCount fpGuardThPercent fpCounterCostThreshold fpActionTriggerCnt
fpQteFailTriggerCnt nBaseAoyiTriggerOrdinalCnt nUpAoyiTriggerOrdinalCnt fpGridEnemyRat1 fpGridEnemyRat2 fpGridEnemyRat3
""".split())
COSTS = set("""
nCostCnt fpCostCnt nBaseCostCnt nLvUpCostCnt TokenUse TokenUseCost ExtraTokenUse
costCharge fpHolyClothUseCnt fpHpCostSelfRat fpUseCnt nCounterCostCharge nUltimateCost
fpThCntGrd1 fpThCntGrd2
""".split())
PARAMETERS = dict(probabilities=PROBABILITIES, limits=LIMITS, thresholds=THRESHOLDS, costs=COSTS)

# New notice parameters are not variables in the original 12/24 graph.
NOTICE_PARAMS = {
    10005: {"fpEatChance"}, 10011: {"fpEatChance"},
    10023: {"nGainStackCap"}, 10029: {"nGainStackCap"},
}

# These graph variables are present at both ranks, but SwitchByBuffLevel
# excludes them at the listed unlock. Keep the original graph evidence below.
INACTIVE = {
    3003: {"fpExtraCounterRate", "fpThCnt"},
    3023: {"fpExtraTriggerRate"}, 3033: {"fpFollowupChance"},
    3027: {"fpExtraTriggerRate"}, 3032: {"fpFollowupChance"},
    7013: {"fpExtraTriggerRate", "fpThCnt"},
    7023: {"fpExtraTriggerRate", "fpSoulCounterUpTh"},
    8013: {"fpExtraTriggerRate"},
    9013: {"fpFollowupChance", "fpFollowupChanceCap"},
    9027: {"fpCounterChance", "fpEnemyCtrChance", "fpBlockChanceCap"},
    12023: {"fpRat1", "fpRat2", "fpRat3", "fpGridEnemyRat1", "fpGridEnemyRat2", "fpGridEnemyRat3"},
}

# Record cases where table prose and configuration differ or the trigger
# depends on an unverified live event. Avoid implying a calibrated probability.
REVIEW = {
    3003, 3006, 3009, 3013, 3019, 3023, 3027, 3032, 3033,
    4029, 4032, 4039, 5013, 5019, 6007, 6013, 6023, 6029,
    7007, 7012, 8009, 8019, 8026, 8036, 10023, 10029,
    11023, 11025, 11033, 11040,
}
TOKEN_TARGETS = ("自身", "我方", "敌方")
TOKEN_NUMS = {
    1: "闪避", 2: "格挡", 3: "会心", 4: "破招", 8: "攻击比例", 16: "后排增伤",
    20: "减伤", 22: "格挡比例", 25: "伤害倍率加成", 28: "连携获取比例",
}


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def catalog(path=ROLE_VALUES):
    data = path.read_text(encoding="utf-8").split("const RoleValues=", 1)[1]
    result = json.JSONDecoder().raw_decode(data)[0]
    if hashlib.sha256(compact(result["entries"]).encode()).hexdigest() != result["version"]:
        raise ValueError("角色原始数据校验失败，请重新导出。")
    return result


def read_rules(path=RULES):
    out = {}
    for pos, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line or line.startswith("#"):
            continue
        suffix, name, *values = line.split("|")
        key = OFFSET + int(suffix)
        rule = {k: v.split(",") if v else [] for k, v in zip(FIELDS, values, strict=True)}
        if (key in out or not name or not rule["events"] or not rule["effects"] or not rule["targets"]
                or any(len(set(items)) != len(items) or any(not s.strip() for s in items)
                       for items in rule.values())):
            raise ValueError(f"{path.name} 第 {pos} 行重复或缺少字段")
        out[key] = dict(name=name, **rule)
    return out


def token_catalog(db):
    """Separate token state variants. A new state can change both cap and effect."""
    result = {}
    for row in db.execute("SELECT * FROM tokens WHERE id>=3000 ORDER BY id,state"):
        if row["id"] in balance.UNAVAILABLE_TOKENS:
            continue
        item = result.setdefault(str(row["id"]), dict(name=row["name"], states={}))
        raw = json.loads(row["source"])
        nums = {TOKEN_NUMS[n["Type"]]: round(n["Value"], 6) for n in raw["num"]}
        item["states"][str(row["state"])] = dict(
            cap=row["cap"] if row["cap"] >= 0 else None, target=TOKEN_TARGETS[row["target"]], values=nums)
    return result


def references(row, graph):
    """Collect source evidence, including handlers not active at every rank."""
    event_tags, tokens, variables = set(), set(), set()
    for node in graph["_nodes"]:
        kind = node["$type"].rsplit(".", 1)[-1]
        ports = node.get("_inputPortValues") or {}
        if kind == "TG_BattleEvent":
            event_tags.update(ports.get("tags", []))
        if isinstance(node.get("value"), dict) and node["value"].get("_name"):
            variables.add(node["value"]["_name"])
        if kind in ("TS_AddToken", "TS_UseToken", "TS_GetTokenValue"):
            token = node.get("tokenType", ports.get("type"))
            if isinstance(token, int):
                tokens.add(token)
    passive = json.loads(row["passive_source"])
    declared = {arg["name"] for arg in passive["graph_id"]["args"]}
    return dict(graph=row["graph"], eventTags=sorted(event_tags), tokenIds=sorted(tokens),
                attrChecks=passive["attrCheckCondition"], unresolved=row["unresolved"],
                variables=sorted(declared & variables), described=bool((passive.get("desc") or "").strip()))


def describe(row, unlock, rule, source, tokens, style_tokens):
    suffix = unlock["id"] - OFFSET
    tags = {name: [k for k in STATS if suffix in groups[k]]
            for name, groups in (("attributes", SELF), ("enemyAttributes", ENEMY),
                                 ("strategies", STRATEGIES), ("affected", AFFECTED))}
    # Exclude stale, unreferenced declarations, e.g. unused probability and
    # charge fields in another level's graph. Charge is built into the passive.
    wired = set(source["variables"]) | {"costCharge", "maxCharge"} | NOTICE_PARAMS.get(suffix, set())
    active = wired - INACTIVE.get(suffix, set())
    keys = [a["key"] for a in unlock["args"] if a["key"] in active]
    args = {name: [k for k in keys if k in group] for name, group in PARAMETERS.items()}
    if suffix in {3007, 3012} and "nThCnt" in keys:
        args["costs"].append("nThCnt")
    # 黑/白子 have separate token IDs for the two styles. Never match by
    # resource text alone outside the current style and its effect graph.
    token_ids = sorted(i for i in set(style_tokens) | set(source["tokenIds"])
                       if str(i) in tokens and tokens[str(i)]["name"].split("·")[0] in rule["resources"])
    reasons = []
    if source["unresolved"]:
        reasons.append("部分战斗节点未解析")
    if not source["described"]:
        reasons.append("本级缺少说明，按同技能和参数差异归类")
    if suffix in REVIEW:
        reasons.append("技能说明和配置的门槛或倍率需实战核对")
    if suffix in (10007, 10013):
        events = "格挡或连续闪避" if suffix == 10013 else "格挡"
        reasons.append(f"连续{events}后的追击频率已调整，公告未给出新数值，仅试算单次机会")
    if not args["probabilities"] and any("概率" in x for x in rule["effects"]):
        reasons.append("未能从效果图确认概率参数")
    # Events are labels, not a boolean expression. The condition clauses
    # describe ordering, alternatives and the subject of a given event.
    when = "，".join(rule["conditions"])
    what = "、".join(rule["effects"])
    summary = f"{'、'.join(rule['events'])} · " + (when + " → " if when else "") + what
    return dict(id=unlock["id"], role=row["role"], style=row["style"], skill=unlock["skill"],
                level=unlock["level"], will=unlock["will"], kind=unlock["kind"],
                strategy=rule["name"].startswith("策略"), summary=summary,
                status="partial" if reasons else "indexed", notes=reasons,
                **rule, **tags, **args, tokenIds=token_ids, source=source)


def export(db, values, rules):
    db.row_factory = sqlite3.Row
    snapshot = db.execute("SELECT value FROM metadata WHERE key='version'").fetchone()[0]
    if snapshot != values["snapshot"]:
        raise ValueError("角色库与数值快照不一致")
    rows = {row["id"]: row for row in db.execute("""
        SELECT r.*, e.unresolved FROM roster r JOIN effects e ON r.graph=e.id
        WHERE r.style_name IS NOT NULL AND r.passive_source IS NOT NULL
    """) if row["role"] not in balance.UNAVAILABLE}
    expected = {g["id"] for entry in values["entries"] for g in entry["growth"] if g["skill"]}
    if expected != set(rows) or expected != set(rules):
        raise ValueError(f"技能目录与角色库的成长节点不匹配 {sorted((expected ^ rows.keys()) | (expected ^ rules.keys()))}")
    tokens = token_catalog(db)
    if snapshot == balance.BASE_SNAPSHOT:
        for (token, state), (stat, amount) in balance.token_changes(values["entries"]).items():
            tokens[str(token)]["states"][str(state)]["values"][TOKEN_NUMS[stat]] = amount
    style_tokens = {(row["role"], row["style"]): json.loads(row["source"])["StyleToken"]
                    for row in db.execute("SELECT * FROM styles WHERE name IS NOT NULL")}
    entries = {}
    for style in values["entries"]:
        for g in style["growth"]:
            if not g["skill"]:
                continue
            i = g["id"]
            row, rule = rows[i], rules[i]
            if (row["name"] != rule["name"] or row["passive"] != g["skill"]
                    or any(g[k] != row[k] for k in ("name", "level", "will"))
                    or any(style[k] != row[k] for k in ("role", "style"))):
                raise ValueError(f"技能、名称或等级已变化，请复核 {i}")
            graph = json.loads(db.execute("SELECT source FROM effects WHERE id=?", (row["graph"],)).fetchone()[0])
            entries[str(i)] = describe(row, g, rule, references(row, graph), tokens,
                                       style_tokens[row["role"], row["style"]])
    return dict(version=values["version"], snapshot=snapshot, tokens=tokens, entries=entries)


def script(data):
    meta = compact(dict(version=data["version"], snapshot=data["snapshot"], tokens=data["tokens"]))
    entries = ",\n".join(f'{compact(key)}:{compact(item)}' for key, item in data["entries"].items())
    return ("// Generated by lineup_lab/export_synergy.py from skill_rules.psv and the role snapshot.\n"
            "const SkillMechanics=" + meta[:-1] + ',"entries":{\n' + entries + "\n}}\n"
            "if(typeof module!=='undefined'&&module.exports)module.exports=SkillMechanics\n")


def generate(database, values=ROLE_VALUES, rules=RULES):
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return export(db, catalog(values), read_rules(rules))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, nargs="?")
    parser.add_argument("--values", type=Path, default=ROLE_VALUES)
    parser.add_argument("--rules", type=Path, default=RULES)
    parser.add_argument("--out", type=Path, default=OUTPUT)
    args = parser.parse_args()
    database = args.database or DB_DIR / json.loads((DB_DIR / "current.json").read_bytes())["database"]
    result = generate(database, args.values, args.rules)
    args.out.write_text(script(result), encoding="utf-8")
    print(len(result["entries"]), "skill unlocks,", result["version"])
