"""不依赖游戏截图的卡图回归测试，安装 requirements-browser.txt 后直接运行。"""

import argparse
import base64

from playwright.sync_api import sync_playwright


def check(page):
    page.set_default_timeout(5000)
    page.set_content('<dialog id="editor"><div id="root" style="width:124px"></div></dialog>')
    for path in ("style", "card-art"):
        page.add_style_tag(path=f"static/{path}.css")
    for path in ("scan", "card-art"):
        page.add_script_tag(path=f"static/{path}.js")

    data = page.evaluate("""() => {
        editor.showModal()
        window.changes=[]
        window.art=CardArt.mount(root,{onChange:v=>changes.push(v)})
        const c=document.createElement('canvas')
        const ctx=c.getContext('2d')
        // 透明白图标和同一图标的卡面。
        c.width=c.height=94
        ctx.fillStyle='white'
        ctx.fillRect(17,33,60,28)
        const icon=c.toDataURL()
        c.width=c.height=134
        ctx.fillStyle='white'
        ctx.fillRect(0,0,134,134)
        ctx.fillStyle='black'
        ctx.fillRect(37,45,60,28)
        ctx.fillStyle='#59afff'
        ctx.fillRect(2,102,130,29)
        window.expected=CardScan.icon(c)
        return [icon,c.toDataURL()]
    }""")
    icon, card = [base64.b64decode(src.split(",")[1]) for src in data]
    upload = page.locator("input[type=file]")
    upload.set_input_files(dict(name="face.png", mimeType="image/png", buffer=card))
    page.get_by_text("使用图片").click()
    assert page.evaluate("""async()=>{
        const src=changes[0],code=await CardArt.feature(src)
        const img=new Image()
        img.src=src
        await img.decode()
        return CardArt.valid(src) && img.width===200 && img.height===200 &&
            code.length===248 && CardScan.diff(expected,code)<.02
    }""")
    page.locator(".artPreview").click()
    page.locator(".artCrop input").focus()
    page.keyboard.press("End")
    page.keyboard.press("Escape")
    assert page.evaluate("changes.length===1")
    page.evaluate("""bytes=>art.paste(new Blob([new Uint8Array(bytes)],{type:'image/png'}))""", list(icon))
    page.get_by_text("使用图片").click()
    assert page.evaluate("async()=>CardScan.diff(expected,await CardArt.feature(changes[1]))<.02")
    upload.set_input_files(dict(name="invalid.png", mimeType="image/png", buffer=b"<svg></svg>"))
    page.get_by_role("alert").wait_for()
    assert page.evaluate("""async()=>changes.length===2 &&
        !CardArt.valid('https://example.com/logo.png') && !await CardArt.feature('data:image/svg+xml,<svg/>')""")
    page.get_by_text("移除").click()
    assert page.evaluate("changes.length===3 && changes[2]===''")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", default="chrome")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=parser.parse_args().channel)
        check(browser.new_page(viewport={"width": 360, "height": 680}))
        browser.close()
    print("卡图导入、裁切、特征匹配和移除通过")
