// 以 skill_rules.psv 和触发节点的事件、对象为边界，只判断开场站位下存在的机会。
// 规则编号取 pSkillID 尾号。升级节点沿用原技能族，不能用成长节点 id 或名称匹配。
const TrioLinks=(()=>{
  const key=g=>g.skill-990000000
  const up=g=>g?.level>1
  const arg=(g,k)=>g?.args?.find(a=>a.key===k)?.value
  const enabled=(g,k)=>!!g&&(!k||arg(g,k)>0)
  const pct=n=>Math.round(n*10000)/100+'%'
  const show=g=>'「'+g.name+'」'
  const axes=['破招','格挡','会心','闪避']
  const rearOnly=new Set([5021,6003,6007,7001,7007,7013,8021,9011,9015,10021,12021])

  // 卡牌需求从技能实际使用的事件推导。主战型技能放在后排时，需先换入才有稳定机会。
  // [事件, 权重, 用途, 可选的正值参数]
  const front={
    3001:['dodge',1,'开场星星会提高闪避和格挡','nSmallStarInitCnt'],
    3003:['block',3,'格挡后可消耗星星反击，需会心高于敌方至少一项','fpBaseCounterRate'],
    3007:['crit',3,'连续非直伤命中后还要会心高于敌方四项'],
    3005:['pp',2,'末回合出手会消耗剩余行动值'],
    4001:['block',1,'损失抗压后获得脆鲨，增加格挡','nGainCnt'],
    4003:['block',3,'格挡可反击并积攒脆鲨','fpCounterChance'],
    4007:['block',3,'抗压损失达标后，出手还需格挡为自身最高'],
    4005:['guardBreak',2,'首次在主战位破防时可连击并恢复抗压'],
    5001:['dodge',3,'累计闪避后获得内劲并增加格挡','TokenGain'],
    5003:['block',3,'内劲充足时，格挡可进入减伤架势','RandRate'],
    5013:['enemyGuardBreak',2,'在主战位可消耗内劲追击破防敌人'],
    6021:['dodge',1,'登上一号位后获得豆蔻增加闪避','nGainCnt'],
    6023:['dodge',3,'连续闪避达标可交接主战位','fpThCnt'],
    7021:['attack',1,'登场取得刃魂，可在增伤期间出手','fpDmgPerSoulRatio'],
    7023:['dodge',3,'刃魂充足时可闪避反击','fpSoulCtrChance'],
    7026:['crit',2,'会心可积攒刃魂','fpGainCnt'],
    8003:['block',3,'格挡可反击并补充圣衣','fpCounterChance'],
    8001:['guard',1,'有效受击时消耗圣衣减伤','fpDmgReduceRatio'],
    9033:['block',3,'累计格挡达标后，可在行动值耗尽时终结'],
    9031:['guard',2,'双方抗压比例决定格挡的增减'],
    9037:['attack',2,'连续命中可按最大抗压恢复','fpGuardHealRatio'],
    11007:['dodge',2,'闪避后可能消耗抗压反击并转化棋子','fpChRat4'],
    11001:['pp',2,'主战位可随我方行动消耗落白子','fpChRat1'],
    12003:['crit',3,'主战抗压偏低时，会心后可能追加直伤','fpAtkSelfChRat'],
    12005:['break',2,'低同接触发追击时，前段破招可强化末段'],
    13001:['attack',3,'出手积累豹击率，为队伍增伤','CrushAdd'],
    13003:['enemyDodge',1,'自身累计未命中可呼叫联合攻击','Prob'],
    18001:['block',1,'首次登场获得真纸棒，提高自身格挡'],
    18013:['block',3,'连续格挡可反击并补充真纸棒','nGainCnt']
  }
  const any={
    3021:['pp',3,'我方消耗行动值可积攒黑星','fpBlockStarPerAP'],
    3025:['enemyGuardBreak',2,'敌方首次破防可消耗黑星连击'],
    4021:['break',3,'破招或直伤可积攒撕咬','fpGainCnt'],
    4032:['enemyGuardBreak',2,'敌方破防且破招通过闪避门槛时可连击'],
    5021:['support',3,'协助可积攒拳势并增加破招','TokenGain'],
    6003:['break',3,'追击协助命中时需破招不低于敌方闪避'],
    6007:['crit',2,'协助追加判定可比较会心与敌方格挡'],
    6025:['guardBreak',2,'自身或队友破防时可按豆蔻层数结算'],
    7001:['guard',3,'分担主战抗压伤害时，自身承受额外损失','fpDmgTransferRatio'],
    7007:['enemyDodge',1,'追击被闪避或格挡时有机会追加攻击','fpFollowupChance'],
    7013:['enemyGuardBreak',2,'牙仙退场后，追击协助命中已破防目标可连击','fpFollowupChance'],
    7027:['ultimate',2,'奥义结束时刃魂达标可再追加剑气'],
    8021:['hp',1,'一号位受伤有概率获得闪耀并减伤','fpTriggerChance'],
    9011:['support',1,'提高连携上限，开场技能仍处于封印状态','fpMaxAddAmount'],
    9015:['support',3,'需要本人发动连携攻击才能解封并获得行动值'],
    10001:['crit',3,'会心将饥饿转给当前敌人','nTransCnt'],
    10021:['support',3,'协助可积攒义气并增加破招','nGainCnt'],
    11021:['break',2,'我方破招可落黑子','nCnt4'],
    12001:['attack',1,'开场扣除抗压后，命中可按恶魔层数恢复'],
    12021:['support',3,'追击协助命中施加睡意，降低敌方伤害','nTokenAddTarget'],
    12025:['hp',2,'第二回合结束结算时会扣我方同接','fpHpCostSelfRat'],
    13013:['enemyGuardBreak',2,'敌方首次破防有机会触发连击'],
    13021:['crit',2,'会心可积攒本人豹复心','fpGainCnt'],
    18021:['guardBreak',2,'我方首次破防可补信条','nGainCnt'],
    18025:['crit',3,'最终行动后逐人会心对抗，需连胜才能追加结算']
  }
  function analyze(team){
    const links=[],risks=[],tags=new Set(),needs=[]
    const units=team.map(({skills,name,values,focus},i)=>{
      const by=new Map(skills.map(g=>[key(g),g]))
      const first=(...ids)=>{
        for(const id of ids)if(by.has(id))return by.get(id)
      }
      const panel=first(9031,9011)?[...values.slice(0,3),0]:values
      const top=idx=>panel[idx]>=Math.max(...panel)
      const best=idx=>team.every(m=>panel[idx]>=m.values[idx])
      const takes=idx=>focus?.includes(axes[idx])||top(idx)
      const requests=new Map()
      function want(g,event,weight,text,param){
        if(!enabled(g,param)||requests.get(event)?.weight>=weight)return
        requests.set(event,{unit:i,event,weight,reason:name+show(g)+text})
      }
      for(const g of skills){
        const id=key(g),r=front[id]||any[id]
        if(!i&&rearOnly.has(id)||i&&id===12025&&!up(g))continue
        if(r)want(g,r[0],i&&front[id]?1:r[1],(i&&front[id]?'换至主战后，':'')+r[2],r[3])
      }
      const u={i,name,by,first,panel,top,best,takes,want,requests,ult:skills.find(g=>g.kind==='ultimate')}
      return u
    })
    const [lead,second]=units,rear=units.slice(1)
    function link(from,to,g,tag,weight,reason,condition){
      links.push({from:from.i,to:to.i,family:key(g),skill:g.name,tag,reason,condition,weight})
      tags.add(tag)
    }

    // 区别普通协助、追击协助、援护与更替。资源门槛保留到条件里，不推测当前层数。
    for(const u of units){
      const {i,first:f,by:b,name,want,top,best}=u
      const g=b.get(3003)
      want(g,'dodge',i?1:3,'闪避后可消耗星星反击，需会心高于敌方至少一项','fpBaseCounterRate')
      want(b.get(11021),'crit',2,'我方会心可落黑子','nCnt4')
      want(b.get(13021),'break',2,'破招可积攒本人豹复心','fpGainCnt')
      if(b.has(12006)&&!best(2))risks.push(name+'的会心未达全队最高，'+show(b.get(12006))+'暂时不能增加恶魔获取量。')
      if(b.has(9011)&&!b.has(9015))risks.push(name+show(b.get(9011))+'会封印技能，尚未解锁靠连携解封的奥义。')
      const cheer=b.get(9011),carry=b.get(9026),eatEnemy=b.get(10005)
      if(cheer)want(cheer,'guardBreak',2,'我方每次被破防回复 '+arg(cheer,'nAllyBreakMana')+' 点连携','nAllyBreakMana')
      if(carry)want(carry,'enemyGuardBreak',2,'敌方每次破防回复 '+arg(carry,'nEnemyBreakMana')+' 点连携','nEnemyBreakMana')
      if(eatEnemy)want(eatEnemy,'attack',i?1:2,'行动时敌方在场角色饥饿至少 '+arg(eatEnemy,'nEatTh')+' 层，有 '+
        pct(arg(eatEnemy,'fpEatChance'))+' 概率追击吞吃','fpEatChance')
      if(b.has(9015))want(b.get(9013),'pp',2,'解除封印后，单回合消耗行动值达标可终结')
      if(!i)continue
      // 只取一种追击机会。强化、替换该次协助的分支不再各计一条。
      function chase(id,condition,param){
        const skill=b.get(id)
        if(enabled(skill,param)&&!u.chase)u.chase={skill,condition}
      }
      if(b.has(4023)){
        const shark=b.get(4023)
        if(top(0))chase(4023,'破招为自身最高，追击协助有机会转成直伤','fpCounterChance')
        else risks.push(name+show(shark)+'需要破招不低于另外三项，当前面板未达到。')
      }
      for(const id of [3023,3027]){
        const skill=b.get(id)
        if(skill)chase(id,'黑星至少 '+arg(skill,'nCostCnt')+' 层且敌方'+(id===3023?'闪避唯一':'格挡')+'最低'+(up(skill)?'或最高':'')+'时可能追加追击',up(skill)?'fpExtraTriggerRate':'fpFollowupChance')
      }
      chase(5023,'拳势达到 '+arg(b.get(5023),'ChargeNeed')+' 层后可用直伤替换追击协助')
      chase(6003,'追击协助命中且破招不低于敌方闪避时可追加协助')
      chase(6001,'追击协助命中可获得宇宙','nGainCnt')
      if(b.has(7003))chase(7003,'追击协助有机会触发攻击力 '+pct(arg(b.get(7003),'fpDashDamageRate'))+' 的冲刺直伤','fpDashChance')
      chase(12023,'追击协助有机会强化为直伤并施加睡意','fpRat')
      chase(12021,'追击协助命中可施加睡意','nTokenAddTarget')
      chase(13023,'追击有机会强化，命中可夺取豹复心','fpProb')
      chase(18027,'敌方破防且自身信条足够时可追加连携追击')
      chase(18023,'队友对抗失利且自身信条足够时可追加连携追击')
      // 消耗信条的追击不靠个人连携值启动，不据此推荐给该位置回连携的卡。
      if(u.chase&&![18023,18027].includes(key(u.chase.skill)))want(u.chase.skill,'support',3,u.chase.condition)
      want(b.get(10003),'support',2,'协助有机会强化并积攒饥饿','fpProb')
      want(b.get(18006),'support',2,'协助补充真纸棒和自身抗压','nGainCnt')
      want(b.get(18033),'pp',2,'全队累计消耗行动值达标后有机会后台追击','fpTriggerChance')
      want(b.get(18027),'enemyGuardBreak',3,'后排信条足够时可对破防敌人追加连携追击')
      want(b.get(6027),'support',1,'需要更替协助，才可能替换为直伤','fpTriggerChance')
      u.assist=u.chase?.skill||f(9015,10021,18006)||
        (enabled(b.get(6027),'fpTriggerChance')&&b.get(6027))||(enabled(b.get(10003),'fpProb')&&b.get(10003))
      // 火线拼团监听连携开始后的 32 / 42 / 43。单独的援护格挡不一定属于援护协助。
      for(const [id,k] of [[18003,'fpCounterChance'],[8023,'fpTriggerChance'],[12027,'fpAssistChance']]){
        if(enabled(b.get(id),k))u.cover=b.get(id)
      }
    }

    const F=lead.first
    const block=F(4003,9033,8003,5003,3003,18013)
    const offense=F(3007,12003,10001,4027,4021,7026,13021,18025,3003)
    const loss=F(12003,4007,4013,13007)
    const spend=F(3005)
    const onEntry=second.first(7021,6021,8001,18001,5036)
    const handoff=F(6023,12032)||(up(F(5027))&&F(5027))
    if(handoff&&onEntry){
      const id=key(handoff)
      link(lead,second,handoff,'换位接力',3,'二号位接替主战，可启动'+show(onEntry)+'的登场效果。',
        (id===6023?'连续闪避 '+arg(handoff,'fpThCnt')+' 次':id===12032?'主战破防退场':'主战首次受击进入架势后退出')+
        ([18001,5036].includes(key(onEntry))?'，接替者须为首次登场':'，接替者仍在二号位'))
    }
    if(enabled(F(4006),'fpSelfGainAmount')){
      const g=F(4006),target=second.first(4023,10023,6003,6007,12006,8026,8036,18025,3007,3003)
      link(lead,second,g,'二号位强化',target?3:2,'格挡为二号位的优势属性增加 '+arg(g,'fpSelfGainAmount')+' 点。'+
        (target?'若正好强化'+show(target)+'需要的属性，可帮助通过判定。':'三号位吃不到这次加成。'),
        '主战本人成功格挡，加点对象以触发时的二号位为准')
      lead.want(g,'block',3,'格挡直接强化二号位优势属性')
    }
    const finisher=F(5005)
    const guardAlly=rear.find(u=>u.first(18013,9033,4003,8003,5003,3003))
    if(up(finisher)&&enabled(finisher,'fpGainAmount')&&guardAlly){
      link(lead,guardAlly,finisher,'格挡反击',1,'全队格挡提高，队友接替主战后更容易启动'+
        show(guardAlly.first(18013,9033,4003,8003,5003,3003))+'。','累计消耗内劲达标后出手并完成强化奥义')
    }
    const mana=up(F(8003))&&enabled(F(8003),'fpCounterChance')&&enabled(F(8003),'fpManaAddValue')?F(8003):
      enabled(F(13016),'Prob')&&enabled(F(13016),'ManaGet')?F(13016):null
    for(const u of rear){
      const {i,name,first:f,by:b,want,assist,chase}=u
      const protect=(g,weight,reason,condition)=>link(u,lead,g,'主战保护',weight,reason,condition)
      if(mana&&assist){
        const holy=key(mana)===8003
        const usesMana=![18023,18027].includes(key(assist))
        if(usesMana)link(lead,u,mana,'连携补给',holy&&key(assist)===9015?3:2,'后排获得连携，帮助'+name+'启动'+show(assist)+'。'+
          (chase?chase.condition+'。':''),holy?'格挡严格高于敌方主战破招，格挡后有 '+pct(arg(mana,'fpCounterChance'))+' 概率反击，成功后为后排各回复 '+arg(mana,'fpManaAddValue')+' 连携':'敌方获得或消耗专属状态时概率回复')
      }
      if(F(11001)&&chase){
        const ghost=F(11003),can=enabled(ghost,'fpChRat3')
        if(can){
          const direct=[6001,6003,3023,3027,12021,12023,13023].includes(key(chase.skill))
          link(u,lead,ghost,'追击接力',direct?3:2,show(chase.skill)+'对应的追击可让主战以 '+pct(arg(ghost,'fpChRat3'))+
            ' 概率追加攻击并落子。','主战在一号位，通常需消耗抗压，仅实际发生的追击计入。'+chase.condition)
          lead.want(ghost,'guard',3,'追击后追加攻击会消耗自身抗压')
        }else link(lead,u,F(11001),'后排增伤',1,'落子增益有利于后排的'+show(chase.skill)+'。',
          '主战在一号位，双方消耗行动值时有机会落子。'+chase.condition)
      }
      if(enabled(F(13001),'CrushAdd')&&chase)link(lead,u,F(13001),'后排增伤',1,
        '主战出手积累的全队增伤可覆盖后排的'+show(chase.skill)+'。','实际已累积豹击率，且增伤尚未转为减伤。'+chase.condition)
      if(f(11021)){
        const g=f(11021),gain=[]
        // 节点 29 接面板 110 会心，节点 32 接面板 116 破招，不能按英文直译。
        for(const [k,ax] of [['fpCritRat2',0],['fpFocusRat2',2]]){
          if(enabled(g,k)&&u.panel[ax]>0)gain.push('自身'+axes[ax]+'的 '+pct(arg(g,k)))
        }
        const cost=enabled(g,'fpCritRat1')||enabled(g,'fpFocusRat1')
        if(gain.length)link(u,lead,g,'前排强化',offense?3:2,'将'+gain.join('、')+'加给主战。'+
          (offense?'可帮助主战的'+show(offense)+'争取破招或会心条件。':enabled(g,'nCnt4')?'主战破招或会心还能为后排落黑子。':''),
          name+'需处于后排'+(cost?'，自身也会损失属性':'')+'，换上主战位会撤销转移')
        if(f(11025)&&F(12003,12005,9035,3005))risks.push(name+show(f(11025))+'发动后会占据一号位，原主战需重新入场才能续接驻场技能。')
      }
      if(enabled(f(18013),'nTriggerCnt')&&up(f(18013))&&block){
        link(lead,u,f(18013),'格挡反击',3,'主战格挡可同时服务于'+show(block)+'和后排反击。',
          '队友格挡计数达到 '+arg(f(18013),'nTriggerCnt')+' 次，反击分支需已强化')
        want(f(18013),'block',3,'队友格挡达标也可触发反击')
      }
      if(enabled(f(4040),'fpGainCnt')&&(lead.takes(0)||F(4021,12005,13021))){
        link(lead,u,f(4040),'破招接力',1,'队友破招可为后排增加 '+arg(f(4040),'fpGainCnt')+' 层撕咬。','当回合选择破招策略且对抗获胜，再由队友破招')
      }
      if(f(13027)&&enabled(f(13021),'fpGainCnt')){
        link(lead,u,f(13027),'换位接力',offense?2:1,'主战自己破招或会心积累豹复心，达标可引出后排登场追击。',
          '一号位本人的豹复心达到 '+arg(f(13027),'fpThCnt')+' 层，不能加上后排本人的层数')
      }
      if(up(f(5003))&&i===1){
        link(lead,u,f(5003),'破防接力',2,'队友破防后，二号位可接入减伤架势。','保持二号位，满足内劲消耗要求')
        want(f(5003),'guardBreak',2,'二号位可响应队友破防进入格挡架势')
      }
      if(up(f(4005))){
        protect(f(4005),2,'队友破防时可以援护、连击并恢复抗压。','触发破防分支，按自身脆鲨结算')
        want(f(4005),'guardBreak',2,'强化后可在队友破防时提供援护')
      }
      if(f(6025)){
        protect(f(6025),2,'主战破防时可换入，按豆蔻恢复抗压'+(up(f(6025))?'和同接':'')+'。',
          '取决于可用豆蔻和触发次数'+(f(6040)?'，开场对抗获胜时队友抗压恢复改为增加属性':''))
      }
      if(enabled(f(7001),'fpDmgTransferRatio')){
        protect(f(7001),loss?1:2,'为主战分担抗压伤害，自身额外承伤。'+(f(7005)?'首次耗尽抗压可用'+show(f(7005))+'恢复主战抗压。':''),
          '牙仙在场且一号位受到抗压伤害'+(f(7005)?'，发动奥义后停止分担':''))
        if(loss)risks.push(name+show(f(7001))+'分伤可能推迟主战'+show(loss)+'的抗压损失门槛。')
        if(F(11005))risks.push('牙仙与博弈都在分流伤害，结算顺序未确认，不能直接相加减伤比例。')
      }
      if(enabled(f(7016),'fpFollowupChance')){
        link(lead,u,f(7016),'追击接力',2,'主战出手可引出后排追击并恢复抗压。','牙仙在场，主战攻击时有 '+pct(arg(f(7016),'fpFollowupChance'))+' 概率触发')
      }
      if(enabled(f(8021),'fpTriggerChance'))protect(f(8021),2,'主战受伤可获得闪耀减伤。'+
        (enabled(f(8023),'fpTriggerChance')?'若损失同接，'+show(f(8023))+'还有机会援护并恢复抗压。':''),'一号位受伤，有 '+pct(arg(f(8021),'fpTriggerChance'))+' 概率获得闪耀')
      if(enabled(f(18003),'fpCounterChance')){
        protect(f(18003),F(11005)?1:2,'主战受击时有 '+pct(arg(f(18003),'fpCounterChance'))+' 概率获得援护。','援护者本人抗压保持满值')
        want(f(18003),'guard',3,'维持自身满抗压才可援护队友')
        if(F(11005))risks.push('主战'+show(F(11005))+'会分流伤害给后排，可能破坏'+name+show(f(18003))+'的满抗压要求。')
      }
      if(enabled(f(13033),'fpProb'))protect(f(13033),loss?2:1,'在低抗压阶段为主战援护格挡。',
        '一号位抗压降到 '+arg(f(13033),'fpGuardThPercent')+'% 门槛，受伤前概率触发')
      if(enabled(f(12027),'fpAssistChance'))protect(f(12027),2,'一号位抗压耗尽后，可援护并施加睡意、恢复抗压。','主战耗尽抗压后又遭敌方攻击，每场限次')
      if(enabled(f(11023),'fpChRat5'))protect(f(11023),1,'一号位受击前可获得援护格挡，并为雪糕落黑子。','受击前概率触发，当前概率 '+pct(arg(f(11023),'fpChRat5')))
      if(f(9043))protect(f(9043),spend?2:1,'我方行动耗尽后可援护格挡。'+(spend?show(spend)+'可制造这个窗口。':''),'我方已无行动值，此后还需敌方攻击')
      if(enabled(b.get(12021),'nTokenAddTarget'))protect(f(12021),1,'后排追击协助可给敌人施加睡意，降低主战承受的伤害。','需要追击协助实际命中，敌人带着睡意出手')
    }

    for(const u of units){
      const {i,name,first:f,want,best}=u,allies=units.filter(a=>a!==u)
      const idol=f(8025)
      if(enabled(idol,'fpTriggerChance')&&enabled(idol,'fpExtraAtkLimitCnt')){
        // 多个奥义共享次数上限，列举可用来源，不为每一位重复计分。
        const triggers=allies.filter(a=>a.ult&&(!a.i||![3005,8005,9035,11005,12005].includes(key(a.ult)))&&
          (!a.i||![4005,12025].includes(key(a.ult))||up(a.ult)))
        if(triggers.length){
          link(triggers[0],u,idol,'奥义接力',2,'队友'+triggers.map(a=>show(a.ult)).join('或')+'实际释放后，'+name+'可追加直伤。',
            '闪耀达到 '+arg(idol,'fpThCnt')+' 层，每场共享 '+arg(idol,'fpExtraAtkLimitCnt')+' 次上限')
          want(idol,'ultimate',3,'队友释放奥义且闪耀足够时可追加直伤')
        }
      }
      const oath=f(18036)
      if(enabled(oath,'nGainCnt')&&f(18023,18027,18025)){
        for(const a of allies){
          const trigger=a.cover||a.assist
          if(trigger){
            link(a,u,oath,'信条补给',a.cover?2:3,show(trigger)+'对应的'+(a.cover?'援护':'连携')+'可让'+name+'获得 '+arg(oath,'nGainCnt')+' 层信条，供'+show(f(18027,18023,18025))+'消耗。',
              '只在实际触发连携攻击、连携追击或援护时结算，不把普通追加攻击算作连携')
          }
        }
      }
      const eat=f(10023)
      if(i&&eat){
        const high=best(0),save=up(eat)&&enabled(eat,'fpProb')
        if(high||save){
          link(lead,u,eat,'队友吞吃',high&&f(10033)?2:1,'吞吃队友后自身攻击、最大抗压和全部对抗属性每层 +'+
            pct(arg(eat,'fpGainRatio'))+'，最多 '+arg(eat,'nGainStackCap')+' 层。'+
            (high&&f(10033)?'被吞者仍有抗压时，'+show(f(10033))+'可按双方义气恢复其抗压。':''),
            [high?'协助时自身破招全队最高且有可吞吃队友':'',save?'一号位队友破防时概率触发':''].filter(Boolean).join('，或'))
          risks.push(name+show(eat)+'会暂时移走队友，可能中断其驻场或协助效果。'+(f(10027)?'自身抗压为 0 时，'+show(f(10027))+'吐出队友释放反击，随后该队友登场。':''))
        }
        if(!high)risks.push(name+'的破招未达全队最高，'+show(eat)+'的协助吞吃分支暂时不成立。')
      }
      if(i&&spend&&f(7025,9033,18033)){
        const g=f(7025,9033,18033),id=key(g)
        const details={
          7025:['可让后排登场并翻倍刃魂','我方行动值耗尽'],
          9033:['可接上终结攻击','本人累计格挡 '+arg(g,'nThCnt')+' 次，且我方行动值耗尽'],
          18033:['可积累后台追击的消耗进度','人在后排，累计消耗达到 '+arg(g,'fpActionTriggerCnt')+' 行动值后概率发动']
        }[id]
        if(id!==18033||enabled(g,'fpTriggerChance')){
          link(lead,u,g,'行动接力',id===7025?3:1,'末回合'+show(spend)+'用尽剩余行动值，'+details[0]+'。',details[1])
        }
      }
      const refill=f(9015)
      if(i&&enabled(refill,'fpGainCnt')){
        for(const a of allies){
          const spent=a.first(3021,18033,11001)
          if(!spent||a.i&&key(spent)===11001||!a.i&&key(spent)===18033)continue
          const [param,action]={3021:['fpBlockStarPerAP','黑星'],18033:['fpTriggerChance','后台追击进度'],11001:['fpChRat1','落白子机会']}[key(spent)]
          if(enabled(spent,param))link(u,a,refill,'行动接力',key(spent)===11001?1:2,'解封后回复行动值，再消耗可为'+show(spent)+'增加'+action+'。',
            '本人先发动连携攻击'+(key(spent)===11001?'，原主战还需换回一号位':'')+'，实际用掉回复的行动值才会推进队友条件')
        }
      }
      if(f(5025)&&allies.some(a=>a.first(10005)))risks.push(name+show(f(5025))+'可能提前换走已积累饥饿的敌人，推迟吞吃当前目标。')
      if(f(13005)&&allies.some(a=>a.first(3001,3021,4001,4021,5001,5021,6001,6021,7021,8021,10021,18001,18021))){
        risks.push(name+show(f(13005))+'在本人驻场期间会使双方专属状态增益失效，依赖层数加成的队友可能受损。')
      }
      if(f(13020)&&rear.some(a=>a.assist))risks.push(name+show(f(13020))+'在格挡策略获胜当回合暂停双方连携获取与消耗。')
      if(f(12025)&&(up(f(12025))||!i)&&enabled(f(12025),'fpHpCostSelfRat'))risks.push(name+show(f(12025))+'第二回合末结算会扣我方同接，低同接时要核对代价。')
      needs.push(...u.requests.values())
    }
    return {links:links.sort((a,b)=>b.weight-a.weight),risks,tags:[...tags],needs}
  }
  return {analyze}
})()
if(typeof module!=='undefined')module.exports=TrioLinks
