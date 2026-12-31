"""三人组队搜索的隔离浏览器回归。本机与静态两种部署共用同一组输入。"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser_editor_test import native
from browser_test import site


def exercise(browser, base, shots):
    ctx = browser.new_context(service_workers="block", viewport=dict(width=1400, height=980))
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(9000)

    def capture(name):
        if shots:
            shots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=shots / (name + ".png"))

    def enter():
        page.click("#openLab")
        page.click("#labSynergy")
        page.click("#openTrios")
        page.wait_for_selector("#trioLab")

    def wait():
        page.wait_for_selector("#trioRun:enabled", timeout=120000)
        assert page.is_visible("#trioRank button"), page.inner_text("#trioStatus")
        assert page.locator("#trioDetail .trioMember").count() == 3

    def export():
        with page.expect_download() as event:
            page.click("#trioExport")
        saved = json.loads(event.value.path().read_bytes())
        assert saved["scenarios"] == saved["result"]["scenarios"]
        return saved

    def back():
        page.click("#trioBack")
        page.wait_for_selector("#synResults section")
        page.click("#labBack")
        page.wait_for_selector("#workbench")

    page.goto(base)
    page.wait_for_selector("#openLab:enabled")
    desk = page.evaluate("d")
    enter()
    wait()
    saved = export()
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
        (shots / "result.json").write_text(json.dumps(saved, ensure_ascii=False, indent=2), encoding="utf-8")
    assert len(saved["scenarios"]) == 21
    assert not saved["options"]["locks"] and saved["options"]["pool"] == "all"
    rows = saved["result"]["rows"]
    assert len(rows) > 1
    for row in rows:
        assert len(row["team"]) == len({m["role"] for m in row["team"]}) == 3
        assert row["boxes"] and 0 <= row["score"] <= 100
    assert page.locator("#trioDetail .trioBox").count() == len(rows[0]["boxes"])
    assert page.locator("#trioDetail .trioCard").count() == len(rows[0]["cards"])
    assert page.locator("#trioDetail .trioLink").count() == len(rows[0]["links"])
    capture("start")
    page.select_option("#trioMode", "top")
    assert page.locator("#trioRank button").count() == len(saved["result"]["top"])
    page.select_option("#trioMode", "rows")
    page.locator("#trioRank button").nth(1).click()
    assert page.locator("#trioRank button").nth(1).get_attribute("aria-pressed") == "true"
    pick = rows[1]["team"]
    assert page.locator(".trioMember strong").all_text_contents() == [m["name"] for m in pick]
    page.locator("#trioDetail").scroll_into_view_if_needed()
    capture("team")
    page.evaluate("""() => document.querySelectorAll('#trioLab details').forEach(n=>n.open=true)""")
    for width in (1366, 1024, 840, 760, 390, 360):
        page.set_viewport_size(dict(width=width, height=940))
        overflow = page.evaluate("""()=>[...document.querySelectorAll(
          '#trioLab section,#trioLab div,#trioLab button,#lab header button')]
          .filter(el=>el.scrollWidth>el.clientWidth+2||el.getBoundingClientRect().right>innerWidth+1)
          .map(el=>[el.id,el.className,el.scrollWidth,el.clientWidth])""")
        assert not overflow, (width, overflow)
        if width == 390:
            page.evaluate("document.getElementById('trioSummary').scrollIntoView()")
            capture("mobile")

    page.set_viewport_size(dict(width=1360, height=940))
    page.click("#trioLockLead")
    wait()
    assert page.input_value("#trioRole0") == str(pick[0]["role"])
    assert page.input_value("#trioStyle0") == str(pick[0]["style"])
    assert page.is_checked("#trioLead0")
    assert all((r["team"][0]["role"], r["team"][0]["style"]) == (pick[0]["role"], pick[0]["style"])
               for r in export()["result"]["rows"])
    for i, member in enumerate(pick[1:], 1):
        page.select_option(f"#trioRole{i}", str(member["role"]))
        page.select_option(f"#trioStyle{i}", str(member["style"]))
    assert page.is_disabled("#trioExport")
    page.fill("#trioLogic", "800")
    page.click("#trioRun")
    wait()
    locked = export()
    assert locked["options"]["logic"] == 800
    assert len(locked["options"]["locks"]) == 3
    for row in locked["result"]["rows"]:
        assert {(m["role"], m["style"]) for m in row["team"]} == {(m["role"], m["style"]) for m in pick}
    # 同一事件循环内先发起搜索再停止，避免短任务在两次浏览器请求间完成。
    page.evaluate("""() => {
      document.getElementById('trioReset').click()
      document.getElementById('trioRun').click()
      document.getElementById('trioCancel').click()
    }""")
    assert "已停止" in page.inner_text("#trioStatus")
    assert page.is_enabled("#trioRun") and page.is_disabled("#trioExport")
    back()
    assert page.evaluate("d") == desk

    # 隔离页构造三人工作台，检查已锁风格、主手和副手限制。
    page.evaluate("""members => {
      d.people=members.map((m,i)=>({...fresh(),roleId:m.role,styleId:m.style,lockStyle:true,
        will:630,base:[400,400,400,400],deputy:i===1}))
      d.strategy.lead=0
      d.count=3
      form()
    }""", pick)
    bound = page.evaluate("d")
    enter()
    page.select_option("#trioPool", "desk")
    assert page.is_disabled("#trioWill") and page.is_disabled("#trioBase")
    assert page.is_disabled("#trioRole0") and page.is_checked("#trioLead0")
    page.select_option("#trioRole1", str(pick[1]["role"]))
    assert page.is_disabled("#trioStyle1") and page.is_disabled("#trioLead1")
    page.click("#trioRun")
    wait()
    actual = export()
    assert actual["options"]["pool"] == "desk"
    for row in actual["result"]["rows"]:
        assert row["team"][0]["role"] == pick[0]["role"]
        assert {(m["role"], m["style"]) for m in row["team"]} == {(m["role"], m["style"]) for m in pick}
    back()
    assert page.evaluate("d") == bound
    assert not errors, errors
    ctx.close()
    return saved, locked, actual


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--native", action="store_true")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        outputs = []
        for name, server in (("native", native()), ("static", site(None))):
            if args.native and name != "native":
                break
            with server as base:
                outputs.append(exercise(browser, base, args.shots / name if args.shots else None))
                print("OK", base, outputs[-1][0]["result"]["stats"])
        if not args.native:
            assert outputs[0] == outputs[1], "本机与静态站的组队搜索结果不一致"
        browser.close()
