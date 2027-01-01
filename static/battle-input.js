// 工作台 → 独立战斗配置。只读求解器复核过的机体行，不采用评级器的假定事件次数。
const BattleInput=(()=>{
  const node=typeof module!=='undefined'
  const rank=node?require('./lineup-rank'):LineupRank
  const policy=node?require('./lineup-policy'):LineupPolicy
  const syn=node?require('./synergy'):Synergy
  const mechanics=node?require('./card-mechanics'):CardMechanics
  const clean=x=>Math.round(x*1e6)/1e6
  const short=s=>[...s.trim()].slice(0,64).join('')
  const move=(name,power,hits=1,cost=0,mana=0)=>({name,power:clean(power),hits,cost,mana,weight:1,cd:0})

  // 12/24 伤害表和 #167。每人只选一条单段普攻，不猜派生序列。
  // [平均 PP，伤害编号，总倍率，费用，已知单段 5 倍连携的编号（可省略）]
  const samples={
    90003001:[5, 90003001,1.25,25,900038212],
    90004001:[14,90004001,1.25,25,900040828],
    90005001:[5, 90005001,0.4,10,900050602],
    90006001:[8, 90006001,0.8,25],
    90007001:[14,90007001,1.25,30,900070603],
    90008001:[8, 90008001,0.8,20,900088025],
    90009001:[8, 90009001,1.9,25,900098018],
    90010001:[5, 90010001,1.3,30,900100801],
    90011001:[5, 900110108,1,20,900110803],
    90012001:[5, 900120101,0.42,20],
    90013001:[11,90013001,1.75,35,900138001],
    90018001:[8, 900180127,1,20],
  }

  // 每个奥义只取一条可定位的示例分支。编号引用当前角色文件的 damage 参数，
  // 多段行的 DmgCnt 已计入总段数。不同动作、同动作的不同时间线不得合并。
  const seq=(id,n,step=1)=>Array.from({length:n},(_,i)=>id+i*step)
  const branches={
    3005:['A起手',1,[90003201]],
    3025:['组1',26,seq(900038164,26)],
    4005:['PAtk31',5,[900048077,900048080,900048083,900048086,900048154]],
    4025:['Atk24',8,[900048035,900048038,900048041,900048044,900048095,900048097,900048099,900048101]],
    5005:['PAtk13',2,[900050801,900050802]],
    5025:['PAtk14',2,[900050801,900050802]],
    6005:['PAtk13',9,seq(900060801,9)],
    7005:['PAtk13',1,[900070801]],
    8005:['PAtk13',17,seq(900080802,3)],
    8025:['PAtk19',9,seq(900088028,9,2)],
    9035:['PAtk14',1,[900090801]],
    9015:['换入攻击',8,seq(900098021,8)],
    10005:['PAtk13',2,[900100804]],
    12025:['PAtk32',1,[900120850]],
    12005:['PAtk14',20,seq(900120821,20)],
    13005:['PAtk13',3,seq(900138046,3)],
    13025:['换入攻击',2,[900138054,900138056]],
    18005:['PAtk15',6,seq(900188066,4,2)],
    18025:['PAtk31',6,[900188117,900188121,900188125,900188129,900188132,900188135]],
  }
  function ultimate(entry,will,notes){
    const active=syn.skills(entry,will).find(g=>g.kind==='ultimate')
    if(!active)return
    const single=active.args.find(a=>a.singleHit)
    const branch=branches[active.skill-990000000]
    if(!single&&!branch){
      notes.add('「'+active.name+'」缺少独立伤害段，未填入奥义招式。')
      return
    }
    const [label,hits,ids]=branch||['单段',1,[]]
    // 角色编辑器只在初级节点保存普通分段。屠龙的单段倍率则按已解锁等级读取。
    const basic=entry.growth.find(g=>g.skill===active.skill&&g.level===1)
    const parts=single?[single.value]:ids.map(id=>basic?.args.find(a=>a.key==='damage.'+id)?.value)
    const power=parts.reduce((a,b)=>a+b,0)
    if(!parts.every(x=>Number.isFinite(x)&&x>=0)||power>100){
      notes.add('「'+active.name+'」的分段参数缺失或越界，请在模拟器内自行核对倍率。')
      return
    }
    return move(active.name+' · '+label,power,hits)
  }
  function loadMoves(member,entry,will,notes){
    const stats=samples[member.role]
    const [avg,id,power,cost,support]=stats||[10,0,1.25,25]
    if(!stats)notes.add('未绑定角色的机体按示例普攻 1.25 倍、25 PP、平均 10 PP 试算。')
    member.averagePP=avg
    member.moves=[move(id?'普攻 · '+id:'示例普攻',power,1,cost,.25)]
    if(support)member.support=move('连携 · '+support,5)
    // 已知对手可能刚替换了镜像角色。每次按实际风格和意志重建个人连携规则。
    delete member.link
    const active=entry?syn.skills(entry,will):[]
    const skill=k=>active.find(g=>g.skill===990000000+k)
    const arg=(g,key)=>g.args.find(a=>a.key===key)?.value
    const cheer=skill(9011),carry=skill(9026)
    if(cheer){
      const maxRatio=clean(1+arg(cheer,'fpMaxAddAmount')/100)
      const allyBreak=arg(cheer,'nAllyBreakMana'),enemyBreak=carry?arg(carry,'nEnemyBreakMana'):0
      if(maxRatio>=.001&&maxRatio<=100&&[allyBreak,enemyBreak].every(x=>x>=0&&x<=99999)){
        member.link={maxRatio,allyBreak,enemyBreak}
        notes.add('「加油喵」连携上限为基础值的 '+syn.percent(maxRatio)+'，我方每次被破防回复 '+allyBreak+
          ' 点'+(carry?'，「带你菲」在敌方每次破防时另回复 '+enemyBreak+' 点':'')+'。')
      }else notes.add('塔菲连携参数越界，未套用个人上限及破防回复。')
    }
    if(skill(7003))notes.add('「换牙期」强化连携直伤为攻击力的 '+syn.percent(arg(skill(7003),'fpDashDamageRate'))+
      '，当前战报只模拟普通连携。')
    if(skill(10005)||skill(10023))notes.add('折原露露的吞吃、追击和队友登场条件可在协同评价中试算，战报未自动触发。')
    const ult=entry&&ultimate(entry,will,notes)
    if(ult)member.ultimate=ult
  }
  function modifiers(b={},box={}){
    // 求解器以百分点和点数输出相邻卡。积极及协同按 100 点 = 1.0 换回数值表的单位。
    const out={}
    for(const [key,value] of [
      [87,b.积极],[89,b.协同],[122,b.抗压穿透],[260,b.同接减伤],
      [102,(b.驻场加成||0)+(b.区域联动驻场增伤||0)+(box.damage||0)],
      [103,(b.连携加成||0)+(box.assist||0)],
    ])if(value)out[key]=clean((key===87||key===89?1:0)+value/100)
    return out
  }

  // 只接入已核对过触发和作用域的效果图。按模板匹配的机制编号选择，
  // 保留自定义名字和数值，JSON 内行动值仍以点为单位，由结算器统一换成 PP。
  const eventIds=new Set([
    93101,94102,93203,93402,93305,94201,91304, // 行动值
    93105,92104,93205,                         // 抗压、后台连携、2 号位连携
    92401,92403,93301,92204,93303,             // 四维累积增减
    92303,92402,93403,94301,94302,             // 命中和援助伤害
  ].map(id=>'vc:'+id))
  function eventTrait(card,logic,normal){
    if(!eventIds.has(normal?.id))return
    const win=mechanics.evaluate(card,logic,true)
    if(!win||win.id!==normal.id)return
    const {strategy,event,stat,op,side,amount,cap}=normal
    const amounts=[amount,win.amount]
    if(!amounts.every(x=>Number.isFinite(x)&&Math.abs(x)<=100))return
    const trait={name:short(card.name),strategy,event,stat,op,side,amount,winAmount:win.amount}
    if(cap!=null||win.cap!=null){
      if(![cap,win.cap].every(x=>Number.isFinite(x)&&x>=0&&x<=100))return
      trait.cap=cap
      trait.winCap=win.cap
    }
    if(normal.oncePerRound)trait.oncePerRound=true
    return trait
  }
  function opening(rows,plan,cards,notes){
    const selected=new Set(Object.values(plan?.cards||{}).filter(c=>c.active).map(c=>c.name))
    const applied=[],deferred=[],attributes=[],traits=[]
    let maxGuard=0,defense=0,cooperation=0
    for(const name of selected){
      const card=Object.hasOwn(cards,name)&&cards[name]
      const logic=plan.logic??0
      const m=card&&mechanics.evaluate(card,logic)
      const trait=eventTrait(card,logic,m)
      if(trait){
        traits.push(trait)
        continue
      }
      if(m?.event!=='start'||m.side!=='ally'){
        deferred.push(name)
        continue
      }
      if(syn.types.includes(m.stat))attributes.push({...m,panel:true,ratio:m.amount})
      else if(m.stat==='抗压上限')maxGuard+=m.amount
      else if(m.stat==='同接减伤')defense+=m.amount
      else if(m.stat==='协同')cooperation+=m.amount
      else{deferred.push(name);continue}
      applied.push(name)
    }
    // 与协同评价共用开场增幅合并及角色强制属性规则，最后只做一次四维取整。
    const levels=rows.map(r=>r.entry?syn.skills(r.entry,r.will):[])
    const panel=syn.apply(rows.map(r=>({values:r.member.panel})),[0,0,0,0],attributes,levels)
    rows.forEach(({member:m},i)=>{
      if(m.panel[3]&&panel.team[i][3]===0)notes.add(m.name+' 的已解锁技能将闪避置为零。')
      m.panel=panel.team[i].map(Math.floor)
      if(maxGuard)m.guard=Math.round(m.guard*(1+clean(maxGuard)))
      if(defense)m.stats[260]=clean((m.stats[260]||0)+defense)
      if(cooperation)m.stats[89]=clean((m.stats[89]??1)+cooperation/100)
    })
    if(applied.length)notes.add('已按普通开场档计入「'+applied.join('」「')+'」，未自动切换策略胜出档。')
    if(traits.length)notes.add('「'+traits.map(t=>t.name).join('」「')+'」随战斗事件结算，按对应策略拼点胜负使用常态或强化数值。')
    if(deferred.length)notes.add('仅计相邻属性，待补事件效果的特性有「'+deferred.join('」「')+'」。')
    return traits
  }

  function build({game,plan,file,source,catalog,trial,cards={}},{growth=false}={}){
    const notes=new Set()
    if(!game?.people?.length){
      game={people:[{name:'示例机体',base:[400,400,400,400],attack:80,pressure:600,will:0}]}
      plan=null
      notes.add('工作台没有机体，已载入一人示例。')
    }
    const lead=plan?.rank?.lead??game.strategy?.lead??-1
    const styles=new Map((plan?.rank?.members||[]).map(t=>[t.index,t.style]))
    const priority=i=>i===lead?0:game.people[i].deputy?1:2
    const slots=(plan?.people?[...plan.people]:game.people.map((p,index)=>({index,values:p.base})))
      .sort((a,b)=>priority(a.index)-priority(b.index)||a.index-b.index)
      .slice(0,plan?3:game.count||3)
    const lookup=(role,style)=>file.entries.find(e=>e.role===role&&e.style===style)
    const roleFor=id=>catalog.find(r=>r.id===id)
    notes.add((plan?'当前摆法 · '+(plan.rank?'建议风格':'选定风格'):'工作台未配装面板')+' · '+source+'。'+
      (lead<0?'主手未指定，试算时暂用首位上阵成员。':'指定或推荐的主手排在首位。'))
    if(!plan&&game.people.length>slots.length)notes.add('未配装时按主手、副手及录入顺序取前 '+slots.length+' 名。')
    const rows=slots.map(u=>{
      const p=game.people[u.index],role=p.roleId||0,style=styles.get(u.index)??p.styleId??0
      const entry=lookup(role,style),will=p.will??0
      const name=short(p.name||'')||roleFor(role)?.name||'机体 '+(u.index+1)
      const member={name,role,style,panel:[...u.values],attack:u.attack??p.attack??40,
        guard:u.pressure??p.pressure??400,stats:modifiers(u.buffs,plan?.bonus)}
      loadMoves(member,entry,will,notes)
      const gain=growth&&entry?policy.growth(entry,will,plan?.total??0):null
      return {member,gain,will,entry}
    })
    if(growth){
      for(const row of rows){
        const t=row.member
        for(const other of rows){
          const effects=row===other?other.gain?.self:other.gain?.others
          if(!effects)continue
          t.attack+=effects.攻击||0
          t.guard+=effects.抗压||0
          syn.types.forEach((k,i)=>{t.panel[i]+=effects[k]||0})
        }
      }
      notes.add('已按各成员意志和 '+(plan?.total??0)+' 星额外计入自身及队友的固定攻击、抗压和四维成长。面板已含成长时请关闭此项。')
    }else notes.add('直接使用工作台面板，未重复叠加意志成长。')
    const own={name:'我方',hp:300+(plan?.bonus?.live||0),tactics:['自动','自动','自动'],traits:[],members:rows.map(row=>row.member)}
    const scenarios=rank.scenarios(game,trial,catalog).map(({id,label,enemy})=>({id,label,enemy:[...enemy]}))
    const sample=scenarios.find(s=>s.id==='balanced-even')||scenarios[0]
    const enemy=structuredClone(own)
    enemy.name='敌方'
    const selected=trial?.mode==='partial'&&roleFor(trial.roleId)
    if(selected){
      const known=enemy.members.findIndex(m=>m.role===selected.id)
      if(known>0)[enemy.members[0],enemy.members[known]]=[enemy.members[known],enemy.members[0]]
      const m=enemy.members[0],style=selected.styles.find(s=>s.id===trial.styleId)
      m.name=selected.name;m.role=selected.id;m.style=style?.id||0
      delete m.ultimate;delete m.support
      loadMoves(m,lookup(m.role,m.style),rows[Math.max(known,0)].will,notes)
      notes.add('已知敌方角色暂作主战'+(style?'，奥义按镜像意志解锁。':'，风格未知时不推定奥义。'))
    }
    for(const member of enemy.members)member.panel=[...sample.enemy]
    notes.add('每个场景的敌方成员共用该场景四维。其余未知项按我方配装镜像估计，未计双方粉丝差。')
    if(game.box==='合锋破阵'&&own.members.length===3){
      own.greatest=['破招','会心']
      notes.add('合锋破阵三人时按旧表取队内最高破招或会心拼点，仍使用工作台算出的星级。')
    }
    own.traits=opening(rows,plan,cards,notes)
    for(const member of [...own.members,...enemy.members]){
      if(member.stats[260]>1)member.stats[260]=1
    }
    notes.add('普攻及连携取单个示例分支，未填连携时使用全局倍率。奥义按一条已解锁分支等分伤害，未还原全部派生和被动。')
    return {config:{seed:73,repeats:1,rounds:3,mirror:true,scenes:[0,0,0],teams:[own,enemy],
      scenarios,trace:sample.id,params:{}},notes:[...notes]}
  }
  return {build,current:options=>Experiment.battleInput(options)}
})()
if(typeof module!=='undefined')module.exports=BattleInput
