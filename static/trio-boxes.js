// 三人全开盘的芯盒比较。只算三张核心卡的芯盒来源星数，卡自身摆法另交 rules.score 复核。
const TrioBoxes=(()=>{
  // 与 rules.BOXES 的 ST 底纹一致。工作台优先用传入的实际预设，独立运行才用此表。
  const presets={
    '聚光灯++':{fixedCount:1},
    村好剑:{special:[2,9,12,16,19,23,26,33]},
    三角进攻:{special:[1,4,8,9,13,16,19,22,24,29,31,34],units:3,stars:10,
      growth:{attr:'logic',step:240,kinds:['会心','闪避']}},
    合锋破阵:{special:[2,3,9,12,13,16,19,22,23,26,32,33],units:3,stars:5,
      growth:{attr:'sense',step:300,kinds:['破招','会心']}},
    区域骑士:{special:[4,7,9,12,17,19,20,22,24,29,32,33],units:2,stars:4,
      growth:{attr:'sense',step:300,kinds:['破招','格挡']}}
  }
  const types=['破招','格挡','会心','闪避'],events=['break','block','crit','dodge']
  const cells=Array.from({length:36},(_,p)=>p)
  const coord=p=>'ABCDEF'[p%6]+(Math.floor(p/6)+1)
  const sum=xs=>xs.reduce((a,b)=>a+b,0)
  const members=Array.from({length:8},(_,mask)=>[0,1,2].filter(i=>mask&(1<<i)))
  const anchors=cells.filter(p=>p<30&&p%6!==5).map(p=>{
    const block=[p,p+1,p+6,p+7]
    const near=cells.map(c=>block.some(q=>Math.abs(q%6-c%6)+Math.abs(Math.floor(q/6)-Math.floor(c/6))===1))
    return {p,block,near,corner:[0,4,24,28].includes(p)}
  })
  const overlaps=(a,b)=>a.block.some(p=>b.block.includes(p))
  const layouts=new Map()

  // 枚举 5784 个有序三机位。每张卡用 3 位记录相邻者，另留 3 位记角格或压特殊格。
  // 对当前指标完全等价的方案只留首个坐标证据，不混用不同摆法的好处。
  function candidates(name,special,n){
    const cacheKey=name+'|'+n+'|'+special
    if(layouts.has(cacheKey))return layouts.get(cacheKey)
    const unique=[]
    const blocks=anchors.map(a=>({...a,onSpecial:a.block.some(p=>special.includes(p))}))
    for(const a of blocks)for(const b of blocks){
      if(overlaps(a,b))continue
      for(const c of blocks){
        if(overlaps(a,c)||overlaps(b,c))continue
        const units=[a,b,c]
        const bits=units.reduce((mask,u,i)=>mask|((name==='合锋破阵'?u.corner:
          name==='区域骑士'?u.onSpecial:false)?1<<i:0),0)
        const slots=[]
        for(const p of special){
          if(a.block.includes(p)||b.block.includes(p)||c.block.includes(p))continue
          const mask=(a.near[p]?1:0)|(b.near[p]?2:0)|(c.near[p]?4:0)
          slots.push({p,mask})
        }
        function place(index,code){
          if(index===n){
            if(!unique[code])unique[code]={bits,units:units.map(u=>u.p),slots:slots.slice(0,n)}
            return
          }
          for(let j=index;j<slots.length;j++){
            const saved=slots[index]
            slots[index]=slots[j]
            slots[j]=saved
            place(index+1,code*8+slots[index].mask)
            slots[j]=slots[index]
            slots[index]=saved
          }
        }
        place(0,bits)
      }
    }
    const choices=unique.filter(Boolean)
    layouts.set(cacheKey,choices)
    return choices
  }

  function rank({team,cards=[],logic,sense,stars=120,needs=[],boxes=presets}){
    if(team.length!==3||cards.length>3)throw Error('三人芯盒比较需要 3 位成员，最多 3 张核心卡。')
    const teamLogic=logic??sum(team.map(p=>p.logic||0))
    const teamSense=sense??sum(team.map(p=>p.sense||0))
    const weight=(...keys)=>Math.max(0,...needs.filter(n=>keys.includes(n.event)).map(n=>n.weight||1))
    // 各类只读最强需求，避免同一机制因多个解锁节点被重复加权。
    const front=1+weight('attack','crit','break','ultimate','enemyGuardBreak','enemyDodge')
    const aid=1+weight('support'),defense=1+weight('guard','hp','guardBreak','dodge','block')
    const deck=cards.map(card=>{
      const base=card.maxBase??(card.level===9?card.base:null)??card.levels?.at(-1)?.stars??9
      const cap=card.cap??({green:15,blue:20,purple:25,orange:30})[card.rarity]??15
      const kind=types[events.indexOf(card.kind)]||card.kind
      const priority=1+weight(events[types.indexOf(kind)])
      const weights=team.map(t=>priority*(t.focus?.includes(kind)?2:1))
      return {card,kind,base:Math.min(base,cap),room:Math.max(0,cap-base),weights}
    })
    // 24 个卡位，未指定的其余位以原卡库最高 30★ 计算可达上界。
    const capacity=9+sum(deck.map(d=>d.base+d.room))+(24-deck.length)*30
    const starScale=sum(deck.map(d=>Math.min(15,d.room)))||1
    const nearScale=sum(deck.map(d=>sum(d.weights)))||1
    const scores=[]
    for(const [name,b] of Object.entries(boxes)){
      if(!Object.hasOwn(presets,name)||(b.fixedCount??presets[name].fixedCount??3)!==3)continue
      const special=b.pve?[...b.pve].flatMap((v,i)=>'ST'.includes(v)?[i]:[]):b.special
      if(!special)continue
      const choices=candidates(name,special,cards.length)
      if(!choices.length)continue
      const g=b.growth,level=g?Math.min(5,Math.floor((g.attr==='sense'?teamSense:teamLogic)/g.step)):0
      const threshold=name==='合锋破阵'&&stars>=100&&stars<=capacity
      const assist=name==='三角进攻'?20:0,guard=threshold?3*stars:0
      const chip=Array.from({length:8},(_,bits)=>{
        const direct=threshold?stars/10:name==='区域骑士'&&(bits&1)?20:0
        const skill=30*(front*Math.min(1,direct/20)+aid*assist/20+defense*(guard?1:0))/(front+aid+defense)
        const gain=deck.map(({kind,room,weights})=>members.map((near,mask)=>{
          const growth=Math.min(room,g?.kinds.includes(kind)?level:0)
          let extra=0
          if(name==='村好剑')extra=Math.floor(Math.max(0,...near.map(i=>team[i].will||0))/200)
          else if(b.units===3&&((name==='三角进攻'&&near.length>=2)||(name==='合锋破阵'&&(bits&mask))))extra=b.stars
          const placement=Math.min(room-growth,extra)
          const weight=sum(near.map(i=>weights[i]))
          return {growth,placement,weight,value:34*Math.min(15,growth+placement)/starScale+36*weight/nearScale}
        }))
        return {direct,skill,gain}
      })
      let best=null,score=-1
      for(const option of choices){
        const {skill,gain}=chip[option.bits]
        let candidate=skill
        for(let k=0;k<deck.length;k++)candidate+=gain[k][option.slots[k].mask].value
        if(candidate>score){best=option;score=candidate}
      }
      const {gain,direct,skill}=chip[best.bits]
      const covered=best.units.flatMap((p,i)=>[p,p+1,p+6,p+7].some(v=>special.includes(v))?[i]:[])
      const placements=best.slots.map(({p,mask},k)=>{
        const {card,base}=deck[k],{growth,placement}=gain[k][mask]
        return {name:card.name,pos:p,coord:coord(p),near:[...members[mask]],active:!!card.trait,
          base,growth,placement,bonus:growth+placement,stars:base+growth+placement}
      })
      const growthStars=sum(placements.map(p=>p.growth)),placementStars=sum(placements.map(p=>p.placement))
      const bonus=growthStars+placementStars
      const detail={
        村好剑:'相邻最高意志每 200 点 +1★。二号位首次登场后的增伤未计',
        三角进攻:'逻辑 '+teamLogic+'，会心/闪避每张 +'+level+'★，邻接两台及以上 +10★，三人援助增伤 +20%',
        合锋破阵:'总感知 '+teamSense+'，破招/会心每张 +'+level+'★，邻角机 +5★，'+
          (threshold?'假设整盘 '+stars+'★，驻场增伤 +'+direct+'%，额外抗压 +'+guard:
            stars>capacity?'整盘参考值超过 '+capacity+'★ 上界，不计额外战斗加成':'整盘参考值未满 100★'),
        区域骑士:'总感知 '+teamSense+'，破招/格挡每张 +'+level+'★，三人无双人加星，'+
          (direct?'主战占特殊格，驻场增伤 +20%':'主战未占特殊格')
      }[name]
      const reason=detail+'。核心卡芯盒加星空间 +'+bonus+'★。机体左上格依次为 '+best.units.map(coord).join('、')+
        (placements.length?'，特殊格 '+placements.map(p=>p.coord+' '+p.name).join('、'):'')
      scores.push({name,score:Math.round(score*10)/10,reason,positions:best.units.slice(),placements,
        covered,growthStars,placementStars,bonus,assist,direct,guard,skillScore:Math.round(skill*10)/10})
    }
    return scores.sort((a,b)=>b.score-a.score)
  }
  return {rank}
})()
if(typeof module!=='undefined')module.exports=TrioBoxes
