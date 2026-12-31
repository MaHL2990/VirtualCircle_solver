const {test}=require('node:test')
const assert=require('node:assert/strict')
const {evaluate,inputs}=require('./static/skill-effects')
const {entries}=require('./static/role-values')
const index=require('./static/skill-mechanics')

const context={i:0,lead:0,team:[[510,500,480,470],[440,450,460,470]],enemy:[420,505,480,460],
  lostRatio:.5,pressure:1000,attack:60}
function actor(id){
  return entries.find(e=>e.growth.some(g=>g.id===990000000+id))
}
function run(id,resources={},counts={},settings={},entry=actor(id)){
  const node=entry.growth.find(n=>n.id===990000000+id)
  const result=evaluate(entry,{will:node.will,resources,counts},{...context,...settings})
  return result.rows.find(row=>row.id===node.id)
}
const score=row=>Object.values(row.values).reduce((a,b)=>a+b,0)

test('长生劫按数值编号区分会心与破招的自损和援助系数',()=>{
  const e=structuredClone(actor(11021))
  const values={fpFocusRat1:.4,fpCritRat1:.5,fpFocusRat2:.3,fpCritRat2:.1}
  const g=e.growth.find(g=>g.id===990011021)
  for(const a of g.args)if(a.key in values)a.value=values[a.key]
  const row=run(11021,{}, {},{i:1},e)
  assert.match(row.text,/扣减破招 50%.*会心 40%/)
  assert.match(row.text,/援助主战两项合计 182/)
})

test('24 种风格所有解锁节点有独立规则，核对等级、标记和极值输入',()=>{
  const nodes=new Set(),strategies=new Set(),partial=new Set(),families=new Set()
  const snapshot=structuredClone(entries)
  for(const e of entries)for(const g of e.growth.filter(x=>x.skill)){
    const low={...context,team:[[0,0,0,0]],enemy:[0,0,0,0],pressure:0,lead:-1,lostRatio:0}
    for(const state of [context,low]){
      const eff=evaluate(e,{will:g.will},state)
      const row=eff.rows.find(item=>item.id===g.id)
      assert.ok(row,g.name)
      assert.equal(eff.rows.filter(r=>r.skill===g.skill).length,1)
      assert.ok(['exact','conditional','utility'].includes(row.mode))
      assert.ok(row.text.length>0)
      assert.doesNotMatch(row.text,/NaN|undefined|Infinity/)
      assert.equal(row.partial,index.entries[g.id].status==='partial')
      for(const [key,value] of Object.entries(row.values)){
        assert.ok(Number.isFinite(value),g.name+' '+key)
        assert.ok(Math.abs(eff[key])<1)
      }
      if(row.ready===false)assert.ok(Object.values(row.values).every(v=>v===0))
      if(row.kind==='strategy')strategies.add(row.id)
      if(row.partial)partial.add(row.id)
      nodes.add(row.id)
      families.add(row.skill)
    }
  }
  assert.deepEqual([entries.length,nodes.size,families.size,strategies.size,partial.size],[24,288,192,24,48])
  assert.deepEqual(snapshot,entries)
})

test('相同事件下同步检查属性、资源和位置，未知资源不视作已满足',()=>{
  assert.equal(run(3027).ready,false)
  const enemy=[500,400,450,460]
  assert.equal(run(3027,{}, {},{enemy}).ready,null)
  assert.equal(run(3027,{black:1},{},{enemy}).ready,false)
  assert.ok(run(3027,{black:2},{},{enemy}).values.output>0)
  assert.equal(run(3027,{black:2},{support:0},{enemy}).values.output,0)
  assert.equal(run(18032,{oath:1}).ready,false)
  assert.ok(run(18032,{oath:1},{},{lead:1}).values.output>0)
})

test('纸历逐层衰减，在敌方破招 600 时多 70 点格挡多保留一次优势',()=>{
  const check=(block,n)=>run(18001,{},{paperLoss:n},{team:[[400,block,300,200]],enemy:[600,450,500,460]})
  assert.match(check(300,0).text,/格挡 \+480.*3 次扣层前/)
  assert.match(check(370,0).text,/格挡 \+480.*4 次扣层前/)
  assert.match(check(370,3).text,/格挡 \+240.*1 次扣层前/)
  assert.equal(score(check(370,100)),0)
})

test('层数上限、个人累计格挡、血量缺口和互斥状态分别结算',()=>{
  assert.match(run(5001,{},{dodge:3}).text,/格挡 \+80/)
  assert.match(run(5001,{},{dodge:300}).text,/格挡 \+240/)
  assert.equal(run(9023,{},{block:2}).ready,false)
  assert.ok(run(9023,{},{block:3}).values.output>0)
  assert.equal(run(9027,{hitStreak:3},{},{lostRatio:.03}).values.survival,.03)
  assert.equal(run(9027,{hitStreak:3},{},{lostRatio:0}).values.survival,0)
  assert.equal(run(13001,{luck:10}).values.output,.04)
  assert.equal(run(13001,{luck:10,converted:true}).values.output,0)
  assert.equal(run(13012,{luck:10,converted:true}).values.survival,.04)
})

test('同一抗压缺口不会重复累计，概率和有效回复读取玩家副本',()=>{
  const entry=structuredClone(actor(4016))
  const t={will:3000,counts:{block:3},resources:{}}
  const ctx={...context,lostRatio:.01}
  const x=evaluate(entry,t,ctx)
  assert.equal(x.healing,.01)
  assert.ok(Math.abs(x.rows.reduce((n,row)=>n+(row.text.includes('分摊缺口')?row.values.survival:0),0)-.01)<1e-8)
  const prob=entry.growth.find(g=>g.id===990004009).args.find(a=>a.key==='fpCounterChance')
  prob.value=0
  const y=evaluate(entry,t,ctx)
  assert.ok(y.output<x.output)
  assert.equal(y.healing,.01)
  prob.value=1.5
  const row=run(4009,{},t.counts,ctx,entry)
  assert.ok(row.partial)
  assert.equal(score(row),0)
})

