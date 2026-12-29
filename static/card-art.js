// 图片只在本地解码和裁切。保存方形小图，识别使用与内置图标相同的灰度编码。
const CardArt = (() => {
  const types = ['image/png','image/jpeg','image/webp']
  // 原图仅供显示。截图识别仍用 card-features.js，避免每次启动都解码整库。
  const icons=new Map(),sources=new Set()
  const builtin=id=>icons.get(id)||''
  const isBuiltin=src=>sources.has(src)
  async function loadIcons(){
    const response=await fetch('static/card-icons.json')
    if(!response.ok)throw Error('图片资源不可用')
    for(const [id,src] of Object.entries(await response.json())){
      if(!/^\d+$/.test(id)||!valid(src))continue
      icons.set('vc:'+id,src)
      sources.add(src)
    }
    if(!icons.size)throw Error('未找到有效的内置卡图')
  }
  function raster(bytes,type) {
    const s = String.fromCharCode(...bytes)
    return (type==='image/png' && s.startsWith('\x89PNG\r\n\x1a\n')) ||
      (type==='image/jpeg' && s.startsWith('\xff\xd8\xff')) ||
      (type==='image/webp' && s.startsWith('RIFF') && s.slice(8,12)==='WEBP')
  }
  function valid(src) {
    if(typeof src!=='string'||src.length>262144)return false
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/]{16}[a-zA-Z0-9+/]*={0,2})$/.exec(src)
    return !!match && match[2].length%4===0 &&
      raster(Uint8Array.from(atob(match[2].slice(0,16)), c=>c.charCodeAt(0)),match[1])
  }
  async function decode(src) {
    const img = new Image()
    img.src=src
    await img.decode()
    if(img.naturalWidth*img.naturalHeight>32*1024*1024)throw Error('图片过大，请先截取卡面')
    return img
  }
  function square(n) {
    const c=document.createElement('canvas')
    c.width=c.height=n
    return c
  }
  async function feature(src) {
    if(!valid(src))return ''
    const img=await decode(src)
    const c=square(134),ctx=c.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(img,0,0,134,134)
    // 完整卡面保留角标原位。单图标按 build_card_features.py 的比例复原。
    const quality=CardScan.quality(c)
    if(!quality && !(quality===0 && CardScan.badge(c))){
      const p=ctx.getImageData(0,0,134,134).data
      const transparent=[0,133,133*134,134*134-1].every(i=>p[i*4+3]<32)
      ctx.clearRect(0,0,134,134)
      const scale=94/Math.max(img.width,img.height), w=img.width*scale,h=img.height*scale
      ctx.drawImage(img,67-w/2,59-h/2,w,h)
      if(transparent){
        ctx.globalCompositeOperation='source-in'
        ctx.fillStyle='black'
        ctx.fillRect(0,0,134,134)
      }
    }
    ctx.globalCompositeOperation='destination-over'
    ctx.fillStyle='white'
    ctx.fillRect(0,0,134,134)
    const code=CardScan.icon(c)
    return /[1-9a-f]/.test(code)?code:''
  }

  // 在预览画布上拖动或用方向键微调。缩放中心保留在已选位置。
  function crop(img,apply) {
    const dialog=document.createElement('dialog')
    dialog.className='artCrop'
    dialog.setAttribute('aria-label','裁切卡图')
    dialog.innerHTML=`<h2>裁切卡图<button type="button" class="artReset">重置</button></h2>
      <p>拖动图片并调整缩放，保留一张完整卡面或单个图标。</p>
      <canvas width="400" height="400" tabindex="0" aria-label="预览，可用方向键微调"></canvas>
      <label>缩放<input type="range" min="0" max="5" step="0.01" value="0"><output></output></label>
      <div><button type="button" class="artCancel">取消</button><button type="button" class="artApply">使用图片</button></div>`
    document.body.append(dialog)
    const c=dialog.querySelector('canvas'),ctx=c.getContext('2d'),zoom=dialog.querySelector('input')
    const w=img.naturalWidth,h=img.naturalHeight,side=c.width
    // 商店长卡下方有额外价格栏，默认从顶部截取正方形。
    let top=false
    if(h/w>1.24 && h/w<1.35){
      const face=square(134)
      face.getContext('2d').drawImage(img,0,0,134,134*h/w)
      top=!!CardScan.quality(face)
    }
    const fit=side/Math.max(w,h)
    let x,y,scale,drag
    function draw(){
      scale=fit*2**Number(zoom.value)
      const clamp=(v,length)=>{
        const margin=Math.min(side/scale,length)/2
        return Math.min(Math.max(v,margin),length-margin)
      }
      x=clamp(x,w)
      y=clamp(y,h)
      ctx.clearRect(0,0,side,side)
      ctx.drawImage(img,side/2-x*scale,side/2-y*scale,w*scale,h*scale)
      dialog.querySelector('output').textContent=Math.round(100*scale/fit)+'%'
    }
    function reset(){
      x=w/2
      y=top?w*.517:h/2
      zoom.value=top?Math.log2(h/w):0
      draw()
    }
    zoom.oninput=draw
    c.onwheel=e=>{
      e.preventDefault()
      zoom.value=Number(zoom.value)-Math.sign(e.deltaY)*.1
      draw()
    }
    c.onpointerdown=e=>{
      c.setPointerCapture(e.pointerId)
      drag={x,y,left:e.clientX,top:e.clientY}
    }
    c.onlostpointercapture=()=>{drag=null}
    c.onpointermove=e=>{
      if(!drag)return
      const unit=side/c.clientWidth/scale
      x=drag.x-(e.clientX-drag.left)*unit
      y=drag.y-(e.clientY-drag.top)*unit
      draw()
    }
    c.onkeydown=e=>{
      const step={ArrowLeft:[1,0],ArrowRight:[-1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key]
      if(!step)return
      e.preventDefault()
      x+=step[0]*2/scale
      y+=step[1]*2/scale
      draw()
    }
    dialog.querySelector('.artReset').onclick=reset
    dialog.querySelector('.artCancel').onclick=()=>dialog.close()
    dialog.querySelector('.artApply').onclick=()=>{
      const out=square(200)
      out.getContext('2d').drawImage(c,0,0,200,200)
      dialog.close()
      apply(out.toDataURL('image/webp',.93))
    }
    dialog.onclose=()=>dialog.remove()
    reset()
    dialog.showModal()
  }

  function mount(root,{image='',id='',onChange}) {
    root.innerHTML=`<div class="cardArt">
      <button type="button" class="artPreview">
        <img hidden alt="卡图预览">
        <span><svg aria-hidden="true" width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M13 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8M3 18l5-5 3 3 5-5 5 5M19 2v6m-3-3h6"/>
          <circle cx="8" cy="8" r="1.5"/>
        </svg>添加图片<small>拖入或 Ctrl+V</small></span>
      </button>
      <div hidden><button type="button">换图</button><button type="button">移除</button></div>
      <input type="file" hidden accept="image/png,image/jpeg,image/webp">
      <small role="alert" hidden></small>
    </div>`
    const box=root.firstElementChild, preview=box.querySelector('img'),input=box.querySelector('input')
    const [pick,replace,clear]=box.querySelectorAll('button'),error=box.querySelector('[role=alert]')
    const fallback=builtin(id)
    let current,original,busy=false
    function show(src) {
      current=valid(src)?src:''
      const visible=current||fallback
      if(visible)preview.src=visible
      else preview.removeAttribute('src')
      preview.hidden=!visible
      preview.classList.toggle('artBuiltin',isBuiltin(visible))
      pick.querySelector('span').hidden=!!visible
      replace.parentElement.hidden=!visible
      replace.textContent=current?'换图':'更换图片'
      clear.hidden=!current
      clear.textContent=fallback?'还原':'移除'
      clear.title=fallback?'还原内置卡图':'移除卡图'
      pick.dataset.action=current?'重新裁切':'更换图片'
      pick.title=current?'重新裁切':fallback?'点击、拖入或 Ctrl+V 更换内置图片':'选择 PNG、JPG 或 WebP 图片，最大 10 MB'
      error.hidden=true
    }
    function change(src) {
      if(root.firstElementChild!==box)return
      show(src)
      onChange(current)
    }
    async function paste(file) {
      if(busy||document.querySelector('.artCrop[open]'))return
      busy=true
      error.hidden=true
      try {
        if(!file || file.size>10*1024*1024)throw Error('图片不能超过 10 MB')
        if(!types.includes(file.type)||!raster(new Uint8Array(await file.slice(0,12).arrayBuffer()),file.type)){
          throw Error('请选择 PNG、JPG 或 WebP 图片')
        }
        const url=URL.createObjectURL(file)
        let img
        try { img=await decode(url) } finally { URL.revokeObjectURL(url) }
        if(root.isConnected && root.firstElementChild===box && !root.closest('dialog:not([open])')){
          crop(img,src=>{original=img;change(src)})
        }
      } catch(e) {
        error.textContent=e instanceof DOMException?'无法读取图片，请换一张':e.message
        error.hidden=false
      } finally { busy=false }
    }
    show(image)
    pick.onclick=async()=>{
      if(!current)return input.click()
      try { crop(original||await decode(current),change) }
      catch { input.click() }
    }
    replace.onclick=()=>input.click()
    clear.onclick=()=>{original=null;change('')}
    input.onchange=()=>{if(input.files.length)paste(input.files[0]);input.value=''}
    box.ondragover=e=>{e.preventDefault();box.classList.add('over')}
    box.ondragleave=()=>box.classList.remove('over')
    box.ondrop=e=>{
      e.preventDefault()
      e.stopPropagation()
      box.classList.remove('over')
      if(e.dataTransfer.files.length)paste(e.dataTransfer.files[0])
    }
    return {paste}
  }
  return {mount,feature,valid,loadIcons,builtin,isBuiltin}
})()
