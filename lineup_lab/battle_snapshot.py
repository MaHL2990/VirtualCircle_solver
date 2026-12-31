"""5.1 对用户已有的本地提取物做只读交叉检查。无需联网，不加载任何游戏程序。"""
from collections import Counter, defaultdict
from hashlib import sha1
import json
from pathlib import Path

from . import battle_action as action, battle_against as against, battle_roll as roll
from .battle_scenes import NAMES

ROOT = Path(__file__).resolve().parents[1] / "local" / "battle-audit"
COMMIT = "cdcb4aaf157a1095b454706fc4ce4bac2a5f7032"


def _read(path):
    return json.loads(path.read_bytes())


def _require(condition, label):
    if not condition:
        raise ValueError(f"快照与 5.1 核对条件不符，请复查 {label}")


def _inventory(root):
    """本地工作集逐个按 Git blob 内容匹配。Windows 不能保留同路径的全部大小写变体。"""
    manifest = _read(root / "files.json")
    _require(manifest["sha"] == COMMIT and not manifest["truncated"], "files.json")
    paths = defaultdict(dict)
    for row in manifest["tree"]:
        if row["type"] == "blob":
            paths[row["path"].casefold()][row["path"]] = row["sha"]
    counts = Counter()
    for path in (root / "MasterData").rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        data = path.read_bytes()
        digest = sha1(b"blob %d\0" % len(data) + data).hexdigest()
        options = paths[rel.casefold()]
        _require(digest in options.values(), rel)
        counts["exact" if options.get(rel) == digest else "case_alias"] += 1
        if len(set(options.values())) > 1:
            counts["multiple_index_versions"] += 1
    return dict(commit=COMMIT, checked=counts["exact"] + counts["case_alias"], **counts)


def _walk(obj):
    if isinstance(obj, dict):
        yield obj
        for value in obj.values():
            yield from _walk(value)
    elif isinstance(obj, list):
        for value in obj:
            yield from _walk(value)


def clip_damage_id(track, clip):
    """仅针对该快照出现的有模板轨道，CSubSkillOverride.Has(19) 决定 DmgType 来源。"""
    base = track["serializedBaseSubSkill"]
    _require(base is not None and clip["serializedSubSkill"] is None, "片段模板和内嵌值")
    override = clip["serializedParamOverride"] or {}
    if (override.get("maskWords") or [0])[0] & (1 << 19):
        return override["values"]["__dmg_type"], True
    return base["__dmg_type"], False


def _timeline(configs, rows, skills):
    styles = defaultdict(set)
    for row in rows:
        styles[row["Id"]].add(row["Style"])
    raw, used, stats, defaults = set(), Counter(), Counter(), Counter()
    replacements = defaultdict(list)
    for path in sorted((configs / "Skill").rglob("*.json")):
        stats["skills"] += 1
        for obj in _walk(_read(path)):
            if obj.get("__dmg_type", 0) > 0:
                raw.add(obj["__dmg_type"])
            if "serializedBaseSubSkill" not in obj:
                continue
            _require(obj["$type"].endswith(".ModifySubSkillParamTrack"), path)
            stats["tracks"] += 1
            for clip in obj["_serializeActionClips"]:
                if not (obj["_active"] and clip["_enable"]):
                    stats["disabled"] += 1
                    continue
                value, replaced = clip_damage_id(obj, clip)
                base = obj["serializedBaseSubSkill"]["__dmg_type"]
                if base > 0 and base not in styles:
                    replacements[f"{path.stem}/{base}"].append(value)
                used[value] += 1
                if value == 0:
                    defaults[int(path.stem)] += 1
                stats["overrides" if replaced else "inherited"] += 1
    positive = {v for v in used if v > 0}
    actors = {r["id"]: r["character_id"] for r in skills}
    # 仅列技能表署名角色对应的候选。元件、根单位和当时的 ConfigId 需独立确认。
    candidates = []
    for skill, count in sorted(defaults.items()):
        actor = actors[skill]
        candidates.append(dict(skill=skill, clips=count, actor=actor,
                               styles=sorted(styles.get(actor, ())) if actor else []))
    _require(stats["skills"] == 524 and sum(used.values()) == 2212, "技能图和启用片段数")
    return dict(stats, rows=len(rows), ids=len(styles), raw_positive_ids=len(raw),
                missing_raw=sorted(raw - styles.keys()), missing_base_replacements=dict(replacements),
                enabled=sum(used.values()), default_by_actor=used[0], keep_previous=used[-1],
                default_candidates=candidates,
                positive_ids=len(positive), missing_effective=sorted(positive - styles.keys()),
                no_style_zero={v: sorted(styles[v]) for v in sorted(positive & styles.keys())
                               if 0 not in styles[v]},
                zero_count_rows=[r["Id"] for r in rows if r["DmgCnt"] == 0])


