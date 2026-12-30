// 固定摆法复核独立于推荐和库存。只保存结构化的截图记录，不保存原图。
const BoardReview=(()=>{
  const snapshots=new WeakMap()
  const dialog=document.createElement('dialog')
  dialog.id='boardReview'
  dialog.setAttribute('aria-labelledby','brTitle')
  dialog.innerHTML=`
    <div class="brHead"><h2 id="brTitle">实盘复核</h2>
      <div id="brModes"><button data-mode="scan">截图原盘</button><button data-mode="plan">推荐摆法</button><button data-mode="manual">手动摆放</button></div>
      <button id="brClose" aria-label="关闭实盘复核">×</button></div>
    <div class="brBody">
      <div class="brLeft">
        <div id="brScore"><div>游戏总星<input type="number" id="brActual" min="0" max="9999" aria-label="游戏总星" placeholder="选填"></div>
          <div>复算总星<b id="brTotal">—</b></div><div>复算 − 游戏<b id="brDelta">—</b></div></div>
        <div class="brTools"><b id="brBox"></b><button id="brPaint" aria-pressed="false">✦ 修正底纹</button></div>
        <div id="brGrid"></div>
        <p id="brLegend">点击卡牌查看来源，点击空格放卡。✦ 为特殊格。</p>
        <div class="brTools"><b>上阵机体</b><button id="brAddUnit">＋ 机体</button></div>
        <div id="brUnits"></div>
        <label class="brSenseLabel">全队总感知<input id="brSense" type="number" min="0" max="${document.getElementById('teamSense').max}" placeholder="按上阵估算"></label>
        <p id="brEstimate"></p>
      </div>
      <div class="brRight">
        <div class="brTools"><b id="brHeading"></b><button id="brAdd">＋ 添加卡牌</button></div>
        <div id="brStatus" role="status"></div>
        <div class="brCols brLabels"><span>位置</span><span>心得卡</span><span>等级</span><span>游戏★</span><span>复算★</span><span>差值</span></div>
        <div id="brRows"></div>
        <p>点复算星数查看加星来源。游戏星数留空时不做该格比较。差值为正表示复算偏高，负值表示偏低。</p>
      </div>
    </div>
    <div class="brFoot"><span>按摆放核对，忽略交易和解锁限制。这里的调整不改变库存或推荐。</span>
      <button id="brReset">还原本页</button><button id="brDone">完成</button></div>`
  document.body.append(dialog)
  const by=id=>dialog.querySelector('#br'+id)
  const positions=Array.from({length:36},(_,i)=>i)
  const blocks=positions.filter(p=>p<30&&p%6!==5)
  const number=input=>input.value===''?null:input.valueAsNumber
  const signed=n=>n==null?'—':(n>0?'+':'')+n
  const select=(label,options,value,change)=>{
    const field=document.createElement('select')
    field.setAttribute('aria-label',label)
    for(const [k,v] of options)field.add(new Option(v,k))
    field.value=value??''
    field.onchange=()=>change(field.value)
    return field
  }
  function button(label,text,click){
    const b=document.createElement('button')
    b.setAttribute('aria-label',label)
    b.textContent=text
    b.onclick=click
    return b
  }
  let mode,state,painting,selected,timer,serial=0,drafts,baseline,last=null
  function capture(snapshot){
    snapshots.set(d,{...structuredClone(snapshot),grid:d.grid,box:d.box})
    save()
  }
  function restore(game,snapshot){
    if(snapshot&&Array.isArray(snapshot.cards)&&Array.isArray(snapshot.units)&&snapshot.box===game.box&&
       snapshot.cards.every(c=>c&&Object.hasOwn(data.variants,c.code)))snapshots.set(game,snapshot)
  }
  function fill(which){
    mode=which
    state=drafts[which]??=structuredClone(baseline[which])
    painting=false
    selected=state.cards[0]||null
    for(const b of by('Modes').children){
      b.disabled=!baseline[b.dataset.mode]
      b.setAttribute('aria-pressed',b.dataset.mode===mode)
    }
    by('Box').textContent=state.box
    by('Actual').value=state.actualTotal??''
    by('Sense').value=state.sense??''
    redraw()
  }
  function open(){
    const scan=snapshots.get(d)
    const anchor=blocks.find(p=>[p,p+1,p+6,p+7].every(i=>'OT'.includes(d.grid[i])))??0
    baseline={
      manual:{box:d.box,grid:d.grid,cards:[],units:[{index:0,pos:anchor}],actualTotal:null,sense:d.teamSense},
      scan:scan?.box===d.box?{...scan,sense:d.teamSense}:null,
      plan:r?{box:d.box,grid:d.grid,cards:Object.entries(r.cards).map(([p,c])=>({pos:+p,code:c.code,actual:null})),
        units:r.people.map(({pos,index})=>({pos,index})),actualTotal:null,sense:d.teamSense}:null
    }
    drafts={}
    dialog.showModal()
    fill(baseline.scan?'scan':baseline.plan?'plan':'manual')
  }
  function occupied(){
    return new Set([...state.cards.map(c=>c.pos),...state.units.flatMap(a=>[0,1,6,7].map(i=>a.pos+i))])
  }
  function addCard(pos){
    if(pos==null)pos=positions.find(p=>!occupied().has(p)&&state.grid[p]!=='X')
    if(pos==null||state.cards.length>=32)return
    selected={pos,code:'',actual:null}
    state.cards.push(selected)
    redraw()
    by('Rows').lastElementChild.querySelector('.cardSearch').focus()
  }
  function redraw(){
    by('Units').replaceChildren()
    by('AddUnit').disabled=state.units.length>=MAX_LINEUP
    by('Add').disabled=state.cards.length>=32||occupied().size===36
    state.units.forEach((u,i)=>{
      const row=document.createElement('div')
      const names=d.people.map((a,j)=>[j,'机体 0'+(j+1)+(a.name?' · '+a.name:'')])
      const who=select('机位 '+(i+1)+' 对应机体',[['','请选择机体'],...names],u.index,v=>{
        u.index=v===''?null:Number(v);schedule()
      })
      if(u.index>=d.people.length)who.value=''
      row.append(select('机位 '+(i+1)+' 左上格',blocks.map(p=>[p,coord(p)]),u.pos,v=>{u.pos=+v;schedule()}),who,
        button('移除机位 '+(i+1),'×',()=>{state.units.splice(i,1);redraw()}))
      by('Units').append(row)
    })
    by('Rows').replaceChildren()
    by('Heading').textContent='逐卡对照 · '+state.cards.length+' 张'
    for(const [i,c] of state.cards.entries()){
      const item=document.createElement('div'),line=document.createElement('div'),info=document.createElement('div')
      item.className='brItem';line.className='brCols';info.className='brInfo'
      const name=document.createElement('input')
      name.setAttribute('aria-label','第 '+(i+1)+' 张卡名')
      name.value=data.variants[c.code]?.name||''
      const levels=select('第 '+(i+1)+' 张等级',[],null,v=>{c.code=v;selected=c;schedule()})
      function updateLevels(){
        levels.replaceChildren()
        for(const k of levelCodes(name.value))levels.add(new Option('Lv.'+data.variants[k].level,k))
        levels.value=c.code;levels.disabled=!c.code
      }
      updateLevels()
      CardPicker.bind(name,()=>data.cards,k=>{
        const codes=levelCodes(k)
        c.code=codes.find(key=>d.stock[key])||codes[0]||''
        selected=c;updateLevels();schedule()
      })
      const actual=document.createElement('input')
      Object.assign(actual,{type:'number',min:0,max:99,placeholder:'—',value:c.actual??''})
      actual.setAttribute('aria-label','第 '+(i+1)+' 张游戏星数')
      actual.oninput=()=>{c.actual=number(actual);schedule()}
      const amount=button('第 '+(i+1)+' 张加星来源','—',()=>{selected=selected===c?null:c;highlight()})
      amount.className='brValue'
      const delta=document.createElement('b')
      line.append(select('第 '+(i+1)+' 张位置',positions.map(p=>[p,coord(p)]),c.pos,v=>{
        c.pos=+v;selected=c;schedule()
      }),name,levels,actual,amount,delta,button('移除第 '+(i+1)+' 张卡','×',()=>{
        state.cards.splice(i,1);if(selected===c)selected=null;redraw()
      }))
      item.append(line,info);by('Rows').append(item)
    }
    schedule()
  }
  function grid(){
    by('Paint').setAttribute('aria-pressed',painting)
    by('Legend').textContent=painting?'点击格子切换普通与特殊底纹，机体下方也可修正。':'点击卡牌查看来源，点击空格放卡。✦ 为特殊格。'
    const root=by('Grid')
    root.replaceChildren()
    for(const p of positions){
      const card=state.cards.find(c=>c.pos===p)
      const unit=state.units.find(u=>[0,1,6,7].includes(p-u.pos))
      const special='ST'.includes(state.grid[p]),value=last?.cards[p]
      const name=card?(data.variants[card.code]?.name||'待选卡'):unit?'机体 '+(unit.index==null?'?':unit.index+1):''
      const cell=button(coord(p)+' '+(special?'特殊格':'普通格')+' '+name,'',()=>{
        if(painting){
          const v={T:'O',O:'T',S:'L',L:'S'}[state.grid[p]]
          if(v)state.grid=state.grid.slice(0,p)+v+state.grid.slice(p+1)
          schedule()
        }else if(card){
          selected=card;highlight()
          by('Rows').children[state.cards.indexOf(card)].scrollIntoView({block:'nearest'})
        }else if(!unit)addCard(p)
      })
      cell.className=card?'brCard':unit?'brUnit':''
      if(card&&selected===card)cell.classList.add('brSelected')
      if(value?.delta)cell.classList.add('brMismatch')
      if(state.grid[p]==='X')cell.disabled=true
      const tag=document.createElement('span'),label=document.createElement('b')
      tag.textContent=coord(p)+(special?' ✦':'')
      label.textContent=name||(cell.disabled?'×':'＋')
      cell.append(tag,label)
      if(card&&value)cell.append(value.star+'★')
      root.append(cell)
    }
  }
  function highlight(){
    grid()
    for(const [i,c] of state.cards.entries()){
      const row=by('Rows').children[i],info=row.lastChild,a=last?.cards[c.pos]
      info.hidden=selected!==c||!a
      row.classList.toggle('brMismatch',!!a?.delta)
      const amount=row.querySelector('.brValue')
      amount.textContent=a?a.star+'★':'—'
      amount.setAttribute('aria-expanded',!info.hidden)
      amount.nextSibling.textContent=signed(a?.delta)
      if(a)info.textContent=Object.entries(a.sources).map(([name,n])=>name+' +'+n).join(' · ')+
        '　上限 '+a.cap+'★'+(a.lost?'，溢出 '+a.lost+'★':'')+(a.active?' · 特性已激活':'')
    }
  }
  function message(text,bad=false){
    by('Status').textContent=text
    by('Status').classList.toggle('brWarn',bad)
  }
  function schedule(){
    const id=++serial
    clearTimeout(timer);last=null
    by('Total').textContent=by('Delta').textContent='—'
    by('Delta').className=''
    const est=state.units.reduce((t,u)=>t+(d.people[u.index]?.sense||0),0)
    by('Estimate').textContent=(state.sense==null?'按上阵估算 '+est:'上阵合计 '+est+
      (state.sense<est?'，全队值偏低，请核对':'') )+' · 机体编号对应主页候选，请核对顺序和属性。'
    highlight()
    if(dialog.querySelector('input:invalid'))return message('请核对星数和全队总感知的输入范围。',true)
    if(state.units.some(u=>u.index==null||!d.people[u.index]))return message('请为每个机位选择候选机体。数量不够时先在主页添加并填写属性。',true)
    if(state.cards.some(c=>!c.code))return message('请选好每张卡的名称和等级。',true)
    message('正在按原位置复算…')
    timer=setTimeout(async()=>{
      const game={...d,grid:state.grid,box:state.box,dbVersion:data.dbVersion}
      if(data.cardOverrides)game.cardOverrides=data.cardOverrides
      if(state.sense==null)delete game.teamSense
      else game.teamSense=state.sense
      const payload={game,units:state.units,cards:state.cards,actualTotal:state.actualTotal}
      try{
        const out=window.reviewInBrowser?await window.reviewInBrowser(payload):
          await (await fetch('/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})).json()
        if(id!==serial)return
        if(out.error)return message(out.error,true)
        last=out
        by('Total').textContent=out.total+'★'
        by('Delta').textContent=signed(out.delta)
        by('Delta').className=out.delta?'brWarn':out.delta===0?'brGood':''
        const cards=Object.values(out.cards),diff=cards.filter(c=>c.delta).length
        const seen=cards.filter(c=>c.actual!=null).length
        const conflict=out.observedSum!=null&&out.observedSum!==out.actualTotal
        const text=['机体 '+out.people.length*3+'★','卡牌 '+(out.total-out.people.length*3)+'★',
          '已对照 '+seen+'/'+cards.length+' 张',diff?diff+' 张有差异':seen?'已填写的卡片均吻合':'请补充游戏星数']
        if(conflict)text.push('逐格合计 '+out.observedSum+'★，与游戏总星不符')
        if(state.actualTotal==null&&out.observedSum!=null)text.push('按逐格合计比较')
        message(text.join(' · '),!!diff||conflict||!!out.delta)
        highlight()
      }catch{if(id===serial)message('复核失败，请确认当前服务已更新，或刷新后重试。',true)}
    },130)
  }
  for(const b of by('Modes').children)b.onclick=()=>fill(b.dataset.mode)
  by('Close').onclick=by('Done').onclick=()=>dialog.close()
  by('Reset').onclick=()=>{delete drafts[mode];fill(mode)}
  by('Paint').onclick=()=>{painting=!painting;grid()}
  by('Actual').oninput=()=>{state.actualTotal=number(by('Actual'));schedule()}
  by('Sense').oninput=()=>{state.sense=number(by('Sense'));schedule()}
  by('Add').onclick=()=>addCard()
  by('AddUnit').onclick=()=>{
    const occupiedNow=occupied()
    const pos=blocks.find(p=>[0,1,6,7].every(v=>!occupiedNow.has(p+v)&&state.grid[p+v]!=='X'))
    const index=d.people.findIndex((_,i)=>!state.units.some(u=>u.index===i))
    state.units.push({pos:pos??0,index:index<0?null:index});redraw()
  }
  dialog.onclose=()=>{serial++;clearTimeout(timer)}
  return {capture,restore,open,snapshot:game=>snapshots.get(game)}
})()
