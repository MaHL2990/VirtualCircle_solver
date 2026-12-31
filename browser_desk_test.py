"""在独立浏览器中验证主页面。先用 build_pages.py 更新静态站。"""
import argparse

from playwright.sync_api import sync_playwright

from browser_editor_test import native
from browser_test import site

# 人工绘制定位色块与数字，粘贴真实 PNG，完整调用识别器，不依赖用户截图。
PASTE_STATS = """async()=>{
  const c=document.createElement('canvas');c.width=410;c.height=680
  const g=c.getContext('2d');g.fillStyle='#1e2635';g.fillRect(0,0,410,680)
  const y=480,x=76
  ;['#fa406e','#50b2f3','#fef741','#b8a6fb'].forEach((col,i)=>{g.fillStyle=col;g.fillRect(x-13,y-13+[0,45,91,137][i],26,26)})
  g.font='30px Arial'
  const vals=['784','655','308','51','879','44','90','128','134']
  ;[-421,-383,-345,-231,-193,-1,45,91,137].forEach((dy,i)=>{
    g.fillStyle=i<3?'white':'#fff667'
    const xx=x-24+(i<3?128:i<5?94:137)+6
    const val=i<3?'('+vals[i]+')':vals[i]
    Array.from(val).forEach((ch,j)=>g.fillText(ch,xx+j*21,y+dy+11))
  })
  const file=new File([await new Promise(ok=>c.toBlob(ok))],'panel.png',{type:'image/png'})
  const data=new DataTransfer();data.items.add(file)
  document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
}"""


