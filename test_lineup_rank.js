const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const rank=require('./static/lineup-rank')
const policy=require('./static/lineup-policy')
const values=require('./static/role-values')
const catalog=runInNewContext(readFileSync('static/roster.js','utf8')+'\nRoleCatalog')
const db=require('./cards.v2.json')
const cards=Object.fromEntries(Object.entries(db.cards).map(([id,c])=>[c.name,{...c,id}]))
const library={cards,variants:cards}
function role(id,style=1,will=300,base=[500,510,350,400]){
  return {roleId:90000001+1000*id,styleId:style,will,base,lockStyle:true,logic:200,attack:60,pressure:700}
}
function fixture(people,lead=-1){
  const game={mode:'star',strategy:{lead},grid:'TOO',stock:{},people,count:Math.min(3,people.length)}
  const plan=(names=[],stars=100,ids=people.slice(0,game.count).map((_,i)=>i))=>({
    total:stars,logic:400,values:{star:stars},unlock:[],
    people:ids.map((index,i)=>({index,values:people[index].base,attack:people[index].attack,pressure:people[index].pressure,pos:i*2})),
    metrics:{min:30,attack:60000,pressure:700000,traits:new Set(names).size},
    cards:Object.fromEntries(names.map((name,i)=>[i+12,{name,code:name,star:10,lost:0,active:true}])),
  })
  const choose=(root,settings={},file=values,library=cards,model=null)=>rank.decide(game,root,file,catalog,library,settings,model)
  return {plan,game,choose}
}

test('从实际持卡提示双卡组合，七海跨过两项门槛，星瞳同时受限，原局和缓存不被改写',()=>{
  const {game,plan,choose}=fixture([role(4,2),role(3,2,630,[475,370,400,320])],1)
  game.stock={'放手一搏':[1,20],'暴言':[1,25],'钢铁意志':[1,15]}
  const pair=plan(['放手一搏','暴言']),root={...plan(),experimentChoices:[plan(['放手一搏']),pair]}
  const before=JSON.stringify({game,root})
  assert.deepEqual(new Set(rank.hints(game,values,library)),new Set(['放手一搏','暴言']))
  const result=choose(root,{mode:'manual',enemy:[460,560,490,540]})
  const out=result.choices.find(a=>a.directions.includes('output'))
  assert.equal(out.plan,pair)
  assert.equal(out.lead,1)
  assert.equal(out.detail.members[0].index,1)
  for(const [name,sign] of [['鲨影奇袭',1],['鲨鳍连拍',1],['星德斩+',-1]])
    assert.ok(out.detail.checks.some(c=>c.name===name&&c.change===sign),name)
  assert.ok(out.detail.delta.output>0)
  assert.equal(JSON.stringify({game,root}),before)
  assert.equal(choose(pair,{enemy:[300,800,440,500]}).best.detail.checks.some(c=>c.name==='鲨鳍连拍'),false)
})

test('技能锁定后读取实际玩家参数，改变触发概率会改变输出排序，未激活特性无收益',()=>{
  const {plan,choose}=fixture([role(4,2)],0)
  const p=plan(['放手一搏','暴言']),original=choose(p).best
  const custom=structuredClone(values)
  const g=custom.entries.flatMap(t=>t.growth).find(g=>g.id===990004023)
  g.args.find(a=>a.key==='fpCounterChance').value=0
  const edited=choose(p,{},custom).best
  assert.ok(edited.scores.output<original.scores.output)
  const alternative=plan()
  alternative.people[0].attack+=1
  const midpoint=(edited.scores.output+original.scores.output)/2
  for(let n=1;n<=300;n++){
    alternative.people[0].attack=n
    if(choose(alternative).best.scores.output>midpoint)break
  }
  const pool={...p,experimentChoices:[alternative]}
  const top=file=>choose(pool,{},file).choices.find(a=>a.directions.includes('output')).plan
  assert.equal(top(values),pool)
  assert.equal(top(custom),alternative)
  const updated=structuredClone(cards)
  updated['放手一搏'].trait.params.fDirectBaseRatio=0
  assert.ok(choose(p,{},values,updated).best.scores.output<original.scores.output)
  for(const card of Object.values(p.cards))card.active=false
  assert.deepEqual(choose(p).best.detail.delta,{overall:0,output:0,survival:0})
  assert.deepEqual(choose(p).best.scores,choose(plan()).best.scores)
})

