const Experiment=(()=>{
  const original=RoleFiles.freeze(RoleValues)
  const prefix='xuhuan.experiment.v1.',key=prefix+original.version
  const legacy=RoleFiles.freeze(RoleValuesLegacy)
  const migration='已沿用旧版玩家修改。已停用角色、旧伤害分段和已改机制的字段不再沿用，旧文件保留。'
  let settings={player:false,file:null,enabled:false,model:null,trial:LineupRank.options()}
  let draft,role,style,dirty=false,kind='skill',returnY=0,stored
  let damaged=false,decision,shown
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
    const multiplier=f.target.damage||f.target.singleHit
    const unit=f.target.bool?' · 0/1':multiplier?' · 倍':''
    label.append(node('span',f.label+unit),input,hint)
    if(f.target.key)label.title=f.target.key
    Object.assign(input,{type:'number',min:f.min??-1e6,max:f.max??1e6,step:f.step,required:true,
      value:value(),readOnly:!settings.player})
    input.setAttribute('aria-label',g.name+' · '+f.label)
    function mark(){
      const altered=value()!==base
      label.classList.toggle('altered',altered)
      hint.textContent=[(multiplier||f.target.ratio)&&input.validity.valid?Synergy.percent(value()):'',
        altered?'原值 '+base:''].filter(Boolean).join(' · ')
      hint.hidden=!hint.textContent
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
      if(kind!=='growth')card.insertBefore(SynergyView.skillInfo(g),grid)
      if(kind==='ultimate'&&g.level===1&&!damage.children.length&&!g.args.some(a=>a.singleHit))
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
      '请按原值的单位填写。悬停可查看参数名。保存后，智能配队按已解锁技能和可核对的参数重新试算。'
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
  const opponentLabel=()=>settings.trial.mode==='unknown'?'敌方未知 · 21 场景':
    settings.trial.mode==='manual'?'手动对手 · 单场':count()===1?'已知四项 · 单场':'部分已知 · 21 场景'
  function previewOpponents(){
    const s=settings.trial,list=LineupRank.scenarios(d,s,RoleCatalog)
    const single=list.length===1,filter=$('labPreviewTier'),partial=s.mode==='partial'
    const enemyRole=RoleCatalog.find(c=>c.id===s.roleId)
    const focuses=new Set((enemyRole?.styles||[]).filter(t=>!s.styleId||t.id===s.styleId).flatMap(t=>t.focus))
    const fixed=Synergy.types.filter((_,i)=>s.known[i]!=null)
    $('labPanelTitle').textContent=single?'指定对手':'假想敌预览 · 7 类 × 3 档'
    filter.hidden=single
    const grid=$('labPanels')
    grid.replaceChildren()
    for(const label of ['类型',...Synergy.types])grid.append(node('b',label))
    for(const row of list.filter(t=>single||t.tier===filter.value)){
      grid.append(node('span',row.type))
      row.enemy.forEach((v,i)=>grid.append(node('span',v,
        single||partial&&s.known[i]!=null?'knownPoint':v===Math.max(...row.enemy)&&v>Math.min(...row.enemy)?'highPoint':'')))
    }
    $('labEnemyHint').textContent=s.mode==='manual'?'只与上方四项拼点对应的对手比较。切换模式会保留输入。':
      partial?'未知项留空，填 0 表示已知为零。'+(single?'四项已齐，按单场比较。':
        '已知项在 21 种场景中固定。'+(enemyRole?(focuses.size?'角色倾向为'+[...focuses].join('、')+'，仅用于估算未知项。':'该角色未标注重点属性。'):'')):
      '无需填写敌方数据。每套阵容固定人员、风格和主手，与相同的 21 种对手逐一比较。'
    $('labPanelRule').textContent=single?'四项拼点都按输入值计算，不再附加强度或角色修正。':
      '以全部候选的基础拼点正值中位数为参考，本局基准 '+OpponentScenarios.reference(d)+
      '。较弱、同等、较强各取 80%、100%、120%。'+(partial&&fixed.length?'蓝底为已知属性。':'')+'切换预览不影响评分。'
    $('labAggregation').textContent=single?'分别按当前对手的均衡、输出、生存分推荐。':
      '每个场景等权。均衡取 70% 平均分和 30% 最低分，输出取平均分，生存取 50% 平均分和 50% 最低分。'
  }
  function policy(){
    const s=settings.trial,partial=s.mode==='partial'
    for(const btn of $('labEnemyMode').children)pressed(btn,btn.dataset.mode===s.mode)
    $('labEnemy').hidden=s.mode!=='manual'
    $('labClues').hidden=!partial
    const role=RoleCatalog.find(c=>c.id===s.roleId)
    $('labEnemyRole').value=String(role?.id||0)
    $('labEnemyStyle').replaceChildren(new Option('风格未知','0'),...(role?.styles||[]).map(t=>new Option(t.name,String(t.id))))
    $('labEnemyStyle').disabled=!role
    $('labEnemyStyle').value=String(role?.styles.some(t=>t.id===s.styleId)?s.styleId:0)
    $('labEnabled').checked=settings.enabled
    $('labModelState').textContent=(settings.model?'已加载「'+settings.model.name+'」，另外展示模型建议。':'未加载模型，可直接计算三个方向。')+
      '只在本地比较，不训练。'
    $('labAssumption').textContent=LineupRank.assumption
    $('labWon').value=settings.trial.won||(settings.trial.lost?'-'+settings.trial.lost:'')
    $('labLeadChoice').value=settings.trial.noLead?'none':'auto'
    $('labLeadChoice').disabled=d.strategy.lead>=0
    function number(root,label,key){
      const field=node('label',label),input=node('input')
      const group=root==='labKnown'?'known':'enemy'
      const current=()=>settings.trial[group][key]??''
      Object.assign(input,{type:'number',required:group!=='known',min:0,max:99999,step:1,value:current(),placeholder:'未知'})
      input.onchange=()=>{
        if(!input.reportValidity())return
        const trial=LineupRank.options(settings.trial)
        trial[group][key]=input.value===''?null:input.valueAsNumber
        if(!store({trial}))input.value=current()
        previewOpponents()
      }
      field.append(input)
      $(root).append(field)
    }
    $('labEnemy').replaceChildren()
    $('labKnown').replaceChildren()
    for(const key of ['labEnemy','labKnown'])Synergy.types.forEach((name,i)=>number(key,'敌方'+name,i))
    previewOpponents()
    $('labRemoveModel').hidden=!settings.model
    $('labSchema').textContent='支持 '+LineupPolicy.schema+' 线性权重文件。模板是空白格式，需填入已学习的权重才能导入。'
    $('labMembers').replaceChildren()
    d.people.forEach((a,i)=>{
      const c=RoleCatalog.find(c=>c.id===a.roleId)
      const row=node('div',playerName(i))
      row.append(node('span',c?a.lockStyle?'固定 · '+c.styles.find(s=>s.id===a.styleId)?.name:c.styles.map(s=>s.name).join(' / '):'待选角色'))
      $('labMembers').append(row)
    })
    $('labConditions').textContent=source()+' · '+d.box+' · '+(d.count?'上阵 '+d.count+' 人':'自动人数')+
      (d.strategy.lead<0?' · 主手可推荐':' · 固定主手 '+playerName(d.strategy.lead))
    $('labRun').disabled=!settings.enabled||$('solve').disabled
  }
  function route(){
    const learning=location.hash==='#learning',synergy=location.hash==='#synergy'
    const battle=location.hash==='#battle',trios=location.hash==='#trios'
    const open=learning||synergy||battle||trios||location.hash==='#experiments'
    const wasOpen=!$('lab').hidden
    if(wasOpen&&(!open||learning||synergy||battle||trios)&&dirty){
      if(!confirm('尚有未保存的角色修改。放弃修改并离开？')){
        history.replaceState(null,'','#experiments')
        return false
      }
      dirty=false
      draft=structuredClone(current())
    }
    if(open&&!wasOpen){
      returnY=window.scrollY
      const a=d.people[Desk.active]||d.people[0]||{will:0}
      role=RoleCatalog.find(c=>c.id===a.roleId)||RoleCatalog[0]
      style=role.styles.find(s=>s.id===a.styleId)||role.styles[0]
      $('labWill').value=a.will
      $('labStars').value=r?.total??100
      $('labSearch').value=''
      draft=structuredClone(current())
    }
    $('workbench').hidden=$('deskHeader').hidden=open
    $('lab').hidden=!open
    $('roleLab').hidden=learning||synergy||battle||trios
    $('trioPromo').hidden=!synergy
    $('trioLab').hidden=!trios
    if(!trios)TrioView.cancel()
    $('synergyLab').hidden=!synergy
    $('battleLab').hidden=!battle
    $('policyLab').hidden=!learning
    if(open){
      pressed($('labPolicy'),learning)
      pressed($('labSynergy'),synergy||trios)
      pressed($('labBattle'),battle)
      pressed($('labEditor'),!learning&&!synergy&&!battle&&!trios)
      if(learning)policy()
      else if(battle)BattleView.open()
      else if(trios)TrioView.open()
      else if(synergy){
        const sample=r?.rank?decision.scenarios[r.rank.selected]:null
        SynergyView.open(d,r,r?.rank?new Map(r.rank.members.map(t=>[t.index,t.style])):null,
          current(),source(),data.cards,sample?{...decision.settings,enemy:sample.enemy,label:sample.label}:settings.trial)
      }
      else editor()
    }
    if(open||wasOpen)window.scrollTo(0,open?0:returnY)
    return true
  }
  function init(){
    try{
      stored=localStorage.getItem(key)
      // stored 只记录当前版本，用于保存时核对另一页面是否已写入。
      let raw=stored
      if(raw===null)for(const {version} of RoleFiles.versions(legacy)){
        raw=localStorage.getItem(prefix+version)
        if(raw!==null)break
      }
      const upgrading=stored===null&&raw!==null
      const saved=JSON.parse(raw)
      if(saved){
        settings.trial=LineupRank.options(saved.trial)
        if(saved.file)settings.file=RoleFiles.load(original,saved.file,legacy)
        settings.player=saved.player===true
        if(upgrading&&saved.file)notice(migration)
        if(upgrading&&saved.model){
          notice((saved.file?migration:'')+'旧模型与当前角色版本不符，辅助已关闭。')
        }else{
          if(saved.model)settings.model=LineupPolicy.model(saved.model,original.version)
          settings.enabled=saved.enabled===true
        }
      }
    }catch{
      damaged=true
      notice('实验存档无法完整读取。请导出数据核对，原记录未覆盖。',true)
    }
    $('openLab').disabled=false
    $('openLab').classList.toggle('isOn',settings.enabled)
    $('openLab').onclick=()=>{location.hash='experiments'}
    $('labEditor').onclick=()=>{notice();location.hash='experiments'}
    $('labBattle').onclick=()=>{notice();location.hash='battle'}
    $('labSynergy').onclick=$('inspectSynergy').onclick=()=>{notice();location.hash='synergy'}
    $('labPolicy').onclick=$('smartOptions').onclick=()=>{notice();location.hash='learning'}
    for(const k of Synergy.types)$('labWon').add(new Option(k+'胜出',k))
    for(const k of Synergy.types)$('labWon').add(new Option(k+'失利','-'+k))
    $('smartOptions').title='对手与试算设置'
    for(const btn of $('labEnemyMode').children)btn.onclick=()=>{
      if(settings.trial.mode!==btn.dataset.mode){
        store({trial:{...settings.trial,mode:btn.dataset.mode}})
        policy()
      }
    }
    $('labEnemyRole').replaceChildren(new Option('角色未知','0'),...RoleCatalog.map(c=>new Option(c.name,String(c.id))))
    $('labEnemyRole').onchange=()=>{
      store({trial:{...settings.trial,roleId:Number($('labEnemyRole').value),styleId:0}})
      policy()
    }
    $('labEnemyStyle').onchange=()=>{
      store({trial:{...settings.trial,styleId:Number($('labEnemyStyle').value)}})
      policy()
    }
    $('labPreviewTier').onchange=previewOpponents
    $('labWon').onchange=()=>{
      const value=$('labWon').value
      if(!store({trial:LineupRank.options({...settings.trial,won:value,lost:value.startsWith('-')?value.slice(1):''})}))policy()
    }
    $('labLeadChoice').onchange=()=>{if(!store({trial:{...settings.trial,noLead:$('labLeadChoice').value==='none'}}))policy()}
    $('smartEnabled').onchange=()=>{
      if(!store({enabled:$('smartEnabled').checked})){
        $('smartEnabled').checked=settings.enabled
        location.hash='learning'
      }
    }
    $('labBack').onclick=()=>{location.hash=''}
    $('labRun').onclick=()=>{
      const invalid=[...$('policyLab').querySelectorAll('input[type=number]:invalid')].find(input=>input.getClientRects().length)
      if(invalid){invalid.reportValidity();return}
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
    loadFile('labFile',input=>{
      const file=RoleFiles.load(original,input,legacy)
      if((settings.file||dirty)&&!confirm('用导入文件替换当前玩家副本和未保存的修改？原始备份会保留。'))return
      if(!store({player:true,file}))return
      dirty=false;draft=structuredClone(file)
      editor();notice(input===file?'已导入并切换到玩家副本。':migration)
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
  function record(action){
    const {plan,team,lead,x,directions,detail,scores}=action
    const model=directions.includes('experiment')?decision.model:null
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
    const {mode,enemy,known,roleId,styleId,...state}=decision.settings
    const trial={...state,mode,scenarios:decision.scenarios}
    if(mode==='manual')trial.enemy=enemy
    if(mode==='partial')Object.assign(trial,{known,roleId,styleId})
    return {schema:'vcircle.decision@1',snapshot:original.version,source:model?'model':'rule',
      context:{box:d.box,grid:d.grid,mode:d.mode,count:d.count,dbVersion:data.dbVersion,roles:source(),model,edits,
        trial,teamSense:d.teamSense??null,strategy:d.strategy,budget:d.budget,stock:d.stock,required:d.required,
        minScores:d.minScores,shop:d.shop,pt:d.pt,prices:d.prices,allowSell:d.allowSell,
        candidates:d.people.map(({roleId,styleId,lockStyle,base,attack,pressure,logic,will,sense,deputy,highest,focus,weight})=>
          ({roleId,styleId,lockStyle,base,attack,pressure,logic,will,sense,deputy,highest,focus,weight}))},
      action:{lead,directions,scores,statistics:detail.stats,delta:detail.delta,
        samples:detail.cases.map((c,i)=>({id:decision.scenarios[i].id,scores:c.scores,delta:c.delta})),
        deputy:detail.deputy,team:detail.members.map(m=>({index:m.index,
        pos:team.find(t=>t.unit.index===m.index).unit.pos,style:m.style})),
        cards:Object.entries(plan.cards).map(([pos,c])=>[Number(pos),c.code]),unlock:plan.unlock},
      x,adopted:false,outcome:null}
  }
  const rankings=new WeakMap()
  let cancelTask
  function cancel(){cancelTask?.()}
  async function prepare(result,update){
    if(rankings.has(result))return
    cancel()
    const values=current(),game=d,{trial,model}=settings,cards=data.cards
    const direct=()=>{
      try{return {decision:LineupRank.decide(game,result,values,RoleCatalog,cards,trial,model)}}
      catch(e){return {error:e.message}}
    }
    if(typeof Worker==='undefined'){rankings.set(result,direct());return}
    await new Promise(resolve=>{
      let worker,done=false
      const finish=answer=>{
        if(done)return
        done=true
        worker?.terminate()
        cancelTask=null
        if(answer)rankings.set(result,answer)
        resolve()
      }
      cancelTask=()=>finish(null)
      try{
        worker=new Worker('static/lineup-rank-worker.js')
        worker.onerror=event=>{
          event.preventDefault()
          if(!done){console.warn('场景评分线程无法启动，改用本页计算。',event.message);finish(direct())}
        }
        worker.onmessageerror=()=>{if(!done)finish(direct())}
        worker.onmessage=({data:answer})=>{
          if(done)return
          if(answer.total!=null){update(answer.done,answer.total);return}
          if(answer.decision){
            const pool=[result,...(result.alternatives||[]),...(result.experimentChoices||[])]
            for(const a of answer.decision.choices)a.plan=pool[a.board]
          }
          finish(answer)
        }
        const compact=Object.fromEntries(Object.entries(cards)
          .map(([name,{image,...card}])=>[name,card]))
        worker.postMessage({game,result,values,catalog:RoleCatalog,cards:compact,trial,model})
      }catch{finish(direct())}
    })
  }
  function advise(plans){
    const root=$('labAdvice')
    root.replaceChildren()
    root.hidden=!settings.enabled
    decision=shown=null
    if(root.hidden)return
    try{
      const prepared=rankings.get(plans[0])
      if(prepared?.error)throw Error(prepared.error)
      decision=prepared?.decision||LineupRank.decide(d,plans[0],current(),RoleCatalog,data.cards,settings.trial,settings.model)
      // 只按完整动作合并。共用同一棋盘但分工或风格不同的动作分别显示，不改动缓存的原结果。
      const ranked=decision.choices.map((a,i)=>{
        const {alternatives,experimentChoices,...base}=a.plan
        return {...base,directions:a.directions,optimal:false,bound:null,method:'synergy',
          rank:{i,lead:a.lead,scores:a.scores,...a.detail}}
      })
      plans.splice(0,plans.length,...ranked)
      return plans[decision.choices.indexOf(decision.best)]
    }catch(e){
      root.textContent='已保留原面板方案，未能比较技能协同。'+e.message
      console.error('智能配队',e)
    }
  }
  const signed=n=>(n>0?'+':'')+Synergy.fmt(n)
  function scenarioDetails(details,rank){
    const {scenarios}=decision,{cases,stats}=rank,multi=cases.length>1
    const sample=node('div',null,'scenarioSample')
    const points=e=>e.map((v,i)=>Synergy.types[i]+' '+v).join(' · ')
    const grid=node('div',null,'scenarioGrid')
    function inspect(i){
      rank.selected=i
      const c=cases[i],enemy=scenarios[i]
      for(const b of grid.querySelectorAll('button'))pressed(b,Number(b.dataset.scene)===i)
      const header=node('div',null,'sceneHeading')
      header.append(node('strong',enemy.label),node('span',points(enemy.enemy)))
      sample.replaceChildren(header)
      if(multi)sample.append(node('p','本场 · 均衡 '+c.scores.overall.toFixed(2)+'　输出 '+c.scores.output.toFixed(2)+'　生存 '+c.scores.survival.toFixed(2)))
      if(multi&&c.cards.length)sample.append(node('p','本场特殊格净收益 · 均衡 '+signed(c.delta.overall)+'　输出 '+signed(c.delta.output)+'　生存 '+signed(c.delta.survival)))
      const gains=c.checks.filter(v=>v.change>0).length
      sample.append(node('p','与关闭特殊格特性相比，技能条件改善 '+gains+' 项，受限 '+(c.checks.length-gains)+' 项。'))
      for(const item of c.checks)sample.append(node('p',item.name+' · '+(item.change>0?'改善':'受限')+'　'+item.before+' → '+item.after,item.change>0?'gain':'loss'))
      for(const card of c.cards){
        const v=card.unit==='点'?signed(card.value)+' 点':signed(card.value*100)+'%'
        sample.append(node('p',card.name+' · '+(card.side==='enemy'?'对手':'我方')+card.stat+' '+v+
          (card.refill?'，另补主战抗压 '+Synergy.percent(card.refill):'')+(card.missing?'（缺少'+card.missing+'）':'')))
      }
      if(c.unknown.length)sample.append(node('p','未识别的特性未加分 · '+c.unknown.join('、')))
      for(const m of c.members){
        const strength=row=>Math.max(0,...Object.values(row.values))
        const example=m.rows.filter(row=>row.ready===true&&strength(row)>0&&row.text)
          .sort((a,b)=>strength(b)-strength(a))[0]
        if(example)sample.append(node('p',playerName(m.index)+' · '+example.name+'　'+example.text+
          (example.partial?'（部分参数待核，已折算）':''),'rankSkill'))
      }
    }
    if(multi){
      const head=node('div',null,'sceneHeading'),axis=node('select')
      axis.id='sceneAxis'
      axis.setAttribute('aria-label','按方向查看场景分数')
      for(const k of LineupRank.axes)axis.add(new Option(LineupRank.titles[k],k))
      axis.value=rank.inspectionAxis||rank.axis
      head.append(node('strong','21 种场景对照'),axis)
      const statsLine=node('div',null,'sceneMetrics'),rule=node('p',null,'sceneRule')
      function show(k){
        statsLine.replaceChildren()
        for(const [field,title] of [['mean','平均'],['min','最低'],['max','最高'],['spread','标准差']]){
          const v=node('span',title)
          v.append(node('b',stats[field][k].toFixed(2)))
          statsLine.append(v)
        }
        rule.textContent=({overall:'70% 平均分 + 30% 最低分',output:'取全部场景的平均分',survival:'50% 平均分 + 50% 最低分'})[k]+
          '，得 '+stats.scores[k].toFixed(2)+' 分。点选分数可查看条件变化。'
        grid.replaceChildren(...['对手类型','较弱','同等','较强'].map(v=>node('b',v)))
        for(const [i,s] of scenarios.entries()){
          if(i%3===0)grid.append(node('span',s.type))
          const score=cases[i].scores[k],btn=node('button',score.toFixed(2))
          btn.dataset.scene=i
          btn.title=s.label+'　'+points(s.enemy)
          btn.setAttribute('aria-label',s.label+' '+LineupRank.titles[k]+' '+btn.textContent+' 分')
          if(stats.max[k]!==stats.min[k])btn.className=score===stats.min[k]?'low':score===stats.max[k]?'high':''
          btn.onclick=()=>inspect(i)
          grid.append(btn)
        }
      }
      axis.onchange=()=>{rank.inspectionAxis=axis.value;show(axis.value);inspect(stats.worst[axis.value])}
      show(axis.value)
      details.append(head,statsLine,rule,grid)
    }
    details.append(sample)
    inspect(rank.selected)
  }
  function renderAdvice(plan){
    const {rank}=plan,action=decision.choices[rank.i]
    const root=$('labAdvice'),details=node('details')
    const model=plan.directions.includes('experiment')?decision.model:null
    const top=node('div',null,'labInline'),view=node('button')
    view.id='labView'
    view.onclick=()=>$('plans').children[rank.i].click()
    top.append(node('b',model?'模型建议 · '+model:'智能配队 · 规则预览'),view)
    const team=node('div',null,'labTeam')
    for(const m of rank.members){
      const label=m.index===rank.lead?'主手 ':rank.assigned.includes(m.index)?'副手 ':m.index===rank.deputy?'建议副手 ':''
      team.append(node('span',label+playerName(m.index)+' · '+m.styleName,m.index===rank.lead?'labLead':''))
    }
    const bench=d.people.map((_,i)=>i).filter(i=>!rank.members.some(m=>m.index===i))
    const title=node('summary',(bench.length?'替补 '+bench.map(playerName).join('、')+' · ':'')+
      decision.boards+' 套摆法 · '+decision.actions+' 种组合 · 查看依据')
    const delta=node('div',null,'rankDelta')
    delta.append(node('span',rank.cases.length>1?'综合特殊格净收益':'特殊格净收益'))
    for(const [i,k] of LineupRank.axes.entries()){
      const v=rank.delta[k]
      delta.append(node('b',['均衡','输出','生存'][i]+' '+signed(v),v>0?'gain':v<0?'loss':''))
    }
    const info=node('div',null,'scenarioInfo'),multi=rank.cases.length>1
    info.append(node('b',opponentLabel()))
    const {stats,axis}=rank
    if(multi)info.append(node('span',LineupRank.titles[axis]+' · 均值 '+stats.mean[axis].toFixed(2)+' · 最低 '+stats.min[axis].toFixed(2)))
    else info.append(node('span',decision.scenarios[0].enemy.join(' / ')))
    details.append(title)
    scenarioDetails(details,rank)
    details.append(node('p',source()+' · '+(rank.lead<0?'主手留空，':'')+
      '按上方顺序试算站位，保持手填面板。若更换风格后面板有变，请重新录入。'))
    details.append(node('p','按双方满同接、满抗压开局 · '+
      (decision.settings.won?decision.settings.won+'胜出':decision.settings.lost?decision.settings.lost+'失利':'常态')+'。'+LineupRank.assumption))
    if(model)details.append(node('p','外部权重独立比较同一批候选。三个方向仍使用规则评分。'))
    const out=node('button','导出赛前记录')
    out.id='labExportTrial'
    out.onclick=()=>download('虚环-赛前记录.json',record(action))
    details.append(out)
    root.replaceChildren(top,team,info,delta,details)
  }
  function indicate(plan){
    if($('labAdvice').hidden)return
    if(plan?.rank&&plan!==shown){
      shown=plan
      renderAdvice(plan)
    }
    const view=$('labView')
    if(!view)return
    view.disabled=!!plan
    view.textContent=plan?'正在查看建议摆法':'查看建议摆法'
  }
  function duty(plan,i){
    if(!plan.rank)return Desk.dutyName(i)
    if(plan.rank.lead===i&&d.strategy.lead<0)return '建议主手'
    if(plan.rank.deputy===i)return '建议副手'
    return Desk.dutyName(i)
  }
  const hints=()=>LineupRank.hints(d,current(),data,settings.trial,RoleCatalog)
  const count=()=>LineupRank.scenarios(d,settings.trial,RoleCatalog).length
  // 模拟器只读已保存的角色副本和当前摆法，返回的配置可独立修改。
  const battleInput=options=>BattleInput.build({
    game:d,plan:r,file:current(),source:source(),catalog:RoleCatalog,trial:settings.trial,cards:data.cards
  },options)
  const trioInput=()=>({catalog:RoleCatalog,file:current(),cards:data.cards,variants:data.variants,
    game:d,boxes:data.boxes,source:source(),trial:settings.trial,scenarios:LineupRank.scenarios(d,settings.trial,RoleCatalog)})
  return {init,unlocks,source,advise,indicate,duty,hints,prepare,cancel,count,opponentLabel,battleInput,trioInput,enabled:()=>settings.enabled,noLead:()=>settings.trial.noLead}
})()
