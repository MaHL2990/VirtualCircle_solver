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
