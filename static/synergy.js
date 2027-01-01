// 同一判定时点的对照实验。只读取面板、当前版本技能参数和被选中的卡，不推进战斗。
const Synergy=(()=>{
  const mechanics=typeof module!=='undefined'?require('./card-mechanics.js'):CardMechanics
  const index=typeof module!=='undefined'?require('./skill-mechanics.js'):SkillMechanics
  const types=['破招','格挡','会心','闪避']
  const events={dodge:'闪避',block:'格挡',break:'破招',crit:'会心',enemyDodge:'攻击被闪避',
    attack:'出招',support:'协助攻击',ultimate:'奥义',enemyGuardBreak:'使敌破防',guardDamage:'受抗压伤害'}
  const clean=n=>Math.round(n*1e6)/1e6
  const fmt=n=>String(Math.round(n*100)/100)
  const percent=n=>fmt(100*n)+'%'
  const arg=(g,k)=>g.args.find(a=>a.key===k)?.value
  const sum=xs=>xs.reduce((a,b)=>a+b,0)
  const peak=xs=>Math.max(...xs)
  const rest=(xs,i)=>xs.filter((_,j)=>j!==i)
  const coef=(x,n)=>clean(x*n)
  const roleKey=g=>g.skill-990000000
  function skills(entry,will){
    const active=new Map()
    for(const g of entry.growth){
      if(!g.skill||g.will>will)continue
      if(!active.has(g.skill)||active.get(g.skill).level<g.level)active.set(g.skill,g)
    }
    return [...active.values()]
  }
  function fromGame(game,plan,styles){
    const units=plan?.people??game.people.map((p,index)=>({index,values:p.base}))
      .sort((a,b)=>Number(b.index===game.strategy?.lead)-Number(a.index===game.strategy?.lead)).slice(0,game.count||3)
    const team=units.map(u=>{
      const p=game.people[u.index]
      return {role:p.roleId,style:styles?.get(u.index)??p.styleId,will:p.will,values:[...u.values],
        base:[...p.base],logic:p.logic,attack:u.attack??p.attack,pressure:u.pressure??p.pressure,counts:{},index:u.index}
    })
    return {
      team,logic:plan?.logic??sum(team.map(m=>m.logic)),
      cards:[...new Set(Object.values(plan?.cards||{}).filter(c=>c.active).map(c=>c.name))],
      enemy:[460,560,490,540],won:'',compare:'traits',sweep:1,step:20
    }
  }
  // 使用同一份面板测试一张卡或一组卡。开场效果与胜出档互斥。
  function traits(s,cards){
    const totals=Object.fromEntries(Object.keys(events).map(k=>[k,sum(s.team.map(t=>t.counts?.[k]||0))]))
    return [...new Set(s.cards)].map(name=>{
      const card=Object.hasOwn(cards,name)?cards[name]:null
      if(!card?.trait)return {name,unknown:true}
      const meta=mechanics.describe(card),win=!!meta&&s.won===meta.strategy
      const m=mechanics.evaluate(card,s.logic,win)
      const text=mechanics.preview(card,s.logic)
      const label=text&&text.effect+' '+(win?text.win:text.normal)
      if(!m)return {name,label,unknown:true}
      const info={...m,name,label,win}
      if(m.event==='start'&&m.op==='ratio'&&types.includes(m.stat))info.ratio=m.amount
      if(Object.hasOwn(totals,m.event)){
        const count=totals[m.event]
        if(m.stat==='行动值'&&m.op==='recover'){
          const n=m.oncePerRound?Math.min(1,count):count
          info.result=clean(Math.min(m.cap??Infinity,m.amount*n))
          info.note='全队'+events[m.event]+' '+count+' 次，最多回复 '+fmt(info.result)+' 行动值'+
            (m.oncePerRound?'（同一回合）':'')
        }else if(m.stat==='抗压'&&m.event==='block'&&m.op==='recoverRatio'){
          info.note='各人最多回复自身抗压上限的 '+s.team.map(t=>
            percent(Math.min(m.cap??Infinity,(t.counts?.block||0)*m.amount))).join(' / ')
        }else if(m.op==='ratio'&&m.cap!=null&&types.includes(m.stat)&&!m.reset){
          const n=Math.floor(count/(m.step||1))
          const amount=Math.sign(m.amount)*Math.min(Math.abs(m.amount)*n,Math.abs(m.cap))
          info.note='全队'+events[m.event]+' '+count+(m.event==='guardDamage'?' 点':' 次')+'，'+m.stat+
            (amount>=0?' +':' ')+percent(amount)
          if(s.stacks)info.ratio=amount
        }
      }
      info.panel=info.ratio!=null
      return info
    })
  }
  function apply(team,enemy,active,entries){
    const ratios={ally:[0,0,0,0],enemy:[0,0,0,0]}
    for(const t of active)if(t.panel)ratios[t.side][types.indexOf(t.stat)]+=t.ratio
    const panel=(values,rates)=>values.map((v,i)=>Math.max(0,coef(v,1+clean(rates[i]))))
    const allies=team.map((t,i)=>{
      const values=panel(t.values,ratios.ally)
      const cat=entries[i].find(g=>roleKey(g)===9031)
      if(cat||entries[i].some(g=>roleKey(g)===9011))values[3]=0
      if(cat){
        const key={pillar:'nPillarBlock',gloom:'nGloomBlock'}[t.cat]
        if(key)values[1]=Math.max(0,clean(values[1]+arg(cat,key)))
      }
      return values
    })
    return {team:allies,enemy:panel(enemy,ratios.enemy)}
  }
  // 每条规则描述一个特定分支，不把强化、回复或追加伤害的条件当成整个技能的开关。
  // 以 pSkillID 匹配技能族，按有效等级取参数。比较符按效果图，平手在不同技能中处理不同。
  function gate(g,state,i){
    const a=state.team[i],e=state.enemy,up=g.level>1,k=roleKey(g)
    const [br,bl,cr,ev]=a
    const val=key=>arg(g,key)
    const threshold=(label,x,y,op='≥',rate)=>{
      if(!Number.isFinite(x)||!Number.isFinite(y))return null
      const pass=op==='≥'?x>=y:op==='>'?x>y:op==='≤'?x<=y:x<y
      return {label,pass,check:fmt(x)+(x>y?' > ':x<y?' < ':' = ')+fmt(y),gap:clean(Math.abs(x-y)),op,
        probability:rate>=0&&rate<=1?(pass?rate:0):null}
    }
    const highest=(index,label,rate)=>threshold(label,a[index],peak(rest(a,index)),'≥',rate)
    switch(k){
      case 3003:{
        const extra=up&&val('fpThCnt')<=val('nCostCnt')
        return threshold('星星充足且可反击时，会心高于敌方至少一项 · '+(extra?'强化档':'基础档'),
          cr,Math.min(...e),'>',val(extra?'fpExtraCounterRate':'fpBaseCounterRate'))
      }
      case 3007:return threshold('满足连击与资源要求后，会心高于敌方所有属性',cr,peak(e),'>')
      case 3013:return threshold('策略克制时，'+(up?'闪避或会心':'闪避')+'为自身最高',
        up?Math.max(ev,cr):ev,up?Math.max(br,bl):peak(rest(a,3)))
      case 3023:
      case 3027:{
        const idx=k===3027?1:3,x=e[idx],others=rest(e,idx)
        const lo=Math.min(...others),hi=peak(others),strict=k===3023
        const pass=(strict?x<lo:x<=lo)||up&&(strict?x>hi:x>=hi)
        const rate=val(up?'fpExtraTriggerRate':'fpFollowupChance')
        return {pass,label:'小黑星充足时，敌方'+types[idx]+'为'+(strict?'唯一':'')+'最低'+(up?'或最高':''),
          check:fmt(x)+'（其余 '+fmt(lo)+'～'+fmt(hi)+'）',
          probability:rate>=0&&rate<=1?(pass?rate:0):null}
      }
      case 4007:return highest(1,'累计抗压损失达标后，格挡为自身最高')
      case 4013:return up?threshold('冲刺命中后回复强化，格挡不低于敌方至少一项',bl,Math.min(...e)):null
      case 4023:return highest(0,'追击协助强化，破招为自身最高',val('fpCounterChance'))
      case 4027:{
        const normal=threshold('直伤攻击追加电锯追击，破招不低于敌方格挡',br,e[1],'≥',val('fpCounterChance'))
        if(!up)return normal
        // 先尝试强化分支，只有未过门槛时才回退到普通追击。
        const high=br>peak(e)
        return {...normal,rank:high?2:Number(normal.pass),tier:high?'强化':normal.pass?'普通':'未达标',
          label:'直伤追击，破招高于敌方四项时强化，否则需不低于敌方格挡',
          check:high?fmt(br)+' > '+fmt(peak(e)):normal.check}
      }
      case 4032:{
        const limit=coef(e[3],val('fpDodgeMultiplier'))
        if(!up&&limit<e[3])return threshold('敌方破防时，一级还要求破招不低于敌方闪避',br,e[3])
        return threshold('敌方破防时，破招高于敌方闪避 × '+val('fpDodgeMultiplier'),br,limit,'>')
      }
      // 未升级时执行外层 AttrCheckCondition；升级后 0 帧起手另有事件 38 分支。
      case 6003:return threshold('追击协助命中，破招不低于敌方闪避',br,e[3])
      case 6007:return threshold('协助命中时，会心不低于敌方格挡'+(up?'（协助会心另有独立分支）':''),cr,e[1])
      case 6017:return threshold('追击使敌破防时，'+(up?'会心或破招':'会心')+'为自身最高',
        up?Math.max(br,cr):cr,up?Math.max(bl,ev):peak(rest(a,2)))
      case 7003:case 7007:case 7013:
        return up?threshold('额外强化分支，自身四项之和达到门槛',clean(sum(a)),val('fpThCnt')):null
      case 8003:return up?threshold('反击后为后台回复连携，格挡高于敌方主战破招',bl,e[0],'>'):null
      case 8007:{
        if(!up)return null
        const test=threshold('对抗失利，后台本人抗压高于主战时，格挡唯一最高改用强化层数',bl,peak(rest(a,1)),'>')
        return {...test,tier:'圣衣 '+val(test.pass?'fpExtraGainCnt':'fpGainCnt')+' 层'}
      }
      case 8013:return up?threshold('圣衣少于 '+val('fpHolyClothExtraTh')+' 层时，格挡不低于敌方所有属性可提高概率',bl,peak(e)):null
      case 8026:case 8036:{
        const x=k===8026?ev:cr
        // 两档阈值为效果图常量，与导出参数表里未接线的 Step 字段分开。
        return {pass:x>=300,rank:Number(x>=300)+Number(x>=600),check:fmt(x)+' / 300 / 600',
          label:'每层闪耀的'+(k===8026?'减伤按自身闪避':'增伤按自身会心')+'分档'}
      }
      case 10023:case 12006:{
        const idx=k===10023?0:2
        if(!idx&&state.team.length<2)return null
        return threshold((idx?'获得小恶魔时':'协助时有可吞吃队友')+'，'+types[idx]+'为全队最高',a[idx],peak(state.team.map(row=>row[idx])))
      }
      default:return null
    }
  }
  function compare(before,after){
    const difference=(after.rank??Number(after.pass))-(before.rank??Number(before.pass))
    return {before,after,change:Math.sign(difference)}
  }
  // 资源是额外的现场输入。未知时只给出所需层数，绝不根据面板推测获得量。
  // [现场变量，中文名称，参数键，受影响的分支，战斗状态编号，比较方式]
  const requirements={
    3003:['star','星星','nCostCnt','格挡或闪避后反击',3001],
    3007:['star','星星','nThCnt','连击后的追击',3001],
    3023:['black','黑星','nCostCnt','协助时追加攻击',3002],
    3027:['black','黑星','nCostCnt','协助时追加攻击',3002],
    6033:['bud','豆蔻','fpThCnt','出手时的追加攻击',6002],
    7023:['soul','刃魂','fpThCnt','闪避反击',7001],
    7027:['soul','刃魂','fpSoulAtkThCnt','奥义后的追加攻击',7001],
    8025:['shine','队伍闪耀','fpThCnt','队友释放奥义时追加直伤'],
    9013:['spent','本回合已消耗行动值','fpAPReqCnt','解除封印后的终结攻击'],
    10005:['hunger','敌方在场角色的饥饿','nEatTh','行动时追击吞吃',10001],
    11025:['blackStone','黑子','fpThCnt3','下次出手时的强化',11003,'>'],
    11013:['stones','黑白落子总数','fpThCnt2','首次达到数量时的连击'],
    13003:['misses','本人累计未命中次数','MissCount','联合攻击'],
    13005:['luck','豹击率','TokenUse','释放奥义',13001],
    13025:['revenge','自身豹复心','fpThCnt','首次达标释放奥义',13002],
    13027:['frontRevenge','我方 1 号位豹复心','fpThCnt','登场并连携追击',13002],
    18013:['streak','本人连续格挡次数','nTriggerCnt','连续格挡后反击'],
    18023:['oath','信条','fpCostCnt','队友对抗失败后的追击',18002],
    18033:['spent','全队累计消耗行动值','fpActionTriggerCnt','后台追击判定']
  }
  function resources(list,i,t,entry,state){
    const result=[]
    for(const g of list){
      const k=roleKey(g)
      if(k===13001||k===13007&&g.level>1){
        const bonus=k===13001?'转化前全队增伤':'释放后改为全队减伤'
        const rate=arg(g,k===13001?'CrushAdd':'fpLeopardReduction')
        result.push({i,id:g.id,name:g.name,key:'luck',label:'豹击率',limit:index.tokens[13001].states[0].cap,
          rule:bonus+' · 每层 '+percent(rate),describe:n=>bonus+' '+percent(n*rate)})
      }
      if(k===9037){
        const rate=arg(g,'fpGuardHealRatio')
        result.push({i,id:g.id,name:g.name,key:'maxGuard',label:'自身最大抗压值',limit:1000000,
          rule:'每次触发恢复最大抗压值的 '+percent(rate),describe:n=>'最多恢复 '+fmt(n*rate)+' 点抗压'})
      }
      if(k===12026){
        const amount=arg(g,'fpExecutePerStackRatio')
        result.push({i,id:g.id,name:g.name,key:'sleep',label:'敌方主战睡意',limit:index.tokens[9005].states[0].cap,
          rule:'每层使奥义斩杀线提高 '+fmt(amount*100)+' 个百分点',
          describe:n=>'提高 '+fmt(n*amount*100)+' 个百分点'})
      }
      const config=requirements[k]
      if(!config)continue
      const [key,label,param,event,token,op='≥']=config
      const strategyHit=k===10005&&state.lead===i&&state.lost==='会心'&&list.some(n=>roleKey(n)===10020)
      const divisor=strategyHit?arg(g,'fpTacticThresholdDiv'):0
      const value=divisor>0?Math.ceil(arg(g,param)/divisor):arg(g,param)
      if(!Number.isFinite(value))continue
      const limit=token?Math.max(...Object.values(index.tokens[token].states).map(a=>a.cap)):9999
      const required=op==='>'?Math.floor(value)+1:Math.ceil(value)
      const describe=n=>n>=required?'已过资源门槛':'还差 '+fmt(required-n)
      let rule=event+' · '+label+' '+op+' '+fmt(value)
      if(strategyHit)rule='会心策略失利后改为直伤 · '+label+' ≥ '+fmt(value)
      else if(k===10005)rule+=' · 单次概率 '+percent(arg(g,'fpEatChance'))
      if(k===11025)rule+=' · 单段基础伤害 '+percent(arg(g,'fpAoyiRate'))+'，额外黑子系数 '+percent(arg(g,'fpDmgPerBlack'))+'（新版本触发条件待核）'
      if(k===13027){
        const base=entry.growth.find(x=>x.skill===g.skill&&x.level===1)
        rule+=' · 基础伤害 '+percent(arg(base,'damage.900138024'))
      }
      result.push({i,id:g.id,name:g.name,key,label,limit,rule,describe})
    }
    return result.map(({describe,...item})=>{
      const n=t.resources?.[item.key]
      return {...item,result:n==null?null:describe(n)}
    })
  }
  function counters(g,t,active){
    const counts=t.counts||{},k=roleKey(g)
    const n=counts.dodge||0,b=counts.block||0
    const val=key=>arg(g,key)
    if(k===8007&&g.level===1)return '每次释放获得 '+val('fpGainCnt')+' 层圣衣'
    if(k===9015)return '解除封印后攻击力和最大抗压分别提高 '+percent(val('fpAtkAddStkRatio'))+'、'+
      percent(val('fpBaseHealRatio'))+'，触发连携攻击恢复 '+val('fpGainCnt')+' 点行动值'
    if(k===9031){
      const points=v=>(v>=0?'+':'')+fmt(v)
      return '闪避归零。菲柱喵格挡 '+points(val('nPillarBlock'))+' 点，玉玉喵格挡 '+points(val('nGloomBlock'))+
        ' 点。'+(t.cat?'已计入所选状态。':'未选状态，暂不调整格挡。')
    }
    if(k===5001&&val('EvadePerStack')>0){
      const start=active.find(x=>roleKey(x)===5006)
      const initial=start?arg(start,'InitialTokenAdd'):0
      const token=index.tokens[5001].states[0]
      const stacks=Math.min(token.cap,Math.max(0,initial+Math.floor(n/val('EvadePerStack'))*val('TokenGain')))
      return '本人闪避 '+n+' 次，按首次对抗后已有 '+initial+' 层，现有 '+stacks+' 层内劲，格挡 +'+
        stacks*token.values.格挡+'（未消耗，上限 '+token.cap+' 层）'
    }
    if(k===5021){
      const token=index.tokens[5002].states[0]
      return '按本人普通协助 '+(counts.support||0)+' 次，允许获得且未消耗时全队破招 +'+
        Math.min(token.cap,(counts.support||0)*val('TokenGain'))*token.values.破招+'（最多 '+token.cap+' 层拳势）'
    }
    if(k===9033)return '本回合本人格挡 '+b+' / '+val('nThCnt')+' 次，行动值耗尽时'+(b>=val('nThCnt')?'达到':'未达到')+'次数门槛'
    if(k===4003||k===8003){
      const rate=val('fpCounterChance')
      if(rate>=0&&rate<=1)return '本人 '+b+' 次有效格挡，按标称 '+percent(rate)+' 预计 '+fmt(rate*b)+' 次反击判定成功'
    }
    return null
  }
  function rows(entries,before,after){
    return entries.flatMap((list,i)=>list.flatMap(g=>{
      const a=gate(g,before,i)
      if(!a)return []
      const out={i,id:g.id,name:g.name,...compare(a,gate(g,after,i))}
      return [out]
    }))
  }
  // 属性、同一事件和同一种资源的关联用于解释或查找候选，不能代替门槛判定。
  function links(g,m){
    const meta=index.entries[g.id]
    if(!meta||m.unknown)return []
    const reasons=[]
    const enemy=m.side==='enemy'
    if((enemy?meta.enemyAttributes:meta.attributes).includes(m.stat))
      reasons.push((enemy?'敌方':'我方')+m.stat)
    if(meta.events.includes(events[m.event])||
      (m.event==='support'&&meta.events.some(x=>x.includes('协助')))||
      (m.event==='combo'&&meta.events.some(x=>['格挡','闪避','破招'].includes(x)))||
      (m.event==='ultimate'&&g.kind==='ultimate'))reasons.push('共用事件')
    if(!enemy&&meta.resources.includes(m.stat))reasons.push(m.stat+'资源')
    return reasons
  }
  // 当前试算面板上逐一加入未选特性。先看单张，再找单张都无法改变同一门槛的组合。
  function candidates(s,cards,entries,active,after){
    const eligible=Object.values(cards).filter(c=>{
      if(!c.trait||s.cards.includes(c.name))return false
      const m=mechanics.describe(c)
      return m&&types.includes(m.stat)&&m.op==='ratio'&&(m.event==='start'||s.stacks)
    })
    const extra=traits({...s,cards:eligible.map(c=>c.name)},cards).filter(c=>c.panel&&c.ratio)
    const test=(add)=>rows(entries,after,apply(s.team,s.enemy,[...active,...add],entries)).filter(x=>x.change)
    const single=extra.map(m=>({names:[m.name],changes:test([m])}))
    const options=single.filter(x=>x.changes.length)
    // 自定义的同机制副本也能单独试加，组合只枚举不同机制，避免批量副本拖慢实时预览。
    const seen=new Set()
    const unique=extra.map((m,i)=>({m,i})).filter(({m})=>{
      const key=m.id+'|'+m.ratio
      if(seen.has(key))return false
      seen.add(key)
      return true
    }).slice(0,16)
    for(const [pos,{m,i}] of unique.entries())for(const {m:n,i:j} of unique.slice(pos+1)){
      if(m.id===n.id)continue
      const changes=test([m,n])
      if(changes.some(x=>x.change>0&&![...single[i].changes,...single[j].changes].some(z=>z.id===x.id&&z.change>0)))
        options.push({names:[m.name,n.name],changes})
    }
    return options
  }
  function evaluate(s,values,cards){
    if(values.version!==index.version)throw Error('角色数据和技能索引的版本不一致。')
    const team=s.team,active=traits(s,cards)
    const styles=team.map(t=>values.entries.find(e=>t.role===e.role&&t.style===e.style))
    const entries=styles.map((e,i)=>e?skills(e,team[i].will):[])
    const plain=team.map(t=>({...t,values:t.base||t.values}))
    const baseline=s.compare==='traits'?team:plain
    const selected=s.compare==='layout'?[]:active
    const scenario=enemy=>[apply(baseline,enemy,[],entries),apply(team,enemy,selected,entries)]
    const [before,after]=scenario(s.enemy)
    const checks=rows(entries,before,after)
    const traces=entries.flatMap((list,i)=>list.flatMap(g=>{
      const text=counters(g,team[i],list)
      return text?[{i,id:g.id,name:g.name,text}]:[]
    }))
    const chains=[]
    for(const [i,list] of entries.entries()){
      const first=list.find(g=>roleKey(g)===4023),next=list.find(g=>roleKey(g)===4027)
      // 升级后有额外事件分支，避免将其继续按初级的两次抽取相乘。
      if(first?.level!==1||next?.level!==1)continue
      const chance=state=>{
        const p=gate(first,state,i).probability,q=gate(next,state,i).probability
        return p==null||q==null?null:clean(p*q)
      }
      if(chance(before)!=null)chains.push({i,before:chance(before),after:chance(after)})
    }
    // 固定其他属性，按单一敌方属性逐档测试。剔除越过零点后重复的样本。
    const axis=s.sweep??1,step=s.step??20
    const samples=[...new Set([-3,-2,-1,0,1,2,3].map(m=>Math.max(0,s.enemy[axis]+step*m)))]
    const sweep=samples.map(x=>{
      const e=s.enemy.slice()
      e[axis]=x
      return rows(entries,...scenario(e))
    })
    for(const [j,c] of checks.entries()){
      c.coverage=sweep.map(row=>[row[j].before.pass,row[j].after.pass])
    }
    // 逐张撤下，只统计该卡独立造成的门槛变化。组合收益不能由这些差值相加得到。
    const impacts=selected.map(t=>{
      if(!t.panel)return []
      const without=apply(team,s.enemy,selected.filter(x=>x!==t),entries)
      return rows(entries,without,after).filter(x=>x.change)
    })
    const needs=entries.flatMap((list,i)=>resources(list,i,team[i],styles[i],s))
    const related=entries.map(list=>list.map(g=>selected.flatMap(m=>{
      const reasons=links(g,m)
      return reasons.length?[{name:m.name,reasons}]:[]
    })))
    const options=checks.length&&s.compare!=='layout'?candidates(s,cards,entries,active,after):[]
    return {before,after,checks,traces,chains,active,entries,impacts,samples,related,options,needs}
  }
  return {types,events,fmt,percent,fromGame,evaluate,skills,gate,apply}
})()
if(typeof module!=='undefined')module.exports=Synergy
