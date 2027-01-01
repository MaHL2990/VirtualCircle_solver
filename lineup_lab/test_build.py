"""End-to-end snapshot checks, run only against a private local data directory."""
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest

from lineup_lab.build import build, DEFAULT, load

ROOT = DEFAULT / "battle-audit" / "MasterData"


@unittest.skipUnless((ROOT / "Enums.json").is_file(), "需要本地快照")
class SnapshotTest(unittest.TestCase):
    def test_versions_and_failure_isolation(self):
        with tempfile.TemporaryDirectory() as directory:
            dest = Path(directory)
            source, out = dest / "MasterData", dest / "experiment"
            data, files, *_ = load(ROOT)
            for path in files:
                (source/path).parent.mkdir(parents=True,exist_ok=True)
                shutil.copyfile(ROOT/path, source/path)
            first = build(source,out,"first")
            b = first.read_bytes()
            self.assertEqual(first,build(source,out,"first"))
            html = (out/"index.html").read_text(encoding="utf8")
            ui = json.JSONDecoder().raw_decode(html.split("const db=", 1)[1])[0]
            self.assertNotIn(90019001, {s["id"] for s in ui["entries"]})
            self.assertFalse({19001, 19002} & {t["Type"] for t in ui["tokens"]})
            from lineup_lab import balance
            if ui["version"] == balance.BASE_SNAPSHOT:
                values = {g["id"]: dict(g["args"]) for s in ui["entries"] for g in s["growth"] if g.get("skill")}
                self.assertEqual(values[990011025]["fpAoyiRate"], 9.5)
                self.assertEqual(values[990013027]["damage.900138024"], 2)
                self.assertEqual(values[990007009]["fpDashDamageRate"], 2)
                self.assertEqual(values[990009016], {"nEnemyBreakMana": 25})
                self.assertEqual(values[990010005]["fpEatChance"], .5)
                self.assertEqual(values[990010029]["nGainStackCap"], 2)
                self.assertEqual([t["num"][0]["Value"] for t in ui["tokens"] if t["Type"] == 13001],
                                 [0.004, 0.004])
            with sqlite3.connect(first) as db:
                self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())
                self.assertEqual(db.execute("SELECT COUNT(*) FROM roster").fetchone()[0],
                                 sum(len(s["growth"]) for s in data["entries"]))
            db.close()
            name=source/"Tables/passiveskill_tbnumericskill.json"
            values=json.loads(name.read_bytes())
            target=next(x for x in values if x["num"] and x["unlockValue"]>0)
            target["unlockValue"]+=1
            name.write_text(json.dumps(values),encoding="utf-8")
            second = build(source,out,"second")
            self.assertNotEqual(first,second)
            self.assertEqual(first.read_bytes(),b)
            changes=json.loads(next(out.glob("diff-*.json")).read_bytes())
            self.assertEqual(changes["growth"]["modified"],[[target["id"]]])
            self.assertEqual(changes["growth"]["fields"][0]["after"],target["unlockValue"])
            last = (out/"current.json").read_bytes()
            page = (out/"index.html").read_bytes()
            target["pSkillID"] = -1
            name.write_text(json.dumps(values),encoding="utf-8")
            with self.assertRaises(KeyError):
                build(source,out,"bad")
            self.assertEqual(last,(out/"current.json").read_bytes())
            self.assertEqual(page,(out/"index.html").read_bytes())