def _growth(configs, table):
    refs = {(r["pSkillID"], r["pSkillLevel"]) for r in table("passiveskill_tbnumericskill")
            if r["pSkillID"]}
    skills = {(r["id"], r["level"]): r for r in table("passiveskill_tbpassiveskill")}
    ids = {skills[k]["graph_id"]["graph_id"] for k in refs}
    unknown = []
    for gid in sorted(ids):
        graph = _read(configs / "Buff" / f"{gid}.json")["_graphSource"]
        for node in graph["_nodes"]:
            if node["$type"].startswith("__HotfixNode"):
                unknown.append([gid, node["_ID"], node["$type"]])
    return dict(graphs=len(ids), unknown_nodes=unknown)


def _scenes(configs, table):
    labels = {"会心": "Focus", "破招": "Crush", "格挡": "Block", "闪避": "Dodge"}
    names = {r["id"]: r["name"] for r in table("passiveskill_tbpassiveskill")
             if r["$type"].endswith(".ScenePassiveSkill")}
    _require(names == NAMES, "爆点编号与名称")
    group = next(r["data"] for r in table("presetteam_tbscenefeaturerandomgroup") if r["id"] == 1)
    _require({r["passiveId"] for r in group} == names.keys()
             and Counter(r["round"] for r in group) == {1: 8, 2: 8, 3: 8}, "默认爆点组")
    awards = {}
    for gid in sorted(names):
        graph = _read(configs / "Buff" / f"{gid}.json")["_graphSource"]
        nodes = {n["_ID"]: n for n in graph["_nodes"]}
        edges = {(c["sourceNodeID"], c["_sourcePortID"], c["targetNodeID"], c["_targetPortID"])
                 for c in graph["_connections"]}
        values = {}
        for key, n in nodes.items():
            if not n["$type"].endswith(".TS_AddRoundSource"):
                continue
            if gid in (8000101, 8002301):
                source, = [a for a, _, b, port in edges if b == key and port == "num"]
                values[key] = nodes[source]["_inputPortValues"]["b"]
            else:
                values[key] = n["_inputPortValues"]["num"]
        _require(bool(values), gid)
        awards[gid] = values
        if gid not in against.SCENES:
            continue
        event, owner, amount = against.SCENES[gid]
        _require(nodes[2]["$type"].endswith(".TG_AttackHitPost")
                 and nodes[4]["$type"].endswith(".TS_AddRoundSource")
                 and nodes[4]["_inputPortValues"]["num"] == amount, gid)
        _require({(2, "Exec", 9, "In"), (2, "AttackResult", 9, "Enum"),
                  (9, labels[event], 7, "In"), (7, "Out", 8, "In"), (8, "Out", 4, "In"),
                  (2, owner.title(), 3, "obj"), (3, "Value", 4, "Owner")} <= edges, gid)
    return dict(rounds={r["passiveId"]: r["round"] for r in group}, awards=awards,
                node_count=sum(map(len, awards.values())), per_tier=[8000101, 8002301])


def verify(root=ROOT):
    root = Path(root)
    inventory = _inventory(root)
    base = root / "MasterData"
    configs = base / "Configs"

    def table(name):
        return _read(base / "Tables" / f"{name}.json")

    constants = table("constant_tbconstant")[0]
    _require(all(constants[k] == v for k, v in roll.CONSTANTS.items()), "圆桌常量")
    _require(tuple(constants["ROUND_AGAINST_SCR"]) == against.FIRST_POINTS, "拼点首胜得分")
    tactics = {r["name"]: r["type"] for r in table("passiveskill_tbtactic") if r["type"]}
    _require(tactics == against.TAGS, "策略顺序")
    rounds = {r["Round"]: r for r in table("action_tbchapter") if r["ID"] == action.CHAPTER_ID}
    for i, ap in enumerate(action.ROUND_AP, 1):
        _require(all(rounds[i][field] == ap for field in ("MinAP", "MaxAP", "MinPveAP", "MaxPveAP")),
                 f"第 {i} 轮 AP")
    numeric = {r["id"]: r["default"] for r in table("numeric_tbnumeric")}
    _require([numeric[i] for i in (231, 232, 233, 234)] == [0, 0, 0, 0.5], "伤害修正默认值")
    avg = next(r["numeric_map"]["167"] for r in table("numeric_tbcharacternumeric") if r["id"] == 1004)
    rows = table("skill_tbdamagedefine")
    attack = next(r for r in rows if r["Id"] == 90004001 and r["Style"] == 0)
    _require((avg, attack["PPCost"], attack["Damage"], attack["DmgCnt"]) == (14, 25, 1.25, 1),
             "七海普攻示例")
    return dict(inventory=inventory, scenes=_scenes(configs, table),
                timeline=_timeline(configs, rows, table("skill_tbcommonskill")),
                growth=_growth(configs, table), sample_attack=attack, average_pp=avg)
