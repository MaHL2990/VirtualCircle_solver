// 原表只读。导入时沿原表的结构逐项校验，禁止改动角色归属、效果类型和受益对象。
const RoleFiles=(()=>{
  function freeze(obj){
    if(obj&&typeof obj==='object'){
      Object.values(obj).forEach(freeze)
      Object.freeze(obj)
    }
    return obj
  }
  function fields(g){
    const list=[{target:g,key:'will',label:'解锁意志',min:0,max:9999,step:1}]
    if(g.nums.length)list.push({target:g,key:'interval',label:'每档星数',min:0,max:9999,step:1})
    for(const v of g.nums)list.push({target:v,key:'value',label:v.name,step:1})
    for(const a of g.args)list.push({target:a,key:'value',label:a.name||a.key,
      step:a.integer||a.bool?1:'any',...(a.bool?{min:0,max:1}:{})})
    return list
  }
  function valid(f,v){
    return Number.isFinite(v)&&v>=(f.min??-1e6)&&v<=(f.max??1e6)&&(f.step!==1||Number.isInteger(v))
  }
  function check(original,input){
    if(input?.version!==original.version)throw Error('角色文件与原始快照版本不符，未更改已有数据。')
    // 白名单由原表生成，不信任文件中自报的数据类型。
    const allowed=new Map()
    for(const e of original.entries)for(const g of e.growth)for(const f of fields(g)){
      if(!allowed.has(f.target))allowed.set(f.target,{})
      allowed.get(f.target)[f.key]=f
    }
    function visit(a,b){
      if(!a||typeof a!=='object'){
        if(a!==b)throw Error('角色文件包含不可修改的字段。')
        return
      }
      if(!b||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)||
        Object.keys(a).length!==Object.keys(b).length)throw Error('角色文件结构不完整。')
      for(const k of Object.keys(a)){
        if(!Object.hasOwn(b,k))throw Error('角色文件缺少字段。')
        const f=allowed.get(a)?.[k]
        if(!f)visit(a[k],b[k])
        else if(!valid(f,b[k]))throw Error('请核对「'+f.label+'」的数值或精度。')
      }
    }
    visit(original,input)
    return input
  }
  // 较新的存档优先。每版都以当前原表为底，独立还原该版的参数和默认值。
  function versions(legacy){
    return [legacy?.recent,legacy].filter(Boolean)
  }
  function load(original,input,legacy){
    const source=versions(legacy).find(v=>v.version===input?.version)
    if(!source)return check(original,input)
    const previous=structuredClone(original)
    previous.version=source.version
    previous.label=source.label
    for(const e of previous.entries)for(const g of e.growth){
      if(source.args[g.id])g.args=source.args[g.id]
    }
    if(!Array.isArray(input.entries))throw Error('角色文件结构不完整。')
    const entries=input.entries.filter(e=>!source.excluded.includes(e?.role))
    check(previous,{...input,entries})
    const next=structuredClone(original)
    for(const [i,e] of entries.entries())for(const [j,g] of e.growth.entries()){
      const old=previous.entries[i].growth[j],dest=next.entries[i].growth[j]
      dest.will=g.will
      dest.interval=g.interval
      g.nums.forEach((n,p)=>dest.nums[p].value=n.value)
      for(const [p,a] of g.args.entries()){
        if(a.value===old.args[p].value)continue
        const current=dest.args.find(b=>b.key===a.key)
        // Retired percentages and obsolete animation hit IDs have no safe
        // numeric conversion. They remain in the untouched original save.
        if(current)current.value=a.value
      }
    }
    return check(original,next)
  }
  return {freeze,fields,valid,check,versions,load}
})()
if(typeof module!=='undefined')module.exports=RoleFiles
