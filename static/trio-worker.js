importScripts('lineup-policy.js','card-mechanics.js','skill-mechanics.js','synergy.js',
  'skill-effects.js','trait-effects.js','opponent-scenarios.js','opponent-clues.js','lineup-rank.js',
  'trio-links.js','trio-boxes.js','trio-search.js')
self.onmessage=({data})=>{
  try{
    const result=TrioSearch.search(data,progress=>self.postMessage({progress}))
    self.postMessage({result})
  }catch(error){
    self.postMessage({error:error.message||'无法完成三人组队搜索。'})
  }
}
