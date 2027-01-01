"""在真实静态站对照 Flask 与浏览器。先运行 python build_pages.py。"""

import argparse
import http.server
import json
import threading
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import sync_playwright

from app import app
from card_db import DB_VERSION
from rules import CARDS, SAMPLE, WEIGHTS, rating, score
from test_optimizer import game
from test_team import trait_game


def cases():
    # 与 test_brute_force 的穷举输入相同。
    small = game([0, 1, 2, 6, 7, 8, 12, 13],
                 {"限流": [1, 25], "贴贴": [1, 15], "鲸落": [1, 15], "精准格挡": [1, 20]})
    small["grid"] = "OOT" + small["grid"][3:]
    small["people"][0]["base"] = [10, 2, 0, 4]
    for mode in ("sum", "star", "min", "top3", "mix"):
        yield mode, dict(small, mode=mode)
    weighted = game([0,1,2,3,4,6,7,9,10], {"钢铁意志":[1,15], "洞察要害":[1,25], "直觉闪身":[1,20]},
                    mode="team", plans=3, count=2,
                    strategy=dict(lead=1, focus=["格挡"], scope="average", share=70, highest="会心"))
    weighted["people"] = [dict(weighted["people"][0], weight=1, base=[0,20,0,0]),
                          dict(weighted["people"][0], weight=3, focus=["会心","闪避"], base=[0,0,50,0])]
    yield "focus", weighted
    yield "trait-tie", dict(trait_game(), plans=3)
    three = game([0,1,2,6,7], {"钢铁意志":[1,15], "洞察要害@2":[1,25], "战歌起":[1,25]},
                 mode="team", plans=3, strategy=dict(lead=-1, highest="破招"))
    three["people"][0]["base"] = [90,0,0,0]
    yield "directions", three
    # 买一张指定特性卡需要卖出一张。两种原持卡效果相同，应优先卖绿卡。
    offer = game([], {"钢铁意志": [1, 1], "记仇": [1, 1]}, grid="OOTXXXOOXXXXOXXXXX"+"X"*18,
                 shop={"摸头闪避": 1}, pt=90, allowSell=True, required=["摸头闪避"], mode="star")
    yield "trade", offer
    yield "trade-mix", dict(offer, mode="mix")
    yield "path", game([], {"摸头闪避": [1, 20]}, required=["摸头闪避"],
                       grid="OOLSXX" + "OOLXXX" + "X" * 24, budget=3)
    team = game([0, 1, 2, 3, 4, 6, 7, 9, 10, 24, 25, 30, 31],
                {"洞察要害": [1, 25]}, count=3, box="三角进攻", mode="star")
    team["people"] *= 3
    yield "team", team
    four = game([0,1,3,4,6,7,9,10,18,19,21,22,24,25,27,28], {},
                mode="sum", count=0, strategy=dict(lead=3), teamSense=39996)
    four["people"] = [dict(four["people"][0], base=[(i+1)*100 if i==j else 0 for j in range(4)])
                      for i in range(4)]
    yield "four", four
    yield "roster", game([0,1,2,6,7,8], {"限流":[1,25], "年功序列":[1,25]},
                         mode="star", box="区域骑士", teamSense=1382)
    yield "breakthrough", game([0, 1, 6, 7, 2, 8, 14, 20, 35],
                              {"战歌起": [4, 24], "钢铁意志": [1, 15]}, box="合锋破阵")
    floors = game([0, 1, 6, 7], {}, minScores={"attack": 7.51})
    person = floors["people"][0]
    floors["people"] = [dict(person, base=[100, 100, 100, 20]), dict(person, base=[50, 50, 50, 20], attack=80)]
    yield "floors", floors
    yield "cards", game([0, 1, 2, 6, 7], {k: [1, 25] for k in CARDS}, mode="star")
    yield "levels", dict(small, mode="mix", required=["加厚钢板"],
                         stock={"加厚钢板@9": [1, 30], "心之壁@2": [1, 25],
                                "闪闪发光@7": [1, 30], "情绪雪崩@4": [1, 30]})
    yield "upper", dict(SAMPLE, mode="sum", stock=dict(sorted(SAMPLE["stock"].items())))
    yield "demo-sum", dict(SAMPLE, mode="sum", seconds=12)
    yield "demo", SAMPLE


class StaticSite(http.server.SimpleHTTPRequestHandler):
    # 与 github.io 一样部署在子目录，服务端不设置任何隔离头。
    # Windows 的注册表有时把 .mjs 映射成 text/plain，Chrome 会拒绝加载。
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def translate_path(self, path):
        return super().translate_path(path.removeprefix("/VCircle_optimizer"))

    def log_message(self, *args):
        pass


@contextmanager
def site(url):
    if url:
        yield url.rstrip("/") + "/"
        return
    assert Path("dist/site/index.html").exists(), "请先运行 python build_pages.py"
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0),
            lambda *args: StaticSite(*args, directory="dist/site")) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/VCircle_optimizer/"
        finally:
            server.shutdown()


