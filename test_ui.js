const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const cards=require('./cards.json')
const fields={choose:{},cap:{},cardInfo:{},count:{}}
// 暂停初始化的数据请求，单独检查界面逻辑。
const {traitText,rememberResult,solveInput,cache,showCard,buffText,restoreBudget,restoreGrid,updateCount,boxInfo,d,data}=runInNewContext(readFileSync('static/ui.js','utf8')+`
d={mode:'star',stock:{}}
data={cards,variants:{}}
;({traitText,rememberResult,solveInput,cache,showCard,buffText,restoreBudget,restoreGrid,updateCount,boxInfo,d,data})`,{
  window:{},fetch:()=>new Promise(()=>{}),cards,document:{getElementById:id=>fields[id]}
})

test('聚光灯只允许上阵一台，保留候选，切换芯盒后恢复人数选项',()=>{
  data.boxes={'聚光灯++':{fixedCount:1},村好剑:{note:''}}
  Object.assign(d,{box:'聚光灯++',count:3,people:[{},{},{}]})
  updateCount()
  assert.equal(d.count,1)
  assert.equal(d.people.length,3)
  assert.equal(fields.count.disabled,true)
  assert.doesNotMatch(fields.count.innerHTML,/自动选择|2 台|3 台/)
  d.box='村好剑'
  updateCount()
  assert.equal(fields.count.disabled,false)
  assert.match(fields.count.innerHTML,/自动选择.*2 台.*3 台/)
  assert.match(boxInfo(1,49),/还差 1★.*25%.*当前未满足.*15%/)
  assert.match(boxInfo(2,50),/已达 50★.*2 号位首次登场/)
})

test('按上阵人数和总星提示额外加成',()=>{
  data.boxes={
    区域骑士:{units:2,stars:4,note:'特殊格上的心得卡',growth:{name:'骑士直觉',attr:'sense',step:300,kinds:['破招','格挡']}},
    三角进攻:{units:3,stars:10,note:'双邻接卡',growth:{name:'三段论',attr:'logic',step:240,kinds:['会心','闪避']}},
    合锋破阵:{units:3,stars:5,note:'角落相邻卡',growth:{name:'破阵推演',attr:'sense',step:300,kinds:['破招','会心']}}
  }
  d.box='区域骑士'
  assert.match(boxInfo(2),/各 \+4★（人数符合）/)
  assert.match(boxInfo(3),/人数不符/)
  d.box='三角进攻'
  assert.match(boxInfo(3),/芯盒逻辑.*240.*会心、闪避.*10★.*援助增伤 \+20%/)
  d.box='合锋破阵'
  assert.match(boxInfo(2,99),/上阵总感知.*300.*破招、会心.*人数不符.*还差 1★/)
  assert.match(boxInfo(3,100),/已达 100★.*3 抗压/)
})

test('只迁移聚光灯和合锋破阵的原始盘面，保留已开格对局',()=>{
  data.boxes={'聚光灯++':{pve:'spotlight'},合锋破阵:{pve:'breakthrough'}}
  for(const [box,old] of [
    ['聚光灯++','LLSLLL'+'LLSSLL'+'LSOOSS'+'SSOOSL'+'LLSSLL'+'LLLSLL'],
    ['合锋破阵','LLSSLL'+'LLLSLL'+'SSOOSL'+'LSOOSS'+'LLSLLL'+'LLSSLL']
  ]){
    assert.equal(restoreGrid(box,old),data.boxes[box].pve)
    const edited=old.slice(0,8)+'O'+old.slice(9)
    assert.equal(restoreGrid(box,edited),edited)
    assert.equal(restoreGrid('通用',old),old)
  }
})

test('搜索预算只迁移旧默认值，保留自定义时长和升级后重新选择的 4 秒',()=>{
  assert.equal(restoreBudget({d:{}},15),15)
  assert.equal(restoreBudget({d:{seconds:4}},15),15)
  assert.equal(restoreBudget({d:{seconds:20}},15),20)
  assert.equal(restoreBudget({d:{seconds:4},defaultSeconds:15},15),4)
})

