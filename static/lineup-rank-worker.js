// 独立计算技能与对手场景。只接收本次求解的局面和有效数值，不读写存档。
importScripts('lineup-policy.js','card-mechanics.js','skill-mechanics.js','synergy.js',
  'skill-effects.js','trait-effects.js','opponent-scenarios.js','opponent-clues.js','lineup-rank.js')
self.onmessage=({data})=>{
  const {game,result,values,catalog,cards,trial,model}=data
  try{
    const decision=LineupRank.decide(game,result,values,catalog,cards,trial,model,
      (done,total)=>self.postMessage({done,total}))
    // 浏览器已有经校验的盘面，回传对应下标即可。
    const pool=[result,...(result.alternatives||[]),...(result.experimentChoices||[])]
    for(const action of decision.choices){
      action.board=pool.indexOf(action.plan)
      delete action.plan
      action.team=action.team.map(({unit})=>({unit:{index:unit.index,pos:unit.pos}}))
    }
    self.postMessage({decision})
  }catch(e){self.postMessage({error:e.message})}
}
