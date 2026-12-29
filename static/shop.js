// 商店只记录可买张数。计算后展示建议，库存和 PT 仍保留当前对局的值。
const ShopUI=(()=>{
  const colors={15:'绿',20:'蓝',25:'紫',30:'黄'}
  const prices=cap=>d.prices?.[cap]??data.prices[cap]
  const rarity=c=>c.rarityCap??c.cap
  const price=code=>prices(rarity(data.variants[code]))

  function pruneRequired(){
    d.required=d.required.filter(k=>levelCodes(k).some(code=>d.stock[code]||d.shop?.[code]))
  }
  function editOffer(code,delta){
    const qty=(d.shop[code]||0)+delta
    if(qty>32)return
    if(qty>0)d.shop[code]=qty
    else delete d.shop[code]
    pruneRequired()
    stock();changed()
  }
  function updateAdd(){
    const code=levelCodes($('shopChoose').value)[0]
    $('shopAdd').disabled=!code||d.shop[code]>=32
  }
  function offers(){
    const total=Object.values(d.shop).reduce((a,b)=>a+b,0)
    $('shopQty').textContent=total+' 张'
    $('clearShop').hidden=!total
    $('shop').replaceChildren()
    updateAdd()
    $('priceSummary').textContent=Object.entries(colors).map(([cap,label])=>label+prices(cap)).join(' ')
    for(const [code,n] of Object.entries(d.shop)){
      const c=data.variants[code],el=document.createElement('div')
      el.className='offer'
      el.innerHTML='<div class="row"><b class="t'+names.indexOf(c.kind)+'">'+c.kind[0]+'</b><strong></strong><button>−</button><span>'+Number(n)+'</span><button>＋</button></div>'+
        '<div class="row"><span class="price price'+rarity(c)+'">'+colors[rarity(c)]+' · '+Number(price(code))+' PT</span>'+
        (c.trait?'<label><input type="checkbox"> 必激活</label>':'')+'</div>'
      const title=el.querySelector('strong')
      title.textContent=c.name+(c.level===1?'':' Lv.'+c.level)
      if(data.cards[c.name].image)title.prepend(CardPicker.thumbnail(data.cards[c.name].image))
      title.onclick=()=>previewCard(code)
      const [minus,plus]=el.querySelectorAll('button')
      minus.setAttribute('aria-label','减少一张可购'+c.name)
      plus.setAttribute('aria-label','增加一张可购'+c.name)
      minus.onclick=()=>editOffer(code,-1)
      plus.disabled=n>=32
      plus.onclick=()=>editOffer(code,1)
      if(c.trait)bindRequired(el.querySelector('input'),c.name)
      $('shop').append(el)
    }
  }
  function load(){
    d.shop??={}
    d.pt??=0
    d.allowSell??=false
    $('pt').value=d.pt
    $('allowSell').checked=d.allowSell
    $('sellOrder').hidden=!d.allowSell
    for(const input of $('prices').querySelectorAll('input'))input.value=prices(input.name)
  }
  function init(){
    $('pt').oninput=()=>{d.pt=Number($('pt').value);changed()}
    $('sellPrice').textContent='每张 +'+data.sellPrice+' PT'
    $('allowSell').onchange=()=>{
      d.allowSell=$('allowSell').checked
      $('sellOrder').hidden=!d.allowSell
      changed()
    }
    for(const [cap,color] of Object.entries(colors)){
      const label=document.createElement('label'),input=document.createElement('input')
      label.className='price'+cap
      label.textContent=color+'卡'
      Object.assign(input,{type:'number',name:cap,required:true,min:1,max:99999,step:1})
      input.oninput=()=>{
        if(input.validity.valid){
          d.prices??={}
          if(input.valueAsNumber===data.prices[cap])delete d.prices[cap]
          else d.prices[cap]=input.valueAsNumber
          offers()
        }
        changed()
      }
      label.append(input);$('prices').append(label)
    }
    $('resetPrices').onclick=()=>{
      delete d.prices
      for(const input of $('prices').querySelectorAll('input'))input.value=prices(input.name)
      offers();changed()
    }
    CardPicker.bind($('shopChoose'),()=>data.cards,updateAdd)
    $('shopAdd').onclick=()=>{
      const code=levelCodes($('shopChoose').value)[0]
      if(code)editOffer(code,1)
    }
    $('clearShop').onclick=()=>{
      if(!confirm('移除本轮所有可购卡牌，保留已持有的卡牌和 PT？'))return
      d.shop={}
      pruneRequired()
      stock();changed()
    }
  }
  function valid(){
    const invalid=$('market').querySelector('input:invalid')
    if(!invalid)return true
    if(invalid.closest('#prices'))$('pricePanel').open=true
    invalid.reportValidity()
    status(invalid.id==='pt'?'当前 PT 请填 0 至 9999999 的整数。':'购买单价请填 1 至 99999 的整数。',true)
    return false
  }
  function report(trade){
    if(!trade)return ''
    const lines=['<section id="tradePlan"><h2>交易建议 <span>剩余 '+trade.balance+' PT</span></h2>']
    if(!trade.cost)lines.push('<p>无需交易，保留当前持卡。</p>')
    for(const side of ['sell','buy']){
      const selling=side==='sell'
      const entries=Object.entries(trade[side])
      if(selling)entries.sort(([a],[b])=>{
        const left=data.variants[a],right=data.variants[b]
        return rarity(left)-rarity(right)||left.level-right.level
      })
      for(const [code,n] of entries){
        const c=data.variants[code],unit=selling?data.sellPrice:price(code)
        lines.push('<div class="tradeLine '+side+'"><b>'+(selling?'卖出':'买入')+'</b><span>'+escapeHtml(c.name)+' Lv.'+c.level+
          ' × '+n+'</span><span>单价 '+unit+' PT</span><strong>'+(selling?'+':'−')+unit*n+' PT</strong></div>')
      }
    }
    if(trade.cost)lines.push('<p>当前 '+trade.pt+' PT ＋ 卖出 '+trade.earned+' PT − 买入 '+trade.cost+' PT ＝ '+trade.balance+' PT</p>')
    lines.push('</section>')
    return lines.join('')
  }
  return {init,load,offers,valid,price,pruneRequired,report}
})()
