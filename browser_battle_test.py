"""在隔离的临时浏览器中验证本机与静态版使用同一个动态模拟引擎。"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser_editor_test import native
from browser_test import site
from lineup_lab.battle_sim import demo_config, simulate


def exercise(browser, base, shots):
    ctx = browser.new_context(service_workers="block", viewport=dict(width=1400, height=980))
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda msg: print(msg.text[:400]) if msg.type == "error" else None)
    page.set_default_timeout(9000)
    page.goto(base)
    page.click("#openLab")
    desk = page.evaluate("d")
    page.click("#labBattle")
    page.wait_for_selector("#battleRun:enabled")
    assert "21 种对手" in page.inner_text("#battleVolume"), page.inner_text("#battleStatus")
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=shots/"start.png")

    def wait():
        page.wait_for_selector("#battleLab:not([aria-busy])", timeout=90000)
        assert not page.locator("#battleStatus.btError").count(), page.inner_text("#battleStatus")

    def run():
        page.click("#battleRun")
        wait()
        assert page.is_visible("#battleReplay"), page.inner_text("#battleStatus")
        with page.expect_download() as download:
            page.click("#battleExportResult")
        saved = json.loads(download.value.path().read_bytes())
        assert saved["result"] == simulate(saved["config"]), "浏览器与 Python 结果不一致"
        return saved

    result = run()
    assert result["result"]["summary"]["matches"] == 42
    assert page.locator("#battleReplay svg").count() == 1
    if shots:
        page.screenshot(path=shots/"summary.png")
    page.select_option("#battleKindFilter", label="命中")
    assert page.locator(".btLog").count()
    page.select_option("#battleEnemyMode", "0")
    page.uncheck("#battleMirror")
    page.fill("#battleHp0", "1000")
    page.fill("#battleRepeats", "2")
    assert not page.is_visible("#battleReplay")
    manual = run()
    assert manual["result"]["summary"]["matches"] == 2 and not manual["config"]["scenarios"]

    def upload(data):
        page.set_input_files("#battleFile", {"name": "config.json", "mimeType": "application/json",
                                            "buffer": json.dumps(data).encode()})
        wait()

    upload({"params": {"reductionCap": .65}})
    assert page.input_value("#battle-reductionCap") == "0.65"
    assert page.input_value("#battleHp0") == "1000"
    upload(result)
    assert json.loads(page.input_value("#battleJSON"))["seed"] == result["config"]["seed"]
    tower = demo_config()
    tower["teams"][0]["members"][1]["link"] = dict(maxRatio=2.5, allyBreak=20, enemyBreak=25)
    tower["teams"][1]["members"][0]["guard"] = 1
    upload(tower)
    assert page.get_by_label("上限倍率", exact=True).input_value() == "2.5"
    replay = run()["result"]["replay"]
    assert replay["events"][0]["manaMax"][0][1] == 100
    assert any(e["kind"] == "连携回复" and e["value"] == 25 for e in replay["events"])
    upload(demo_config())
    sample = run()
    assert len(sample["result"]["replay"]["rounds"]) == 3
    page.locator("#battleCalibration > summary").click()
    with page.expect_download() as blank:
        page.click("#battleTemplate")
    wait()
    observation = json.loads(blank.value.path().read_bytes())
    assert all(item["value"] is None for item in observation["rows"])
    observation.update(origin="示例", source="临时合成", gameVersion="合成样本",
                       rows=[dict(observation["rows"][0], value=12.5)],
                       candidates=[{"ppFloor": 2}, {"ppFloor": 1.2}])
    page.set_input_files("#battleObservationFile", dict(name="example.json", mimeType="application/json",
                         buffer=json.dumps(observation).encode()))
    wait()
    with page.expect_download() as patch:
        page.click("#battleExportPatch")
    assert json.loads(patch.value.path().read_bytes()) == {"params": {"ppFloor": 2}}
    assert json.loads(page.input_value("#battleJSON"))["params"]["ppFloor"] == .01
    for width in (1280, 820, 390, 360):
        page.set_viewport_size(dict(width=width, height=920))
        page.evaluate("document.getElementById('battlePlan').open=true")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), width
        if shots and width == 390:
            page.locator("#battleResult").scroll_into_view_if_needed()
            page.screenshot(path=shots/"mobile.png")
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    assert desk == page.evaluate("d")
    # 求解后再导入实际配装。原有模拟副本需手动确认覆盖，主工作台仍保持原样。
    page.set_viewport_size(dict(width=1360, height=900))
    page.evaluate("""()=>{
      d.grid='OOTXXX'+'OOXXXX'+'XXXXXX'.repeat(4)
      d.count=1;d.seconds=1;d.budget=0;d.strategy.lead=-1;d.mode='star'
      d.stock={'会心一击':[1,20]};d.required=['会心一击']
      d.people=[{...fresh(),roleId:90004001,styleId:2,logic:400,will:630,base:[500,510,350,400]}]
      form()
    }""")
    page.click("#solve")
    page.wait_for_selector("#inspectSynergy", timeout=60000)
    plan = page.evaluate("r")
    page.click("#openLab")
    page.click("#labBattle")
    page.on("dialog", lambda dialog: dialog.accept())
    page.click("#battleReload")
    bound = json.loads(page.input_value("#battleJSON"))["teams"][0]
    assert bound["members"][0]["role"] == 90004001
    assert bound["members"][0]["panel"] == plan["people"][0]["values"]
    assert bound["traits"][0]["name"] == "会心一击"
    assert run()["result"]["summary"]["matches"] == 42
    assert plan == page.evaluate("r")
    assert not errors, errors
    ctx.close()
    return result["result"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--shots", type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        results = []
        for server in (native(), site(None)):
            with server as base:
                results.append(exercise(browser, base, args.shots))
                print("OK", base, results[-1]["summary"])
        assert results[0] == results[1]
        browser.close()