test('升级读取原技能中选定的伤害分段，非选定分支不叠加',()=>{
  const entry=structuredClone(actor(13011))
  const calc=()=>run(13011,{luck:25},{},{},entry)
  const g=entry.growth.find(g=>g.id===990013005)
  const before=calc().values.output
  assert.match(calc().text,/923%/)
  g.args.find(a=>a.damage&&a.name.startsWith('PAtk14')).value*=2
  assert.equal(calc().values.output,before)
  g.args.find(a=>a.damage&&a.name.startsWith('PAtk13')).value*=2
  assert.ok(calc().values.output>before)
  assert.equal(run(13011,{luck:24}).values.output,0)
  assert.equal(run(13005,{luck:25}).values.output,0)
})

test('新版角色参数、严格黑子门槛、名义概率和策略胜负按对应条件执行',()=>{
  assert.match(run(3016).text,/期望净耗 0.5/)
  assert.match(run(3036,{blackSpent:10}).text,/10 层共 5%/)
  assert.equal(run(11025,{blackStone:4}).values.output,0)
  assert.match(run(11025,{blackStone:5}).text,/950%.*45%/)
  assert.match(run(11031,{blackStone:5,whiteStone:3}).text,/950%.*65%.*130%.*不计分/)
  assert.equal(run(11031,{blackStone:5}).values.output,run(11025,{blackStone:5}).values.output)
  assert.match(run(13027,{frontRevenge:6}).text,/200%/)
  assert.equal(run(13027,{revenge:6,frontRevenge:5}).values.output,0)
  assert.equal(run(8025,{shine:4}).values.output,0)
  assert.ok(run(8025,{shine:5}).values.output>0)
  assert.equal(run(4020,{}, {},{won:'会心'}).values.resource,0)
  assert.ok(run(4020,{}, {},{won:'格挡'}).values.resource>0)
  assert.equal(run(10040,{}, {},{won:'破招'}).values.survival,0)
  assert.ok(run(10040,{}, {},{lost:'破招'}).values.survival>0)
})

test('四个缺少独立伤害定义的奥义不使用其他招式的伤害段',()=>{
  for(const id of [6025,7025,10025,11005]){
    const row=run(id)
    assert.doesNotMatch(row.text,/参考分段/)
    assert.ok(row.text.length>4)
  }
})

test('现场补充资源按实际解锁展示，数值 0 与未填写区分',()=>{
  assert.deepEqual(inputs(null,{will:0}),[])
  for(const entry of entries){
    const fields=inputs(entry,{will:3000})
    assert.equal(new Set(fields.map(x=>x.key)).size,fields.length)
    for(const field of fields)assert.ok(field.label&&field.limit>0&&field.step>0)
    for(const useLimit of [true,false]){
      const resources=Object.fromEntries(fields.map(f=>[f.key,useLimit?f.limit:0]))
      const result=evaluate(entry,{will:3000,resources},context)
      for(const row of result.rows){
        assert.doesNotMatch(row.text,/NaN|undefined|Infinity/)
        assert.ok(Object.values(row.values).every(Number.isFinite))
      }
    }
  }
  assert.equal(run(5007,{stance:0}).ready,false)
  assert.equal(run(5007,{stance:null}).ready,null)
  assert.equal(run(5007,{stance:1}).ready,true)
  assert.equal(run(3006,{}, {},{lead:1}).ready,false)
  assert.ok(run(3006).values.survival>0)
  assert.ok(run(3029,{black:6},{},{lead:1,enemy:[465,420,438,452]}).values.output>0)
  assert.equal(run(3029,{black:5},{},{lead:1,enemy:[465,420,438,452]}).values.output,0)
})

test('策略效果按互斥状态和等级结算，纸短情长降低消耗同时停止技能回复',()=>{
  const entry=actor(18020)
  const t={will:3000,resources:{paperSpent:6,paper:6},counts:{support:2}}
  const normal=evaluate(entry,t,context)
  const win=evaluate(entry,t,{...context,won:'格挡'})
  const ult=eff=>eff.rows.find(row=>row.skill===990018005)
  assert.equal(ult(normal).ready,false)
  assert.equal(ult(win).ready,true)
  assert.ok(normal.healing>0)
  assert.equal(win.healing,0)
  assert.equal(run(11033,{blackStone:7,whiteStone:3}).ready,false)
  assert.equal(run(11033,{blackStone:8,whiteStone:3}).ready,true)
})

test('策略切换分支，位置或时机有冲突的机制只显示说明',()=>{
  for(const [id,won] of [[3020,'闪避'],[6040,'闪避']]){
    const row=run(id,{},{},{won})
    assert.equal(row.ready,null)
    assert.equal(score(row),0)
    assert.match(row.text,/待核/)
  }
  const testBranch=(entry,g,won='',lost='')=>evaluate(actor(entry),
    {will:3000,resources:{hunger:3},counts:{dodge:6}},
    {...context,won,lost}).rows.find(x=>x.skill===990000000+g)
  assert.ok(testBranch(5020,5001).values.survival>0)
  assert.equal(testBranch(5020,5001,'格挡').values.survival,0)
  assert.equal(testBranch(10020,10005).ready,false)
  assert.equal(testBranch(10020,10005,'','会心').ready,true)
  assert.equal(testBranch(12040,12025,'会心').ready,false)
  assert.equal(testBranch(12040,12025,'破招').ready,true)
})
