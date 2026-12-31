'use strict'
const TeamLab = (() => {
  const key = s => s.id + '/' + s.style
  const defaults = () => ({will:625, atk:300, hp:5000, four:[400,400,400,400]})
  function prepare(data, cfg) {
    const choices = []
    const token = new Map(data.tokens.map(t=>[t.Type+'/'+t.State,t]))
    const attrs = new Set([1,2,3,4,5,7,8,20,22,25])
    for (const s of data.entries) {
      if (!s.title || (cfg.allowed && !cfg.allowed.has(key(s)))) continue
      const base = cfg.base[s.id]
      const self = {}, allies = {}, shared = []
      if(s.id===90009001&&s.style===1&&cfg.stacks[key(s)+'/9002']?.count&&cfg.stacks[key(s)+'/9003']?.count)
        throw Error('菲柱喵与玉玉喵只能选择一种状态')
      const add = (to,num,n) => {
        if (!attrs.has(num.Type)) throw Error('当前目标没有定义属性 '+num.Type+' 的换算，请改变状态或更新模型')
        to[num.Type]=(to[num.Type]||0)+n*num.Value
      }
      for (const x of s.growth) {
        if (x.will>base.will || !x.nums.length) continue
        const n=x.interval ? Math.floor(cfg.stars/x.interval) : 1
        if (!n) continue
        for (const num of x.nums) add(x.others?allies:self,num,n)
        if (x.others) shared.push(x.name+' ×'+n)
      }
      for (const id of s.tokens) {
        const stack = cfg.stacks[key(s)+'/'+id]
        if (!stack?.count) continue
        const t = token.get(id+'/'+stack.state)
        if (!t || stack.count<0 || !Number.isInteger(stack.count) || (t.Max>=0 && stack.count>t.Max))
          throw Error(s.title+' 的状态层数无效')
        if (![0,1].includes(t.Target) || !t.num.length) throw Error('该状态没有可直接折算的增益')
        for (const num of t.num) {
          add(self,num,stack.count)
          if(t.Target===1) add(allies,num,stack.count)
        }
        if (t.Target===1) shared.push(t.Name+' ×'+stack.count)
      }
      choices.push({s,base,self,allies,shared})
    }
    return choices
  }
  // This is a controlled comparison of standing stats. No time, proc rate or win probability is inferred.
  function evaluate(team,weights,share=true) {
    const best=[0,0,0,0]
    let attack=0,guard=0
    for(const a of team) {
      const v = {...a.self}
      if(share) for(const b of team) if(a!==b) {
        for(const k in b.allies) v[k]=(v[k]||0)+b.allies[k]
      }
      if ((v[20]||0)>=1) throw Error('减伤达到 100%，请调整状态。当前模型不推定游戏中的封顶规则')
      attack += (a.base.atk+(v[5]||0))*(1+(v[8]||0))*(1+(v[25]||0))
      guard += (a.base.hp+(v[7]||0))/(1-(v[20]||0))
      for(let j=0;j<4;j++) {
        if(j===0&&a.s.id===90009001&&a.s.style===1)continue // 抗压喵强制闪避归零
        const value=(a.base.four[j]+(v[j+1]||0))*(j===1 ? 1+(v[22]||0) : 1)
        best[j]=Math.max(best[j],value)
      }
    }
    const metrics=[attack/team.length, guard/team.length, best.reduce((x,y)=>x+y,0)/4, Math.min(...best)]
    const ref=[300,5000,400,400]
    const total=weights.reduce((a,b)=>a+b,0)
    if(!total) throw Error('至少保留一项非零权重')
    const score=metrics.reduce((sum,x,i)=>sum+x/ref[i]*weights[i],0)*100/total
    return {score,metrics,best}
  }
  function space(choices,size) {
    // Only ascending role IDs are allowed. Swapping two teammates cannot change this objective.
    const ids=[...new Set(choices.map(x=>x.s.id))].sort((a,b)=>a-b)
    if(ids.length<size) throw Error('不同选手的数量不足，请增加候选或减小队伍人数')
    const next=new Map()
    function actions(prefix) {
      const after=prefix.length?prefix[prefix.length-1].s.id:-1
      const k=after+'/'+prefix.length
      if(!next.has(k)) {
        const last=ids[ids.length-size+prefix.length]
        next.set(k,choices.filter(x=>x.s.id>after && x.s.id<=last))
      }
      return next.get(k)
    }
    return {size,actions}
  }
  function exact(env,weights) {
    const rows=[]
    function visit(team) {
      if(team.length===env.size) {
        rows.push({team,...evaluate(team,weights)})
        return
      }
      for(const x of env.actions(team)) visit([...team,x])
    }
    visit([])
    return rows.sort((x,y)=>y.score-x.score)
  }
  // Finite, acyclic MDP with a deterministic terminal reward. Reverse Q updates, alpha=gamma=1.
  function learn(env,weights,episodes,seed=73) {
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
    const start={q:new Map(),value:-Infinity}
    const visited=new Set()
    for(let step=0;step<episodes;step++) {
      const team=[],path=[]
      let state=start
      while(team.length<env.size) {
        const options=env.actions(team)
        const a=(!state.best || random()<0.75)?options[Math.floor(random()*options.length)]:state.best
        if(!state.q.has(a)) state.q.set(a,{q:new Map(),value:-Infinity})
        path.push([state,a])
        state=state.q.get(a)
        team.push(a)
      }
      visited.add(state)
      state.value=evaluate(team,weights).score
      for(const [parent,action] of path.reverse()) {
        if(state.value>parent.value) {parent.value=state.value;parent.best=action}
        state=parent
      }
    }
    const team=[]
    for(let n=start;n.best;n=n.q.get(n.best)) team.push(n.best)
    return {team,score:start.value,visited:visited.size}
  }
  return {key,defaults,prepare,evaluate,space,exact,learn}
})()
if(typeof module!=='undefined') module.exports=TeamLab
