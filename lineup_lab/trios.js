// 独立复现网页三人组队搜索，仅使用项目内置的角色和卡牌快照。
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const engine=require('../static/trio-search')

function data(options={},trial={}){
  const file=require('../static/role-values')
  const js=fs.readFileSync(path.join(__dirname,'../static/roster.js'),'utf8')
  const catalog=vm.runInNewContext(js+';RoleCatalog')
  const lib=require('../cards.v2.json')
  const cards=Object.fromEntries(Object.entries(lib.cards).map(([id,c])=>[c.name,
    {...c,id,kindId:c.kind,kind:lib.kinds[c.kind],cap:lib.rarities[c.rarity].cap,maxBase:c.levels.at(-1).stars}]))
  return {catalog,file,cards,game:{people:[],stock:{}},source:file.label,options,trial}
}

// 固定每套原顺序，记录在相邻养成档位横向试算时，核心卡判断是否稳定。
function sensitivity(input,result){
  const {will,logic,base}=input.options
  const levels=(n,step,max)=>[n-step,n,n+step].filter(x=>x>=0&&x<=max)
  return result.rows.map(r=>{
    const samples=[]
    for(const w of levels(will,90,3000))for(const l of levels(logic,240,30000)){
      const people=r.team.map((t,i)=>({roleId:t.role,styleId:t.style,lockStyle:true,
        deputy:i===1,will:w,base:Array(4).fill(base)}))
      const options={...input.options,pool:'desk',locks:[],logic:l,will:w}
      const game={people,strategy:{lead:0}}
      const row=engine.search({...input,game,options}).top[0]
      samples.push({will:w,logic:l,mechanisms:row.tags,score:row.score,box:row.boxes[0].name,
        core:row.cards.filter(c=>c.level==='核心').map(c=>c.name),cards:row.cards.map(c=>c.name)})
    }
    return samples
  })
}

