// 角色和风格来自本地配置快照，面板数值由玩家输入。切换机体标签不会重算或丢弃结果。
const Desk=(()=>{
  let active=0, choosing=0, plans=[]
  const roleOf=id=>RoleCatalog.find(c=>c.id===Number(id))
  const styleOf=a=>roleOf(a.roleId)?.styles.find(s=>s.id===a.styleId)
  const current=()=>d.people[active]
  const defaults=()=>({lead:-1,share:40,focus:[],highest:'',scope:'average'})
  const duty=i=>d.strategy.lead===i?'lead':d.people[i].deputy?'deputy':'member'
  const dutyName=i=>({lead:'主手',deputy:'副手',member:'队员'})[duty(i)]
  const label=(a,i)=>a.name||roleOf(a.roleId)?.name||'机体 0'+(i+1)
  function options(el,entries,value){
    el.replaceChildren(...entries.map(([k,t])=>new Option(t,k)))
    el.value=String(value)
  }
  function setRole(a,role,style){
    if(a.roleId!==role.id){
      a.name=role.name
      a.highest=''
      delete a.lockStyle
    }
    a.roleId=role.id
    a.styleId=style.id
    a.focus=[...style.focus]
  }
  // 旧对局中已下架的角色不能作为无名机体参与求解。保留手动录入、尚未绑定角色的机体。
  function restoreRoster(game,snapshot){
    const indexes=new Map(),people=[]
    for(const [i,p] of game.people.entries()){
      if(p.roleId&&!roleOf(p.roleId))continue
      indexes.set(i,people.length)
      people.push(p)
    }
    if(people.length===game.people.length)return false
    game.people=people.length?people:[fresh()]
    if(game.strategy)game.strategy.lead=indexes.get(game.strategy.lead)??-1
    if(Array.isArray(snapshot?.units)){
      for(const u of snapshot.units)u.index=indexes.get(u.index)??null
    }
    // 包含替补的手填总值属于原阵容，不能直接沿用。人数由 updateCount 按芯盒规则重算。
    delete game.teamSense
    return true
  }
  function sample(game){
    game.mode='team'
    game.scoringVersion=2
    game.strategy={...defaults(),lead:0,focus:['会心','闪避']}
    const role=RoleCatalog[0]
    setRole(game.people[0],role,role.styles[0])
    game.people[0].weight=2
    // 用通用芯盒避免固定星数攻防加成掩盖分配差异。面板数值仅作演示。
    const partner=RoleCatalog.find(c=>c.name==='扇宝')
    if(partner){
      game.box='通用'
      game.budget=0
      game.count=2
      game.people[0].base=[60,70,120,95]
      const mate={...fresh(),base:[42,117,58,90],logic:321,will:510,sense:308,attack:49,pressure:650,weight:1}
      setRole(mate,partner,partner.styles[0])
      game.people.push(mate)
    }
  }
  function setActive(i){
    active=i
    render()
    sync()
  }
  function append(){
    if(d.count===d.people.length&&d.count<MAX_LINEUP&&!data.boxes[d.box].fixedCount)d.count++
    d.people.push({...fresh(),weight:1})
  }
  function pick(index){
    choosing=index
    $('roleSearch').value=''
    filterRoles()
    $('rolePicker').showModal()
    $('roleSearch').focus()
  }
  function filterRoles(){
    const list=$('roleList'),query=$('roleSearch').value.trim().toLowerCase()
    list.replaceChildren()
    for(const role of RoleCatalog){
      const styles=role.styles.map(s=>s.name).join(' / ')
      if(![role.name,role.body,styles].join(' ').toLowerCase().includes(query))continue
      const b=document.createElement('button')
      b.disabled=d.people.some((a,i)=>a.roleId===role.id&&i!==choosing)
      b.innerHTML='<i></i><strong></strong><span></span><small></small>'
      b.querySelector('i').textContent=role.name[0]
      b.querySelector('strong').textContent=role.name
      b.querySelector('span').textContent=b.disabled?'已在队中':role.body
      b.querySelector('small').textContent=styles
      b.onclick=()=>{
        if(choosing===d.people.length)append()
        active=choosing
        if(current().roleId!==role.id)setRole(current(),role,role.styles[0])
        $('rolePicker').close()
        form()
      }
      list.append(b)
    }
    if(!list.children.length)list.textContent='没有匹配的角色，请更换关键词。'
  }
  function styleOptions(el,role,styleId){
    const styles=role?.styles||[]
    options(el,styles.length?styles.map(s=>[s.id,s.name]):[['','待选择']],styleId??styles[0]?.id??'')
    el.disabled=styles.length===0
  }
  function scanPicker(index,match){
    const a=d.people[index],role=$('unitRole'),style=$('unitStyle'),alias=$('unitName')
    const available=RoleCatalog.filter(c=>!d.people.some((p,i)=>i!==index&&p.roleId===c.id))
    const id=a?.roleId??available.find(c=>c.name===match)?.id??''
    options(role,[['','选择角色'],...available.map(c=>[c.id,c.name+' · '+c.body])],id)
    role.onchange=()=>{
      const c=roleOf(role.value),saved=c?.id===a?.roleId
      styleOptions(style,c,saved?a?.styleId:undefined)
      alias.value=saved&&a?.name!==c?.name?a?.name||'':''
    }
    role.onchange()
  }
  function importStats(index,stats){
    const role=roleOf($('unitRole').value),style=role.styles.find(s=>s.id===Number($('unitStyle').value))
    if(index===d.people.length)append()
    active=index
    const a=current()
    if(a.roleId!==role.id||a.styleId!==style.id)setRole(a,role,style)
    Object.assign(a,stats,{name:$('unitName').value.trim()||role.name})
    return a.name
  }
  function picks(id,source){
    const root=$(id)
    root.replaceChildren()
    names.forEach((t,i)=>{
      const b=document.createElement('button')
      b.className='t'+i
      b.textContent=t
      b.setAttribute('aria-pressed',source.focus.includes(t))
      b.onclick=()=>{
        source.focus=source.focus.includes(t)?source.focus.filter(n=>n!==t):[...source.focus,t]
        b.setAttribute('aria-pressed',source.focus.includes(t))
        changed()
      }
      root.append(b)
    })
  }
  function fields(obj,keys,labels){
    const row=document.createElement('div')
    row.className='fields'
    keys.forEach((k,j)=>{
      const field=document.createElement('label'),input=document.createElement('input')
      field.textContent=labels[j]
      Object.assign(input,{type:'number',min:0,max:9999,value:obj[k],required:true})
      input.oninput=()=>{obj[k]=Number(input.value);changed()}
      input.onfocus=()=>input.select()
      field.append(input)
      row.append(field)
    })
    $('people').append(row)
  }
  function facts(){
    const a=current(),s=styleOf(a)
    $('styleFacts').hidden=!s
    if(!s)return
    $('styleFacts').querySelector('summary').textContent=[s.post,s.position,'推荐 '+(s.focus.join('、')||'自由')].filter(Boolean).join(' · ')
    const summary=document.createElement('p')
    summary.textContent=[s.passive&&'初始被动 '+s.passive,s.skill&&'核心招式 '+s.skill].filter(Boolean).join(' · ')
    const next=document.createElement('p')
    next.textContent=Experiment.source()+' · '+(Experiment.enabled()?'按意志和风格试算可用技能':'开启智能配队可比较技能收益')
    const stages=document.createElement('div')
    for(const [will,name] of Experiment.unlocks(a,s)){
      const tag=document.createElement('span')
      tag.classList.toggle('reached',will<=a.will)
      tag.textContent=will+' '+name
      stages.append(tag)
    }
    $('techniques').replaceChildren(summary,next,stages)
  }
  function render(){
    active=Math.min(d.people.length-1,active)
    d.strategy??={...defaults(),lead:-1}
    const policy=d.strategy
    d.people.forEach((p,i)=>{
      p.weight??=policy.lead===i?2:1
      p.focus??=[...(styleOf(p)?.focus||[])]
    })
    const a=current(),role=roleOf(a.roleId)
    $('rosterCount').textContent=d.people.length+' / '+MAX_ROSTER
    $('addUnit').disabled=d.people.length>=MAX_ROSTER
    $('removeUnit').hidden=d.people.length===1
    $('chooseRole').replaceChildren()
    const name=document.createElement('strong'),body=document.createElement('span')
    name.textContent=role?.name||'选择角色'
    body.textContent=role?role.body+' · 更换':'关联战斗风格'
    $('chooseRole').append(name,body)
    styleOptions($('styleChoice'),role,a.styleId)
    $('people').replaceChildren()
    fields(a,['logic','will','sense','attack','pressure'],['逻辑','意志','感知','攻击','抗压'])
    fields(a.base,[0,1,2,3],names)
    $('restoreFocus').disabled=!styleOf(a)
    picks('personFocus',a)
    picks('globalFocus',policy)
    $('personHighest').value=a.highest
    $('duty').value=duty(active)
    $('weight').value=a.weight
    $('globalHighest').value=policy.highest
    $('scope').value=policy.scope||'peak'
    $('share').value=policy.share
    options($('lead'),[[-1,'不指定'],...d.people.map((p,i)=>[i,label(p,i)])],policy.lead)
  }
  function sync(){
    const team=d.mode==='team',policy=d.strategy
    const smart=Experiment.enabled()
    $('smartEnabled').checked=smart
    $('smartOptions').textContent=smart?Experiment.opponentLabel()+' →':'对手与试算设置 →'
    $('lockStyleRow').hidden=!smart||!styleOf(current())
    $('lockStyle').checked=!!current().lockStyle
    for(const id of ['personal','teamPolicy'])$(id).hidden=!team
    $('scopeTitle').textContent=team?'全队优先属性':'全队最高项口径'
    $('weightGroup').hidden=!team&&!(policy.highest&&policy.scope==='average')
    $('dutyHint').textContent=smart?(policy.lead>=0?'主手必上阵。':Experiment.noLead()?'主手保持留空。':'按方案推荐主手。')+
      '副手可留空，已指定副手不改派为主手。':
      (policy.lead<0?'未指定主手，输出看队均攻击。':'主手必上阵，输出看主手攻击。')+
      (d.people.some(p=>p.deputy)?'同攻时优先上阵副手的攻击合计。':'副手可不选。')
    $('unitTabs').replaceChildren()
    const fixed=data.boxes[d.box].fixedCount
    $('rosterHint').hidden=(d.count||MAX_LINEUP)>=d.people.length
    $('rosterHint').textContent=(fixed?d.box+' 仅可上阵 ':d.count?'当前上阵 ':'自动选择，最多上阵 ')+(d.count||MAX_LINEUP)+' 台。'+
      (policy.lead>=0?'主手必上阵。':'按计算目标从候选中选择。')
    d.people.forEach((p,i)=>{
      const b=document.createElement('button'),text=document.createElement('strong'),tag=document.createElement('span')
      text.textContent=label(p,i)
      tag.textContent=dutyName(i)+($('weightGroup').hidden?'':' ×'+p.weight)
      b.dataset.duty=duty(i)
      b.setAttribute('aria-pressed',i===active)
      b.onclick=()=>setActive(i)
      b.append(text,tag)
      $('unitTabs').append(b)
    })
    facts()
    $('personalPct').textContent='个人加权 '+(100-policy.share)+'%'
    $('groupPct').textContent='全队偏好 '+policy.share+'%'
    $('share').style.setProperty('--share',policy.share+'%')
    $('explain').textContent=(team?'优先属性可多选，按双倍计入均值。全队最高项按'+(policy.scope==='average'?'上阵成员加权均值':'各项峰值')+'比较。'+
      '偏好分相同时先看总星，再选激活特性种类更多的摆法，最后选解锁更少的。':desc[d.mode]||'')+
      (smart?'智能配队将当前目标纳入均衡评分，同时比较技能和特性。':'')
    $('enableTeam').hidden=team
  }
  function supply(market){
    $('holdings').hidden=market
    $('market').hidden=!market
    $('stockTab').setAttribute('aria-pressed',!market)
    $('marketTab').setAttribute('aria-pressed',market)
  }
  function init(){
    const wide=matchMedia('(min-width:1041px)')
    function placeReport(){
      if(wide.matches)document.querySelector('.inventory').prepend($('report'))
      else document.querySelector('.center').append($('report'))
    }
    placeReport()
    wide.addEventListener('change',placeReport)
    $('roleSearch').oninput=filterRoles
    $('closeRole').onclick=()=>$('rolePicker').close()
    $('chooseRole').onclick=()=>pick(active)
    $('lockStyle').onchange=()=>{current().lockStyle=$('lockStyle').checked;changed()}
    $('addUnit').onclick=()=>{
      const blank=d.people.findIndex(a=>!a.roleId&&!a.name)
      pick(blank<0?d.people.length:blank)
    }
    $('removeUnit').onclick=()=>{
      if(!confirm('移除「'+label(current(),active)+'」及其面板数据？'))return
      d.people.splice(active,1)
      if(d.strategy.lead===active)d.strategy.lead=-1
      else if(d.strategy.lead>active)d.strategy.lead--
      d.count=Math.min(d.count,d.people.length)
      form()
    }
    $('styleChoice').onchange=()=>{
      const a=current(),role=roleOf(a.roleId)
      setRole(a,role,role.styles.find(s=>s.id===Number($('styleChoice').value)))
      render();changed()
    }
    $('restoreFocus').onclick=()=>{
      current().focus=[...styleOf(current()).focus]
      picks('personFocus',current());changed()
    }
    for(const id of ['personHighest','globalHighest']){
      options($(id),[['','无限制'],...names.map(t=>[t,t+'严格最高'])],'')
      $(id).onchange=()=>{
        const target=id==='personHighest'?current():d.strategy
        target.highest=$(id).value
        changed()
      }
    }
    options($('weight'),Array.from({length:10},(_,i)=>[i+1,'× '+(i+1)]),1)
    $('weight').onchange=()=>{current().weight=Number($('weight').value);current().manualWeight=true;changed()}
    function assignLead(next){
      const old=d.people[d.strategy.lead],lead=d.people[next]
      if(old&&!old.manualWeight&&old.weight===2)old.weight=1
      if(lead){
        delete lead.deputy
        if(!lead.manualWeight&&lead.weight===1)lead.weight=2
      }
      d.strategy.lead=next
    }
    $('lead').onchange=()=>{assignLead(Number($('lead').value));render();changed()}
    $('duty').onchange=()=>{
      const role=$('duty').value
      if(role==='lead')assignLead(active)
      else{
        if(active===d.strategy.lead)assignLead(-1)
        current().deputy=role==='deputy'
      }
      render();changed()
    }
    $('share').oninput=()=>{d.strategy.share=Number($('share').value);changed()}
    $('scope').onchange=()=>{d.strategy.scope=$('scope').value;changed()}
    $('enableTeam').onclick=()=>{$('mode').value='team';$('mode').dispatchEvent(new Event('input'))}
    $('rulesButton').onclick=()=>{
      $('setupInfo').hidden=!$('setupInfo').hidden
      $('rulesButton').setAttribute('aria-expanded',!$('setupInfo').hidden)
    }
    $('stockTab').onclick=()=>supply(false)
    $('marketTab').onclick=()=>supply(true)
  }
  function format(n){
    return d.mode==='team'?(n/100).toFixed(2):d.mode==='mix'?n.toFixed(2):String(n)
  }
  function stats(plan){
    if((d.mode!=='team'&&!d.strategy.highest)||d.strategy.scope!=='average')return plan.best
    const weights=plan.people.map(a=>d.people[a.index].weight)
    const total=weights.reduce((a,b)=>a+b,0)
    return names.map((_,i)=>Number((plan.people.reduce((n,a,j)=>n+a.values[i]*weights[j],0)/total).toFixed(2)))
  }
  const panelValue=n=>String(Number(n.toFixed(3)))
  const planLabel={
    team:'全队综合',mix:'综合评分',star:'芯盒总星',sum:'四项合计',top3:'最高三项',min:'最弱项'
  }
  function directionName(kind){
    if(plans[0]?.rank)return LineupRank.titles[kind]
    if(kind==='experiment')return '实验建议'
    if(kind==='overall')return planLabel[d.mode]
    if(kind==='output')return d.strategy.lead<0?'全队输出':'主手输出'
    return '生存优先'
  }
  function compare(){
    if(!plans.length)return
    const list=document.createElement('div'),head=document.createElement('div')
    list.className='comparison'
    const smart=!!plans[0].rank
    const headers=smart?['推荐方向','均衡分','输出分','生存分']:['方向',d.mode==='team'?'偏好分':planLabel[d.mode],
      d.strategy.lead<0?'队均攻击':'主手攻击','平均抗压']
    const deputies=!smart&&d.people.some(a=>a.deputy)
    if(deputies){headers.push('副手攻击');list.classList.add('withDeputy')}
    for(const t of headers){
      const text=document.createElement('span')
      text.textContent=t;head.append(text)
    }
    list.append(head)
    const rows=plans.map(p=>smart?LineupRank.axes.map(k=>p.rank.scores[k]):[p.values[d.mode],p.attackTarget??p.metrics.attack/1000,p.metrics.pressure/1000,
      ...(deputies?[p.deputyAttack??0]:[])])
    plans.forEach((plan,i)=>{
      const line=document.createElement('button'),title=document.createElement('span')
      const kind=plan.directions?.[0]||'overall'
      title.textContent=directionName(kind)
      line.append(title)
      line.dataset.kind=kind
      line.setAttribute('aria-pressed',plan===r)
      line.onclick=()=>$('plans').children[i].click()
      rows[i].forEach((value,j)=>{
        const text=document.createElement('span')
        text.textContent=smart?value.toFixed(2):j===0?format(value):panelValue(value)
        if(rows.length>1&&value===Math.max(...rows.map(row=>row[j]))&&rows.some(row=>row[j]<value))
          text.className='bestMetric'
        line.append(text)
      })
      list.append(line)
    })
    const note=document.createElement('p')
    note.className='metricNote'
    note.textContent=smart?(plans[0].rank.cases.length>1?'21 种场景综合评分':'指定对手单场评分')+'，按列比较同一方向。评分不代表实战伤害或胜率。':'输出看攻击，生存看队均抗压。'+
      (deputies?'攻击相同时优先副手攻击合计更高的候选。':'')+'未模拟实战技能。'
    const details=document.createElement('details')
    details.className='statBreakdown'
    const summary=document.createElement('summary')
    summary.textContent='对比各方案拼点、特性与解锁'
    details.append(summary)
    for(const p of plans){
      const text=document.createElement('p')
      text.textContent=directionName(p.directions?.[0]||'overall')+' · '+
        names.map((t,i)=>t+' '+stats(p)[i]).join(' / ')+' · 特性 '+new Set(p.traits).size+' 种 · 解锁 '+p.unlock.length+' 格'
      details.append(text)
    }
    const box=$('report').querySelector('.stats')
    box.before(list,note)
    if(plans.length>1)box.after(details)
  }
  function results(root){
    plans=[root,...(root.alternatives||[])]
    r=Experiment.advise(plans)||root
    $('planPanel').hidden=false
    $('plans').replaceChildren()
    const combined=plans.filter(p=>p.directions?.length>1)
    $('planNote').textContent=combined.map(p=>'本次搜索中，'+p.directions.map(directionName).join('、')+'推荐同一套摆法。').join('')
    plans.forEach((plan,i)=>{
      const button=document.createElement('button'),kind=plan.directions?.[0]||'overall'
      button.dataset.kind=kind
      button.innerHTML='<span></span><strong></strong><small></small>'
      button.querySelector('span').textContent=directionName(kind)
      button.querySelector('strong').textContent=plan.total+' ★'
      const metric=plan.rank?(kind==='experiment'?'外部权重':plan.rank.scores[kind].toFixed(2)+' 分')+
        (plan.rank.lead<0?' · 无主手':' · '+label(d.people[plan.rank.lead],plan.rank.lead)):
        kind==='output'?'攻击 '+panelValue(plan.attackTarget):
        kind==='survival'?'平均抗压 '+panelValue(plan.metrics.pressure/1000):
        d.mode==='star'?'解锁 '+plan.unlock.length+' 格':
        (d.mode==='team'?'偏好分 ':'目标值 ')+format(plan.values[d.mode])
      button.querySelector('small').textContent=metric
      button.setAttribute('aria-pressed',plan===r)
      button.onclick=()=>{
        for(const b of $('plans').children)b.setAttribute('aria-pressed',b===button)
        r=plan;report()
      }
      $('plans').append(button)
    })
  }
  return {init,render,sync,results,stats,compare,format,dutyName,defaults,sample,restoreRoster,scanPicker,importStats,supply,get active(){return active}}
})()
