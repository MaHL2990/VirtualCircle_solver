// 机制与数值分开维护。触发时点、作用域及判定取自 cdcb4aa 的 Configs/Buff/<卡号>.json。
// 数值只读运行时选用的卡库。模板或类型改变时保留预览，停止套用原机制。
const CardMechanics=(()=>{
  const byId={},index=new Map()
  const types=['','block','dodge','crit','break']
  const strategies={block:'格挡',dodge:'闪避',crit:'会心',break:'破招'}
  const triggers={
    start:'战斗开场',round:'每回合开始时',attack:'我方每次施放招式时',
    guardDamage:'我方受到抗压伤害时',guardBreak:'出战角色首次破防时',enemyGuardBreak:'使对手破防后',
    dodge:'我方闪避后',block:'我方格挡后',break:'我方破招时',crit:'我方会心时',
    enemyDodge:'我方攻击被闪避后',support:'我方协助攻击后',ultimate:'我方施放奥义后',
    combo:'我方破招、格挡或闪避后',score:'爆点分数变化时'
  }
  const formatInfo={percent1:['%',100],pct:['%',1],fixed2:['点',1],points:['点',100],int:['点',1]}
  const ally='我方全队',enemy='敌方全队'
  const replace='强化替换常态，两档不叠加'
  function card(number,name){
    const id='vc:'+number,kind=types[Math.floor(number/100)%10]
    return byId[id]={id,name,kind,strategy:strategies[kind],activation:null,params:{}}
  }
  for(const [id,name] of [
    [91101,'钢铁意志'],[91102,'逻辑防卫'],[91103,'感知防线'],
    [91201,'意志避险'],[91202,'逻辑走位'],[91203,'直觉闪身'],
    [91301,'意志武器'],[91302,'逻辑瞄准'],[91303,'洞察要害'],
    [91401,'意志轰炸'],[91402,'锋利逻辑'],[91403,'洞察破绽']
  ])card(id,name)

  // 参数声明依次为求值字段、中文名称、显示格式、常态键、强化键、可选强化格式。
  // 相同键用于两档时保留同一个可编辑参数。两档文本不同时单独列出。
  function signature(kind,t){return JSON.stringify([kind,t.effect,t.normal,t.win])}
  function add(number,name,event,target,stat,op,effect,text,fields,extra={}){
    const d=card(number,name),normal={},win={}
    for(const [field,label,fmt,a,b=a,wfmt=fmt] of fields){
      function bind(key,format,phase){
        const [unit,scale]=formatInfo[format]
        d.params[key]={name:label,field,format,phase,scale,
          unit:field==='rounds'?'回合':field==='count'?'次':unit}
      }
      if(a){normal[field]=a;bind(a,fmt,a===b?'both':'normal')}
      if(b){win[field]=b;if(a!==b)bind(b,wfmt,'win')}
    }
    function template(s,keys){
      return s.replace(/\{(\w+)\}/g,(_,field)=>{
        const key=keys[field]
        return '{'+key+'|'+d.params[key].format+'}'
      })
    }
    const [a,b]=Array.isArray(text)?text:[text,text]
    const templates={effect:template(effect,normal),normal:template(a,normal),win:template(b,win)}
    Object.assign(d,{activation:'special',event,stat,op,side:target===enemy?'enemy':'ally',target,
      trigger:triggers[event],winTrigger:'首次以'+d.strategy+'策略赢下回合开场对抗后',
      limit:'',normal,win,templates,...extra})
    const key=signature(d.kind,templates)
    if(!index.has(key))index.set(key,[])
    index.get(key).push(d)
  }
  const pct=(label,a,b)=>['amount',label,'percent1',a,b]
  const points=(label,a,b)=>['amount',label,'int',a,b]
  const cap=(a,b)=>['cap','累计上限','percent1',a,b]

  // 开场加成。在无其他修正的面板上可比较两档，实际基础值和最终值的结算顺序可能不同。
  add(92404,'放手一搏','start',ally,'破招','ratio','开场全队破招','+{amount}',
    [pct('破招增幅','fDirectBaseRatio','fCrushAddRatio')],{limit:replace})
  add(92101,'精准格挡','start',ally,'格挡','ratio','开场全队格挡','+{amount}',
    [['amount','格挡增幅','pct','fDirectBaseValue','fBlockAddRatio','percent1']],{limit:replace})
  add(92201,'灵活走位','start',ally,'闪避','ratio','开场全队闪避','+{amount}',
    [pct('闪避增幅','fDirectBaseRatio','fDodgeAddRatio')],{limit:replace})
  add(92301,'心眼','start',ally,'会心','ratio','开场全队会心','+{amount}',
    [pct('会心增幅','fDirectBaseRatio','fFocusRatio')],{limit:replace})
  add(93401,'暴言','start',enemy,'格挡','ratio','开场降低对手格挡','−{amount}',
    [pct('格挡降幅','fDirectBlockReduceRatio','fBlockReduceRatio')],{limit:replace})
  add(93104,'钓鱼','start',enemy,'协同','ratio','开场降低对手协同（连携获取）','−{amount}',
    [pct('协同降幅','fDirectEnemyManaGainReduceRatio','fEnemyManaGainReduceRatio')])
  add(93404,'限流','start',enemy,'恢复量','ratio','对方恢复量','−{amount}',
    [pct('恢复降幅','fDirectRecoveryReduceRatio','fRecoveryReduceRatio')],{affects:['同接恢复','抗压恢复']})
  add(93302,'高能时刻','start',ally,'协同','flat','开场全队协同（连携获取）','+{amount}点',
    [['amount','协同增加值','points','fDirectAidAdd','fAidAdd']])
  add(94101,'不内耗','start',ally,'抗压上限','ratio','开场全队抗压上限',
    ['+{amount}','+{amount}，首次胜出后为主战角色回复抗压（系数 {heal}），再补满'],
    [pct('抗压上限增幅','fDirectMaxGuardAddRatio','fMaxGuardAddRatio'),
      ['heal','主战抗压回复系数','percent1',null,'fFullGuardRecoverRatio']],
    {onWin:{event:'firstWin',target:'我方主战角色',stat:'抗压',op:'refill'}})
  add(94202,'加厚钢板','start',ally,'同接减伤','ratio','开场全队同接减伤','+{amount}',
    [pct('同接减伤','fDirectTeamDefAddRatio','fTeamDefAddRatio')])
  add(94401,'情绪雪崩','start',enemy,'抗压及同接上限','ratio','开场降低对手抗压及同接上限','−{amount}',
    [pct('上限降幅','fDirectEnemyMaxReduceRatio','fEnemyMaxReduceRatio')],{affects:['抗压上限','同接上限']})

  // 回合、临时属性、消耗及清除条件。
  add(92102,'全防住了','round',ally,'格挡','flat','回合初临时格挡，最多扣完本项加成','+{amount}，每次格挡−{decay}',
    [points('初始格挡加成','nDirectInitialBlockAdd','nInitialBlockAdd'),
      ['decay','每次格挡扣减','int','nDirectBlockDecayPerHit','nBlockDecayPerHit']],
    {decayEvent:'block',floor:0,limit:'每次格挡减少临时加成，最低为零'})
  add(92202,'摸头闪避','round',ally,'闪避','flat','回合初临时闪避','+{amount}，每次闪避−{decay}（最低{floor}）',
    [points('初始闪避加成','nDirectInitialDodgeAddFlat','nWinInitialDodgeAddFlat'),
      ['decay','每次闪避扣减','int','nDirectDodgeDecayFlat','nWinDodgeDecayFlat'],
      ['floor','最低保留加成','int','nDirectMinDodgeAddFlat','nWinMinDodgeAddFlat']],
    // 92202 的效果图只读取初始值与扣减值，用 min(已扣, 已获得) 限制扣减。
    {decayEvent:'dodge',fixedFloor:0,limit:'每次闪避扣减，最低为零。自定义非零下限仅供预览'})
  add(92103,'狮子防守','round',ally,'格挡','flat','回合初提升格挡，格挡后消失','+{amount}',
    [points('临时格挡加成','nDirectBlockAdd','nBlockAdd')],{reset:'block',limit:'格挡后消失'})
  add(93201,'逃跑路线','round',ally,'闪避','flat','回合初提升闪避','+{amount}，闪避{count}次后消失',
    [points('临时闪避加成','nDirectDodgeAddFlat','nDodgeAddFlat'),
      ['count','移除所需闪避次数','int','nDirectRemoveDodgeCnt','nRemoveDodgeCnt']],
    {reset:'dodge',limit:'达到指定闪避次数后消失'})
  add(92203,'无法选中','guardBreak','我方出战角色','闪避','flat','出战角色首次破防时提升闪避，闪避后消失','+{amount}',
    [points('临时闪避加成','nDodgeAdd','nWinDodgeAdd')],{once:true,reset:'dodge',limit:'闪避后消失'})
  add(93202,'掌控节奏','round',ally,'爆点进度','flat','回合初增加爆点进度','+{amount}点',
    [points('爆点进度增加值','nDirectRoundScoreAdd','nRoundScoreAdd')])
  add(93204,'小巧思','round',enemy,'行动值','flat','回合初减少对手行动值','−{amount}点',
    [['amount','行动值减少量','fixed2','fDirectEnemyApReduce','fEnemyApReduce']])
  add(93205,'贴贴','round','我方 2 号位','连携','recoverRatio','回合初2号位回复连携','{amount}',
    [['amount','连携回复比例','pct','fDirectManaRecoverPct','fManaRecoverPct']],{position:2})
  add(93103,'同社情','round',ally,'同接','recoverRatio','回合初回复同接','{amount}',
    [pct('同接回复比例','fDirectMaxHpHealRatio','fMaxHpHealRatio')],{basis:'同接上限'})
  add(94402,'战歌起','round',enemy,'同接','ratio','回合初降低对手当前同接','−{amount}',
    [pct('当前同接降幅','fDirectEnemyCurrentTeamHpReduceRatio','fEnemyCurrentTeamHpReduceRatio')],{basis:'当前同接'})

  // 叠层与联动。cap 一律表示加成或降幅的绝对上限。
  add(92401,'痛击弱点','attack',enemy,'格挡','ratio','每次招式降低对手格挡','−{amount}（最多{cap}）',
    [pct('每次格挡降幅','fDirectBlockReduceStepRatio','fBlockReduceStepRatio'),
      cap('fDirectBlockReduceCapRatio','fBlockReduceCapRatio')])
  add(92403,'磨刀石','attack',ally,'破招','ratio','每次招式提升破招','+{amount}（上限{cap}）',
    [pct('每次破招增幅','fDirectCrushAddStepRatio','fCrushAddStepRatio'),
      cap('fDirectCrushAddCapRatio','fCrushAddCapRatio')])
  add(93301,'绝对专注','attack',ally,'会心','ratio','每次招式提升会心','+{amount}（上限{cap}）',
    [pct('每次会心增幅','fDirectFocusPerHitRatio','fFocusPerHitRatio'),
      cap('fDirectFocusCapRatio','fFocusCapRatio')])
  add(93405,'年功序列','guardDamage',ally,'破招','ratio','受抗压伤害提升破招','每{step}点+{amount}（上限{cap}）',
    [['step','每层所需抗压伤害','int','fGuardDamageStep'],pct('每层破招增幅','fCrushPerGuardStackRatio'),
      cap('fDirectCrushCapRatio','fCrushCapRatio')])
  add(92204,'自在极意','support',ally,'闪避','ratio','协助攻击后提升全队闪避','+{amount}（上限{cap}）',
    [pct('每次闪避增幅','fDirectDodgeStepRatio','fWinDodgeStepRatio'),cap('fDirectDodgeCapRatio','fWinDodgeCapRatio')])
  add(93303,'正面压制','crit',enemy,'闪避','ratio','会心后降低对手全队闪避','−{amount}（最多{cap}）',
    [pct('每次闪避降幅','fDirectDodgeReduceStepRatio','fDodgeReduceStepRatio'),
      cap('fDirectDodgeReduceCapRatio','fDodgeReduceCapRatio')])
  add(93102,'心之壁','score',ally,'格挡','score','按爆点分数增加全队格挡','{amount}',
    [pct('爆点转格挡系数','fDirectScoreBlockMul','fScoreBlockMul')],{basis:'爆点分数'})
  add(92302,'意念合一','dodge',ally,'会心','flat','闪避增加会心，会心后重置','+{amount}',
    [points('每次会心加成','nDirectFocusAdd','nFocusAdd')],{reset:'crit',limit:'会心后重置'})
  add(93304,'联动','combo',ally,'会心','flat','破招、格挡或闪避提升会心，会心后重置','+{amount}',
    [points('每次会心加成','nDirectFocusAdd','nFocusAdd')],{events:['break','block','dodge'],reset:'crit',limit:'会心后重置'})
  add(92304,'奖池叠加','enemyDodge',ally,'会心','flat','攻击被闪避后提升全队会心',
    ['+{amount}，会心后重置','+{amount}，永久有效'],
    [points('每次会心加成','nDirectFocusPerDodgeAdd','nFocusPerDodgeAdd')],
    {reset:'crit',winReset:null,limit:'常态在会心后重置，强化后不再重置'})

  // 伤害修正需要知道攻击类别、对手状态等，仅提供条件与系数。
  add(92303,'会心一击','crit',ally,'会心伤害','ratio','会心伤害','+{amount}',
    [pct('会心伤害增幅','fBaseFocusDamageRatio','fWinFocusDamageRatio')])
  add(92402,'记仇','break',ally,'同接伤害','ratio','破招造成的同接伤害','+{amount}',
    [pct('同接伤害增幅','fDirectHpDamageAddRatio','fHpDamageAddRatio')])
  add(93403,'鲸落','break',ally,'破招伤害','ratio','对手同接更高时的破招伤害','+{amount}',
    [pct('破招伤害增幅','fDamageAddRatio','fWinDamageAddRatio')],
    {condition:'enemyHpHigher',limit:'仅在对手当前同接高于我方时生效'})
  add(94301,'热血组合技','support',ally,'援助伤害','ratio','援助伤害','+{amount}',
    [pct('援助伤害增幅','fBaseSupportDamageRatio','fWinSupportDamageRatio')],{trigger:'我方进行援助攻击时'})
  add(94302,'上嘴脸','support',ally,'会心伤害','ratio','协助攻击后提升会心伤害','+{amount}',
    [pct('每次会心伤害增幅','fBaseFocusDamageStepRatio','fWinFocusDamageStepRatio')])

  // 按事件回复的资源。一次金额与总上限分别插值。
  for(const [number,name,event,effect] of [
    [93101,'抱头蹲防','block','格挡回复行动值'],[94102,'受击反馈','block','格挡回复行动值'],
    [93203,'连吃带拿','dodge','闪避回复行动值'],[93402,'中门对狙','break','破招回复行动值'],
    [93305,'先手必胜','enemyGuardBreak','使对手破防后回复行动值'],[94201,'闪闪发光','ultimate','奥义后回复行动值']
  ]){
    add(number,name,event,ally,'行动值','recover',effect,
      (number===93305?'每次最多':'')+'{amount}点（累计上限{cap}点）',
      [['amount','单次回复量','fixed2','fBaseAPRecover','fWinAPRecover'],
        ['cap','累计回复上限','fixed2','fBaseAPTotalCap','fWinAPTotalCap']],
      {limit:'全队共用累计回复上限'})
  }
  add(91304,'大发明家','crit',ally,'行动值','recover','每回合首次会心回复行动值','{amount}点',
    [['amount','行动值回复量','fixed2','fBasePPRecover','fWinPPRecover']],
    {oncePerRound:true,limit:'每回合仅首次会心生效'})
  add(93105,'提前待机','block','格挡者自身','抗压','recoverRatio','格挡回复自身抗压','{amount}（每人上限{cap}）',
    [pct('单次回复比例','fDirectMaxGuardHealRatio','fWinMaxGuardHealRatio'),
      ['cap','每人累计上限','percent1','fDirectMaxGuardHealCapRatio','fWinMaxGuardHealCapRatio']],
    {basis:'抗压上限',individual:true,limit:'每人分别累计'})
  add(92104,'全面戒备','block','我方后台角色','连携','recoverRatio','格挡后后台角色回复连携','{amount}',
    [pct('连携回复比例','fDirectManaRecoverRatio','fManaRecoverRatio')])
  add(93206,'讨口子王','dodge','我方两名后台角色','连携','recoverRatio','前{rounds}回合，每回合首次闪避后两名后台各回复连携','{amount}',
    [['rounds','生效回合数','int','nLastActiveRound'],pct('每人连携回复比例','fBaseManaRecoverRatio','fWinManaRecoverRatio')],
    {oncePerRound:true,limit:'仅在指定的前几个回合内，每回合首次闪避生效'})

  function describe(c){
    if(c?.trait?.activation!=='special')return null
    const kind=c.kindId||types.find(k=>k&&strategies[k]===c.kind)||c.kind
    const rows=index.get(signature(kind,c.trait))
    // 抱头蹲防和受击反馈的机制与模板相同，但引用当前卡自己的成长曲线。
    return rows?.find(d=>d.id===c.id)||rows?.find(d=>d.name===c.name)||rows?.[0]||null
  }
  // 与工作台一致，每 50 点采样，Q32 插值。编辑草稿中的空值不能按 0 计算。
  function value(values,logic=0){
    if(!Array.isArray(values))return Number.isFinite(values)?values:null
    if(!values.length||!Number.isFinite(logic))return null
    const fixed=x=>Math.floor(x*2**32)/2**32
    const x=Math.min(fixed(Math.max(0,logic)/50),60,values.length-1)
    const i=Math.floor(x),a=values[i],b=values[Math.ceil(x)]
    if(!Number.isFinite(a)||!Number.isFinite(b))return null
    const lo=fixed(a),n=lo+fixed((fixed(b)-lo)*(x-i))
    return Number.isFinite(n)?n:null
  }
  function format(v,fmt){
    if(fmt==='int')return String(Math.trunc(v))
    if(fmt==='points')return String(Math.round(v*100))
    if(fmt==='fixed2')return v.toFixed(2)
    return Math.round(v*(fmt==='pct'?10:1000))/10+'%'
  }
  function preview(c,logic){
    const t=c?.trait
    if(!t?.params)return null
    const result={}
    for(const field of ['effect','normal','win']){
      if(typeof t[field]!=='string')return null
      const rendered=t[field].replace(/\{([a-zA-Z_]\w*)\|(percent1|int|points|pct|fixed2)\}/g,(token,key,fmt)=>{
        const v=Object.hasOwn(t.params,key)?value(t.params[key],logic):null
        return v==null?token:format(v,fmt)
      })
      if(/[{}]/.test(rendered))return null
      result[field]=rendered
    }
    return result
  }
  function evaluate(c,logic,win=false){
    const d=describe(c)
    if(!d||!c.trait.params)return null
    const phase=win?'win':'normal',out={...d,phase}
    if(win&&Object.hasOwn(d,'winReset'))out.reset=d.winReset
    for(const [field,key] of Object.entries(d[phase])){
      const v=value(c.trait.params[key],logic),fmt=d.params[key].format
      if(v==null||v<0)return null
      // 百分比保留原始精度供门槛比较，不能用界面四舍五入后的百分比。
      out[field]=fmt==='pct'?v/100:fmt==='points'?v*100:fmt==='int'?Math.trunc(v):v
    }
    if(d.fixedFloor!=null&&out.floor!==d.fixedFloor)return null
    if(out.step===0||out.count===0)return null
    if(d.side==='enemy')out.amount=-out.amount
    return out
  }
  return {byId,describe,value,preview,evaluate}
})()
if(typeof module!=='undefined')module.exports=CardMechanics
