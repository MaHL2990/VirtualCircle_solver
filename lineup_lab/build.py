"""Build an offline, versioned research database from a supplied MasterData snapshot."""
import argparse
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile

if __package__:
    from . import balance
else:
    import balance

HERE = Path(__file__).resolve().parent
DEFAULT = HERE.parent / "local"
SCHEMA = """
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sources(path TEXT PRIMARY KEY, sha256 TEXT NOT NULL);
CREATE TABLE roles(id INTEGER PRIMARY KEY, ip_id INT, name TEXT, body TEXT, source TEXT);
CREATE TABLE styles(role INT REFERENCES roles, style INT, name TEXT, source TEXT,
    PRIMARY KEY(role,style));
CREATE TABLE effects(id INTEGER PRIMARY KEY, nodes INT, connections INT, unresolved INT,
    source TEXT NOT NULL);
CREATE TABLE passives(id INT, level INT, name TEXT, graph INT REFERENCES effects, source TEXT,
    PRIMARY KEY(id,level));
CREATE TABLE growth(id INTEGER PRIMARY KEY, role INT, style INT, will INT, name TEXT, interval INT,
    other_members INT, passive INT, level INT, source TEXT,
    FOREIGN KEY(role,style) REFERENCES styles(role,style),
    FOREIGN KEY(passive,level) REFERENCES passives(id,level));
CREATE TABLE stats(growth INT REFERENCES growth, type INT, value REAL);
CREATE TABLE tokens(id INT, state INT, name TEXT, target INT, cap INT, source TEXT,
    PRIMARY KEY(id,state));
CREATE VIEW roster AS SELECT r.name AS player, r.body, s.name AS style_name, g.*,
    p.name AS passive_name, p.graph, p.source AS passive_source
    FROM growth g JOIN roles r ON r.id=g.role JOIN styles s ON (s.role,s.style)=(g.role,g.style)
    LEFT JOIN passives p ON (p.id,p.level)=(g.passive,g.level);
"""

def dump(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",",":"), allow_nan=False)

