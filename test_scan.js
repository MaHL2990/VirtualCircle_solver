// 用代号模拟三列卡栏，避免测试依赖真实截图或本地图标。
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {pattern,stitch,unitStats,matchFace,quality}=runInNewContext(readFileSync('static/scan.js','utf8')+'\nCardScan')

test('将浮窗主数值按求解器的破招、格挡、会心、闪避顺序填入',()=>{
  const stats=unitStats([784,655,308,51,879,44,90,128,134])
  assert.deepEqual({...stats,base:[...stats.base]},{
    will:784,logic:655,sense:308,attack:51,pressure:879,base:[128,134,44,90]
  })
})

test('头像仅在匹配结果明确时预选名称',()=>{
  const faces=[['甲','0000'],['乙','8888'],['丙','ffff']]
  assert.equal(matchFace('8887',faces),'乙')
  assert.equal(matchFace('4444',faces),'')
  assert.equal(matchFace('8888',[...faces,['丁','8889']]),'')
  assert.equal(matchFace(null,faces),'')
  assert.equal(matchFace('8888',[]),'')
})

test('套用芯盒底纹时保留锁定、开放和禁用状态',()=>{
  assert.equal(pattern('OOTTLSSLX','STLOOTLTS'),'TTOOLSLSX')
  const sword='LLSLLL'+'LLLSLL'+'TOOOSL'+'LSOOLS'+'LLSLLL'+'LLLSLL'
  assert.equal(pattern(sword.replaceAll('S','L').replaceAll('T','O'),sword),sword)
})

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

test('白底卡面可区分四种品质条，少量黄色星星不会覆盖紫条',()=>{
  for(const [color,cap] of [
    [[100,220,90],15],[[90,180,250],20],[[170,110,255],25],
    [[255,215,5],30],[[255,255,255],0]
  ]){
    const data=new Uint8ClampedArray(134*134*4).fill(255)
    for(let y=104;y<130;y++)for(let x=4;x<130;x++){
      data.set(cap===25&&x<42?[255,220,10]:color,4*(y*134+x))
    }
    const face={width:134,height:134,getContext:()=>({getImageData:()=>({data})})}
    assert.equal(quality(face),cap)
  }
})
