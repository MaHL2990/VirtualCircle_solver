const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const files=require('./static/role-files.js')
const policy=require('./static/lineup-policy.js')
const original=files.freeze(require('./static/role-values.js'))
const catalog=runInNewContext(readFileSync('static/roster.js','utf8')+'\nRoleCatalog')
const prev=files.freeze(runInNewContext(readFileSync('static/role-values.js','utf8')+'\nRoleValuesLegacy'))
const node=(f,n)=>f.entries.flatMap(e=>e.growth).find(g=>g.id===990000000+n)
const field=(f,n,key)=>node(f,n).args.find(a=>a.key===key)

function priorFile(source){
  const legacy=structuredClone(original)
  legacy.label=source.label
  legacy.version=source.version
  for(const e of legacy.entries)for(const g of e.growth)if(source.args[g.id])g.args=structuredClone(source.args[g.id])
  return legacy
}

test('12 月 24 日玩家副本只迁移兼容修改，保留未修改项的新值和原始存档',()=>{
  const legacy=priorFile(prev)
  legacy.entries.push({role:90019001,style:1,growth:[]})
  assert.deepEqual(files.load(original,legacy,prev),original)
  field(legacy,11025,'damage.900110836').value=4
  field(legacy,11025,'fpDmgPerBlack').value=.5
  field(legacy,9021,'fpGuardAddPct').value=.25
  field(legacy,9027,'fpGuardAddMaxRatio').value=.08
  field(legacy,8031,'fpThCnt').value=7
  node(legacy,3002).will=31
  node(legacy,3002).nums[0].value=17
  const prior=structuredClone(legacy),next=files.load(original,legacy,prev)
  assert.deepEqual(legacy,prior)
  assert.equal(field(next,11025,'damage.900110836'),undefined)
  assert.equal(field(next,11025,'fpAoyiRate').value,9.5)
  assert.equal(field(next,11025,'fpDmgPerBlack').value,.5)
  assert.equal(field(next,9021,'nPillarBlock').value,250)
  assert.equal(field(next,9027,'fpGuardHealRatio').value,.08)
  assert.equal(field(next,8025,'fpThCnt').value,5)
  assert.equal(field(next,8031,'fpThCnt').value,7)
  assert.equal(node(next,3002).will,31)
  assert.equal(node(next,3002).nums[0].value,17)
  assert.equal(files.load(original,next,prev),next)
  field(legacy,9021,'fpGuardAddPct').key='nPillarBlock'
  assert.throws(()=>files.load(original,legacy,prev),/不可修改/)
  assert.throws(()=>files.load(original,{...legacy,version:'unknown'},prev),/版本/)
})

test('优先读取 12 月 29 日副本，按该版默认值迁移兼容修改，弃用旧换牙期分段和带你菲上限',()=>{
  assert.deepEqual(files.versions(prev),[prev.recent,prev])
  const legacy=priorFile(prev.recent)
  assert.equal(legacy.version,'0770a46c152818587c191127d5a4d4d014e93dea092888574f063d29cc3e6b4e')
  assert.equal(field(legacy,10005,'nEatTh').value,5)
  assert.deepEqual(files.load(original,legacy,prev),original)
  field(legacy,7003,'damage.900078001').value=8
  field(legacy,7003,'damage.900078002').value=7
  field(legacy,9016,'fpMaxAddAmount').value=125
  field(legacy,10011,'nEatTh').value=6
  field(legacy,9021,'nPillarBlock').value=330
  const prior=structuredClone(legacy),next=files.load(original,legacy,prev)
  assert.deepEqual(legacy,prior)
  for(const id of [7003,9016])assert.deepEqual(node(next,id),node(original,id))
  assert.equal(field(next,10005,'nEatTh').value,3)
  assert.equal(field(next,10011,'nEatTh').value,6)
  assert.equal(field(next,9021,'nPillarBlock').value,330)
  field(legacy,10011,'nEatTh').value=2.5
  assert.throws(()=>files.load(original,legacy,prev),/精度/)
  legacy.entries.push({role:90019001,style:1,growth:[]})
  assert.throws(()=>files.load(original,legacy,prev),/结构/)
  assert.throws(()=>files.load(original,{...prior,version:prev.version,label:prev.label},prev))
})