def load(root):
    sources = {}
    def read(path):
        data = (root / path).read_bytes()
        sources[path] = hashlib.sha256(data).hexdigest()
        return json.loads(data)

    def table(name):
        return read(f"Tables/{name}.json")

    def unique(rows, key):
        result = {}
        for row in rows:
            k = key(row)
            if k in result:
                raise ValueError(f"重复主键 {k}")
            result[k] = row
        return result

    growth = table("passiveskill_tbnumericskill")
    if not growth:
        raise ValueError("缺少风格成长记录")
    unique(growth, lambda r:r["id"])
    players = {r["id"]:r for r in table("ip_character_tbipcharacter")}
    chars = {r["id"]:r for r in table("character_tbcharacter")}
    styles = unique((r for r in table("style_tbcharacterstyle") if r["StyleID"]>0),
                    lambda r:(r["configID"],r["StyleID"]))
    passives = unique(table("passiveskill_tbpassiveskill"),lambda r:(r["id"],r["level"]))
    tokens = unique(table("token_tbtoken"),lambda r:(r["Type"],r["State"]))
    stats = {r["tag"]:r["name"] for r in table("board_tbchessnumericconf")}
    enum = read("Enums.json")
    expected = {"cfg.Board.EChessNumericType": {"Dodge":1,"Block":2,"Focus":3,"Crush":4,
                "Atk":5,"Hp":7,"AtkPct":8,"DamageReduce":20,"BlockPct":22,"AtkMulti":25},
                "cfg.token.ETokenTarget":{"Self":0,"MyTeamMember":1}}
    for family, members in expected.items():
        if any(enum[family].get(name)!=number for name,number in members.items()):
            raise ValueError(f"新版 {family} 属性编号发生变化，请核对计算模型")
    names = {v:k for k,v in enum["cfg.battle_point_event.EBPTag"].items()}
    role_ids = {r["vTypeID"] for r in growth}
    roles = {i:chars[i] for i in sorted(role_ids)}
    keys = sorted({(r["vTypeID"],r["styleID"]) for r in growth})
    refs = {(r["pSkillID"],r["pSkillLevel"]) for r in growth if r["pSkillID"]}
    default_ids = {i for k in keys for i in styles.get(k,{}).get("DefaultPSkillID",[])}
    refs.update(k for k in passives if k[0] in default_ids)
    used = {k:passives[k] for k in sorted(refs)}
    graphs, summary = {}, {}
    for gid in sorted({r["graph_id"]["graph_id"] for r in used.values()} - {0}):
        if not isinstance(gid,int) or gid<1:
            raise ValueError(f"无效的效果图编号 {gid}")
        graph = read(f"Configs/Buff/{gid}.json")["_graphSource"]
        nodes = unique(graph["_nodes"],lambda n:n["_ID"])
        if not nodes or any(e["sourceNodeID"] not in nodes or e["targetNodeID"] not in nodes
                            for e in graph["_connections"]):
            raise ValueError(f"效果图 {gid} 缺少节点")
        unknown = sum(n["$type"].startswith("__HotfixNode") for n in nodes.values())
        tags = {t for n in nodes.values() if n["$type"].endswith(".TG_BattleEvent")
                for t in (n.get("_inputPortValues") or {}).get("tags",[])}
        summary[gid] = {"events":[names.get(t,str(t)) for t in sorted(tags)],"unknown":unknown}
        graphs[gid] = (len(nodes),len(graph["_connections"]),unknown,dump(graph))

    ui = []
    for i,style in keys:
        char = roles[i]
        row = styles.get((i,style))
        title = (row or {}).get("name","").strip()
        item = dict(id=i, style=style, name=players[char["ip_id"]]["name"], body=char["name"],
                    title=title if title.strip("？?") else None,
                    tokens=[] if not row else row["StyleToken"], growth=[])
        for r in sorted(growth,key=lambda g:(g["unlockValue"],g["id"])):
            if (r["vTypeID"],r["styleID"])!=(i,style):
                continue
            if r["NumericStarInterval"]<0 or r["unlockValue"]<0:
                raise ValueError(f"无法解释的门槛 {r['id']}")
            g = dict(id=r["id"], will=r["unlockValue"], name=r["name"], nums=r["num"],
                     interval=r["NumericStarInterval"], others=r["NumOtherCoreboxCharacters"])
            if r["pSkillID"]:
                p = used[r["pSkillID"],r["pSkillLevel"]]
                gid = p["graph_id"]["graph_id"]
                g.update(skill=r["pSkillID"], level=r["pSkillLevel"], graph=gid,
                         args=[[x["name"],x.get("value")] for x in p["graph_id"]["args"]],
                         **summary.get(gid,{"events":[],"unknown":0}))
            item["growth"].append(g)
        ui.append(item)
    version = hashlib.sha256(dump(sources).encode()).hexdigest()
    payload = dict(version=version, entries=ui, labels=stats,
                   tokens=[{k:t[k] for k in ("Name","Type","State","Target","Max","num")} for t in tokens.values()])
    return payload, sources, roles, styles, used, graphs, growth, tokens

def write_db(path, parsed, label):
    payload, sources, roles, styles, used, graphs, growth, tokens = parsed
    db = sqlite3.connect(path)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript(SCHEMA)
        with db:
            db.executemany("INSERT INTO metadata VALUES(?,?)",
                           [("version",payload["version"]),("label",label),("schema","1")])
            db.executemany("INSERT INTO sources VALUES(?,?)",sources.items())
            seen = set()
            for row in payload["entries"]:
                i,s = row["id"],row["style"]
                if i not in seen:
                    db.execute("INSERT INTO roles VALUES(?,?,?,?,?)",
                               (i,roles[i]["ip_id"],row["name"],row["body"],dump(roles[i])))
                    seen.add(i)
                db.execute("INSERT INTO styles VALUES(?,?,?,?)",(i,s,row["title"],dump(styles.get((i,s)))))
            db.executemany("INSERT INTO effects VALUES(?,?,?,?,?)",[(i,*v) for i,v in graphs.items()])
            db.executemany("INSERT INTO passives VALUES(?,?,?,?,?)",
                           [(i,l,r["name"],r["graph_id"]["graph_id"] or None,dump(r)) for (i,l),r in used.items()])
            for r in growth:
                db.execute("INSERT INTO growth VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (r["id"],r["vTypeID"],r["styleID"],r["unlockValue"],r["name"],r["NumericStarInterval"],
                     r["NumOtherCoreboxCharacters"],r["pSkillID"] or None,r["pSkillLevel"] or None,dump(r)))
                db.executemany("INSERT INTO stats VALUES(?,?,?)",[(r["id"],v["Type"],v["Value"]) for v in r["num"]])
            db.executemany("INSERT INTO tokens VALUES(?,?,?,?,?,?)",
                       [(i,s,r["Name"],r["Target"],r["Max"],dump(r)) for (i,s),r in tokens.items()])
        if db.execute("PRAGMA integrity_check").fetchone()!=("ok",):
            raise ValueError("数据库完整性检查失败")
    finally:
        db.close()

