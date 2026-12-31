const {test}=require('node:test')
const assert=require('node:assert/strict')
const {evaluate}=require('./static/trait-effects')
const {fromGame}=require('./static/synergy')
const db=require('./cards.v2.json')
const cards=Object.fromEntries(Object.entries(db.cards).map(([id,c])=>[c.name,{...c,id}]))
const member=(counts={},more={})=>({values:[500,400,300,200],maxGuard:400,guard:200,mana:0.5,counts,...more})
const scenario=(names,more={})=>({team:[member()],cards:names,enemy:[460,560,490,540],
  logic:400,hp:600,maxHp:1000,enemyHp:700,enemyMaxHp:1000,enemyAid:100,score:50,...more})
const run=(names,more)=>evaluate(scenario(names,more),cards)
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' ≠ '+b)
const axes=['output','survival','resource','utility']

test('全部 46 种特性按常态和对应胜出档计算，12 张无特性卡不计入',()=>{
  const counts={block:2,dodge:2,attack:3,support:2,break:1,crit:1,guardDamage:200,ultimate:1,
    enemyDodge:1,enemyGuardBreak:1,guardBreak:1,dodgeAfterGuardBreak:0}
  const team=[member(counts),member(counts),member(counts)]
  for(const won of ['','破招','格挡','会心','闪避']){
    const s=scenario(Object.keys(cards),{team,won})
    const before=structuredClone(s)
    const x=evaluate(s,cards)
    assert.deepEqual(s,before)
    assert.equal(x.rows.length,46)
    assert.deepEqual(x.unknown,[])
    for(const r of x.rows){
      assert.equal(r.phase,won===db.kinds[cards[r.name].kind]?'win':'normal')
      assert.ok(Number.isFinite(r.gain)&&Number.isFinite(r.value)&&!r.missing,r.name)
    }
    for(const axis of axes){
      assert.ok(x[axis]>0&&x[axis]<1)
      near(x[axis],x.raw[axis]/(1+Math.abs(x.raw[axis])))
    }
  }
})

test('使用实际盘面的激活标志、逻辑和卡库参数，同名仅算一次，改模板的卡停止自动结算',()=>{
  const plan={people:[{index:0,values:[500,500,500,500]}],logic:25,
    cards:{a:{name:'放手一搏',active:false},b:{name:'副本',active:true},c:{name:'副本',active:true}}}
  const game={people:[{base:[400,400,400,400],logic:800}]}
  const copy=structuredClone(cards.放手一搏)
  copy.name='副本'
  copy.id='user:copy'
  copy.trait.params.fDirectBaseRatio=[0,0.08]
  copy.trait.params.fCrushAddRatio=0.13
  const lib={...cards,副本:copy}
  const s=fromGame(game,plan)
  for(const selected of [s.cards,plan.cards]){
    const a=evaluate({...s,cards:selected},lib)
    assert.equal(a.rows.length,1)
    assert.equal(a.team[0][0],520)
    assert.equal(evaluate({...s,cards:selected,won:'破招'},lib).team[0][0],565)
  }
  copy.trait.normal='自定义'
  const result=evaluate(s,lib)
  assert.deepEqual(result.unknown,['副本'])
  assert.deepEqual(result.team,[plan.people[0].values])
})

test('开场和事件百分比加在原始面板，受伤按全队跨档，拼点不重复计分',()=>{
  const team=[member({attack:3,guardDamage:199}),member({attack:4,guardDamage:1})]
  const x=run(['放手一搏','磨刀石','年功序列','暴言','痛击弱点','心之壁'],{team})
  assert.deepEqual(x.team,[[580,490,300,200],[580,490,300,200]])
  assert.equal(x.enemy[1],442.4)
  assert.deepEqual(axes.map(k=>x[k]),[0,0,0,0])
  near(x.rows.find(r=>r.name==='暴言').value,-50.4)
  near(x.totals.格挡,90+117.6)
  assert.equal(run(['年功序列'],{team:[team[0]]}).team[0][0],500)
  assert.equal(run(['磨刀石','放手一搏'],{team,won:'破招'}).team[0][0],727)
})

test('回合初固定值随事件衰减或移除，首次破防仅影响出战者',()=>{
  const names=['全防住了','狮子防守','摸头闪避','逃跑路线']
  const panel=n=>run(names,{team:[member({dodge:n,block:n})]}).team[0]
  assert.deepEqual(panel(0),[500,1300,300,1100])
  assert.deepEqual(panel(1),[500,550,300,950])
  assert.deepEqual(panel(3),[500,400,300,200])
  const team=[member({guardBreak:1}),member({guardBreak:2,dodge:1})]
  assert.deepEqual(run(['无法选中'],{team}).team.map(v=>v[3]),[800,200])
  assert.deepEqual(run(['无法选中'],{team,front:1}).team.map(v=>v[3]),[200,200])
  team[1].counts.dodgeAfterGuardBreak=0
  assert.deepEqual(run(['无法选中'],{team,front:1}).team.map(v=>v[3]),[200,800])
})

