const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const rank=require('./static/lineup-rank')
const values=require('./static/role-values')
const catalog=runInNewContext(readFileSync('static/roster.js','utf8')+'\nRoleCatalog')
const cards=Object.fromEntries(Object.values(require('./cards.v2.json').cards).map(c=>[c.name,c]))

const person=(id,styleId=1,base=[500,500,500,500])=>({
  roleId:90000001+1000*id,styleId,base,will:3000,logic:200,attack:60,pressure:700,lockStyle:true
})
const game=(people,lead=0)=>({mode:'star',strategy:{lead},people,count:Math.min(3,people.length)})
// 各候选使用相同总星，单独复算时保留了批次的面板目标分母。
function board(g,names,ids=g.people.slice(0,g.count).map((_,i)=>i)){
  return {total:100,logic:g.count*200,values:{star:100},unlock:[],
    people:ids.map((index,slot)=>({index,values:g.people[index].base,
      attack:g.people[index].attack,pressure:g.people[index].pressure,pos:slot*2})),
    metrics:{min:30,attack:60000,pressure:700000,traits:names.length},
    cards:Object.fromEntries(names.map((name,i)=>[12+i,{name,code:name,star:10,lost:0,active:true}]))}
}
const choose=(g,plan,settings)=>rank.decide(g,plan,values,catalog,cards,settings)
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,`${x} 与 ${y} 不符`)
const mean=xs=>xs.reduce((s,n)=>s+n,0)/xs.length
const weight={overall:.30,output:0,survival:.50}
const score=(k,xs)=>mean(xs)*(1-weight[k])+Math.min(...xs)*weight[k]

test('四选三先固定摆法、风格和职责，每套推荐的 21 场分数及特性净收益都能逐场手动复算',()=>{
  const g=game([person(3,1,[480,370,400,320]),person(4,2,[480,510,350,400]),person(9),person(10)],-1)
  g.people.forEach(p=>{p.lockStyle=false})
  g.people[0].attack=165
  g.people[3].pressure=1300
  const root=board(g,['放手一搏','暴言','提前待机','磨刀石'])
  const alternate=()=>board(g,['精准格挡','提前待机','痛击弱点'],[1,2,3])
  root.experimentChoices=[alternate()]
  // 满状态开局时，旧版受伤样本的回复收益消失，三方向都倾向第一套摆法。
  const start=choose(g,root,{lost:'破招',guard:91,life:45,enemyLife:68,enemyGuard:73})
  assert.ok(start.choices.every(a=>a.plan===root))
  assert.ok(start.choices.every(a=>a.detail.cases.every(c=>c.cards.find(r=>r.name==='提前待机').value===0)))
  // 增加第二套的基础抗压，让生存方向选中不同阵容，逐场复核两个盘面。
  g.people[3].pressure=1800
  root.experimentChoices=[alternate()]
  const input=structuredClone({g,root})
  const trial={lost:'破招'}
  const result=choose(g,root,trial)
  assert.equal(result.actions,48)
  assert.equal(result.scenarios.length,21)
  assert.deepEqual(result.choices.flatMap(a=>a.directions).sort(),['output','overall','survival'])
  assert.equal(new Set(result.choices.map(a=>a.plan)).size,2)
  for(const action of result.choices){
    const {detail,stats,samples}=action
    assert.equal(samples.length,21)
    assert.equal(detail.cases.length,21)
    assert.equal(detail.selected,stats.worst[detail.axis])
    const locked=structuredClone(g)
    locked.strategy.lead=action.lead
    for(const m of detail.members)Object.assign(locked.people[m.index],{lockStyle:true,styleId:m.style})
    const {alternatives,experimentChoices,...single}=action.plan
    const disabled=structuredClone(single)
    for(const card of Object.values(disabled.cards))card.active=false
    const base=[]
    for(const [i,{enemy}] of result.scenarios.entries()){
      const manual={...trial,mode:'manual',enemy}
      const repeated=choose(locked,single,manual)
      assert.equal(repeated.actions,1)
      assert.equal(repeated.scenarios.length,1)
      assert.deepEqual(repeated.best.scores,samples[i])
      assert.deepEqual(repeated.best.detail.cases[0],detail.cases[i])
      base.push(choose(locked,disabled,manual).best.scores)
      assert.deepEqual(base[i],detail.cases[i].baseline)
    }
    for(const k of rank.axes){
      const xs=samples.map(v=>v[k])
      close(stats.mean[k],mean(xs))
      close(stats.min[k],Math.min(...xs))
      close(stats.max[k],Math.max(...xs))
      close(stats.spread[k],Math.sqrt(mean(xs.map(x=>(x-mean(xs))**2))))
      close(xs[stats.worst[k]],stats.min[k])
      close(action.scores[k],score(k,xs))
      const net=score(k,xs)-score(k,base.map(v=>v[k]))
      close(detail.delta[k],Math.round(100*net)/100)
    }
  }
  assert.deepEqual({g,root},input)
})

