// 以独立副本试算，固定项只约束本次三人搜索，不向工作台回写。
const TrioView=(()=>{
  const $=id=>document.getElementById(id)
  const slots=[0,1,2]
  const assumptions=[
    ['will','每人意志',630,0,3000],['base','每项四维',400,0,9999],
    ['logic','全队逻辑',720,0,30000],['sense','全队感知',1200,0,30000],
    ['stars','芯盒总星',120,9,999],
  ]
  const empty=()=>({role:0,style:0,lead:false})
  const fmt=x=>Number(x.toFixed(2)).toLocaleString('zh-CN')
  const pct=x=>Number((x*100).toFixed(1))+'%'
  const fieldId=k=>'trio'+k[0].toUpperCase()+k.slice(1)
  const desk=()=>$('trioPool').value==='desk'
  let input,locks,people,roster,required,worker,result,query
  function node(tag,text,cls){
    const n=document.createElement(tag)
    if(text!=null)n.textContent=text
    if(cls)n.className=cls
    return n
  }
  function group(cls,...children){
    const n=node('div',null,cls)
    n.append(...children)
    return n
  }
  function button(text,fn){
    const b=node('button',text)
    b.onclick=fn
    return b
  }
  function block(title,info){
    const n=node('section')
    n.append(node('h2',title))
    if(info)n.append(node('p',info))
    return n
  }
  function details(title,lines){
    const box=node('details')
    box.append(node('summary',title),...lines.map(t=>node('p',t)))
    return box
  }
  function select(id,title,items,value,update){
    const el=node('select')
    el.id=id
    el.setAttribute('aria-label',title)
    for(const [key,text] of items)el.add(new Option(text,key))
    el.value=String(value)
    el.onchange=()=>{update(Number(el.value));clear();lockControls()}
    return el
  }
  function lockControls(){
    const rows=slots.map(i=>{
      const lock=locks[i]
      const unit=roster.find(r=>r.id===lock.role)
      const who=people.get(lock.role)
      const choices=roster.filter(r=>!locks.some((l,k)=>i!==k&&l.role===r.id))
      const role=select('trioRole'+i,'指定角色 '+(i+1),[[0,'自动补位'],...choices.map(r=>[r.id,r.name])],lock.role,id=>{
        const keep=id&&lock.lead&&!people.get(id)?.deputy
        locks[i]={role:id,style:0,lead:!!keep}
      })
      role.disabled=!!required&&lock.role===required
      if(who?.lockStyle)lock.style=who.styleId
      const options=unit?.styles.map(s=>[s.id,s.name])||[]
      const style=select('trioStyle'+i,'指定风格 '+(i+1),[[0,'不限风格'],...options],lock.style,v=>{lock.style=v})
      style.disabled=!unit||!!who?.lockStyle
      const box=node('input')
      Object.assign(box,{id:'trioLead'+i,type:'checkbox',checked:lock.lead,disabled:!unit||!!required||!!who?.deputy})
      box.onchange=()=>{
        locks.forEach((other,k)=>{other.lead=box.checked&&i===k})
        clear();lockControls()
      }
      const lead=node('label',null,'trioCheck')
      if(who?.deputy)lead.title='工作台指定的副手不能担任主手'
      lead.append(box,'主手')
      return group('trioLock',role,style,lead)
    })
    $('trioLocks').replaceChildren(...rows)
  }
  function setup(){
    clear()
    locks=slots.map(empty)
    const game=input.game
    people=new Map()
    if(desk())for(const p of game.people)if(p.roleId)people.set(p.roleId,p)
    roster=input.catalog.filter(r=>!desk()||people.has(r.id))
    required=desk()?game.people[game.strategy?.lead]?.roleId:0
    if(required)locks[0]={role:required,style:0,lead:true}
    $('trioWill').disabled=$('trioBase').disabled=desk()
    $('trioPoolNote').textContent=desk()?
      '已绑定 '+roster.length+' 名角色。沿用工作台的意志、四维及锁定条件。':
      '从 '+roster.length+' 名角色中选满三人，按统一面板比较风格。'
    $('trioAssumptionNote').textContent=desk()?
      '意志和四维取各自面板。其余数值用于比较假设配装。':'所有候选共用以上数值。意志影响技能解锁，四维影响条件能否达成。'
    lockControls()
    if(roster.length<3)message('工作台至少需要三名不同的已绑定角色。可以切换到全部角色搜索。',true)
  }
  function options(){
    const out={pool:$('trioPool').value,owned:$('trioOwned').checked,
      locks:locks.filter(l=>l.role).map(l=>({...l}))}
    for(const [key,,fallback] of assumptions){
      const el=$(fieldId(key))
      if(!el.validity.valid){
        $('trioInputs').open=true
        el.reportValidity()
        return
      }
      out[key]=el.disabled?fallback:el.valueAsNumber
    }
    return out
  }
  function message(text,error=false){
    $('trioStatus').textContent=text
    $('trioStatus').classList.toggle('trioError',error)
  }
  function cancel(){
    if(worker){
      worker.terminate()
      worker=null
      message('已停止搜索。可修改条件后重新搜索。')
    }
    $('trioRun').disabled=false
    $('trioCancel').hidden=$('trioProgress').hidden=true
  }
  function clear(){
    cancel()
    result=null
    $('trioCount').textContent=''
    $('trioRank').replaceChildren()
    $('trioDetail').replaceChildren()
    $('trioExport').disabled=$('trioMode').disabled=true
    message('设置好条件后点击「搜索三人阵容」。')
    $('trioCommon').textContent=''
  }
  function run(){
    clear()
    if(roster.length<3){
      message('工作台至少需要三名不同的已绑定角色。可以切换到全部角色搜索。',true)
      return
    }
    query=options()
    if(!query)return
    $('trioRun').disabled=true
    $('trioCancel').hidden=$('trioProgress').hidden=false
    $('trioProgress').value=0
    message('正在比较风格、站位与技能配合…')
    const fail=text=>{cancel();message(text,true)}
    try{
      const task=new Worker('static/trio-worker.js')
      worker=task
      task.onerror=task.onmessageerror=()=>{
        if(worker===task)fail('组队搜索线程加载失败，请刷新后再试。')
      }
      task.onmessage=({data})=>{
        if(worker!==task)return
        if(data.error){fail(data.error);return}
        if(data.progress!=null){
          $('trioProgress').value=data.progress
          message('正在比较风格、站位与技能配合… '+Math.floor(data.progress)+'%')
          return
        }
        cancel()
        result=data.result
        rank()
      }
      task.postMessage({...input,options:query})
    }catch{fail('无法启动组队搜索，请检查本地服务或浏览器。')}
  }
  function rank(){
    const {stats}=result
    $('trioMode').disabled=!result.rows[0]?.mechanism
    if($('trioMode').disabled)$('trioMode').value='top'
    const rows=result[$('trioMode').value]
    if(!rows.length){
      message('当前条件下没有合适的三人阵容。请检查角色、风格和主手限制。',true)
      return
    }
    $('trioCount').textContent='显示 '+rows.length+' 套'
    message('比较了 '+fmt(stats.teams)+' 组名单、'+fmt(stats.styles)+' 种风格组合和 '+fmt(stats.orders)+
      ' 种站位。对照 '+stats.scenarios+' 种对手、'+stats.cards+' 张心得卡。')
    $('trioExport').disabled=false
    const counts=new Map()
    for(const r of rows)for(const c of r.cards)if(c.level==='核心')counts.set(c.name,(counts.get(c.name)||0)+1)
    const popular=[...counts].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,4)
    $('trioCommon').textContent=popular.length?'多队核心卡　'+popular.map(([name,n])=>name+'（'+n+' 套）').join('、'):''
    $('trioRank').replaceChildren(...rows.map((row,i)=>{
      const btn=button('',()=>show(i))
      const names=row.team.map(m=>m.name).join(' · ')
      const styles=row.team.map(m=>m.styleName).join(' / ')
      const title=group('trioTitle')
      if(row.mechanism)title.append(node('span',row.mechanism,'trioMechanism'))
      title.append(node('strong',names),node('small',styles))
      btn.append(node('span',String(i+1).padStart(2,'0')),title,node('b',fmt(row.score)+' 分'))
      return btn
    }))
    show(0)
  }
  function pin(row){
    const first=row.team[0]
    const i=locks.findIndex(l=>l.role===first.role)
    const slot=i>=0?i:locks.findIndex(l=>!l.role)
    if(slot<0)return null
    const prev=locks[slot]
    if(prev.lead&&prev.style===first.style)return null
    const btn=button('锁定此主手与风格重算',()=>{
      locks[slot]={role:first.role,style:first.style,lead:true}
      lockControls()
      run()
      $('trioSummary').scrollIntoView({block:'nearest'})
    })
    btn.id='trioLockLead'
    return btn
  }
  function lineup(row){
    const info=block('三人站位')
    const btn=pin(row)
    if(btn)info.firstChild.append(btn)
    const cells=row.team.map((member,i)=>{
      const style=input.catalog.find(r=>r.id===member.role)?.styles.find(s=>s.id===member.style)
      const text=member.focus.length?member.focus.join('、'):'不限四维'
      const card=group('trioMember',node('span',i===0?'1 号位 · 主手':(i+1)+' 号位'),node('strong',member.name),
        node('b',member.styleName),node('p',style?.post||''),node('small','侧重 '+text))
      return card
    })
    info.append(group('trioLine',...cells))
    const metric=(label,text)=>group('',node('span',label),node('strong',text))
    info.append(group('trioMetrics',metric('配合评分',fmt(row.score)+' 分'),metric('跨人联动',fmt(row.synergies)+' 分'),
      metric('条件覆盖',row.gates?.length?pct(row.coverage):'暂无门槛')))
    if(row.tags.length)info.append(group('trioTags',...row.tags.map(t=>node('span',t))))
    return info
  }
  function skills(row){
    const info=block('技能如何配合')
    for(const link of row.links){
      const path=group('trioPath',node('strong',row.team[link.from].name),
        node('span','→'),node('strong',row.team[link.to].name),node('b',link.skill))
      const item=group('trioLink',path,node('p',link.reason))
      if(link.condition)item.append(node('small','成立条件　'+link.condition))
      info.append(item)
    }
    if(!row.links.length)info.append(node('p','尚未找到能明确关联两名队员的技能条件。'))
    if(row.risks.length){
      info.append(group('trioRisks',node('strong','需要留意'),...row.risks.map(r=>node('p',r))))
    }
    return info
  }
  function traits(row){
    const section=block('关键心得卡','特性须在特殊格激活。核心卡要求移除后至少少 4 分，缺卡后重新选卡仍少 1.5 分以上。分差只用于比较当前配置。')
    for(const c of row.cards){
      const label=group('trioTags',node('span',c.level),node('strong',c.name),node('small',c.kind))
      const card=group('trioCard',label,node('p',c.reason))
      const change=(delta,verb)=>verb+(delta===0?'同分':(delta>0?'少 ':'多 ')+fmt(Math.abs(delta))+' 分')
      const text=change(c.delta,'移除后')+'　·　'+(c.substitute?change(c.gap,'改用「'+c.substitute+'」后'):'尚无合适替代')
      card.append(node('small',text))
      if(c.replacements.length)card.append(node('small',change(c.rebuildGap,'缺卡后改配「'+c.replacements.join('、')+'」')))
      section.append(card)
    }
    if(!row.cards.length)section.append(node('p','在所选卡库中没有找到可明确改善该阵容的特性。'))
    if(row.gates?.length){
      const list=details('技能条件覆盖率 · 不带卡 → 采用推荐卡',[])
      for(const gate of row.gates){
        const line=group('trioHeading',node('span',gate.name+' · '+gate.skill),
          node('b',pct(gate.before)+' → '+pct(gate.after)))
        list.append(line)
        if(gate.condition)list.append(node('small',gate.condition))
      }
      section.append(list)
    }else section.append(node('p','当前阵容没有已建模的技能门槛，条件覆盖率不参与解读。'))
    return section
  }
  function boxRank(row){
    const section=block('适用芯盒','按假设的完整配装和总星比较。推荐特性仅是配卡重点，实际摆法仍要核对特殊格、库存、PT 和相邻条件。')
    for(const [i,box] of row.boxes.entries()){
      const bar=node('i')
      bar.style.width=pct(box.score/100)
      section.append(group('trioBox',node('b',(i+1)+'　'+box.name),
        group('trioTrack',bar),node('strong',fmt(box.score)+' 分'),node('p',box.reason)))
    }
    return section
  }
  function show(index){
    const row=result[$('trioMode').value][index]
    const buttons=[...$('trioRank').children]
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',i===index))
    $('trioDetail').replaceChildren(lineup(row),skills(row),traits(row),boxRank(row))
    if(result.notes.length){
      const notes=node('section')
      notes.append(details('试算依据与局限',result.notes))
      $('trioDetail').append(notes)
    }
  }
  function save(){
    if(!result)return
    const file=new Blob([JSON.stringify({options:query,source:input.source,scenarios:result.scenarios,result},null,2)],
      {type:'application/json'})
    const link=node('a')
    link.href=URL.createObjectURL(file)
    link.download='虚环-三人组队搜索.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  function open(){
    input=Experiment.trioInput()
    $('trioSource').textContent=input.source+' · '+input.scenarios.length+' 种对手 · 每套固定三人上阵'
    $('trioPool').value='all'
    $('trioMode').value='rows'
    $('trioOwned').checked=false
    const fields=assumptions.map(([key,text,value,min,max])=>{
      const n=node('input')
      Object.assign(n,{id:fieldId(key),type:'number',min,max,value,step:1,required:true})
      n.oninput=clear
      const label=node('label',text)
      label.append(n)
      return label
    })
    $('trioAssumptions').replaceChildren(...fields)
    setup()
    run()
  }
  $('openTrios').onclick=()=>{location.hash='trios'}
  $('trioBack').onclick=()=>{location.hash='synergy'}
  $('trioPool').onchange=setup
  $('trioOwned').onchange=clear
  $('trioMode').onchange=rank
  $('trioReset').onclick=setup
  $('trioRun').onclick=run
  $('trioCancel').onclick=cancel
  $('trioExport').onclick=save
  return {open,cancel}
})()
