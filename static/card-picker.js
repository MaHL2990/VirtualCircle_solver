// 共用库存和截图核对的卡名搜索。卡名、类型和编号始终从当前数据库读取。
const CardPicker=(()=>{
  const compare=new Intl.Collator('zh-CN-u-co-pinyin').compare
  const starts=[...'阿八嚓哒妸发旮哈讥咔垃妈拿噢趴期然撒他挖昔压匝']
  const letters='abcdefghjklmnopqrstwxyz'
  const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
  function initials(name){
    return [...name].map(c=>/[\u4e00-\u9fff]/.test(c)?
      letters[starts.findLastIndex(k=>compare(c,k)>=0)]||c:c).join('')
  }
  const indexes=new WeakMap()
  function search(cards,text,preferred=[]){
    if(!indexes.has(cards)){
      indexes.set(cards,Object.entries(cards).map(([name,c])=>{
        const key=normalize(name)
        const others=[c.kind,c.id,...(c.tags||[]),...(c.aliases||[])].filter(Boolean).map(normalize)
        return {name,key,short:initials(key),others}
      }))
    }
    const q=normalize(text)
    function score({name,key,short,others}){
      if(!q){
        const i=preferred.indexOf(name)
        return i<0?preferred.length:i
      }
      if(key===q)return 0
      if(short===q)return 1
      if(key.startsWith(q))return 2
      if(key.includes(q))return 3
      if(short.startsWith(q))return 4
      if(short.includes(q))return 5
      if(others.some(s=>s.includes(q)))return 6
      return -1
    }
    return indexes.get(cards).map(item=>({name:item.name,rank:score(item)}))
      .filter(a=>a.rank>=0).sort((a,b)=>a.rank-b.rank).map(a=>a.name)
  }

  let serial=0
  function bind(input,source,onChange,preferred=[]){
    const currentCards=()=>typeof source==='function'?source():source
    const id='cardChoices'+(++serial)
    input.type='search'
    input.classList.add('cardSearch')
    input.autocomplete='off'
    input.spellcheck=false
    input.placeholder='卡名或首字母'
    input.setAttribute('role','combobox')
    input.setAttribute('aria-autocomplete','list')
    input.setAttribute('aria-expanded','false')
    let list,results,active,composing=false
    function close(){
      if(!list)return
      list.remove()
      list=null
      input.setAttribute('aria-expanded','false')
      input.removeAttribute('aria-activedescendant')
      input.removeAttribute('aria-controls')
      document.removeEventListener('scroll',position,true)
      window.removeEventListener('resize',position)
    }
    // 列表放到弹窗本身，避免被卡栏的滚动区域裁掉。
    function position(e){
      if(!list||e?.target===list)return
      const r=input.getBoundingClientRect(),width=Math.min(innerWidth-16,Math.max(222,r.width))
      const above=innerHeight-r.bottom<200&&r.top>innerHeight-r.bottom
      Object.assign(list.style,{
        width:width+'px',left:Math.max(8,Math.min(r.left,innerWidth-8-width))+'px',
        maxHeight:Math.min(252,(above?r.top:innerHeight-r.bottom)-10)+'px',
        top:above?'auto':r.bottom+4+'px',bottom:above?innerHeight-r.top+4+'px':'auto'
      })
    }
    function choose(name){
      input.value=name
      close()
      onChange(name)
      input.select()
    }
    function highlight(i){
      if(!results.length)return
      list.children[active]?.setAttribute('aria-selected','false')
      active=(i+results.length)%results.length
      const target=list.children[active]
      target.setAttribute('aria-selected','true')
      input.setAttribute('aria-activedescendant',target.id)
      target.scrollIntoView({block:'nearest'})
    }
    function open(query){
      const cards=currentCards()
      const current=Object.hasOwn(currentCards(),input.value)?input.value:''
      results=search(cards,query,current?[current,...preferred]:preferred)
      if(!list){
        list=document.createElement('div')
        list.id=id
        list.className='cardChoices'
        list.setAttribute('role','listbox')
        list.setAttribute('aria-label','匹配的心得卡')
        list.onmousedown=e=>e.preventDefault()
        ;(input.closest('dialog')||document.body).append(list)
        input.setAttribute('aria-controls',id)
        input.setAttribute('aria-expanded','true')
        document.addEventListener('scroll',position,true)
        window.addEventListener('resize',position)
      }
      list.replaceChildren()
      list.scrollTop=0
      active=-1
      input.removeAttribute('aria-activedescendant')
      if(!results.length)list.textContent='未找到，试试卡名中的一个字'
      for(const [i,k] of results.entries()){
        const row=document.createElement('div'),meta=document.createElement('small'),c=cards[k]
        row.id=id+'-'+i
        row.setAttribute('role','option')
        row.textContent=k
        meta.textContent=(!query&&!current&&preferred.includes(k)?'相似 · ':'')+c.kind+' · '+c.cap+'★'
        if(c.image)row.prepend(thumbnail(c.image))
        row.append(meta)
        row.onclick=()=>choose(k)
        list.append(row)
      }
      position()
      highlight(0)
    }
    input.onfocus=()=>{input.select();open(Object.hasOwn(currentCards(),input.value)?'':input.value)}
    input.onclick=()=>{if(!list)input.onfocus()}
    input.onblur=close
    input.oncompositionstart=()=>{composing=true}
    input.oncompositionend=()=>{composing=false;input.oninput()}
    input.oninput=()=>{
      onChange(!composing&&Object.hasOwn(currentCards(),input.value)?input.value:'')
      if(!composing&&document.activeElement===input)open(input.value)
    }
    input.onkeydown=e=>{
      if(composing||e.isComposing||e.keyCode===229)return
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault()
        if(!list)open(Object.hasOwn(currentCards(),input.value)?'':input.value)
        else highlight(active+(e.key==='ArrowDown'?1:-1))
      }else if(e.key==='Enter'&&list){
        e.preventDefault()
        if(results[active])choose(results[active])
      }else if(e.key==='Escape'&&list){
        e.preventDefault()
        close()
      }
    }
  }
  function thumbnail(image){
    const img=new Image()
    img.alt=''
    img.src=image
    img.className='cardThumb'
    if(CardArt.isBuiltin(image))img.classList.add('artBuiltin')
    return img
  }
  return {bind,search,thumbnail}
})()
