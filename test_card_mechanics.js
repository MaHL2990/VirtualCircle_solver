const {test}=require('node:test')
const assert=require('node:assert/strict')
const {existsSync}=require('node:fs')
const {cards,kinds}=require('./cards.v2.json')
const {byId,describe,preview,evaluate,value}=require('./static/card-mechanics')
const card=n=>cards['vc:'+n]
// Q32 的小数换算为点数时，原始误差也会放大 100 倍。
const approx=(a,b)=>assert.ok(Math.abs(a-b)<100/2**32,a+' ≠ '+b)

test('58 张卡逐项匹配，46 张特殊特性的模板、参数、单位和两档均可解析',()=>{
  assert.deepEqual(Object.keys(byId).sort(),Object.keys(cards).sort())
  assert.equal(Object.keys(byId).length,58)
  assert.equal(Object.values(byId).filter(d=>d.activation==='special').length,46)
  for(const [id,c] of Object.entries(cards)){
    const d=byId[id],t=c.trait
    assert.equal(d.name,c.name)
    assert.equal(d.kind,c.kind)
    assert.equal(d.strategy,kinds[c.kind])
    assert.equal(d.activation,t?.activation??null)
    if(!t){
      assert.equal(describe(c),null)
      assert.equal(evaluate(c,400),null)
      continue
    }
    assert.equal(describe(c),d)
    assert.equal(describe({...c,id,kindId:c.kind,kind:kinds[c.kind]}),d)
    assert.ok(d.event&&d.op&&d.stat&&d.target&&d.trigger&&d.winTrigger.includes(d.strategy))
    assert.deepEqual(d.templates,{effect:t.effect,normal:t.normal,win:t.win})
    assert.deepEqual(Object.keys(d.params).sort(),Object.keys(t.params).sort())
    for(const [key,p] of Object.entries(d.params)){
      assert.match(p.name,/\p{Script=Han}/u)
      assert.ok(p.unit&&p.scale&&p.format)
      if(p.phase!=='win')assert.equal(d.normal[p.field],key)
      if(p.phase!=='normal')assert.equal(d.win[p.field],key)
    }
    for(const logic of [0,235,400,1000,3000,5500]){
      const texts=preview(c,logic)
      for(const field of ['effect','normal','win'])assert.doesNotMatch(texts[field],/[{}]/)
      for(const win of [false,true]){
        const r=evaluate(c,logic,win)
        assert.ok(r,c.name)
        assert.ok(Number.isFinite(r.amount)&&((r.amount<0)===(r.side==='enemy')))
        for(const field of Object.keys(d[r.phase]))assert.ok(Number.isFinite(r[field]),c.name+' '+field)
      }
    }
  }
})

test('开场属性支持原始比例、百分数与点数，按用户曲线求值，强化不叠加',()=>{
  assert.deepEqual(preview(card(92404),400),{effect:'开场全队破招',normal:'+3%',win:'+9.4%'})
  approx(evaluate(card(92404),400).amount,0.03)
  approx(evaluate(card(92404),400,true).amount,0.094)
  approx(evaluate(card(93401),400).amount,-0.09)
  approx(evaluate(card(93401),400,true).amount,-0.3)
  assert.equal(preview(card(92101),0).normal,'+2%')
  approx(evaluate(card(92101),0).amount,0.02)
  approx(evaluate(card(92101),0,true).amount,0.08)
  approx(evaluate(card(93205),0).amount,0.06)
  assert.equal(preview(card(93302),0).normal,'+6点')
  approx(evaluate(card(93302),0).amount,6)
  assert.equal(preview(card(92302),235).normal,'+154')
  assert.equal(preview(card(92302),235).win,'+528')
  assert.equal(evaluate(card(92302),235,true).amount,528)
  assert.equal(preview(card(93404),235).normal,'−7.8%')
  assert.equal(preview(card(93404),235).win,'−28.6%')
  approx(value([0.1,0.3],25),0.2)
  approx(value([0.1,0.3],-7),0.1)
  approx(value([0.1,0.3],4000),0.3)
})

