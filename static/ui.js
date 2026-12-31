const $=id=>document.getElementById(id)
const MAX_ROSTER=4, MAX_LINEUP=3
const names=['破招','格挡','会心','闪避'], keys=['box','budget','count','mode','seconds']
const scoreLabels={top3:'最高三项',min:'最低项',attack:'攻击',pressure:'抗压',traits:'特性'}
const tools={O:'开放',T:'特殊',L:'锁定',S:'锁定特殊',X:'禁用'}
const desc={sum:'每种策略取上阵者最高值，再相加。',star:'比较全盘有效星数，含机体星数。',min:'优先提高四项中的最低值。同分时看总星。',top3:'四项最高拼点取前三项相加。'}
// 自定义卡库反复编辑时复用同一存档位置，记录完整版本，避免每次保存都多留一份对局。
const gameKey=v=>'xuhuan.v2.'+v.replace(/\+.*/, '+custom')
let pendingRosterBackup
function storeGame(game,v){
  // 首次自动保存前备份旧阵容。如存储空间不足，停止写入，避免覆盖原局。
  if(pendingRosterBackup){
    localStorage.setItem(...pendingRosterBackup)
    pendingRosterBackup=null
  }
  localStorage.setItem(gameKey(v),JSON.stringify({d:game,dbVersion:v,example,defaultSeconds:data.sample.seconds,
    snapshot:BoardReview.snapshot(game)}))
}
const coord=p=>'ABCDEF'[p%6]+(Math.floor(p/6)+1)
const fresh=()=>({logic:0,will:0,sense:0,base:[0,0,0,0],attack:40,pressure:400,highest:''})
let data,d,r,brush='O',editing=true,example=true,version=0,cache={}
function savedGame(storage,version){
  const current=storage.getItem(gameKey(version))
  if(version.includes('+'))return current&&JSON.parse(current).dbVersion===version?current:null
  if(current!==null)return current
  // 内置卡库第 2 版只改感知语义。仅有一个来源时沿用第 1 版输入，原存档保留。
  if(version.startsWith('vcircle.base@2:')){
    const prior=Object.keys(storage).filter(k=>k.startsWith('xuhuan.v2.vcircle.base@1:'))
    if(prior.length===1)return storage.getItem(prior[0])
  }
  return storage.getItem('xuhuan.v1')
}
function restoreBudget(stored,defaultSeconds){
  // 旧版会自动保存默认的 4 秒。只迁移一次，之后用户可自行改回 4 秒。
  const seconds=stored.d.seconds
  return seconds==null||(!stored.defaultSeconds&&seconds===4)?defaultSeconds:seconds
}
function restoreGrid(box,grid){
  // 仅替换和旧版初始盘面完全相同的存档，保留已有的开格和手动调整。
  const old={
    '聚光灯++':'LLSLLL'+'LLSSLL'+'LSOOSS'+'SSOOSL'+'LLSSLL'+'LLLSLL',
    合锋破阵:'LLSSLL'+'LLLSLL'+'SSOOSL'+'LSOOSS'+'LLSLLL'+'LLSSLL'
  }
  return old[box]===grid?data.boxes[box].pve:grid
}
function save(){
  try{
    if(data.cardOverrides&&!CardEditor.current())throw Error('卡库已更新')
    storeGame(d,data.dbVersion)
    $('saved').textContent=example?'演示数据 · 已自动保存':'本机已自动保存'
  }
  catch{$('saved').textContent='浏览器未允许保存'}
}
function status(msg,bad=false){
  $('status').textContent=msg;$('status').className=bad?'error':''
}
function boxInfo(count,total){
  const box=data.boxes[d.box]
  if(d.box==='村好剑'){
    const stars=total==null?'满 50★':total>=50?'已达 50★':'还差 '+(50-total)+'★'
    const team=count===1?'需至少 2 台，当前未满足':'至少 2 台'
    return box.note+'游刃有余（'+stars+'）在 1 号位对抗属性克制对手时，于对抗结束后使该属性 +25%。百炼成钢（'+team+'）在 2 号位首次登场后使全队驻场增伤 +15%。两项战斗效果不计分。'
  }
  if(!box.growth)return box.note
  const g=box.growth,attr=g.attr==='logic'?'芯盒逻辑':'全队总感知'
  const state=count?count===box.units?'人数符合':'人数不符，未加星':'按实际上阵数结算'
  const stars=g.name+'按'+attr+'每满 '+g.step+' 点给'+g.kinds.join('、')+'卡各 +1★，每张最多 +5★。'
  const placement='恰好上阵 '+box.units+' 台时，'+box.note+'各 +'+box.stars+'★（'+state+'）。'
  if(d.box==='区域骑士')return stars+placement+'区域联动使占用特殊格的机体驻场增伤 +20%，每台只算一次。'
  if(d.box==='三角进攻')return stars+placement+'三位一体在上阵 3 台时使援助增伤 +20%。'
  const threshold=total==null?'满 100★':total>=100?'已达 100★':'还差 '+(100-total)+'★'
  return stars+placement+'锋芒毕露（'+threshold+'）按全部星数每星额外增加 3 抗压、0.1% 驻场增伤。'
}
function senseHint(result){
  const all=d.people.length===1||d.people.length===d.count
  const lineup=all?d.people:result?.people.map(a=>d.people[a.index])
  const estimate=lineup?.reduce((n,a)=>n+a.sense,0)
  const sense=d.teamSense??estimate
  if(sense==null)return d.people.length===MAX_ROSTER?
    '四人合计 '+d.people.reduce((n,a)=>n+a.sense,0)+'，留空只按上阵估算。':'未填全队值，求解时按上阵机体估算。'
  const g=data.boxes[d.box].growth
  const bonus=g?.attr==='sense'?' · '+g.name+' +'+Math.min(5,Math.floor(sense/g.step))+'★':''
  if(d.teamSense==null)return '上阵估算 '+sense+bonus+' · 含替补请补填'
  if(sense<estimate)return '全队值小于上阵合计 '+estimate+'，请核对感知。'
  return '全队 '+sense+(estimate==null?'':' · 上阵 '+estimate)+bonus
}
function changed(clear=true){
  Experiment.cancel()
  version++;r=null;editing=true
  $('labAdvice').hidden=true
  $('searchProgress').hidden=true
  if(clear)cache={}
  $('report').innerHTML='';$('detail').textContent=''
  $('planPanel').hidden=true
  Desk.sync()
  $('scoreLimits').hidden=d.mode!=='mix'
  const active=Object.entries(scoreLabels).filter(([k])=>d.minScores[k]>0)
  $('limitSummary').textContent=active.length?active.map(([k,label])=>label+' ≥ '+d.minScores[k]).join(' · '):'（可选）'
  $('boxRule').textContent=boxInfo(d.count)
  $('senseHint').textContent=senseHint()
  $('presets').hidden=!data.boxes[d.box].pve
  $('pvp').hidden=!data.boxes[d.box].pvp
  $('logic').textContent=d.people.length===1||d.count===d.people.length?d.people.reduce((n,a)=>n+a.logic,0):'求解后显示'
  status(example?'演示数据 · 可直接试算，或点「新对局」录入自己的机体和持卡。':'按当前目标、输出和生存分别求解，重合方案自动合并。')
  draw();save()
}
function updateCount(){
  const fixed=data.boxes[d.box].fixedCount
  d.count=fixed||Math.min(d.count,d.people.length,MAX_LINEUP)
  const select=$('count')
  select.disabled=!!fixed
  select.innerHTML=fixed?'<option value="'+fixed+'">'+fixed+' 台</option>':
    '<option value="0">自动选择</option>'+d.people.slice(0,MAX_LINEUP).map((_,i)=>'<option value="'+(i+1)+'">'+(i+1)+' 台</option>').join('')
  select.value=d.count
}
function form(){
  d.people.forEach(a=>{a.attack??=40;a.pressure??=400;a.highest??=''})
  ShopUI.load()
  updateCount()
  for(const id of keys)$(id).value=d[id]
  $('teamSense').value=d.teamSense??''
  d.minScores??={}
  for(const input of $('limitFields').querySelectorAll('input'))input.value=d.minScores[input.name]??''
  d.scoringVersion=2
  Desk.render()
  stock();changed()
}
function levelCodes(name){
  return data.levels?.get(name)||[]
}
function previewCard(code){
  $('choose').value=data.variants[code].name
  showCard(code)
  $('cardPreview').open=true
}
function bindRequired(input,name){
  input.checked=d.required.includes(name)
  input.onchange=()=>{
    d.required=input.checked?[...d.required,name]:d.required.filter(k=>k!==name)
    stock();changed()
  }
}
function stock(){
  ShopUI.offers()
  $('stock').replaceChildren()
  $('qty').textContent=Object.values(d.stock).reduce((a,b)=>a+b[0],0)+' 张'
  showCard()
  for(const [code,[n,cap]] of Object.entries(d.stock)){
    const c=data.variants[code],k=c.name,el=document.createElement('div');el.className='item'
    el.innerHTML='<div class="row"><b class="t'+names.indexOf(c.kind)+'">'+c.kind[0]+'</b><strong></strong><button>−</button><span>'+n+'</span><button>＋</button></div>'+
      '<div class="row"><select class="level" ></select><label>上限 <input type="number" min="1" max="99" value="'+cap+'"></label>'+
      (c.trait?'<label><input type="checkbox"> 必激活</label>':'')+'</div>'
    el.querySelector('strong').textContent=k
    if(data.cards[k].image)el.querySelector('strong').prepend(CardPicker.thumbnail(data.cards[k].image))
    el.querySelector('strong').onclick=()=>previewCard(code)
    const level=el.querySelector('select')
    level.setAttribute('aria-label','调整一张'+k+'的等级')
    for(const next of levelCodes(k)){
      const v=data.variants[next]
      level.add(new Option('Lv.'+v.level,next))
    }
    level.value=code
    function removeOne(){
      if(!--d.stock[code][0])delete d.stock[code]
      ShopUI.pruneRequired()
      stock();changed()
    }
    level.onchange=()=>{
      const to=level.value
      if(d.stock[to]?.[0]>=32){level.value=code;return}
      d.stock[to]??=[0,cap];d.stock[to][0]++
      removeOne()
    }
    const [minus,plus]=el.querySelectorAll('button')
    minus.onclick=removeOne
    plus.disabled=n>=32
    plus.onclick=()=>{d.stock[code][0]++;stock();changed()}
    const [num,req]=el.querySelectorAll('input')
    num.setAttribute('aria-label',k+'星数上限')
    num.title=k+'星数上限'
    if(req)req.title='必须激活'+k+'的特性'
    num.dataset.card=k
    num.oninput=()=>{
      for(const key of levelCodes(k))if(d.stock[key])d.stock[key][1]=Number(num.value)
      for(const other of $('stock').querySelectorAll('input[data-card]')){
        if(other.dataset.card===k&&other!==num)other.value=num.value
      }
      if($('choose').value===k)$('cap').value=num.value
      changed()
    }
    if(req)bindRequired(req,k)
    $('stock').append(el)
  }
}
function buffText(name,value){
  return name+' +'+value+(name==='协同'||name==='积极'?' 点':'%')
}
function showCard(code){
  const k=$('choose').value
  if(!Object.hasOwn(data.cards,k)){
    $('cardPreview').hidden=true
    $('add').disabled=$('cap').disabled=true
    $('cap').value=''
    return
  }
  $('cardPreview').hidden=false
  $('add').disabled=false
  const c=data.variants[code]||data.cards[k]
  const picker=$('previewLevel')
  if(data.levels&&picker.dataset.card!==k){
    picker.dataset.card=k
    picker.replaceChildren()
    for(const key of levelCodes(k)){
      const n=data.variants[key].level
      picker.add(new Option('Lv.'+n,n))
    }
  }
  picker.value=c.level
  $('cardInfo').textContent='Lv.'+c.level+' · '+Object.entries(c.bonuses).map(([k,v])=>buffText(k,v/10)).join('，')+'。'+c.rule
  $('logicLabel').hidden=!c.trait
  const logic=Math.max(0,Math.trunc(Number($('previewLogic').value)))
  $('traitInfo').textContent=c.trait?traitText(data.cards[k],logic):''
  const existing=levelCodes(k).find(key=>d.stock[key])
  $('cap').disabled=!!existing
  const cap=existing?d.stock[existing][1]:c.cap
  if($('cap').options&&![...$('cap').options].some(o=>Number(o.value)===cap))$('cap').add(new Option(cap+'★',cap))
  $('cap').value=cap
}
function traitText(c,logic){
  const t=CardMechanics.preview(c,logic)
  if(!t)return '特性数值暂时无法预览，请核对卡库参数。'
  const note=Object.values(c.trait.params).some(v=>Array.isArray(v)&&v.length>1)?'芯盒逻辑 '+logic:'固定效果'
  return t.effect+'（'+note+'） · 常态 '+t.normal+' · '+c.kind+'胜出 '+t.win
}
function detail(p){
  const a=r.cards[p], c=data.variants[a.code]
  const sources=Object.entries(a.sources).map(([k,v])=>k+' +'+v).join(' · ')
  const buffs=Object.entries(c.bonuses).map(([k,v])=>buffText(k,v/10)).join('，')
  $('detail').textContent=coord(p)+' '+a.name+' Lv.'+c.level+'  '+a.star+'★'+(a.lost?'（溢出 '+a.lost+'）':'')+'\n'+sources+'\n'+
    (a.near.length?'机体 '+a.near.map(i=>i+1).join('、')+' 获得 '+c.kind+' +'+r.total+'，'+buffs:'未相邻机体，不提供相邻属性加成')+
    '\n'+c.rule+(c.trait?'\n'+(a.active?'已激活':'未激活')+' · '+traitText(data.cards[c.name],r.logic):'')
}
function draw(){
  const show=r&&!editing
  Experiment.indicate(show?r:null)
  $('inspectSynergy').hidden=!show
  $('title').textContent=show?'推荐摆放  ·  '+r.total+' ★':'编辑芯盒'
  $('toggle').hidden=!r;$('toggle').textContent=show?'编辑格子':'查看推荐'
  $('accept').disabled=!show||!r.unlock.length
  $('tools').hidden=!!show
  $('board').replaceChildren()
  const active=new Set([...d.grid].flatMap((c,p)=>'OT'.includes(c)?[p]:[]))
  const mechs={}
  if(show){
    r.unlock.forEach(p=>active.add(p))
    for(const a of r.people)for(const gap of [0,1,6,7])mechs[a.pos+gap]=a
  }
  const rows='123456',cols='ABCDEF'
  for(let y=-1;y<6;y++)for(let x=-1;x<6;x++){
    const p=y*6+x
    if(y<0||x<0){
      const lab=document.createElement('small');lab.textContent=y<0?(cols[x]||''):rows[y];$('board').append(lab);continue
    }
    const b=document.createElement('button'),state=d.grid[p],a=show&&r.cards[p],mech=mechs[p]
    const edge=!active.has(p)&&state!=='X'&&[p-6,p+6,x>0?p-1:-1,x<5?p+1:-1].some(q=>active.has(q))
    const special='TS'.includes(state)
    b.className='cell '+(active.has(p)?'open':edge?'edge':state==='X'?'void':'locked')+(special?' special':'')
    b.title=coord(p)+' '+tools[state]
    if(mech){
      if(p!==mech.pos)continue
      b.className='cell mech';b.style.gridArea=(y+2)+' / '+(x+2)+' / span 2 / span 2'
      b.innerHTML='<b>0'+(mech.index+1)+'</b><span></span>'
      b.querySelector('span').textContent=(d.people[mech.index].name||'机体')+' · 3★'
    }else if(a){
      b.className+=' card t'+names.indexOf(data.cards[a.name].kind)
      b.innerHTML='<strong></strong><b>'+a.star+'★</b>'
      b.querySelector('strong').textContent=a.name
      b.title+=' · '+a.name+' Lv.'+data.variants[a.code].level+' · '+a.star+'★'
      const image=data.cards[a.name].image
      if(image)b.prepend(CardPicker.thumbnail(image))
      b.onclick=()=>detail(p)
    }else b.textContent=state==='X'?'×':active.has(p)?'':edge?'+':'·'
    if(show&&r.unlock.includes(p))b.classList.add('new')
    if(!show)b.onclick=()=>{d.grid=d.grid.slice(0,p)+brush+d.grid.slice(p+1);changed()}
    $('board').append(b)
  }
  $('legend').textContent=show?'点击卡牌查看加星明细　·　✦ 特殊格':'选上方笔刷后点格子　·　粉框可解锁　·　✦ 特殊格'
}
function rememberResult(mode,result){
  if(result.alternatives){cache[mode]=result;return result}
  if(mode!=='star')cache[mode]=result
  const prev=cache.star
  // 同星优先少解锁，再比较买入开销和卖出卡牌的品质。
  const rank=a=>37*a.total-a.unlock.length
  const cost=a=>a.trade?.cost??0
  const sold=a=>Object.entries(a.trade?.sell??{}).reduce((n,[code,qty])=>n+qty*((data.variants[code].rarityCap??data.variants[code].cap)-15)/5,0)
  if(prev&&rank(prev)>rank(result))return cache[mode]
  if(prev&&rank(prev)===rank(result)){
    const diff=cost(prev)-cost(result)||sold(prev)-sold(result)
    if(diff<0||diff===0&&(mode!=='star'||prev.optimal))return cache[mode]
  }
  // 其他目标的最优性和综合分不适用于总星。
  cache.star=mode==='star'?result:{...result,parts:null,optimal:false,reused:true}
  return cache[mode]
}
function solveInput(){
  const best=cache.star
  if(d.mode!=='star'||!best)return d
  return {...d,starHint:{
    units:best.people.map(a=>[a.index,a.pos]),
    cards:Object.entries(best.cards).map(([p,c])=>[Number(p),c.code]),
    unlock:best.unlock
  }}
}
function escapeHtml(text){
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}
function report(){
  editing=false;draw()
  $('senseHint').textContent=senseHint(r)
  $('boxRule').textContent=boxInfo(r.people.length,r.total)
  const v=r.values[d.mode],b=r.bonus
  $('logic').textContent=r.logic
  const method=r.method==='alternative'?'方向推荐':r.method==='small'?'小盘精确搜索':r.method==='bound'?'达到上界':
    r.timing?.calls?'CP-SAT '+r.timing.workers+' 线程':'启发式试摆'
  const proof=r.provenMetrics&&!r.optimal?'  ·  已证明 '+r.provenMetrics.length+'/5 项基准':''
  const direction=r.directions?.[0]
  const targetLabel=direction==='output'?'  ·  '+(d.strategy.lead<0?'队均':'主手')+'攻击 '+r.attackTarget:
    direction==='survival'?'  ·  平均抗压 '+r.metrics.pressure/1000:r.parts?'':'  ·  目标值 '+Desk.format(v)
  status(r.rank?'协同推荐 · '+r.elapsed+' 秒求解 · 已复核合法候选，未证全局最优':
    r.reused?'沿用其他目标找到的高星摆法，点击计算可继续搜索总星。':
    (r.optimal?'已证最优':r.fallback?'候选方案，未证最优':'限时推荐，未证最优')+'  ·  '+r.elapsed+' 秒'+targetLabel+
    (!r.optimal&&r.bound!=null?'  ·  上界 '+Desk.format(r.bound):'')+proof+'  ·  '+method)
  const lines=[ShopUI.report(r.trade),'<section>']
  const average=(d.mode==='team'||d.strategy.highest)&&d.strategy.scope==='average'
  if(d.mode==='team')lines.push('<h2>'+(average?'全队加权均值':'全队峰值')+' <span>偏好分 '+Desk.format(v)+'</span></h2>')
  if(r.parts){
    lines.push('<h2>综合评分 <span>'+v.toFixed(2)+' / 100</span></h2><div class="scores">')
    for(const [k,label] of Object.entries(scoreLabels)){
      const unit=['attack','pressure'].includes(k)?1000:1
      const peak=r.reference[k]/unit
      const proven=r.optimal||r.provenMetrics?.includes(k)
      lines.push('<div title="本次最高 '+peak+(proven?'，已证最优':'，限时基准')+'">'+label+'<b>'+r.parts[k].toFixed(2)+'<small> / '+data.weights[k]+'</small></b></div>')
    }
    lines.push('</div>')
    $('title').textContent='推荐摆放 · '+r.total+' ★ · '+v.toFixed(2)+' 分'
  }
  if(d.mode!=='team'&&d.strategy.highest)lines.push('<h2>'+(average?'全队加权均值':'全队峰值')+' <span>'+d.strategy.highest+'最高 ✓</span></h2>')
  const stats=Desk.stats(r)
  lines.push('<div class="stats">'+names.map((t,i)=>'<div class="t'+i+'">'+t+'<b>'+stats[i]+'</b></div>').join('')+'</div>')
  for(const a of r.people)lines.push('<p><b class="unitTitle">机体 '+(a.index+1)+' · '+coord(a.pos)+'</b>　预计攻击 '+a.attack+'　抗压 '+a.pressure+'<br>'+a.values.map((v,i)=>names[i]+' '+v).join(' · ')+'　'+(d.people[a.index].highest?d.people[a.index].highest+'最高 ✓':'')+'</p>')
  const unique=[...new Set(r.traits)]
  lines.push('<p><b>特性 '+unique.length+' 种</b>　'+(escapeHtml(unique.join('、'))||'无')+'</p><details><summary>查看加成与计分说明</summary>')
  if(data.boxes[d.box].attackPerStar)lines.push('<p>'+d.box+'　攻击 +'+b.attack+'　抗压 +'+b.pressure+'　同接 +'+b.live+
    (b.damage?'　驻场增伤 +'+b.damage+'%':'')+(b.assist?'　援助增伤 +'+b.assist+'%':'')+'</p>')
  for(const a of r.people)lines.push('<p>机体 '+(a.index+1)+'　'+Object.entries(a.buffs).map(([k,v])=>escapeHtml(buffText(k,v))).join('　')+'</p>')
  if(r.parts)lines.push('<p>基础综合分按本次候选最高值折算。拼点各取上阵机体最高值，攻防取平均。先乘相邻卡加成，再加芯盒固定值。基础分按特性种类计分。智能配队另算实际特性收益，扣除基础分中的特性数量分。</p>')
  lines.push('</details></section>')
  $('report').innerHTML=lines.join('')
  Desk.compare()
  $('report').querySelectorAll('.unitTitle').forEach((title,i)=>{
    const index=r.people[i].index,a=d.people[index]
    if(a.name)title.textContent+=' · '+a.name
    title.textContent+=' · '+Experiment.duty(r,index)+(d.mode==='team'?' ×'+a.weight:'')
  })
  $('legend').textContent+='　·　'+(r.unlock.length?'解锁顺序　'+r.unlock.map(coord).join(' → '):'无需开格')
  $('detail').textContent=''
}
function trackSearch(ticket){
  const root=$('searchProgress'),bar=root.querySelector('progress'),label=root.querySelector('span')
  const began=performance.now(),budget=d.seconds,token=window.crypto?.randomUUID?.()
  const phases={small:'检查小盘规模',seed:'试摆与换卡',model:'建立约束',primary:'寻找更优摆法',
    mix:'优化综合评分',expense:'同分方案比较交易开销',output:'优化输出面板',survival:'优化全队抗压'}
  let busy=false,finished=false
  function update(info){
    if(finished||ticket!==version||!info.phase)return
    const {phase,value,bound,stars}=info
    const text=[phases[phase]||'求分项基准 · '+scoreLabels[phase]]
    if(value!=null){
      const scale=phase==='primary'&&d.mode==='team'?100:phase==='mix'?10000:['attack','pressure','output','survival'].includes(phase)?1000:1
      const format=n=>phase==='mix'?(n/scale).toFixed(2)+' 分':String(n/scale)
      text.push('当前 '+format(value))
      if(bound!=null&&phase!=='mix')text.push('上界 '+format(bound))
    }
    if(stars!=null&&(phase!=='primary'||d.mode!=='star'))text.push(stars+'★')
    status(text.join('  ·  '))
  }
  async function tick(){
    if(ticket!==version||finished)return
    const elapsed=(performance.now()-began)/1000
    root.hidden=false
    bar.max=budget;bar.value=Math.min(budget,elapsed)
    label.textContent='已用 '+elapsed.toFixed(1)+' 秒 · 搜索预算 '+budget+' 秒'
    if(!window.solveInBrowser&&token&&!busy){
      busy=true
      try{
        const res=await fetch('/progress/'+token,{cache:'no-store'})
        if(res.ok)update(await res.json())
      }catch{}finally{busy=false}
    }
  }
  const timer=setInterval(tick,450)
  return {token,update,stop(){finished=true;clearInterval(timer);root.hidden=true}}
}
async function run(){
  const invalid=document.querySelector('.setup input:invalid, #people input:invalid')
  if(invalid&&invalid.id!=='teamSense'){
    invalid.reportValidity()
    status('请核对芯盒设置和机体面板，属性可填 0 至 9999 的整数。',true)
    return
  }
  if($('market').querySelector('input:invalid'))Desk.supply(true)
  if(!ShopUI.valid())return
  if(!$('teamSense').reportValidity()){
    status('全队总感知请填 0 到 '+$('teamSense').max+' 的整数，或留空按上阵机体估算。',true)
    return
  }
  if(d.mode==='mix'){
    const invalid=$('limitFields').querySelector('input:invalid')
    if(invalid){
      $('scoreLimits').open=true
      invalid.reportValidity()
      status(scoreLabels[invalid.name]+'最低分请填 0 到 '+invalid.max+'，最多两位小数。',true)
      return
    }
  }
  const ticket=version
  const progress=trackSearch(ticket)
  $('solve').disabled=true;$('solve').textContent='正在计算…'
  status(window.solveInBrowser?'正在准备浏览器计算，首次加载需要下载运行库…':'正在搜索合法摆放，求解预算 '+d.seconds+' 秒')
  try{
    const input={...solveInput(),plans:3,dbVersion:data.dbVersion}
    if(Experiment.enabled()){
      input.experiment=true
      input.synergyHints=Experiment.hints()
    }
    if(data.cardOverrides)input.cardOverrides=data.cardOverrides
    let result
    if(window.solveInBrowser){
      result=await window.solveInBrowser(input,threads=>{
        if(version===ticket)status((threads?'浏览器 CP-SAT · '+threads+' 线程':'CP-SAT 不可用，正在试摆')+' · 搜索预算 '+d.seconds+' 秒')
      },progress.update)
    }else{
      const headers={'Content-Type':'application/json'}
      if(progress.token)headers['X-Search-Id']=progress.token
      const response=await fetch('/solve',{method:'POST',headers,body:JSON.stringify(input)})
      result=await response.json()
      if(!response.ok&&!result.error)throw Error('Solver request failed')
    }
    if(version!==ticket)return
    if(result.error){status(result.error,true);return}
    if(Experiment.enabled()){
      progress.stop()
      const count=Experiment.count()
      const label=count===1?'手动对手':count+' 种对手场景'
      status('正在比较'+label+'下的配队表现…')
      await Experiment.prepare(result,(done,total)=>{
        if(version===ticket)status('评价'+label+' · 已比较 '+done+' / '+total+' 套摆法')
      })
      if(version!==ticket)return
    }
    r=rememberResult(d.mode,result);Desk.results(r);report()
    const top=$('labAdvice').hidden?$('planPanel'):$('labAdvice')
    if(top.getBoundingClientRect().top<0)top.scrollIntoView({block:'start'})
  }catch(err){
    console.error('Calculation failed',err)
    if(ticket===version)status(window.solveInBrowser?'浏览器计算失败，请刷新后重试或使用本机版。':'无法连接计算服务，请确认启动窗口仍在运行。',true)
  }
  finally{
    progress.stop();$('solve').disabled=false;$('solve').textContent='计算配装方案'
    $('labRun').disabled=!Experiment.enabled()
  }
}
function catalogLevels(db){
  const levels=new Map(Object.keys(db.cards).map(name=>[name,[]]))
  for(const [code,c] of Object.entries(db.variants))levels.get(c.name).push(code)
  for(const codes of levels.values())codes.sort((a,b)=>db.variants[a].level-db.variants[b].level)
  return levels
}
// 对局按名称存卡。编辑时用稳定 ID 和等级迁移，避免更名后误换成另一张同名卡。
function installCatalog(next,persist){
  next.levels=catalogLevels(next)
  const byId=new Map(Object.values(next.cards).map(c=>[c.id,c]))
  const lookup=(name,source=data)=>byId.get(source.cards[name]?.id)
  const removed=new Set()
  function migrate(game,live,source=data){
    const stock={},shop={},required=[]
    for(const [from,to] of [[game.stock,stock],[game.shop||{},shop]]){
      for(const [code,item] of Object.entries(from)){
        const old=source.variants[code],card=byId.get(old.id)
        const key=card&&next.levels.get(card.name).find(k=>next.variants[k].level===old.level)
        if(!key){if(live)removed.add(old.name+' Lv.'+old.level);continue}
        to[key]=Array.isArray(item)?[item[0],item[1]===old.cap?card.cap:item[1]]:item
      }
    }
    for(const name of game.required||[]){
      const c=lookup(name,source)
      if(c?.trait&&next.levels.get(c.name).some(k=>stock[k]||shop[k]))required.push(c.name)
      else if(live)removed.add(name+'的必激活要求')
    }
    return {...game,stock,shop,required}
  }
  const original=data.original
  const sample=migrate(original.sample,false,original),game=d&&migrate(d,true)
  if(removed.size&&!confirm('以下内容会从本局移除，是否继续？\n'+[...removed].join('、')))return false
  const picks=['choose','shopChoose'].map(id=>lookup($(id).value)?.name||'')
  if(game){
    // 先写入映射后的对局，卡库写入失败时还原对局。两项成功之后才切换页面数据。
    const key=gameKey(next.dbVersion),previous=localStorage.getItem(key)
    try{storeGame(game,next.dbVersion)}
    catch{throw Error('无法保存对局，请检查浏览器存储空间。原卡库未改变。')}
    try{persist()}catch(e){
      if(previous===null)localStorage.removeItem(key)
      else localStorage.setItem(key,previous)
      throw e
    }
  }else persist()
  Object.assign(data,next,{sample})
  if(game){
    d=game
    $('choose').value=picks[0]
    $('shopChoose').value=picks[1]
    delete $('previewLevel').dataset.card
    form()
  }
  return true
}
async function init(){
  const response=await fetch(window.solveInBrowser?'data.json':'/data',{cache:'no-cache'})
  if(!response.ok)throw Error('Data request failed: '+response.status)
  data=await response.json()
  if(!data.boxes||!data.dbVersion||!data.variants||!data.weights||!data.prices||!data.sellPrice){
    status(window.solveInBrowser?'页面数据版本过旧，请强制刷新。':'本机服务版本过旧，请关闭原服务窗口，再双击 start.cmd。',true)
    return
  }

  Desk.sample(data.sample)
  data.original={sample:data.sample,cards:data.cards,variants:data.variants}
  data.levels=catalogLevels(data)
  const libraryError=data.library&&await CardEditor.init(data,installCatalog)
  ShopUI.init()
  const w=data.weights
  for(const [k,label] of Object.entries(scoreLabels)){
    const field=document.createElement('label')
    field.textContent=label+' / '+w[k]
    const input=document.createElement('input')
    Object.assign(input,{name:k,type:'number',min:0,max:w[k],step:0.01,placeholder:'不限'})
    input.oninput=()=>{
      if(input.value==='')delete d.minScores[k]
      else d.minScores[k]=Number(input.value)
      delete cache.mix
      changed(false)
    }
    field.append(input);$('limitFields').append(field)
  }
  $('clearLimits').onclick=()=>{
    d.minScores={}
    for(const input of $('limitFields').querySelectorAll('input'))input.value=''
    delete cache.mix
    changed(false)
  }
  desc.mix=`拼点共 ${w.top3+w.min} 分（前三项 ${w.top3}，最低项 ${w.min}），攻击 ${w.attack}，抗压 ${w.pressure}，不同特性共 ${w.traits} 分。每项按本次找到的最高值折算。`
  for(const name of Object.keys(data.boxes))$('box').add(new Option(name))
  for(const id of ['pattern','pve','pvp'])$(id).onclick=()=>{
    const box=data.boxes[d.box],pattern=id==='pattern'
    const grid=pattern?CardScan.pattern(d.grid,box.pve):box[id]
    const msg=pattern?'替换特殊格底纹，保留开放、锁定和禁用状态':'用'+$(id).textContent+'盘面覆盖当前格子（含禁用格）'
    if(!confirm(d.box+' · '+msg+'，保留剩余解锁次数、机体和持卡。继续吗？'))return
    d.grid=grid
    changed()
    status('已套用'+d.box+(pattern?'底纹':$(id).textContent+'盘面')+'。请核对剩余解锁次数。')
  }
  CardPicker.bind($('choose'),()=>data.cards,()=>showCard())
  $('previewLevel').onchange=$('previewLogic').oninput=()=>{
    showCard(levelCodes($('choose').value).find(key=>data.variants[key].level===Number($('previewLevel').value)))
  }
  $('add').onclick=()=>{
    const k=$('choose').value
    if(!Object.hasOwn(data.cards,k))return
    const existing=levelCodes(k).find(key=>d.stock[key])
    const code=levelCodes(k)[0]
    if(!Object.hasOwn(d.stock,code))d.stock[code]=[0,existing?d.stock[existing][1]:Number($('cap').value)]
    d.stock[code][0]=Math.min(32,d.stock[code][0]+1);stock();changed()
  }
  Desk.init()
  for(const [code,text] of Object.entries(tools)){
    const b=document.createElement('button');b.textContent=text
    b.onclick=()=>{brush=code;for(const el of $('tools').children)el.classList.toggle('selected',el===b)}
    $('tools').append(b);if(code===brush)b.click()
  }
  $('teamSense').oninput=()=>{
    const input=$('teamSense')
    if(input.value===''||!input.validity.valid)delete d.teamSense
    else d.teamSense=input.valueAsNumber
    changed()
  }
  for(const id of keys)$(id).oninput=()=>{
    d[id]=['box','mode'].includes(id)?$(id).value:Number($(id).value)
    const initial=id==='box'&&data.boxes[d.box].pve
    if(id==='box')updateCount()
    if(initial)d.grid=initial
    changed(id!=='mode'&&id!=='seconds')
    if(initial)status('已载入「'+d.box+'」联赛初始盘面。请核对剩余解锁次数。')
    if(cache[d.mode]){r=cache[d.mode];Desk.results(r);report()}
  }
  $('toggle').onclick=()=>{editing=!editing;$('detail').textContent='';if(editing)draw();else report()}
  $('accept').onclick=()=>{
    if(!confirm('仅将推荐解锁格设为开放，并扣除相应次数。继续吗？'))return
    d.grid=[...d.grid].map((v,i)=>r.unlock.includes(i)?v==='S'?'T':'O':v).join('')
    d.budget-=r.unlock.length;form()
  }
  $('solve').onclick=run
  $('reviewBoard').disabled=false
  $('reviewBoard').onclick=BoardReview.open
  $('demo').onclick=()=>{if(confirm('用演示配置替换当前对局？')){d=structuredClone(data.sample);example=true;form()}}
  $('reset').onclick=()=>{
    if(!confirm('清空机体、持卡和商店，重置 PT 与卖卡设置，保留芯盒和解锁状态？'))return
    d={...d,people:[fresh()],stock:{},count:1,required:[],mode:'team',strategy:Desk.defaults(),minScores:{}};delete d.teamSense
    d.shop={};d.pt=0;d.allowSell=false;delete d.prices
    $('shopChoose').value='';$('choose').value=''
    example=false;form()
  }
  let rosterChanged=false
  try{
    const raw=savedGame(localStorage,data.dbVersion),stored=JSON.parse(raw)
    if(stored?.d&&Object.keys(stored.d.stock).every(k=>Object.hasOwn(data.variants,k))
         &&Object.keys(stored.d.shop??{}).every(k=>Object.hasOwn(data.variants,k))
         &&stored.d.required.every(k=>data.cards[k]?.trait)){
      d=stored.d
      rosterChanged=Desk.restoreRoster(d,stored.snapshot)
      if(rosterChanged)pendingRosterBackup=['xuhuan.roster-backup.'+Date.now(),raw]
      BoardReview.restore(d,stored.snapshot)
      d.grid=restoreGrid(d.box,d.grid)
      d.seconds=restoreBudget(stored,data.sample.seconds)
      example=stored.example
    }
  }catch{}
  d??=structuredClone(data.sample)
  if(!d.scoringVersion){d.mode='mix';d.scoringVersion=2}
  Experiment.init()
  form()
  if(libraryError)status(libraryError,true)
  else if(rosterChanged)status('已移除未开放的角色，请核对上阵人数并重新确认全队总感知。'+
    (pendingRosterBackup?'原存档未覆盖，请检查浏览器存储空间。':'原对局已在此浏览器备份。'))
}
init().catch(err=>{
  console.error('Initialization failed',err)
  status('初始化失败，请检查服务并刷新页面。',true)
})