test('玩家文件只允许更改数值，原表、技能标识和作用对象不可改动',()=>{
  const file=structuredClone(original),rows=file.entries[0].growth
  rows[0].args[0].value=12
  rows[1].will=150
  rows[1].interval=5
  rows[1].nums[0].value=25
  rows[4].args.find(a=>a.damage).value=2.01
  assert.equal(files.check(original,file),file)
  assert.equal(original.entries[0].growth[0].args[0].value,4)
  assert.ok(Object.isFrozen(original.entries[0].growth[4].args[0]))
  for(const change of [
    g=>g[0].args[0].value=1.1,g=>g[1].interval=-1,g=>g[1].will='200',
    g=>g[1].nums[0].value=Infinity,g=>g[0].args[0].integer=false,
    g=>g[4].args.find(a=>a.bool).value=2,g=>g[1].others=true,
    g=>g[0].args[0].key='other',g=>g[0].name='其他',g=>g.pop(),
  ]){
    const bad=structuredClone(original)
    change(bad.entries[0].growth)
    assert.throws(()=>files.check(original,bad))
  }
  assert.throws(()=>files.check(original,{...file,version:'old'}),/版本/)
})

test('成长区分意志与总星门槛、固定属性、队友和本人',()=>{
  const entry=original.entries[0]
  assert.deepEqual(policy.growth(entry,29,100).self,{})
  assert.deepEqual(policy.growth(entry,30,39).self,{抗压:45})
  assert.deepEqual(policy.growth(entry,90,40).self,{抗压:60,格挡:50})
  const ally=original.entries.find(e=>e.growth.some(g=>g.others&&g.will===30))
  assert.deepEqual(policy.growth(ally,30,40),{self:{},others:{攻击:2}})
})

function fixture(){
  const people=catalog.slice(0,4).map((role,i)=>({
    roleId:role.id,styleId:1,will:400,base:[10,10,10,10],attack:40+i*20,
  }))
  const game={people,count:3,strategy:{lead:-1},mode:'star'}
  function plan(ids,stars){
    return {
      total:stars,values:{star:stars},metrics:{min:10,traits:1,attack:60000,pressure:500000},
      people:ids.map(index=>({index,attack:people[index].attack,values:[10,10,10,10]})),
      cards:{6:{star:stars-9,lost:0}},
    }
  }
  const first=plan([0,1,2],30),second=plan([0,1,3],20)
  second.people[1].values=[30,10,10,10]
  first.experimentChoices=[second]
  const model={name:'单项测试',schema:policy.schema,snapshot:original.version,
    weights:Object.fromEntries(Object.keys(policy.baseline).map(k=>[k,0]))}
  return {game,first,second,model}
}

test('模型可选另一套心得、上阵人员和风格，推荐中等攻击但能吃到相邻卡的主手',()=>{
  const {game,first,second,model}=fixture()
  const before=JSON.stringify({game,first})
  model.weights.leadSupport=1
  const result=policy.decide(game,first,original,catalog,model)
  assert.equal(result.actions,48)
  assert.equal(result.best.plan,second)
  assert.equal(result.best.lead,1)
  assert.equal(result.best.team[1].style.name,'鲨之海')
  assert.equal(result.reference.plan,first)
  assert.equal(JSON.stringify({game,first}),before)
  assert.equal(policy.decide(game,first,original,catalog).model,null)
  model.weights.leadSupport=0
  model.weights.stars=1
  assert.equal(policy.decide(game,first,original,catalog,model).best.plan,first)
})

test('已锁主手、已指定副手、机体身份与上阵人数仍受限',()=>{
  const {game,first,second,model}=fixture()
  model.weights.leadAttack=1
  const decide=()=>policy.decide(game,first,original,catalog,model)
  game.strategy.lead=2
  assert.equal(decide().best.plan,first)
  assert.equal(decide().best.lead,2)
  game.strategy.lead=3
  assert.equal(decide().best.plan,second)
  game.strategy.lead=-1
  game.people[3].deputy=true
  assert.equal(decide().best.lead,2)
  game.people.forEach(p=>p.deputy=true)
  assert.equal(decide().best.lead,-1)
  game.count=1
  assert.throws(decide,/合法/)
  game.count=0
  game.people[3].roleId=game.people[2].roleId
  assert.throws(decide,/不同的角色/)
})

test('更改直接成长影响实验比较。未验证触发与伤害段不进入奖励特征',()=>{
  const {game,first,model}=fixture()
  const player=structuredClone(original)
  model.weights.growth=1
  const before=policy.decide(game,first,original,catalog,model)
  player.entries[0].growth[4].args.find(a=>a.damage).value=1000
  assert.deepEqual(policy.decide(game,first,player,catalog,model).best.x,before.best.x)
  player.entries[0].growth[1].nums[0].value=5000
  assert.ok(policy.decide(game,first,player,catalog,model).best.x.growth>before.best.x.growth)
})

test('未填模板、非数值或过时的权重不可冒充模型',()=>{
  const {model}=fixture()
  const check=()=>policy.model(model,original.version)
  assert.throws(check,/权重/)
  model.weights.leadSupport='10'
  assert.throws(check,/权重/)
  model.weights.leadSupport=1
  assert.deepEqual(check(),model)
  model.snapshot='old'
  assert.throws(check,/版本/)
})
