;(() => {
  const dlg=$('scanDialog'), memoryKey='xuhuan.icons.v1'
  let draft, groups, lastScan, learned=[], pen='T', seq=0, unitOnly=false
  try { learned=JSON.parse(localStorage.getItem(memoryKey)||'[]') } catch {}
  if(!Array.isArray(learned))learned=[]
  learned=learned.filter(item=>Array.isArray(item)&&typeof item[1]==='string').slice(0,150)
  const intro='按 Ctrl + V 粘贴或选择图片。芯盒截图请保留黄色星数栏、完整芯盒和右侧卡栏。导入商店时请切到「买入」，保留左侧商品和确认交易上方的 PT。机体截图请完整显示属性浮窗。图片仅在浏览器内识别。'
  function openDialog(msg) {
    dlg.classList.toggle('unit',unitOnly)
    $('scanTitle').textContent=unitOnly?'识别本回合机体属性':'从截图导入'
    $('scanHint').textContent=msg
    $('preview').hidden=true
    $('unitPreview').hidden=true
    if(!dlg.open)dlg.showModal()
  }
  $('importBtn').onclick=()=>openDialog(intro)
  $('scanUnit').onclick=()=>{
    unitOnly=true
    openDialog('在「更换机体」中打开一台机体的属性浮窗，保留三组属性与左侧彩色图标。按 Ctrl + V 粘贴或选择图片，保留绿色选框还可匹配头像。')
  }
  $('pick').onclick=()=>$('imageFile').click()
  $('closeScan').onclick=()=>dlg.close()
  dlg.onclose=()=>{
    seq++;draft=null;groups=null;unitOnly=false
    $('unitFace').replaceChildren();$('unitRows').replaceChildren()
    $('scanGrid').replaceChildren();$('scanCards').replaceChildren()
    $('ptFace').replaceChildren();$('scanOffers').replaceChildren();$('priceReview').replaceChildren()
  }
  $('imageFile').onchange=e=>{
    const file=e.target.files[0]
    if(file)scan(file)
    e.target.value=''
  }
  document.addEventListener('paste',e=>{
    if($('cardEditor').open)return
    const image=[...e.clipboardData.items].find(item=>item.type.startsWith('image/'))
    if(image){e.preventDefault();scan(image.getAsFile())}
  })

  // 本机的额外样本可选。内置特征与浏览器记住的图标均可离线使用。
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
    openDialog('正在识别截图…')
    try{
      if(!data?.cards)throw Error('网页还在加载中，请稍后再粘贴一次。')
      const image=await createImageBitmap(file)
      try{
        if(ticket!==seq)return
        const unit=CardScan.unit(image)
        if(unit){previewUnit(unit);return}
        if(unitOnly)throw Error('未找到完整属性浮窗。请保留养成属性到格挡这一段和四个彩色图标，尽量使用原图。')
        const templates=await loadTemplates()
        if(ticket!==seq)return
        const previous=example&&d.grid===data.sample.grid?'':d.grid
        const boxes=Object.keys(data.boxes).filter(k=>data.boxes[k].pve)
        draft=CardScan.analyze(image,data.cards,templates,learned,previous,boxes)
        draft.original=draft.board.map(t=>t.state).join('')
        $('scanBox').replaceChildren(new Option('原底纹 · '+d.box,''))
        for(const k of boxes)$('scanBox').add(new Option(k+(k===draft.preset?' · 待核':''),k))
        $('scanBox').value=draft.preset
      } finally {image.close()}
      $('preview').hidden=false
      $('scanHint').textContent='盘面 '+draft.onBoard+' 张，仓库 '+(draft.seen.length-draft.onBoard)+' 张。'+
        (draft.tradeScreen?'商店 '+draft.shop.length+' 张，仅作为可购选项。「已有」表示持有同名卡。':
          Object.keys(d.shop).length?'未检测到买入页，保留上次商店与 PT。':'请核对底纹、遮挡格和卡名。未显示的卡牌无法识别。')
      $('scanBudget').value=draft.budget??d.budget
      $('budgetHint').textContent=draft.budget===null?'未识别，已沿用':'已识别'
      $('replaceStock').checked=example||!Object.keys(d.stock).length
      draft.offers=draft.shop.map(a=>({...a,items:[a],n:1}))
      $('scanTrade').hidden=!draft.tradeScreen
      $('updateMarket').checked=draft.tradeScreen
      $('ptFace').replaceChildren()
      if(draft.ptFace)$('ptFace').append(draft.ptFace)
      $('scanPT').value=draft.pt??''
      $('reviewCards').scrollTop=0
      groups=[]
      for(const a of draft.seen){
        const group=a.name&&groups.find(g=>g.cap===a.cap&&g.name===a.name)
        if(group){group.n++;group.items.push(a)}
        else groups.push({...a,items:[a],n:1})
      }
      applyPattern()
      drawCards($('scanCards'),groups,false)
      drawCards($('scanOffers'),draft.offers,true)
      updateMarket()
    }catch(err){
      if(ticket!==seq)return
      console.error('Screenshot import failed',err)
      openDialog(err.name==='Error'?err.message:err.name==='InvalidStateError'?
        '图片解码失败，请重新截图或选择 PNG、JPEG 文件。':'导入失败，请刷新页面或重启配装服务后再试。')
    }
  }
  const faceKey='xuhuan.faces.v1'
  let faces=[]
  try{faces=JSON.parse(localStorage.getItem(faceKey)||'[]')}catch{}
  function previewUnit(unit){
    unitOnly=true
    draft=unit
    openDialog('仅导入所选机体的本回合主数值。请核对并补齐空项，绿色加成仅供对照。')
    $('unitPreview').hidden=false
    $('unitFace').replaceChildren()
    if(unit.face)$('unitFace').append(unit.face)
    const match=CardScan.matchFace(unit.code,faces)
    $('faceHint').textContent=match?'头像近似「'+match+'」，请核对名称和导入位置。':
      unit.face?'没有可靠匹配。填写机体名后，可在下次识别时匹配头像。':'未检测到绿色头像选框，请手动选择机体。'
    const target=$('unitTarget'),name=$('unitName'),remember=$('rememberFace')
    target.replaceChildren(new Option('请选择机体',''))
    d.people.forEach((a,i)=>target.add(new Option('机体 0'+(i+1)+(a.name?' · '+a.name:''),i)))
    if(d.people.length<3)target.add(new Option('＋ 新增机体',d.people.length))
    const found=match?d.people.findIndex(a=>a.name===match):-1
    if(found>=0)target.value=found
    else if(d.people.length===1&&!d.people[0].name)target.value='0'
    else if(match&&d.people.length<3)target.value=d.people.length
    name.value=match
    remember.checked=!!unit.code
    remember.disabled=!unit.code
    let edited=false
    name.oninput=()=>{edited=true}
    target.onchange=()=>{if(!match&&!edited)name.value=d.people[target.value]?.name||''}
    const labels=['意志','逻辑','感知','攻击','抗压','会心','闪避','破招','格挡']
    $('unitRows').replaceChildren()
    unit.rows.forEach(({line,value},i)=>{
      const label=document.createElement('label'),input=document.createElement('input')
      input.type='number';input.min=0;input.max=9999;input.required=true;input.value=value??''
      label.append(labels[i],line,input)
      $('unitRows').append(label)
    })
  }
  $('unitPreview').onsubmit=e=>{
    e.preventDefault()
    if($('unitPreview').hidden)return
    const i=Number($('unitTarget').value),name=$('unitName').value.trim()
    const values=Array.from($('unitRows').querySelectorAll('input'),input=>input.valueAsNumber)
    if(i===d.people.length)d.people.push(fresh())
    Object.assign(d.people[i],CardScan.unitStats(values),{name})
    if(name&&draft.code&&$('rememberFace').checked){
      faces=faces.filter(([k,v])=>k!==name&&v!==draft.code)
      faces.unshift([name,draft.code])
      try{localStorage.setItem(faceKey,JSON.stringify(faces))}catch{console.warn('Could not save face features')}
    }
    dlg.close();form()
    status('已更新机体 0'+(i+1)+(name?' · '+name:'')+' 的本回合属性。'+(example?'芯盒和持卡仍沿用当前演示配置。':''))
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
  function drawCards(root,rows,offer){
    root.replaceChildren()
    for(const g of rows){
      const div=document.createElement('div')
      const name=document.createElement('input')
      name.value=g.name
      name.title=g.items.map(a=>a.side?a.place:coord(a.place)).join('、')
      name.setAttribute('aria-label',name.title+' 卡名')
      const cap=document.createElement(offer?'span':'select')
      if(offer)cap.className='unitPrice'
      else{
        for(const [n,desc] of [[0,'上限'],[15,'绿 15'],[20,'蓝 20'],[25,'紫 25'],[30,'黄 30']])cap.add(new Option(desc,n))
        if(g.name)g.cap=data.cards[g.name]?.cap||g.cap
        if(g.cap&&![...cap.options].some(o=>+o.value===g.cap))cap.add(new Option(g.cap+'★',g.cap))
        cap.value=g.cap
      }
      const count=document.createElement('input')
      count.type='number';count.min=0;count.max=32;count.value=g.n;count.title=offer?'可买数量':'可见张数'
      count.setAttribute('aria-label',name.title+' '+count.title)
      const note=document.createElement('small')
      const thumb=document.createElement('canvas')
      thumb.width=g.face.width;thumb.height=g.face.height
      thumb.getContext('2d').drawImage(g.face,0,0)
      thumb.title=name.title
      const refresh=()=>{
        if(offer){
          g.cap=data.cards[g.name]?.rarityCap??data.cards[g.name]?.cap??0
          g.priceEl=cap
        }else g.cap=Number(cap.value)
        g.n=Number(count.value)
        const pending=g.n&&(!g.name||!g.cap)
        div.classList.toggle('pending',!!pending)
        note.textContent=!g.n?'忽略':pending?'待核对':g.origin
        if(offer)checkPrices()
        summary()
      }
      CardPicker.bind(name,data.cards,k=>{
        g.name=k
        if(k){
          if(!offer){
            const limit=data.cards[k].cap
            if(![...cap.options].some(o=>+o.value===limit))cap.add(new Option(limit+'★',limit))
            cap.value=limit
          }
          g.origin='已修正'
        }
        refresh()
      },g.suggestions)
      cap.onchange=refresh;count.oninput=refresh
      div.append(thumb,name,cap,count,note);root.append(div)
      g.priceEl=offer?cap:null
      if(!offer)div.classList.toggle('pending',!g.name||!g.cap)
      note.textContent=!g.name||!g.cap?'待核对':g.origin
      if(offer)div.classList.toggle('pending',!g.name)
    }
  }
  // 左侧是本轮可购数量，始终单独替换，不参与右栏的滚动拼接。
  function checkPrices(){
    const root=$('priceReview'),saved=draft.priceChanges||{}
    root.replaceChildren()
    draft.priceChanges={}
    const readings=new Map()
    for(const g of draft.offers){
      if(!g.n||!g.name||!g.price||g.price>99999||g.cap!==g.items[0].cap)continue
      if(!readings.has(g.cap))readings.set(g.cap,new Set())
      readings.get(g.cap).add(g.price)
    }
    function display(){
      for(const g of draft.offers){
        const code=levelCodes(g.name)[0]
        g.priceEl.textContent=code?(draft.priceChanges[g.cap]??ShopUI.price(code))+' PT':'待核对'
        g.priceEl.title=g.price?'截图单价 '+g.price+' PT':'未读出单价，按品质计价'
      }
    }
    for(const [cap,values] of readings){
      const current=d.prices?.[cap]??data.prices[cap],color=({15:'绿',20:'蓝',25:'紫',30:'黄'})[cap]
      if(values.size===1&&values.has(current))continue
      const label=document.createElement('label')
      if(values.size!==1)label.textContent=color+'卡单价读数不一致，沿用 '+current+' PT，请核对。'
      else{
        const [value]=values,box=document.createElement('input')
        box.type='checkbox';box.checked=saved[cap]===value
        if(box.checked)draft.priceChanges[cap]=value
        box.onchange=()=>{
          if(box.checked)draft.priceChanges[cap]=value
          else delete draft.priceChanges[cap]
          display()
        }
        label.append(box,' 将'+color+'卡单价从 '+current+' PT 改为截图中的 '+value+' PT')
      }
      root.append(label)
    }
    display()
  }
  function updateMarket(){
    const active=$('updateMarket').checked
    $('scanPT').disabled=!active
    $('marketReview').hidden=!active
    $('ptHint').textContent=!active?'保留原商店与 PT。':draft.pt===null?
      '未读出可用 PT，请填写斜杠后的数字。':'核对斜杠后的可用 PT。本图会替换上次商店。'
    checkPrices()
    summary()
  }
  $('updateMarket').onchange=updateMarket
  $('scanPT').oninput=summary

  function summary(){
    const market=$('updateMarket').checked
    const offers=market?draft.offers:[]
    const seen={},pending=[...groups,...offers].some(g=>g.n>0&&(!g.name||!g.cap))
    const invalidPT=market&&!$('scanPT').validity.valid
    let invalid=false
    const shop={}
    for(const g of offers){
      if(!g.name||!g.n)continue
      const code=levelCodes(g.name)[0]
      shop[code]=(shop[code]||0)+g.n
      if(shop[code]>32||g.n<0||!Number.isInteger(g.n))invalid=true
    }
    $('offerCount').textContent='本轮可购　'+offers.reduce((n,a)=>n+a.n,0)+' 张'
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
      for(const code of levelCodes(k).slice(1).reverse()){
        const kept=Math.min(remaining,d.stock[code]?.[0]||0)
        if(kept)stock[code]=[replace?kept:d.stock[code][0],cap]
        remaining-=kept
      }
      const first=levelCodes(k)[0]
      if(remaining)stock[first]=[Math.max(remaining,stock[first]?.[0]||0),cap]
    }
    const total=Object.values(stock).reduce((n,a)=>n+a[0],0)
    $('scanCount').textContent='已持有　'+groups.reduce((n,a)=>n+a.n,0)+' 张'
    $('mergeHint').textContent=invalidPT?'请核对可用 PT，或取消更新商店。':invalid?'请核对数量与上限。同名卡请使用同一个星数上限。':pending?'请补全待核对的卡名和上限，或把数量改成 0。':
      (replace?'将替换当前库存。':merged?'两次卡栏重叠 '+merged.overlap+' 张，去重后卡栏共 '+merged.slots.length+' 张。':
        '按卡名保留较大数量。连续截图请保留至少一整行重叠卡牌。')+'导入后共 '+total+' 张。'
    $('applyScan').disabled=!!(invalid||pending||invalidPT)
    return {stock,shop:market?shop:null}
  }
  $('replaceStock').onchange=summary
  $('scanBudget').oninput=summary
  $('applyScan').onclick=()=>{
    const {stock,shop}=summary()
    if($('applyScan').disabled)return
    const budget=$('scanBudget')
    if(!budget.value||!budget.reportValidity()){budget.focus();return}
    if(!Object.keys(stock).length&&Object.keys(d.stock).length&&!confirm('未选中卡牌，确认清空现有库存？'))return
    if($('remember').checked){
      for(const g of shop?groups.concat(draft.offers):groups)if(g.n&&g.name){
        for(const item of g.items){
          if(item.name===g.name&&item.origin==='图标')continue
          learned=learned.filter(([k,v])=>CardScan.diff(item.code,v)>(k===g.name ? .08 : .025))
          learned.unshift([g.name,item.code,data.cards[g.name].id])
        }
      }
      learned=learned.slice(0,150)
      try {localStorage.setItem(memoryKey,JSON.stringify(learned))} catch {}
    }
    d.box=$('scanBox').value||d.box
    d.grid=draft.board.map(t=>t.state).join('')
    d.stock=stock;d.budget=Number(budget.value)
    lastScan=draft.scan&&{...draft.scan,stock,inventory:JSON.stringify(stock)}
    if(shop){
      d.shop=shop
      d.pt=$('scanPT').valueAsNumber
      d.prices={...d.prices,...draft.priceChanges}
    }
    ShopUI.pruneRequired()
    const fromDemo=example
    if(fromDemo&&JSON.stringify(d.people)===JSON.stringify(data.sample.people))d.people=[fresh()]
    example=false
    dlg.close();form()
    status('已导入。'+(shop?'本轮可用 '+d.pt+' PT。':'')+(fromDemo?'请核对机体属性，未填写的属性按 0 计算。':'已沿用机体属性。')+'还可以在盘面和库存中调整。')
  }
})()
