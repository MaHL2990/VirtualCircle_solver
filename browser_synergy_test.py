"""协同评价独立试算、当前摆法、玩家副本、移动端和两个部署版本的回归检查。"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser_editor_test import native
from browser_test import site


def exercise(browser, url, shots):
    context = browser.new_context(service_workers="block", viewport={"width": 1366, "height": 930})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.set_default_timeout(7000)

    def capture(name):
        if shots:
            shots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=shots / (name + ".png"))

    def click(text):
        page.get_by_role("button", name=text, exact=True).click()

    page.goto(url)
    page.wait_for_selector("#openLab:enabled")
    game = page.evaluate("d")
    page.click("#editCards")
    page.locator('#ceList [title="放手一搏"]').click()
    page.locator('#ceTabs button').nth(2).click()
    page.fill("#ceLogic", "400")
    assert "+9.4%" in page.inner_text(".ceWin")
    page.evaluate("""async()=>{
        $('ceTabs').scrollIntoView({block:'start'})
        await Promise.all($('ceTabs').getAnimations({subtree:true}).map(a=>a.finished))
    }""")
    capture("card-trait")
    page.click("#ceClose")
    page.click("#openLab")
    page.wait_for_selector("#labFields .synMeta")
    page.click("#labSynergy")
    page.wait_for_selector("#synResults section")
    click("七海与星瞳示例")
    assert "0% → 30%" in page.inner_text(".synChain")
    assert page.locator(".synCheck").count() == 4
    assert "受限" in page.locator(".synCheck", has_text="星德斩").inner_text()
    assert "509.6" in page.inner_text(".synGrid")
    capture("synergy")
    page.locator("#synResources input").first.fill("1")
    assert "还差 1" in page.inner_text("#synResources")
    page.locator("#synResources input").first.fill("2")
    assert "已过资源门槛" in page.inner_text("#synResources")
    page.get_by_label("移除特性 暴言", exact=True).click()
    assert "0% → 0%" in page.inner_text(".synChain")
    page.get_by_label("移除特性 放手一搏", exact=True).click()
    page.locator(".synOption button", has_text="暴言").filter(has_text="放手一搏").click()
    assert "0% → 30%" in page.inner_text(".synChain")
    page.get_by_label("移除特性 暴言", exact=True).click()
    page.get_by_label("试加特性").select_option("暴言")
    page.get_by_label("对抗结果").select_option("破招")
    assert "547" in page.inner_text(".synGrid") and "392" in page.inner_text(".synGrid")
    page.get_by_label("变化的属性").select_option("3")
    inc = page.get_by_label("每档间隔")
    inc.fill("")
    assert page.is_visible("#synInvalid")
    inc.press_sequentially("15")
    assert "495" in page.inner_text(".synSamples")
    page.get_by_label("对抗结果").select_option("")
    page.locator(".synPick input").fill("390")
    assert page.locator(".synChain").count() == 0
    page.locator(".synPick input").fill("300")
    for width in (1366, 1024, 820, 760, 390, 360):
        page.set_viewport_size(dict(width=width, height=920))
        bad = page.evaluate("""()=>[...document.querySelectorAll('#synergyLab section,#lab header button,.synCheck,.synSamples')]
            .filter(n=>n.scrollWidth>n.clientWidth+2||n.getBoundingClientRect().right>innerWidth+1)
            .map(n=>[n.id,n.className,n.scrollWidth,n.clientWidth])""")
        assert not bad, (width, bad)
        if width == 390:
            page.evaluate("window.scrollTo(0,0)")
            capture("synergy-mobile")
    page.set_viewport_size(dict(width=1366, height=930))
    click("扇宝示例")
    assert "格挡 +80" in page.inner_text("#synResults")
    assert "0.3 行动值" in page.inner_text("#synResults")
    page.locator(".synEvents input").first.fill("4")
    assert "0.36 行动值" in page.inner_text("#synResults")
    click("添加试算角色")
    assert page.locator(".synIndex").count() == 2
    click("移除此人")
    assert page.locator(".synIndex").count() == 1
    actor = page.locator(".synPick select").first
    assert "伊万" not in actor.inner_text()
    actor.select_option("90009001")
    page.locator(".synPick input").fill("630")
    page.get_by_label("抗压喵状态").select_option("pillar")
    assert "660" in page.inner_text(".synGrid")
    page.get_by_label("抗压喵状态").select_option("gloom")
    assert "385" in page.inner_text(".synGrid")
    page.get_by_label("机体风格").select_option("2")
    assert "恢复 2 点行动值" in page.inner_text("#synResults")
    assert "连携上限 250%" in page.inner_text(".synSkillList")
    assert "带你菲" not in page.inner_text(".synSkillList")
    page.locator(".synPick input").fill("1300")
    resources = page.locator("#synResources")
    resources.get_by_label("我方全队被破防次数").fill("2")
    resources.get_by_label("敌方全队被破防次数").fill("3")
    assert "2 次可回复 40 点" in page.inner_text(".synSkillList")
    assert "3 次可回复 75 点" in page.inner_text(".synSkillList")
    actor.select_option("90007001")
    assert "强化连携直伤 200%" in page.inner_text(".synSkillList")
    actor.select_option("90010001")
    resources.get_by_label("敌方在场角色的饥饿").fill("2")
    assert "还差 1" in resources.inner_text()
    resources.get_by_label("敌方在场角色的饥饿").fill("3")
    assert "已过资源门槛" in resources.inner_text() and "单次概率 50%" in resources.inner_text()
    page.get_by_label("机体风格").select_option("2")
    resources.get_by_label("累计吞吃队友次数").fill("3")
    assert "2 层合计 +50%" in page.inner_text(".synSkillList")
    page.locator(".synPick input").fill("630")
    actor.select_option("90013001")
    page.locator("#synResources").get_by_label("白神遥Haruka · 豹击率", exact=True).fill("10")
    assert "转化前全队增伤 4%" in page.inner_text("#synResources")
    assert "释放后改为全队减伤 4%" in page.inner_text("#synResources")
    page.locator("#synResources").get_by_label("白神遥Haruka · 豹击率转为减伤").fill("1")
    assert "增伤已暂停" in page.inner_text(".synSkillList")
    page.get_by_label("机体风格").select_option("2")
    page.locator("#synResources").get_by_label("白神遥Haruka · 我方 1 号位豹复心").fill("6")
    assert "基础伤害 200%" in page.inner_text("#synResources")
    assert "已过资源门槛" in page.inner_text("#synResources")
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    assert game == page.evaluate("d")
    # 模拟只导入玩家副本，校验试算使用当前概率。
    value = page.evaluate("RoleValues")
    node = next(g for e in value["entries"] for g in e["growth"] if g["id"] == 990004023)
    next(a for a in node["args"] if a["key"] == "fpCounterChance")["value"] = 0.25
    page.click("#openLab")
    page.set_input_files("#labFile", dict(name="role.json", mimeType="application/json",
                                          buffer=json.dumps(value).encode()))
    page.wait_for_selector('#labPlayer[aria-pressed="true"]')
    page.click("#labSynergy")
    click("七海与星瞳示例")
    assert "0% → 15%" in page.inner_text(".synChain")
    page.click("#labEditor")
    page.click("#labOriginal")
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    page.evaluate("""()=>{
      d.grid='OOTXXX'+'OOXXXX'+'XXXXXX'.repeat(4)
      d.count=1;d.seconds=1;d.budget=0;d.strategy.lead=-1;d.mode='star'
      d.stock={'放手一搏':[1,20]};d.required=['放手一搏']
      d.people=[{...fresh(),roleId:90004001,styleId:2,logic:400,will:300,base:[500,510,350,400]}]
      form()
    }""")
    page.click("#solve")
    page.wait_for_selector("#inspectSynergy", timeout=45000)
    plan = page.evaluate("r")
    page.click("#inspectSynergy")
    page.wait_for_selector("#synResults section")
    assert "当前摆法" in page.inner_text("#synOrigin")
    assert page.get_by_label("移除特性 放手一搏").is_visible()
    assert str(plan["people"][0]["values"][0]) in page.inner_text(".synGrid")
    page.get_by_label("比较范围").select_option("layout")
    assert "原 500" in page.inner_text(".synGrid")
    page.get_by_label("比较范围").select_option("all")
    assert "原 500" in page.inner_text(".synGrid")
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    assert page.evaluate("r") == plan
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--native", action="store_true")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        for server in ([native()] if args.native else [native(), site(None)]):
            with server as base:
                exercise(browser, base, args.shots)
                print("OK", base)
        browser.close()
