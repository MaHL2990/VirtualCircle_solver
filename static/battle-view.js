// 模拟页只维护独立的赛前配置，校验与计算均调用同一套 Python 规则。
const BattleView=(()=>{
  const $=id=>document.getElementById(id)
  const root=$('battleLab')
  const defaults={reductionCap:.8,ppFloor:.01,ppCap:0,mana1:.5,mana2:.5,manaMax:40,
    supportPower:1,hitChance:1,reuse:true,swapOnBreak:true,swapPerRound:false,ultimateRound:3,guardRecovery:0}
  const attributes=['破招','格挡','会心','闪避']
  const tactics=['自动',...attributes].map(k=>[k,k])
  const scenes=[[0,'默认组抽取'],[-1,'无爆点'],...('警惕 疑虑 嘲讽 爆怒 失望 厌烦 嫉妒 轻蔑 贪婪 压力 浮躁 质疑 焦急 惊喜 兴奋 冷静 振奋 崇拜 暗爽 信任 共鸣 期待 鼓舞 着迷')
    .split(' ').map((name,i)=>[8000101+i*100,name])]
  let config,available=[],manualPanels,notes=[],activeSource='',edited=false,rawPending=false,busy=false
  const format=n=>Number(n.toFixed(2)).toLocaleString('zh-CN')
  const pair=a=>a.map(format).join(' / ')
  const percent=n=>Number((n*100).toFixed(1))+'%'
  const side=i=>['我方','敌方'][i]
  function el(tag,text,cls){
    const node=document.createElement(tag)
    if(cls)node.className=cls
    if(text!=null)node.textContent=text
    return node
  }
  function group(cls,...nodes){
    const row=el('div',null,cls)
    row.append(...nodes)
    return row
  }
  function fold(text,...nodes){
    const item=el('details')
    item.append(el('summary',text),...nodes)
    return item
  }
  function button(label,fn,id){
    const b=el('button',label)
    if(id)b.id=id
    b.onclick=fn
    return b
  }
  function field(label,control){
    const row=el('label',label)
    row.append(control)
    return row
  }
  function select(label,choices,value,update,id){
    const box=el('select')
    if(id)box.id=id
    for(const [key,name] of choices)box.add(new Option(name,key))
    box.value=String(value)
    box.onchange=()=>update(box.value)
    return field(label,box)
  }
  function number(label,obj,key,max,min=0,step='any',id=null){
    const input=el('input')
    Object.assign(input,{type:'number',value:obj[key]??0,min,max,required:true,step})
    if(id)input.id=id
    input.oninput=()=>{
      if(input.validity.valid)obj[key]=input.valueAsNumber
      changed()
    }
    return field(label,input)
  }
  function check(label,obj,key,id='battle-'+key){
    const input=el('input')
    Object.assign(input,{type:'checkbox',checked:!!obj[key],id})
    input.onchange=()=>{obj[key]=input.checked;changed()}
    const row=field('',input)
    row.append(label)
    row.className='btCheck'
    return row
  }
  function status(text='',error=false){
    const out=$('battleStatus')
    out.hidden=!text
    out.classList.toggle('btError',error)
    out.textContent=text
  }
  function hideResult(){
    $('battleResult').hidden=true
    $('battleResult').replaceChildren()
  }
  function syncRaw(){
    if(!rawPending&&config)$('battleJSON').value=JSON.stringify(config,null,2)
  }
  function changed(){
    edited=true
    hideResult()
    status()
    volume()
    compare()
    syncRaw()
  }
  function volume(){
    const count=config.scenarios.length||1
    const n=count*config.repeats*(config.mirror?2:1)
    $('battleVolume').textContent=count+' 种对手 × '+config.repeats+' 次'+(config.mirror?' × 双向':'')+'，共 '+n+' 场。'+
      (config.mirror?'换边局对调队伍顺序，汇总均从我方视角计算。只保留正向首场战报。':'')+
      (count>1?'同次重复使用相同种子，便于比较各场景。':'相同配置与种子可重复试算。')
  }
  function settings(){
    const count=available.length
    const mode=select('敌方四维',[...(count?[[1,'沿用读取的 '+count+' 种对手']]:[]),[0,'手动输入 · 分别设置每名成员']],
      config.scenarios.length?1:0,v=>{
        if(v==='0'){
          const sample=config.scenarios.find(s=>s.id===config.trace)||config.scenarios[0]
          config.teams[1].members.forEach((m,i)=>{m.panel=[...(manualPanels?.[i]||sample.enemy)]})
        }else manualPanels=config.teams[1].members.map(m=>[...m.panel])
        config.scenarios=v==='1'?structuredClone(available):[]
        delete config.trace
        changed();settings();teams()
      },'battleEnemyMode')
    const countBox=select('轮数',[1,2,3,4,5].map(n=>[n,n+' 轮']),config.rounds,v=>{
      config.rounds=Number(v)
      const resize=(a,fill)=>Array.from({length:config.rounds},(_,i)=>a[i]??fill)
      config.scenes=resize(config.scenes,0)
      if(config.ap)config.ap=Array.from({length:config.rounds},(_,i)=>config.ap[i]??[2,2,3,5,6][i])
      for(const team of config.teams)team.tactics=resize(team.tactics,'自动')
      plan();changed()
    },'battleRoundCount')
    const line=group('btThree',countBox,number('每种次数',config,'repeats',10,1,1,'battleRepeats'),
      number('随机种子',config,'seed',2147483647,0,1,'battleSeed'))
    $('battleSettings').replaceChildren(line,mode)
    if(config.scenarios.length){
      const sample=select('保留首场战报',config.scenarios.map(s=>[s.id,s.label]),config.trace||config.scenarios[0].id,
        id=>{config.trace=id;changed();teams()},'battleTrace')
      $('battleSettings').append(sample)
    }
    $('battleSettings').append(check('换边复算，平衡先手影响',config,'mirror','battleMirror'))
    volume()
  }
  function plan(){
    const first=select('正向每轮首个普通出手候选',[[0,'我方'],[1,'敌方']],config.first??0,v=>{config.first=Number(v);changed()})
    const ap=config.ap??[2,2,3,5,6].slice(0,config.rounds)
    const rows=config.scenes.slice(0,config.rounds).map((scene,i)=>{
      const pick=(team,j)=>select(side(j)+'策略',tactics,team.tactics[i],v=>{team.tactics[i]=v;changed()})
      const limit=number('双方 AP',ap,i,10,1,1)
      limit.lastElementChild.addEventListener('input',()=>{
        config.ap=ap;syncRaw()
      })
      return group('btRound',el('b','第 '+(i+1)+' 轮'),...config.teams.map(pick),limit,
        select('爆点',scenes,scene,v=>{config.scenes[i]=Number(v);changed()}))
    })
    $('battleRounds').replaceChildren(first,el('p','自动策略取主战最高拼点，平手按破招、格挡、会心、闪避排序。默认组在第 4、5 轮无爆点。'),...rows)
  }
  function params(){
    const p=config.params
    const n=(label,key,max=1,min=0,step='any')=>number(label,p,key,max,min,step,'battle-'+key)
    $('battleParams').replaceChildren(
      el('h3','伤害与行动'),
      group('btTwo',n('百分比减伤上限','reductionCap'),n('命中机会','hitChance'),
        n('PP 消耗值下限','ppFloor',5,.001),n('PP 上限','ppCap',1000),
        n('奥义起始轮','ultimateRound',5,0,1),n('轮末抗压回复比例','guardRecovery')),
      el('p','比例填 0 到 1。PP 上限填 0 跟随补充值，奥义起始轮填 0 关闭奥义。'),
      el('h3','援助与换人'),
      group('btTwo',n('队员一回复系数','mana1'),n('队员二回复系数','mana2'),
        n('援助值基础上限','manaMax',1000,1),n('援助倍率','supportPower',100)),
      check('多段默认沿用判定',p,'reuse'),check('破防后换人',p,'swapOnBreak'),check('每轮轮换主战',p,'swapPerRound'))
  }
  function moveBox(move,label,extra=false){
    const spec=group('btThree',
      number('总倍率',move,'power',100),number('段数',move,'hits',30,1,1),
      number('消耗 PP',move,'cost',extra?0:1000),number('援助回复',move,'mana',10),
      number('权重',move,'weight',10000,1,1),number('冷却',move,'cd',100,0,1))
    if(extra)spec.children[2].lastElementChild.disabled=true
    const reuse=select('多段判定',[['auto','跟随校准参数'],['true','沿用首段结果'],['false','逐段判定']],
      move.reuse??'auto',v=>{
        if(v==='auto')delete move.reuse
        else move.reuse=v==='true'
        changed()
      })
    return fold(label+' · '+move.name,spec,reuse)
  }
  function memberBox(person,i,panel){
    const info=el('div',null,'btMember')
    info.append(el('b',(i?'队员 '+i:'主战')+'　'+person.name))
    const power=group('btThree',number('攻击',person,'attack',999999),
      number('抗压上限',person,'guard',999999),number('平均 PP',person,'averagePP',1000))
    const dims=attributes.map((label,j)=>number(label,panel||person.panel,j,99999,0,1))
    if(panel)for(const row of dims)row.lastElementChild.disabled=true
    info.append(power,group('btFour',...dims))
    const fields={'231':'会心增伤','232':'破招增伤','234':'破招同接比例','27':'个人增伤','161':'百分比减伤','260':'同接减伤'}
    const limits={'161':1,'260':1}
    const stats=Object.entries(fields).map(([key,label])=>{
      const field=number(label,person.stats,key,limits[key]??100,limits[key]||key==='234'?0:-1)
      if(person.stats[key]==null&&key==='234')field.lastElementChild.value='.5'
      return field
    })
    info.append(fold('伤害修正',group('btTwo',...stats),el('p','填有效加成比例，例如 0.25 表示 25%。其他数值可在高级配置中修改。')))
    if(person.link)info.append(fold('个人连携',group('btThree',
      number('上限倍率',person.link,'maxRatio',100,.001),
      number('己方破防回复',person.link,'allyBreak',99999),
      number('对方破防回复',person.link,'enemyBreak',99999)),
      el('p','上限倍率乘援助值基础上限。每名角色破防时，按对应点数回复本人的连携值。')))
    person.moves.forEach((move,k)=>info.append(moveBox(move,'招式 '+(k+1))))
    if(person.support)info.append(moveBox(person.support,'援助',true))
    if(person.ultimate)info.append(moveBox(person.ultimate,'奥义',true))
    return info
  }
  function compare(){
    const sample=config.scenarios.find(s=>s.id===config.trace)||config.scenarios[0]
    const [own,enemy]=config.teams.map(team=>team.members[0])
    const a=[own.attack,own.guard,...own.panel]
    const b=[enemy.attack,enemy.guard,...(sample?.enemy||enemy.panel)]
    const line=(name,i)=>{
      const top=Math.max(1,a[i],b[i])
      const bar=n=>{
        const fill=el('i')
        fill.style.width=percent(n/top)
        return group('btTrack',fill)
      }
      return group('btAxis',el('strong',format(a[i])),bar(a[i]),el('span',name),bar(b[i]),el('strong',format(b[i])))
    }
    $('battleComparison').replaceChildren(
      group('btHeading',el('h3','首发主战对比'),el('small',sample?.label||'手动输入')),
      ...['攻击','抗压',...attributes].map(line))
  }
  function teams(){
    const sample=config.scenarios.find(s=>s.id===config.trace)||config.scenarios[0]
    const cards=config.teams.map((team,index)=>{
      const panel=index===1?sample?.enemy:null
      const card=el('div',null,'btTeam')
      card.append(group('btSide',el('strong',side(index)),el('span',team.name===side(index)?team.members.length+' 人':team.name)),
        el('p',team.members.map((m,i)=>(i?'':'主战 ')+m.name).join(' · ')),
        number('同接上限',team,'hp',9999999,1,'any','battleHp'+index))
      if(panel)card.append(el('p',sample.label+' · 四维随场景替换。切至手动输入可逐人填写。'))
      const editor=fold('编辑面板与招式',...team.members.map((m,i)=>memberBox(m,i,panel)))
      editor.open=index===1&&!panel
      card.append(editor)
      return card
    })
    $('battleTeams').replaceChildren(...cards)
    compare()
    $('battleSource').lastElementChild.replaceChildren(...notes.map(n=>el('p',n)))
    $('battleSource').hidden=!notes.length
  }

  function summary(result,snapshot){
    const s=result.summary
    const block=el('section',null,'btOverview')
    const stat=(key,value)=>group('',el('span',key),el('strong',value))
    const save=button('导出战报',()=>download('模拟战报',snapshot),'battleExportResult')
    block.append(group('btHeading',el('h2','模拟汇总'),save),
      group('btStats',stat('我方模拟胜率',percent(s.rate)),stat('我方胜场 / 总场次',s.wins+' / '+s.matches),
        stat('平均轮数',format(s.avgRounds)),stat('平均剩余同接 · 我 / 敌',pair(s.avgHp))),
      el('p','结果只反映当前假设和随机种子下的模拟样本，不能当作实战胜率。'))
    if(s.reverseMatches)block.querySelector('.btStats').after(
      group('btSplit',el('span','正向胜场　'+s.forwardWins+' / '+s.forwardMatches),
        el('span','换边胜场　'+s.reverseWins+' / '+s.reverseMatches)))
    if(result.notes?.length)block.append(fold('结算说明',...result.notes.map(n=>el('p',n))))
    return block
  }
  function ranking(result){
    const rows=[...result.scenarios].sort((a,b)=>b.rate-a.rate)
    const list=group('btRanking',group('btRankRow',el('span','敌方类型'),el('span','我方模拟胜率'),el('span','胜 / 场'),el('span','逐场查看')))
    for(const row of rows){
      const active=result.replay.scenario===row.id
      const btn=button(active?'当前战报':'查看战报',()=>{
        config.trace=row.id
        edited=true
        settings();teams();syncRaw()
        run(true)
      })
      btn.disabled=active
      const amount=el('span')
      amount.style.width=percent(row.rate)
      const bar=group('btMeter',group('',amount),el('b',percent(row.rate)))
      const line=group('btRankRow',group('',el('b',row.label),
        el('small',row.enemy?.join(' · ')||'按成员四维')),bar,
        el('span',row.wins+' / '+row.matches),btn)
      if(active)line.classList.add('btActive')
      list.append(line)
    }
    const panel=el('section',null,'btFold')
    panel.append(fold('对手分布 · '+rows.length+' 种场景',
      el('p','按我方模拟胜率从高到低排列，四维依次为破招、格挡、会心、闪避。切换战报将按相同条件重新计算。'),list))
    return panel
  }
  function chart(events,hp){
    const svg=(tag,attrs)=>{
      const n=document.createElementNS('http://www.w3.org/2000/svg',tag)
      for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v)
      return n
    }
    const plot=svg('svg',{viewBox:'0 0 700 110',preserveAspectRatio:'none',role:'img','aria-label':'双方同接随事件顺序的变化'})
    const high=Math.max(...hp,1)
    const x=i=>2+696*i/Math.max(1,events.length)
    const y=v=>105-100*v/high
    for(const pos of [5,55,105])plot.append(svg('line',{x1:0,x2:700,y1:pos,y2:pos,stroke:'#e4e7f2'}))
    events.forEach((e,i)=>{
      if(i&&e.round!==events[i-1].round)
        plot.append(svg('line',{x1:x(i),x2:x(i),y1:5,y2:105,stroke:'#adb5d1','stroke-dasharray':'3 4'}))
    })
    for(let j=0;j<2;j++){
      const values=[hp[j],...events.map(e=>e.hp[j])]
      const points=values.map((v,i)=>x(i)+','+y(v)).join(' ')
      plot.append(svg('polyline',{points,stroke:j?'#0b8b80':'#6543e5',fill:'none','stroke-width':2.3,
        'stroke-linejoin':'round','vector-effect':'non-scaling-stroke','stroke-dasharray':j?'6 3':'none'}))
    }
    return plot
  }
  function timeline(replay,data){
    const log=el('div',null,'btLog'),nav=el('div',null,'btPaging')
    let round=0,kind='',page=0
    const size=16
    const rounds=select('轮次',[[0,'全部轮次'],...replay.rounds.map(r=>[r.round,'第 '+r.round+' 轮 · '+r.name])],
      round,v=>{round=Number(v);page=0;draw()},'battleRoundFilter')
    const types=[...new Set(replay.events.map(e=>e.kind))]
    const kinds=select('事件类型',[['','全部事件'],...types.map(k=>[k,k])],kind,v=>{kind=v;page=0;draw()},'battleKindFilter')
    const top=group('btTwo',rounds,kinds)
    function draw(){
      log.replaceChildren()
      const rows=replay.events.filter(e=>(!round||e.round===round)&&(!kind||e.kind===kind))
      for(const e of rows.slice(page*size,(page+1)*size)){
        const badge=el('b',(side(e.team)||'')+e.kind)
        const moment=group('btMoment',el('span','#'+e.seq+' · 第 '+e.round+' 轮'+(e.turn?' · 行动 '+e.turn:'')),badge,
          el('strong',e.points.join(' ∶ ')))
        const values=[['同接',e.hp],['主战抗压',e.guard],['AP',e.ap],['PP',e.pp]]
        if(e.cached)values.push(['缓存 PP',e.cached])
        const stats=group('btEventStats',...values
          .map(([k,v])=>group('',el('span',k),el('b',pair(v)))))
        if(e.active)stats.append(group('',el('span','当前主战'),
          el('b',e.active.map((idx,j)=>data.teams[j].members[idx].name).join(' / '))))
        if(e.mana)e.mana.forEach((v,j)=>{
          const caps=e.manaMax?.[j]
          const label=caps?'援助值 / 个人上限':'援助值 · 上限 '+format(data.params.manaMax)
          const amounts=v.map((n,k)=>caps?format(n)+'/'+format(caps[k]):format(n))
          stats.append(group('',el('span',side(j)+label),el('b',amounts.join(' · '))))
        })
        if(e.kind==='命中'&&e.hit){
          const route=e.reused?'沿用判定':e.rolls.length?'重新抽取':'指定结果'
          const detail=[['第 '+e.hit+' 段 · '+route,e.result],['伤害公式值',format(e.formula)],
            ['判定抽样',e.rolls.map(v=>v.toFixed(4)).join(' · ')||'—'],['本次判定后偏差',e.debt.toFixed(4)]]
          if(e.shared?.length)detail.push(['队友分摊抗压',e.shared.map(format).join(' · ')])
          for(const [label,value] of detail)stats.append(group('',el('span',label),el('b',value)))
        }
        const entry=fold('',stats)
        entry.firstElementChild.append(moment,el('div',e.text,'btEventText'))
        entry.className='btEvent'
        if(e.team===0||e.team===1)entry.dataset.team=e.team
        log.append(entry)
      }
      if(!rows.length)log.append(el('p','当前筛选没有事件。'))
      const total=Math.max(1,Math.ceil(rows.length/size))
      const step=delta=>{page+=delta;draw();top.scrollIntoView({block:'start'})}
      const prev=button('上一页',()=>step(-1)),next=button('下一页',()=>step(1))
      prev.disabled=page===0
      next.disabled=page>=total-1
      nav.replaceChildren(prev,el('span','第 '+(page+1)+' / '+total+' 页 · '+rows.length+' 条'),next)
      nav.hidden=rows.length<=size
    }
    draw()
    return group('btTimeline',el('h3','事件流水'),
      el('p','右侧为即时爆点分。展开每条事件查看双方状态，数值按我方 / 敌方排列。'),top,log,nav)
  }
  function replayPanel(result,data){
    const replay=result.replay
    const choice=result.scenarios.find(s=>s.id===replay.scenario)
    const panel=el('section',null,'btReplay')
    panel.id='battleReplay'
    const start=data.teams.map(t=>t.hp)
    const score=replay.roundWins.join(' ∶ ')
    const heading=group('btHeading',el('h2','单场战报'),el('b',side(replay.winner)+'获胜 · 胜轮 '+score))
    const line=el('p',(choice?.label||'手动对手')+' · 正向首场种子 '+replay.seed+' · '+replay.reason)
    const stages=group('btStages')
    for(const r of replay.rounds){
      const winner=side(r.winner)
      stages.append(group('btStage',el('span','第 '+r.round+' 轮 · '+r.name),
        el('strong',r.points.join(' ∶ ')),el('span',r.interrupted?'同接耗尽 · 提前结束':winner?winner+'得分胜出':'未结算')))
    }
    const labels=group('btLegend',...start.map((v,i)=>el('b',side(i)+' '+format(v)+' → '+format(replay.hp[i]))))
    panel.append(heading,line,stages,el('h3','同接变化'),labels,chart(replay.events,start),timeline(replay,data))
    return panel
  }
  function calibrationReport(report){
    const {meta,rows,trials,proposal}=report
    const out=el('div',null,'btCalibration')
    const origin=meta.origin==='实测'?'实测对照':'示例演算 · 不作为实战证据'
    out.append(el('h3',origin),el('p',meta.source+' · '+meta.gameVersion+' · 种子 '+meta.seed))
    const score=n=>n==null?'未评分':String(Number(n.toPrecision(5)))
    trials.forEach((trial,i)=>{
      const title=i?'候选 '+i:'当前基准'
      const result=group('btTrial',el('b',title),
        el('span','对齐 '+trial.aligned+' / '+rows.length),el('span','误差 '+score(trial.score)))
      if(i)result.append(el('small',JSON.stringify(trial.patch)))
      const missing=[]
      trial.comparisons.forEach((row,j)=>{
        if(row.status!=='已对齐')missing.push('第 '+(j+1)+' 行 '+row.status)
      })
      if(missing.length)result.append(el('small',missing.slice(0,4).join('，')+
        (missing.length>4?'，其余 '+(missing.length-4)+' 项见报告。':''),'btMissing'))
      out.append(result)
    })
    out.append(el('p','误差为各条观测归一化绝对误差的均值，越小越接近观测。仅完整对齐时评分。'+report.note+'。'))
    const save=group('labInline',button('下载详细报告',()=>download(meta.origin+'对照报告',report),'battleExportCalibration'))
    if(proposal){
      out.append(el('p','建议参数 '+JSON.stringify(proposal.params)+'。请独立复核，当前配置未改动。'))
      save.append(button('下载建议参数',()=>download(meta.origin+'建议参数',proposal),'battleExportPatch'))
    }
    out.append(save)
    return out
  }
  function calibration(data){
    const out=el('div')
    out.id='battleCalibrationReport'
    const file=el('input')
    Object.assign(file,{type:'file',accept:'.json,application/json',id:'battleObservationFile',hidden:true})
    const blank=button('导出空白观测表',()=>task('正在生成观测表…',async()=>{
      const template=await BattleClient.template(data)
      download('正向首局观测表',template)
      status('已导出观测表。请填写来源、版本和观测值，删除没有记录的行。')
    }),'battleTemplate')
    const compare=button('导入观测并对照',()=>file.click(),'battleCalibrate')
    file.onchange=()=>{
      const upload=file.files[0]
      file.value=''
      if(!upload)return
      out.replaceChildren()
      task('正在按正向首局配置逐组对照…',async()=>{
        if(upload.size>1024*1024)throw Error('网页观测表限 1 MiB，较大文件请使用命令行。')
        const observations=JSON.parse(await upload.text())
        if(observations?.rows?.length>100||observations?.candidates?.length>8)
          throw Error('网页最多对照 100 条观测、8 组候选，请精简或使用命令行。')
        const report=await BattleClient.calibrate(data,observations)
        out.append(calibrationReport(report))
        status('已完成'+report.meta.origin+'对照。未自动修改任何参数。')
        if(!root.hidden)out.scrollIntoView({block:'nearest'})
      })
    }
    const panel=el('section',null,'btFold')
    const foldout=fold('校准参数 · 对照正向首局',
      el('p','仅复算上方战报对应的场景和种子。实测与示例分开填写，不会自动改动参数。'),
      el('p','导出 JSON 后填写 origin（实测或示例）、source（来源）和 gameVersion（版本）。在 rows 内核对事件，再将 value 填为观测值，删除未观测的行。'),
      el('p','在 candidates 填写候选，例如 [{"reductionCap":0.6}]。网页最多支持 8 组候选和 100 条观测，更多数据可用命令行。'),
      group('labInline',blank,compare,file),out)
    foldout.id='battleCalibration'
    panel.append(foldout)
    return panel
  }
  function renderResult(result,data){
    const snapshot={config:data,result,notes:[...notes]}
    const out=$('battleResult')
    out.replaceChildren(summary(result,snapshot))
    if(result.scenarios.length>1)out.append(ranking(result))
    out.append(replayPanel(result,data),calibration(data))
    out.hidden=false
  }

  function adopt(data,metadata,keep=false){
    config=structuredClone(data)
    manualPanels=null
    config.params={...defaults,...config.params}
    for(const team of config.teams)while(team.tactics.length<config.rounds)team.tactics.push(team.tactics.at(-1))
    if(!keep||config.scenarios.length)available=structuredClone(config.scenarios)
    notes=metadata
    rawPending=false
    edited=false
    hideResult()
    status()
    settings();plan();params();teams();syncRaw()
  }
  function readDesk(force=false){
    const sample=BattleInput.current({growth:$('battleGrowth').checked})
    const fingerprint=JSON.stringify(sample)
    if(!force&&config){
      if(fingerprint===activeSource)return
      if(edited||rawPending){
        status('工作台已有变化，当前保留模拟页的修改。需要同步时请重新读取工作台。')
        return
      }
    }
    adopt(sample.config,sample.notes)
    activeSource=fingerprint
  }
  function valid(){
    const invalid=root.querySelector('input:invalid')
    if(invalid){
      for(let node=invalid.parentElement;node!==root;node=node.parentElement){
        if(node.tagName==='DETAILS')node.open=true
      }
      invalid.reportValidity()
      return false
    }
    if(rawPending){
      $('battleAdvanced').open=true
      $('battleJSON').focus()
      status('高级配置仍有未应用的修改。请先应用或撤销。',true)
      return false
    }
    return true
  }
  function fail(error){
    status(error instanceof SyntaxError?'JSON 解析失败，请检查引号、括号和逗号。':error.message||'模拟未完成，请核对配置。',true)
    if(!root.hidden)$('battleStatus').scrollIntoView({block:'nearest'})
  }
  async function task(text,fn){
    if(busy)return
    busy=true
    root.inert=true
    root.setAttribute('aria-busy','true')
    $('battleRun').disabled=true
    status(text)
    try{await fn()}catch(error){fail(error)}
    finally{
      busy=false
      root.inert=false
      root.removeAttribute('aria-busy')
      $('battleRun').disabled=false
    }
  }
  function download(label,data){
    const link=el('a')
    link.download='虚环-'+label+'.json'
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    link.href=url
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
  function run(trace=false){
    if(!valid())return
    const data=structuredClone(config)
    task('正在模拟，首次使用静态版需加载本地计算组件…',async()=>{
      const result=await BattleClient.simulate(data)
      renderResult(result,data)
      status('已完成 '+result.summary.matches+' 场模拟。导出战报可保留本次配置和事件流水。')
      if(!root.hidden)$(trace?'battleReplay':'battleResult').scrollIntoView({block:'start'})
    })
  }
  async function loadJSON(text,fromFile){
    const raw=JSON.parse(text)
    const parameters=fromFile&&raw?.params&&!raw.teams&&!raw.config
    if(parameters&&(Object.keys(raw).length!==1||typeof raw.params!=='object'||Array.isArray(raw.params)))
      throw Error('校准参数文件须为仅含 params 对象的 JSON。')
    const data=parameters?{...config,params:{...config.params,...raw.params}}:raw?.config??raw
    const checked=await BattleClient.validate(data)
    if(parameters){
      if(rawPending)throw Error('请先应用或撤销高级 JSON 编辑。')
      config.params=checked.params
      params();changed()
      status('校准参数已应用，双方阵容保持不变。')
    }else{
      const source=fromFile?['来自导入文件，模拟前请核对双方数值和招式。']:notes
      adopt(checked,source,!fromFile)
      edited=true
      status(fromFile?'已读取文件。此处只使用配置，重新模拟后生成战报。':'高级配置已更新。')
    }
  }
  $('battleRun').onclick=()=>run()
  $('battleReload').onclick=()=>{
    if((edited||rawPending)&&!confirm('重新读取将覆盖当前模拟副本和参数。继续读取？'))return
    try{readDesk(true);status('已从工作台重新读取，当前为独立副本。')}catch(e){fail(e)}
  }
  $('battleGrowth').onchange=()=>status('点击重新读取工作台后生效。面板已含成长时请勿重复计入。')
  $('battleDefaults').onclick=()=>{
    config.params={...defaults}
    params();changed()
  }
  $('battleExport').onclick=()=>{
    if(valid())task('正在校验配置…',async()=>{
      download('模拟配置',await BattleClient.validate(config))
      status('已导出模拟配置。')
    })
  }
  $('battleExportParams').onclick=()=>{
    if(valid())task('正在校验参数…',async()=>{
      const checked=await BattleClient.validate(config)
      download('校准参数',{params:checked.params})
      status('已导出校准参数。')
    })
  }
  $('battleImport').onclick=()=>$('battleFile').click()
  $('battleFile').onchange=e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(file)task('正在校验文件…',async()=>{
      if(file.size>16*1024*1024)throw Error('请导入小于 16 MiB 的 JSON 文件。')
      await loadJSON(await file.text(),true)
    })
  }
  $('battleJSON').oninput=()=>{rawPending=true}
  $('battleRevert').onclick=()=>{rawPending=false;syncRaw();status()}
  $('battleApply').onclick=()=>task('正在校验高级配置…',()=>loadJSON($('battleJSON').value,false))
  function open(){
    if(!busy)try{readDesk()}catch(error){fail(error)}
  }
  return {open}
})()
