const Experiment=(()=>{
  const original=RoleFiles.freeze(RoleValues)
  const key='xuhuan.experiment.v1.'+original.version
  let settings={player:false,file:null,enabled:false,model:null}
  let draft,role,style,dirty=false,kind='skill',suggested,returnY=0,stored
  let suggestedLead=-1,damaged=false
  const current=()=>settings.player&&settings.file||original
  const source=()=>settings.player?'玩家副本':'原始备份'
  const entry=(file,id=role.id,s=style.id)=>file.entries.find(e=>e.role===id&&e.style===s)
  const playerName=i=>d.people[i].name||RoleCatalog.find(c=>c.id===d.people[i].roleId)?.name||'机体 0'+(i+1)
  function node(tag,text,cls){
    const el=document.createElement(tag)
    if(text!=null)el.textContent=text
    if(cls)el.className=cls
    return el
  }
  function pressed(el,on){el.setAttribute('aria-pressed',on)}
  function notice(msg='',bad=false){
    $('labNotice').textContent=msg
    $('labNotice').classList.toggle('error',bad)
    $('labNotice').hidden=!msg
  }
  function download(name,content){
    const a=node('a')
    a.download=name
    a.href=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}))
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  function store(patch){
    const next={...settings,...patch}
    try{
      if(localStorage.getItem(key)!==stored){
        notice('另一页面已更新实验存档。请先导出需要保留的草稿，刷新后再操作。',true)
        return false
      }
      if(damaged&&!confirm('实验存档有损坏。确认用当前可读取的数据重建吗？请先导出需要保留的文件。'))return false
      const content=JSON.stringify(next)
      localStorage.setItem(key,content)
      stored=content
      damaged=false
    }
    catch{
      notice('无法保存，请检查浏览器存储空间。已有文件未更改。',true)
      return false
    }
    const invalidate=settings.enabled||next.enabled
    settings=next
    $('openLab').classList.toggle('isOn',next.enabled)
    if(invalidate)changed()
    else Desk.sync()
    return true
  }
  function unlocks(a,s){
    return entry(current(),a.roleId,s.id)?.growth.filter(g=>g.skill)
      .sort((a,b)=>a.will-b.will).map(g=>[g.will,g.name])||s.unlocks
  }
  function valid(){
    const bad=$('labFields').querySelector('input:invalid')
    if(bad){
      const group=bad.closest('details')
      if(group)group.open=true
      bad.reportValidity()
    }
    return !bad
  }
  function statusBar(){
    const readOnly=!settings.player
    $('labEditStatus').textContent=readOnly?'原始文件只读':dirty?'修改尚未保存':'正在读取玩家副本'
    $('labSave').textContent=readOnly?'编辑玩家副本':'保存玩家副本'
    $('labSave').disabled=!readOnly&&!dirty
    $('labResetStyle').hidden=readOnly
    $('labResetStyle').disabled=JSON.stringify(entry(draft))===JSON.stringify(entry(original))
  }
  function chooseSource(player){
    if(player===settings.player)return
    if(dirty&&!confirm('切换将放弃未保存的修改，确定继续？'))return
    if(!store({player}))return
    dirty=false
    draft=structuredClone(current())
    notice()
    editor()
  }
  function saveFile(){
    if(!settings.player){chooseSource(true);return}
    if(!valid())return
    try{
      const file=RoleFiles.check(original,structuredClone(draft))
      if(!store({file}))return
      dirty=false
      statusBar()
      notice('已保存玩家副本。工作台已切换到这份数据。')
    }catch(e){notice(e.message,true)}
  }
  function loadFile(input,accept){
    $(input).onchange=async e=>{
      const file=e.target.files[0]
      e.target.value=''
      if(!file)return
      try{
        if(file.size>2*1024*1024)throw Error('文件过大，请选择小于 2 MiB 的 JSON 文件。')
        accept(JSON.parse(await file.text()))
      }catch(e){notice(e instanceof SyntaxError?'无法解析 JSON，请检查文件格式。':e.message,true)}
    }
  }
  function preview(){
    const root=$('labGain')
    if(!$('labWill').validity.valid||!$('labStars').validity.valid||$('labFields').querySelector('input:invalid')){
      root.textContent='请核对输入数值。'
      return
    }
    const will=$('labWill').valueAsNumber,stars=$('labStars').valueAsNumber
    const e=entry(draft),gain=LineupPolicy.growth(e,will,stars)
    root.replaceChildren()
    for(const [group,label] of [['self','自身'],['others','其他上阵成员 · 每人']]){
      const values=Object.entries(gain[group]).filter(([,v])=>v)
      if(!values.length)continue
      root.append(node('h3',label))
      for(const [k,v] of values){
        const line=node('div',k)
        line.append(node('b',(v>0?'+':'')+v))
        root.append(line)
      }
    }
    if(!root.children.length)root.append(node('p','当前没有直接属性加成'))
    const next=e.growth.filter(g=>g.will>will).sort((a,b)=>a.will-b.will)[0]
    root.append(node('p',next?'下一节点　'+next.will+' 意志 · '+next.name:'已解锁所有节点','labNext'))
  }
  function roster(){
    const q=$('labSearch').value.trim().toLowerCase(),list=$('labRoles')
    const roles=RoleCatalog.filter(c=>[c.name,c.body,...c.styles.map(s=>s.name)].join(' ').toLowerCase().includes(q))
    $('labCount').textContent=roles.length+' / '+RoleCatalog.length
    list.replaceChildren()
    for(const c of roles){
      const b=node('button')
      pressed(b,c===role)
      b.append(node('i',c.name[0]),node('strong',c.name),node('small',c.body))
      b.onclick=()=>{
        if(!valid())return
        role=c
        style=c.styles.find(s=>q&&s.name.toLowerCase().includes(q))||c.styles[0]
        editor()
      }
      list.append(b)
    }
    if(!roles.length)list.append(node('p','没有匹配的角色'))
    const chosen=list.querySelector('[aria-pressed=true]')
    if(chosen&&list.scrollWidth>list.clientWidth)
      list.scrollLeft+=chosen.getBoundingClientRect().left-list.getBoundingClientRect().left-12
  }
  function field(f,base,g){
    const label=node('label'),input=node('input'),hint=node('small')
    const value=()=>f.target[f.key]
    const unit=f.target.bool?' · 0/1':f.target.damage?' · 倍':''
    label.append(node('span',f.label+unit),input,hint)
    if(f.target.key)label.title=f.target.key
    Object.assign(input,{type:'number',min:f.min??-1e6,max:f.max??1e6,step:f.step,required:true,
      value:value(),readOnly:!settings.player})
    input.setAttribute('aria-label',g.name+' · '+f.label)
    function mark(){
      const altered=value()!==base
      label.classList.toggle('altered',altered)
      hint.textContent=altered?'原值 '+base:''
      hint.hidden=!altered
    }
    input.oninput=()=>{
      dirty=true
      notice()
      if(input.validity.valid)f.target[f.key]=input.valueAsNumber
      mark();statusBar();preview()
    }
    mark()
    return label
  }
  function renderFields(){
    const list=$('labFields')
    list.replaceChildren()
    const originalGrowth=entry(original).growth
    entry(draft).growth.forEach((g,i)=>{
      if(kind==='growth'?!g.nums.length:g.kind!==kind)return
      const card=node('div',null,'labNode'),top=node('div',null,'labNodeHead')
      top.append(node('strong',g.name),node('small',kind!=='growth'?'Lv.'+g.level:g.others?'其他队友':'自身'))
      const grid=node('div',null,'labNumbers'),damage=node('div',null,'labNumbers')
      const defaults=RoleFiles.fields(originalGrowth[i])
      RoleFiles.fields(g).forEach((f,j)=>{
        if(kind==='growth'&&f.target.key)return
        const v=defaults[j],container=f.target.damage?damage:grid
        container.append(field(f,v.target[v.key],g))
      })
      card.append(top,grid)
      if(kind==='ultimate'&&g.level===1&&!damage.children.length)
        card.append(node('p','尚未核实此大招的独立伤害段。'))
      else if(kind!=='growth'&&!g.args.length)card.append(node('p','此等级未单列可核实的技能参数。'))
      if(damage.children.length){
        const detail=node('details')
        detail.append(node('summary','共用伤害段倍率 · '+damage.children.length+' 项'),
          node('p','所有等级共用。1.5 表示 150%。不同动作分支可能互斥，请逐段核对。'),damage)
        card.append(detail)
      }
      list.append(card)
    })
    $('labGuide').textContent=kind==='growth'?
      '每档星数填 0 时，达到意志门槛就加一次。填 10 时，每满 10 星加一次。其他队友不含本人。':
      '请按原值的单位填写。悬停可查看参数名。触发、命中和伤害段仅供核对，未参与面板评分。'
    statusBar()
    preview()
  }
  function editor(){
    pressed($('labOriginal'),!settings.player)
    pressed($('labPlayer'),settings.player)
    $('labName').textContent=role.name
    $('labBodyName').textContent=[role.body,style.post,style.focus.length?'推荐 '+style.focus.join('、'):''].filter(Boolean).join(' · ')
    $('labStyles').replaceChildren()
    for(const s of role.styles){
      const b=node('button',s.name)
      pressed(b,s===style)
      b.onclick=()=>{if(valid()){style=s;editor()}}
      $('labStyles').append(b)
    }
    for(const b of $('labKinds').children)pressed(b,b.dataset.kind===kind)
    roster()
    renderFields()
  }
  function policy(){
    $('labEnabled').checked=settings.enabled
    $('labModelState').textContent=(settings.model?'已加载「'+settings.model.name+'」。':'尚未加载模型。启用后仅显示规则预览。')+
      '本页只做本地推理，不训练模型。'
    $('labRemoveModel').hidden=!settings.model
    $('labSchema').textContent='支持 '+LineupPolicy.schema+' 线性权重文件。模板是空白格式，需填入已学习的权重才能导入。'
    $('labMembers').replaceChildren()
    d.people.forEach((a,i)=>{
      const c=RoleCatalog.find(c=>c.id===a.roleId)
      const row=node('div',playerName(i))
      row.append(node('span',c?c.styles.map(s=>s.name).join(' / '):'待选角色'))
      $('labMembers').append(row)
    })
    $('labConditions').textContent=source()+' · '+d.box+' · '+(d.count?'上阵 '+d.count+' 人':'自动人数')+
      (d.strategy.lead<0?' · 主手可推荐':' · 固定主手 '+playerName(d.strategy.lead))
    $('labRun').disabled=!settings.enabled||$('solve').disabled
  }
  function route(){
    const learning=location.hash==='#learning',open=learning||location.hash==='#experiments'
    const wasOpen=!$('lab').hidden
    if(wasOpen&&(!open||learning)&&dirty){
      if(!confirm('尚有未保存的角色修改。放弃修改并离开？')){
        history.replaceState(null,'','#experiments')
        return false
      }
      dirty=false
      draft=structuredClone(current())
    }
    if(open&&!wasOpen){
      returnY=window.scrollY
      const a=d.people[Desk.active]||d.people[0]
      role=RoleCatalog.find(c=>c.id===a.roleId)||RoleCatalog[0]
      style=role.styles.find(s=>s.id===a.styleId)||role.styles[0]
      $('labWill').value=a.will
      $('labStars').value=r?.total??100
      $('labSearch').value=''
      draft=structuredClone(current())
    }
    $('workbench').hidden=$('deskHeader').hidden=open
    $('lab').hidden=!open
    $('roleLab').hidden=learning
    $('policyLab').hidden=!learning
    if(open){
      pressed($('labPolicy'),learning)
      pressed($('labEditor'),!learning)
      if(learning)policy()
      else editor()
    }
    if(open||wasOpen)window.scrollTo(0,open?0:returnY)
    return true
  }
  function init(){
    try{
      stored=localStorage.getItem(key)
      const saved=JSON.parse(stored)
      if(saved){
        if(saved.file)settings.file=RoleFiles.check(original,saved.file)
        settings.player=saved.player===true
        if(saved.model)settings.model=LineupPolicy.model(saved.model,original.version)
        settings.enabled=saved.enabled===true
      }
    }catch{
      damaged=true
      notice('实验存档无法完整读取。请导出数据核对，原记录未覆盖。',true)
    }
    $('openLab').disabled=false
    $('openLab').classList.toggle('isOn',settings.enabled)
    $('openLab').onclick=()=>{location.hash='experiments'}
    $('labEditor').onclick=()=>{notice();location.hash='experiments'}
    $('labPolicy').onclick=()=>{notice();location.hash='learning'}
    $('labBack').onclick=()=>{location.hash=''}
    $('labRun').onclick=()=>{
      history.replaceState(null,'',location.pathname+location.search)
      if(route())$('solve').click()
    }
    window.addEventListener('hashchange',route)
    window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}})
    $('labVersion').textContent=original.label
    $('labOriginal').onclick=()=>chooseSource(false)
    $('labPlayer').onclick=()=>chooseSource(true)
    $('labSave').onclick=saveFile
    $('labResetStyle').onclick=()=>{
      if(!confirm('将「'+role.name+' · '+style.name+'」全部参数还原为原始值？保存后生效。'))return
      entry(draft).growth=structuredClone(entry(original).growth)
      dirty=true;notice();renderFields()
    }
    $('labSearch').oninput=roster
    $('labWill').oninput=$('labStars').oninput=preview
    for(const b of $('labKinds').children)b.onclick=()=>{if(valid()){kind=b.dataset.kind;editor()}}
    $('labImport').onclick=()=>$('labFile').click()
    loadFile('labFile',file=>{
      RoleFiles.check(original,file)
      if((settings.file||dirty)&&!confirm('用导入文件替换当前玩家副本和未保存的修改？原始备份会保留。'))return
      if(!store({player:true,file}))return
      dirty=false;draft=structuredClone(file)
      editor();notice('已导入并切换到玩家副本。')
    })
    $('labExport').onclick=()=>{
      if(valid())download(settings.player?'虚环-玩家角色.json':'虚环-原始角色.json',draft)
    }
    $('labEnabled').onchange=()=>{
      if(store({enabled:$('labEnabled').checked}))notice()
      policy()
    }
    $('labLoadModel').onclick=()=>$('labModelFile').click()
    loadFile('labModelFile',file=>{
      const model=LineupPolicy.model(file,original.version)
      if(store({model})){policy();notice('模型已载入。'+(settings.enabled?'下次计算时生效。':'勾选辅助后生效。'))}
    })
    $('labRemoveModel').onclick=()=>{if(store({model:null})){policy();notice('已移除模型。')}}
    $('labTemplate').onclick=()=>download('虚环-模型格式.json',{schema:LineupPolicy.schema,snapshot:original.version,
      name:'',weights:Object.fromEntries(Object.keys(LineupPolicy.baseline).map(k=>[k,0]))})
    queueMicrotask(route)
  }
  function record(decision){
    const {best,model}=decision
    const {plan,team,lead,x}=best
    const edits=[]
    if(settings.player)for(const e of current().entries){
      const ref=entry(original,e.role,e.style)
      e.growth.forEach((g,i)=>{
        const defaults=RoleFiles.fields(ref.growth[i])
        RoleFiles.fields(g).forEach((f,j)=>{
          const before=defaults[j],v=f.target[f.key]
          if(v!==before.target[before.key])edits.push([g.id,f.target===g?f.key:f.target.key||f.target.name,v])
        })
      })
    }
    return {schema:'vcircle.decision@1',snapshot:original.version,source:model?'model':'rule',
      context:{box:d.box,grid:d.grid,mode:d.mode,count:d.count,dbVersion:data.dbVersion,roles:source(),model,edits,
        teamSense:d.teamSense??null,strategy:d.strategy,budget:d.budget,stock:d.stock,required:d.required,
        minScores:d.minScores,shop:d.shop,pt:d.pt,prices:d.prices,allowSell:d.allowSell,
        candidates:d.people.map(({roleId,styleId,base,attack,pressure,logic,will,sense,deputy,highest,focus,weight})=>
          ({roleId,styleId,base,attack,pressure,logic,will,sense,deputy,highest,focus,weight}))},
      action:{lead,team:team.map(({unit,style})=>({index:unit.index,pos:unit.pos,style:style.id})),
        cards:Object.entries(plan.cards).map(([pos,c])=>[Number(pos),c.code]),unlock:plan.unlock},
      x,adopted:false,outcome:null}
  }
  function advise(plans){
    const root=$('labAdvice')
    root.replaceChildren()
    root.hidden=!settings.enabled
    suggested=null
    if(root.hidden)return
    try{
      const decision=LineupPolicy.decide(d,plans[0],current(),RoleCatalog,settings.model)
      const {best,boards,actions,model}=decision
      suggested=best.plan
      suggestedLead=best.lead
      if(!plans.includes(suggested))plans.push(suggested)
      const top=node('div',null,'labInline')
      const view=node('button','查看建议摆法')
      view.id='labView'
      view.onclick=()=>$('plans').children[plans.indexOf(suggested)].click()
      top.append(node('b',model?'模型建议 · '+model:'规则预览 · 未加载模型'),view)
      const team=node('div',null,'labTeam')
      for(const {unit,style} of best.team){
        const i=unit.index
        team.append(node('span',(i===best.lead?'主手 ':'')+playerName(i)+' · '+style.name,i===best.lead?'labLead':''))
      }
      root.append(top,team)
      const bench=d.people.map((_,i)=>i).filter(i=>!best.team.some(t=>t.unit.index===i))
      const details=node('details'),out=node('button','导出赛前记录')
      details.append(node('summary',(bench.length?'替补 '+bench.map(playerName).join('、')+' · ':'')+
        boards+' 套摆法 · '+actions+' 种组合'))
      const lead=best.team.find(t=>t.unit.index===best.lead)
      details.append(node('p',source()+' · '+best.plan.total+' ★ · 激活 '+best.plan.metrics.traits+' 种特性'+
        (lead?' · 建议主手攻击 '+lead.unit.attack:' · 全员为副手，主手留空')))
      if(best.plan!==plans[0]){
        const diff=new Map()
        for(const [plan,sign] of [[plans[0],-1],[best.plan,1]])
          for(const c of Object.values(plan.cards))diff.set(c.code,(diff.get(c.code)||0)+sign)
        const changes=[]
        for(const [code,n] of diff)if(n){
          const card=data.variants[code]
          changes.push(card.name+' Lv.'+card.level+' '+(n>0?'+':'')+n)
        }
        details.append(node('p',changes.length?'相比首套，心得卡数量变化为 '+changes.join('、')+'。':
          '与首套使用相同的心得卡，阵容或摆放位置有变化。'))
      }
      details.append(node('p','风格和职责仅供建议，工作台仍按原设置计分。未模拟实战。'))
      if(model)details.append(node('p',best.plan===decision.reference.plan?'与规则预览的摆法一致。':
        '规则预览选择了另一套摆法，共 '+decision.reference.plan.total+' ★。'))
      out.onclick=()=>download('虚环-赛前记录.json',record(decision))
      details.append(out)
      root.append(details)
      return suggested
    }catch(e){root.textContent='本次未生成实验建议。'+e.message}
  }
  function indicate(plan){
    if(!$('labView'))return
    $('labView').disabled=plan===suggested
    $('labView').textContent=plan===suggested?'正在查看建议摆法':'查看建议摆法'
  }
  function duty(plan,i){
    return plan===suggested&&i===suggestedLead&&d.strategy.lead<0?'建议主手':Desk.dutyName(i)
  }
  return {init,unlocks,source,advise,indicate,duty,enabled:()=>settings.enabled}
})()
