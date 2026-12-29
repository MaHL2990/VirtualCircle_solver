const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')

// 只加载库存合并与卡栏拼接逻辑，不依赖浏览器或游戏截图。
const source=readFileSync('static/import.js','utf8')
const {combine,resolve}=runInNewContext(source.slice(0,source.indexOf('\n;(() => {'))+'\nScanInventory',{structuredClone})
const {stitch}=runInNewContext(readFileSync('static/scan.js','utf8')+'\nCardScan')
const levels=new Map([['记仇',['记仇','记仇@2','记仇@3']],['甲',['甲']],['乙',['乙']],['丙',['丙@2']]])
const caps=new Map([['记仇',17],['甲',15],['乙',15],['丙',20]])
const old={'记仇':[1,17],'记仇@3':[1,17],'甲':[1,15]}
function inventory(copies,replace=false,stock=old){
  return JSON.parse(JSON.stringify(resolve(stock,copies,replace,levels,caps)))
}

test('替换从实际最低等级开始，手选副本独立生效，保留自定义上限',()=>{
  const copies=[{name:'记仇',prior:'记仇@3'},{name:'记仇',manual:'记仇@2'},{name:'丙'}]
  assert.deepEqual(inventory(copies,true),{记仇:[1,17],'记仇@2':[1,17],'丙@2':[1,20]})
  assert.deepEqual(copies.map(c=>c.source),['默认','手动','默认'])
})

test('合并不重复计算已持有的不同等级；手动升级其中一张只改这张',()=>{
  const copies=[{name:'记仇'},{name:'记仇'}]
  assert.deepEqual(inventory(copies),old)
  assert.deepEqual(copies.map(c=>c.code),['记仇@3','记仇'])
  copies[1].manual='记仇@3'
  assert.deepEqual(inventory(copies),{'记仇@3':[2,17],甲:[1,15]})
  assert.deepEqual(old,{'记仇':[1,17],'记仇@3':[1,17],'甲':[1,15]})
})

test('同一盘面按位置沿用副本，清掉单张的手动设置能恢复上次等级',()=>{
  const copies=[{name:'记仇',prior:'记仇'},{name:'记仇',prior:'记仇@3',manual:'记仇@2'}]
  assert.deepEqual(inventory(copies),{记仇:[1,17],'记仇@2':[1,17],甲:[1,15]})
  copies[1].manual=''
  assert.deepEqual(inventory(copies),old)
  assert.deepEqual(copies.map(c=>c.code),['记仇','记仇@3'])
})

test('跨页拼接保留隐藏和重叠副本的等级，并正确分配新出现的同名卡',()=>{
  const first={slots:['甲','记仇','乙','记仇','甲','丙'],codes:['甲','记仇@3','乙','记仇','甲','丙@2']}
  const second=['记仇','甲','丙','乙','记仇','甲'].map(name=>({name}))
  const merged=combine(first,second,stitch)
  assert.equal(merged.overlap,3)
  const stock={...old,甲:[2,15],乙:[1,15],'丙@2':[1,20]}
  assert.deepEqual(inventory(merged.all,false,stock),{记仇:[2,17],'记仇@3':[1,17],甲:[3,15],乙:[2,15],'丙@2':[1,20]})
  assert.equal(second[0].code,'记仇')
  assert.equal(second[4].source,'默认')
  const previous={slots:merged.all.map(c=>c.name),codes:merged.all.map(c=>c.code)}
  const reverse=combine(previous,first.slots.map(name=>({name})),stitch)
  assert.equal(reverse.all[1].prior,'记仇@3')
})

test('无法唯一定位重复行时不猜测各张卡的等级',()=>{
  const slots=['甲','记仇','乙','甲','记仇','乙']
  const side=slots.slice(0,3).map(name=>({name}))
  assert.equal(combine({slots,codes:slots},side,stitch),null)
})