function report({result,options,source,checks}){
  const {stats,rows,notes}=result
  const lineup=t=>t.map(m=>m.name+'·'+m.styleName).join(' → ')
  const pct=x=>Math.round(x*1000)/10+'%'
  const out=['# 三人组队试算','',source+'。每人意志 '+options.will+'，四维各 '+options.base+
    '，全队逻辑 '+options.logic+'、感知 '+options.sense+'，整盘按 '+options.stars+'★ 比较。默认第一位为主手。','',
    '比较 '+stats.teams+' 份名单、'+stats.styles+' 种风格组合和 '+stats.orders+' 种站位。'+
    stats.finalists+' 套入围，按 '+stats.scenarios+' 个敌方场景及 '+stats.cards+' 张特殊格特性比较。配合分仅用于初筛。','',
    '## 联动代表队','',
    '| 机制 | 主手 → 二号位 → 三号位 | 配合分 | 推荐卡（★ 为核心） | 首选芯盒 |',
    '| --- | --- | ---: | --- | --- |']
  rows.forEach((r,i)=>out.push('| '+[r.mechanism||i+1,lineup(r.team),r.score,
    r.cards.map(c=>(c.level==='核心'?'★':'')+c.name).join('、'),r.boxes[0].name].join(' | ')+' |'))
  const counts=new Map()
  for(const r of rows)for(const c of r.cards){
    const record=counts.get(c.name)||{used:0,core:0,gap:0}
    record.used++
    if(c.level==='核心')record.core++
    record.gap+=c.rebuildGap
    counts.set(c.name,record)
  }
  out.push('','## 代表队的心得卡优先级','','同一流派可能有多套相似阵容。下表只统计上面 '+rows.length+
    ' 套代表队。平均分差只在推荐了该卡的队伍中计算，各队固定原有角色、风格和顺序，缺卡后重新选卡。','',
    '| 心得卡 | 获推荐的队数 | 评为核心的队数 | 缺卡平均损失 |','| --- | ---: | ---: | ---: |')
  for(const [name,c] of [...counts].sort((a,b)=>b[1].core-a[1].core||b[1].used-a[1].used)){
    out.push('| '+[name,c.used,c.core,(c.gap/c.used).toFixed(2)].join(' | ')+' |')
  }
  if(checks){
    const levels=k=>[...new Set(checks[0].map(x=>x[k]))].join('、')
    out.push('','## 养成变化后还需要哪些卡','',
      '固定上面各队的角色、风格和站位。将每人意志改为 '+levels('will')+'，全队逻辑改为 '+levels('logic')+
      '，交叉复算 '+checks[0].length+' 组。其他输入不变。次数为各档重新筛选的结果，各档等权。','',
      '| 代表队 | 保留该机制的次数 | 各卡被评为核心的次数 | 首选芯盒次数 |','| --- | ---: | --- | --- |')
    for(const [i,samples] of checks.entries()){
      const tag=rows[i].mechanism
      const tally=names=>[...new Set(names)].map(name=>[name,names.filter(n=>n===name).length])
        .sort((a,b)=>b[1]-a[1]).map(([name,n])=>name+' '+n).join('、')||'无'
      out.push('| '+[tag||i+1,tag?samples.filter(s=>s.mechanisms.includes(tag)).length:'—',
        tally(samples.flatMap(s=>s.core)),tally(samples.map(s=>s.box))].join(' | ')+' |')
    }
  }
  out.push('','## 如何看分','',...notes.map(n=>'- '+n),'')
  for(const [i,r] of rows.entries()){
    out.push('## '+(i+1)+'　'+(r.mechanism||'配合')+'　'+lineup(r.team),'',r.tags.join(' · '),'')
    for(const l of r.links)out.push('- **'+r.team[l.from].name+' → '+r.team[l.to].name+'　'+l.skill+'**　'+l.reason+
      (l.condition?' 条件为'+l.condition+'。':''))
    for(const risk of r.risks)out.push('- 留意'+risk)
    out.push('','| 心得卡 | 定位 | 移除少几分 | 最佳单卡替代 | 替换少几分 | 重新配卡少几分 |','| --- | --- | ---: | --- | ---: | ---: |')
    for(const c of r.cards)out.push('| '+[c.name,c.level,c.delta,c.substitute||'无',c.gap??'—',c.rebuildGap].join(' | ')+' |')
    out.push('')
    for(const c of r.cards)out.push('- **'+c.name+'**　'+c.reason)
    for(const g of r.gates)out.push('- '+g.name+'「'+g.skill+'」的四维条件覆盖从 '+pct(g.before)+' 到 '+pct(g.after)+'。'+g.condition+'。')
    out.push('','**芯盒比较**　'+r.boxes.map(b=>b.name+' '+b.score).join(' · '),'',r.boxes[0].reason+'。','')
  }
  out.push('## 配合总分榜','','| 排名 | 主手 → 二号位 → 三号位 | 配合分 | 首选芯盒 |','| --- | --- | ---: | --- |')
  result.top.forEach((r,i)=>out.push('| '+[i+1,lineup(r.team),r.score,r.boxes[0].name].join(' | ')+' |'))
  return out.join('\n')
}

if(require.main===module){
  const [directory,config]=process.argv.slice(2)
  const {options={},trial={}}=config?JSON.parse(fs.readFileSync(config,'utf8')):{}
  if(options.pool==='desk'||options.owned)throw Error('请在网页中使用工作台角色或持卡筛选。')
  const input=data({...engine.defaults,...options},trial)
  const result=engine.search(input)
  const snapshot={source:input.source,options:input.options,trial,result}
  if(directory){
    snapshot.checks=sensitivity(input,result)
    fs.mkdirSync(directory,{recursive:true})
    fs.writeFileSync(path.join(directory,'trios.json'),JSON.stringify(snapshot,null,2)+'\n')
    fs.writeFileSync(path.join(directory,'trios.md'),report(snapshot))
  }
  console.log(report(snapshot).split('## 如何看分')[0])
}
module.exports={data,report,sensitivity}
