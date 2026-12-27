const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const cards=require('./cards.json')
// 暂停初始化的数据请求，单独检查卡牌详情。
const traitText=runInNewContext(readFileSync('static/ui.js','utf8')+'\ntraitText',{
  window:{},fetch:()=>new Promise(()=>{})
})

test('按芯盒逻辑区分点数、百分比倍率和百分比降低',()=>{
  const show=(name,logic)=>traitText({name,...cards[name]},logic)
  assert.match(show('逃跑路线',0),/常态 \+400 · 闪避胜出 \+1500$/)
  assert.match(show('意念合一',235),/常态 \+154 · 会心胜出 \+528$/)
  assert.match(show('心之壁',0),/常态 120% · 格挡胜出 533\.3%$/)
  assert.match(show('心之壁',235),/常态 155\.2% · 格挡胜出 572\.5%$/)
  assert.match(show('心之壁',200),/芯盒逻辑 200 暂无实测值/)
  assert.match(show('限流',415),/常态 −9\.1% · 破招胜出 −30\.1%$/)
  assert.match(show('逃跑路线',200),/效果消失（芯盒逻辑 200 暂无实测值）/)
})