test('风险权重会改变真实卡牌的推荐，均衡选择下限更高的摆法，输出仍按均值比较',()=>{
  const g=game([person(6)])
  const high=board(g,['热血组合技']),stable=board(g,['联动'])
  const a=choose(g,high).best,b=choose(g,stable).best
  assert.ok(a.stats.mean.overall>b.stats.mean.overall)
  assert.ok(a.stats.min.overall<b.stats.min.overall)
  assert.ok(a.stats.mean.output>b.stats.mean.output)
  const root={...high,alternatives:[stable]}
  const result=choose(g,root)
  assert.equal(result.best.plan,stable)
  assert.equal(result.choices.find(a=>a.directions.includes('output')).plan,root)
  assert.deepEqual(result.best.samples,b.samples)
  // 交换候选顺序，防止同样面板、不同特性的两套摆法复用上一套的缓存。
  const reverse=choose(g,{...stable,experimentChoices:[high]})
  for(const k of rank.axes){
    const winner=r=>r.choices.find(choice=>choice.directions.includes(k))
    assert.deepEqual(winner(result).samples,winner(reverse).samples)
  }
})

test('默认和显式未知模式忽略残留敌方输入，切换到指定对手后再切回不污染候选提示和评分',()=>{
  const g=game([person(4,2),person(3,2)])
  g.grid='OOTOOX'.repeat(6)
  g.stock=Object.fromEntries(Object.values(cards).filter(c=>c.trait).map(c=>[c.name,[1,20]]))
  const hints=settings=>rank.hints(g,values,{cards,variants:cards},settings,catalog)
  const plan=board(g,['放手一搏','暴言'])
  const original=choose(g,plan)
  const priorHints=hints()
  assert.equal(original.settings.mode,'unknown')
  const stale={enemy:[1000,3000,2000,4000],known:[1,2,3,4],roleId:90004001,styleId:2}
  const manual={...stale,mode:'manual'}
  const targeted=choose(g,plan,manual)
  assert.equal(targeted.scenarios.length,1)
  assert.deepEqual(targeted.scenarios[0].enemy,manual.enemy)
  assert.notDeepEqual(targeted.best.scores,original.best.scores)
  assert.notDeepEqual(hints(manual),priorHints)
  const unknown={...stale,mode:'unknown'}
  const restored=choose(g,plan,unknown)
  assert.deepEqual(hints(unknown),priorHints)
  assert.deepEqual(restored.scenarios,original.scenarios)
  assert.deepEqual(restored.choices,original.choices)
  assert.deepEqual(restored.settings.enemy,manual.enemy)
})

test('已知部分属性时尊重零值和敌方风格，四项补齐后等价于手动单场',()=>{
  const g=game([person(4,2)])
  const plan=board(g,['放手一搏','暴言'])
  const partial={mode:'partial',known:[null,600,null,0],roleId:90004001,styleId:2}
  const a=choose(g,plan,partial)
  assert.equal(a.scenarios.length,21)
  const plain=rank.scenarios(g,{...partial,roleId:0},catalog)
  assert.ok(a.scenarios.some((s,i)=>s.enemy[0]>plain[i].enemy[0]))
  for(const [i,{enemy}] of a.scenarios.entries()){
    assert.equal(enemy[1],600)
    assert.equal(enemy[3],0)
    assert.deepEqual(a.best.samples[i],choose(g,plan,{mode:'manual',enemy}).best.scores)
  }
  const known=[0,600,99999,0]
  const complete=choose(g,plan,{...partial,known})
  const manual=choose(g,plan,{mode:'manual',enemy:known})
  assert.equal(complete.scenarios.length,1)
  assert.deepEqual(complete.choices,manual.choices)
})

test('新档与原示例按未知对手处理，保留旧手动值，不以示例替代无效手填',()=>{
  assert.equal(rank.options().mode,'unknown')
  assert.equal(rank.options({enemy:[460,560,490,540]}).mode,'unknown')
  const saved={enemy:[0,549,801,227],guard:23}
  const migrated=rank.options(saved)
  assert.equal(migrated.mode,'manual')
  assert.deepEqual(migrated.enemy,saved.enemy)
  assert.ok(!('guard' in migrated))
  assert.equal(rank.options({...migrated,mode:'unknown'}).mode,'unknown')
  for(const enemy of [[0,0,1],[0,-1,1,700],[NaN,400,0,7],null])
    assert.throws(()=>rank.options({mode:'manual',enemy}),/手动输入/)
})

test('所有场景都沿用指定主手、固定风格和副手，不接受缺主手的候选盘',()=>{
  const g=game([person(3),person(4,2),person(9),person(10,2)],3)
  g.people[1].deputy=true
  const invalid=board(g,['放手一搏'])
  assert.throws(()=>choose(g,invalid),/合法/)
  const valid=board(g,['提前待机'],[2,3,1])
  const result=choose(g,{...invalid,experimentChoices:[valid]},{mode:'unknown',noLead:true})
  assert.equal(result.actions,1)
  assert.equal(result.best.plan,valid)
  assert.equal(result.best.lead,3)
  assert.deepEqual(result.best.directions,rank.axes)
  for(const c of result.best.detail.cases){
    assert.deepEqual(c.assigned,[1])
    assert.deepEqual(c.members.map(m=>[m.index,m.style]),[[3,2],[1,2],[2,1]])
  }
})
