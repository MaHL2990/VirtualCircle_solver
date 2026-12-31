// 编辑器只保存相对原始卡库的改动。表单和函数选择器共同编辑同一份卡牌草稿。
const CardEditor=(()=>{
  let data,base,install,storageKey,storedText=null,backup,active,selected,draft,picture,art
  let dirty=false,busy=false,recovery=false,filter=0,tab=0,traitLogic=0
  const el=(tag,cls,text)=>{
    const n=document.createElement(tag)
    if(cls)n.className=cls
    if(text!==undefined)n.textContent=text
    return n
  }
  function button(text,click,cls='',title){
    const b=el('button',cls,text)
    b.type='button'
    b.onclick=click
    if(title){b.title=title;b.setAttribute('aria-label',title)}
    return b
  }
  function labeled(label,control,cls){
    const field=el('label',cls,label)
    field.append(control)
    return field
  }
  function input(label,value,apply,attrs={}){
    const field=el('input')
    Object.assign(field,{value,autocomplete:'off',spellcheck:false,...attrs})
    field.setAttribute('aria-label',label)
    field.oninput=()=>{apply(field.value);changed()}
    return field
  }
  function select(label,items,value,apply){
    const field=el('select')
    field.setAttribute('aria-label',label)
    for(const [id,text] of Object.entries(items))field.add(new Option(text,id))
    field.value=value
    field.onchange=()=>{apply(field.value);changed()}
    return field
  }
  function message(text,state=''){
    $('ceMessage').textContent=text
    $('ceMessage').className=state
  }
  const empty=()=>({format:'vcircle.library.1',base:base.id,cards:{},images:{}})
  const own=id=>Object.hasOwn(base.cards,id)
  const modified=id=>Object.hasOwn(backup.cards,id)||Object.hasOwn(backup.images,id)
  const object=v=>v&&typeof v==='object'&&!Array.isArray(v)
  const json=v=>JSON.stringify(v)
  const same=(a,b)=>json(a)===json(b)
  const nextId=()=>'user:'+crypto.getRandomValues(new Uint32Array(3)).join('-')
  const effect=()=>({op:'addStars',to:'self',value:1})
  const rarities=()=>Object.entries(base.rarities).sort((a,b)=>a[1].cap-b[1].cap)
  function blank(){
    return {name:'',kind:Object.hasOwn(base.kinds,'break')?'break':Object.keys(base.kinds)[0],rarity:rarities()[0][0],
      levels:Array.from({length:9},(_,i)=>({level:i+1,stars:i+1,bonuses:{}})),trait:null,
      rules:[{id:'r1',effects:[effect()]}]}
  }

  // 图片独立放在浏览器端，校验和求解只发送发生变化的卡牌定义。
  async function validate(cards){
    let result
    if(window.validateCardLibrary)result=await window.validateCardLibrary(cards)
    else{
      const response=await fetch('/card-library',{method:'POST',headers:{'Content-Type':'application/json'},
        body:json({cardOverrides:cards})})
      result=await response.json()
    }
    if(result.error)throw Error(result.error)
    if(!result.cards||!result.dbVersion||!result.variants)throw Error('服务版本过旧，请重新启动计算器。')
    return result
  }
  async function activate(next,initial=false,checked=null){
    if(next?.format!=='vcircle.library.1'||next.base!==base.id||!object(next.cards)||!object(next.images))
      throw Error('请选择本卡库导出的 JSON 备份。')
    const {cards,images}=next
    const combined={...base.cards,...cards}
    for(const [id,src] of Object.entries(images)){
      if(!Object.hasOwn(combined,id)||!CardArt.valid(src))throw Error('卡图无效或超过大小限制。')
    }
    const result=checked||await validate(cards)
    for(const c of Object.values(result.cards)){
      c.aliases=combined[c.id].aliases||[]
      const src=images[c.id]
      c.image=src||CardArt.builtin(c.id)
      if(!src||CardArt.isBuiltin(src))continue
      const prior=data.cards[c.name]
      c.iconCode=prior?.image===src?prior.iconCode:await CardArt.feature(src)
    }
    const clean={...empty(),cards,images}
    const nextData={cards:result.cards,variants:result.variants,dbVersion:result.dbVersion,
      cardOverrides:Object.keys(cards).length?cards:null}
    const ok=install(nextData,()=>{
      if(initial)return
      const text=json(clean)
      if(localStorage.getItem(storageKey)!==storedText)
        throw Error('另一窗口已修改卡库，请先刷新页面。')
      try{localStorage.setItem(storageKey,text)}
      catch{throw Error('本机存储不可用或空间不足，未保存。请先导出备份或减少卡图。')}
      storedText=text
    })
    if(!ok)return false
    recovery=false
    backup=clean
    active={...base,cards:combined}
    return true
  }
  function draftBackup(){
    const card=structuredClone(draft)
    card.name=card.name.trim()
    if(!card.name)throw Error('请先填写卡名。')
    if(card.trait&&Object.values(card.trait.params).flat().some(v=>!Number.isFinite(v)))
      throw Error('特性中有空白或无效的数值，请补全后再保存。')
    if(Object.values(data.cards).some(c=>c.id!==selected&&c.name===card.name))
      throw Error('已有同名卡牌，请换一个卡名。')
    const cards={...backup.cards},images={...backup.images}
    if(same(base.cards[selected],card))delete cards[selected]
    else cards[selected]=card
    if(picture)images[selected]=picture
    else delete images[selected]
    return {...empty(),cards,images}
  }
  async function task(fn){
    if(busy)return
    busy=true
    $('cardEditor').querySelector('.ceBody').inert=true
    $('ceNew').disabled=true
    message('正在校验卡库…')
    try{await fn()}
    catch(err){message(err.message||'操作失败，请检查本地服务。','ceError')}
    finally{
      busy=false
      $('cardEditor').querySelector('.ceBody').inert=false
      $('ceNew').disabled=false
    }
  }
  function save(apply){
    task(async()=>{
      if(apply&&recovery)throw Error('原备份未能加载。请先导出备份，刷新重试或从备份导入后再保存。')
      const next=draftBackup()
      const result=await validate(next.cards)
      const card=result.cards[draft.name.trim()]
      if(!apply){
        message('校验通过 · Lv.'+card.level+'　'+card.rule,'ceGood')
        return
      }
      if(!await activate(next,false,result)){message('已取消，草稿保留。');return}
      const currentTab=tab
      $('ceSearch').value=''
      filter=own(selected)?0:2
      load(selected,undefined,currentTab)
      $('choose').value=card.name
      showCard()
      message('「'+card.name+'」已保存。可在持卡或商店中添加。','ceGood')
    })
  }
  function remove(){
    const reset=own(selected)
    const verb=reset?'恢复内置版本':'删除这张自定义卡牌'
    if(!confirm('确定'+verb+'？卡图和未保存的改动也会移除。'))return
    task(async()=>{
      const next=structuredClone(backup)
      delete next.cards[selected]
      delete next.images[selected]
      if(!await activate(next)){message('已取消，草稿保留。');return}
      filter=0
      $('ceSearch').value=''
      load(reset?selected:firstCard())
      message(reset?'已恢复内置版本。':'已删除卡牌。','ceGood')
    })
  }
  function download(){
    const file=new Blob([storedText??json(backup)],{type:'application/json'})
    const a=el('a')
    a.href=URL.createObjectURL(file)
    a.download='vcircle-cards-'+new Date().toISOString().slice(0,10)+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    message('已导出已保存的改动和卡图，不含当前草稿。')
  }
  function restore(file){
    if(!file||!canDiscard())return
    task(async()=>{
      if(file.size>8*1024*1024)throw Error('备份超过 8 MB。')
      const next=JSON.parse(await file.text())
      if(next?.format!=='vcircle.library.1'||!object(next.cards)||!object(next.images))
        throw Error('文件格式不符，请选择由心得卡库导出的备份。')
      if(!confirm('用备份中的 '+Object.keys(next.cards).length+' 项卡牌改动和 '+Object.keys(next.images).length+
        ' 张卡图替换本浏览器的全部自定义内容？')){message('已取消导入。');return}
      if(!await activate(next)){message('已取消导入。');return}
      filter=0
      $('ceSearch').value=''
      load(Object.keys(next.cards)[0]||Object.keys(next.images)[0]||firstCard())
      message('已导入并应用卡库备份。','ceGood')
    })
  }
  function firstCard(){
    return data.cards['记仇']?.id||Object.keys(active.cards)[0]
  }
  function canDiscard(){
    return !busy&&(!dirty||confirm('当前卡牌有未保存的修改，确定放弃？'))
  }
  function changed(){
    dirty=true
    $('ceSave').disabled=false
    $('ceName').textContent=draft.name||'未命名卡牌'
    message('有未保存的修改')
  }
  function strip(id,index){
    ;[...$(id).children].forEach((b,i)=>b.setAttribute('aria-pressed',i===index))
  }
  function list(reveal=false){
    strip('ceFilters',filter)
    const target=$('ceList')
    target.replaceChildren()
    const matches=CardPicker.search(data.cards,$('ceSearch').value)
    for(const name of matches){
      const c=data.cards[name],id=c.id
      if(filter===1&&(!own(id)||!modified(id))||filter===2&&own(id))continue
      const b=button('',()=>{
        if(id!==selected&&canDiscard())load(id)
        $('cardEditor').classList.remove('browsing')
      },'ceEntry')
      const thumb=c.image?CardPicker.thumbnail(c.image):el('span','ceKind t'+['break','block','crit','dodge'].indexOf(c.kindId),c.kind[0])
      const label=el('span','ceEntryName',name)
      b.title=name
      b.setAttribute('aria-current',id===selected)
      b.append(thumb,label)
      if(modified(id))b.append(el('span','ceMark',own(id)?'改':'新'))
      b.append(el('i','ceDot '+active.cards[id].rarity))
      target.append(b)
    }
    if(!target.childElementCount)target.append(el('p','ceEmpty',filter?'暂无匹配的卡牌':'未找到相关卡牌'))
    $('ceCount').textContent=Object.keys(data.cards).length+' 张'
    if(reveal)target.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'})
  }
  function create(copy){
    if(!copy&&!canDiscard())return
    if(copy&&dirty&&!confirm('将当前草稿和卡图复制到新卡，原卡保留上次保存的版本。继续吗？'))return
    const card=copy?structuredClone(draft):blank()
    if(copy){
      const name=card.name.slice(0,40)+'副本'
      card.name=name
      for(let n=2;Object.hasOwn(data.cards,card.name);n++)card.name=name+n
    }
    load(nextId(),card,0,copy?(picture||CardArt.builtin(selected)):'')
    $('ceCardName').focus()
    $('ceCardName').select()
  }
  function load(id,newCard,currentTab=0,newImage=''){
    selected=id
    draft=newCard??structuredClone(active.cards[id])
    picture=backup.images[id]||newImage
    $('cardEditor').classList.remove('browsing')
    $('ceName').textContent=draft.name||'新建心得卡'
    $('ceOrigin').textContent=newCard?'新卡':own(id)?modified(id)?'已修改':'内置':'自定义'
    $('ceRemove').hidden=!modified(id)
    $('ceRemove').textContent=own(id)?'恢复内置':'删除'
    dirty=!!newCard
    $('ceSave').disabled=!dirty
    list(true)
    art=CardArt.mount($('ceArt'),{id,image:picture,onChange:src=>{picture=src;changed()}})
    basics()
    renderTab(currentTab)
    $('ceScroll').scrollTop=0
    message(recovery?'原备份未加载，请导出检查或重新导入。':newCard?'新卡保存后可在计算器中选用。':own(id)?'修改仅保存在本浏览器，可恢复内置版本。':'已保存至本浏览器。')
  }

  function basics(){
    const name=input('卡牌名称',draft.name,s=>draft.name=s,{id:'ceCardName',maxLength:48,placeholder:'填写卡牌名称'})
    const kind=select('卡牌类型',base.kinds,draft.kind,s=>{draft.kind=s;renderTab(tab)})
    const options=Object.fromEntries(rarities().map(([k,v])=>
      [k,(k==='orange'?'黄色':v.name)+(draft.cap?'':' · '+v.cap+'★')]))
    const rarity=select('品质',options,draft.rarity,s=>{draft.rarity=s;rarity.className=s})
    rarity.className=draft.rarity
    const fields=$('ceFields')
    const limit=draft.cap?'品质 · 上限 '+draft.cap+'★':'品质与星数上限'
    fields.replaceChildren(labeled('卡牌名称',name,'ceWide'),labeled('类型',kind),labeled(limit,rarity))
  }
  function renderTab(i){
    tab=i
    strip('ceTabs',tab)
    const panel=$('cePanel')
    panel.replaceChildren()
    ;[rules,levels,trait,variables][tab](panel)
  }
  function rerender(){
    changed()
    renderTab(tab)
  }
  function intro(panel,hint,action){
    const row=el('div','ceIntro')
    row.append(el('span','',hint))
    if(action)row.append(action)
    panel.append(row)
  }
  function unique(prefix,keys){
    let i=1
    while(keys.includes(prefix+i))i++
    return prefix+i
  }
  function expression(label,type,value,apply,letName){
    const row=el('div','ceExpr '+type)
    const title=el('span','ceLabel',label)
    const raw=input(label+'表达式',value??'',set,{maxLength:512,placeholder:type==='condition'?'留空为始终触发':'输入表达式'})
    const options=()=>({library:{...active,cards:{...active.cards,[selected]:draft}},card:draft,type,letName,value:raw.value})
    const choose=button('',()=>{
      RulePicker.open({...options(),onApply:v=>{
        raw.value=type==='condition'&&v==='true'?'':v
        set(raw.value)
        changed()
      }})
    },'cePick',label+' · 选择函数')
    const text=el('span','ceMeaning'),fx=el('span','ceFx','选择函数')
    choose.append(text,fx)
    function describe(){
      const result=raw.value?RulePicker.describe(options()):type==='condition'?'始终触发':''
      text.textContent=result||raw.value||'请选择'
      choose.classList.toggle('ceUnknown',!result)
      choose.title=raw.value||'无附加条件'
    }
    function set(v){
      const s=v.trim()
      apply((type==='value'||type==='any')&&/^\d{1,9}$/.test(s)?Number(s):s)
      describe()
    }
    describe()
    row.append(title,choose,raw)
    return row
  }
  function toggleManual(box){
    const b=button('手写',()=>{
      const show=box.classList.toggle('ceManual')
      b.setAttribute('aria-pressed',show)
      b.textContent=show?'收起手写':'手写'
      if(show)box.querySelector('.ceExpr input')?.focus()
    },'ceLink')
    return b
  }
  function rules(panel){
    const items=draft.rules
    const next=()=>unique('r',items.map(r=>r.id))
    intro(panel,'基础星另计。规则按顺序结算，默认可叠加。',button('＋ 添加规则',()=>{
      items.push({id:next(),effects:[effect()]})
      rerender()
      panel.lastElementChild.scrollIntoView({block:'nearest'})
    },'ceAccent'))
    if(!items.length)panel.append(el('p','ceEmpty','暂无摆放规则，仅计算等级基础星和属性。'))
    items.forEach((rule,i)=>{
      const box=el('div','ceRule'),head=el('div','ceRuleHead')
      const move=step=>()=>{
        ;[items[i],items[i+step]]=[items[i+step],rule]
        rerender()
      }
      const up=button('↑',move(-1),'ceLink','上移规则'),down=button('↓',move(1),'ceLink','下移规则')
      up.disabled=!i
      down.disabled=i===items.length-1
      head.append(el('b','','规则 '+String(i+1).padStart(2,'0')),toggleManual(box),up,down,
        button('复制',()=>{items.splice(i+1,0,{...structuredClone(rule),id:next()});rerender()},'ceLink','复制规则'),
        button('删除',()=>{items.splice(i,1);rerender()},'ceLink ceDanger','删除规则'))
      box.append(head,expression('触发条件','condition',rule.when,v=>{if(v)rule.when=v;else delete rule.when}))
      rule.effects.forEach((item,n)=>{
        const area=el('div','ceEffect')
        area.append(expression('加星对象','target',item.to,v=>item.to=v),
          expression('加星数值','value',item.value,v=>item.value=v))
        if(rule.effects.length>1)area.append(button('×',()=>{
          rule.effects.splice(n,1)
          rerender()
        },'ceLink ceDanger','删除第 '+(n+1)+' 个效果'))
        box.append(area)
      })
      const foot=el('div','ceRuleFoot')
      foot.append(button('＋ 添加效果',()=>{rule.effects.push(effect());rerender()},'ceLink'))
      const group=el('details'),summary=el('summary','',rule.group?'互斥组 · '+rule.group:'互斥分组')
      const groupName=input('互斥组名称',rule.group||'',s=>{
        if(s.trim())rule.group=s.trim()
        else delete rule.group
        summary.textContent=rule.group?'互斥组 · '+rule.group:'互斥分组'
      },{placeholder:'例如 combo，留空可叠加'})
      group.append(summary,groupName,el('p','','同组只生效第一条命中规则。用小写字母开头，可含数字和下划线。'))
      foot.append(group)
      box.append(foot)
      panel.append(box)
    })
  }

  function levels(panel){
    const rows=draft.levels,stats=base.stats
    const columns=Object.keys(stats).filter(key=>rows.some(r=>Object.hasOwn(r.bonuses,key)))
    const available=Object.fromEntries(Object.entries(stats).filter(([k])=>!columns.includes(k)).map(([k,v])=>[k,v.name]))
    const add=select('添加属性',{'':'＋ 添加属性',...available},'',key=>{
      if(!key)return
      for(const row of rows)row.bonuses[key]=0
      renderTab(tab)
    })
    add.disabled=!Object.keys(available).length
    intro(panel,'每级单独填写。百分比填数值，例如 2.8 代表 2.8%。',add)
    const wrap=el('div','ceTable'),table=el('table'),header=table.createTHead().insertRow()
    header.append(el('th','','等级'),el('th','','基础星'))
    for(const key of columns){
      const stat=stats[key],th=el('th','',stat.name+(stat.unit==='pp'?' %':''))
      th.append(button('×',()=>{
        if(rows.some(r=>r.bonuses[key])&&!confirm('移除全部等级的「'+stat.name+'」属性？'))return
        for(const r of rows)delete r.bonuses[key]
        rerender()
      },'ceLink','移除'+stat.name))
      header.append(th)
    }
    for(const r of rows){
      const tr=table.insertRow()
      tr.append(el('td','','Lv.'+r.level))
      const numeric=(name,obj,k,step,max)=>{
        const field=input(r.level+'级'+name,obj[k]??'',s=>{if(!s&&obj===r.bonuses)delete obj[k];else obj[k]=s===''?null:Number(s)},
          {type:'number',min:0,step,max,placeholder:'0'})
        tr.insertCell().append(field)
      }
      numeric('基础星',r,'stars',1,99)
      for(const k of columns)numeric(stats[k].name,r.bonuses,k,1/stats[k].scale,1000)
    }
    wrap.append(table)
    const actions=el('div','ceActions')
    const more=button('＋ 新增等级',()=>{
      const last=rows.at(-1)
      rows.push({...structuredClone(last),level:last.level+1,stars:Math.min(99,last.stars+1)})
      rerender()
      $('cePanel').lastElementChild.scrollIntoView({block:'nearest'})
    })
    more.disabled=rows.at(-1).level>=99
    const less=button('移除末级',()=>{
      if(confirm('移除 Lv.'+rows.at(-1).level+' 的全部数据？')){rows.pop();rerender()}
    })
    less.disabled=rows.length<2
    actions.append(more,less)
    panel.append(wrap,actions)
  }
  const clampLogic=n=>Math.max(0,Math.min(3000,Math.trunc(n)||0))
  const tidy=n=>Number(n.toPrecision(15))
  // 图表和数字框共用所选节点。预览可取任意逻辑，修改只写入 50 的整数倍。
  function curveEditor(box,t,key,info,onChange,onSelect){
    const {name,unit,scale}=info
    const series=Array.isArray(t.params[key])
    const rawAt=i=>series?t.params[key][Math.min(i,t.params[key].length-1)]:t.params[key]
    const scaled=v=>Number.isFinite(v)?tidy(v*scale):''
    const controls=el('div','ceCurveControls')
    const amount=input(name+'数值','',v=>{
      const next=v===''?null:tidy(Number(v)/scale)
      if(series){
        const i=Number(nodes.value),values=t.params[key]
        while(values.length<=i)values.push(values.at(-1))
        values[i]=next
      }else t.params[key]=next
      onChange(false,series?50*Number(nodes.value):null)
    },{type:'number',step:'any',className:'ceAmount'})
    const nodes=el('select')
    nodes.setAttribute('aria-label','编辑逻辑节点')
    if(series){
      for(let i=0;i<=60;i++)nodes.add(new Option(String(50*i),i))
      nodes.onchange=()=>onSelect(50*Number(nodes.value))
      controls.append(labeled('逻辑节点',nodes))
    }
    const label=(series?'节点数值':'固定数值')+(unit?'（'+unit+'）':'')
    controls.append(labeled(label,amount))
    const mode=button(series?'改为固定值':'设为成长曲线',()=>{
      if(series&&!confirm('将整条曲线替换为当前节点的数值？保存前可放弃这次修改。'))return
      t.params[key]=series?rawAt(Number(nodes.value)):[t.params[key]]
      onChange(true)
      changed()
    },'ceLink')
    controls.append(mode)
    box.append(controls)
    const chart=el('div','ceChart'),graph=el('div','ceGraph')
    const min=el('span','ceMin'),max=el('span','ceMax'),cursor=el('i','ceCursor')
    const hint=el('small')
    const range=el('input')
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    const path=document.createElementNS(svg.namespaceURI,'polyline')
    if(series){
      svg.setAttribute('viewBox','0 0 600 100')
      svg.setAttribute('preserveAspectRatio','none')
      svg.setAttribute('aria-hidden','true')
      path.setAttribute('vector-effect','non-scaling-stroke')
      svg.append(path)
      Object.assign(range,{type:'range',min:0,max:3000,step:50})
      range.setAttribute('aria-label','选择成长曲线节点')
      range.oninput=()=>onSelect(Number(range.value))
      const ticks=el('div','ceTicks')
      for(const n of [0,1000,2000,3000])ticks.append(el('span','',n))
      graph.append(svg,cursor,range)
      chart.append(min,max,graph,ticks)
      box.append(chart,hint)
    }
    return ()=>{
      const i=Math.round(traitLogic/50)
      nodes.value=i
      if(document.activeElement!==amount)amount.value=scaled(rawAt(i))
      mode.disabled=!Number.isFinite(rawAt(i))
      if(!series)return
      const last=(t.params[key].length-1)*50
      hint.textContent=(traitLogic%50?'当前预览为插值，编辑时切换到最近的 '+(i*50)+' 节点。':'拖动曲线选择节点，每 50 点逻辑一个节点，中间值按比例计算。')+
        (last<3000?'逻辑超过 '+last+' 后沿用末值。':'')
      const values=Array.from({length:61},(_,j)=>scaled(rawAt(j)))
      const valid=!values.includes('')
      chart.style.visibility=valid?'':'hidden'
      if(!valid)return
      const lo=Math.min(...values),hi=Math.max(...values)
      const y=v=>hi===lo?50:(hi-v)/(hi-lo)*100
      min.textContent=lo+unit
      max.textContent=hi===lo?'':hi+unit
      path.setAttribute('points',values.map((v,j)=>10*j+','+y(v)).join(' '))
      cursor.style.left=i/60*100+'%'
      cursor.style.top=y(values[i])+'%'
      range.value=i*50
    }
  }
  function trait(panel){
    const enabled=el('input')
    enabled.type='checkbox'
    enabled.checked=!!draft.trait
    enabled.onchange=()=>{
      if(!enabled.checked&&!confirm('移除这张卡的特性和参数？')){enabled.checked=true;return}
      draft.trait=enabled.checked?{activation:'special',effect:'',normal:'',win:'',params:{}}:null
      rerender()
    }
    const title=el('label','ceCheck')
    title.append(enabled,' 放到特殊格上激活特性')
    const head=el('div','ceTraitHead')
    head.append(title,el('small','','无需相邻机体'))
    panel.append(head)
    const t=draft.trait
    if(!t){
      panel.append(el('p','','这张卡没有特殊格效果。勾选后可添加特性。'))
      return
    }
    const mechanics=typeof CardMechanics==='undefined'?null:CardMechanics
    const logic=el('input')
    Object.assign(logic,{type:'number',min:0,max:3000,step:1,value:traitLogic,id:'ceLogic'})
    logic.oninput=()=>{traitLogic=clampLogic(Number(logic.value));preview()}
    logic.onchange=()=>logic.value=traitLogic
    const logicBox=labeled('预览芯盒逻辑',logic)
    logicBox.title='上阵机体的逻辑之和，预览范围 0～3000。修改预览不影响配队。'
    head.append(logicBox)
    const summary=el('div','ceTraitSummary')
    summary.setAttribute('aria-live','polite')
    const tune=el('div','ceTune')
    panel.append(summary,tune)
    const raw=new Map()
    let spec,draw,selectedKey
    function preview(){
      const valid=Object.values(t.params).flat().every(Number.isFinite)
      const p=valid&&mechanics?.preview(draft,traitLogic)
      summary.replaceChildren()
      if(!p){
        summary.append(el('small','',!valid?'请补全特性数值。':mechanics?'请在下方核对特性模板和参数。':'特性预览未载入，请刷新后重试。'))
      }else{
        const top=el('div','ceTraitTitle')
        top.append(el('b','',p.effect||'请填写效果说明'))
        if(spec)top.append(el('small','',spec.trigger+' · '+spec.target))
        summary.append(top)
        const start=mechanics.preview(draft,0),end=mechanics.preview(draft,3000)
        for(const phase of ['normal','win']){
          const win=phase==='win'
          const block=el('div',win?'ceWin':'ceNormal')
          const condition=win?spec?.winTrigger||base.kinds[draft.kind]+'策略胜出后':'常态效果'
          const values=el('div','ceTraitValues')
          values.append(el('strong','',p[phase]||'待填写'))
          if(start&&end&&start[phase]!==end[phase]&&Math.max(start[phase].length,end[phase].length)<=9){
            const growth=el('small','','成长 '+start[phase]+' → '+end[phase])
            growth.title='对比芯盒逻辑 0 和 3000 的效果'
            values.append(growth)
          }
          block.append(el('span','',condition),values)
          summary.append(block)
        }
        if(spec?.limit)summary.append(el('small','',spec.limit))
        if(!spec)summary.append(el('small','','自定义说明仅供预览，协同评价不会推测它的战斗效果。'))
      }
      draw?.()
    }
    function chooseParam(){
      spec=mechanics?.describe(draft)
      draw=null
      tune.replaceChildren()
      const text=[t.normal,t.win,t.effect].join(' ')
      const order=key=>text.includes('{'+key+'|')?text.indexOf('{'+key+'|'):Infinity
      const keys=Object.keys(t.params).sort((a,b)=>order(a)-order(b))
      tune.hidden=!keys.length
      if(!keys.length){preview();return}
      // 自定义模板也可使用数值编辑，原始变量名仅出现在高级编辑中。
      const infos=keys.map((key,i)=>{
        if(spec?.params[key])return spec.params[key]
        const mark='{'+key+'|'
        const phases=['normal','win','effect'].filter(k=>t[k].includes(mark))
        const fmt=phases.length?t[phases[0]].split(mark)[1].split('}')[0]:''
        return {name:'参数 '+(i+1),unit:['pct','percent1'].includes(fmt)?'%':'',
          scale:['percent1','points'].includes(fmt)?100:1,phase:phases.length===1?phases[0]:'both'}
      })
      const picker=el('select')
      picker.setAttribute('aria-label','选择特性参数')
      infos.forEach(({name,phase},i)=>{
        const group=phase==='normal'?'常态':phase==='win'?'胜出':'共用'
        picker.add(new Option(group+' · '+name,keys[i]))
      })
      const box=el('div','ceCurveBox')
      function edit(){
        selectedKey=picker.value
        const info=infos[picker.selectedIndex]
        box.replaceChildren()
        draw=curveEditor(box,t,selectedKey,info,(reset,node)=>{
          raw.get(selectedKey).value=[t.params[selectedKey]].flat().join(', ')
          if(node!=null)logic.value=traitLogic=node
          if(reset)edit()
          else preview()
        },n=>{logic.value=traitLogic=n;preview()})
        preview()
      }
      if(keys.includes(selectedKey))picker.value=selectedKey
      picker.onchange=edit
      const menu=el('div','ceTuneMenu')
      menu.append(el('b','','编辑特性数值'),picker)
      tune.append(menu,box)
      edit()
    }
    const extra=el('details','ceRaw')
    const advanced=!!Object.keys(t.params).length
    extra.append(el('summary','',advanced?'高级编辑 · 描述模板与原始参数':'编辑特性说明'))
    extra.open=!advanced
    const fields=el('div','ceMeta')
    for(const [k,name,hint] of [['effect','效果说明','例如 开场降低对手格挡'],['normal','常态效果','例如 降低 5%'],['win','胜出效果','例如 降低 10%']]){
      fields.append(labeled(name,input(name,t[k],v=>{t[k]=v;chooseParam()},{placeholder:hint})))
    }
    extra.append(fields)
    const params=advanced?extra:el('details')
    if(!advanced){
      params.append(el('summary','','高级编辑 · 自定义参数'))
      extra.append(params)
    }
    params.append(el('p','','用 {rate|percent1} 引用参数 rate，原始值 0.03 显示为 3%。单个数是固定值，多个数用逗号分隔，从逻辑 0 起每 50 点一个数。'))
    function rebuild(){
      rerender()
      panel.querySelector('.ceRaw').open=true
    }
    for(const key of Object.keys(t.params)){
      const field=input(key,[t.params[key]].flat().join(', '),v=>{
        const values=v.split(/[,，]/).map(s=>s.trim()?Number(s):null)
        t.params[key]=values.length===1?values[0]:values
        chooseParam()
      })
      raw.set(key,field)
      const row=el('div','ceParam')
      row.append(labeled(key,field),button('移除',()=>{delete t.params[key];rebuild()},'ceLink ceDanger'))
      params.append(row)
    }
    const row=el('div','ceParam')
    const name=input('新参数名','',()=>{},{placeholder:'参数名，如 rate'})
    name.oninput=null
    row.append(name,button('添加参数',()=>{
      const key=name.value.trim()
      if(!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)||key in t.params){message('请填未使用的英文参数名。','ceError');return}
      t.params[key]=0
      rebuild()
    }))
    params.append(row)
    panel.append(extra)
    chooseParam()
  }
  function variables(panel){
    const meta=el('div','ceMeta')
    for(const [key,label] of [['tags','标签'],['aliases','搜索别名']]){
      const field=input(label,(draft[key]||[]).join('，'),v=>{
        const values=[...new Set(v.split(/[,，]/).map(s=>s.trim()).filter(Boolean))]
        if(values.length)draft[key]=values
        else delete draft[key]
      },{placeholder:'多项用逗号分隔'})
      meta.append(labeled(label,field))
    }
    const cap=input('自定义星数上限',draft.cap??'',v=>{
      if(v)draft.cap=Number(v)
      else delete draft.cap
      basics()
    },{type:'number',min:1,max:99,placeholder:'跟随品质'})
    meta.append(labeled('自定义星数上限',cap))
    panel.append(meta,el('p','','卡牌 ID　'+selected))
    const vars=draft.let||{}
    intro(panel,'可复用变量可在各条规则的函数窗口中选择。',button('＋ 添加变量',()=>{
      vars[unique('v',Object.keys(vars))]=1
      draft.let=vars
      rerender()
    },'ceAccent'))
    for(const key of Object.keys(vars)){
      let name=key
      const box=el('div','ceRule'),head=el('div','ceRuleHead')
      const field=input('变量名',key,()=>{},{placeholder:'变量名'})
      field.oninput=()=>{
        const value=field.value.trim()
        field.setCustomValidity(/^[a-z][a-z0-9_]*$/.test(value)&&(value===name||!(value in vars))?'':'请填写不重复的小写英文变量名')
      }
      field.onchange=()=>{
        if(!field.reportValidity()){field.value=name;field.setCustomValidity('');return}
        const value=field.value.trim()
        if(value===name)return
        vars[value]=vars[name]
        delete vars[name]
        name=value
        rerender()
        message('变量已改名，请同步调整引用它的规则。')
      }
      head.append(field,toggleManual(box),button('删除',()=>{
        delete vars[name]
        if(!Object.keys(vars).length)delete draft.let
        rerender()
      },'ceLink ceDanger'))
      box.append(head,expression('变量定义','any',vars[key],v=>vars[name]=v,key))
      panel.append(box)
    }
  }

  async function init(db,apply){
    data=db
    base=db.library
    let iconError
    try{await CardArt.loadIcons()}
    catch{iconError='内置卡图加载失败，请刷新页面重试。卡牌规则和截图识别仍可用。'}
    for(const c of Object.values(db.cards)){
      c.aliases=base.cards[c.id].aliases||[]
      c.image=CardArt.builtin(c.id)
    }
    active=base
    install=apply
    backup=empty()
    storageKey='xuhuan.library.v1.'+base.id
    const dialog=$('cardEditor')
    $('editCards').onclick=()=>{
      dialog.showModal()
      const lineupLogic=Number($('logic').textContent)
      traitLogic=clampLogic(Number.isFinite(lineupLogic)?lineupLogic:Number($('previewLogic').value))
      filter=0
      $('ceSearch').value=''
      load(data.cards[$('choose').value]?.id||data.cards[$('shopChoose').value]?.id||
        (active.cards[selected]?selected:firstCard()))
    }
    $('ceClose').onclick=()=>{
      if(dialog.classList.contains('browsing'))dialog.classList.remove('browsing')
      else if(canDiscard())dialog.close()
    }
    dialog.oncancel=e=>{
      e.preventDefault()
      if(dialog.classList.contains('browsing'))dialog.classList.remove('browsing')
      else $('ceClose').click()
    }
    $('ceBrowse').onclick=()=>{dialog.classList.add('browsing');list(true)}
    $('ceSearch').oninput=()=>list()
    $('ceCopy').onclick=()=>create(true)
    $('ceNew').onclick=()=>create(false)
    $('ceRemove').onclick=remove
    $('ceSave').onclick=()=>save(true)
    $('ceCheck').onclick=()=>save(false)
    $('ceImport').onclick=()=>$('ceFile').click()
    $('ceFile').onchange=e=>{restore(e.target.files[0]);e.target.value=''}
    $('ceExport').onclick=download
    ;[...$('ceFilters').children].forEach((b,i)=>b.onclick=()=>{filter=i;list()})
    ;[...$('ceTabs').children].forEach((b,i)=>b.onclick=()=>renderTab(i))
    document.addEventListener('paste',e=>{
      if(!dialog.open||busy||document.querySelector('dialog[open]:not(#cardEditor)'))return
      const image=[...e.clipboardData.items].find(item=>item.type.startsWith('image/'))
      if(image){e.preventDefault();art.paste(image.getAsFile())}
    })
    try{
      storedText=localStorage.getItem(storageKey)
      if(storedText)await activate(JSON.parse(storedText),true)
    }catch(e){
      recovery=true
      return '自定义卡库未载入，已保留本地备份。请从卡库导出检查。'+e.message
    }finally{$('editCards').disabled=false}
    return iconError
  }
  return {init,current:()=>storedText===localStorage.getItem(storageKey)}
})()