test('会心后只承认已知的新增层数，强化的奖池叠加不清零',()=>{
  const team=[member({crit:1,dodge:3,block:1,break:2,enemyDodge:2})]
  const names=['意念合一','联动','奖池叠加']
  assert.equal(run(names,{team}).team[0][2],300)
  const sinceCrit={dodge:1,break:1,enemyDodge:1}
  assert.equal(run(names,{team,sinceCrit}).team[0][2],300+180+240*2+30)
  assert.equal(run(['奖池叠加'],{team,won:'会心'}).team[0][2],360)
  team[0].counts.crit=0
  assert.equal(run(names,{team}).team[0][2],300+180*3+240*6+60)
})

test('行动值每卡全队共享上限，首次会心只触发一次，敌方扣减与己方回复分开限幅',()=>{
  const team=[member({dodge:2,crit:4}),member({dodge:2,crit:5})]
  const names=['连吃带拿','大发明家','小巧思']
  const x=run(names,{team})
  near(x.raw.resource,0.36+0.15+0.12)
  near(x.rows[2].value,-0.12)
  near(x.rows[2].gain,0.12)
  near(run(names,{team,used:{连吃带拿:0.30},enemyAp:0.04}).raw.resource,0.06+0.15+0.04)
  for(const order of [names,[...names].reverse()]){
    const r=run(order,{team,apRoom:0.1,enemyAp:0})
    near(r.totals.行动值,0.1)
    near(r.rows.find(m=>m.name==='连吃带拿').gain,0.1*0.36/0.51)
  }
})

test('连携分清 2 号位与后台，按人封顶，讨口子王仅前三回合首次闪避',()=>{
  const team=[member({dodge:4,block:3}),member({},{mana:0.98}),member()]
  const byName=(name,round=1)=>run([name],{team,round,front:1}).rows[0].changes
  const refill=byName('讨口子王',3)
  near(refill[0],0.03533)
  near(refill[2],0.03533)
  assert.equal(refill[1],0)
  assert.deepEqual(byName('讨口子王',4),[0,0,0])
  near(byName('贴贴')[1],0.02)
  near(byName('全面戒备')[0],0.09)
  near(run(['贴贴','全面戒备'],{team}).raw.resource,(0.02+0.09)/3)
  assert.equal(run(['贴贴','讨口子王','全面戒备'],{team:[team[0]]}).raw.resource,0)
})

test('抗压按人核对已回复量与实际缺口，首胜补满、同接回复和减伤各有上限',()=>{
  const team=[member({block:30}),member({block:5},{guard:396}),member({block:3},{used:{提前待机:0.14}})]
  const x=run(['提前待机'],{team})
  near(x.raw.survival,(0.15+0.01+0.01)/3)
  const won='格挡'
  near(run(['不内耗'],{won,team}).raw.survival,0.32+0.5/3)
  near(run(['不内耗'],{won,team,firstWin:false}).raw.survival,0.32)
  const combined=run(['不内耗','提前待机'],{won,team})
  near(combined.raw.survival,0.32+(0.5+0.01+0.117)/3)
  near(combined.rows[0].changes[0],combined.rows[0].refill)
  near(combined.guardRecovery[0],0.5)
  near(combined.guardRecovery[1],0.01)
  near(combined.guardRecovery[2],0.117)
  near(combined.totals.抗压,(0.5+0.01+0.117)/3)
  near(run(['同社情','加厚钢板'],{hp:990,hpReduction:0.98}).raw.survival,0.01+0.02)
  assert.equal(run(['同社情'],{hp:1000}).raw.survival,0)
})

test('伤害看攻击类别与同接条件，功能降幅不会按涉及资源重复相加',()=>{
  const names=['鲸落','记仇','会心一击','热血组合技','上嘴脸']
  const team=[member({break:1,crit:1,support:2})]
  assert.equal(run(names).output,0)
  near(run(names,{team}).raw.output,0.18+0.09+0.09+0.24+2*0.03)
  near(run(names,{team,hp:700,supportBeforeCrit:0}).raw.output,0.09+0.09+0.24)
  near(run(['战歌起']).raw.output,0.7*0.06)
  near(run(['掌控节奏','高能时刻','钓鱼','情绪雪崩','限流']).raw.utility,0.2+0.09+0.06+0.048+0.09)
  const x=run(['鲸落','战歌起','钓鱼'],{team,enemyHp:null,enemyAid:null})
  assert.ok(x.rows.every(r=>r.missing&&r.gain===0))
})

test('不同副本合计降低敌方同一拼点最多扣至零，调换卡位不改变贡献',()=>{
  const lib={...cards}
  for(const name of ['副本 A','副本 B']){
    const copy=structuredClone(cards.暴言)
    copy.name=name
    copy.trait.params.fDirectBlockReduceRatio=0.8
    lib[name]=copy
  }
  for(const order of [['副本 A','副本 B'],['副本 B','副本 A']]){
    const result=evaluate(scenario(order),lib)
    assert.equal(result.enemy[1],0)
    near(result.totals.格挡,560)
    near(result.rows[0].gain,280)
  }
})