test('新卡按截图品质设置上限，特性数值标为截图样本',()=>{
  for(const [name,cap,normal,win] of [
    ['同社情',25,'6.4%','25.6%'],
    ['放手一搏',20,'+2%','+8%'],
    ['先手必胜',25,'每次最多 0.30 点（累计上限 0.24 点）','每次最多 0.60 点（累计上限 0.64 点）'],
    ['绝对专注',25,'+2%（最多提升 12%）','+7%（最多提升 42%）']
  ]){
    fields.choose.value=name
    showCard()
    assert.equal(fields.cap.value,cap)
    const c=cards[name]
    assert.equal(traitText({name,...c},300),
      c.trait.effect+'（截图样本，随芯盒逻辑提升） · 常态 '+normal+' · '+c.kind+'胜出 '+win)
  }
})

test('卡牌品质、逻辑 0 样本及固定点数单位',()=>{
  for(const [name,cap,normal,win] of [
    ['受击反馈',30,'0.10 点（累计上限 0.40 点）','0.20 点（累计上限 1.60 点）'],
    ['热血组合技',30,'+16%','+60%'],
    ['战歌起',30,'4%','17%'],
    ['高能时刻',25,'6 点','27 点'],
    ['小巧思',25,'0.08 点','0.32 点']
  ]){
    fields.choose.value=name
    showCard()
    assert.equal(fields.cap.value,cap)
    const c=cards[name]
    assert.equal(traitText({name,...c},650),
      c.trait.effect+'（样本逻辑 0） · 常态 '+normal+' · '+c.kind+'胜出 '+win)
  }
  assert.equal(buffText('协同',5),'协同 +5 点')
  assert.equal(buffText('积极',2),'积极 +2 点')
  assert.equal(buffText('攻击',2.8),'攻击 +2.8%')
})

test('讨口子王默认紫卡上限，区分首次闪避的两档连携回复',()=>{
  const name='讨口子王'
  fields.choose.value=name
  showCard()
  assert.equal(fields.cap.value,25)
  assert.equal(traitText({name,...cards[name]},500),
    '每回合首次触发闪避后，2、3 号位各回复连携值（随芯盒逻辑变化） · 常态 3%–7% · 闪避胜出 15%–30%')
})

test('切换目标和重算保留本局最高星，不沿用综合评分的最优标记',()=>{
  const mix={total:89,unlock:[2],people:[{index:0,pos:0}],cards:{2:{code:'钢铁意志@3'}},
    parts:{traits:15},optimal:true}
  const low={total:80,unlock:[]}
  rememberResult('mix',mix)
  assert.equal(cache.star.optimal,false)
  assert.equal(cache.star.parts,null)
  assert.deepEqual(JSON.parse(JSON.stringify(solveInput().starHint)),{
    units:[[0,0]],cards:[[2,'钢铁意志@3']],unlock:[2]
  })
  assert.equal(rememberResult('star',low).total,89)
  assert.equal(cache.mix,mix)
  assert.equal(mix.parts.traits,15)
  const better={total:94,unlock:[2]}
  assert.equal(rememberResult('star',better),better)
  rememberResult('mix',{...mix,total:95})
  assert.equal(cache.star.total,95)
  rememberResult('star',{total:95,unlock:[]})
  assert.equal(cache.star.unlock.length,0)
})

test('按芯盒逻辑区分点数、百分比倍率和百分比降低',()=>{
  const show=(name,logic)=>traitText({name,...cards[name]},logic)
  assert.equal(show('正面压制',200),'触发会心后降低对手全队闪避值（截图样本，随芯盒逻辑提升） · 常态 −1.2%（最多降低 6%） · 会心胜出 −4.8%（最多降低 24%）')
  assert.equal(show('奖池叠加',200),'攻击被闪避后提升全队会心值（随芯盒逻辑变化） · 常态 +20–50 点，触发会心后重置 · 会心胜出 +26–50 点，永久存在')
  assert.equal(show('掌控节奏',200),'每回合开始时增加爆点进度（随芯盒逻辑变化） · 常态 +15–30 点 · 闪避胜出 +40–80 点')
  assert.match(show('逃跑路线',0),/常态 \+400 · 闪避胜出 \+1500$/)
  assert.match(show('意念合一',235),/常态 \+154 · 会心胜出 \+528$/)
  assert.match(show('心之壁',0),/常态 120% · 格挡胜出 533\.3%$/)
  assert.match(show('心之壁',235),/常态 155\.2% · 格挡胜出 572\.5%$/)
  assert.match(show('心之壁',200),/芯盒逻辑 200 暂无实测值/)
  assert.match(show('限流',415),/常态 −9\.1% · 破招胜出 −30\.1%$/)
  assert.match(show('逃跑路线',200),/效果消失（芯盒逻辑 200 暂无实测值）/)
})
