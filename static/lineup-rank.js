// 有限候选中的赛前协同评价。只读经 Python score() 复核的完整方案，不在前端拼接盘面。
const LineupRank=(()=>{
  const node=typeof module!=='undefined'
  const policy=node?require('./lineup-policy'):LineupPolicy
  const syn=node?require('./synergy'):Synergy
  const traits=node?require('./trait-effects'):TraitEffects
  const skills=node?require('./skill-effects'):SkillEffects
  const index=node?require('./skill-mechanics'):SkillMechanics
  const opponents=node?require('./opponent-scenarios'):OpponentScenarios
  const clues=node?require('./opponent-clues'):OpponentClues
  const types=syn.types
  const axes=['overall','output','survival']
  const titles={overall:'全队均衡',output:'输出优先',survival:'生存优先',experiment:'模型建议'}
  const defaultEnemy=Object.freeze([460,560,490,540])
  const sum=xs=>xs.reduce((a,b)=>a+b,0)
  const avg=xs=>xs.length?sum(xs)/xs.length:0
  const scale=(x,k=1)=>x/(k+Math.abs(x))
  const mix=(a,b,t)=>a*(1-t)+b*t
  const clip=x=>Math.max(0,Math.min(1,x))
  const fixed=x=>Math.round(x*100)/100
  const assumption='四维拼点取回合初 ¼、事件后 ¾。事件样本按每人出招 3 次，格挡、闪避、协助各 2 次，破招、会心、被闪避、使敌破防、奥义机会各 1 次。假设已用 3 点行动值，连携剩余一半，爆点 50。仅比较条件潜力。'
  function options(raw={}){
    const e=raw?.enemy,won=types.includes(raw?.won)?raw.won:''
    const valid=Array.isArray(e)&&e.length===4&&[...e].every(v=>Number.isInteger(v)&&v>=0&&v<=99999)
    if(raw?.mode==='manual'&&!valid)throw Error('手动输入需要完整的四项拼点，每项为 0 至 99999 的整数。')
    // 旧存档中手动改过的四维仍按指定对手处理。原示例值升级为未知对手。
    const legacy=raw?.mode==null&&valid&&e.some((v,i)=>v!==defaultEnemy[i])
    const mode=raw?.mode==='manual'||legacy?'manual':raw?.mode==='partial'?'partial':'unknown'
    // 赛前没有受伤信息。旧存档的双方剩余同接、抗压比例不能再进入评分或导出。
    return {mode,enemy:valid?[...e]:[...defaultEnemy],known:clues.options(raw||{}).known,
      roleId:Number.isInteger(raw?.roleId)?raw.roleId:0,styleId:Number.isInteger(raw?.styleId)?raw.styleId:0,
      won,lost:!won&&types.includes(raw?.lost)?raw.lost:'',noLead:raw?.noLead===true}
  }

  function scenarios(game,raw,catalog=[]){
    const settings=options(raw)
    if(settings.mode!=='partial')return opponents.build(game,settings)
    if(settings.known.every(x=>x!=null))return opponents.build(game,{mode:'manual',enemy:settings.known})
    const role=catalog.find(r=>r.id===settings.roleId)
    const styles=role?.styles.filter(s=>!settings.styleId||s.id===settings.styleId)||[]
    return clues.apply(opponents.build(game,settings),{known:settings.known,focus:styles.flatMap(s=>s.focus)})
  }

  // 仅假设一组明确的事件机会。不向缺失的专属资源填满层，常态与胜出档二选一。
  function sample(team,cards,logic,settings){
    return {...settings,cards,logic,front:0,round:1,score:50,enemyAid:100,hp:100,maxHp:100,enemyHp:100,enemyMaxHp:100,
      sinceCrit:{block:1,dodge:1,break:0,enemyDodge:1},apRoom:3,enemyAp:3,
      team:team.map(t=>{
        const maxGuard=t.pressure??400
        return {...t,maxGuard,guard:maxGuard,mana:.5,resources:{spent:3},counts:{
          attack:3,block:2,dodge:2,support:2,break:1,crit:1,enemyDodge:1,enemyGuardBreak:1,
          ultimate:1,guardDamage:0}}
      })}
  }

  // 求解前仅用于决定先试哪些特殊格。用实际可获得卡和已解锁门槛比较单卡与互补卡，
  // 不提前认定能买得起、能摆下，也不把这里的分数代入最终排序。
  function hints(game,values,library,raw,catalog){
    const offered=new Set([...Object.keys(game.stock),...Object.keys(game.shop||{})]
      .map(code=>library.variants[code]?.name))
    const cards=Object.fromEntries(Object.entries(library.cards).filter(([name,c])=>offered.has(name)&&c.trait))
    const score=new Map(Object.keys(cards).map(n=>[n,0]))
    if(!score.size||!/[ST]/.test(game.grid))return []
    const settings=options(raw),cases=scenarios(game,settings,catalog)
    const logic=sum(game.people.map(p=>p.logic).sort((a,b)=>b-a).slice(0,game.count||3))
    for(const p of game.people){
      for(const e of values.entries.filter(e=>e.role===p.roleId&&(!p.lockStyle||e.style===p.styleId))){
        const t={...p,role:e.role,style:e.style,values:p.base}
        for(const {enemy} of cases){
          const s=sample([t],[],logic,{...settings,enemy})
          const test=syn.evaluate({...s,compare:'traits',step:20,sweep:1,stacks:true},values,cards)
          for(const c of test.options){
            const delta=sum(c.changes.map(x=>x.change))
            for(const name of c.names)score.set(name,score.get(name)+delta/c.names.length)
          }
          for(const name of score.keys()){
            const trial=traits.evaluate({...s,cards:[name]},cards)
            const panel=sum(trial.team[0])-sum(t.values)+sum(s.enemy)-sum(trial.enemy)
            const gain=trial.output+trial.survival+trial.resource+trial.utility+scale(panel,200)
            score.set(name,score.get(name)+gain*.15)
          }
        }
      }
    }
    return [...score].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([name])=>name)
  }

  function formation(game,action){
    const priority=t=>t.unit.index===action.lead?0:game.people[t.unit.index].deputy?1:2
    // 求解器返回的机位遍历顺序没有战斗含义。主手在前，指定副手随后，同一职责按原录入顺序。
    return [...action.team].sort((a,b)=>priority(a)-priority(b)||a.unit.index-b.unit.index)
  }
  function trial(game,action,library,settings,active=true,cache){
    const {plan,lead}=action
    const team=formation(game,action)
    const people=team.map(({unit,entry})=>({
      index:unit.index,role:entry.role,style:entry.style,will:game.people[unit.index].will,
      values:unit.values,attack:unit.attack,pressure:unit.pressure??game.people[unit.index].pressure
    }))
    const s=sample(people,active?plan.cards:[],plan.logic??0,settings)
    const levels=team.map(({entry},i)=>syn.skills(entry,people[i].will))
    // 缓存仅在同一套摆法内有效，按主手、事件阶段与对手拼点区分。
    function applyTraits(state,when){
      if(!cache)return traits.evaluate(state,library)
      const key=[lead,when,state.enemy.join()].join('/')
      if(!cache.traits.has(key))cache.traits.set(key,traits.evaluate(state,library))
      return cache.traits.get(key)
    }
    const early=applyTraits({...s,team:s.team.map(t=>({...t,counts:{}}))},0)
    const late=applyTraits(s,1)
    const panel=effect=>syn.apply(s.team.map((t,i)=>({...t,values:effect.team[i]})),effect.enemy,[],levels)
    const start=panel(early),after=panel(late)
    function evaluate(state,t,i){
      const key=cache&&[t.index,t.style,i,lead<0?-1:0,state.team.join('|'),state.enemy.join()].join('/')
      if(cache?.skills.has(key))return cache.skills.get(key)
      const evaluated=skills.evaluate(team[i].entry,t,{...state,i,lead:lead<0?-1:0,
        attack:t.attack,pressure:t.pressure,won:s.won,lost:s.lost,lostRatio:0,frontGuardRatio:1,
        hpRatio:1,enemyHpRatio:1,enemyGuardRatio:1})
      cache?.skills.set(key,evaluated)
      return evaluated
    }
    const effects=s.team.map((t,i)=>evaluate(after,t,i))
    const unchanged=start.team.every((u,j)=>u.every((v,k)=>v===after.team[j][k]))&&
      start.enemy.every((v,k)=>v===after.enemy[k])
    const earlyEffects=unchanged?effects:s.team.map((t,i)=>evaluate(start,t,i))
    // 归一化面板只用于相对比较。抗压穿透、驻场、连携按职责使用；攻击和抗压已由求解器结算。
    const vectors=team.map(({unit,gain,style},i)=>{
      const front=lead>=0&&i===0
      const b=unit.buffs||{},bonus=plan.bonus||{}
      const offense=(b.抗压穿透||0)+(front?(b.驻场加成||0)+(b.区域联动驻场增伤||0)+(bonus.damage||0):
        lead<0?0:(b.连携加成||0)+(bonus.assist||0))
      const bonusRate=(v,name)=>v[name]||0
      const growth=name=>bonusRate(gain.self,name)+sum(team.map((t,j)=>j===i?0:bonusRate(t.gain.others,name)))
      // 成长单列。玩家录入面板可能包含意志加成，不改变求解面板和严格最高判定。
      const potential=key=>mix(earlyEffects[i][key],effects[i][key],.75)
      const compare=(j,opponent)=>mix(scale(start.team[i][j],Math.max(1,start.enemy[opponent])),
        scale(after.team[i][j],Math.max(1,after.enemy[opponent])),.75)
      const attack=scale(unit.attack*(1+offense/100),80)
      const pressure=scale(s.team[i].maxGuard,800)
      const def=clip((b.同接减伤||0)/100)
      const output=.44*attack+.32*potential('output')+.16*avg([compare(0,1),compare(2,3)])+
        .08*scale(growth('攻击')/40+(growth('会心')+growth('破招'))/200)
      const survival=.39*pressure+.26*potential('survival')+.17*avg([compare(1,0),compare(3,2)])+
        .1*scale(growth('抗压')/400+(growth('格挡')+growth('闪避'))/200)+.08*def
      const resource=.8*potential('resource')+.2*scale((b.协同||0)+(b.积极||0),100)
      const fit=avg((style.focus.length?style.focus:types).map(k=>compare(types.indexOf(k),types.indexOf(k)^1)))
      return {output,survival,resource,utility:potential('utility'),fit}
    })
    const mean=k=>avg(vectors.map(v=>v[k]))
    const attack=lead<0?mean('output'):mix(mean('output'),vectors[0].output,.46)
    const defense=mix(mean('survival'),Math.min(...vectors.map(v=>v.survival)),.2)
    const resource=.65*mean('resource')+.35*late.resource
    const utility=.65*mean('utility')+.35*late.utility
    const offense=mix(attack,late.output,.15)
    const resistance=mix(defense,late.survival,.19)
    return {team,effects,start,after,levels,late,vectors,offense,resistance,resource,utility,fit:mean('fit')}
  }
  // 基础目标用于均衡偏好。去掉原综合分的特性数量，防止效果与数量重复奖励。
  const objective=(g,p)=>p.values[g.mode]-(g.mode==='mix'?(p.parts?.traits||0):0)
  function scores(game,action,t,peak){
    const value=objective(game,action.plan)
    const goal=peak>0?clip(value/peak):0
    // 三个方向各自从原始分项合成，避免在均衡分里重复奖励输出和生存共用的资源。
    const overall=.30*goal+.26*t.offense+.26*t.resistance+.07*t.resource+.05*t.utility+.06*t.fit
    const output=.91*t.offense+.07*t.resource+.02*t.utility
    const survival=.91*t.resistance+.06*t.resource+.03*t.utility
    return {overall:100*clip(overall),output:100*clip(output),survival:100*clip(survival)}
  }
  function explain(game,action,library,settings,peak,score){
    const withCards=trial(game,action,library,settings),without=trial(game,action,library,settings,false)
    const baseline=scores(game,action,without,peak)
    const delta=Object.fromEntries(axes.map(k=>[k,fixed(score[k]-baseline[k])]))
    const checks=[]
    for(const [i,list] of withCards.levels.entries())for(const g of list){
      const before=syn.gate(g,without.after,i),after=syn.gate(g,withCards.after,i)
      if(!before||!after)continue
      const change=(after.rank??Number(after.pass))-(before.rank??Number(before.pass))
      if(change)checks.push({name:g.name,change,label:after.label,before:before.check,after:after.check})
    }
    const members=withCards.team.map(({unit,style},i)=>{
      const rows=withCards.effects[i].rows
      return {index:unit.index,style:style.id,styleName:style.name,rows,values:withCards.after.team[i],
        contribution:withCards.vectors[i]}
    })
    const assigned=members.filter(m=>game.people[m.index].deputy).map(m=>m.index)
    return {baseline,delta,checks,members,assigned,cards:withCards.late.rows,unknown:withCards.late.unknown}
  }
  function evidence(game,action,library,conditions,peak){
    const cases=conditions.map((s,i)=>{
      const score=action.samples[i]
      return {scores:score,...explain(game,action,library,s,peak,score)}
    })
    const baseline=opponents.summary(cases.map(c=>c.baseline)).scores
    const delta=Object.fromEntries(axes.map(k=>[k,fixed(action.scores[k]-baseline[k])]))
    const axis=action.directions.find(k=>axes.includes(k))||'overall'
    const selected=action.stats.worst[axis],view=cases[selected]
    let deputy=-1
    if(!game.people.some(p=>p.deputy)&&action.lead>=0){
      // 固定分工，按所有场景的平均协助潜力给出同一位副手。
      const supported=view.members.slice(1).map((m,j)=>{
        const value=avg(cases.map(c=>{
          const t=c.members[j+1]
          return t.rows.some(row=>row.ready!==false&&index.entries[row.id]?.events.some(
            k=>k.includes('协助')||k.includes('连携')))?t.contribution.output:0
        }))
        return {index:m.index,value}
      }).filter(t=>t.value>0)
      deputy=supported.sort((a,b)=>b.value-a.value)[0]?.index??-1
    }
    return {...view,delta,baseline,deputy,cases,selected,axis,stats:action.stats,scores:action.scores}
  }
  function decide(game,result,values,catalog,library,raw={},loaded=null,progress){
    if(values.version!==index.version)throw Error('技能索引和角色版本不一致。')
    const settings=options(raw)
    const opponentsList=scenarios(game,settings,catalog)
    const conditions=opponentsList.map(({enemy})=>({...settings,enemy}))
    const policyFile=loaded?policy.model(loaded,values.version):null
    const pool=[result,...(result.alternatives||[]),...(result.experimentChoices||[])]
    const peak=Math.max(...pool.map(p=>objective(game,p)))
    const winners={}
    let cache,boards=0
    const counts=policy.enumerate(game,result,values,catalog,action=>{
      if(cache?.plan!==action.plan){
        cache={plan:action.plan,skills:new Map(),traits:new Map()}
        progress?.(boards++,pool.length)
      }
      action.samples=conditions.map(s=>scores(game,action,trial(game,action,library,s,true,cache),peak))
      action.stats=opponents.summary(action.samples)
      action.scores=action.stats.scores
      action.tie=[action.scores.overall,action.plan.deputyAttack||0,action.plan.total,-(action.plan.trade?.cost||0),-(action.plan.unlock?.length||0)]
      for(const k of axes){
        const score=action.scores[k]
        if(!Number.isFinite(score))throw Error('技能收益异常，请检查玩家数值。')
        const other=winners[k]
        const diff=other&&action.tie.map((x,i)=>x-other.tie[i]).find(n=>n!==0)
        if(!other||score>other.scores[k]||score===other.scores[k]&&diff>0)winners[k]=action
      }
      if(policyFile){
        action.score=policy.value(policyFile.weights,action.x)
        if(!winners.experiment||action.score>winners.experiment.score)winners.experiment=action
      }
    },settings)
    const actions=[...new Set(Object.values(winners))]
    for(const a of actions){
      a.directions=Object.keys(winners).filter(k=>winners[k]===a)
      a.detail=evidence(game,a,library,conditions,peak)
    }
    return {...counts,settings,scenarios:opponentsList,choices:actions,best:winners.experiment||winners.overall,reference:winners.overall,
      model:policyFile?.name||null}
  }
  return {axes,titles,options,scenarios,assumption,hints,decide}
})()
if(typeof module!=='undefined')module.exports=LineupRank
