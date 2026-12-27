"""将公开的静态资源和浏览器求解所需的文件打包到 dist/site。"""

import base64
import hashlib
import json
import shutil
import tarfile
from pathlib import Path
from urllib.request import urlopen

from rules import BOXES, CARDS, SAMPLE, VARIANTS, WEIGHTS


def build():
    site = Path("dist/site")
    runtime = site / "runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    (site / "static").mkdir(exist_ok=True)
    for name in ("rules.py", "solver.py", "cards.json", "LICENSE"):
        shutil.copyfile(name, site / name)
    for name in ("style.css", "ui.js", "scan.js", "import.js", "pages.js", "worker.js"):
        shutil.copyfile(Path("static") / name, site / "static" / name)
    data = dict(boxes=BOXES, cards=CARDS, variants=VARIANTS, weights=WEIGHTS, sample=SAMPLE)
    (site / "data.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    html = Path("static/index.html").read_text(encoding="utf-8")
    html = html.replace('<script src="static/ui.js">', '<script src="static/pages.js"></script>\n<script src="static/ui.js">')
    html = html.replace('<div id="report">', '''<p>网页版在浏览器内限时试摆，结果为候选方案。
<a href="https://github.com/UtsumiEr1c3/VCircle_optimizer">下载本机版</a>可使用 OR-Tools 求解。</p>
<div id="report">''')
    (site / "index.html").write_text(html, encoding="utf-8")

    # 运行库随站点部署，玩家无需访问其他 CDN。
    archive = Path("dist/pyodide-314.0.8.tgz")
    if not archive.exists():
        with urlopen(f"https://registry.npmjs.org/pyodide/-/{archive.name}", timeout=60) as response:
            archive.write_bytes(response.read())
    expected = "74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ=="
    if hashlib.sha512(archive.read_bytes()).digest() != base64.b64decode(expected):
        raise ValueError("Pyodide checksum mismatch")
    with tarfile.open(archive) as package:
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
