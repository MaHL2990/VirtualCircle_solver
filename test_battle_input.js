const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync,existsSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {build}=require('./static/battle-input')
const file=require('./static/role-values')
const catalog=runInNewContext(readFileSync('static/roster.js','utf8')+';RoleCatalog')
const cards=Object.fromEntries(Object.entries(require('./cards.v2.json').cards).map(([id,c])=>[c.name,{id,...c}]))
const rank=require('./static/lineup-rank')
const mechanics=require('./static/card-mechanics')
function unit(roleId,styleId=1,will=400){
  return {roleId,styleId,will,attack:60,pressure:700,base:[430,440,450,460]}
}
function prepare(people=[unit(90003001)],trial={},lead=-1){
  return {game:{people,strategy:{lead}},source:'原始备份',file,catalog,cards,trial}
}

test('默认独立取 21 个场景，镜像与工作台、评级输入互不联动',()=>{
  const p=prepare([unit(90003001),unit(90004001)])
  const before=JSON.stringify(p)
  const {config,notes}=build(p)
  const [left,right]=config.teams
  assert.equal(config.trace,'balanced-even')
  assert.equal(config.mirror,true)
  assert.deepEqual(config.scenarios,rank.scenarios(p.game,p.trial,catalog).map(({id,label,enemy})=>({id,label,enemy})))
  assert.equal(config.scenarios.length,21)
  assert.equal(left.hp,300)
  assert.equal(left.members.length,2)
  assert.equal(right.members.length,2)
  assert.ok(notes.some(n=>n.includes('镜像')))
  left.members[0].panel[0]=999
  left.members[0].ultimate.power=99
  right.members[0].panel[0]=888
  assert.equal(right.members[0].ultimate.power,5)
  assert.notEqual(config.scenarios[1].enemy[0],888)
  assert.equal(JSON.stringify(p),before)
})

test('按固定主手、指定副手、原索引顺序选人，手动敌方四维含零，旧剩余比例不带入',()=>{
  const p=prepare([unit(90003001),unit(90004001),unit(90005001),unit(90006001)],
    {mode:'manual',enemy:[0,100,200,300],hpRatio:.1,guardRatio:.3},3)
  p.game.people[2].deputy=true
  const {config}=build(p)
  assert.deepEqual(config.teams[0].members.map(m=>m.role),[90006001,90005001,90003001])
  assert.equal(config.scenarios.length,1)
  assert.deepEqual(config.teams[1].members[0].panel,[0,100,200,300])
  assert.equal(config.teams[0].members[0].guard,700)
  assert.equal(config.teams[0].hp,300)
})

test('按工作台部分已知规则处理敌方角色和已知项，四维齐全时合并为一场',()=>{
  const p=prepare([unit(90003001),unit(90004001)],{mode:'partial',known:[null,0,650,null],roleId:90004001,styleId:2})
  const {config}=build(p)
  assert.equal(config.scenarios.length,21)
  assert.ok(config.scenarios.every(s=>s.enemy[1]===0&&s.enemy[2]===650))
  const [main,other]=config.teams[1].members
  assert.equal(main.role,90004001)
  assert.equal(main.style,2)
  assert.equal(main.ultimate.power,5.5)
  assert.equal(other.role,90003001)
  p.trial.known=[0,0,650,0]
  p.trial.styleId=0
  const one=build(p).config
  assert.equal(one.scenarios.length,1)
  assert.equal(one.teams[1].members[0].ultimate,undefined)
})

