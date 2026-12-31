// 所有试算都在独立场景副本中完成，不修改配装、库存或策略权重。
const SynergyView=(()=>{
  const {types,fmt,percent}=Synergy
  const id=x=>document.getElementById(x)
  const roleOf=t=>RoleCatalog.find(c=>c.id===t.role)
  const title=t=>roleOf(t)?.name||'未指定角色'
  let input,file,cards,s,tab,origin,hasLayout,source
  function el(tag,text,cls){
    const n=document.createElement(tag)
    if(text!=null)n.textContent=text
    if(cls)n.className=cls
    return n
  }
  const box=cls=>el('div',null,cls)
  function button(label,click,cls){
    const b=el('button',label,cls)
    b.onclick=click
    return b
  }
  function field(label,control){
    const n=el('label',label)
    n.append(control)
    return n
  }
  function select(label,items,value,onchange){
    const n=el('select')
    for(const [key,text] of items)n.add(new Option(text,key))
    n.value=value
    n.onchange=()=>onchange(n.value)
    return field(label,n)
  }
  function number(label,object,key,max=9999,min=0){
    const n=el('input')
    Object.assign(n,{type:'number',required:true,min,max,step:1,value:object[key]??0})
    n.oninput=()=>{
      if(n.validity.valid)object[key]=n.valueAsNumber
      render()
    }
    return field(label,n)
  }
  function group(heading){
    const section=el('section')
    section.append(el('h2',heading))
    return section
  }
  function fold(text,open=false){
    const f=el('details')
    f.open=open
    f.append(el('summary',text))
    return f
  }
  // 这里只展示索引的条件标签。实验页可能正在编辑概率，勿在输入旁写死快照数值。
  function skillInfo(g){
    const meta=SkillMechanics.entries[g.id],out=box('synMeta')
    if(!meta){out.append(el('span','尚未核实触发条件'));return out}
    for(const t of [...new Set([...meta.events,...meta.conditions])])out.append(el('span',t))
    if(meta.effects.length)out.append(el('small',meta.effects.join(' · ')))
    return out
  }
  function load(kind){
    const sample=(role,style,will,values)=>({role,style,will,values,counts:{}})
    s=structuredClone(input.live)
    hasLayout=!!input.plan&&kind==='live'
    origin=hasLayout?'当前摆法'+(input.advised?' · 建议风格':' · 选定风格'):
      '工作台面板 · 尚未配装'+(input.subset?' · 暂取主手优先的前 '+s.team.length+' 人':'')
    if(hasLayout&&input.scenario)origin+=' · '+input.scenario
    if(kind!=='live'){
      s.enemy=[...LineupRank.options().enemy];s.won=s.lost='';s.lead=-1;delete s.state
      hasLayout=false
      origin=kind==='pair'?'门槛示例 · 假设面板':'累计示例 · 假设面板'
      s.logic=400
      if(kind==='pair'){
        s.team=[sample(90004001,2,300,[500,510,350,400]),sample(90003001,2,630,[475,370,400,320])]
        s.cards=['放手一搏','暴言']
      }else{
        s.team=[sample(90005001,1,150,[290,410,250,420])]
        s.team[0].counts.dodge=3
        s.cards=['连吃带拿']
      }
      const ids={'放手一搏':'vc:92404','暴言':'vc:93401','连吃带拿':'vc:93203'}
      s.cards=s.cards.map(n=>Object.values(cards).find(c=>c.id===ids[n]))
        .filter(c=>c?.trait).map(c=>c.name)
    }
    if(!s.team.length)return
    tab=0
    id('synResults').replaceChildren()
    controls()
  }
  function controls(){
    const side=id('synInputs')
    id('synResults').querySelectorAll('.synIndex').forEach((n,i)=>{n.open=i===tab})
    side.replaceChildren()
    id('synOrigin').textContent=origin+'　/　'+source
    const actors=group('上阵角色'),tabs=box('synTabs')
    s.team.forEach((t,i)=>{
      const b=button(title(t),()=>{tab=i;controls()})
      b.setAttribute('aria-pressed',i===tab)
      tabs.append(b)
    })
    if(s.team.length<3){
      const b=button('＋',()=>{
        const c=RoleCatalog.find(c=>!s.team.some(t=>t.role===c.id))
        s.team.push({role:c.id,style:c.styles[0].id,will:0,values:[0,0,0,0],counts:{}})
        tab=s.team.length-1
        hasLayout=false;s.compare='traits';origin='自定义阵容 · 试算面板'
        controls()
      })
      b.setAttribute('aria-label','添加试算角色')
      tabs.append(b)
    }
    const t=s.team[tab],role=roleOf(t),roster=box('synPick')
    roster.append(select('角色',[[0,'选择角色'],...RoleCatalog.filter(c=>!s.team.some((m,i)=>i!==tab&&m.role===c.id))
      .map(c=>[c.id,c.name])],t.role||0,k=>{
        t.role=Number(k);t.style=roleOf(t)?.styles[0].id;t.resources={};delete t.cat;controls()
      }),
      select('机体风格',role?.styles.map(x=>[x.id,x.name])||[],t.style,k=>{t.style=Number(k);t.resources={};delete t.cat;controls()}),
      number('意志',t,'will'))
    const stats=box('synQuad')
    types.forEach((key,i)=>stats.append(number(key,t.values,i,99999)))
    const counters=fold('事件次数与受伤量 · '+title(t),!!t.counts.dodge)
    const fields=box('synEvents')
    for(const [k,name] of Object.entries(Synergy.events))fields.append(number(name+(k==='guardDamage'?'量':''),t.counts,k,999999))
    counters.append(el('p','只填本人实际发生的次数或伤害量。按同一档位、同一回合且未消耗层数试算。'),fields)
    const state=box('synPair')
    state.append(select('主手位置',[[-1,'未指定'],...s.team.map((m,i)=>[i,title(m)])],s.lead??-1,k=>{s.lead=Number(k);render()}),
      number('本人已损失抗压（%）',t,'lossPct',100))
    actors.append(tabs,roster,el('p',hasLayout?'配装后四项拼点，已含相邻心得卡的加成。':'输入判定前的四项拼点，暂不含特殊格增益。'),stats,state,counters)
    if(t.role===90009001&&t.style===1){
      actors.append(select('抗压喵状态',[['','未指定'],['pillar','菲柱喵'],['gloom','玉玉喵']],t.cat||'',k=>{t.cat=k;render()}),
        el('p','请填状态生效前的格挡。试算时先计算卡牌百分比，再增减固定点数。'))
    }
    if(s.team.length>1)actors.append(button('移除此人',()=>{
      if(s.lead===tab)s.lead=-1
      else if(s.lead>tab)s.lead--
      s.team.splice(tab,1);tab=0;hasLayout=false;s.compare='traits';origin='自定义阵容 · 试算面板';controls()
    },'synRemove'))
    const traits=group('特殊格特性'),modes=box('synPair')
    modes.append(number('芯盒逻辑',s,'logic',29997),select('对抗结果',[['','常态 · 尚未胜出'],...types.map(k=>[k,k+'策略胜出后']),
      ...types.map(k=>['-'+k,k+'策略失利后'])],s.won||(s.lost?'-'+s.lost:''),k=>{
        s.won=k.startsWith('-')?'':k;s.lost=k.startsWith('-')?k.slice(1):'';render()
      }))
    traits.append(modes)
    if(hasLayout)traits.append(select('比较范围',[['traits','固定配装，仅开关特殊格特性'],['layout','配装前后，仅相邻卡拼点'],['all','配装前 → 配装并激活特性']],
      s.compare,k=>{s.compare=k;controls()}))
    const chips=box('synChips')
    for(const name of s.cards){
      const remove=button(name+' ×',()=>{s.cards=s.cards.filter(x=>x!==name);controls()})
      remove.setAttribute('aria-label','移除特性 '+name)
      chips.append(remove)
    }
    const options=Object.values(cards).filter(c=>c.trait&&!s.cards.includes(c.name))
      .map(c=>[c.name,c.name+' · '+c.kind])
    const add=select('试加特性',[['','选择心得卡…'],...options],'',name=>{if(name){s.cards.push(name);controls()}})
    if(s.compare!=='layout'){
      const stack=el('input')
      stack.type='checkbox';stack.checked=!!s.stacks
      stack.onchange=()=>{s.stacks=stack.checked;render()}
      const check=el('label',null,'synStack')
      check.append(stack,'将已填写事件的累计百分比计入拼点')
      traits.append(chips,add,check,el('p','每种特性只计一次。试加特性不改变星数与邻接关系，不检查持卡和空位。'))
    }else traits.append(el('p','当前只比较配装前后拼点，暂不计算特殊格。'))
    const enemy=group('对手面板'),e=box('synQuad')
    types.forEach((key,i)=>e.append(number('敌方'+key,s.enemy,i,99999)))
    enemy.append(e,el('p','默认值为假设数据，可按实际对手调整。'))
    side.append(actors,traits,enemy)
    render()
  }
  function panel(snap){
    const sect=group('拼点变化'),grid=box('synGrid')
    grid.append(el('small','对象'),...types.map(k=>el('small',k)))
    for(const [i,t] of [...s.team,null].entries()){
      const label=el('strong',t?title(t):'对手')
      if(t)label.append(el('small',roleOf(t)?.styles.find(x=>x.id===t.style)?.name))
      grid.append(label)
      for(const j of [0,1,2,3]){
        const a=(t?snap.before.team[i]:snap.before.enemy)[j],b=(t?snap.after.team[i]:snap.after.enemy)[j]
        const cell=el('span',fmt(b),a!==b?'synValue':'')
        if(a!==b)cell.append(el('small','原 '+fmt(a)))
        grid.append(cell)
      }
    }
    sect.append(grid)
    return sect
  }
  function tests(out){
    const list=group('技能条件'),head=box('synSummary')
    const gain=out.checks.filter(c=>c.change>0).length,loss=out.checks.filter(c=>c.change<0).length
    head.append(el('span','改善 '+gain,'synUp'),el('span','受限 '+loss,'synDown'),
      el('span','不变 '+(out.checks.length-gain-loss)))
    list.firstChild.append(head)
    const grid=box('synChecks')
    const verdict=x=>x.tier??(x.rank!=null?x.rank+' 档':x.pass?'达标':'未达标')
    for(const c of out.checks){
      const line=box('synCheck'),name=box('synName')
      name.append(el('strong',c.name),el('small',title(s.team[c.i])),
        el('span',c.change>0?'改善':c.change<0?'受限':verdict(c.after),c.change>0?'synUp':c.change<0?'synDown':''))
      line.append(name,el('p',c.after.label))
      const math=box('synMath')
      for(const [x,k] of [[c.before,'原'],[c.after,'现']]){
        const part=el('div',k+'　'+x.check)
        part.append(el('b',verdict(x)+(x.probability!=null?' · '+percent(x.probability):'')))
        math.append(part)
      }
      line.append(math)
      if(SkillMechanics.entries[c.id]?.status==='partial')line.append(el('small','按现有配置试算，部分条件待核实','synReview'))
      grid.append(line)
    }
    if(!out.checks.length)list.append(el('p','当前意志下没有可直接比较的属性门槛。可在下方查看事件收益和已解锁的技能，或调整左侧角色与意志。'))
    else list.append(grid)
    for(const chain of out.chains){
      const row=box('synChain')
      row.append(el('strong','鲨影奇袭 → 鲨鳍连拍'),el('b',percent(chain.before)+' → '+percent(chain.after)),
        el('p','每次合格追击协助，假设强化直伤满足后续判定，按两段标称概率相乘。未计连续未触发修正。'))
      list.append(row)
    }
    if(out.checks.length)list.append(el('p','仅比较属性分支，假定事件、位置与资源条件均已满足。百分比为单次标称概率，未换算实战胜率。'))
    return list
  }
  function coverage(out){
    const list=group('条件覆盖范围'),bar=box('synPair')
    bar.append(select('变化的属性',types.map((k,i)=>[i,'敌方'+k]),s.sweep,k=>{s.sweep=Number(k);render()}),
      number('每档间隔',s,'step',9999,1))
    const values=box('synSamples')
    values.style.setProperty('--n',out.samples.length)
    values.append(el('small','敌方'+types[s.sweep]),...out.samples.map(x=>el('small',x)),el('small','达标数'))
    for(const c of out.checks){
      values.append(el('strong',c.name))
      const total=i=>c.coverage.filter(a=>a[i]).length
      for(const [a,b] of c.coverage)values.append(el('i',a===b?b?'✓':'–':b?'＋':'−',a===b?b?'keep':'':b?'synUp':'synDown'))
      values.append(el('b',total(0)+' → '+total(1)))
    }
    list.id='synSweep'
    list.append(bar,values,el('p','固定其他属性，在当前值上下各取三档。✓ 始终达标，– 均未达标，＋ 新增，− 失去。样本等距取值，不代表实际对手分布。'))
    return list
  }
  function effects(out){
    const list=group('特性与事件收益')
    if(s.compare!=='layout')out.active.forEach((m,i)=>{
      const item=box('synEffect'),titleRow=box('synName')
      titleRow.append(el('strong',m.name),el('small',m.unknown?'仅预览':m.win?'强化档':'常态档'),
        el('span',m.panel?'已计入拼点':m.note?'事件估算':'效果预览'))
      item.append(titleRow,el('p',m.label||'请检查特性参数'))
      if(m.note)item.append(el('b',m.note))
      if(m.panel){
        const diff=out.impacts[i]
        item.append(el('p',diff.length?'固定其余特性，本卡使'+diff.map(c=>'「'+c.name+'」'+(c.change>0?'改善':'受限')).join('、')+'。':
          '单独撤下此特性，当前技能门槛不变。'))
      }
      if(m.unknown)item.append(el('p','该模板或数值尚未核实，未纳入门槛计算。'))
      list.append(item)
    })
    for(const trace of out.traces){
      const item=box('synEffect')
      item.append(el('strong',title(s.team[trace.i])+' · '+trace.name),el('p',trace.text))
      list.append(item)
    }
    if(list.children.length===1)list.append(el('p','暂无事件估算。选择特性或填写本人事件次数后，可查看对应收益。'))
    list.append(el('p','事件估算与技能自身收益单列。多张卡共同解锁一个条件时，各卡贡献不可直接相加。'))
    return list
  }
  function alternatives(out){
    const list=group('还可以试哪些特性')
    list.append(el('p','在当前面板上试加一张，或找出单张都无法改善该门槛的两卡组合。仅检验四项拼点变化，未检查库存与特殊格数量。'))
    const more=fold('查看其余 '+(out.options.length-3)+' 种选择')
    out.options.forEach(({names,changes},i)=>{
      const row=box('synOption')
      row.append(button('＋ '+names.join('、'),()=>{
        s.cards.push(...names);controls()
        id('synResults').scrollIntoView({block:'start'})
      }))
      for(const change of changes)row.append(el('span',change.name+(change.change>0?' 改善':' 受限'),change.change>0?'synUp':'synDown'))
      ;(i<3?list:more).append(row)
    })
    if(out.options.length>3)list.append(more)
    return list
  }
  function resources(out){
    const list=group('资源与次数门槛')
    list.id='synResources'
    list.append(el('p','可选填技能判定时的实际数值。这里只检查资源条件，不推测是否发生对应事件，也不会把回复的行动值直接当成已消耗量。'))
    const groups=new Map()
    for(const req of out.needs){
      const key=req.i+'-'+req.key
      if(!groups.has(key))groups.set(key,[])
      groups.get(key).push(req)
    }
    for(const group of groups.values()){
      const {i,key,label,limit}=group[0],t=s.team[i],row=box('synNeed')
      const n=el('input')
      Object.assign(n,{type:'number',min:0,max:limit,step:key==='spent'?'any':1,value:t.resources?.[key]??'',placeholder:'未填写'})
      n.oninput=()=>{
        t.resources??={}
        if(n.validity.valid)t.resources[key]=n.value===''?null:n.valueAsNumber
        if(!n.validity.valid)return
        const updated=Synergy.evaluate(s,file,cards)
        renderSkills(updated)
        for(const q of group){
          const next=updated.needs.find(x=>q.id===x.id&&q.i===x.i)
          id('synReq'+i+'-'+q.id).textContent=next.result??''
        }
      }
      row.append(field(title(t)+' · '+label,n))
      const data=box()
      for(const q of group){
        const line=el('p',q.name+'　'+q.rule),res=el('strong',q.result)
        res.id='synReq'+i+'-'+q.id
        line.append(res)
        data.append(line)
      }
      row.append(data)
      list.append(row)
    }
    for(const [i,t] of s.team.entries()){
      const entry=file.entries.find(e=>e.role===t.role&&e.style===t.style)
      const fields=box('synEvents')
      for(const {key,label,limit,step} of SkillEffects.inputs(entry,t)){
        if(groups.has(i+'-'+key))continue
        const n=el('input')
        Object.assign(n,{type:'number',min:0,max:limit,step,value:t.resources?.[key]??'',placeholder:'未填写'})
        n.oninput=()=>{
          if(!n.validity.valid)return
          t.resources??={}
          t.resources[key]=n.value===''?null:n.valueAsNumber
          renderSkills(out)
        }
        fields.append(field(title(t)+' · '+label,n))
      }
      if(fields.children.length)list.append(fields)
    }
    return groups.size||list.querySelector('input')?list:null
  }
  function renderSkills(out){
    const result=id('synResults'),old=result.querySelector('.synSkillList')
    const previous=[...result.querySelectorAll('.synIndex')].map(x=>x.open)
    if(old)old.replaceWith(index(out,previous))
  }
  function index(out,previous){
    const list=group('技能与特性关联')
    list.className='synSkillList'
    list.append(el('p','按当前试算面板、已填事件和资源查看最高已解锁等级。条件收益按单次机会或已填次数估算，功能说明不直接换算为伤害。'))
    out.entries.forEach((nodes,i)=>{
      const actor=s.team[i],section=fold(title(actor)+' · '+(roleOf(actor)?.styles.find(x=>x.id===actor.style)?.name||'待选')+'　'+nodes.length+' 项',
        previous[i]??i===tab)
      section.className='synIndex'
      const entry=file.entries.find(e=>e.role===actor.role&&e.style===actor.style)
      const rows=entry?SkillEffects.evaluate(entry,actor,{...out.after,i,lead:s.lead??-1,won:s.won,lost:s.lost,
        ...s.state,frontGuardRatio:1-(s.team[0]?.lossPct??0)/100,
        lostRatio:(actor.lossPct??0)/100,
        attack:actor.attack,pressure:actor.resources?.maxGuard??actor.pressure}).rows:[]
      for(const [j,g] of nodes.entries()){
        const meta=SkillMechanics.entries[g.id]
        const line=box('synSkill')
        line.append(el('strong',g.name),el('small',g.will+' 意志 · Lv.'+g.level))
        if(meta){
          line.append(skillInfo(g))
          const row=rows.find(r=>r.id===g.id)
          if(row)line.append(el('p',({exact:'数值计算',conditional:'条件试算',utility:'功能判定'})[row.mode]+
            (row.ready===false?' · 条件未满足':row.ready==null?' · 前提待确认':'')+'　'+row.text,'synCalc'))
          const related=out.related[i][j]
          if(related.length)line.append(el('p','相关特性　'+related.map(x=>x.name+'（'+x.reasons.join('、')+'）').join('、'),'synRel'))
          const info=['作用对象　'+meta.targets.join('、')]
          if(meta.resources.length)info.push('关联资源　'+meta.resources.join('、'))
          line.append(el('p',info.join('　 /　 ')))
          const notes=row?.notes||meta.notes
          if(notes.length)line.append(el('small',notes.join('，'),'synReview'))
        }
        section.append(line)
      }
      list.append(section)
    })
    return list
  }
  function render(){
    const result=id('synResults')
    const invalid=id('synergyLab').querySelector('#synInputs input:invalid, #synSweep input:invalid')
    id('synInvalid').hidden=!invalid
    result.classList.toggle('synStale',!!invalid)
    if(invalid)return
    const previous=[...result.querySelectorAll('.synIndex')].map(x=>x.open)
    const out=Synergy.evaluate(s,file,cards)
    const sections=[panel(out),tests(out),effects(out)]
    const inputs=resources(out)
    if(inputs)sections.push(inputs)
    if(out.options.length)sections.push(alternatives(out))
    if(out.checks.length){
      const sweep=coverage(out)
      if(id('synSweep')?.contains(document.activeElement)){
        // 只更新取样值，保留正在编辑的输入框和焦点。
        id('synSweep').querySelector('.synSamples').replaceWith(sweep.querySelector('.synSamples'))
        return
      }
      sections.push(sweep)
    }
    sections.push(index(out,previous))
    result.replaceChildren(...sections)
  }
  function open(game,plan,styles,values,label,library,trial){
    const root=id('synergyLab')
    root.replaceChildren()
    if(values.version!==SkillMechanics.version){
      root.append(el('p','技能索引与角色快照不匹配，请刷新页面后重试。'));return
    }
    const live=Synergy.fromGame(game,plan,styles)
    const order=plan?.rank?.members
    if(order){
      live.team=order.map(m=>live.team.find(t=>t.index===m.index))
      live.enemy=[...trial.enemy]
      live.won=trial.won
      live.lost=trial.lost
      live.state={hpRatio:1,enemyHpRatio:1,enemyGuardRatio:1}
      for(const t of live.team)t.lossPct=0
    }
    live.lead=live.team.findIndex(t=>t.index===(plan?.rank?.lead??game.strategy.lead))
    input={live,plan,advised:!!styles,scenario:order?trial.label:null,subset:!plan&&live.team.length<game.people.length}
    file=values;cards=library;source=label
    const bar=el('section',null,'synHero'),text=box(),actions=box('labInline')
    const note=el('p');note.id='synOrigin'
    text.append(el('h2','技能与心得卡协同'),note)
    for(const [k,name] of [['live',plan?'重新载入摆法':'载入工作台'],['pair','七海与星瞳示例'],['dodge','扇宝示例']])
      actions.append(button(name,()=>load(k)))
    bar.append(text,actions)
    const grid=box('synLayout'),side=box(),results=box()
    side.id='synInputs';results.id='synResults'
    const warning=el('p','数值无效，暂时保留上次结果。请核对红框内的输入。')
    warning.id='synInvalid';warning.hidden=true
    grid.append(side,results)
    const noteText='本页为独立试算，离开即重置。默认只比较开场或胜出档，累计事件由你填写。智能配队另用统一事件样本评分，修改本页不会改变已算出的方案。'
    root.append(bar,el('p',noteText,'synIntro'),warning,grid)
    load('live')
  }
  return {open,skillInfo}
})()