test('按完整方案合并三个方向，角色、主手不同则保留，启用外部权重不覆盖规则结果',()=>{
  const people=[role(3),role(4),role(5),role(6)]
  for(const [i,p] of people.entries()){
    p.lockStyle=false
    p.attack=10+30*i
    p.pressure=400+100*i
  }
  const {game,plan,choose}=fixture(people)
  const root=plan()
  root.experimentChoices=[plan([],100,[1,2,3])]
  const decision=choose(root)
  assert.equal(decision.actions,48)
  assert.deepEqual(decision.choices.flatMap(a=>a.directions).sort(),['output','overall','survival'])
  assert.ok(decision.choices.length>=2)
  for(const a of decision.choices)for(const k of a.directions){
    assert.equal(a.scores[k],Math.max(...decision.choices.map(q=>q.scores[k])))
    assert.ok(a.detail.members.some(m=>m.index===a.lead))
  }
  const model={schema:policy.schema,snapshot:values.version,name:'回归测试',
    weights:Object.fromEntries(Object.keys(policy.baseline).map(k=>[k,k==='leadAttack'?-1:0]))}
  const withModel=choose(root,{},values,cards,model)
  assert.equal(withModel.best.lead,0)
  assert.deepEqual(withModel.reference.scores,decision.best.scores)
  people.forEach(p=>{p.lockStyle=true;p.deputy=true})
  const fixed=choose(plan())
  assert.equal(fixed.actions,1)
  assert.deepEqual(fixed.best.directions,rank.axes)
  assert.equal(fixed.best.lead,-1)
  assert.equal(fixed.best.detail.deputy,-1)
  people[3].deputy=false
  game.strategy.lead=3
  const locked=choose(root,{noLead:true})
  assert.equal(locked.actions,1)
  assert.equal(locked.best.lead,3)
  assert.equal(locked.best.plan,root.experimentChoices[0])
  assert.deepEqual(locked.best.detail.assigned,[1,2])
  assert.throws(()=>choose(plan()),/合法/)
  game.strategy.lead=-1
  assert.ok(choose(root,{noLead:true}).choices.every(a=>a.lead===-1))
})

test('激活特性同名只算一次，综合目标去除种类分，特殊格可以弥补一星差距',()=>{
  const {game,plan,choose}=fixture([role(4,2)],0)
  const solo=plan(['放手一搏']),pair=plan(['放手一搏','放手一搏'])
  assert.deepEqual(choose(pair).best.scores,choose(solo).best.scores)
  const lower=plan(['放手一搏','暴言'],99)
  const a=choose({...plan(),experimentChoices:[lower]})
  assert.equal(a.choices.find(x=>x.directions.includes('output')).plan,lower)
  const x=plan(),y=plan()
  game.mode='mix'
  x.values.mix=80;x.parts={traits:0}
  y.values.mix=95;y.parts={traits:15}
  const r=choose({...x,experimentChoices:[y]})
  assert.deepEqual(r.best.scores,choose(x).best.scores)
})

test('策略互斥，事件档位改变可用技能，溢出回复无法重复加分',()=>{
  const {plan,choose}=fixture([role(4,1,3000)],0)
  const p=plan(['精准格挡','提前待机'])
  const base=choose(p).best,win=choose(p,{won:'格挡'}).best
  assert.ok(win.detail.members[0].values[1]>base.detail.members[0].values[1])
  assert.notEqual(win.scores.survival,base.scores.survival)
  assert.equal(rank.options({won:'格挡',lost:'破招'}).lost,'')
  const file=structuredClone(values)
  const song=file.entries.flatMap(e=>e.growth).find(g=>g.id===990004016)
  song.args.find(a=>a.key==='fpTriggerRatio').value=.9
  const capped=choose(p,{},file).best.detail.cards.find(r=>r.name==='提前待机')
  assert.equal(capped.value,0)
  const other=fixture([role(10,2,3000),role(4)],0)
  const skill=a=>a.best.detail.members[0].rows.find(r=>r.skill===990010040)
  assert.equal(skill(other.choose(other.plan(),{lost:'破招'})).ready,true)
  assert.equal(skill(other.choose(other.plan(),{won:'破招'})).ready,false)
})

test('赛前一律满同接和满抗压，旧存档的受伤状态不影响三种模式或回复收益',()=>{
  const {plan,choose}=fixture([role(4,1,1300)],0)
  const p=plan(['鲸落','同社情','提前待机'])
  for(const mode of ['unknown','partial','manual']){
    const s={mode,enemy:[580,510,290,510],known:[500,null,null,null]}
    const normal=choose(p,s)
    const old=choose(p,{...s,life:10,enemyLife:70,guard:5,enemyGuard:18})
    assert.deepEqual(normal,old)
    assert.ok(normal.best.detail.cases.every(c=>c.cards.every(r=>r.value===0)))
    assert.equal(normal.best.detail.delta.survival,0)
  }
})

test('24 种风格全解锁，所有特性、无主手及零面板均返回有限值',()=>{
  for(const entry of values.entries){
    const person={roleId:entry.role,styleId:entry.style,base:[0,0,0,0],will:3000,pressure:0,attack:0,logic:0,lockStyle:true}
    const {plan,choose}=fixture([person])
    const all=plan(Object.keys(cards).filter(k=>cards[k].trait))
    const a=choose(all,{enemy:[0,0,0,0],noLead:true}).best
    assert.equal(a.detail.members[0].rows.length,8)
    assert.equal(a.detail.cards.length,46)
    assert.ok(Object.values(a.scores).every(Number.isFinite))
    assert.ok(Object.values(a.detail.delta).every(Number.isFinite))
    assert.equal(a.detail.members[0].style,entry.style)
  }
})