def diff(old,new):
    changes={}
    for table,keys in (("roles","id"),("styles","role,style"),("growth","id"),("passives","id,level"),
                       ("tokens","id,state"),("effects","id"),("sources","path")):
        def rows(conn):
            col = "sha256" if table=="sources" else "source"
            return {tuple(r[:-1]):r[-1] for r in conn.execute(f"SELECT {keys},{col} FROM {table}")}
        a,b=rows(old),rows(new)
        modified=sorted(k for k in a.keys()&b.keys() if a[k]!=b[k])
        changes[table]=dict(added=sorted(b.keys()-a.keys()),removed=sorted(a.keys()-b.keys()),
                            modified=modified)
        if table in ("growth","passives","tokens","styles"):
            values=[]
            for k in modified:
                old_row, new_row = json.loads(a[k]) or {}, json.loads(b[k]) or {}
                for field in sorted(old_row.keys() | new_row.keys()):
                    if old_row.get(field) != new_row.get(field):
                        values.append(dict(key=k,field=field,before=old_row.get(field),after=new_row.get(field)))
            changes[table]["fields"]=values
    return changes

def build(root,out,label):
    root, out = root.resolve(), out.resolve()
    parsed=load(root)
    ui=parsed[0]
    key=ui["version"][:16]
    out.mkdir(parents=True,exist_ok=True)
    dest=out/f"roles-{key}.sqlite"
    current=out/"current.json"
    last=json.loads(current.read_bytes()) if current.exists() else {}
    prev=last.get("version","")[:16]
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        tmp=Path(tmp)
        if not dest.exists():
            write_db(tmp/"roles.db",parsed,label)
            (tmp/"roles.db").replace(dest)
        db=sqlite3.connect(dest.as_uri()+"?mode=ro",uri=True)
        try:
            if db.execute("SELECT value FROM metadata WHERE key='version'").fetchone()[0]!=ui["version"]:
                raise ValueError("版本冲突")
            if prev and prev!=key:
                old=sqlite3.connect((out/f"roles-{prev}.sqlite").as_uri()+"?mode=ro",uri=True)
                try:
                    change=diff(old,db)
                finally:
                    old.close()
                (out/f"diff-{prev}-{key}.json").write_text(dump(change),encoding="utf8")
        finally:
            db.close()
        ui["label"]=label or key
        balance.prepare_lab_view(ui)
        html=(HERE/"index.html").read_text(encoding="utf8")
        html=html.replace("/*MODEL*/",(HERE/"model.js").read_text(encoding="utf8"))
        html=html.replace("/*DATA*/",dump(ui).replace("<","\\u003c"))
        (tmp/"index.html").write_text(html,encoding="utf8")
        (tmp/"current.json").write_text(dump(dict(version=ui["version"],label=label,database=dest.name)),encoding="utf8")
        for f in ("index.html","current.json"):
            (tmp/f).replace(out/f)
    return dest

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--master",type=Path,default=DEFAULT/"battle-audit"/"MasterData")
    p.add_argument("--out",type=Path,default=DEFAULT/"lineup-lab")
    p.add_argument("--label",default="")
    args=p.parse_args()
    print(build(args.master.resolve(),args.out.resolve(),args.label))
