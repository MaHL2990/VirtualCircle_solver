"""端到端检查心得卡库。先运行 build_pages.py。只使用隔离的临时浏览器和本地服务。"""

import argparse
import json
import logging
import threading
from contextlib import contextmanager

from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

from app import app
from browser_test import site
from test_optimizer import game


@contextmanager
def native():
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    with make_server("127.0.0.1", 0, app, threaded=True) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/"
        finally:
            server.shutdown()


def exercise(browser, url, static):
    page = browser.new_page(service_workers="block", viewport=dict(width=1230, height=820))
    page.set_default_timeout(8000)
    errors, payloads = [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("request", lambda req: payloads.append(req.post_data) if req.method == "POST" else None)
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(url)
    page.wait_for_function("!!document.getElementById('solve').onclick")
    page.evaluate("g=>{d=g;example=false;form()}", game([0, 1, 2, 6, 7], {}, mode="star"))
    page.click("#editCards")
    # 逐张解码，防止把用于识别的灰度特征当成可显示的图片。
    assert page.evaluate("""async()=>{
        const icons=[...document.querySelectorAll('#ceList img.artBuiltin')]
        await Promise.all(icons.map(i=>i.decode()))
        return icons.length===58 && new Set(icons.map(i=>i.src)).size===58 &&
            icons.every(i=>i.naturalWidth>0 && i.src===CardArt.builtin(data.cards[i.closest('button').title].id))
    }""")
    page.locator('#ceList [title="中门对狙"]').click()
    assert page.evaluate("document.querySelector('#ceArt img').src===CardArt.builtin('vc:93402')")
    assert page.is_disabled("#ceSave")
    page.fill("#ceSearch", "jc")
    page.locator('#ceList [title="记仇"]').click()
    page.click("#ceNew")
    page.fill("#ceCardName", "测试回声")
    page.select_option("#ceFields [aria-label=品质]", "blue")
    # 复制图片时编辑卡图，不触发对局导入。
    page.evaluate("""async()=>{
        const c=document.createElement('canvas'), ctx=c.getContext('2d')
        c.width=c.height=134
        ctx.fillStyle='white';ctx.fillRect(0,0,134,134)
        ctx.fillStyle='black';ctx.fillRect(15,33,62,29)
        const file=new File([await new Promise(resolve=>c.toBlob(resolve))],'card.png',{type:'image/png'})
        const dt=new DataTransfer()
        dt.items.add(file)
        document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true}))
    }""")
    page.click(".artCrop .artApply")
    assert not page.is_visible("#scanDialog")
    page.locator(".condition .cePick").click()
    page.get_by_role("button", name="机体数量", exact=True).click()
    page.get_by_role("button", name="应用表达式").click()
    page.locator(".target .cePick").click()
    page.get_by_role("button", name="本卡", exact=True).click()
    page.get_by_role("button", name="应用表达式").click()
    page.locator(".value .cePick").click()
    page.get_by_role("button", name="固定加星", exact=True).click()
    page.locator('#rulePicker input[type=number]').fill("7")
    page.get_by_role("button", name="应用表达式").click()
    page.click("#ceCheck")
    page.wait_for_selector("#ceMessage.ceGood", timeout=60000)
    assert "+7★" in page.inner_text("#ceMessage")
    page.get_by_role("button", name="手写", exact=True).click()
    page.locator(".value input").fill("bad_function(3)")
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceError")
    assert "第 1 条规则" in page.inner_text("#ceMessage")
    assert page.evaluate("!data.cards['测试回声']")
    page.locator(".value input").fill("7")
    page.get_by_role("button", name="等级属性").click()
    page.select_option("#cePanel select", "attack")
    page.fill('[aria-label="1级攻击"]', "2.8")
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceGood")
    assert page.evaluate("""()=>{
        const card=data.cards['测试回声']
        return card.cap===20 && card.bonuses.攻击===28 && card.iconCode.length===248 &&
            CardScan.samples(data.cards,{},[]).some(([name,s])=>name===card.name && s===card.iconCode)
    }""")
    page.click("#ceClose")
    page.click("#add")
    page.click("#marketTab")
    page.fill("#shopChoose", "cshs")
    page.press("#shopChoose", "Enter")
    page.click("#shopAdd")
    assert page.locator("#stock img,#shop img").count() == 2
    page.click("#editCards")
    page.fill("#ceCardName", "回声校验")
    # 模拟卡库写满，不能丢对局、不能替换旧库。
    page.evaluate("""()=>{
        window.savedSet=Storage.prototype.setItem
        Storage.prototype.setItem=function(k,v){
            if(k.startsWith('xuhuan.library.'))throw new DOMException('Full','QuotaExceededError')
            return savedSet.call(this,k,v)
        }
    }""")
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceError")
    assert "空间" in page.inner_text("#ceMessage")
    assert page.evaluate("!!d.stock.测试回声 && !!JSON.parse(localStorage[gameKey(data.dbVersion)]).d.stock.测试回声")
    page.evaluate("()=>{Storage.prototype.setItem=window.savedSet}")
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceGood")
    with page.expect_download() as download:
        page.click("#ceExport")
    backup = download.value.path().read_bytes()
    obj = json.loads(backup)
    assert len(obj["cards"]) == len(obj["images"]) == 1
    page.reload()
    page.wait_for_function("!!document.getElementById('solve').onclick", timeout=60000)
    assert page.evaluate("d.stock.回声校验[0]===1 && d.shop.回声校验===1 && !data.cards.测试回声")
    page.click("#solve")
    page.wait_for_function("!document.getElementById('solve').disabled", timeout=60000)
    assert page.evaluate("r?.total") == 11, page.inner_text("#status")
    assert page.evaluate("Object.values(r.cards)[0].star") == 8
    assert page.locator('#board .card img').count() == 1
    assert static or payloads and all("data:image" not in body for body in payloads)
    page.click("#editCards")
    page.fill("#ceSearch", "回声校验")
    page.locator('#ceList [title="回声校验"]').click()
    page.click("#ceRemove")
    page.wait_for_selector("#ceMessage.ceGood")
    assert page.evaluate("!data.cards.回声校验 && !d.shop.回声校验 && !d.stock.回声校验")
    page.set_input_files("#ceFile", dict(name="cards.json", mimeType="application/json", buffer=backup))
    page.wait_for_function("document.getElementById('ceMessage').textContent.includes('已导入')")
    assert page.evaluate("!!data.cards.回声校验.image")
    page.set_viewport_size(dict(width=390, height=760))
    page.click("#ceBrowse")
    page.fill("#ceSearch", "记仇")
    page.locator('#ceList [title="记仇"]').click()
    page.click("#ceCopy")
    assert "记仇副本" == page.input_value("#ceCardName")
    assert page.evaluate("document.querySelector('#ceArt img').src===CardArt.builtin('vc:92402')")
    assert page.evaluate("['cardEditor','ceScroll'].every(id=>$(id).scrollWidth<=$(id).clientWidth)")
    page.click("#ceClose")
    # 修改一张内置卡，添加第二个效果和规则，再恢复到原始卡。
    page.set_viewport_size(dict(width=1180, height=810))
    page.click("#editCards")
    page.fill("#ceSearch", "记仇")
    page.locator('#ceList [title="记仇"]').click()
    page.fill("#ceCardName", "记仇改")
    page.get_by_role("button", name="＋ 添加效果", exact=True).click()
    page.get_by_role("button", name="＋ 添加规则", exact=True).click()
    page.get_by_role("button", name="变量与标签").click()
    page.get_by_role("button", name="＋ 添加变量").click()
    page.locator(".ceExpr.any button").click()
    page.get_by_role("button", name="卡牌数量", exact=True).click()
    page.get_by_role("button", name="应用表达式").click()
    page.get_by_role("button", name="摆放规则").click()
    page.locator(".ceExpr.value button").last.click()
    page.select_option('#rulePicker [aria-label="根函数"]', "let_value")
    page.get_by_role("button", name="应用表达式").click()
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceGood")
    assert page.evaluate("""()=>{
        const c=data.cardOverrides[data.cards.记仇改.id]
        return c.let.v1==='count(n4)' && c.rules[0].effects.length===2 &&
               c.rules[1].effects[0].value==='v1' && !data.cards.记仇 &&
               data.cards.记仇改.image===CardArt.builtin('vc:92402')
    }""")
    # 换图和还原只影响图像，保留卡名和已编辑的规则。
    page.set_input_files('#ceArt input[type=file]', dict(name='icon.png', mimeType='image/png',
        buffer=page.locator('#ceArt img').screenshot()))
    page.click(".artCrop .artApply")
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceGood")
    assert page.evaluate("data.cards.记仇改.image!==CardArt.builtin('vc:92402')")
    page.click('#ceArt button[title="还原内置卡图"]')
    page.click("#ceSave")
    page.wait_for_selector("#ceMessage.ceGood")
    assert page.evaluate("data.cards.记仇改.image===CardArt.builtin('vc:92402')")
    page.click("#ceRemove")
    page.wait_for_selector("#ceMessage.ceGood")
    assert page.evaluate("!!data.cards.记仇 && !data.cards.记仇改")
    page.click("#ceClose")
    # 故障备份仍可导出，但不能被一次新建误覆盖。
    if not static:
        page.evaluate("localStorage['xuhuan.library.v1.'+data.library.id]='bad backup'")
        page.reload()
        page.click("#editCards")
        page.click("#ceNew")
        page.fill("#ceCardName", "防止覆盖")
        page.click("#ceSave")
        page.wait_for_selector("#ceMessage.ceError")
        assert page.evaluate("localStorage['xuhuan.library.v1.'+data.library.id]==='bad backup'")
    assert not errors, errors
    page.context.close()
    print("静态版" if static else "本机版", "通过卡库编辑、存档、图片和求解检查", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        with native() as url:
            exercise(browser, url, False)
        with site(None) as url:
            exercise(browser, url, True)
        browser.close()