def verify(d, r):
    assert "error" not in r, r.get("error")
    units = {u["index"]: u["pos"] for u in r["people"]}
    cards = {int(p): c["code"] for p, c in r["cards"].items()}
    check = score(d, units, cards, r["unlock"])
    for k in ("metrics", "total", "people", "best", "bonus", "unlock"):
        assert r[k] == check[k], (k, r[k], check[k])
    assert {int(p): c for p, c in r["cards"].items()} == check["cards"]
    assert r.get("trade") == check.get("trade")
    if d["mode"] == "mix":
        parts = rating(check["metrics"], r["reference"])
        assert r["parts"] == {k: v / 10000 for k, v in parts.items()}
        assert all(r["parts"][k] >= v for k, v in d.get("minScores", {}).items())
        check["values"]["mix"] = sum(parts.values()) / 10000
    assert r["values"] == check["values"]


def log(label, name, d, r):
    verify(d, r)
    if name == "trait-tie":
        assert (r["values"]["team"], r["total"], r["metrics"]["traits"], r["unlock"]) == (250, 5, 2, [15])
    if name == "four":
        assert r["values"]["sum"] == 900 and {a["index"] for a in r["people"]} == {1, 2, 3}
    if d.get("plans") == 3:
        rows = [r, *r["alternatives"]]
        assert sorted(t for row in rows for t in row["directions"]) == ["output","overall","survival"]
        if name == "directions":
            assert len(rows) == 3 and rows[1]["attackTarget"] == 41.72 and rows[2]["metrics"]["pressure"] == 415200
        if name == "focus":
            assert len(rows) == 2 and "survival" in r["directions"]
        for alt in r["alternatives"]:
            verify(d, alt)
    t = r["timing"]
    print(label, name, t["workers"], t["calls"], t["seed_ms"], t["model_ms"], t["solve_ms"],
          t["call_ms"], r["elapsed"], r["values"][d["mode"]], r["total"], r["optimal"], flush=True)


def open_page(browser, url, isolated):
    page = browser.new_page(service_workers="allow" if isolated else "block")
    errors = []
    page.on("pageerror", lambda error: errors.append(error.stack or str(error)))
    page.on("requestfailed", lambda req: errors.append((req.url, req.failure))
            if req.resource_type == "script" and req.failure != "net::ERR_ABORTED" else None)
    page.goto(url, wait_until="commit")
    if isolated:
        page.wait_for_function("self.crossOriginIsolated && !!document.querySelector('#solve')", timeout=15000)
    page.wait_for_function("!document.body.inert && !!document.querySelector('#solve')?.onclick")
    assert page.evaluate("crossOriginIsolated") == isolated
    assert not errors, errors
    assert page.evaluate("""()=>[RoleFiles, LineupPolicy, Synergy, SkillEffects, TraitEffects,
        LineupRank, Experiment].every(api=>typeof api==='object'&&api!==null)""")
    page.on("pageerror", lambda error: print("JS error:", error))
    return page


def query(page, d):
    return page.evaluate("""async d=>{
      const attempts=[]
      const result=await window.solveInBrowser(d,n=>attempts.push(n))
      return {...result,attempts}
    }""", d)


def check_review(page):
    # 在单独的页面调用真实校验 Worker，按棋盘修正一个差两星的副本。
    original = page.evaluate("JSON.stringify(d)")
    page.click("#reviewBoard")
    page.locator("#brGrid button").nth(2).click()
    name = page.locator("#brRows .cardSearch")
    name.fill("记仇")
    name.press("Enter")
    page.wait_for_function("document.querySelector('#brTotal').textContent.endsWith('★')")
    amount = int(page.inner_text(".brValue").rstrip("★"))
    page.fill('#brRows input[type="number"]', str(amount + 2))
    page.wait_for_function("document.querySelector('#brDelta').textContent==='-2'")
    page.select_option('#brRows select[aria-label$="等级"]', "记仇@3")
    page.wait_for_function("document.querySelector('#brDelta').textContent==='0'")
    assert not page.locator(".brMismatch").count()
    page.click("#brDone")
    assert original == page.evaluate("JSON.stringify(d)")


