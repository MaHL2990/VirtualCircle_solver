// Compare learned terminal rewards with an independent exhaustive search.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const lab = require('./model.js')
const page = fs.readFileSync(process.argv[2] || path.join(__dirname,'../local/lineup-lab/index.html'),'utf8')
const data = JSON.parse(page.match(/const db=(\{.*\})\r?\nconst \$/)[1])
const base = Object.fromEntries(data.entries.map(s=>[s.id,lab.defaults()]))
const weights = [30,30,25,15]
for(const example of [false,true]) {
  const stacks = {}
  if(example) for(const [id,t,n] of [['90003001/1',3001,4],['90005001/2',5002,2],
                                    ['90006001/1',6001,2],['90013001/1',13001,5]]) {
    stacks[id+'/'+t]={count:n,state:0}
  }
  const env=lab.space(lab.prepare(data,{base,stacks,stars:169}),3)
  const rows=lab.exact(env,weights), best=rows[0]
  const isBest=t=>Math.abs(t.score-best.score)<1e-8
  console.log({version:data.version.slice(0,16),example,count:rows.length,ties:rows.filter(isBest).length,
    score:best.score, exampleTeam:best.team.map(i=>i.s.title),
    shared:best.score-lab.evaluate(best.team,weights,false).score})
  for(const n of [1000,5000]){
    const results=Array.from({length:30},(_,i)=>lab.learn(env,weights,n,i+1))
    const meanGap=results.reduce((sum,t)=>sum+(best.score-t.score),0)/results.length
    console.log({episodes:n, exactMatches:results.filter(isBest).length, trials:results.length, meanGap})
  }
}
