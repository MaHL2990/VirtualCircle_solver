const {test}=require('node:test')
const assert=require('node:assert/strict')
const {evaluate,fromGame,skills}=require('./static/synergy')
const file=require('./static/role-values')
const index=require('./static/skill-mechanics')
const db=require('./cards.v2.json')
const cards=Object.fromEntries(Object.entries(db.cards).map(([id,c])=>[c.name,{...c,id}]))
function scenario(){
  return {team:[{role:90004001,style:2,will:300,values:[500,510,350,400],counts:{}}],
    enemy:[460,560,490,540],logic:400,cards:['放手一搏','暴言'],compare:'traits'}
}
const run=s=>evaluate(s,file,cards)
test('24 种可用风格每个解锁节点可以检索，升级后只保留一个技能等级',()=>{
  let n=0
  for(const e of file.entries){
    const s=scenario()
    Object.assign(s.team[0],{role:e.role,style:e.style,will:3000,counts:{dodge:5,block:4,attack:10,guardDamage:500}})
    s.stacks=true
    s.cards=Object.keys(cards).filter(k=>cards[k].trait)
    const out=run(s)
    assert.equal(out.active.length,46)
    assert.ok(out.active.every(x=>!x.unknown))
    assert.equal(out.entries[0].length,8)
    assert.equal(new Set(out.entries[0].map(g=>g.skill)).size,8)
    assert.doesNotMatch(JSON.stringify(out),/NaN|undefined|Infinity/)
    for(const g of e.growth.filter(x=>x.skill)){
      const node=index.entries[g.id]
      assert.ok(node.events.length&&node.targets.length&&node.effects.length)
      assert.equal(node.skill,g.skill)
      assert.ok(skills(e,g.will).includes(g))
      n++
    }
  }
  assert.equal(n,288)
  assert.equal(file.entries.length,24)
  assert.ok(!file.entries.some(e=>e.role===90019001))
  assert.ok(!Object.values(index.entries).some(e=>e.role===90019001))
  assert.ok(!index.tokens[19001]&&!index.tokens[19002])
})
test('24 风格均含可复算机制，核对属性、事件及资源规则的节点覆盖',()=>{
  const verified=new Set()
  for(const e of file.entries){
    const seen=new Set()
    for(const g of e.growth.filter(x=>x.skill)){
      const s=scenario()
      Object.assign(s.team[0],{role:e.role,style:e.style,will:g.will})
      s.team.push({role:0,style:0,will:0,values:[1,2,3,4]})
      const out=evaluate({...s,cards:[]},file,{})
      for(const row of [...out.checks,...out.traces,...out.needs]){
        seen.add(row.id)
        verified.add(row.id)
        assert.equal(index.entries[row.id].style,e.style)
      }
    }
    assert.ok(seen.size,e.role+' / '+e.style)
  }
  assert.equal(verified.size,82)
})
test('资源未知时不假定拥有，按技能等级读取数量门槛，严格大于与大于等于分开',()=>{
  const s=scenario(),t=s.team[0]
  Object.assign(t,{role:90011001,style:1,will:200})
  assert.equal(run(s).needs[0].result,null)
  t.resources={blackStone:4}
  assert.equal(run(s).needs[0].result,'还差 1')
  t.resources.blackStone++
  assert.equal(run(s).needs[0].result,'已过资源门槛')
  Object.assign(t,{role:90013001,resources:{luck:25}})
  assert.equal(run(s).needs.find(r=>r.name==='豹豹常数').result,'还差 7')
  t.will=540
  assert.equal(run(s).needs.find(r=>r.name==='豹豹常数+').result,'已过资源门槛')
  Object.assign(t,{role:90012001,resources:{sleep:4}})
  assert.equal(run(s).needs[0].result,'提高 8 个百分点')
})
test('折原露露的普通追击和会心失利的替代直伤分别显示当前门槛',()=>{
  const s=scenario()
  Object.assign(s.team[0],{role:90010001,style:1,will:3000,resources:{hunger:2}})
  s.lead=0
  const hunger=()=>run(s).needs.find(n=>n.key==='hunger')
  assert.match(hunger().rule,/行动时追击吞吃.*≥ 3.*50%/)
  assert.equal(hunger().result,'还差 1')
  s.lost='会心'
  assert.match(hunger().rule,/改为直伤.*≥ 2/)
  assert.equal(hunger().result,'已过资源门槛')
})
test('东爱璃的圣衣取互斥层数，王道读取队伍闪耀',()=>{
  const s=scenario(),t=s.team[0]
  Object.assign(t,{role:90008001,style:1,will:240})
  assert.match(run(s).traces.find(r=>r.name==='璃之宝库').text,/2 层圣衣/)
  t.will=630
  const x=run(s).checks.find(c=>c.name==='璃之宝库+')
  assert.equal(x.before.tier,'圣衣 3 层')
  assert.equal(x.after.tier,'圣衣 2 层')
  t.style=2
  for(t.will of [150,540]){
    t.resources={shine:4}
    assert.equal(run(s).needs.find(r=>r.key==='shine').result,'还差 1')
    t.resources.shine=5
    assert.equal(run(s).needs.find(r=>r.key==='shine').result,'已过资源门槛')
  }
})
test('白神遥累计未命中与豹击率独立，全队攻防分时段展示，海豹信仰只读 1 号位层数',()=>{
  const s=scenario(),t=s.team[0]
  Object.assign(t,{role:90013001,style:1,will:240,resources:{misses:4,luck:10}})
  const need=key=>run(s).needs.find(r=>r.key===key)
  assert.equal(need('misses').result,'还差 1')
  assert.equal(need('luck').result,'转化前全队增伤 4%')
  assert.ok(!run(s).needs.some(x=>x.name.includes('我不玩啦')))
  t.will=630
  t.resources.misses=5
  assert.equal(need('misses').result,'已过资源门槛')
  assert.equal(run(s).needs.find(x=>x.name==='我不玩啦！+').result,'释放后改为全队减伤 4%')
  assert.equal(index.tokens[13001].states[0].values.伤害倍率加成,.004)
  assert.equal(index.tokens[13001].states[1].values.减伤,.004)
  t.style=2
  for(t.will of [240,630]){
    t.resources={revenge:15,frontRevenge:5}
    assert.equal(need('frontRevenge').result,'还差 1')
    t.resources.frontRevenge=6
    assert.equal(need('frontRevenge').result,'已过资源门槛')
    assert.match(need('frontRevenge').rule,/200%/)
  }
})
test('屠龙两级均只结算一段基础倍率，玩家修改不污染内置倍率',()=>{
  const s=scenario(),t=s.team[0]
  Object.assign(t,{role:90011001,style:1,will:150})
  assert.match(run(s).needs[0].rule,/单段基础伤害 950%.*45%/)
  t.will=540
  const custom=structuredClone(file)
  custom.entries.flatMap(e=>e.growth).find(g=>g.id===990011031).args.find(a=>a.key==='fpAoyiRate').value=10
  assert.match(evaluate(s,custom,cards).needs[0].rule,/单段基础伤害 1000%.*65%/)
  assert.match(run(s).needs[0].rule,/单段基础伤害 950%.*65%/)
})
test('塔菲按状态加减固定格挡且闪避归零，首偷恢复当前抗压，菲神睁眼只取一个等级',()=>{
  const s=scenario(),t=s.team[0]
  Object.assign(t,{role:90009001,style:1,will:240,resources:{maxGuard:5000}})
  assert.deepEqual(run(s).after.team[0].slice(1),[510,350,0])
  t.cat='pillar'
  assert.equal(run(s).after.team[0][1],760)
  t.cat='gloom'
  assert.equal(run(s).after.team[0][1],485)
  for(t.will of [240,630]){
    const q=run(s).needs.find(r=>r.key==='maxGuard')
    assert.equal(q.result,'最多恢复 400 点抗压')
    assert.doesNotMatch(index.entries[q.id].summary,/提高抗压上限/)
  }
  t.style=2
  for(const [will,points] of [[150,1],[540,2]]){
    t.will=will
    const out=run(s),traces=out.traces.filter(r=>r.name.includes('菲神睁眼'))
    assert.equal(out.after.team[0][3],0)
    assert.equal(traces.length,1)
    assert.match(traces[0].text,/30%、30%/)
    assert.ok(traces[0].text.includes('恢复 '+points+' 点行动值'))
  }
})
test('双卡协同、跨过自身和对手门槛、逐卡撤下、概率路径和负协同',()=>{
  const s=scenario()
  s.team.push({role:90003001,style:2,will:630,values:[410,300,330,450],counts:{}})
  const result=run(s)
  assert.equal(result.after.team[0][0],515)
  assert.equal(result.after.enemy[1],509.6)
  assert.deepEqual(result.chains,[{i:0,before:0,after:.3}])
  assert.deepEqual(result.checks.filter(x=>x.i===0).map(x=>x.change),[1,1])
  assert.equal(result.checks.find(x=>x.name==='星德斩+').change,-1)
  for(const subset of result.impacts)assert.ok(subset.some(x=>x.name==='鲨鳍连拍'&&x.change===1))
  for(const name of s.cards)assert.equal(run({...s,cards:[name]}).chains[0].after,0)
  const empty=run({...s,cards:[]})
  assert.ok(empty.options.some(x=>x.names.length===2&&x.names.every(n=>s.cards.includes(n))))
  assert.equal(empty.checks[0].change,0)
})
test('只使用与策略对应的强化档，常态和胜出档互斥，同名不重复',()=>{
  const s=scenario()
  s.cards.push('放手一搏','灵活走位')
  s.won='破招'
  const r=run(s)
  assert.equal(r.active.length,3)
  assert.equal(r.after.team[0][0],547)
  assert.equal(r.after.enemy[1],392)
  assert.equal(r.active[2].win,false)
  s.won='会心'
  assert.equal(run(s).after.team[0][0],515)
})
test('门槛相等时按效果图，已满足时无额外收益，升级后互斥分支不重复奖励',()=>{
  const s=scenario()
  s.team[0].values[1]=500
  const a=run(s)
  assert.equal(a.checks[0].before.pass,true)
  assert.equal(a.checks[0].change,0)
  s.team[0].will=720
  s.enemy=[460,500,490,513]
  const b=run(s)
  const checks=b.checks.filter(c=>c.name.startsWith('鲨鳍连拍'))
  assert.equal(checks.length,1)
  assert.equal(checks[0].before.tier,'普通')
  assert.equal(checks[0].after.tier,'强化')
  assert.equal(b.chains.length,0)
})
test('玩家修改意志与触发概率、卡牌曲线即时生效，原始备份及未知模板安全',()=>{
  const s=scenario(),player=structuredClone(file),catalog=structuredClone(cards)
  const skill=player.entries.find(x=>x.role===s.team[0].role&&x.style===2).growth.find(g=>g.name==='鲨影奇袭')
  skill.args.find(a=>a.key==='fpCounterChance').value=.25
  assert.equal(evaluate(s,player,catalog).chains[0].after,.15)
  skill.will=350
  assert.equal(evaluate(s,player,catalog).chains.length,0)
  const t=catalog['放手一搏'].trait
  t.params.fDirectBaseRatio[8]=.12
  assert.equal(evaluate(s,file,catalog).after.team[0][0],560)
  t.effect='自行定义效果'
  const custom=evaluate(s,file,catalog)
  assert.equal(custom.active[0].unknown,true)
  assert.equal(custom.after.team[0][0],500)
  assert.equal(run(s).chains[0].after,.3)
  assert.throws(()=>evaluate(s,{...file,version:'other'},cards),/版本/)
})
test('扇宝内劲与全队行动值分开计算，不能把队友闪避算给本人',()=>{
  const s=scenario()
  s.cards=['连吃带拿']
  s.team.push({role:90005001,style:1,values:[1,2,3,4],will:150,counts:{dodge:2}})
  s.team[0].counts.dodge=1
  const a=run(s)
  assert.equal(a.active[0].result,.3)
  assert.match(a.traces[0].text,/格挡 \+0/)
  s.team[1].counts.dodge=3
  assert.equal(run(s).active[0].result,.36)
  assert.match(run(s).traces[0].text,/格挡 \+80/)
  s.team[1].counts.dodge=100
  assert.match(run(s).traces[0].text,/格挡 \+240/)
  assert.deepEqual(run(s).checks.map(c=>c.change),[0,0])
})
test('只读入实际出场者和特殊格，比较裸面板、相邻拼点和激活特性三种范围',()=>{
  const input={count:1,strategy:{lead:1},people:[{logic:500,base:[1,2,3,4]},
    {roleId:90004001,styleId:1,will:300,logic:400,base:[480,490,350,400]}]}
  const plan={logic:400,people:[{index:1,values:[500,490,350,400]}],
    cards:{1:{active:false,name:'暴言'},2:{active:true,name:'放手一搏'}}}
  assert.equal(fromGame(input,null).team[0].index,1)
  const s=fromGame(input,plan,new Map([[1,2]]))
  assert.deepEqual(s.cards,['放手一搏'])
  assert.deepEqual(s.team.map(t=>[t.role,t.style]),[[90004001,2]])
  assert.equal(run(s).checks[0].change,0)
  s.compare='layout'
  assert.equal(run(s).checks[0].change,1)
  assert.equal(run(s).after.team[0][0],500)
  s.compare='all'
  assert.equal(run(s).after.team[0][0],515)
  s.team[0].values[0]=0
  assert.equal(plan.people[0].values[0],500)
})
test('累计特性仅在勾选后计入门槛，次数封顶，样本跨零去重，判定方向正确',()=>{
  const s=scenario()
  s.cards=['磨刀石','痛击弱点']
  s.team[0].counts.attack=100
  const a=run(s)
  assert.equal(a.after.team[0][0],500)
  s.stacks=true
  const b=run(s)
  assert.ok(b.after.team[0][0]>500)
  assert.ok(b.after.enemy[1]<560)
  assert.equal(b.checks[1].coverage.length,7)
  assert.equal(b.related[0][b.entries[0].findIndex(g=>g.name==='鲨鳍连拍')].length,2)
  s.team[0].counts.attack=1000
  assert.deepEqual(run(s).after,b.after)
  s.enemy[1]=0
  assert.deepEqual(run(s).samples,[0,20,40,60])
})
test('全队同比提高会心保持相对排名，改变相邻卡拼点可以改变贪心的门槛',()=>{
  const s=scenario()
  s.cards=['心眼']
  s.team.push({role:90012001,style:2,values:[300,300,360,300],base:[300,300,340,300],will:210,counts:{}})
  const greed=()=>run(s).checks.find(c=>c.name==='贪心')
  assert.equal(greed().change,0)
  s.compare='layout'
  assert.equal(greed().change,1)
})
