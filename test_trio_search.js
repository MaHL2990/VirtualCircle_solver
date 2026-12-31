const {test}=require('node:test')
const assert=require('node:assert/strict')
const {data,report,sensitivity}=require('./lineup_lab/trios')
const {search,defaults}=require('./static/trio-search')

const unit=(n,style=1,lead=false)=>({role:90000001+n*1000,style,lead})
const locks=[unit(11,2,true),unit(12,1),unit(7)]
const scan=opts=>data({locks,...opts})
test('全部角色 220 个名单，互异风格与站位逐一检查，结果可直接导出',()=>{
  const input=data(),before=JSON.stringify(input),progress=[]
  const r=search(input,n=>progress.push(n))
  assert.deepEqual(r.stats,{teams:220,styles:1760,orders:10560,scenarios:21,cards:46,finalists:440})
  assert.equal(progress[0],0)
  assert.equal(progress.at(-1),100)
  assert.ok(progress.every((v,i)=>i===0||v>=progress[i-1]))
  assert.equal(JSON.stringify(input),before)
  assert.equal(r.top.length,12)
  assert.ok(r.rows.length>2&&r.rows.every(r=>r.tags.includes(r.mechanism)))
  assert.equal(new Set(r.rows.map(x=>x.mechanism)).size,r.rows.length)
  assert.equal(new Set(r.top.map(x=>x.team.map(t=>t.role).sort().join())).size,r.top.length)
  for(const list of [r.rows,r.top])for(const [i,x] of list.entries()){
    assert.ok(!i||list[i-1].score>=x.score)
    assert.equal(new Set(x.team.map(t=>t.role)).size,3)
    assert.ok(x.score<=100&&x.score>=0&&x.coverage>=0&&x.coverage<=1)
    assert.equal(x.boxes.length,4)
    assert.equal(x.boxes[0].placements.length,x.cards.length)
    const names=x.cards.map(c=>c.name)
    assert.equal(new Set(names).size,names.length)
    for(const c of x.cards){
      assert.ok(c.delta>=c.rebuildGap&&c.rebuildGap>=0)
      assert.ok(!c.substitute||c.gap>=c.rebuildGap&&c.gap<=c.delta&&!names.includes(c.substitute))
      assert.ok(!c.replacements.includes(c.name))
      if(c.level==='核心')assert.ok(c.delta>=4&&c.substitute&&c.rebuildGap>=1.5)
    }
  }
  const md=report({result:r,options:defaults,source:input.source})
  assert.ok(md.includes('缺卡平均损失')&&!/undefined|NaN/.test(md))
})

test('固定名单下限制主手，禁用任意一张关键卡后独立复算与缺卡结果一致',()=>{
  const input=scan(),r=search(input)
  assert.equal(r.stats.teams,1)
  assert.equal(r.stats.styles,1)
  assert.equal(r.stats.orders,2)
  const row=r.rows[0]
  assert.equal(row.team[0].role,locks[0].role)
  assert.ok(row.cards.length===3&&row.links.some(l=>l.family===11003))
  const checks=sensitivity({...input,options:{...defaults,locks}},r)
  assert.equal(checks[0].length,9)
  assert.equal(checks[0][4].score,row.score)
  assert.deepEqual(checks[0][4].core,row.cards.filter(c=>c.level==='核心').map(c=>c.name))
  assert.deepEqual(search({...input,cards:Object.fromEntries(Object.entries(input.cards).reverse())}),r)
  for(const c of row.cards){
    const copy=scan()
    delete copy.cards[c.name]
    const alt=search(copy).rows[0]
    assert.ok(Math.abs(row.score-alt.score-c.rebuildGap)<.011)
    assert.deepEqual(alt.cards.map(x=>x.name).sort(),[...c.replacements].sort())
  }
})

test('工作台四选三沿用锁定风格、主副手限制及各自面板',()=>{
  const input=data({pool:'desk'})
  const people=[...locks,unit(6)].map(({role,style},i)=>({
    roleId:role,styleId:style,will:540+i,base:[210+i,220,230,240],lockStyle:true,deputy:i===1
  }))
  input.game={strategy:{lead:0},people}
  const r=search(input)
  assert.equal(r.stats.teams,3)
  assert.equal(r.stats.styles,3)
  for(const row of r.top){
    assert.equal(row.team[0].role,people[0].roleId)
    assert.notEqual(row.team[2].role,people[1].roleId)
    for(const t of row.team){
      const p=people.find(p=>p.roleId===t.role)
      assert.deepEqual(t.values,p.base)
      assert.equal(t.style,p.styleId)
      assert.equal(t.will,p.will)
    }
  }
  input.options.locks=[unit(6,2)]
  assert.throws(()=>search(input),/没有符合/)
  input.options.locks=[unit(6,1,true)]
  assert.throws(()=>search(input),/主手/)
})
test('仅持有按卡名去重，普通卡不充当特性，缺少替代时不会评出核心',()=>{
  const input=scan({owned:true})
  const name='热血组合技'
  input.variants={a:{name},b:{name},c:{name:'贴贴'},d:Object.values(input.cards).find(c=>!c.trait)}
  let r=search(input)
  assert.deepEqual(r.rows[0].cards,[])
  input.game.stock={a:[2,30],b:[1,30],c:[0,15],d:[1,15]}
  r=search(input)
  assert.equal(r.stats.cards,1)
  assert.equal(r.rows[0].cards[0].name,name)
  assert.notEqual(r.rows[0].cards[0].level,'核心')
  assert.equal(r.rows[0].cards[0].gap,null)
})

test('敌情部分已知或手动时沿用限制，不预支圣衣闪耀和主战后台技能',()=>{
  const input=data({locks:[unit(8,1,true),unit(12),unit(7)]},{mode:'partial',known:[900,null,null,null]})
  let r=search(input)
  assert.ok(r.scenarios.length>1&&r.scenarios.every(s=>s.enemy[0]===900))
  assert.ok(!r.rows[0].links.some(l=>l.family===8003))
  input.trial={mode:'manual',enemy:[50,200,400,500]}
  r=search(input)
  assert.equal(r.stats.scenarios,1)
  assert.ok(r.rows[0].links.some(l=>l.family===8003))
  assert.ok(!r.rows[0].gates.some(g=>g.skill.includes('璃之宝库')))
  input.options.will=0
  assert.ok(!search(input).rows[0].links.some(l=>l.family===8003))
})

test('玩家副本的技能与卡牌数值参与搜索，未改写内置快照',()=>{
  const input=structuredClone(scan())
  input.file.entries.find(e=>e.role===locks[0].role&&e.style===2).growth=[]
  const t=input.cards['热血组合技'].trait
  t.params.fBaseSupportDamageRatio=0
  const r=search(input)
  assert.ok(!r.rows[0].links.some(l=>l.family===11003))
  assert.ok(!r.rows[0].cards.some(c=>c.name==='热血组合技'))
  assert.ok(search(scan()).rows[0].cards.some(c=>c.name==='热血组合技'))
  assert.throws(()=>search(scan({base:-1})),/范围/)
  assert.throws(()=>search(scan({locks:[unit(11),unit(11)]})),/不同角色/)
})
