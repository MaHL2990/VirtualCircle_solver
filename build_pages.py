"""将公开的静态资源和浏览器求解所需的文件打包到 dist/site。"""

import base64
import hashlib
import json
import shutil
import tarfile
from pathlib import Path
from urllib.request import urlopen

from card_db import CARD_PATH, DATABASE, DB_VERSION
from trade import PRICES, SELL_PRICE
from rules import BOXES, CARDS, SAMPLE, VARIANTS, WEIGHTS


def npm_archive(name, version, expected):
    archive = Path(f"dist/{name}-{version}.tgz")
    if not archive.exists():
        with urlopen(f"https://registry.npmjs.org/{name}/-/{archive.name}", timeout=90) as response:
            data = response.read()
    else:
        data = archive.read_bytes()
    if hashlib.sha512(data).digest() != base64.b64decode(expected):
        raise ValueError(f"{name} checksum mismatch")
    if not archive.exists():
        archive.write_bytes(data)
    return tarfile.open(archive)


def build():
    site = Path("dist/site")
    runtime = site / "runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    (site / "static").mkdir(exist_ok=True)
    shutil.copyfile(CARD_PATH, site / "cards.v2.json")
    for name in ("rules.py", "solver.py", "cp_model_wasm.py", "card_lang.py", "card_db.py",
                 "star_bounds.py", "trade.py", "board_review.py", "card_cp.py", "cards.schema.json", "LICENSE"):
        shutil.copyfile(name, site / name)
    for name in ("style.css", "shop.css", "shop.js", "ui.js", "card-picker.js", "card-features.js",
                 "card-editor.css", "card-editor.js", "card-art.js", "card-art.css", "card-icons.json",
                 "rule-picker.js", "rule-picker.css", "scan.js", "import.js", "pages.js", "worker.js",
                 "board-review.js", "board-review.css", "import-review.css",
                 "desk.css", "roster.js", "desk.js", "experiment.css", "experiment.js",
                 "role-files.js", "role-values.js", "lineup-policy.js", "card-mechanics.js",
                 "skill-mechanics.js", "synergy.js", "synergy-view.js", "synergy.css",
                 "skill-effects.js", "trait-effects.js", "opponent-scenarios.js", "opponent-clues.js",
                 "lineup-rank.js", "lineup-rank-worker.js",
                 "battle-input.js", "battle-view.js", "battle-view.css", "battle-client.js", "battle-worker.js",
                 "trio-links.js", "trio-boxes.js", "trio-search.js", "trio-worker.js", "trio-view.js", "trio-view.css"):
        shutil.copyfile(Path("static") / name, site / "static" / name)
    # 只发布试算模块。核查脚本、测试、角色数据库和本机提取物均不进入静态站。
    modules = ("fp", "roll", "damage", "action", "against", "scenes", "config", "match", "sim", "calibrate")
    battle = site / "lineup_lab"
    battle.mkdir(exist_ok=True)
    for module in modules:
        name = f"battle_{module}.py"
        shutil.copyfile(Path("lineup_lab") / name, battle / name)
    shutil.copyfile("static/isolation.js", site / "isolation.js")
    data = dict(dbVersion=DB_VERSION, library=DATABASE, prices=PRICES, sellPrice=SELL_PRICE,
                boxes=BOXES, cards=CARDS, variants=VARIANTS, weights=WEIGHTS, sample=SAMPLE)
    (site / "data.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    html = Path("static/index.html").read_text(encoding="utf-8")
    html = html.replace('<script src="static/ui.js">', '<script src="static/pages.js"></script>\n<script src="static/ui.js">')
    html = html.replace('<div id="report">', '''<p>浏览器本地求解，CP-SAT 不可用时自动切换为试摆。
<a href="https://github.com/MaHL2990/VirtualCircle_solver">MaHL 维护版源码</a> · <a href="https://github.com/UtsumiEr1c3/VCircle_optimizer">上游原版</a></p>
<div id="report">''')
    (site / "index.html").write_text(html, encoding="utf-8")

    # 运行库随站点部署，玩家无需访问其他 CDN。
    with npm_archive("cp-sat-wasm", "2.2.2",
                     "Cvlp/iWbxbDCESJKkwwBY3+ABeeO/t7xqu6dug46RMdaKeAP+ePpYFFkMwMpisEfPHsRqTut4mQmgq6hotWFBQ==") as package:
        # 保留 ESM 的相对路径。浏览器按 JSPI 支持情况只加载一种运行库。
        root = runtime / "ortools"
        prefix = "package/build/javascript/"
        for member in package:
            if not member.name.startswith(prefix):
                continue
            path = Path(member.name[len(prefix):])
            if (member.isfile() and not path.is_absolute() and ".." not in path.parts
                    and path.parts[0] in ("browser", "wasm") and path.suffix in (".js", ".wasm")):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_bytes(package.extractfile(member).read())
        (root / "LICENSE").write_bytes(package.extractfile("package/LICENSE").read())

    with npm_archive("pyodide", "314.0.8",
                     "74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ==") as package:
        for name in ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "pyodide-lock.json"):
            (runtime / name).write_bytes(package.extractfile("package/" + name).read())
        # 将标准库作为模块加载，避免下载管理器接管压缩包请求。
        stdlib = package.extractfile("package/python_stdlib.zip").read()
        (runtime / "stdlib.js").write_text(
            'export default "data:application/octet-stream;base64,' + base64.b64encode(stdlib).decode() + '"',
            encoding="ascii",
        )


if __name__ == "__main__":
    build()
