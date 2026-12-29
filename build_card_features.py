"""从本地图标提取浏览器用的灰度特征。仅在更新图标样本时运行，静态站构建直接复制图标和特征文件。"""

import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright


def build(source, channel):
    icons = json.loads(source.read_text(encoding="utf-8"))
    if not icons or not all(key.isdecimal() and value.startswith("data:image/png;base64,")
                            for key, value in icons.items()):
        raise ValueError("请提供卡牌编号到 PNG 数据地址的映射")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel)
        page = browser.new_page()
        page.add_script_tag(path="static/scan.js")
        features = page.evaluate("""async icons=>{
          const result={}
          // 原始图标来自 256 像素的透明画布，已裁掉留白。复原到标准卡面的位置。
          for(const [id,src] of Object.entries(icons)){
            const img=new Image()
            img.src=src
            await img.decode()
            const c=document.createElement('canvas')
            c.width=c.height=134
            const ctx=c.getContext('2d'),w=img.width*94/256,h=img.height*94/256
            ctx.drawImage(img,67-w/2,59-h/2,w,h)
            ctx.globalCompositeOperation='source-in'
            ctx.fillStyle='black'
            ctx.fillRect(0,0,134,134)
            ctx.globalCompositeOperation='destination-over'
            ctx.fillStyle='white'
            ctx.fillRect(0,0,134,134)
            result['vc:'+id]=CardScan.icon(c)
          }
          return result
        }""", icons)
        browser.close()
    if len(set(features.values())) != len(icons):
        raise ValueError("存在重复特征，请核对图标编号和内容")
    header = ("// 由 build_card_features.py 生成。样本来源见 README，不含原图。\n"
              "const CardFeatures = ")
    Path("static/card-features.js").write_text(
        header + json.dumps(features, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"写入 {len(features)} 条图标特征")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="本地的 card-icons.json")
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()
    build(args.source, args.channel)
