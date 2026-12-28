// 用代号模拟三列卡栏，避免测试依赖真实截图或本地图标。
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {pattern,stitch,unitStats,matchFace,quality,icon,badge,samples,matchIcon,buyTab,parsePT}=runInNewContext(
  readFileSync('static/card-features.js','utf8')+'\n'+readFileSync('static/scan.js','utf8')+'\nCardScan')
const db=require('./cards.v2.json')
const cards=Object.fromEntries(Object.entries(db.cards).map(([id,c])=>[
  c.name,{id,kindId:c.kind,cap:c.cap??db.rarities[c.rarity].cap}
]))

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

test('内置特征按稳定 ID 匹配所有原生卡，改名后仍可识别',()=>{
  const bank=samples(cards,{},[])
  assert.equal(bank.length,Object.keys(cards).length)
  for(const [name,code] of bank){
    const c=cards[name]
    assert.equal(matchIcon(code,c.cap,c.kindId,cards,bank).name,name)
  }
  const renamed={新卡名:cards.限流}
  assert.equal(samples(renamed,{},[])[0][1],bank.find(([name])=>name==='限流')[1])
})

test('同名样本不影响差距，空白、歧义、属性和品质冲突不自动选中',()=>{
  const key='f'.repeat(124)+'0'.repeat(124),similar='0'+key.slice(1)
  const bank=samples(cards,{限流:key,未知:key},[['限流',similar],['限流','坏数据']])
  assert.equal(matchIcon(key,25,'break',cards,bank).name,'限流')
  assert.equal(matchIcon(key,20,'break',cards,bank).name,'')
  assert.equal(matchIcon(key,25,'block',cards,bank).name,'')
  assert.equal(matchIcon('0'.repeat(248),0,'',cards,bank).name,'')
  bank.push(['暴言',similar])
  const hit=matchIcon(key,25,'break',cards,bank)
  assert.equal(hit.name,'')
  assert.deepEqual([...hit.suggestions].slice(0,2),['限流','暴言'])
})

test('高亮彩色流光区降低权重，角标和底部文字不改变主图特征',()=>{
  const data=new Uint8ClampedArray(134*134*4).fill(255)
  const face={width:134,height:134,getContext:()=>({getImageData:()=>({data})})}
  function rect(l,t,r,b,color){
    for(let y=t;y<b;y++)for(let x=l;x<r;x++)data.set(color,4*(y*134+x))
  }
  rect(38,20,77,95,[0,0,0])
  const code=icon(face)
  rect(94,6,126,38,[250,240,10])
  rect(7,106,125,130,[100,50,150])
  assert.equal(badge(face),'break')
  assert.equal(icon(face),code)
  rect(38,43,77,79,[250,176,240])
  const weights=[],glow=icon(face,weights),bank=[['限流',code]]
  assert.ok(weights.some(w=>w<.5))
  assert.equal(matchIcon(glow,25,'break',cards,bank,weights).name,'限流')
})

test('商店仅读买入页，忽略回收、普通芯盒和零散绿色',()=>{
  const data=new Uint8ClampedArray(800*32*4)
  const panel={width:800,height:32,getContext:()=>({getImageData:()=>({data})})}
  function stripe(x,w){
    for(let y=11;y<16;y++)for(let i=x;i<x+w;i++)data.set([167,248,135,255],4*(y*800+i))
  }
  assert.equal(buyTab(panel),false)
  stripe(60,48)
  assert.equal(buyTab(panel),false)
  stripe(346,285)
  assert.equal(buyTab(panel),false)
  data.fill(0)
  stripe(60,285)
  assert.equal(buyTab(panel),true)
  stripe(346,285)
  assert.equal(buyTab(panel),false)
})

test('商店总 PT 只取斜线后数字，商品价格独立识别，残缺文本不猜测',()=>{
  assert.equal(parsePT('0/243PT',true),243)
  assert.equal(parsePT('120/243PT',true),243)
  assert.equal(parsePT('0/0PT',true),0)
  for(const n of [60,120,360,720,450]){
    assert.equal(parsePT(n+'PT',false),n)
    assert.equal(parsePT(n+'PT',true),null)
  }
  for(const bad of ['','0/2P','PT','0/24/PT','0/2T3PT','0/243PT99','0/243']){
    assert.equal(parsePT(bad,true),null)
  }
  assert.equal(parsePT('120/243PT',false),null)
  assert.equal(parsePT('0PT',false),null)
})