def compare(url, channel):
    inputs = dict(cases())
    rows = {}
    print("backend case threads calls seed_ms model_ms solve_ms call_ms elapsed_s value stars optimal")
    client = app.test_client()
    for name, d in inputs.items():
        # Flask 的 json= 参数会排序库存键，改变启发式搜索顺序。
        r = client.post("/solve", data=json.dumps(d), content_type="application/json").get_json()
        log("native", name, d, r)
        rows[name] = [r]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel)
        for isolated in (True, False):
            page = open_page(browser, url, isolated)
            check_review(page)
            page.fill("#teamSense", "1382")
            assert "全队 1382" in page.inner_text("#senseHint")
            page.fill("#teamSense", "")
            assert "上阵估算" in page.inner_text("#senseHint")
            page.fill("#choose", "没有这张卡")
            assert page.is_disabled("#add")
            page.fill("#choose", "xzb")
            page.press("#choose", "Enter")
            assert page.input_value("#choose") == "心之壁"
            page.locator("details:has(#cardInfo) summary").click()
            page.select_option("#previewLevel", "2")
            page.fill("#previewLogic", "235")
            assert "1.35%" in page.inner_text("#cardInfo")
            assert "155.2%" in page.inner_text("#traitInfo")
            page.click("#add")
            level = page.locator('select[aria-label="调整一张心之壁的等级"]')
            assert level.input_value() == "心之壁"
            level.select_option("心之壁@9")
            assert level.input_value() == "心之壁@9"
            assert page.input_value("#cap") == "25"
            assert "卡库版本" in query(page, dict(inputs["star"], dbVersion="stale"))["error"]
            for name, d in inputs.items():
                r = query(page, dict(d, dbVersion=DB_VERSION))
                log("browser", name, d, r)
                threads = r["timing"]["workers"]
                assert r["attempts"] == [threads] and (threads > 1 if isolated else threads == 1)
                if name == "upper":
                    assert r["timing"]["calls"] == 0
                else:
                    expected_calls = 6 if d["mode"] == "mix" else 1
                    expected_calls += d.get("plans", 1) - 1
                    if d.get("shop"):
                        assert r["trade"] == rows[name][0]["trade"]
                        assert r["trade"]["cost"] == 120 and r["trade"]["balance"] == 0
                        expected_calls += 1
                    # 达到上界可提前返回；综合模式已证最优的基准无需重复搜索。
                    calls = r["timing"]["calls"]
                    if r["method"] == "bound":
                        assert calls == 0 and r["optimal"] and r["bound"] == r["values"][d["mode"]]
                    else:
                        stages = r["timing"]["stages"]
                        assert len(stages) == calls and 1 <= calls <= expected_calls
                        assert any(s["phase"] == ("mix" if d["mode"] == "mix" else "primary") for s in stages)
                        if d.get("shop"):
                            assert stages[-1]["phase"] == "expense"
                native = rows[name][0]
                if name != "demo" or (r["optimal"] and native["optimal"]):
                    assert r["optimal"] and native["optimal"], name
                    assert r.get("reference") == native.get("reference"), name
                    assert r.get("bound") == native.get("bound"), name
                    for key in (d["mode"], "star"):
                        assert r["values"][key] == native["values"][key], name
                    if d["mode"] == "team":
                        assert r["metrics"]["traits"] == native["metrics"]["traits"], name
                    assert len(r["unlock"]) == len(native["unlock"]), name
                rows[name].append(r)
            star = rows["star"][-1]
            hint = dict(units=[[u["index"], u["pos"]] for u in star["people"]],
                        cards=[[int(p), c["code"]] for p, c in star["cards"].items()], unlock=star["unlock"])
            hinted = query(page, dict(inputs["star"], starHint=hint))
            verify(inputs["star"], hinted)
            assert hinted["optimal"] and hinted["total"] == star["total"]
            impossible = dict(inputs["floors"], minScores={"traits": 0.01})
            assert "最低分" in query(page, impossible)["error"]
            assert "输入" in query(page, dict(SAMPLE, seconds=0))["error"]
            if isolated:
                page.locator("#solve").click()
                page.wait_for_function("!document.querySelector('#solve').disabled")
                assert "CP-SAT" in page.locator("#status").inner_text()
                assert page.locator("#report").inner_text()
            page.close()

        # 首次加载失败后以新 Worker 重试单线程。
        page = open_page(browser, url, True)
        page.context.route("**/ortools/browser/cp-sat.js", lambda route: route.abort(), times=1)
        r = query(page, inputs["star"])
        verify(inputs["star"], r)
        assert len(r["attempts"]) == 2 and r["attempts"][0] > 1 and r["attempts"][1] == 1, r["attempts"]
        assert r["timing"]["workers"] == 1 and r["optimal"]
        page.close()

        # 强制 CP-SAT 加载失败，Pyodide 和启发式搜索仍可用。
        page = open_page(browser, url, False)
        page.route("**/ortools/browser/cp-sat.js", lambda route: route.abort())
        d = dict(inputs["star"], seconds=1)
        r = query(page, d)
        verify(d, r)
        assert r["attempts"] == [1, 0] and r["fallback"] and not r["optimal"]
        d = dict(inputs["trait-tie"], seconds=1)
        r = query(page, d)
        verify(d, r)
        assert r["fallback"] and r["metrics"]["traits"] == 2 and r["unlock"] == [15]
        page.close()
        browser.close()

    reference = {k: max(r["reference"][k] for r in rows["demo"]) for k in WEIGHTS}
    print("demo common reference", reference)
    print("demo comparable scores (native / multi / single)",
          [sum(rating(r["metrics"], reference).values()) / 10000 for r in rows["demo"]])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", help="已部署本分支的静态站根地址，默认本地 dist/site")
    parser.add_argument("--channel", default="chrome", help="chrome 或 chromium")
    args = parser.parse_args()
    with site(args.url) as url:
        compare(url, args.channel)
