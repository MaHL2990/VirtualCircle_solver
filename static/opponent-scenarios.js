// 敌方未知时，整批配装共用同一组假想面板。分档和权重是试算假设。
const OpponentScenarios=(()=>{
  // 顺序与拼点表一致。每一行的偏移量之和为零，同档各类型总点数相同。
  const profiles=[
    ['balanced','均衡型',   [ 0, 0, 0, 0]],
    ['break',   '破招型',   [ 3,-1,-1,-1]],
    ['block',   '格挡型',   [-1, 3,-1,-1]],
    ['crit',    '会心型',   [-1,-1, 3,-1]],
    ['dodge',   '闪避型',   [-1,-1,-1, 3]],
    ['offense', '极限输出型',[ 2,-2, 2,-2]],
    ['defense', '极限防御型',[-2, 2,-2, 2]],
  ]
  const tiers=[['weak','较弱',80],['even','同等',100],['strong','较强',120]]
  const axes=['overall','output','survival']
  const risk={overall:.3,output:0,survival:.5}

  function reference(game){
    // 玩家可将未知拼点暂填为 0。按所有参选机体配装前的正值取中位数，
    // 使求解前提示、四选三的各种名单和求解后的摆法面对相同的对手。
    const values=[]
    for(const p of game?.people||[]){
      if(!Array.isArray(p?.base)||p.base.length!==4)continue
      for(const n of p.base)if(Number.isInteger(n)&&n>0&&n<=9999)values.push(n)
    }
    if(!values.length)return 500
    values.sort((a,b)=>a-b)
    const mid=Math.floor(values.length/2)
    const median=values.length%2?values[mid]:(values[mid-1]+values[mid])/2
    // 极小数值也要能分出 3 档 7 类，避免取整后同一面板被重复评价。
    return Math.max(10,Math.round(median))
  }

  function build(game,settings){
    if(settings?.mode==='manual'){
      const e=settings.enemy
      if(!Array.isArray(e)||e.length!==4||![...e].every(n=>Number.isInteger(n)&&n>=0&&n<=99999))
        throw Error('请填写对手的四项拼点，每项应为 0 至 99999 的整数。')
      return [{id:'manual',label:'手动指定',type:'手动指定',tier:'',enemy:[...e]}]
    }
    const base=reference(game)
    return profiles.flatMap(([name,type,offset])=>tiers.map(([key,tier,percent])=>{
      const center=Math.round(base*percent/100),step=Math.round(center/10)
      const enemy=offset.map(n=>center+n*step)
      return {id:name+'-'+key,label:type+' · '+tier,type,tier,enemy}
    }))
  }

  // 对同一摆法、风格和分工的所有场景汇总，再比较候选。标准差按整个场景集计算。
  function summary(samples){
    if(!Array.isArray(samples)||!samples.length)throw Error('没有可评价的对手场景。')
    const scores={},mean={},min={},max={},spread={},worst={}
    for(const k of axes){
      let avg=0,m2=0,lo=Infinity,hi=-Infinity,index=0
      for(let i=0;i<samples.length;i++){
        const value=samples[i]?.[k]
        if(!Number.isFinite(value))throw Error('场景评分无效，请核对角色和卡牌数值。')
        if(value<lo){lo=value;index=i}
        if(value>hi)hi=value
        const delta=value-avg
        avg+=delta/(i+1)
        m2+=delta*(value-avg)
      }
      mean[k]=avg
      min[k]=lo
      max[k]=hi
      worst[k]=index
      spread[k]=Math.sqrt(Math.max(0,m2/samples.length))
      scores[k]=avg-risk[k]*(avg-lo)
    }
    return {scores,mean,min,max,spread,worst}
  }
  return {build,summary,reference}
})()
if(typeof module!=='undefined')module.exports=OpponentScenarios
