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
    workers = []
    page.on("worker", lambda worker: workers.append(worker.url))
    page.on("console", lambda msg: errors.append(msg.text) if "场景评分线程无法启动" in msg.text else None)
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
    assert page.locator("#labRoles button").count() == 12
    assert "伊万" not in page.inner_text("#labRoles")
    assert page.text_content("#labVersion") == page.evaluate("RoleValues.label")
    screenshot("skills")
    page.locator("#labRoles button", has_text="雪糕").click()
    page.click('#labKinds [data-kind="ultimate"]')
    assert page.locator("#labFields details").count() == 0
    assert "尚未核实" not in page.inner_text("#labFields")
    for name in ("屠龙", "屠龙+"):
        rate = page.get_by_label(name + " · 单段基础伤害倍率", exact=True)
        assert rate.input_value() == "9.5" and "950%" in rate.locator("..").inner_text()
    page.locator("#labRoles button", has_text="白神遥").click()
    page.click('#labKinds [data-kind="skill"]')
    assert page.inner_text("#labFields").count("0.4%") == 2
    page.locator("#labRoles button", has_text="星瞳").click()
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
    assert page.locator("#labState").count() == 0 and "双方剩余比例" not in page.inner_text("#policyLab")
    assert page.locator('#labEnemyMode [aria-pressed="true"]').inner_text() == "未知"
    assert not page.is_visible("#labEnemy") and not page.is_visible("#labClues")
    assert page.locator("#labPanels span").count() == 35
    even = page.inner_text("#labPanels")
    page.select_option("#labPreviewTier", "较强")
    assert page.inner_text("#labPanels") != even
    page.select_option("#labPreviewTier", "同等")
    screenshot("policy")
    page.click("#labRun")
    page.wait_for_selector("#labAdvice .labLead", timeout=45000)
    assert "规则预览" in page.inner_text("#labAdvice")
    assert any("lineup-rank-worker.js" in w for w in workers), workers
    assert "21 场景" in page.inner_text("#labAdvice")
    assert "替补" in page.inner_text("#labAdvice")
    assert page.locator("#labAdvice .labTeam span").count() == 3
    assert page.is_checked("#smartEnabled")
    assert "均衡分" in page.inner_text(".comparison")
    assert "特殊格净收益" in page.inner_text(".rankDelta")
    choices = []
    for tab in page.locator("#plans button").all():
        tab.click()
        choice = page.evaluate("({dirs:r.directions,scores:r.rank.scores,lead:r.rank.lead,team:r.rank.members.map(m=>m.styleName)})")
        assert all(name in page.inner_text("#labAdvice .labTeam") for name in choice["team"])
        choices.append(choice)
    assert sorted(k for choice in choices for k in choice["dirs"]) == ["output", "overall", "survival"]
    for choice in choices:
        for k in choice["dirs"]:
            assert choice["scores"][k] == max(c["scores"][k] for c in choices)
    page.locator("#plans button").first.click()
    assert page.is_disabled("#labView") and "建议主手" in page.inner_text("#report")
    screenshot("directions")
    page.click("#toggle")
    assert not page.is_disabled("#labView")
    page.click("#labView")
    page.click("#labAdvice summary")
    trial = export("#labExportTrial")
    assert trial["source"] == "rule" and trial["outcome"] is None and not trial["adopted"]
    assert trial["action"]["lead"] == choices[0]["lead"] and len(trial["action"]["cards"]) == 1
    assert trial["action"]["scores"] == choices[0]["scores"]
    assert trial["context"]["trial"]["mode"] == "unknown"
    samples = trial["action"]["samples"]
    scenarios = trial["context"]["trial"]["scenarios"]
    assert len(scenarios) == len(samples) == 21
    assert [s["id"] for s in scenarios] == [s["id"] for s in samples]
    assert "enemy" not in trial["context"]["trial"]
    assert not {"life", "guard", "enemyLife", "enemyGuard"}.intersection(trial["context"]["trial"])
    for k, risk in (("overall", .3), ("output", 0), ("survival", .5)):
        values = [s["scores"][k] for s in samples]
        assert abs((1-risk)*sum(values)/21 + risk*min(values) - trial["action"]["scores"][k]) < 1e-8
    assert page.locator(".scenarioGrid button").count() == 21
    page.evaluate("window.scrollTo(0,0)")
    screenshot("scenarios")
    for width in (820, 390, 360):
        page.set_viewport_size(dict(width=width, height=880))
        assert page.evaluate("""()=>[...document.querySelectorAll('#labAdvice, .scenarioGrid, .sceneMetrics, .scenarioSample')]
            .every(el=>el.scrollWidth<=el.clientWidth+2 && el.getBoundingClientRect().right<=innerWidth+1)"""), width
    page.set_viewport_size(dict(width=1366, height=850))
    page.select_option("#sceneAxis", "survival")
    page.click('.scenarioGrid [data-scene="19"]')
    assert scenarios[19]["label"] in page.inner_text(".scenarioSample")
    assert page.evaluate("r.rank.selected===19")
    assert export("#labExportTrial") == trial
    assert trial["action"]["lead"] in [t["index"] for t in trial["action"]["team"]]
    screenshot("suggestion")
    page.click("#labAdvice summary")
    for width in (1366, 1040, 820, 390, 360):
        page.set_viewport_size(dict(width=width, height=850))
        bad = page.evaluate("""()=>[...document.querySelectorAll('#labAdvice,#plans,#plans button,.comparison,#smartControl')]
          .filter(el=>el.scrollWidth>el.clientWidth+2||el.getBoundingClientRect().right>innerWidth+1)
          .map(el=>[el.id,el.className,el.scrollWidth,el.clientWidth])""")
        assert not bad, (width, bad)
    page.set_viewport_size(dict(width=1366, height=850))
    page.click("#inspectSynergy")
    page.wait_for_selector(".synCalc", state="attached")
    assert scenarios[19]["label"] in page.inner_text("#synOrigin")
    assert all(name in page.inner_text(".synSkillList") for name in choices[0]["team"])
    page.click("#labBack")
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
    decision = export("#labExportTrial")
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
    # 先只有 12/24，再同时保留两版旧副本。保存新版本时两份旧记录都应保持原样。
    previous = {}
    for recent, stars in ((False, 9), (True, 11)):
        key, raw = page.evaluate("""([recent,stars])=>{
          const legacy=recent?RoleValuesLegacy.recent:RoleValuesLegacy,file=structuredClone(RoleValues)
          file.label=legacy.label
          file.version=legacy.version
          for(const e of file.entries)for(const g of e.growth)if(legacy.args[g.id])g.args=legacy.args[g.id]
          file.entries[0].growth[0].args[0].value=stars
          if(!recent)file.entries.push({role:90019001,style:1,growth:[]})
          const raw=JSON.stringify({player:true,file,enabled:true,model:{snapshot:legacy.version}})
          const key='xuhuan.experiment.v1.'+legacy.version
          localStorage.setItem(key,raw)
          localStorage.removeItem('xuhuan.experiment.v1.'+RoleValues.version)
          history.replaceState(null,'','#experiments')
          return [key,raw]
        }""", [recent, stars])
        previous[key] = raw
        page.reload()
        page.wait_for_selector('#labPlayer[aria-pressed="true"]')
        page.locator("#labRoles button", has_text="星瞳").click()
        assert first.input_value() == str(stars) and not page.evaluate("Experiment.enabled()")
        page.locator("#labRoles button", has_text="东爱璃").click()
        assert page.get_by_label("璃之宝库+ · 格挡最高时共获得圣衣层数").input_value() == "3"
        page.click("#labOriginal")
        assert page.evaluate("old=>Object.entries(old).every(([k,v])=>localStorage.getItem(k)===v)", previous)
    page.reload()
    page.wait_for_selector('#labOriginal[aria-pressed="true"]')
    page.click("#labBack")
    page.wait_for_selector("#workbench")
    page.evaluate("""()=>{
      d.grid='OOTOOX'+'OOTOOX'+'XXXXXX'.repeat(4)
      d.count=2;d.budget=0;d.seconds=1;d.strategy.lead=-1;d.mode='team'
      d.stock={'放手一搏':[1,20],'暴言':[1,25]};d.shop={};d.required=['放手一搏','暴言']
      d.people=[{...fresh(),name:'七海',roleId:90004001,styleId:2,logic:200,will:300,base:[480,510,350,400],lockStyle:true},
        {...fresh(),name:'星瞳',roleId:90003001,styleId:2,logic:200,will:630,base:[475,370,400,320],lockStyle:true}]
      form()
    }""")
    page.check("#smartEnabled")
    page.click("#smartOptions")
    page.click('#labEnemyMode [data-mode="manual"]')
    assert page.is_visible("#labEnemy") and page.is_hidden("#labPreviewTier")
    enemy = page.locator("#labEnemy input").nth(2)
    enemy.fill("-1")
    page.click("#labRun")
    assert page.is_visible("#labEnemy") and not enemy.evaluate("el=>el.validity.valid")
    enemy.fill("493")
    enemy.press("Tab")
    page.click('#labEnemyMode [data-mode="partial"]')
    page.select_option("#labEnemyRole", "90004001")
    page.select_option("#labEnemyStyle", "2")
    known = page.locator("#labKnown input").first
    known.fill("0")
    known.press("Tab")
    assert page.locator("#labPanels .knownPoint").all_inner_texts() == ["0"]*7
    # 模拟旧版残血存档，刷新后应保留敌方线索，丢弃伤害状态。
    page.evaluate("""()=>{
      const key='xuhuan.experiment.v1.'+RoleValues.version, file=JSON.parse(localStorage.getItem(key))
      Object.assign(file.trial,{life:1,enemyLife:40,guard:20,enemyGuard:10})
      localStorage.setItem(key,JSON.stringify(file))
    }""")
    page.reload()
    page.wait_for_selector("#labKnown input")
    assert known.input_value() == "0" and page.input_value("#labEnemyStyle") == "2"
    page.set_viewport_size(dict(width=360, height=850))
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    page.set_viewport_size(dict(width=1366, height=850))
    screenshot("partial")
    page.click("#labRun")
    page.wait_for_selector("#labAdvice .labTeam", timeout=45000)
    page.click("#labAdvice summary")
    partial = export("#labExportTrial")["context"]["trial"]
    assert partial["mode"] == "partial" and len(partial["scenarios"]) == 21
    assert not {"life", "guard", "enemyLife", "enemyGuard"}.intersection(partial)
    assert all(s["enemy"][0] == 0 for s in partial["scenarios"])
    page.click("#smartOptions")
    page.click('#labEnemyMode [data-mode="manual"]')
    assert enemy.input_value() == "493"
    page.select_option("#labLeadChoice", "none")
    page.select_option("#labWon", "-会心")
    page.click("#labRun")
    page.wait_for_selector("#labAdvice .labTeam", timeout=45000)
    assert page.evaluate("r.rank.lead===-1 && r.rank.members.every(m=>m.style===2) && r.rank.cards.length===2")
    page.click("#labAdvice summary")
    advice = page.inner_text("#labAdvice")
    assert page.locator(".scenarioGrid").count() == 0
    manual = export("#labExportTrial")
    assert manual["context"]["trial"]["enemy"] == [460, 560, 493, 540]
    assert len(manual["action"]["samples"]) == 1
    assert manual["action"]["samples"][0]["scores"] == manual["action"]["scores"]
    assert "星德斩+" in advice
    assert page.evaluate("r.rank.cases.length===1")
    assert all(part in advice for part in ("满同接、满抗压开局", "会心失利", "主手留空", "放手一搏", "暴言")), advice
    assert page.locator(".rankSkill").count() > 0
    screenshot("synergy-plan")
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
