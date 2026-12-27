// 用代号模拟三列卡栏，避免测试依赖真实截图或本地图标。
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {stitch}=runInNewContext(readFileSync('static/scan.js','utf8')+'\nCardScan')

test('两屏重叠三行，正反顺序和重复导入均保留 20 张',()=>{
  const all=[...'ABCDEF'+'GHIJKLMME'+'DJEEB']
  const top=all.slice(0,15),bottom=all.slice(6)
  for(const [a,b] of [[top,bottom],[bottom,top]]){
    const {slots,overlap}=stitch(a,b)
    assert.equal(overlap,9)
    assert.deepEqual(slots,all)
    assert.deepEqual(stitch(slots,a).slots,all)
    assert.deepEqual(stitch(slots,b).slots,all)
  }
})

test('不对齐、无重叠和重复排列不强行拼接',()=>{
  for(const [a,b] of [['ABCDE','CDEFG'],['ABCDEF','GHIJKL'],['ABCDDD','DDDEFG'],['ABCABCDEF','DEFABCABC']]){
    assert.equal(stitch([...a],[...b]),null)
  }
})
