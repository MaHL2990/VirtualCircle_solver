"""使用隔离浏览器验证实验页、玩家文件和模型推理。先运行 build_pages.py。"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser_editor_test import native
from browser_test import site


def exercise(browser, url, shots=None):
    context = browser.new_context(service_workers="block", viewport={"width": 1366, "height": 850})
    page = context.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("dialog", lambda dialog: dialog.accept())

    def screenshot(name):
        if shots:
            shots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=shots / (name + ".png"))

    def export(selector):
        with page.expect_download() as event:
            page.click(selector)
        return json.loads(event.value.path().read_bytes())

    def upload(selector, content):
        page.set_input_files(selector, dict(name="test.json", mimeType="application/json",
                                            buffer=json.dumps(content).encode()))

    page.goto(url)
    page.wait_for_selector("#openLab:enabled")
    assert not page.is_visible("#lab")
    game = page.evaluate("d")
    screenshot("workbench")
    page.click("#openLab")
    page.wait_for_selector("#labFields input")
    first = page.get_by_label("小星星 · 初始星星层数", exact=True)
    assert first.input_value() == "4" and not first.is_editable()
    assert page.locator("#labRoles button").count() == 13
    screenshot("skills")
    old_tab = page.context.new_page()
    old_tab.goto(url + "#learning")
    old_tab.wait_for_selector("#labEnabled")
    page.click("#labPlayer")
    first.fill("7")
    page.get_by_label("小星星 · 解锁意志", exact=True).fill("33")
    page.click('#labKinds [data-kind="ultimate"]')
    page.locator("#labFields details summary").first.click()
    page.locator("#labFields details input").first.fill("1.37")
    screenshot("ultimate")
    page.click('#labKinds [data-kind="growth"]')
    page.fill("#labWill", "30")
    page.fill("#labStars", "39")
    assert "+45" in page.inner_text("#labGain")
    page.get_by_label("生存担当 · 抗压", exact=True).fill("20")
    assert "+60" in page.inner_text("#labGain")
    page.click("#labSave")
    page.wait_for_selector("#labNotice")
    old_tab.click("#labEnabled")
    old_tab.wait_for_selector("#labNotice.error")
    assert not old_tab.is_checked("#labEnabled")
    old_tab.close()
    edited = export("#labExport")
    assert edited["entries"][0]["growth"][0]["args"][0]["value"] == 7
    assert next(a for a in edited["entries"][0]["growth"][4]["args"] if a.get("damage"))["value"] == 1.37
    page.reload()
    page.wait_for_selector('#labPlayer[aria-pressed="true"]')
    assert first.input_value() == "7"
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    assert "33 小星星" in page.text_content("#techniques") and game == page.evaluate("d")
    page.click("#openLab")
    page.click("#labOriginal")
    assert first.input_value() == "4"
    page.click("#labPlayer")
    page.click("#labResetStyle")
    page.click("#labSave")
    assert first.input_value() == "4"
    upload("#labFile", edited)
    page.wait_for_function("document.querySelector('#labNotice').textContent.includes('已导入')")
    assert first.input_value() == "7"
    edited["entries"][0]["role"] = -1
    upload("#labFile", edited)
    page.wait_for_selector("#labNotice.error")
    assert first.input_value() == "7"
    page.click("#labOriginal")
    for width in (1366, 1024, 820, 390, 360):
        page.set_viewport_size(dict(width=width, height=850))
        # 顶栏使用延伸到视口两端的全宽背景，检查可见按钮和面板的实际边界。
        overflow = page.evaluate("""()=>[...document.querySelectorAll('#lab section,#lab header button,#labFields')]
            .filter(el=>el.scrollWidth>el.clientWidth+2||el.getBoundingClientRect().right>innerWidth+1)
            .map(el=>[el.id,el.className,el.scrollWidth,el.clientWidth])""")
        assert not overflow, (width, overflow)
        assert page.evaluate("""()=>[...document.querySelectorAll('#labRoles button')]
            .every(b=>b.scrollWidth<=b.clientWidth+1)"""), width
        if width == 390:
            screenshot("mobile")
    page.set_viewport_size(dict(width=1366, height=850))
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    page.evaluate("""()=>{
      d.grid='OOTOOX'+'OOXOOX'+'XXXXXX'+'OOXXXX'+'OOXXXX'+'XXXXXX'
      d.count=3;d.seconds=1;d.budget=0;d.strategy.lead=-1;d.mode='star'
      d.stock={'钢铁意志':[1,15],'洞察要害':[1,25],'直觉闪身':[1,20]}
      d.people=RoleCatalog.slice(0,4).map((c,i)=>({...fresh(),name:c.name,roleId:c.id,styleId:1,
        will:400,attack:10+i*30,pressure:400+i*100,base:[40,50,60,70]}))
      form()
    }""")
    page.click("#openLab")
    page.click("#labPolicy")
    page.check("#labEnabled")
    screenshot("policy")
    page.click("#labRun")
    page.wait_for_selector("#labAdvice .labLead", timeout=45000)
    assert "规则预览" in page.inner_text("#labAdvice")
    assert "替补" in page.inner_text("#labAdvice")
    assert page.locator("#labAdvice .labTeam span").count() == 3
    assert page.is_disabled("#labView") and "建议主手" in page.inner_text("#report")
    page.click("#toggle")
    assert not page.is_disabled("#labView")
    page.click("#labView")
    page.click("#labAdvice summary")
    trial = export("#labAdvice details button")
    assert trial["source"] == "rule" and trial["outcome"] is None and not trial["adopted"]
    assert trial["action"]["lead"] == 3 and len(trial["action"]["cards"]) == 1
    screenshot("suggestion")
    page.click("#openLab")
    page.click("#labPolicy")
    page.click("#policyLab summary")
    template = export("#labTemplate")
    upload("#labModelFile", template)
    page.wait_for_selector("#labNotice.error")
    # 非训练权重，用相反的偏好确认导入的文件真正参与决策。
    template["name"] = "测试用权重"
    template["weights"]["leadAttack"] = -1
    upload("#labModelFile", template)
    page.wait_for_selector("#labRemoveModel")
    page.reload()
    page.wait_for_selector("#labRemoveModel")
    assert page.is_checked("#labEnabled")
    page.click("#labRun")
    page.wait_for_selector("#labAdvice .labLead", timeout=45000)
    assert "模型建议" in page.inner_text("#labAdvice")
    assert "星瞳" in page.inner_text("#labAdvice .labLead")
    if not page.is_disabled("#labView"):
        page.click("#labView")
    page.click("#labAdvice summary")
    decision = export("#labAdvice details button")
    assert decision["source"] == "model" and decision["action"]["lead"] == 0
    assert sorted(a["index"] for a in decision["action"]["team"]) == sorted(page.evaluate("r.people.map(a=>a.index)"))
    assert page.evaluate("d.strategy.lead===-1 && d.people.length===4")
    page.click("#openLab")
    page.click("#labPolicy")
    page.uncheck("#labEnabled")
    page.click("#labBack")
    page.click("#solve")
    page.wait_for_selector("#plans button", timeout=30000)
    assert not page.is_visible("#labAdvice") and page.evaluate("!('experimentChoices' in r)")
    page.evaluate("""()=>{
      const key=gameKey(data.dbVersion),stored=JSON.parse(localStorage.getItem(key))
      delete stored.d.strategy
      localStorage.setItem(key,JSON.stringify(stored))
      history.replaceState(null,'','#learning')
    }""")
    page.reload()
    page.wait_for_selector("#labEnabled")
    assert page.evaluate("d.strategy.lead===-1")
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--shots", type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        for server in (native(), site(None)):
            with server as url:
                exercise(browser, url, args.shots)
                print("OK", url)
        browser.close()
