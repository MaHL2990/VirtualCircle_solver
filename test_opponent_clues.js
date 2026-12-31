const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const clues=require('./static/opponent-clues')
const catalog=runInNewContext(readFileSync('static/roster.js','utf8')+'\nRoleCatalog')
const types=['破招','格挡','会心','闪避']
const scene=enemy=>({id:'balanced',label:'均衡型 · 同等',type:'均衡型',tier:'同等',enemy})
const apply=(enemy,raw)=>clues.apply([scene(enemy)],raw)[0].enemy

test('线索只接收有效整数，保留零和上界，重点去重并排除未知名称',()=>{
  const empty={known:[null,null,null,null],focus:[]}
  for(const raw of [null,{},false,{known:'4321',focus:'格挡'},
    {known:[NaN,Infinity,-1,1.5]},{known:[false,{},'123',100000],focus:[undefined,'无效']}]){
    assert.deepEqual(clues.options(raw),empty)
  }
  const raw={known:[0,99999,,300],focus:['格挡','格挡','攻击','闪避']}
  assert.deepEqual(clues.options(raw),{known:[0,99999,null,300],focus:['格挡','闪避']})
  assert.deepEqual(clues.options(clues.options(raw)),clues.options(raw))
})

test('空线索保持全部 21 行，部分属性固定并且不改动快照、顺序或标签',()=>{
  const rows=Array.from({length:21},(_,i)=>({...scene([200+i,300+i,400+i,500+i]),id:'row'+i}))
  const copy=structuredClone(rows)
  const noClues=clues.apply(rows)
  assert.deepEqual(noClues,rows)
  assert.notEqual(noClues[0],rows[0])
  assert.notEqual(noClues[0].enemy,rows[0].enemy)
  const known=Object.freeze([0,null,555,null])
  const edited=clues.apply(rows,{known})
  assert.deepEqual(edited,rows.map((r,i)=>({...r,enemy:[0,300+i,555,500+i]})))
  assert.deepEqual(rows,copy)
})

test('角色倾向只在未知项中分配，已知值和完整手动场景始终优先',()=>{
  const enemy=[400,400,400,400]
  assert.deepEqual(apply(enemy,{focus:['破招']}),[430,390,390,390])
  assert.deepEqual(apply(enemy,{focus:['破招','会心']}),[420,380,420,380])
  assert.deepEqual(apply(enemy,{focus:['会心'],known:[12,null,null,0]}),[12,390,410,0])
  assert.deepEqual(apply(enemy,{focus:['破招'],known:[12,null,null,null]}),[12,400,400,400])
  assert.deepEqual(apply(enemy,{focus:['破招'],known:[null,12,13,14]}),[400,12,13,14])
  assert.deepEqual(apply(enemy,{focus:['格挡'],known:[0,1,2,3]}),[0,1,2,3])
  const manual={...scene([111,222,333,444]),id:'manual'}
  assert.deepEqual(clues.apply([manual],{focus:['破招'],known:[0]}),[manual])
})

test('所有角色风格下，未知项收窄、未给重点时不偏移，极端数值不越界',()=>{
  const same=[400,400,400,400]
  for(const role of catalog)for(const {focus} of role.styles){
    const adjusted=apply(same,{focus})
    if(!focus.length)assert.deepEqual(apply([301,505,111,800],{focus}),[301,505,111,800])
    else types.forEach((t,i)=>assert.equal(adjusted[i]>400,focus.includes(t)))
    for(const raw of [[500,600,700,800],[99999,99999,99999,99999],[99999,99998,99999,99999],[0,0,0,0],[99999,0,0,0]]){
      for(let mask=0;mask<16;mask++){
        const known=types.map((_,i)=>mask&(1<<i)?i:null)
        const result=apply(raw,{focus,known})
        assert.ok(result.every(v=>Number.isInteger(v)&&v>=0&&v<=99999))
        const drift=result.reduce((sum,v,i)=>sum+v-(known[i]??raw[i]),0)
        assert.ok(Math.abs(drift)<=2)
        known.forEach((v,i)=>{if(v!=null)assert.equal(result[i],v)})
      }
    }
  }
  const delta=raw=>apply(raw,{focus:['破招']})[0]
  assert.equal(delta([560,400,400,240])-delta([240,400,400,560]),240)
})

test('异常场景不进入排序',()=>{
  assert.throws(()=>clues.apply({}),/场景列表/)
  for(const enemy of [undefined,[-1,1,2,3],[0,1,2],[1,2,3,4,5],[0,1,2,100000],[1,2,,3]]){
    assert.throws(()=>apply(enemy),/四项/)
  }
})
