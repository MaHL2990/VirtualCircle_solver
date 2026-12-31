// 三人组队发现。枚举名单、风格和站位，再为每份名单入围的站位试算特殊格特性组合。
const TrioSearch=(()=>{
  const node=typeof module!=='undefined'
  const syn=node?require('./synergy'):Synergy
  const rank=node?require('./lineup-rank'):LineupRank
  const mechanics=node?require('./card-mechanics'):CardMechanics
  const links=node?require('./trio-links'):TrioLinks
  const boxes=node?require('./trio-boxes'):TrioBoxes
  const defaults={pool:'all',locks:[],will:630,base:400,logic:720,sense:1200,stars:120,owned:false}
  const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]
  const events=['break','block','crit','dodge']
  const sum=xs=>xs.reduce((a,b)=>a+b,0)
  const round=n=>Math.round(100*n)/100
  const clip=n=>Math.max(0,Math.min(1,n))
  const desc=(a,b)=>b.score-a.score

  function roster({catalog,file,game},o){
    const desk=o.pool==='desk',locks=new Map(o.locks.map(l=>[l.role,l]))
    if(locks.size!==o.locks.length||locks.size>3)throw Error('请指定至多三名不同角色。')
    const leaders=new Set(o.locks.filter(l=>l.lead).map(l=>l.role))
    const players=new Map()
    if(desk){
      for(const p of game.people)if(p.roleId)players.set(p.roleId,p)
      const fixed=game.strategy?.lead
      if(fixed>=0){
        const leader=game.people[fixed]?.roleId
        if(!leader)throw Error('请先绑定工作台主手的角色。')
        leaders.add(leader)
        if(!locks.has(leader))locks.set(leader,{role:leader})
      }
    }
    if(leaders.size>1)throw Error('只能有一名主手，请检查工作台和搜索条件。')
    const pool=[]
    for(const role of catalog){
      const player=players.get(role.id)
      if(desk&&!player)continue
      const lock=locks.get(role.id)
      const styles=[]
      for(const s of role.styles){
        if(lock?.style&&lock.style!==s.id||player?.lockStyle&&player.styleId!==s.id)continue
        const entry=file.entries.find(e=>e.role===role.id&&e.style===s.id)
        if(!entry)continue
        const will=player?.will??o.will,values=player?[...player.base]:Array(4).fill(o.base)
        styles.push({role:role.id,name:role.name,style:s.id,styleName:s.name,position:s.position,
          deputy:!!player?.deputy,focus:s.focus,post:s.post,entry,skills:syn.skills(entry,will),will,values})
      }
      if(styles.length)pool.push(styles)
    }
    if(pool.length<3)throw Error('至少需要三名不同角色，请检查角色和风格限制。')
    return {pool,required:[...locks.keys()],leader:[...leaders][0]}
  }

  // 跨角色效应按无向角色对汇总。相同两人间的多条证据递减，不按技能节点总数打分。
  function cooperation(evidence,mana=1){
    const pairs=[[],[],[]]
    for(const l of evidence.links)pairs[l.from+l.to-1].push(l.weight*(l.family===8003?mana:1))
    const power=pairs.map(ws=>{
      ws.sort((a,b)=>b-a)
      return (ws[0]||0)+.45*(ws[1]||0)+.2*(ws[2]||0)
    })
    const connected=power.filter(x=>x>0).length
    return .8*clip(sum(power)/11)+.2*clip(connected/2)
  }
  function formation(team){
    const evidence=links.analyze(team),synergy=cooperation(evidence)
    const position=team.filter((t,i)=>t.position.includes((i+1)+'号位')).length
    const fixed=56*synergy+4*position
    return {team,...evidence,fixed,position,synergies:round(synergy*100)}
  }

  // 这里只检查能根据四维算清的条件。其他触发条件仍须另外满足。
  function checks(row,scenarios){
    const {team}=row
    const entries=team.map(t=>t.skills)
    const opening=syn.apply(team,scenarios[0].enemy,[],entries)
    const tests=entries.flatMap((gs,i)=>gs.flatMap(g=>{
      const id=g.skill-990000000
      // 主战不能给自己提供后台援护，前排自身的追击协助也不预支。
      if(!i&&[3023,3027,4023,6003,6007,6017,7003,7007,7013,8007,10023].includes(id))return []
      if(i&&[4007,4013,8003].includes(id))return []
      const test=syn.gate(g,opening,i)
      return test?[{i,g,condition:test.label}]:[]
    }))
    const mana=tests.findIndex(({g})=>g.skill===990008003)
    const cache=new Map()
    function measure(selected){
      const panel=selected.filter(c=>c.panel)
      const key=panel.map(c=>c.name).sort().join('\u0000')
      if(cache.has(key))return cache.get(key)
      const values=tests.map(()=>0)
      if(tests.length)for(const s of scenarios){
        const state=syn.apply(team,s.enemy,panel,entries)
        tests.forEach(({i,g},j)=>{
          const t=syn.gate(g,state,i)
          values[j]+=t.rank==null?Number(t.pass):t.rank/2
        })
      }
      const total=sum(values)/scenarios.length
      const synergy=cooperation(row,mana<0?1:values[mana]/scenarios.length)
      const result={coverage:tests.length?total/tests.length:0,synergy,
        points:56*synergy+4*row.position+14*(total+1)/(tests.length+2),values:values.map(x=>x/scenarios.length)}
      cache.set(key,result)
      return result
    }
    const baseline=measure([])
    function report(after){
      return tests.map(({i,g,condition},j)=>({name:team[i].name,skill:g.name,condition,
        before:baseline.values[j],after:after.values[j]}))
    }
    return {measure,baseline,report}
  }

  function library({cards,variants={},game},o){
    const stock=new Map()
    if(o.owned)for(const [code,[qty]] of Object.entries(game.stock||{})){
      const v=variants[code]
      if(qty&&v)stock.set(v.name,true)
    }
    const available=[]
    for(const [name,c] of Object.entries(cards)){
      if(!c.trait||o.owned&&!stock.has(name))continue
      const m=mechanics.evaluate(c,o.logic)
      const preview=mechanics.preview(c,o.logic)
      if(!m||!preview)continue
      const kind=syn.types[events.indexOf(c.kindId||c.kind)]||c.kind
      const card={...c,name,kind,maxBase:variants[name+'@9']?.base??c.maxBase}
      const panel=m.event==='start'&&m.op==='ratio'&&syn.types.includes(m.stat)
      available.push({...m,card,name,panel,ratio:m.amount,label:preview.effect+' '+preview.normal})
    }
    // 本机 JSON 和静态构建的键顺序可能不同，统一同分时的顺序。
    return available.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  }

  // 用已解锁技能的需求匹配特性。强度只在同类机制的参考尺度内比较。
  function affinity({team,needs}){
    const demand=new Map()
    for(const n of needs){
      if(!demand.has(n.event))demand.set(n.event,[])
      demand.get(n.event).push(n)
    }
    for(const ns of demand.values())ns.sort((a,b)=>b.weight-a.weight)
    const strength=k=>{
      const ns=demand.get(k)
      if(ns)return Math.min(1,.27*ns[0].weight+.13*(ns.length-1)+.06)
      const kind=syn.types[events.indexOf(k)]
      if(kind&&team.some(t=>t.focus.includes(kind)))return .38
      return k==='attack'?.45:0
    }
    return card=>{
      const {event,stat,op,side}=card,amount=Math.abs(card.amount)
      const axis=syn.types.indexOf(stat),ally=side==='ally'
      let key=event,group=stat,value=0,recipient
      const trigger=Math.max(...(card.events||[event]).map(strength))
      if(axis>=0){
        key=ally?events[axis]:stat==='格挡'?'crit':'break'
        const scale=op==='ratio'?(ally?.06:.12):400
        const uptime=card.panel?1:event==='round'?(card.reset?.46:.62):.62*trigger
        value=strength(key)*uptime*(.42+.58*clip(amount/scale))
        group='四维'+key
      }else if(stat==='连携'||stat==='协同'&&ally){
        key='support'
        const uptime=event==='round'||event==='start'?1:trigger
        const targets=(demand.get(key)||[]).filter(n=>card.position?n.unit===card.position-1:n.unit>0)
        recipient=targets[0]
        const fit=recipient?clip(.27*recipient.weight+.06+.13*(targets.length-1)):0
        value=fit*uptime*(stat==='协同'?.8*clip(amount/15):
          card.position?clip(amount/.12):clip(amount*targets.length/.09))
        group='连携'
      }else if(stat==='行动值'&&ally){
        const gain=Math.min(amount,card.cap??Infinity)
        value=trigger*(.45+.55*strength('pp'))*clip(gain/.25)
        group='行动'
      }else if(stat.endsWith('伤害')){
        const available=event==='support'&&stat==='会心伤害'?strength('crit'):1
        value=trigger*available*(card.condition?.45:1)*clip(amount/(event==='support'?.3:.15))
      }else if(ally&&['抗压上限','抗压','同接减伤'].includes(stat)){
        key=stat==='同接减伤'?'hp':'guard'
        value=strength(key)*(event==='block'?trigger:.82)*clip(amount/(event==='block'?.04:key==='hp'?.1:.16))
        group=key
      }
      if(!amount)value=0
      const why=(recipient||demand.get(key)?.[0])?.reason
      const reason=card.label+(why?'。'+why:value?'。匹配队伍的四维侧重':'')
      return {...card,value,group,reason}
    }
  }

  function equip(row,available){
    const {measure,report}=row.checks
    // 不改变任何技能门槛、也不匹配任何需求的卡与空位等价。
    const deck=available.map(affinity(row)).filter(c=>c.value>0||c.panel)
      .sort((a,b)=>b.value-a.value)
    function points(chosen){
      // 同一类第二、第三张仅取 1/3，始终让最强的一张吃满。
      let n=0
      for(let i=0;i<chosen.length;i++){
        const c=chosen[i]
        let repeated=false
        for(let j=0;j<i;j++)if(chosen[j].group===c.group)repeated=true
        n+=repeated?c.value/3:c.value
      }
      return measure(chosen).points+6*n
    }
    function choose(pool){
      let selected=[],score=points(selected)
      function consider(xs){
        const n=points(xs)
        if(n>score+1e-8||Math.abs(n-score)<1e-8&&xs.length<selected.length){
          selected=xs
          score=n
        }
      }
      for(let i=0;i<pool.length;i++){
        consider([pool[i]])
        for(let j=i+1;j<pool.length;j++){
          consider([pool[i],pool[j]])
          for(let k=j+1;k<pool.length;k++)consider([pool[i],pool[j],pool[k]])
        }
      }
      return {selected,score}
    }
    const {selected,score}=choose(deck),final=measure(selected),gates=report(final)
    function importance(c){
      const others=selected.filter(x=>x!==c)
      const without=measure(others),delta=round(score-points(others))
      let best=-Infinity,substitute=''
      for(const alt of deck){
        if(selected.includes(alt))continue
        const n=points([...others,alt].sort((a,b)=>b.value-a.value))
        if(n>best){best=n;substitute=alt.name}
      }
      // 弱于空位的替代不必放。没有替代样本不能据此声称不可或缺。
      if(best<=points(others)+1e-8)substitute=''
      const gap=substitute?round(score-best):null
      const rebuilt=choose(deck.filter(x=>x!==c))
      const rebuildGap=round(score-rebuilt.score),replacements=rebuilt.selected.map(x=>x.name)
      const level=delta>=4&&substitute&&rebuildGap>=1.5?'核心':delta>=2&&rebuildGap>=.5?'重要':'可替换'
      const changes=gates.flatMap((g,j)=>{
        const diff=round(100*(g.after-without.values[j]))
        return diff?[g.name+'「'+g.skill+'」覆盖'+(diff>0?'+':'')+diff+' 个百分点']:[]
      })
      const reason=c.reason+(changes.length?'。'+changes.join('，'):'')
      return {name:c.name,kind:c.card.kind,level,delta,substitute,gap,reason,rebuildGap,replacements}
    }
    // 仅为要展示的阵容重复搜索缺卡时的最优组合。
    let details
    const explain=()=>details??=selected.map(importance).sort((a,b)=>b.rebuildGap-a.rebuildGap||b.delta-a.delta)
    const active=row.links.filter(l=>l.family!==8003||gates.some(g=>g.skill===l.skill&&g.after>0))
    const risks=active.length===row.links.length?row.risks:
      [...row.risks,'当前开场面板下，格挡没有超过对手破招，未计入圣衣闪耀的连携补给。']
    return {...row,score:round(score),synergies:round(100*final.synergy),coverage:final.coverage,
      links:active,tags:[...new Set(active.map(l=>l.tag))],risks,gates,explain,
      selected:selected.map(c=>c.card)}
  }

  function search(input,progress=()=>{}){
    const o={...defaults,...input.options}
    for(const [k,min,max] of [['will',0,3000],['logic',0,30000],['sense',0,30000],['base',0,9999],['stars',9,999]]){
      if(!Number.isInteger(o[k])||o[k]<min||o[k]>max)throw Error('请核对组队试算参数的范围。')
    }
    const {pool,required,leader}=roster(input,o)
    const reference=o.pool==='desk'?input.game:{people:[{base:Array(4).fill(o.base)}]}
    const scenarios=rank.scenarios(reference,input.trial,input.catalog)
    const available=library(input,o)
    const stats={teams:0,styles:0,orders:0,scenarios:scenarios.length,cards:available.length,finalists:0}
    const groups=[]
    progress(0)
    // 先按联动和站位确定每种风格组合的起始队列，再检查该队列可用的技能分支。
    for(let a=0;a<pool.length;a++){
      for(let b=a+1;b<pool.length;b++)for(let c=b+1;c<pool.length;c++){
        if(!required.every(id=>[a,b,c].some(i=>pool[i][0].role===id)))continue
        const group=[]
        for(const x of pool[a])for(const y of pool[b])for(const z of pool[c]){
          const members=[x,y,z]
          let best
          for(const order of orders){
            const team=order.map(i=>members[i])
            if(leader&&team[0].role!==leader||team[0].deputy)continue
            if(team[2].deputy&&!team[1].deputy)continue
            const row=formation(team)
            stats.orders++
            if(!best||row.fixed>best.fixed)best=row
          }
          if(!best)continue
          stats.styles++
          best.checks=checks(best,scenarios)
          best.score=best.checks.baseline.points
          group.push(best)
        }
        if(group.length)groups.push(group.sort(desc))
      }
      progress(Math.floor(55*(a+1)/pool.length))
    }
    stats.teams=groups.length
    if(!groups.length)throw Error('没有符合条件的三人队伍，请检查角色、风格和主副手限制。')
    const results=[],finalists=[]
    groups.forEach((group,i)=>{
      // 每组名单保留两种不同风格配置进入配卡比较，最后只展示得分最高的一种。
      const candidates=group.slice(0,2)
      stats.finalists+=candidates.length
      const rated=candidates.map(r=>equip(r,available)).sort(desc)
      finalists.push(...rated)
      results.push(rated[0])
      if(i%5===0)progress(55+Math.floor(41*(i+1)/groups.length))
    })
    // 总榜按名单去重。机制榜优先保留有中强证据的不同联动，每个类别只选一次。
    function present(r,mechanism=''){
      const {team,links,risks,tags,score,coverage,synergies,gates,needs,position}=r
      const cards=r.explain()
      const chips=boxes.rank({team,cards:r.selected,logic:o.logic,sense:o.sense,stars:o.stars,needs,boxes:input.boxes})
      return {team:team.map(({role,style,name,styleName,focus,will,values})=>({role,style,name,styleName,focus,will,values})),
        mechanism,score,synergies,coverage,position,links,risks,tags,gates,cards,boxes:chips}
    }
    const top=results.sort(desc).slice(0,12).map(r=>present(r))
    const examples=new Map()
    for(const r of finalists.sort(desc)){
      const mechanism=r.links.find(l=>l.weight>=2&&!examples.has(l.tag))?.tag
      if(mechanism)examples.set(mechanism,present(r,mechanism))
      if(examples.size>=12)break
    }
    const rows=examples.size>1?[...examples.values()]:top
    const notes=[
      '配合评分由跨人联动 56 分、建议站位 12 分、四维门槛 14 分和特性适配 18 分组成。分值用于筛选思路，不能解读为胜率。',
      '每种风格组合取联动与站位最好的排法，每组名单最多保留两种风格配置试卡，共 '+stats.finalists+' 套。按机制查看时，从高分起为各类中强联动选择代表。总分榜按名单去重，显示前 12 套。',
      '覆盖率只统计开场四维可判断的技能分支。两档条件按半档或满档计算，并列最高按各技能的比较符处理。触发次数、临时叠层和专属资源仍受对局影响。',
      '按常态比较至多三张不同的特殊格特性。移除后损失达到 4 分、有可用替代、禁用该卡重新配卡仍损失至少 1.5 分，才标为核心。仅限本次卡库与试算条件。',
      '芯盒单列比较，按 6×6 全开盘与满级卡估计。仅持有筛选只限制卡名。整盘总星为输入假设，未核算整盘库存、预算和卡牌自身摆放联动。'
    ]
    progress(100)
    return {stats,rows,top,notes,scenarios}
  }
  return {search,defaults}
})()
if(typeof module!=='undefined')module.exports=TrioSearch
