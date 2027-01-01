const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {analyze}=require('./static/trio-links')
const file=require('./static/role-values')
const syn=require('./static/synergy')
const catalog=runInNewContext(readFileSync('static/roster.js','utf8')+';RoleCatalog')

function unit(slot,style=1,will=630,values=[400,400,400,400]){
  const role=90000001+1000*slot
  const entry=file.entries.find(e=>e.role===role&&e.style===style)
  const {name,styles}=catalog.find(r=>r.id===role)
  const desc=styles.find(s=>s.id===style)
  return {role,style,name,styleName:desc.name,focus:desc.focus,entry,skills:syn.skills(entry,will),will,values}
}
function pick(team,skill){
  return analyze(team).links.find(l=>l.skill===skill)
}

test('使用已解锁的最高等级。只在指定站位响应格挡、破防和换位',()=>{
  const a=unit(4,1,210),b=unit(5,1,390),c=unit(7,2)
  const result=analyze([a,b,c])
  assert.equal(result.links.find(l=>l.family===4006).to,1)
  assert.ok(result.links.some(l=>l.family===5003&&l.to===1))
  assert.ok(!pick([a,c,b],'格挡架势+'))
  assert.ok(!pick([a,unit(5,1,389),c],'格挡架势'))
  assert.ok(!pick([unit(4,1,209),b,c],'自我调解'))
  assert.ok(!pick([c,a,b],'自我调解'))
  assert.match(pick([unit(6,2,389),c,a],'光速逃跑').condition,/4 次/)
  assert.match(pick([unit(6,2,390),c,a],'光速逃跑+').condition,/3 次/)
  assert.ok(!pick([unit(6,2),a,c],'光速逃跑+'))
})

test('新版吞吃、冲刺直伤和双方破防的组队提示随参数与意志解锁',()=>{
  const a=unit(10),b=unit(7),c=unit(9,2,1300)
  const needs=analyze([a,b,c]).needs
  const reason=(i,event)=>needs.find(n=>n.unit===i&&n.event===event).reason
  assert.match(reason(0,'attack'),/3 层.*50%/)
  assert.match(reason(1,'support'),/200%/)
  assert.match(reason(2,'guardBreak'),/我方.*20 点/)
  assert.match(reason(2,'enemyGuardBreak'),/敌方.*25 点/)
  const ally=analyze([b,unit(10,2),c])
  assert.ok(ally.risks.some(s=>s.includes('自身抗压为 0')&&s.includes('反击')))
  assert.match(ally.links.find(l=>l.family===10023).reason,/25%.*2 层/)
})

test('格挡回连携区分等级、受益者及参数，至高之塔通过技能族识别',()=>{
  const low=unit(8,1,389),high=unit(8,1,390),chaser=unit(6),tower=unit(9,2)
  assert.ok(!pick([low,chaser,tower],'圣衣闪耀'))
  const team=[high,chaser,tower]
  const result=analyze(team)
  const mana=result.links.filter(l=>l.family===8003)
  assert.deepEqual(mana.map(l=>l.to).sort(),[1,2])
  assert.match(mana[0].condition,/严格高于.*40%.*10 连携/)
  assert.ok(result.needs.some(n=>n.unit===1&&n.event==='support'&&n.reason.includes('超新星爆发')))
  assert.ok(result.needs.some(n=>n.unit===2&&n.event==='support'&&n.reason.includes('菲神睁眼')))
  assert.ok(!result.needs.some(n=>n.unit===2&&n.event==='dodge'))
  high.skills=structuredClone(high.skills)
  const skill=high.skills.find(g=>g.skill===990008003)
  skill.name='玩家命名'
  const value=skill.args.find(a=>a.key==='fpManaAddValue')
  value.value=17
  assert.match(pick(team,'玩家命名').condition,/17 连携/)
  value.value=0
  assert.ok(!pick(team,'玩家命名'))
})

test('雪糕按主战风格、追击资格及自身最高门槛判断，允许破招并列',()=>{
  const a=unit(11,2),b=unit(4,2),c=unit(9)
  const team=[a,b,c]
  const hit=pick(team,'鬼手+')
  assert.deepEqual([hit.from,hit.to],[1,0])
  assert.match(hit.reason,/鲨影奇袭.*60%/)
  assert.ok(!pick([b,a,c],'鬼手+'))
  assert.ok(!pick([unit(11),b,c],'鬼手+'))
  b.values=[399,400,400,400]
  assert.ok(!pick(team,'鬼手+'))
  assert.ok(analyze(team).risks.some(r=>r.includes('鲨影奇袭')))
  assert.ok(!pick([a,unit(4,2,59),c],'鬼手+'))
  assert.ok(!pick([a,unit(8,2),c],'鬼手+'))
})

test('长生劫按效果图的数值编号区分会心和破招，支持玩家参数',()=>{
  const a=unit(3),b=unit(11),c=unit(9)
  b.skills=structuredClone(b.skills)
  const g=b.skills.find(g=>g.skill===990011021)
  g.args.find(a=>a.key==='fpFocusRat2').value=.31
  g.args.find(a=>a.key==='fpCritRat2').value=.17
  assert.match(pick([a,b,c],g.name).reason,/破招的 17%.*会心的 31%/)
  assert.ok(!pick([b,a,c],g.name))
})

