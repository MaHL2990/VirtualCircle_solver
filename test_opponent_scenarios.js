const {test}=require('node:test')
const assert=require('node:assert/strict')
const {build,summary,reference}=require('./static/opponent-scenarios')
const game=(...rows)=>({people:rows.map(base=>({base}))})
const panel=n=>Array(4).fill(n)
const points=(overall,output,survival)=>({overall,output,survival})

test('默认 7 类 3 档，共 21 个不同面板，同档不按类型额外增加总点数',()=>{
  const list=build(game(panel(500)))
  assert.equal(list.length,21)
  assert.equal(new Set(list.map(s=>s.id)).size,21)
  assert.equal(new Set(list.map(s=>s.label)).size,21)
  assert.deepEqual([...new Set(list.map(s=>s.tier))],['较弱','同等','较强'])
  for(const [tier,center] of [['较弱',400],['同等',500],['较强',600]]){
    const rows=list.filter(s=>s.tier===tier)
    const byType=Object.fromEntries(rows.map(s=>[s.type,s.enemy]))
    assert.equal(rows.length,7)
    assert.deepEqual(byType['均衡型'],panel(center))
    for(const [i,name] of ['破招型','格挡型','会心型','闪避型'].entries()){
      const expected=panel(.9*center)
      expected[i]=center*1.3
      assert.deepEqual(byType[name],expected)
    }
    assert.deepEqual(byType['极限输出型'],[1.2,.8,1.2,.8].map(r=>r*center))
    assert.deepEqual(byType['极限防御型'],[.8,1.2,.8,1.2].map(r=>r*center))
  }
})

test('统一参照只使用原始候选机体的有效正拼点，录入顺序、职责和旧对手数据不影响场景',()=>{
  const g=game([100,0,200,300],[0,0,0,0],[400,401,500,600],[9999,0,0,0])
  assert.equal(reference(g),401)
  const before=structuredClone(g)
  const other={...g,count:3,strategy:{lead:2},people:[...g.people].reverse()}
  const rows=build(g,{mode:'unknown',enemy:panel(99999)})
  assert.deepEqual(rows,build(other))
  assert.deepEqual(rows[1].enemy,panel(401))
  rows[1].enemy[0]=0
  assert.deepEqual(build(g)[1].enemy,panel(401))
  assert.deepEqual(g,before)
  assert.equal(reference(game([null,'50',Infinity,-5],[0,111,99,10000],[444,0,0,0])),111)
  assert.equal(reference(game(panel(0))),500)
  assert.equal(reference(game(panel(1))),10)
  assert.equal(reference(game(panel(9999))),9999)
})

test('小数值和极值取整后仍为 21 个不同场景，逐档每个属性均上升且为合法整数',()=>{
  for(const base of [0,1,5,9,10,11,12,13,14,15,16,19,23,25,46,99,103,612,9998,9999]){
    const list=build(game(panel(base)))
    assert.equal(new Set(list.map(s=>s.enemy.join(','))).size,21)
    for(const [i,s] of list.entries()){
      assert.equal(s.enemy.reduce((a,b)=>a+b),4*list[i%3].enemy[0])
      for(const [j,n] of s.enemy.entries()){
        assert.ok(Number.isInteger(n)&&n>=0&&n<=99999)
        if(i%3)assert.ok(n>list[i-1].enemy[j])
      }
    }
  }
})

test('手动模式保留零值和高值，只评价一次，拒绝有缺项或越界的对手数据',()=>{
  const enemy=[0,99999,420,711]
  const rows=build({}, {mode:'manual',enemy})
  assert.equal(rows.length,1)
  assert.equal(rows[0].id,'manual')
  assert.deepEqual(rows[0].enemy,enemy)
  assert.notEqual(rows[0].enemy,enemy)
  for(const bad of [undefined,[0,0,0],Array(4),[0,0,0,1.1],[0,0,0,-1],[0,0,0,100000]]){
    assert.throws(()=>build({}, {mode:'manual',enemy:bad}),/四项拼点/)
  }
  const raw=points(44.1507,12.33,98.7)
  const row=summary([raw])
  for(const k of ['scores','mean','min','max'])assert.deepEqual(row[k],raw)
  for(const k of ['spread','worst'])assert.deepEqual(row[k],points(0,0,0))
  assert.deepEqual(summary(Array(21).fill(raw)),row)
})

test('同一套动作逐方向统计均值、最低、最高、总体标准差和最差场景下标，相同最低值取首个',()=>{
  const a=points(10,90,50),b=points(70,30,90)
  const samples=[a,b,a,b]
  const r=summary(samples)
  assert.deepEqual(r.mean,points(40,60,70))
  assert.deepEqual(r.min,points(10,30,50))
  assert.deepEqual(r.max,points(70,90,90))
  assert.deepEqual(r.spread,points(30,30,20))
  assert.deepEqual(r.worst,points(0,1,0))
  assert.deepEqual(r.scores,points(31,60,60))
  assert.deepEqual(samples,[a,b,a,b])
  assert.throws(()=>summary([]),/没有可评价/)
  for(const bad of [null,{},points(5,NaN,2),points(3,6,Infinity)]){
    assert.throws(()=>summary([a,bad]),/评分无效/)
  }
})

test('相同的 21 个场景可使均衡、生存倾向稳健选择，输出仍按均值排序',()=>{
  const swing=summary([points(20,20,20),...Array(20).fill(points(90,90,90))])
  const stable=summary(Array(21).fill(points(80,80,80)))
  assert.ok(swing.mean.overall>stable.mean.overall)
  assert.ok(swing.scores.overall<stable.scores.overall)
  assert.ok(swing.scores.survival<stable.scores.survival)
  assert.ok(swing.scores.output>stable.scores.output)
})
