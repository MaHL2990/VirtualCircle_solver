// 在指定的回合截面上核对已激活特性。只使用给定的事件次数，不生成战斗或推断胜率。
const TraitEffects=(()=>{
  const mechanics=typeof module!=='undefined'?require('./card-mechanics.js'):CardMechanics
  const types=['破招','格挡','会心','闪避']
  const positive=x=>Number.isFinite(x)?Math.max(0,x):0
  const clean=x=>Math.round(x*1e6)/1e6
  const sum=xs=>xs.reduce((a,b)=>a+b,0)
  const scaled=x=>x/(1+Math.abs(x))
  const ratio=(n,max)=>Number.isFinite(n)&&max>0?Math.min(1,positive(n)/max):null

  // 使用 fromGame 的已激活卡名，或直接读取求解器 plan.cards 的 active 标记。
  // 同名不同等级只触发一次。玩家副本按各自名称和参数计算。
  function activeNames(cards){
    const names=new Set()
    for(const c of Object.values(cards||{})){
      const name=typeof c==='string'?c:c?.active===true?c.name:null
      if(name)names.add(name)
    }
    return names
  }

  // counts 是各成员本回合的有效事件。重置后还剩多少次，需单独给出。
  // 未知先后时只保留可确定的层数。oncePerRound 和累计上限均属于卡本身。
  function triggers(m,s,front,count){
    if(m.event==='start'||m.event==='round')return 1
    if(m.event==='score')return positive(s.score)
    if(m.event==='guardBreak'){
      const c=front.counts||{}
      return c.guardBreak>0&&!(c.dodgeAfterGuardBreak??c.dodge)?1:0
    }
    if(m.rounds!=null&&(s.round??1)>m.rounds)return 0
    const reset=m.reset==='crit'&&count('crit')>0
    const n=sum((m.events||[m.event]).map(k=>reset?
      Math.min(count(k),positive(s.sinceCrit?.[k])):count(k)))
    if(m.step)return Math.floor(n/m.step)
    return m.oncePerRound?Math.min(1,n):n
  }

  function evaluate(s,cards){
    const n=s.team.length,front=s.front??0
    if(!s.team[front])throw Error('出战位置必须是上阵名单中的下标。')
    const team=s.team.map(t=>t.values.slice()),enemy=s.enemy.slice()
    const rows=[],unknown=[],totals={},counts={},shared=new Map()
    const raw={output:0,survival:0,resource:0,utility:0}
    const hp=ratio(s.hp,s.maxHp),enemyHp=ratio(s.enemyHp,s.enemyMaxHp)
    const guard=s.team.map(t=>ratio(t.guard,t.maxGuard))
    const guardRecovery=s.team.map(()=>0)
    const count=k=>counts[k]??=sum(s.team.map(t=>positive(t.counts?.[k])))
    // 同一资源同时有多个来源时按潜在值比例分摊可用余量，不依赖卡位遍历顺序。
    function bounded(key,room,amount,apply){
      if(!amount||!room)return
      if(room===Infinity){apply(amount);return}
      if(!shared.has(key))shared.set(key,{room,total:0,entries:[]})
      const group=shared.get(key)
      group.entries.push({amount,apply})
      group.total+=amount
    }
    function panel(m,r,j){
      const targets=m.side==='enemy'?[enemy]:team
      let change=m.amount*r.count
      if(m.cap!=null)change=Math.sign(change)*Math.min(Math.abs(change),m.cap)
      if(m.decayEvent)change=Math.max(m.floor||0,change-m.decay*count(m.decayEvent))
      if(m.event==='round'&&m.reset&&count(m.reset)>=(m.count??1))change=0
      r.unit='点'
      r.changes=targets.map(()=>0)
      targets.forEach((target,i)=>{
        if(m.once&&i!==front)return
        const x=m.op==='ratio'?clean(change)*target[j]:change
        const apply=y=>{r.changes[i]=y}
        if(x<0)bounded('panel:'+m.side+':'+i+':'+j,target[j],-x,y=>apply(-y))
        else apply(x)
      })
    }
    function resource(m,r,name){
      const amount=m.amount*r.count
      if(m.stat==='行动值'){
        r.unit='点'
        const up=m.side==='ally'
        const room=up?s.apRoom:s.enemyAp
        const limit=m.cap==null?Infinity:positive(m.cap-positive(s.used?.[name]))
        bounded(m.side+'Ap',room==null?Infinity:positive(room),Math.min(limit,Math.abs(amount)),
          x=>{r.value=up?x:-x})
      }else if(m.stat==='连携'){
        // mana 是当前连携占上限的比例。2 号位按队列位置，后台排除出战人。
        r.changes=s.team.map(()=>0)
        s.team.forEach((t,i)=>{
          if(m.position?i!==m.position-1:i===front)return
          const mana=ratio(t.mana,1)
          if(mana==null){r.missing='连携';return}
          bounded('mana:'+i,1-mana,amount,x=>{r.changes[i]=x;r.value+=x/n})
        })
      }
    }
    function defense(m,r,name){
      if(m.stat==='同接减伤'){
        bounded('defense',positive(1-positive(s.hpReduction)),m.amount,x=>{r.value=x})
      }else if(m.stat==='同接'){
        if(hp==null){r.missing='同接';return}
        bounded('hp',1-hp,m.amount,x=>{r.value=x})
      }else if(m.stat==='抗压上限'){
        // 不内耗的首次胜出先按系数回复，再补齐。只给主战记一次实际缺口。
        r.value=m.amount
        r.changes=s.team.map(()=>0)
        r.refill=0
        if(m.onWin&&m.phase==='win'&&s.firstWin!==false){
          if(guard[front]==null){r.missing='主战抗压';return}
          const room=1-guard[front]
          bounded('guard:'+front,room,room,x=>{r.changes[front]=r.refill=x})
        }
      }else if(m.stat==='抗压'){
        r.changes=s.team.map(()=>0)
        r.refill=0
        s.team.forEach((t,i)=>{
          const blocks=positive(t.counts?.block)
          if(!blocks)return
          if(guard[i]==null){r.missing='抗压';return}
          const limit=positive(m.cap-positive(t.used?.[name]))
          bounded('guard:'+i,1-guard[i],Math.min(limit,m.amount*blocks),
            x=>{r.changes[i]=x;r.value+=x/n})
        })
      }
    }
    function damage(m,r){
      if(m.stat==='同接'){
        if(enemyHp==null){r.missing='对手同接';return}
        bounded('enemyHp',enemyHp,enemyHp*Math.abs(m.amount),x=>{r.value=-x})
        return
      }
      if(!r.count)return
      if(m.condition==='enemyHpHigher'){
        if(!Number.isFinite(s.hp)||!Number.isFinite(s.enemyHp)){r.missing='双方同接';return}
        if(s.enemyHp<=s.hp)return
      }
      // 伤害用一次符合条件的攻击作比较。上嘴脸由协助叠层，需有会心才计收益。
      if(m.stat==='会心伤害'&&m.event==='support'){
        if(count('crit'))r.value=m.amount*Math.min(r.count,positive(s.supportBeforeCrit??r.count))
      }else r.value=m.amount
    }
    function utility(m,r){
      if(m.stat==='爆点进度'){
        r.unit='点'
        r.value=m.amount
      }else if(m.stat==='协同'){
        r.unit='点'
        if(m.side==='ally')r.value=m.amount
        else if(Number.isFinite(s.enemyAid)){
          const aid=positive(s.enemyAid)
          bounded('enemyAid',aid,aid*Math.abs(m.amount),x=>{r.value=-x})
        }else r.missing='对手协同'
      }else{
        // 限流与情绪雪崩分别提供一个降幅，不按涉及的资源种类重复计分。
        bounded(m.stat,1,Math.abs(m.amount),x=>{r.value=-x})
      }
    }

    for(const name of activeNames(s.cards)){
      const card=Object.hasOwn(cards,name)?cards[name]:null
      if(card&&!card.trait)continue
      const d=mechanics.describe(card)
      const m=d&&mechanics.evaluate(card,s.logic,s.won===d.strategy)
      if(!m){unknown.push(name);continue}
      const {stat,side,event,op,phase,amount}=m
      const r={name,stat,side,event,op,phase,amount,count:triggers(m,s,s.team[front],count),
        unit:'比例',value:0,axis:null}
      const j=types.indexOf(stat)
      if(j>=0)panel(m,r,j)
      else if(stat==='行动值'||stat==='连携'){r.axis='resource';resource(m,r,name)}
      else if(stat.endsWith('伤害')||stat==='同接'&&side==='enemy'){r.axis='output';damage(m,r)}
      else if(['抗压','抗压上限','同接','同接减伤'].includes(stat)){r.axis='survival';defense(m,r,name)}
      else if(['协同','爆点进度','恢复量','抗压及同接上限'].includes(stat)){r.axis='utility';utility(m,r)}
      else {unknown.push(name);continue}
      rows.push(r)
    }
    for(const {room,total,entries} of shared.values()){
      const factor=Math.min(1,room/total)
      for(const {amount,apply} of entries)apply(amount*factor)
    }
    // 初值均为零。伤害按符合条件的单次倍率、当前同接损失占上限的比例。
    // 生存按抗压上限增幅、队均有效抗压回复比例、同接有效回复比例及减伤。
    // 资源按行动点与队均连携比例，功能按每 100 点协同或进度、敌方降幅。
    // 四项拼点仅回传变化后的面板，门槛与正负影响由调用方比较，不在这里加分。
    for(const r of rows){
      if(!r.axis){
        const targets=r.side==='enemy'?[enemy]:team,j=types.indexOf(r.stat)
        targets.forEach((v,i)=>{v[j]+=r.changes[i]})
        r.value=sum(r.changes)/targets.length
      }
      r.gain=r.side==='enemy'?-r.value:r.value
      totals[r.stat]=(totals[r.stat]||0)+r.gain
      if(r.refill)totals.抗压=(totals.抗压||0)+r.refill/n
      // 每人回复占本人抗压上限的比例，已含首胜补满。供后续技能扣除已用缺口。
      if(r.stat==='抗压'||r.stat==='抗压上限')r.changes.forEach((v,i)=>{guardRecovery[i]+=v})
      if(r.axis){
        r.contribution=r.gain/(r.axis==='utility'&&r.unit==='点'?100:1)+(r.refill||0)/n
        raw[r.axis]+=r.contribution
      }
    }
    const scores=Object.fromEntries(Object.entries(raw).map(([k,x])=>[k,scaled(x)]))
    return {team:team.map(v=>v.map(clean)),enemy:enemy.map(clean),rows,totals,guardRecovery,unknown,raw,...scores}
  }
  return {evaluate}
})()
if(typeof module!=='undefined')module.exports=TraitEffects