test('队友奥义共享王道次数，未解锁奥义和普通追击不能代替',()=>{
  const a=unit(3,1,149),b=unit(8,2),c=unit(6,1,149)
  assert.ok(!pick([a,b,c],'王道Idol+'))
  const r=analyze([unit(3),b,unit(6)])
  const chances=r.links.filter(l=>l.family===8025)
  assert.equal(chances.length,1)
  assert.match(chances[0].reason,/魔瞳降世.*头脑风暴/)
  assert.match(chances[0].condition,/5 层.*2 次/)
  assert.ok(r.needs.some(n=>n.unit===1&&n.event==='ultimate'))
})

test('好大哥的全队最高与升级破防是两条分支，退场、分伤风险单列',()=>{
  const a=unit(11,2),b=unit(10,2,389,[350,300,300,300]),c=unit(18)
  const team=[a,b,c]
  assert.ok(!pick(team,'患难相随'))
  b.values[0]=400
  assert.match(pick(team,'患难相随').condition,/全队最高/)
  const upgraded=unit(10,2,390,[350,300,300,300])
  const hit=pick([a,upgraded,c],'患难相随+')
  assert.match(hit.condition,/一号位队友破防/)
  assert.doesNotMatch(hit.condition,/全队最高/)
  const r=analyze(team)
  assert.ok(r.risks.some(x=>x.includes('满抗压')))
  assert.ok(r.risks.some(x=>x.includes('吐出队友')))
})

test('信条需要真实连携或援护，格挡联动与行动值转化各有独立门槛',()=>{
  const a=unit(3),b=unit(6),c=unit(18,2,1300)
  assert.ok(!pick([a,b,unit(18,2,1299)],'火线拼团'))
  assert.ok(pick([a,b,c],'火线拼团'))
  assert.ok(!analyze([a,b,c]).needs.some(n=>n.unit===2&&n.event==='support'))
  assert.ok(!pick([a,unit(9),c],'火线拼团'))
  assert.match(pick([a,unit(7,2),c],'多动症+').condition,/行动值耗尽/)
  assert.ok(pick([unit(4),b,unit(18,1,2400)],'陪两根+'))
  assert.ok(!pick([unit(4),b,unit(18,1,2399)],'陪两根'))
  assert.ok(!pick([unit(4),b,unit(18,2,2400)],'陪两根+'))
})

test('没有解锁技能时不根据风格名称、擅长属性或资源同名推测联动',()=>{
  const team=[unit(11,2),unit(6),unit(18,2,1300)].map(m=>({...m,skills:[]}))
  assert.deepEqual(analyze(team),{links:[],risks:[],tags:[],needs:[]})
})

test('前后台的外部依赖和互斥代价可见，浏览器与 Node 输出一致',()=>{
  const team=[unit(13,1,3000),unit(5,2),unit(10)]
  const browser=runInNewContext(readFileSync('static/trio-links.js','utf8')+';TrioLinks')
  const result=analyze(team)
  assert.equal(JSON.stringify(browser.analyze(team)),JSON.stringify(result))
  assert.ok(result.risks.some(r=>r.includes('暂停双方连携')))
  assert.ok(result.risks.some(r=>r.includes('饥饿')))
  assert.ok(result.links.some(l=>l.family===13016&&l.condition.includes('敌方')))
  assert.ok(!pick([unit(13,1,1299),team[1],team[2]],'大愚若智'))
})

test('完整枚举 10560 个有序三人组合，检查索引、解锁、事件及可追溯的技能名',()=>{
  const roster=file.entries.map(e=>unit((e.role-90000001)/1000,e.style,3000))
  const seen=new Set(),events=new Set()
  const skillNames=roster.map(u=>u.skills.map(g=>g.name))
  let count=0
  for(const a of roster)for(const b of roster)for(const c of roster){
    if(a.role===b.role||a.role===c.role||b.role===c.role)continue
    const team=[a,b,c]
    const result=analyze(team)
    for(const link of result.links){
      const {from,to,family,skill,tag,reason,condition,weight}=link
      assert.ok(from!==to&&team[from]&&team[to]&&result.tags.includes(tag))
      assert.ok([1,2,3].includes(weight)&&reason&&condition)
      assert.ok([team[from],team[to]].some(u=>u.skills.some(g=>g.name===skill&&g.skill===990000000+family)))
      seen.add(team[from].styleName)
      seen.add(team[to].styleName)
    }
    const distinct=new Set()
    for(const {unit:i,event,weight,reason} of result.needs){
      assert.ok([1,2,3].includes(weight))
      assert.ok(reason.startsWith(team[i].name)&&team[i].skills.some(g=>reason.includes('「'+g.name+'」')))
      events.add(event)
      distinct.add(i+event)
    }
    assert.equal(distinct.size,result.needs.length)
    assert.doesNotMatch(JSON.stringify(result),/undefined|NaN|null/)
    count++
  }
  assert.equal(count,10560)
  assert.equal(seen.size,24)
  assert.deepEqual(events,new Set(['attack','crit','break','dodge','block','support','pp','guard','hp','ultimate','enemyDodge','enemyGuardBreak','guardBreak']))
  assert.deepEqual(roster.map(u=>u.skills.map(g=>g.name)),skillNames)
})