test('摆法、推荐风格、特殊格、芯盒与相邻卡单位准确，攻抗与星级只结算一次',()=>{
  const p=prepare([unit(90003001),unit(90004001),unit(90005001)])
  p.game.box='合锋破阵'
  p.plan={rank:{members:[{index:1,style:2}],lead:1},total:105,bonus:{attack:105,live:4200,damage:10.5,assist:20},
    people:[0,1,2].map(index=>({index,values:[300,400,500,600],attack:173.5,pressure:1820,
      buffs:{驻场加成:5,抗压穿透:6,积极:2,协同:5,同接减伤:3,连携加成:4}})),
    logic:400,cards:{1:{active:true,name:'放手一搏'},2:{active:true,name:'放手一搏'},3:{active:false,name:'心眼'}}}
  const before=JSON.stringify(p.plan)
  const t=build(p).config.teams[0],m=t.members[0]
  assert.equal(t.hp,4500)
  assert.deepEqual(t.greatest,['破招','会心'])
  assert.equal(m.role,90004001)
  assert.equal(m.style,2)
  assert.equal(m.attack,173.5)
  assert.equal(m.guard,1820)
  assert.deepEqual(m.panel,[309,400,500,600])
  assert.deepEqual(m.stats,{87:1.02,89:1.05,102:.155,103:.24,122:.06,260:.03})
  assert.equal(JSON.stringify(p.plan),before)
})

test('可选意志成长和奥义从角色副本取值，升级节点使用对应字段，不动原表',()=>{
  const p=prepare([unit(90003001),unit(90011001,1,600)])
  p.source='玩家副本'
  p.file=structuredClone(file)
  const base=p.file.entries[0].growth
  base.find(g=>g.name==='格挡'&&g.will===90).nums[0].value=170
  base.find(g=>g.kind==='ultimate').args.find(a=>a.key==='damage.90003201').value=3
  const dragon=p.file.entries.find(e=>e.role===90011001&&e.style===1).growth
  dragon.find(g=>g.kind==='ultimate'&&g.level===2).args.find(a=>a.singleHit).value=6.67
  const current=build(p).config.teams[0].members
  assert.equal(current[0].panel[1],440)
  assert.equal(current[0].ultimate.power,3)
  assert.equal(current[1].ultimate.power,6.67)
  const {config,notes}=build(p,{growth:true})
  assert.equal(config.teams[0].members[0].panel[1],610)
  assert.ok(notes.join('').includes('玩家副本'))
  assert.equal(build(prepare(),{growth:true}).config.teams[0].members[0].panel[1],490)
})

test('每个风格均可初始化，20个风格取独立奥义分支，缺失伤害定义不填零',()=>{
  let checked=0
  for(const e of file.entries){
    const p=prepare([unit(e.role,e.style)])
    const u=build(p).config.teams[0].members[0]
    if(u.ultimate){
      checked++
      assert.ok(u.ultimate.hits>0&&u.ultimate.hits<=30)
      assert.ok(u.ultimate.power>0&&u.ultimate.power<=100)
    }
    assert.ok(u.moves.length&&u.moves[0].cost>0)
    p.game.people[0].will=0
    assert.equal(build(p).config.teams[0].members[0].ultimate,undefined)
  }
  assert.equal(checked,20)
  assert.ok(build(prepare([])).notes.some(n=>n.includes('示例')))
})

test('至高之塔分别载入上限和双方破防回复，镜像更换角色后清除个人连携规则',()=>{
  const p=prepare([unit(90009001,2,1299)])
  const main=()=>build(p).config.teams.map(t=>t.members[0])
  assert.deepEqual(main()[0].link,{maxRatio:2.5,allyBreak:20,enemyBreak:0})
  p.game.people[0].will=1300
  assert.deepEqual(main()[1].link,{maxRatio:2.5,allyBreak:20,enemyBreak:25})
  p.file=structuredClone(file)
  const skill=p.file.entries.flatMap(e=>e.growth).find(g=>g.id===990009016)
  skill.args.find(a=>a.key==='nEnemyBreakMana').value=13
  p.trial={mode:'partial',roleId:90007001,styleId:1}
  const [me,other]=main()
  assert.equal(me.link.enemyBreak,13)
  assert.equal(other.link,undefined)
  assert.equal(other.support.power,5)
  assert.match(build(p).notes.join(''),/换牙期.*200%.*普通连携/)
  p.game.people[0].styleId=1
  assert.equal(main()[0].link,undefined)
})

test('意志加成按队友限制与星数取整，已解锁的闪避归零沿用协同页规则',()=>{
  const p=prepare([unit(90006001,2,30),unit(90009001,1,0)])
  p.plan={people:p.game.people.map((m,index)=>({index,values:m.base})),total:99}
  const {config,notes}=build(p,{growth:true})
  const [bean,cat]=config.teams[0].members
  assert.equal(bean.attack,60)
  assert.equal(cat.attack,64)
  assert.equal(cat.panel[3],0)
  assert.equal(p.game.people[1].base[3],460)
  assert.ok(notes.some(n=>n.includes('闪避置为零')))
})

