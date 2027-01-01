// 独立事件试算。每条规则只回答给定条件下一次机会、当前层数或累计次数的收益。
// 不推进回合、不拼接互斥动作，不把条件成立率或规则分解释成实战概率。
const SkillEffects=(()=>{
  const index=typeof module!=='undefined'?require('./skill-mechanics.js'):SkillMechanics
  const synergy=typeof module!=='undefined'?require('./synergy.js'):Synergy
  const {fmt,percent:p}=synergy
  const clamp=(x,n=1)=>Math.max(0,Math.min(x,n))
  const cap=k=>index.tokens[k].states[0].cap
  const token=(k,name,state=0)=>index.tokens[k].states[state].values[name]
  const code=g=>g.skill-990000000
  const arg=(g,k)=>g?.args.find(a=>a.key===k)?.value??0
  const every=(n,step)=>{
    if(!(step>0&&n>0))return 0
    const ratio=Math.min(n/step,Number.MAX_SAFE_INTEGER)
    return Math.floor(ratio+1e-10)
  }
  const scaled=x=>x/(1+Math.abs(x))
  const zero=()=>({output:0,survival:0,resource:0,utility:0})

  // 仅列出能隔离的动作分支。同一招不同动作、换入、变体及多段描述不能相加。
  // 以初级节点保存的伤害定义为准，升级时仍然读取玩家副本。
  const branches={
    3003:'Atk43',3005:'A',3007:'PAtk17',3023:'Atk14',3025:'组1',3027:'Atk11',3029:'换入攻击',
    4005:'换入攻击',4007:'Atk27',4013:'Atk22',4025:'Atk24',4027:'Atk12',4032:'换入攻击',
    5005:'PAtk13/14/31/32',5007:'Atk13',5013:'PAtk19',5025:'PAtk14',5033:'换入攻击',
    6003:'换入攻击',6005:'PAtk13',6007:'换入攻击',6017:'换入攻击',6027:'换入攻击',
    7005:'PAtk13',7007:'换入攻击',7013:'换入攻击',7023:'Atk11',7033:'PAtk19',
    8005:'PAtk13',8007:'换入攻击',8025:'换入攻击',8027:'PAtk18',9035:'PAtk14',9015:'换入攻击',
    10003:'换入攻击',10007:'Atk10',10012:'PAtk15',11027:'换入攻击',11003:'Atk11',
    11007:'Atk12',11013:'Atk13+Atk14',12023:'时序13',12025:'PAtk32',12003:'Atk11',
    12005:'PAtk14',12007:'Atk12',12012:'PAtk16',13003:'Atk11',13005:'PAtk13',13013:'PAtk18',
    13023:'PAtk20',13025:'换入攻击',13027:'海豹信仰',18005:'PAtk15',18007:'Atk11',
    18013:'Atk12',18023:'反击第',18025:'PAtk31',18027:'换入攻击'
  }
  function damage(g,k){
    const action=branches[k]
    if(!action)return null
    let sum=0
    for(const a of g.args){
      if(!a.damage)continue
      const parts=a.name.split(' · ')
      if(k===18023?parts[0].startsWith(action):parts[0]===action&&(
        k===3005||k===3025||k===13027||parts[1]==='时序'+(k===10003?2:1)))
        sum+=Math.max(0,a.value)
    }
    return sum
  }

  // 补充协同页原有资源控件，按已解锁技能显示。空值表示现场情况未知。
  // 带上限的是当前存量，累计消耗和已经发生的事件次数不受持有上限约束。
  const extraInputs={
    3021:[['spent','全队实耗行动值',9999,.01]],
    3025:[['blackSpent','已消耗黑星']],
    4001:[['shark','现有脆鲨',cap(4001)]],
    4003:[['maxGuard','本人最大抗压',1000000]],
    4021:[['bite','撕咬',cap(4002)]],
    5003:[['force','内劲',cap(5001)]],
    5005:[['forceSpent','累计消耗内劲']],
    5007:[['stance','处于格挡架势（1 是，0 否）',1]],
    5023:[['fist','拳势',cap(5002)]],
    6005:[['cosmos','宇宙',cap(6001)]],
    6006:[['cosmosSpent','已消耗宇宙']],
    6023:[['dodgeStreak','本人连续闪避次数']],
    7001:[['fairy','牙仙在场（1 是，0 否）',1]],
    8001:[['cloth','现有圣衣',cap(8001)]],
    8005:[['clothSpent','已消耗圣衣']],
    8040:[['losses','累计对抗失利次数']],
    9011:[['allyBreaks','我方全队被破防次数']],
    9015:[['unsealed','解除封印（1 是，0 否）',1]],
    9026:[['enemyBreaks','敌方全队被破防次数']],
    9035:[['pillarTurns','菲柱喵行动结束次数']],
    9037:[['hitStreak','本人连续命中次数'],['streak','本人连续格挡次数']],
    10005:[['eatenEnemy','已吞吃对手（1 是，0 否）',1],['enemyCount','敌方剩余人数（0 未知）',3]],
    10023:[['eatenAllies','累计吞吃队友次数']],
    10026:[['loyalty','本人义气',cap(10002)]],
    10027:[['carrying','已吞吃队友（1 是，0 否）',1],['allyRemaining','队友剩余抗压',1000000],['maxGuard','本人最大抗压',1000000]],
    10033:[['loyaltySum','双方义气合计',cap(10002)*2]],
    11021:[['whiteStone','白子',cap(11004)]],
    11036:[['extraHits','额外黑子命中次数'],['enemyBuffs','敌方可清除增益数']],
    11001:[['spent','全队实耗行动值',9999,.01],['enemySpent','敌方实耗行动值',9999,.01]],
    11006:[['blackStone','黑子',cap(11001)],['whiteStone','白子',cap(11002)]],
    12001:[['demon','恶魔',cap(9004)]],
    12012:[['guardSpentRatio','累计抗压损失比例（1 表示 100%）',100,.01]],
    13007:[['guardSpentRatio','累计抗压损失比例（1 表示 100%）',100,.01]],
    13013:[['broken','本人已破防（1 是，0 否）',1]],
    13023:[['enemyRevenge','对手豹复心',cap(13002)]],
    18001:[['paper','真纸棒剩余层数',cap(18001)]],
    18005:[['paperSpent','已消耗真纸棒']],
    18025:[['allCritWon','会心对抗全胜（1 是，0 否）',1]],
    18040:[['losses','累计对抗失利次数']]
  }
  function inputs(entry,t){
    if(!entry)return []
    const fields=[]
    for(const g of synergy.skills(entry,t.will)){
      for(const [key,label,limit=9999,step=1] of extraInputs[code(g)]||[]){
        if(code(g)===9037&&key==='streak'&&g.level===1)continue
        if(code(g)===4003&&g.level===1)continue
        fields.push({key,label,limit,step})
      }
      if(code(g)===18013&&g.level>1)fields.push({key:'allyBlocks',label:'队友格挡次数',limit:9999,step:1})
      if(code(g)===10023&&g.level>1)fields.push({key:'allyBroken',label:'1 号位队友被破防（1 是，0 否）',limit:1,step:1})
      if(code(g)===13007&&g.level>1)fields.push({key:'converted',label:'豹击率转为减伤（1 是，0 否）',limit:1,step:1})
    }
    return fields
  }

  function evaluate(entry,t,ctx){
    const active=synergy.skills(entry,t.will)
    const byCode=new Map(active.map(g=>[code(g),g]))
    const has=k=>byCode.has(k)
    const get=(k,key)=>arg(byCode.get(k),key)
    const r=t.resources||{},c=t.counts||{}
    const {team,i,enemy,lead=-1,won='',lost=''}=ctx, a=team[i]
    const front=lead<0?null:lead===i
    const back=team.length<2?false:front==null?null:!front
    const mates=team.length-1
    const lostRatio=ctx.lostRatio==null?null:clamp(ctx.lostRatio)
    const pressure=r.maxGuard??ctx.pressure
    const consumed=(r.spent??0)
    const rows=[],total=zero(),heals=[]
    const stopForce=has(5020)&&won==='格挡'
    const skipThrow=has(5040)&&front&&!!lost
    const blast=has(13040)&&['会心','破招'].includes(won)
    const eatAsHit=has(10020)&&front&&lost==='会心'
    for(const g of active){
      const k=code(g),up=g.level>1,m=index.entries[g.id]
      const v=key=>arg(g,key)
      const cmp=synergy.gate(g,ctx,i)
      const base=up?entry.growth.find(n=>n.skill===g.skill&&n.level===1):g
      const values=zero(),parts=[],notes=[...m.notes]
      let mode='conditional',ready=true,healRequest=0
      const say=text=>parts.push(text)
      const exact=text=>{mode='exact';say(text)}
      const special=text=>{mode='utility';say(text)}
      // 已知条件不满足时不计分，未知条件只保留打折后的单次潜力。
      function test(pass,label){
        if(pass!=null)pass=!!pass
        if(pass==null&&ready)ready=null
        if(pass===false)ready=false
        if(label)say(label+(pass==null?'待定':pass?'达标':'未达标'))
      }
      function need(n,limit,label,strict=false){
        const pass=n==null?((strict?limit<0:limit<=0)?true:null):strict?n>limit:n>=limit
        test(pass,label+(n==null?'':(' '+fmt(n)))+(strict?' > ':' ≥ ')+fmt(limit)+' ')
      }
      function position(isFront=true){test(isFront?front:back,isFront?'1 号位':'后排')}
      function check(){test(cmp?.pass,cmp?cmp.check+' ':'属性条件')}
      function event(name){
        if(c[name]!=null)test(c[name]>0,synergy.events[name]+'次数')
      }
      function strategy(win,types=[]){
        const actual=win?won:lost
        test(!!actual&&(!types.length||types.includes(actual)),
          (types.join('或')||'对抗')+(win?'胜出':'失利'))
      }
      function chance(prob){
        if(!Number.isFinite(prob)||prob<0||prob>1){
          notes.push('概率超出 0～1，未计入收益')
          test(false)
          return 0
        }
        say('标称 '+p(prob))
        return prob
      }
      function heal(ratio,prob=1){
        const n=clamp(ratio)
        healRequest+=Math.min(lostRatio??1,n)*prob
        say('单次回复上限 '+p(n))
      }
      // 未知倍率只计算一次有效攻击机会。替换协助按强化机会评价，避免把原有协助再算一次。
      function hit(n=1,multiplier=1,replace=false){
        const rate=k===7003?Math.max(0,v('fpDashDamageRate')):damage(base,k)
        if(rate!=null)say((k===7003?'强化连携直伤 ':'参考分段 ')+p(rate))
        const gain=rate==null?0.18:scaled(rate*multiplier/5)*(replace?0.5:1)
        values.output+=gain*n
        if(rate==null||replace)say((replace?'强化机会 ':'攻击机会 ')+fmt(n))
      }
      function stack(key,n){
        const amount=clamp(n,cap(key))
        values.resource+=amount/cap(key)
        say(index.tokens[key].name+' +'+fmt(amount)+'（上限 '+cap(key)+'）')
      }
      function ap(n){
        values.resource+=n/3
        say('行动值 +'+fmt(n))
      }
      function breakMana(side,count,points){
        say(side+'每次被破防回复 '+points+' 点连携')
        if(count!=null)say(fmt(count)+' 次可回复 '+fmt(count*points)+' 点（溢出前）')
        else say('未填次数，按单次机会试算')
        values.resource+=(count??1)*points/100
      }
      function stat(j,n){
        values[j===1||j===3?'survival':'output']+=n/Math.max(100,enemy[j^1])
        say(synergy.types[j]+' '+(n>=0?'+':'')+fmt(n))
      }
      function perLayer(n,rate,label,dim='output'){
        say('每层'+label+' '+p(rate))
        if(n!=null){say(fmt(n)+' 层共 '+p(n*rate));values[dim]+=n*rate}
        else {values[dim]+=rate;test(null)}
      }
      // 资源输入表示当前存量，若缺省则仅试算单次增量，不能按已充满结算。
      switch(k){
        // 星瞳
        case 3001:{
          const n=clamp(v('nSmallStarInitCnt'),cap(3001))
          exact('初始星星 '+n+' 层')
          for(const j of [1,3])stat(j,n*v('fpHitAmount'))
          break
        }
        case 3003:{
          check()
          need(r.star,v('nCostCnt'),'星星')
          const extra=up&&(r.star??v('nCostCnt'))>=v('fpThCnt')
          hit(chance(v(extra?'fpExtraCounterRate':'fpBaseCounterRate')))
          break
        }
        case 3005:
          say('末回合消耗剩余行动值，每场一次')
          hit()
          if(up)say('每累计消耗 '+v('fpCostCnt')+' 星星追加直伤')
          break
        case 3006:{
          position()
          const prob=chance(v('fpDmgTeamChance'))
          const amount=prob*v('fpDmgEnemyRatio')
          say('抗压减伤期望 '+p(amount)+'，额外同接损失期望为来伤的 '+p(prob*v('fpDmgSelfRatio')))
          values.survival+=amount-prob*v('fpDmgSelfRatio')
          stack(3001,prob*v('nGainCnt'));break
        }
        case 3007:
          check();need(r.star,v('nThCnt'),'星星')
          say('连续非直伤 '+v('nHitCnt')+' 次');hit();break
        case 3013:
          check();special('策略克制时强化对抗，每场 '+v('nWinLimit')+' 次')
          break
        case 3016:{
          const q=chance(v('fpRefundChance'))
          say('每消耗 1 层期望净耗 '+fmt(1-q)+' 层')
          values.resource+=q;break
        }
        case 3020:
          strategy(true,['闪避'])
          special('触发七杀。说明要求 1 号位，旧效果图指向 3 号位，站位待核')
          if(ready)test(null)
          break
        case 3021:{
          const gain=v('fpBlockStarPerAP')
          say('每实耗 1 行动值获得 '+gain+' 黑星')
          perLayer(r.black??(r.spent==null?null:clamp(Math.floor(consumed)*gain,cap(3002))),token(3002,'攻击比例'),'攻击')
          break
        }
        case 3023:case 3027:
          event('support');check();need(r.black,v('nCostCnt'),'黑星')
          hit(chance(v(up?'fpExtraTriggerRate':'fpFollowupChance')))
          break
        case 3025:
          event('enemyGuardBreak');say('敌方首次破防，消耗当前全部黑星')
          if(!up)test(r.blackSpent==null?null:r.blackSpent<v('fpBlackStarCostLimit'),'累计消耗黑星 < '+v('fpBlackStarCostLimit')+' ')
          hit();break
        case 3026:
          special('耗星后保留攻击加成，每颗 '+p(get(3021,'fpGainRatio')))
          if(r.black!=null&&r.blackSpent!=null)values.output+=r.blackSpent*get(3021,'fpGainRatio')
          break
        case 3029:{
          position(false);event('support')
          const eligible=[3023,3027].filter(id=>has(id)&&synergy.gate(byCode.get(id),ctx,i).pass)
          test(eligible.length>0,'星闪或星德斩前置')
          const first=eligible.length?Math.min(...eligible.map(id=>get(id,'nCostCnt'))):0
          need(r.black,v('nCostCnt')+first,'含前置消耗的黑星')
          const q=chance(v(up?'fpExtraTriggerRate':'fpFollowupChance'))
          say('前置追击成功后，追加 '+v('fpExtAtkSegGainCnt')+' 段')
          const prev=Math.max(0,...eligible.map(id=>clamp(get(id,byCode.get(id).level>1?'fpExtraTriggerRate':'fpFollowupChance'))))
          hit(prev*q,v('fpExtAtkSegGainCnt'));break
        }
        case 3036:
          perLayer(r.blackSpent,v('fpHealPerStarRatio'),'已消耗黑星回复同接','survival');break
        case 3040:strategy(false,['会心']);test(mates>0);special('本回合队友破防也可触发破军');break

        // 七海
        case 4001:{
          const step=v('fpGuardLossTrgRat'),n=clamp(every(lostRatio??step,step)*v('nGainCnt'),cap(4001))
          say('每损失 '+p(step)+' 抗压获得 '+v('nGainCnt')+' 脆鲨')
          perLayer(n,token(4001,'格挡比例'),'格挡','survival');break
        }
        case 4003:case 8003:{
          const q=chance(v('fpCounterChance')),n=c.block??1
          event('block');say(fmt(n)+' 次格挡期望反击 '+fmt(n*q)+' 次')
          hit(q*n)
          stack(k===4003?4001:8001,n*q*v('nGainCnt'))
          if(up&&k===4003){
            const gain=a[1]*v('fpGuardHealRatio')
            say('反击按格挡回复 '+fmt(gain)+' 点')
            if(pressure>0)heal(gain/pressure,n*q)
          }
          if(up&&k===8003&&cmp?.pass&&mates){
            say('后台各回连携 '+v('fpManaAddValue'))
            values.resource+=mates*q*v('fpManaAddValue')/100
          }
          break
        }
        case 4005:
          if(!up||!mates)position()
          say('首次破防消耗脆鲨'+(up?'，可援护队友':''))
          hit(1,1+(r.shark??0)*v('fpDmgAddRatio'));heal(v('fpBaseHealRatio'));break
        case 4006:
          event('block');test(mates>0);say('2 号位优势属性 +'+v('fpSelfGainAmount'))
          values.utility+=v('fpSelfGainAmount')/500;break
        case 4007:case 4013:{
          const threshold=v('fpGuardLossTrgRat')
          need(lostRatio,threshold,'抗压损失比例')
          if(k===4007)check()
          hit()
          if(up&&k===4007)stack(4001,v('nGainCnt'))
          if(up&&k===4013)heal(v('fpGuardAddRatio')*(cmp?.pass?v('fpGuardHealMul'):1))
          break
        }
        case 4016:{
          const n=c.block??1
          event('block');say('每次格挡回复 '+p(v('fpTriggerRatio'))+'，共 '+n+' 次')
          healRequest+=v('fpTriggerRatio')*n;break
        }
        case 4020:position();strategy(true,['格挡']);stack(4001,v('nGainCnt'));break
        case 4021:{
          // 每层 token 自带的攻击增幅和所在位置的修正，按图中三个独立的分支计算。
          const pos=lead<0?null:front?0:i<lead?i+1:i
          const baseBonus=token(4002,'攻击比例',Number(has(4036)))
          const offset=v('fpBiteAtkOffset')
          const add=has(4036)?get(4036,'fpDmgAddRatio'):v('fpDmgAddRatio')
          const rates=[v('fpDmgReduceRatio')+offset,add,offset].map(delta=>baseBonus+delta)
          say('撕咬每层按 1、2、3 号位分别修正攻击 '+rates.map(p).join(' / '))
          if(pos!=null)perLayer(r.bite,rates[pos],'当前站位攻击修正')
          break
        }
        case 4023:
          event('support');check()
          hit(chance(v('fpCounterChance')),1,true)
          if(up)say('强化协助另有电锯概率分支')
          break
        case 4025:{
          need(r.bite,v('fpThCnt'),'撕咬')
          if(up)say('第二次机会需 '+v('fpSecondThCnt')+' 层')
          hit(up&&r.bite>=v('fpSecondThCnt')?2:1);break
        }
        case 4026:{
          const n=(c.break??0)+(c.direct??0)
          const amount=Math.min(v('fpMaxReductionCap'),n*v('fpMaxRedMaxRatio'))
          say('破招或直伤每次降连携上限 '+p(v('fpMaxRedMaxRatio'))+'，累计 '+p(amount))
          values.resource+=amount;break
        }
        case 4027:
          check();hit(chance(v('fpCounterChance')))
          if(cmp?.rank===2)say('强化直伤分支')
          break
        case 4032:
          event('enemyGuardBreak');check()
          hit(1,1+(up&&ctx.enemyHpRatio<=v('fpThRatio')?v('fpDmgAddRatio'):0))
          if(up)say('敌方同接 ≤ '+p(v('fpThRatio'))+' 时增伤 '+p(v('fpDmgAddRatio')))
          break
        case 4036:
          say('每次获得 '+v('fpGainCnt')+' 层撕咬，2 号位加攻修正已计入鲨意')
          stack(4002,v('fpGainCnt')-get(4021,'fpGainCnt'));break
        case 4040:strategy(true,['破招']);test(mates>0);say('队友破招时');stack(4002,get(has(4036)?4036:4021,'fpGainCnt'));break

        // 扇宝
        case 5001:{
          const step=v('EvadePerStack'),init=get(5006,'InitialTokenAdd')
          const delta=stopForce?0:clamp(every(c.dodge??0,step)*v('TokenGain'),Math.max(0,cap(5001)-init))
          exact('每 '+step+' 次闪避获 '+v('TokenGain')+' 内劲，累计新增 '+delta+' 层')
          stat(1,delta*token(5001,'格挡'));break
        }
        case 5003:{
          const cost=Math.max(0,v('TokenUse'))
          need(r.force,cost,'内劲')
          const q=chance(v('RandRate'))
          say('架势减伤 '+p(v('DamageDown'))+'，最多 '+v('MaxHurt')+' 次'+(up?'，2 号位可援护':''))
          values.survival+=q*v('DamageDown');break
        }
        case 5005:need(r.forceSpent,v('TokenUseCost'),'累计消耗内劲');hit();if(up)say('附加格挡参数 '+v('fpGainAmount'));break
        case 5006:
          exact('初始内劲 '+v('InitialTokenAdd')+' 层，消耗修正 '+v('TokenDelta'))
          stat(1,clamp(v('InitialTokenAdd'),cap(5001))*token(5001,'格挡'));break
        case 5007:test(r.stance,'格挡架势');hit();if(up&&!stopForce)stack(5001,v('TokenAdd'));break
        case 5013:
          event('enemyGuardBreak');position()
          if(up)say('消耗全部内劲')
          else need(r.force,Math.max(0,v('TokenUse')+get(5006,'TokenDelta')),'内劲')
          say('每场 '+v('nBattleTriggerLimitCnt')+' 次');hit();break
        case 5016:test(!stopForce);say('退出格挡架势');stack(5001,v('ExitTokenAdd'));break
        case 5020:strategy(true,['格挡']);say('停止获得内劲');values.utility+=chance(v('ExtraAoyiRate'));break
        case 5021:{
          const n=skipThrow?0:clamp((c.support??1)*v('TokenGain'),cap(5002))
          say('协助累计拳势 '+n+' 层，全队')
          stat(0,n*token(5002,'破招'));break
        }
        case 5023:
          event('support');need(r.fist,v('ChargeNeed'),'拳势')
          hit(1,1,true)
          if(up)say('敌方 2 号位抗压 ≥ '+v('HpPct')+'% 时溅射 '+v('SplashPct')+'%')
          break
        case 5025:{
          const threshold=clamp((r.fist??1)*v('HpPctPerToken')/100)
          special('每层拳势提高换人门槛 '+v('HpPctPerToken')+'%，触发后停止获得拳势')
          if(skipThrow)say('策略直接触发，收益在策略条目结算')
          else if(ctx.enemyCount===1){say('单人额外伤害参数 '+v('fpSoloDmgBonus'));hit()}
          else{
            test(r.fist==null||ctx.enemySecondRatio==null?null:ctx.enemySecondRatio<=threshold,'敌方 2 号位抗压')
            values.utility+=threshold
          }
          break
        }
        case 5026:
          say('强制换人后降低敌方连携获取 '+p(v('ManaGetDown')))
          values.utility+=v('ManaGetDown');break
        case 5027:
          position();say('首次受击减伤 '+p(v('DamageDown'))+(up?'，结束换位':''))
          values.survival+=v('DamageDown');break
        case 5033:hit();if(up){say('命中降低攻击 '+p(v('fpDmgReduceRatio')));values.survival+=v('fpDmgReduceRatio')}break
        case 5036:exact('首次登场增伤 '+p(v('fpDmgAdd')));values.output+=v('fpDmgAdd');break
        case 5040:
          strategy(false);position();special('直接触发霸王摔投，停止获取拳势')
          if(has(5025))values.utility+=1-clamp((r.fist??0)*get(5025,'HpPctPerToken')/100)
          break

        // 恬豆
        case 6001:{
          const n=clamp((c.supportHit??1)*v('nGainCnt'),cap(6001))
          event('support');say('按追击协助命中获得 '+n+' 宇宙，全队')
          stat(3,n*token(6001,'闪避'));break
        }
        case 6003:event('support');check();hit();if(up)stack(6001,v('nGainCnt'));break
        case 6005:
          event('support');need(r.cosmos,v('fpThCnt'),'宇宙')
          say('耗尽宇宙，每场一次'+(up?'，免连携档 '+v('fpExtraThCnt')+' 层':''))
          hit()
          if(up&&r.cosmos>=v('fpExtraThCnt'))values.resource+=1
          break
        case 6006:case 6016:
          say('按消耗 '+(r.cosmosSpent??1)+' 宇宙')
          stat(k===6006?0:2,(r.cosmosSpent??1)*get(6005,k===6006?'fpBreakGainCnt':'fpCritGainCnt'));break
        case 6007:
          event('support')
          if(up&&c.supportCrit)say('会心独立分支')
          else check()
          hit();break
        case 6017:event('enemyGuardBreak');check();hit(1,up?1+v('fpDmgAddRatio'):1);break
        case 6020:strategy(true,['破招']);perLayer(r.cosmos,token(6001,'连携获取比例',1),'连携获取','resource');break
        case 6021:
          position();say('登场获 '+v('nGainCnt')+' 豆蔻')
          stat(3,clamp(v('nGainCnt'),cap(6002))*v('fpGainPerCnt'));break
        case 6023:
          need(r.dodgeStreak,v('fpThCnt'),'连续闪避');test(mates>0)
          special('退至 3 号位并呼叫队友');break
        case 6025:{
          const n=clamp(r.bud??0,cap(6002))
          say('基础回复 '+p(v('fpBaseHealRatio'))+'，每层豆蔻额外 '+p(v('fpSelfHealPerRatio')))
          heal(v('fpBaseHealRatio')+n*v('fpSelfHealPerRatio'))
          if(up)say('同接回复分支未核对，不计分')
          break
        }
        case 6026:{
          const extra=every(100*(lostRatio??0),v('fpGuardLossStepPct'))*v('fpDodgePerStep')
          say('每损失 '+v('fpGuardLossStepPct')+'% 抗压每层额外闪避 +'+v('fpDodgePerStep'))
          stat(3,extra*(r.bud??1));break
        }
        case 6027:case 6033:{
          const support=k===6027
          need(r.bud,v(support?'nThCnt':'fpThCnt'),'豆蔻')
          if(support)special('更替协助强化概率待核，仅检查条件')
          else hit(chance(v('fpTriggerChance')))
          if(up)say((support?'抗压':'同接')+'实际伤害转回复 '+p(v('fpDmgHealRatio')))
          break
        }
        case 6036:say('从 1 号位退场');stack(6002,v('nExitGainCnt'));break
        case 6040:
          strategy(true);test(mates>0)
          special('开局奥义改为属性提升。旧图另有闪避策略限制，触发时机待核')
          if(ready)test(null)
          break

        // 雫るる
        case 7001:case 7006:{
          const ratio=get(7001,k===7001?'fpDmgTransferRatio':'fpDmgTransferUpRat')
          const mult=get(7001,k===7001?'fpDmgMultiplier':'fpDmgTransferUpMul')
          position(false)
          say('主战分担 '+p(ratio)+'，本人承受原伤害的 '+p(ratio*mult))
          if(k===7006||!has(7006)){
            values.utility+=ratio
            values.survival-=ratio*(mult-1)
          }
          break
        }
        case 7003:{
          event('support')
          const q=chance(v('fpDashChance')),strong=up&&cmp?.pass
          hit(q,1,true)
          const rec=v(strong?'fpGuardRecUpRatio':'fpGuardRecRatio'),extra=v(strong?'fpDashDmgUpRatio':'fpDmgAddRatio')
          say('牙仙在场回复 '+p(rec)+'，离场附伤 '+p(extra))
          if(r.fairy!=null&&!r.fairy)values.output+=q*extra
          if(r.fairy)healRequest+=q*rec
          break
        }
        case 7005:
          hit();say('首次耗尽抗压，伤害转回复 '+p(v('fpHealDamageRatio'))+'，停止分担')
          if(up)say('另附最大抗压 '+p(v('fpDmgAddRatio'))+' 伤害')
          break
        case 7007:{
          const q=chance(v('fpFollowupChance'));hit(q)
          say('命中回复 '+p(v('fpGuardRecRatio'))+'，对象随牙仙状态改变')
          if(up&&cmp?.pass&&r.fairy)values.output+=q*v('fpDmgAddRatio')
          break
        }
        case 7013:
          test(r.fairy==null?null:!r.fairy,'牙仙离场')
          say('命中已破防目标，每场 '+v('nTriggerLimit')+' 次')
          hit(chance(v(up&&cmp?.pass?'fpExtraTriggerRate':'fpFollowupChance')));break
        case 7016:{
          position(false);test(r.fairy,'牙仙在场')
          const q=chance(v('fpFollowupChance'));hit(q);heal(v('fpGuardRecRatio'),q);break
        }
        case 7020:{
          position(false)
          const j=synergy.types.indexOf(won||lost||ctx.strategy)
          say('向 1 号位转移对应属性 '+p(v('fpAttrTransferRat')))
          if(j>=0){
            const extra=a[j]*v('fpAttrTransferRat')
            say('附加 '+fmt(extra));values.utility+=extra/Math.max(100,team[lead]?.[j]??500)
          }
          break
        }
        case 7021:
          say('登场获得 '+v('fpGainCnt')+' 刃魂')
          perLayer(r.soul??v('fpGainCnt'),v('fpDmgPerSoulRatio'),'增伤');break
        case 7023:
          event('dodge');need(r.soul,v('fpThCnt'),'刃魂')
          hit(chance(v(up&&r.soul>=v('fpSoulCounterUpTh')?'fpExtraTriggerRate':'fpSoulCtrChance')));break
        case 7025:
          say('行动耗尽时刃魂翻倍，上限 '+cap(7001))
          if(r.soul!=null)stack(7001,Math.min(r.soul,cap(7001)-r.soul))
          if(up){say('末回合保底');ap(v('fpMinApGain'))}
          break
        case 7026:say('每次会心或闪避');stack(7001,v('fpGainCnt'));break
        case 7027:need(r.soul,v('fpSoulAtkThCnt'),'奥义后刃魂');hit();if(up)say('必定会心');break
        case 7032:
          say('按 '+(r.soul??1)+' 刃魂')
          stat(2,(r.soul??1)*get(7021,'fpSoulCritPerCnt'))
          stat(3,(r.soul??1)*get(7021,'fpSoulDodgePerCnt'));break
        case 7033:
          position();need(r.soul,v('fpSoulComboThCnt'),'刃魂')
          hit(1,up&&r.soul>=v('fpSoulAtkGainTh')?1+v('fpAtkGainMul'):1)
          say('每场 '+v('nTriggerLimit')+' 次');break
        case 7040:strategy(true,['会心']);special('奥义行动值恢复提前，末回合不重复获得');break

        // 东爱璃
        case 8001:{
          const n=clamp(v('nHolyClothInitCnt'),cap(8001)),cost=v('fpHolyClothUseCnt')
          exact('登场圣衣 '+n+' 层，基础减伤 '+p(v('fpDmgReduceRatio'))+'，每次有效受击消耗 '+cost+' 层')
          if(!has(8006)&&n&&r.cloth!==0)values.survival+=v('fpDmgReduceRatio')
          break
        }
        case 8005:
          need(r.clothSpent,v('fpHolyClothCostTh'),'累计消耗圣衣')
          say('每场 '+v('nBattleTriggerLimit')+' 次')
          hit();break
        case 8006:
          exact('圣衣减伤改为 '+p(v('fpDmgReduceRatio')))
          if(r.cloth!==0)values.survival+=v('fpDmgReduceRatio')
          break
        case 8007:
          strategy(false);hit();stack(8001,v(up&&cmp?.pass?'fpExtraGainCnt':'fpGainCnt'));break
        case 8013:{
          const limit=v('fpHolyClothExtraTh')
          test(r.cloth==null?null:r.cloth<limit,'圣衣少于 '+limit+' 层')
          const q=chance(v(up&&cmp?.pass?'fpExtraTriggerRate':'fpExtraGainChance'))
          stack(8001,q*v('nGainCnt'));break
        }
        case 8016:test(r.cloth==null?null:r.cloth===0,'圣衣耗尽');event('block');stack(8001,v('nGainCnt'));break
        case 8020:strategy(true,['格挡']);perLayer(r.clothSpent,v('fpAtkAddAmount'),'消耗圣衣加攻');break
        case 8021:{
          const q=chance(v('fpTriggerChance'))
          const n=q*v('fpGainCnt')
          say('受伤期望获得 '+fmt(n)+' 闪耀')
          perLayer(r.shine??n,token(8002,'减伤'),'主战减伤','survival');break
        }
        case 8023:{
          const q=chance(v('fpTriggerChance'))
          say('每层闪耀援护回复 '+p(v('fpBaseHealRatio'))+'，上限 '+p(v('fpMaxHealRatio')))
          if(r.shine!=null)values.survival+=q*Math.min(v('fpMaxHealRatio'),r.shine*v('fpBaseHealRatio'))
          if(up)say('额外强化队友增伤')
          break
        }
        case 8025:
          test(mates>0);need(r.shine,v('fpThCnt'),'队伍闪耀')
          say('队友奥义时，每场最多 '+v('fpExtraAtkLimitCnt')+' 次')
          hit(chance(v('fpTriggerChance'))*Math.min(v('fpExtraAtkLimitCnt'),ctx.allyUltimates??1));break
        case 8026:
          perLayer(r.shine,token(8002,'减伤',cmp.rank)-token(8002,'减伤'),'额外减伤','survival');break
        case 8027:need(r.shine,v('fpThCnt'),'闪耀');hit();break
        case 8033:special('释放技能后退场');chance(up&&won==='会心'?1:v('fpExitChance'));break
        case 8036:perLayer(r.shine,v('fpCritDmgAddRatio')*cmp.rank,'额外增伤');break
        case 8040:need(r.losses,v('fpQteFailTargetCnt'),'累计失利');special('回合开始时增加闪耀，层数算法待核，上限 '+cap(8002));break

        // 永雏塔菲。两种风格的技能编号均不同于成长节点尾号。
        case 9031:
          exact('闪避归零，菲柱喵格挡 +'+v('nPillarBlock')+'，玉玉喵 '+v('nGloomBlock')+
            (t.cat?'（已计入所选状态）':'（未指定状态，暂不调整格挡）'))
          break
        case 9033:
          need(c.block,v('nThCnt'),'本回合格挡')
          say('行动耗尽时触发，限 '+v('nTriggerLimit')+' 次')
          hit();if(up)heal(v('fpGuardHealRatio'));break
        case 9035:
          need(r.pillarTurns,v('costCharge'),'菲柱喵行动结束次数')
          hit()
          if(up)say('另附当前抗压的 '+p(v('fpDmgTransferRatio'))+' 伤害')
          break
        case 9036:
          event('block');perLayer(c.block,v('fpGuardAddMaxRatio'),'格挡增加抗压上限','survival');break
        case 9037:{
          const threshold=v('nTriggerCnt'),block=up&&r.streak>0
          const q=block?Math.min(v('fpBlockChanceCap'),v('RandCur')+(r.streak-1)*v('fpCounterChance')):0
          say('连续命中 '+threshold+' 次'+(up?' 或连续格挡概率触发':''))
          if(block&&!(r.hitStreak>=threshold))heal(v('fpGuardHealRatio'),chance(q))
          else {need(r.hitStreak,threshold,'连击');heal(v('fpGuardHealRatio'))}
          break
        }
        case 9043:special('我方无行动值时有机会援护格挡'+(up?'并直伤反击':'')+'，概率待核');break
        case 9046:
          need(lostRatio,1-v('fpThRatio'),'首次抗压损失比例')
          say('减伤 '+p(v('fpDmgReduceRatio'))+'，限 '+v('nTriggerCnt')+' 次受击')
          if(v('nTriggerCnt')>0)values.survival+=v('fpDmgReduceRatio')
          break
        case 9050:
          test(won||lost||ctx.strategy?(won||lost||ctx.strategy)==='闪避':null)
          special('以格挡 '+fmt(a[1])+' 替代闪避对抗')
          values.utility+=scaled((a[1]-a[3])/Math.max(100,enemy[3]));break
        case 9011:
          exact('闪避归零，连携上限 '+fmt(100+v('fpMaxAddAmount'))+'%，开场封印')
          // 上限的负担单独归一化，避免截断时抹掉破防带来的回复。
          values.resource-=scaled(v('fpMaxAddAmount')/100)
          breakMana('我方',r.allyBreaks,v('nAllyBreakMana'))
          break
        case 9013:
          need(r.spent,v('fpAPReqCnt'),'当回合实耗行动值')
          hit(r.spent==null?1:every(consumed,v('fpAPReqCnt')))
          if(up)ap(v('fpGainCnt'))
          break
        case 9015:
          say('连携解除封印，攻击 +'+p(v('fpAtkAddStkRatio'))+'，最大抗压 +'+p(v('fpBaseHealRatio')))
          values.output+=v('fpAtkAddStkRatio')
          values.survival+=v('fpBaseHealRatio')
          ap(v('fpGainCnt'));break
        case 9016:special('攻击后保留出手权');break
        case 9017:{
          const q=chance(v('fpEnemyCtrChance'));hit(q)
          if(up){say('反击后无敌');values.utility+=q}
          break
        }
        case 9023:{
          const q=v('fpEnemyFUpChance')
          hit(chance(up?Math.min(v('fpFollowupChanceCap'),q+consumed*v('fpFollowupChance')):q))
          break
        }
        case 9026:
          test(has(9011))
          say('连携上限保持 '+fmt(100+get(9011,'fpMaxAddAmount'))+'%')
          breakMana('敌方',r.enemyBreaks,v('nEnemyBreakMana'));break
        case 9030:strategy(true,['破招']);say('连携回复 '+p(v('fpGainRatio')));values.resource+=v('fpGainRatio');break

        // 折原露露
        case 10001:{
          const n=clamp(v('nInitCnt'),cap(10001))
          exact('初始 '+n+' 饥饿，会心转移 '+v('nTransCnt')+' 层')
          stat(2,n*token(10001,'会心',Number(has(10005)&&byCode.get(10005).level>1)));break
        }
        case 10003:{
          event('support')
          const q=chance(v('fpProb'))
          hit(q,1,true);stack(10001,q*v('nTokenAdd'))
          if(up)say('协助会心另追加攻击并留场')
          break
        }
        case 10005:{
          const threshold=eatAsHit&&v('fpTacticThresholdDiv')>0?Math.ceil(v('nEatTh')/v('fpTacticThresholdDiv')):v('nEatTh')
          position()
          need(r.hunger,threshold,'敌方在场角色饥饿')
          if(eatAsHit){special('策略替换为消耗饥饿直接攻击');hit();break}
          event('attack')
          const q=chance(v('fpEatChance'))
          special('本人行动时追击吞吃敌方，每场限 '+v('nEatLimit')+' 次，单人改为额外伤害')
          if(up)say('每层回收加攻 '+p(v('fpAtkAddStkRatio'))+'，会心、格挡 +'+v('fpGainPerCnt'))
          test(v('nEatLimit')>(r.eatenEnemy??0),'剩余吞吃次数')
          // 对方人数未知时，无法在单人伤害和多人控制间选取一项计分。
          const enemies=r.enemyCount??ctx.enemyCount
          if(enemies===1){say('仅余一人，按额外伤害机会试算');hit(q)}
          else if(enemies>1){say('敌方剩余 '+enemies+' 人，按吞吃控制试算');values.utility+=q/enemies}
          else say('敌方人数未知，暂不计分')
          break
        }
        case 10006:{
          const q=chance(v('fpProb'));heal(v('fpGuardHeal'),q);stack(10001,q*v('nTokenAdd'));break
        }
        case 10007:
          test(r.eatenEnemy,'已吞吃敌人');say(up?'敌方单次格挡或闪避':'敌方单次格挡')
          hit(chance(v('fpProb')));break
        case 10012:
          if(!up)test(r.eatenEnemy==null?null:!r.eatenEnemy,'未吞吃敌人')
          say('首次耗尽抗压时');hit();heal(v('fpGuardRatio'));break
        case 10016:say('被会心时转移饥饿 '+v('nTransCnt')+' 层');values.resource+=v('nTransCnt')/cap(10001);break
        case 10020:{
          strategy(false,['会心']);position()
          const div=get(10005,'fpTacticThresholdDiv')
          special('奥义改为直伤'+(div>0?'，饥饿门槛约 '+Math.ceil(get(10005,'nEatTh')/div):''))
          break
        }
        case 10021:{
          const n=clamp((c.support??1)*v('nGainCnt'),cap(10002))
          say('协助累计获得义气 '+n+' 层');stat(0,n*v('fpGainPerCnt'));break
        }
        case 10023:{
          test(mates>0)
          const limit=Math.max(0,v('nGainStackCap')),rate=v('fpGainRatio')
          const stacks=clamp(r.eatenAllies??1,limit)
          let q=1
          // 已填次数表示实际成功吞吃，不再按单次机会乘一次概率。
          if(r.eatenAllies==null){
            if(up&&r.allyBroken){say('队友破防分支');q=chance(v('fpProb'))}
            else {event('support');check()}
            if(has(10040)&&lost==='破招'){special('本轮吞吃改为恢复抗压');break}
            say('按一次吞吃机会试算')
          }
          say('吞吃队友后攻击力、最大抗压及全部对抗属性每层 +'+p(rate)+'，最多 '+limit+' 层')
          say(fmt(stacks)+' 层合计 +'+p(stacks*rate))
          values.output+=stacks*rate*q
          values.survival+=stacks*rate*q
          break
        }
        case 10025:
          test(mates>0);need(r.eatenAllies,2,'累计吞吃队友')
          say('每场最多 '+v('fpUseCnt')+' 次，伤害分段待核')
          hit(Math.min(v('fpUseCnt'),Math.max(0,(r.eatenAllies??2)-1)));break
        case 10033:
          test(mates>0);perLayer(r.loyaltySum,get(10023,'fpHealPerCnt'),'双方义气回复队友抗压','survival');break
        case 10027:
          test(mates>0);test(r.carrying,'已吞吃队友')
          test(lostRatio==null?null:lostRatio===1,'自身抗压为 0')
          special('吐出队友释放反击，随后该队友登场'+(up?'，自身回复其剩余抗压的 '+p(v('fpAllyGuardHealRatio')):''))
          hit()
          if(up&&r.allyRemaining!=null&&pressure>0)healRequest+=r.allyRemaining*v('fpAllyGuardHealRatio')/pressure
          break
        case 10026:
          test(mates>0);special('吐出队友时复制义气')
          if(r.loyalty!=null)stack(10002,r.loyalty)
          break
        case 10036:test(mates>0);need(r.eatenAllies,v('IntTriggerCnt'),'累计吞吃队友');hit();break
        case 10040:
          strategy(false,['破招']);test(mates>0)
          test(has(10023)&&synergy.gate(byCode.get(10023),ctx,i)?.pass,'协助吞吃前置')
          say('吞吃改为恢复');heal(v('fpStrategyHeal'));break

        // 雪糕
        case 11021:
          // 效果图 990011021 的 3、4 号节点写入 110 会心，5、6 号写入 116 破招。
          say('后排自身扣减破招 '+p(v('fpCritRat1'))+'、会心 '+p(v('fpFocusRat1')))
          if(back&&lead>=0){
            const transfer=a[0]*v('fpCritRat2')+a[2]*v('fpFocusRat2')
            say('援助主战两项合计 '+fmt(transfer))
            values.utility+=scaled(transfer/Math.max(100,team[lead][0]+team[lead][2]))
          }
          say('己方破招会心落黑，敌方格挡闪避落白');break
        case 11023:{
          position(false)
          const q=chance(v('fpChRat5'));values.utility+=q
          stack(11003,q*v('nCnt6'));break
        }
        case 11025:{
          need(r.blackStone,v('fpThCnt3'),'黑子',true)
          const rate=v('fpAoyiRate'),extra=v('fpDmgPerBlack')
          say('消耗落子，单段 '+p(rate)+'，额外黑子参数 '+p(extra)+'，附伤分支待核')
          if(up&&r.blackStone!=null&&r.whiteStone!=null)
            say('旧图按黑子多于白子的差值试算附伤 '+p(extra*Math.max(0,r.blackStone-r.whiteStone))+'，不计分')
          values.output+=scaled(rate/5);break
        }
        case 11026:case 11027:case 11033:{
          const diff=r.blackStone==null||r.whiteStone==null?null:r.blackStone-r.whiteStone
          need(diff,k===11033?v('fpThCnt4'):0,'黑白子差',k!==11027)
          if(k===11026)perLayer(diff,v('fpAtkRat3'),'多余黑子增伤')
          if(k===11027)hit(chance(v('fpChRat6')))
          if(k===11033){say('首次连击'+(up?'，额外倍率参数 '+p(v('fpDmgAddRatio')):''));hit()}
          break
        }
        case 11036:
          special('每颗额外黑子命中清除 '+v('fpClearNum')+' 个随机增益')
          if(r.extraHits!=null&&r.enemyBuffs>0)values.utility+=clamp(r.extraHits*v('fpClearNum')/r.enemyBuffs)
          break
        case 11040:
          strategy(true,['格挡','会心']);say('至多转换 '+v('fpThCnt4')+' 白子为黑子')
          if(r.whiteStone!=null)stack(11003,Math.min(r.whiteStone,v('fpThCnt4')))
          break
        case 11001:
          position()
          say('每实耗 1 行动值，己方免费落白 '+p(v('fpChRat1'))+'，敌方免费落黑 '+p(v('fpChRat2')))
          values.output+=clamp((r.spent??1)*v('fpChRat1')*v('nCnt1'),cap(11002))*token(11002,'后排增伤')
          values.survival+=clamp((r.enemySpent??1)*v('fpChRat2')*v('nCnt2'),cap(11001))*token(11001,'减伤')
          break
        case 11003:case 11007:{
          if(k===11003)position()
          else event('dodge')
          const q=chance(v(k===11003?'fpChRat3':'fpChRat4'))
          const cost=has(11020)&&['闪避','格挡'].includes(lost)?0:has(11016)?get(11016,'fpThCntGrd1'):v(k===11003?'fpThCntGrd1':'fpThCntGrd2')
          hit(q);say('落子消耗抗压 '+p(cost));values.survival-=q*cost;break
        }
        case 11005:
          position();test(mates>0)
          say('前排保留 '+p(v('fpDmg1'))+' 伤害，退场结算')
          perLayer(r.stones,v('fpGrdRat1'),'落子回复队友抗压','survival')
          values.utility+=1-v('fpDmg1');break
        case 11006:
          perLayer(r.whiteStone,v('fpAtkRat1'),'白子增伤')
          perLayer(r.blackStone,v('fpDefRat1'),'黑子减伤','survival');break
        case 11013:need(r.stones,v('fpThCnt2'),'首次累计落子');hit();if(up)say('强化参数 '+p(v('lvupdmg')));break
        case 11016:exact('落子抗压消耗降至 '+p(v('fpThCntGrd1'))+'，随落子结算');break
        case 11020:strategy(false,['闪避','格挡']);special('本回合改落黑子，免抗压消耗');break

        // 早稻叽
        case 12021:{
          event('support')
          const n=clamp((c.supportHit??1)*v('nTokenAddTarget'),cap(9005))
          say('命中施加 '+n+' 睡意，目标伤害 '+p(n*token(9005,'伤害倍率加成')))
          values.survival-=n*token(9005,'伤害倍率加成');break
        }
        case 12023:{
          event('support')
          let prob=up?v('fpBaseFollowupChance'):v('fpRat')
          if(up)for(const j of [1,2,3])if(ctx.enemyGuardRatio<=v('fpGridEnemyRat'+j))prob=v('fpRat'+j)
          hit(chance(prob),1,true)
          say('命中施加睡意'+(up?'，敌方抗压越低概率越高':''));break
        }
        case 12025:{
          if(!up)position()
          if(has(12040))test((won||lost||ctx.strategy)==='破招','破招策略回合')
          const ratio=clamp(v('fpZhanShaBasicRat')+(r.sleep??0)*(get(12026,'fpExecutePerStackRatio')+get(12036,'fExecutePerStackRatio')))
          const cost=v('fpHpCostSelfRat')
          special((has(12040)?'破招策略回合末':'第 '+v('fTriggerRoundCnt')+' 回合末')+'，斩杀线 '+p(ratio)+'，扣当前同接 '+p(cost))
          if(ctx.enemyHpRatio!=null&&ctx.enemyHpRatio<=ratio)say('满足斩杀线')
          else hit()
          values.utility+=ratio
          values.survival-=cost;break
        }
        case 12026:case 12036:
          say('每层睡意使奥义斩杀线提高 '+p(v(k===12026?'fpExecutePerStackRatio':'fExecutePerStackRatio'))+'，已计入奥义')
          break
        case 12027:{
          const q=chance(v('fpAssistChance'))
          const n=clamp((r.sleep??0)+v('nTokenAddTarget'),cap(9005))
          say('每场一次，按 '+n+' 层睡意援护'+(up?'，同时作用于 2 号位':''))
          heal(n*v('fpGridAddSelfRat'),q);break
        }
        case 12032:
          position();test(mates>0)
          special('破防后退场，2、3 号位回复 '+p(v('fpGridRecoverRat1'))+'、'+p(v('fpGridRecoverRat2')))
          values.survival+=v('fpGridRecoverRat1')+(mates>1?v('fpGridRecoverRat2'):0)
          if(up)stack(9005,v('nTokenAddTarget'))
          break
        case 12040:
          test((won||lost||ctx.strategy)==='破招')
          special('奥义改为破招策略回合末释放');break
        case 12001:{
          const n=clamp(r.demon??v('nCntToken'),cap(9004))
          say('开场扣抗压 '+p(v('fpGrdSelfRat'))+'，每次命中按 '+n+' 层恢复')
          values.survival-=v('fpGrdSelfRat')
          heal(n*v('fpGrdSelfMul'),c.hit??1);break
        }
        case 12003:{
          event('crit');position()
          need(lostRatio,1-v('fpGrdSelfRat1'),'损失抗压比例')
          const q=chance(v('fpAtkSelfChRat'));hit(q);stack(9004,q*v('nCntToken'))
          if(up)say('下一次追击增伤 '+p(v('fpDmgAddSelfRat')))
          break
        }
        case 12005:
          position()
          test(ctx.hpRatio==null?null:ctx.hpRatio<=v('fpHpSelfRat'),'队伍同接首次 ≤ '+p(v('fpHpSelfRat'))+' ')
          hit()
          if(up)perLayer(r.demon,v('fpCritSelfRat'),'消耗恶魔增加奥义破招')
          break
        case 12006:check();say('恶魔获取 ×'+v('nGreedStackMul'));values.resource+=scaled(v('nGreedStackMul')-1);break
        case 12007:
          need(lostRatio,1-v('fpGrdSelfRat'),'损失抗压比例')
          hit();stack(9004,v('nCntToken'));if(up)say('追击破招 +'+v('nCritAddSelf'))
          break
        case 12012:
          need(r.guardSpentRatio,v('fGuardLossTriggerRatio'),'累计消耗抗压比例')
          hit();if(up)stack(9004,v('nCntToken'));break
        case 12016:
          special('按奥义实际破招伤害增伤和回复，结算比例待核');break
        case 12020:
          strategy(false,['会心']);say('每层恶魔回复 '+p(v('fpGridAddSelfRat')))
          if(r.demon!=null)heal(r.demon*v('fpGridAddSelfRat'));break

        // 白神遥
        case 13001:{
          const min=Math.min(v('Token1'),v('Token2')),max=Math.max(v('Token1'),v('Token2'))
          say('出手获得 '+min+' 或 '+max+' 层，按转化前计算')
          if(!r.converted&&(!r.aura||has(13006)))perLayer(r.luck??clamp(min*(c.attack??1),cap(13001)),v('CrushAdd'),'全队增伤')
          else say('增伤已暂停')
          break
        }
        case 13003:
          test(mates>0);need(r.misses,v('MissCount'),'本人累计未命中')
          hit(chance(v('Prob')));if(up)say('另有清除特殊资源机会');break
        case 13005:
          need(r.luck,v('TokenUse'),'豹击率');hit()
          say('驻场时双方专属状态增益无效'+(up?'，释放后重设 '+v('nTokenAfterCast')+' 层':''));break
        case 13006:special('光环内保留豹击率收益');break
        case 13007:{
          test(mates>0);need(r.guardSpentRatio??lostRatio,v('GuardPct'),'累计损失抗压比例')
          const q=chance(v('Prob'));values.utility+=q
          if(up){
            say('转化后每层减伤 '+p(v('fpLeopardReduction')))
            if(r.converted)values.survival+=v('fpLeopardReduction')*(r.luck??0)
          }
          break
        }
        case 13013:
          event('enemyGuardBreak')
          if(!up)test(r.broken==null?null:!r.broken,'自身未破防')
          say('敌方首次破防');hit();break
        case 13016:{
          test(mates>0)
          const q=chance(v('Prob'))
          say('后台各回复连携 '+p(v('ManaGet')))
          values.resource+=mates*q*v('ManaGet');break
        }
        case 13020:strategy(true,['格挡']);special('双方本回合暂停连携获取及消耗');break
        case 13021:
          say('破招或会心各获得 '+v('fpGainCnt')+' 层')
          perLayer(r.revenge??clamp(((c.break??0)+(c.crit??0))*v('fpGainCnt'),cap(13002)),token(13002,'伤害倍率加成'),'本人增伤')
          if(v('fpRatio')!==token(13002,'伤害倍率加成'))say('成长参数 '+p(v('fpRatio'))+' 与状态表不同，按状态表试算')
          break
        case 13023:{
          const q=chance(v('fpProb')),ratio=v('fpStealRatio')
          hit(q,1,true)
          say('按参数'+(blast?'引爆':'夺取')+' '+p(ratio)+' 豹复心'+(up?'，升级版与说明有差异，待核':''))
          if(!blast&&r.enemyRevenge!=null)stack(13002,q*Math.floor(r.enemyRevenge*ratio))
          break
        }
        case 13025:
          need(r.revenge,v('fpThCnt'),'自身豹复心')
          if(up)say('第二档需 '+v('fpExtraThCnt')+' 层')
          hit(up&&r.revenge>=v('fpExtraThCnt')?2:1);break
        case 13026:exact('开场获得 '+v('nCnt')+' 豹复心');stack(13002,v('nCnt'));break
        case 13027:
          need(r.frontRevenge,v('fpThCnt'),'1 号位豹复心')
          hit();if(up)say('转移 '+p(v('fpTransferUpRatio'))+' 层数，向下取整');break
        case 13033:{
          const ratio=v('fpGuardThPercent')/100
          test(ctx.frontGuardRatio==null?null:ctx.frontGuardRatio<=ratio,'1 号位抗压 ≤ '+p(ratio)+' ')
          values.utility+=chance(v('fpProb'));if(up)say('转移全部豹复心')
          break
        }
        case 13036:say('登场援护时');stack(13002,v('fpGainCnt'));break
        case 13040:
          strategy(true,['破招','会心'])
          special('夺取改为引爆，单层伤害换算待核')
          break

        // 宣小纸
        case 18001:{
          const n=clamp(has(18016)?get(18016,'fpGainCnt'):v('fpGainCnt'),cap(18001))
          const cost=v('nCostCnt'),each=token(18001,'格挡')
          const left=clamp(r.paper??n-(c.paperLoss??0)*cost,cap(18001))
          exact('首次 '+n+' 层，每次扣 '+cost+' 层，现有 '+left+' 层')
          stat(1,left*each)
          if(cost>0&&each>0&&enemy){
            const limit=Math.ceil(left/cost)
            const advantage=a[1]>enemy[0]?'耗尽仍高于敌方破招':
              '格挡高于敌方破招可维持 '+clamp(Math.ceil((a[1]+left*each-enemy[0])/(each*cost)),limit)+' 次扣层前判定'
            say(advantage)
          }
          break
        }
        case 18003:{
          test(mates>0);test(lostRatio==null?null:1-lostRatio>=v('fpFullGuardRatio'),'自身满抗压')
          const q=chance(v('fpCounterChance'));values.utility+=q
          if(up&&!(won==='格挡'&&has(18020))){
            say('回复队友 '+p(v('fpBaseHealRatio')));values.survival+=q*v('fpBaseHealRatio')
          }
          break
        }
        case 18005:{
          const win=won==='格挡'&&has(18020)
          const cost=win?get(18020,'nUltimateCost'):v('costCharge')
          need(r.paperSpent,cost,'已消耗真纸棒')
          hit(r.paperSpent==null?1:every(r.paperSpent,cost))
          if(!win){say(up?'全队':'本人');heal(v('fpBaseHealRatio'))}
          break
        }
        case 18006:
          event('support');stack(18001,v('nGainCnt'))
          if(!(won==='格挡'&&has(18020)))heal(v('fpBaseHealRatio'))
          break
        case 18007:
          test(r.paper==null?null:r.paper===0,'真纸棒耗尽')
          hit();say('反击后退场')
          if(up&&!(won==='格挡'&&has(18020)))heal(v('fpBaseHealRatio'));break
        case 18013:
          if(up&&mates&&r.allyBlocks>=v('nTriggerCnt'))say('队友格挡分支')
          else {need(r.streak,v('nTriggerCnt'),'本人连续格挡');stack(18001,v('nGainCnt'))}
          hit();break
        case 18016:exact('首次登场改为 '+v('fpGainCnt')+' 层，已计入纸历');break
        case 18020:strategy(true,['格挡']);special('奥义消耗改为 '+v('nUltimateCost')+' 层，技能停止回复抗压');break
        case 18021:
          say('我方首次破防获得 '+v('nGainCnt')+' 信条')
          stat(2,clamp(v('nGainCnt'),cap(18002))*token(18002,'会心',Number(has(18026))));break
        case 18023:test(mates>0);strategy(false);need(r.oath,v('fpCostCnt'),'信条');hit();break
        case 18025:
          say('最后一次行动后逐人对抗，会心全胜才追加'+(up?'同接':'')+'直伤')
          hit()
          if(r.allCritWon&&r.oath!=null)perLayer(r.oath,v('fpDmgAddRatio'),'消耗信条增伤')
          break
        case 18026:exact('每层信条改为会心 +'+token(18002,'会心',1)+'，已计入骑士精神');break
        case 18027:
          position(false);event('enemyGuardBreak');need(r.oath,v('nCostCnt'),'信条')
          say('每回合限 '+v('nRoundLimit')+' 次');hit();break
        case 18033:{
          position(false);need(r.spent,v('fpActionTriggerCnt'),'全队实耗行动值')
          const q=chance(v('fpTriggerChance'))
          hit(q*(r.spent==null?1:every(r.spent,v('fpActionTriggerCnt'))));break
        }
        case 18036:say('每次连携或援护');stack(18002,v('nGainCnt'));break
        case 18040:need(r.losses,v('fpQteFailTriggerCnt'),'对抗失利');special('全部失利改为直接攻击');break
        default:throw Error('缺少技能试算规则 '+g.id)
      }
      // 封印未解除时不可提前计算解封后的技能。未选择状态只展示条件潜力。
      if(has(9011)&&[9013,9016,9017,9023].includes(k))test(has(9015)?r.unsealed:false,'解除封印')
      if(m.strategy&&mode==='exact')mode='conditional'
      // 限制不明前提及冲突来源的影响。系数是排序用的保守折扣，不表示事件概率。
      const weight=(ready===false?0:ready==null?0.35:1)*(notes.length?0.65:1)
      for(const key of Object.keys(values)){
        values[key]=weight*Math.max(-1,Math.min(1,values[key]))
        total[key]+=values[key]
      }
      const row={id:g.id,skill:g.skill,name:g.name,kind:m.strategy?'strategy':g.kind,
        mode,ready,values,text:parts.join('，'),partial:notes.length>0,notes}
      rows.push(row)
      if(healRequest>0&&weight>0)heals.push({row,request:healRequest*weight})
    }
    // 同一截面先合计回复需求，再按比例分摊缺口，避免技能表顺序影响结果。
    const demand=heals.reduce((sum,h)=>sum+h.request,0)
    const healing=Math.min(lostRatio??1,demand)
    for(const {row,request} of heals){
      const gain=request*healing/demand
      row.values.survival+=gain
      row.text+=(lostRatio==null?'，理论参考 ':'，分摊缺口后参考 ')+p(gain)
    }
    total.survival+=healing
    for(const key of Object.keys(total))total[key]=scaled(total[key])
    return {rows,...total,healing}
  }
  return {evaluate,inputs}
})()
if(typeof module!=='undefined')module.exports=SkillEffects
