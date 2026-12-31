import {loadPyodide} from '../runtime/pyodide.mjs'
import stdLibURL from '../runtime/stdlib.js'

let runtime
async function init(){
  const names=['fp','roll','damage','action','against','scenes','config','match','sim','calibrate']
  const [py,files]=await Promise.all([
    loadPyodide({indexURL:new URL('../runtime/',self.location.href).href,stdLibURL}),
    Promise.all(names.map(async name=>{
      const path='lineup_lab/battle_'+name+'.py'
      const response=await fetch('../'+path,{cache:'no-cache'})
      if(!response.ok)throw Error(path)
      return [path,new Uint8Array(await response.arrayBuffer())]
    }))
  ])
  py.FS.mkdir('lineup_lab')
  for(const [path,source] of files)py.FS.writeFile(path,source)
  py.runPython(`
import json
from lineup_lab.battle_sim import process

def run_battle(raw):
    try:
        return json.dumps(process(json.loads(raw)), allow_nan=False, ensure_ascii=False)
    except (ValueError, RecursionError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)
`)
  return py
}

self.onmessage=async ({data})=>{
  try{
    runtime??=await init()
    runtime.globals.set('battle_input',JSON.stringify(data))
    self.postMessage(JSON.parse(runtime.runPython('run_battle(battle_input)')))
  }catch(e){
    console.error(e)
    self.postMessage({runtimeError:'模拟加载或运行失败，请检查静态资源和配置。'})
  }
}
