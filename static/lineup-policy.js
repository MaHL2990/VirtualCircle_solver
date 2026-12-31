// 单步决策。只在求解器已复核的摆法内选取动作，不重写盘面或用户的硬条件。
const LineupPolicy=(()=>{
  const types=['破招','格挡','会心','闪避']
  const attrs={1:'闪避',2:'格挡',3:'会心',4:'破招',5:'攻击',7:'抗压'}
  const schema='vcircle.bandit@1'
  // 手定的比较基线，独立于模型及实战奖励。各项均为越大越好。
  const baseline=Object.freeze({
    objective:35,leadAttack:10,leadFit:2,leadSupport:2,teamAttack:0,pressure:12,weakest:8,fit:12,growth:12,
    traits:4,efficiency:3,stars:0,thrift:0,coverage:0,
  })
  const mean=xs=>xs.reduce((s,x)=>s+x,0)/xs.length
  const scale=(x,ref)=>x/(ref+Math.abs(x))
  const record=x=>x&&typeof x==='object'&&!Array.isArray(x)
  function model(file,version){
    if(!record(file)||file.schema!==schema||file.snapshot!==version)
      throw Error('模型格式或角色快照版本不匹配。')
    if(typeof file.name!=='string'||!file.name.trim()||file.name.length>64||!record(file.weights))
      throw Error('模型需要名称和有效的权重表。')
    const w=file.weights
    if(Object.keys(w).length!==Object.keys(baseline).length||!Object.keys(baseline).every(k=>
      Object.hasOwn(w,k)&&Number.isFinite(w[k])&&Math.abs(w[k])<=1e6)||!Object.values(w).some(Boolean))
      throw Error('权重缺失、全零或超出范围，请核对模型特征。')
    return {name:file.name.trim(),schema,snapshot:version,weights:{...w}}
  }
  function growth(entry,will,stars){
    const self={},others={}
    for(const g of entry.growth){
      if(g.will>will)continue
      const n=g.interval?Math.floor(stars/g.interval):1
      const dest=g.others?others:self
      for(const v of g.nums){
        const attr=attrs[v.type]
        if(!attr)throw Error('未知成长属性，请更新角色表。')
        dest[attr]=(dest[attr]||0)+n*v.value
      }
    }
    return {self,others}
  }
  function features(game,plan,team,lead,goal){
    const cards=Object.values(plan.cards)
    const waste=cards.reduce((s,c)=>s+c.lost,0)
    const earned=cards.reduce((s,c)=>s+c.star,0)
    const leadMember=team.find(t=>t.unit.index===lead)
    // 成长独立衡量，避免把已包含在截图中的加成再次叠加到求解面板。
    const gain=mean(team.map(t=>{
      const bonuses={...t.gain.self}
      for(const mate of team)if(t!==mate)
        for(const [k,v] of Object.entries(mate.gain.others))bonuses[k]=(bonuses[k]||0)+v
      return Object.entries(bonuses).reduce((s,[k,v])=>s+v/(k==='攻击'?40:k==='抗压'?400:100),0)
    }))
    function alignment({unit,style}){
      const best=Math.max(...unit.values)
      const focus=style.focus.length?style.focus:types
      return best?mean(focus.map(k=>unit.values[types.indexOf(k)]/best)):0
    }
    // 相邻卡给主手推荐属性增加的拼点，区别于配装前已经很高的属性。
    const priority=leadMember?.style.focus.length?leadMember.style.focus:types
    const support=leadMember?mean(priority.map(k=>{
      const index=types.indexOf(k)
      return leadMember.unit.values[index]-game.people[lead].base[index]
    })):0
    return {
      objective:goal,
      leadAttack:scale(leadMember?.unit.attack??0,40),
      leadFit:leadMember?alignment(leadMember):0,leadSupport:scale(support,100),
      teamAttack:scale(plan.metrics.attack/1000,40),
      pressure:scale(plan.metrics.pressure/1000,400),
      weakest:scale(plan.metrics.min,100),fit:mean(team.map(alignment)),growth:scale(gain,1),
      traits:scale(plan.metrics.traits,3),
      efficiency:earned?earned/(earned+waste):0,
      stars:scale(plan.total,100),
      thrift:1-scale(plan.trade?.cost||0,500),
      coverage:team.length/3,
    }
  }
  function value(weights,x){
    return Object.keys(baseline).reduce((s,k)=>s+x[k]*weights[k],0)
  }
  // 两种评分共用已复核的摆法和职责限制。队员下标始终为原候选序号。
  function enumerate(game,result,values,catalog,accept,{noLead=false}={}){
    const choices=[result,...(result.alternatives||[]),...(result.experimentChoices||[])]
    const styles=game.people.map(p=>{
      const role=catalog.find(c=>c.id===p.roleId)
      if(!role)return []
      return role.styles.filter(s=>!p.lockStyle||s.id===p.styleId).map(style=>({
        style,entry:values.entries.find(e=>e.role===role.id&&e.style===style.id)
      })).sort((a,b)=>Number(b.style.id===p.styleId)-Number(a.style.id===p.styleId))
    })
    if(styles.some(list=>!list.length||list.some(a=>!a.entry))||
      new Set(game.people.map(p=>p.roleId)).size!==game.people.length)
      throw Error('请给每台候选机体选择不同的角色。')
    const fixed=game.strategy.lead
    const peak=Math.max(...choices.map(p=>p.values[game.mode]))
    let actions=0
    for(const plan of choices){
      const indexes=plan.people.map(a=>a.index)
      if(indexes.length<1||indexes.length>3||new Set(indexes).size!==indexes.length||
        (game.count&&game.count!==indexes.length)||(fixed>=0&&!indexes.includes(fixed)))continue
      const leads=fixed>=0?[fixed]:noLead?[]:indexes.filter(i=>!game.people[i].deputy)
      if(!leads.length)leads.push(-1)
      const goal=peak?plan.values[game.mode]/peak:1
      const variants=plan.people.map(unit=>styles[unit.index].map(({style,entry})=>({
        unit,style,entry,gain:growth(entry,game.people[unit.index].will,plan.total),
      })))
      function visit(team){
        if(team.length<variants.length){
          for(const next of variants[team.length])visit([...team,next])
          return
        }
        for(const lead of leads){
          const x=features(game,plan,team,lead,goal)
          accept({plan,team,lead,x})
          actions++
        }
      }
      visit([])
    }
    if(!actions)throw Error('没有可用于实验的合法组合。')
    return {actions,boards:choices.length}
  }
  function decide(game,result,values,catalog,loaded=null){
    const policy=loaded?model(loaded,values.version):null
    let best=null,reference=null
    const counts=enumerate(game,result,values,catalog,action=>{
      action.proxy=value(baseline,action.x)
      action.score=policy?value(policy.weights,action.x):action.proxy
      if(!reference||action.proxy>reference.proxy)reference=action
      if(!best||action.score>best.score)best=action
    })
    return {best,reference,...counts,model:policy?.name||null}
  }
  return {schema,baseline,growth,model,decide,value,enumerate}
})()
if(typeof module!=='undefined')module.exports=LineupPolicy
