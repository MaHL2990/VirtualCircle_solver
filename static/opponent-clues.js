// 已知属性固定，角色重点只调整其余维度的估计值。此处不读取我方候选方案。
const OpponentClues=(()=>{
  const types=['破招','格挡','会心','闪避']
  const max=99999
  const valid=n=>Number.isInteger(n)&&n>=0&&n<=max
  function options(raw={}){
    const values=Array.isArray(raw?.known)?raw.known:[]
    const focus=Array.isArray(raw?.focus)?raw.focus:[]
    return {
      known:types.map((_,i)=>valid(values[i])?values[i]:null),
      focus:types.filter(name=>focus.includes(name))
    }
  }
  function apply(scenarios,clues){
    if(!Array.isArray(scenarios))throw TypeError('需要对手场景列表。')
    const {known,focus}=options(clues)
    const free=types.map((_,i)=>i).filter(i=>known[i]===null)
    const priority=types.map(name=>focus.includes(name))
    const n=free.length,k=free.filter(i=>priority[i]).length
    return Array.from(scenarios,row=>{
      if(!Array.isArray(row?.enemy)||row.enemy.length!==types.length||!types.every((_,i)=>valid(row.enemy[i])))
        throw TypeError('场景需要四项 0 至 99999 的整数属性。')
      if(row.id==='manual')return {...row,enemy:[...row.enemy]}
      const enemy=known.map((v,i)=>v??row.enemy[i])
      if(k&&k<n){
        // 保留原场景 75%，另 25% 靠近有风格倾向的均值。每对非重点和重点
        // 转移该均值的 10%，触顶前缩小转移量。取整前总量不变，同值不拆平局。
        const mean=free.reduce((s,i)=>s+enemy[i],0)/n
        const step=Math.min(mean/10,(max-mean)/(n-k))
        for(const i of free){
          const target=mean+step*(priority[i]?n-k:-k)
          enemy[i]=Math.round((3*enemy[i]+target)/4)
        }
      }
      return {...row,enemy}
    })
  }
  return {options,apply}
})()
if(typeof module!=='undefined')module.exports=OpponentClues
