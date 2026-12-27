;(() => {
  const dlg=$('scanDialog'), memoryKey='xuhuan.icons.v1'
  let draft, groups, lastScan, learned=[], pen='T', seq=0
  try { learned=JSON.parse(localStorage.getItem(memoryKey)||'[]') } catch {}
  const intro='在页面按 Ctrl + V 粘贴，或选择图片。请保留顶部黄色星数栏、完整芯盒和右侧卡栏。图片仅在浏览器内识别。'
  function openDialog(msg) {
    $('scanHint').textContent=msg
    $('preview').hidden=true
    if(!dlg.open)dlg.showModal()
  }
  $('importBtn').onclick=()=>openDialog(intro)
  $('pick').onclick=()=>$('imageFile').click()
  $('closeScan').onclick=()=>dlg.close()
  dlg.onclose=()=>{
    seq++;draft=null;groups=null
    $('scanGrid').replaceChildren();$('scanCards').replaceChildren()
  }
  $('imageFile').onchange=e=>{
    const file=e.target.files[0]
    if(file)scan(file)
    e.target.value=''
  }
  document.addEventListener('paste',e=>{
    const image=[...e.clipboardData.items].find(item=>item.type.startsWith('image/'))
    if(image){e.preventDefault();scan(image.getAsFile())}
  })

  // 图标样本可选。旧服务缺少接口时，仍能用字形和浏览器记住的图标识别。
  async function loadTemplates(){
    if(window.solveInBrowser)return {}
    try{
      const response=await fetch('/icons',{signal:AbortSignal.timeout(2500)})
      if(response.ok){
        const icons=await response.json()
        return Object.fromEntries(Object.entries(icons).filter(([,v])=>typeof v==='string'))
      }
    }catch{console.warn('Optional icon templates unavailable')}
    return {}
  }

  async function scan(file) {
    const ticket=++seq
    openDialog('正在识别盘面和可见卡牌…')
    try{
      if(!data?.cards)throw Error('网页还在加载中，请稍后再粘贴一次。')
      const [image,templates]=await Promise.all([createImageBitmap(file),loadTemplates()])
      try{
        if(ticket!==seq)return
        const previous=example&&d.grid===data.sample.grid?'':d.grid
        const boxes=Object.keys(data.boxes).filter(k=>data.boxes[k].pve)
        draft=CardScan.analyze(image,Object.keys(data.cards),templates,learned,previous,boxes)
        draft.original=draft.board.map(t=>t.state).join('')
        $('scanBox').replaceChildren(new Option('原底纹 · '+d.box,''))
        for(const k of boxes)$('scanBox').add(new Option(k+(k===draft.preset?' · 待核':''),k))
        $('scanBox').value=draft.preset
      } finally {image.close()}
      $('preview').hidden=false
      $('scanHint').textContent='盘面 '+draft.onBoard+' 张，右侧 '+(draft.seen.length-draft.onBoard)+' 张。请核对底纹、遮挡格和卡名。未显示的卡牌无法识别。'
      $('scanBudget').value=draft.budget??d.budget
      $('budgetHint').textContent=draft.budget===null?'未识别，已沿用':'已识别'
      $('replaceStock').checked=example||!Object.keys(d.stock).length
      groups=[]
      for(const a of draft.seen){
        const group=groups.find(g=>g.cap===a.cap&&g.name===a.name&&CardScan.diff(g.code,a.code)<.145)
        if(group){group.n++;group.items.push(a)}
        else groups.push({...a,items:[a],n:1})
      }
      applyPattern();drawCards();summary()
    }catch(err){
      if(ticket!==seq)return
      console.error('Screenshot import failed',err)
      openDialog(err.name==='Error'?err.message:err.name==='InvalidStateError'?
        '图片解码失败，请重新截图或选择 PNG、JPEG 文件。':'导入失败，请刷新页面或重启配装服务后再试。')
    }
  }
  function applyPattern(){
    const name=$('scanBox').value
    const current=draft.board.map(t=>t.state).join('')
    const grid=CardScan.pattern(current,name?data.boxes[name].pve:draft.original)
    draft.board.forEach((t,p)=>{t.state=grid[p]})
    drawGrid()
  }
  $('scanBox').onchange=()=>{applyPattern();summary()}
  for(const [code,label] of Object.entries(tools)){
    const b=document.createElement('button');b.textContent=label
    b.onclick=()=>{
      pen=code
      for(const e of $('brushes').children)e.classList.toggle('selected',e===b)
    }
    $('brushes').append(b)
    if(code===pen)b.click()
  }
  function drawGrid(){
    const root=$('scanGrid');root.replaceChildren()
    let open=0,special=0
    for(const [i,t] of draft.board.entries()){
      const b=document.createElement('button'),s=t.state
      const unlocked='TO'.includes(s),isSpecial='TS'.includes(s)
      open+=unlocked;special+=isSpecial
      b.className=(unlocked?'unlocked':'closed')+(s==='X'?' disabledCell':'')
      b.title=coord(i)+' · '+tools[s]
      b.append(t.face)
      const tag=document.createElement('span')
      tag.textContent=coord(i)+(isSpecial?' ✦':'')+(t.covered?' ?':'')+(s==='X'?' ×':'')
      b.append(tag)
      b.onclick=()=>{t.state=pen;t.covered=false;drawGrid();summary()}
      root.append(b)
    }
    $('gridCount').textContent='开放 '+open+' 格　特殊 '+special+' 格'
  }
  function drawCards(){
    const root=$('scanCards');root.replaceChildren()
    for(const g of groups){
      const div=document.createElement('div')
      const name=document.createElement('select')
      name.add(new Option('选择卡名',''))
      for(const t of names)for(const [k,c] of Object.entries(data.cards))if(c.kind===t)name.add(new Option(k,k))
      name.value=g.name;name.title=g.items.map(a=>a.side?a.place:coord(a.place)).join('、')
      const cap=document.createElement('select')
      for(const [n,desc] of [[0,'上限'],[15,'绿 15'],[20,'蓝 20'],[25,'紫 25']])cap.add(new Option(desc,n))
      cap.value=g.cap
      const count=document.createElement('input')
      count.type='number';count.min=0;count.max=32;count.value=g.n;count.title='可见张数'
      const note=document.createElement('small')
      const refresh=()=>{
        g.name=name.value;g.cap=Number(cap.value);g.n=Number(count.value)
        const pending=g.n&&(!g.name||!g.cap)
        div.classList.toggle('pending',!!pending)
        note.textContent=!g.n?'忽略':pending?'待核对':g.origin
        summary()
      }
      name.onchange=()=>{g.origin='已修正';refresh()}
      cap.onchange=refresh;count.oninput=refresh
      div.append(g.face,name,cap,count,note);root.append(div);refresh()
    }
  }
  function summary(){
    const seen={},pending=groups.some(g=>g.n>0&&(!g.name||!g.cap))
    let invalid=false
    for(const g of groups){
      if(!g.name||!g.n)continue
      seen[g.name]??=[0,g.cap]
      seen[g.name][0]+=g.n
      if(seen[g.name][1]!==g.cap||seen[g.name][0]>32||g.n<0||!Number.isInteger(g.n))invalid=true
    }
    const replace=$('replaceStock').checked
    // 仅在同一局面、同一库存下拼接已确认的卡栏。盘面上的卡只计算一次。
    const side=[],board=[]
    for(const g of groups)for(const item of g.items){
      if(item.side)side[item.slot]=g.name+'@'+g.cap
      else board.push([item.place,g.name,g.cap])
    }
    const grid=draft.board.map(t=>t.state).join('')
    const state=JSON.stringify([$('scanBox').value||d.box,grid,Number($('scanBudget').value),board.sort()])
    const complete=!pending&&!invalid&&groups.every(g=>g.n===g.items.length)
      &&side.length>0&&Object.keys(side).length===side.length
    let merged=null
    if(complete&&!replace&&lastScan?.state===state&&lastScan.stock===d.stock
      &&lastScan.inventory===JSON.stringify(d.stock)){
      merged=CardScan.stitch(lastScan.slots,side)
      if(merged){
        const counts={}
        for(const [,name,cap] of board)counts[name]=[(counts[name]?.[0]||0)+1,cap]
        for(const slot of merged.slots){
          const [name,cap]=slot.split('@')
          if(counts[name]&&counts[name][1]!==Number(cap))invalid=true
          counts[name]=[(counts[name]?.[0]||0)+1,Number(cap)]
          if(counts[name][0]>32)invalid=true
        }
        Object.assign(seen,counts)
      }
    }
    draft.scan=complete?{state,slots:merged?.slots||side}:null
    const stock=replace?{}:structuredClone(d.stock)
    for(const [k,[n,cap]] of Object.entries(seen)){
      // 截图无法判断已购买的升级，优先保留本局手动设置的高等级副本。
      let remaining=n
      for(const code of [k+'@3',k+'@2']){
        const kept=Math.min(remaining,d.stock[code]?.[0]||0)
        if(kept)stock[code]=[replace?kept:d.stock[code][0],cap]
        remaining-=kept
      }
      if(remaining)stock[k]=[Math.max(remaining,stock[k]?.[0]||0),cap]
    }
    const total=Object.values(stock).reduce((n,a)=>n+a[0],0)
    $('scanCount').textContent='心得卡　'+groups.reduce((n,a)=>n+a.n,0)+' 张'
    $('mergeHint').textContent=invalid?'请核对数量与上限。同名卡请使用同一个星数上限。':pending?'请补全待核对的卡名和上限，或把数量改成 0。':
      (replace?'将替换当前库存。':merged?'两次卡栏重叠 '+merged.overlap+' 张，去重后卡栏共 '+merged.slots.length+' 张。':
        '按卡名保留较大数量。连续截图请保留至少一整行重叠卡牌。')+'导入后共 '+total+' 张。'
    $('applyScan').disabled=!!(invalid||pending)
    return stock
  }
  $('replaceStock').onchange=summary
  $('scanBudget').oninput=summary
  $('applyScan').onclick=()=>{
    const stock=summary()
    if($('applyScan').disabled)return
    const budget=$('scanBudget')
    if(!budget.value||!budget.reportValidity()){budget.focus();return}
    if(!Object.keys(stock).length&&Object.keys(d.stock).length&&!confirm('未选中卡牌，确认清空现有库存？'))return
    if($('remember').checked){
      for(const g of groups)if(g.n&&g.name){
        for(const item of g.items){
          if(item.name===g.name&&item.origin==='图标')continue
          learned=learned.filter(([,v])=>CardScan.diff(item.code,v)>.08)
          learned.unshift([g.name,item.code])
        }
      }
      learned=learned.slice(0,150)
      try {localStorage.setItem(memoryKey,JSON.stringify(learned))} catch {}
    }
    d.box=$('scanBox').value||d.box
    d.grid=draft.board.map(t=>t.state).join('')
    d.stock=stock;d.budget=Number(budget.value)
    lastScan=draft.scan&&{...draft.scan,stock,inventory:JSON.stringify(stock)}
    d.required=d.required.filter(k=>Object.keys(stock).some(code=>data.variants[code].name===k))
    const fromDemo=example
    if(fromDemo&&JSON.stringify(d.people)===JSON.stringify(data.sample.people))d.people=[fresh()]
    example=false
    dlg.close();form()
    status('已导入。'+(fromDemo?'请核对机体属性，未填写的属性按 0 计算。':'已沿用机体属性。')+'还可以在盘面和库存中调整。')
  }
})()