def exercise(browser, url):
    page = browser.new_page(service_workers="block", viewport=dict(width=1366, height=768))
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(url)
    page.wait_for_selector("#people input")
    assert page.input_value("#mode") == "team"
    assert page.locator("#solve").bounding_box()["y"] < 720
    page.fill("#seconds", "6")
    page.click("#solve")
    page.wait_for_selector("#plans button:nth-child(3)", timeout=40000)
    assert page.locator("#plans button span").all_text_contents() == ["全队综合", "主手输出", "生存优先"]
    assert page.evaluate("""()=>{
        const [out,def]=r.alternatives
        return out.attackTarget>r.attackTarget && def.metrics.pressure>r.metrics.pressure
    }""")
    page.click("#plans button:nth-child(2)")
    assert page.evaluate("r===cache.team.alternatives[0]")
    assert page.locator(".comparison button").count() == 3
    page.click(".comparison button:nth-of-type(3)")
    assert page.evaluate("r===cache.team.alternatives[1] && $('title').textContent.includes(r.total+' ★')")
    page.click("#reset")
    assert page.input_value("#lead") == "-1" and page.input_value("#duty") == "member"
    page.select_option("#box", "通用")
    page.click("#addUnit")
    page.fill("#roleSearch", "七海")
    page.click("#roleList button")
    page.click("#addUnit")
    page.fill("#roleSearch", "扇宝")
    page.click("#roleList button")
    assert page.input_value("#count") == "2"
    assert "副手" not in page.inner_text("#unitTabs")
    page.select_option("#duty", "deputy")
    assert "副手" in page.inner_text("#unitTabs")
    page.select_option("#duty", "lead")
    assert page.input_value("#lead") == "1" and "副手" not in page.inner_text("#unitTabs")
    page.select_option("#lead", "0")
    assert page.input_value("#duty") == "member"
    page.select_option("#lead", "-1")
    assert "主手" not in page.inner_text("#unitTabs")
    assert "副手" not in page.inner_text("#unitTabs")
    assert page.evaluate("d.people[1].focus.join()") == "格挡,闪避"
    page.select_option("#styleChoice", "2")
    page.select_option("#lead", "1")
    page.click("#personFocus .t3")
    page.click("#globalFocus .t0")
    page.click("#scanUnit")
    page.evaluate(PASTE_STATS)
    page.wait_for_selector("#unitPreview")
    assert page.input_value("#unitTarget") == "1"
    assert page.input_value("#unitStyle") == "2"
    assert page.locator("#unitRows input").evaluate_all("es=>es.map(e=>Number(e.value))") == [
        784, 655, 308, 51, 879, 44, 90, 128, 134,
    ]
    page.click("#applyUnit")
    assert page.evaluate("d.people[0].logic===0 && d.people[0].weight===1")
    unit = page.evaluate("d.people[1]")
    assert unit["weight"] == 2 and unit["focus"] == ["闪避"] and unit["styleId"] == 2
    assert unit["name"] == "扇宝" and unit["base"] == [128, 134, 44, 90]
    page.reload()
    page.wait_for_selector("#people input")
    page.click("#unitTabs button:nth-child(2)")
    assert page.evaluate("d.people[1]") == unit
    assert page.input_value("#lead") == "1" and page.evaluate("d.strategy.focus") == ["破招"]
    page.select_option("#mode", "mix")
    assert not page.is_visible("#teamPolicy")
    page.click("#enableTeam")
    assert page.is_visible("#teamPolicy")
    page.click("#removeUnit")
    assert page.input_value("#lead") == "-1" and page.input_value("#count") == "1"
    # 先手选两人，再通过属性截图新增第 4 位，验证候选人数与上阵人数独立。
    for _ in range(2):
        page.click("#addUnit")
        page.locator("#roleList button:enabled").first.click()
    page.click("#scanUnit")
    page.evaluate(PASTE_STATS)
    page.select_option("#unitTarget", "3")
    page.select_option("#unitRole", index=1)
    page.click("#applyUnit")
    assert page.inner_text("#rosterCount") == "4 / 4" and page.is_disabled("#addUnit")
    assert page.input_value("#count") == "3" and page.locator("#count option").count() == 4
    page.select_option("#count", "0")
    page.select_option("#duty", "lead")
    page.fill("#teamSense", "39996")
    page.reload()
    page.wait_for_selector("#unitTabs button:nth-child(4)")
    assert page.input_value("#count") == "0" and page.input_value("#lead") == "3"
    assert page.evaluate("d.people[3].will===784 && d.teamSense===39996")
    assert "最多上阵 3 台" in page.inner_text("#rosterHint")
    page.select_option("#box", "聚光灯++")
    assert page.input_value("#count") == "1" and page.is_disabled("#count")
    page.click("#solve")
    page.wait_for_selector("#report .unitTitle", timeout=25000)
    assert page.evaluate("r.people.length===1 && r.people[0].index===3")
    page.click("#scanUnit")
    page.evaluate(PASTE_STATS)
    page.wait_for_selector("#unitPreview")
    assert "新增机体" not in page.inner_text("#unitTarget")
    page.click("#closeScan")
    for width in (1920, 1440, 1280, 1050, 900, 390, 360):
        page.set_viewport_size(dict(width=width, height=860))
        assert page.evaluate("""()=>[...document.querySelectorAll('.setup label,main section,.supply')]
            .every(el=>el.scrollWidth<=el.clientWidth+2)"""), width
    # 旧存档中的未开放角色既不能留在候选中，也不能占用剩余成员的主手或机位。
    old = page.evaluate("""()=>{
        const key=gameKey(data.dbVersion),saved=JSON.parse(localStorage.getItem(key))
        Object.assign(saved.d.people[1],{roleId:90019001,name:'伊万酱哒油'})
        const raw=JSON.stringify(saved)
        localStorage.setItem(key,raw)
        return raw
    }""")
    page.reload()
    page.wait_for_selector("#unitTabs button:nth-child(3)")
    assert page.locator("#unitTabs button").count() == 3 and page.input_value("#lead") == "2"
    assert page.input_value("#teamSense") == ""
    assert page.evaluate("""old=>Object.keys(localStorage).some(k=>k.startsWith('xuhuan.roster-backup.')
        &&localStorage.getItem(k)===old)""", old)
    assert page.evaluate("!solveInput().people.some(p=>p.roleId===90019001)")
    page.click("#chooseRole")
    page.fill("#roleSearch", "伊万")
    assert page.locator("#roleList button").count() == 0
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        for server in (native(), site(None)):
            with server as url:
                exercise(browser, url)
                print("通过三方案、角色、风格、权重、粘贴识别、存档和布局验证", url)
        browser.close()
