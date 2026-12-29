'use strict'
const assert=require('node:assert/strict')
const lab=require('./model.js')
const style=(id,style=1,growth=[],tokens=[])=>({id,style,growth,tokens,title:'A'})
const growth=(will,interval,others,Type,Value)=>({will,interval,others,nums:[{Type,Value}]})
const a=style(1,1,[growth(30,10,false,7,15),growth(50,0,false,2,50)],[3001])
const b=style(2,1,[growth(30,20,true,5,1)],[5002])
const db={entries:[a,style(1,2),b,style(3),style(4),{...style(5),title:null}],
  tokens:[{Type:3001,State:0,Max:10,num:[{Type:2,Value:20},{Type:1,Value:20}],Target:0},
          {Type:5002,State:0,Max:10,num:[{Type:4,Value:20}],Target:1}]}
const base=Object.fromEntries([1,2,3,4].map(i=>[i,lab.defaults()]))
const cfg={base,stars:169,stacks:{'1/1/3001':{state:0,count:4},'2/1/5002':{state:0,count:2}}}
const weights=[30,30,25,15]
const choices=lab.prepare(db,cfg)
assert.equal(choices.length,5)
const team=[choices[0],choices[2]]
assert.deepEqual(lab.evaluate(team,weights).best,[480,530,400,440])
assert.deepEqual(lab.evaluate(team,weights).metrics,[304,5120,462.5,400])
assert.equal(lab.evaluate([choices[2]],weights).metrics[0],300)
assert.equal(lab.evaluate(team,weights,false).metrics[0],300)
assert.throws(()=>lab.evaluate(team,[0,0,0,0]))
assert.throws(()=>lab.space(choices,5))
for(const [size,count] of [[1,5],[2,9],[3,7]]){
  const env=lab.space(choices,size), rows=lab.exact(env,weights)
  assert.equal(rows.length,count)
  for(const row of rows) assert.equal(new Set(row.team.map(a=>a.s.id)).size,size)
  const rl=lab.learn(env,weights,1000)
  assert.equal(rl.score,rows[0].score)
  assert.equal(rl.score,lab.evaluate(rl.team,weights).score)
  assert.equal(rl.visited,count)
}
base[1].will=29
assert.equal(lab.prepare(db,cfg)[0].self[7],undefined)
base[1].will=30
assert.equal(lab.prepare(db,{...cfg,stars:170})[0].self[7],255)
cfg.stacks['1/1/3001'].count=11
assert.throws(()=>lab.prepare(db,cfg))
console.log('model tests passed')
