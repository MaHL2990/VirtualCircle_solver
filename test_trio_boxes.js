const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {rank}=require('./static/trio-boxes')
const library=require('./cards.v2.json')
const deck=Object.fromEntries(Object.values(library.cards).map(c=>[c.name,c]))
const team=[{will:400,logic:200,sense:150,focus:['会心']},{will:600,logic:460,sense:200,focus:['破招']},
  {will:180,logic:290,sense:100,focus:['格挡']}]
const make=(...names)=>names.map(name=>deck[name])
const cards=make('心眼','心之壁','暴言')
const preset={
  村好剑:'LLSLLL LLLSLL TOOOSL LSOOLS LLSLLL LLLSLL',
  三角进攻:'LSLLSL LLSSLL LSOOSL LSOOSL SLLLLS LSLLSL',
  合锋破阵:'LLSSLL LOOSLL STOLSL LSLLSS LLSLLL LLSSLL',
  区域骑士:'LLLLSL LSLSLL SLLLLS LSSOTL SLLOOS LLSSLL'
}
const pick=(rows,name)=>rows.find(r=>r.name===name)
const need=event=>[{event,weight:3}]
const block=p=>[p,p+1,p+6,p+7]
const touches=(p,q)=>Math.abs(p%6-q%6)+Math.abs(Math.floor(p/6)-Math.floor(q/6))===1

test('全开盘三机三卡共用一套可行坐标，逐卡复核上限、正交邻接及芯盒条件',()=>{
  const rows=rank({team,cards,logic:2400,sense:3000})
  assert.deepEqual(new Set(rows.map(b=>b.name)),new Set(Object.keys(preset)))
  for(const b of rows){
    const board=preset[b.name].replaceAll(' ','')
    const occupied=b.positions.flatMap(block)
    assert.ok(b.positions.every(p=>p>=0&&p<30&&p%6<5))
    assert.equal(new Set([...occupied,...b.placements.map(c=>c.pos)]).size,15)
    assert.deepEqual(b.covered,b.positions.flatMap((p,i)=>block(p).some(q=>'ST'.includes(board[q]))?[i]:[]))
    assert.equal(b.placements.length,3)
    assert.ok(b.reason.includes('特殊格'))
    for(const [i,c] of b.placements.entries()){
      assert.ok('ST'.includes(board[c.pos])&&c.active)
      assert.equal(c.name,cards[i].name)
      const near=b.positions.flatMap((p,k)=>block(p).some(q=>touches(q,c.pos))?[k]:[])
      assert.deepEqual(c.near,near)
      const kind=cards[i].kind
      const raw={
        村好剑:Math.floor(Math.max(0,...near.map(k=>team[k].will))/200),
        三角进攻:(near.length>=2?10:0)+(['crit','dodge'].includes(kind)?5:0),
        合锋破阵:(near.some(k=>[0,4,24,28].includes(b.positions[k]))?5:0)+(['crit','break'].includes(kind)?5:0),
        区域骑士:['block','break'].includes(kind)?5:0
      }[b.name]
      assert.equal(c.stars,Math.min(library.rarities[cards[i].rarity].cap,9+raw))
      assert.equal(c.growth+c.placement,c.stars-9)
    }
    assert.equal(b.growthStars+b.placementStars,b.bonus)
    assert.ok(b.score>=0&&b.score<=100)
  }
})

test('三人享三角援助，不叠区域双人特殊格，当主战实际压特殊格才有区域增伤',()=>{
  const rows=rank({team,cards,logic:239,sense:299,stars:99})
  const tri=pick(rows,'三角进攻'),region=pick(rows,'区域骑士'),joint=pick(rows,'合锋破阵')
  assert.equal(tri.assist,20)
  assert.equal(tri.growthStars,0)
  assert.equal(region.placementStars,0)
  assert.equal(region.bonus,0)
  assert.ok(region.covered.includes(0))
  assert.equal(region.direct,20)
  assert.deepEqual([joint.direct,joint.guard],[0,0])
  const raised=rank({team,cards,logic:240,sense:300,stars:100})
  assert.equal(pick(raised,'三角进攻').growthStars,1)
  assert.equal(pick(raised,'区域骑士').growthStars,2)
  assert.equal(pick(raised,'合锋破阵').growthStars,2)
  const threshold=pick(raised,'合锋破阵')
  assert.deepEqual([threshold.direct,threshold.guard],[10,300])
  assert.equal(pick(rank({team,cards,stars:999}),'合锋破阵').direct,0)
})

test('按队伍需求切换芯盒，名次可变，首次推荐不改输入或污染几何缓存',()=>{
  const args={team,cards:make('全防住了','心之壁','暴言'),logic:200,sense:1800,stars:78}
  const before=JSON.stringify(args)
  const result=rank({...args,needs:need('attack')})
  assert.equal(result[0].name,'区域骑士')
  assert.equal(rank({...args,needs:need('support')})[0].name,'三角进攻')
  assert.equal(rank({...args,stars:120,needs:need('guard')})[0].name,'合锋破阵')
  assert.equal(JSON.stringify(args),before)
  result[0].positions.fill(88)
  result[0].placements[0].near.push(888)
  assert.notEqual(rank({...args,needs:need('attack')})[0].positions[0],88)
})

test('读取运行时底纹、人数限制、卡牌上限，空盘或无法同时摆下时不虚构特殊格',()=>{
  const boxes={通用:{},'聚光灯++':{fixedCount:1},三角进攻:{pve:'S'.repeat(36),fixedCount:2},
    区域骑士:{pve:'S'.repeat(2)+'L'.repeat(34)},村好剑:{pve:'T'.repeat(3)+'O'.repeat(33)}}
  const rows=rank({team,cards:cards.map(c=>({...c,level:9,base:8,cap:9})),boxes})
  assert.deepEqual(rows.map(b=>b.name),['村好剑'])
  assert.deepEqual(rows[0].placements.map(p=>p.pos).sort(),[0,1,2])
  assert.ok(rows[0].placements.every(c=>c.base===8&&c.stars<=9))
  assert.throws(()=>rank({team:team.slice(0,2),cards}),/3 位/)
  assert.equal(rank({team,cards:[]}).length,4)
})

test('浏览器和 Node 结果一致，原始卡库与工作台中文类型一致',()=>{
  const browser=runInNewContext(readFileSync('static/trio-boxes.js','utf8')+';TrioBoxes')
  const args={team,cards,logic:720,sense:1500}
  const compact=cards.map(c=>({name:c.name,kind:library.kinds[c.kind],level:1,
    base:1,trait:!!c.trait,cap:library.rarities[c.rarity].cap}))
  assert.equal(JSON.stringify(browser.rank({...args,cards:compact})),JSON.stringify(rank(args)))
})