test('行动值、层数、次数、回合数、重置条件和资源上限分开保留',()=>{
  const dodge=evaluate(card(93203),400)
  assert.equal(dodge.event,'dodge')
  assert.equal(dodge.op,'recover')
  assert.equal(dodge.stat,'行动值')
  assert.equal(dodge.amount,0.1)
  approx(dodge.cap,0.36)
  assert.equal(preview(card(93203),400).win,'0.20点（累计上限0.75点）')
  approx(evaluate(card(93203),400,true).cap,0.752)
  assert.equal(evaluate(card(93206),400,true).rounds,3)
  assert.equal(evaluate(card(93206),400).oncePerRound,true)
  assert.equal(evaluate(card(93201),0).count,1)
  assert.equal(evaluate(card(92102),0).decay,150)
  assert.equal(evaluate(card(92202),500,true).floor,0)
  assert.equal(evaluate(card(93405),400).step,200)
  assert.equal(evaluate(card(92304),400).reset,'crit')
  assert.equal(evaluate(card(92304),400,true).reset,null)
  assert.equal(evaluate(card(93403),400).condition,'enemyHpHigher')
  assert.equal(evaluate(card(94101),0).heal,undefined)
  approx(evaluate(card(94101),0,true).heal,0.53333)
  assert.notEqual(evaluate(card(93101),400).cap,evaluate(card(94102),400).cap)
})

test('复制及修改数值沿用语义，改变类型、说明或公式后停止自动评价',()=>{
  const c=structuredClone(card(92404))
  c.id='user:copy'
  c.name='玩家副本'
  c.trait.params.fDirectBaseRatio=[0,0.08]
  c.trait.params.fCrushAddRatio=0.13
  approx(evaluate(c,25).amount,0.04)
  assert.equal(evaluate(c,25,true).amount,0.13)
  assert.equal(preview(c,25).normal,'+4%')
  assert.equal(preview(card(92404),400).normal,'+3%')
  c.kind='dodge'
  assert.equal(evaluate(c,25),null)
  c.kind='break'
  c.id='vc:92404'
  c.trait.normal='−{fDirectBaseRatio|percent1}'
  assert.equal(evaluate(c,25),null)
  assert.equal(preview(c,25).normal,'−4%')
  c.trait.normal=card(92404).trait.normal
  c.trait.effect='自定义说明'
  assert.equal(evaluate(c,25,true),null)
  const floor=structuredClone(card(92202))
  floor.trait.params.nDirectMinDodgeAddFlat=30
  assert.match(preview(floor,0).normal,/最低30/)
  assert.equal(evaluate(floor,0),null)
})

test('合法自定义模板可预览，空草稿及未知参数不产生数值',()=>{
  const c={kind:'break',trait:{activation:'special',effect:'{_n|int}次',
    normal:'{_custom|percent1}',win:'固定文本',params:{_n:2,_custom:0.051}}}
  assert.deepEqual(preview(c,0),{effect:'2次',normal:'5.1%',win:'固定文本'})
  assert.equal(evaluate(c,0),null)
  c.trait.normal='{missing|pct}'
  assert.equal(preview(c,0),null)
  c.trait.normal='{_n|bad}'
  assert.equal(preview(c,0),null)
  const d=structuredClone(card(92404))
  d.trait.params.fDirectBaseRatio=[0.1,null]
  assert.equal(preview(d,25),null)
  assert.equal(evaluate(d,25),null)
  assert.equal(preview({trait:null},0),null)
})

// 本机可选复核。发布版不依赖该快照，普通检验只依赖仓库内的卡表。
const graphPath='./local/battle-audit/MasterData/Configs/Buff/'
test('已有原始快照时逐项核对强化事件、策略和效果图的参数引用',{skip:!existsSync(graphPath)},()=>{
  const tags={block:1,dodge:2,crit:3,break:4}
  for(const d of Object.values(byId)){
    if(!d.activation)continue
    const nodes=require(graphPath+d.id.slice(3)+'.json')._graphSource._nodes
    assert.ok(nodes.some(n=>n._inputPortValues?.tags?.includes(1041)),d.name)
    assert.ok(nodes.some(n=>n._inputPortValues?.againstTag===tags[d.kind]),d.name)
    const keys=new Set(nodes.map(n=>n.value?._name))
    for(const [key,p] of Object.entries(d.params)){
      if(p.field==='floor'&&d.fixedFloor===0)continue
      assert.ok(keys.has(key),d.name+' '+key)
    }
  }
})