function traitInput(names,logic=400){
  const p=prepare()
  p.plan={people:[{index:0,values:p.game.people[0].base}],logic,total:90,
    cards:names.map(name=>({name,active:true}))}
  return p
}

test('逐卡对照 20 个事件型特性的常态、策略升档、作用方及上限，其他图保持独立',()=>{
  const ids=[93101,94102,93203,93402,93305,94201,91304,93105,92104,93205,
    92401,92403,93301,92204,93303,92303,92402,93403,94301,94302]
  for(const logic of [0,235,400,3000]){
    const {config,notes}=build(traitInput(Object.keys(cards),logic))
    const [left,right]=config.teams
    assert.equal(left.traits.length,ids.length)
    assert.deepEqual(right.traits,[])
    const pending=notes.find(n=>n.includes('待补事件效果'))
    for(const id of ids){
      const {name}=mechanics.byId['vc:'+id]
      const t=left.traits.find(t=>t.name===name)
      assert.ok(t,name)
      const base=mechanics.evaluate(cards[name],logic)
      const win=mechanics.evaluate(cards[name],logic,true)
      for(const k of ['strategy','event','stat','op','side','amount','cap','oncePerRound'])
        assert.equal(t[k],base[k],name+' '+k)
      assert.equal(t.winAmount,win.amount)
      assert.equal(t.winCap,win.cap)
      assert.ok(!pending.includes('「'+name+'」'))
    }
    assert.ok(pending.includes('讨口子王'))
    assert.ok(pending.includes('小巧思'))
    assert.deepEqual(left.traits.filter(t=>t.oncePerRound).map(t=>t.name),['大发明家'])
    assert.ok(left.traits.filter(t=>t.side==='enemy').every(t=>t.amount<0&&t.cap>0))
  }
})

test('自定义卡名和两档参数可用，同名多次激活只计一次，未激活和损坏特性不触发',()=>{
  const p=traitInput(['玩家自定','玩家自定','抱头蹲防','鲸落'])
  const custom=structuredClone(cards.大发明家)
  custom.name='玩家自定'
  custom.trait.params.fBasePPRecover=.25
  custom.trait.params.fWinPPRecover=.45
  const missing=structuredClone(cards.鲸落)
  delete missing.trait.params.fWinDamageAddRatio
  p.cards={...cards,玩家自定:custom,鲸落:missing}
  p.plan.cards[2].active=false
  const {config,notes}=build(p)
  assert.deepEqual(config.teams[0].traits,[{name:'玩家自定',strategy:'会心',event:'crit',
    stat:'行动值',op:'recover',side:'ally',amount:.25,winAmount:.45,oncePerRound:true}])
  assert.ok(notes.some(n=>n.includes('待补事件效果')&&n.includes('鲸落')))
})

const tables='local/battle-audit/MasterData/Tables/'
test('本地快照可用时核对普攻、平均PP、连携伤害样例', {skip:!existsSync(tables+'skill_tbdamagedefine.json')},()=>{
  const read=key=>JSON.parse(readFileSync(tables+key+'.json'))
  const rows=read('skill_tbdamagedefine'),stats=read('numeric_tbcharacternumeric')
  for(const role of catalog){
    const m=build(prepare([unit(role.id)])).config.teams[0].members[0]
    assert.equal(m.averagePP,stats.find(row=>row.id===1000+(role.id-90000001)/1000).numeric_map['167'])
    for(const move of [m.moves[0],m.support].filter(Boolean)){
      const r=rows.find(x=>x.Id===Number(move.name.split(' · ')[1])&&x.Style===0)
      assert.equal(r.Character,role.id)
      assert.ok(Math.abs(move.power-r.Damage)<1e-6)
      assert.equal(move.hits,r.DmgCnt)
      assert.equal(move.cost,r.PPCost)
      assert.equal(move.mana,r.ManaAdd)
    }
  }
})
