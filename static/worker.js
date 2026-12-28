import {loadPyodide} from '../runtime/pyodide.mjs'
import stdLibURL from '../runtime/stdlib.js'

let python,cp
async function init(){
  const py=await loadPyodide({indexURL:new URL('../runtime/',self.location.href).href,stdLibURL})
  await Promise.all(['rules.py','solver.py','trade.py','card_lang.py','card_db.py','card_cp.py',
    'star_bounds.py','cards.schema.json','cards.v2.json'].map(async name=>{
    const response=await fetch('../'+name,{cache:'no-cache'})
    if(!response.ok)throw Error('Cannot load '+name)
    py.FS.writeFile(name,new Uint8Array(await response.arrayBuffer()))
  }))
  py.runPython(`
import json
from card_db import DB_VERSION
from solver import solve_shared, solve_browser
from pyodide.ffi import JsException

async def calculate(payload, threads):
    d = json.loads(payload)
    if d.get("dbVersion", DB_VERSION) != DB_VERSION:
        return json.dumps({"error": "页面与求解器卡库版本不一致，请刷新页面"})
    try:
        if threads:
            import cp_model_wasm
            result = await solve_shared(d, cp_model_wasm, threads)
        else:
            result = solve_browser(d)
        return json.dumps(result)
    except JsException as exc:
        return json.dumps({"runtimeError": str(exc)})
    except ValueError as exc:
        return json.dumps({"error": str(exc)})
`)
  return py
}

async function initCp(numWorkers){
  const response=await fetch('../cp_model_wasm.py')
  if(!response.ok)throw Error('Cannot load cp_model_wasm.py')
  python.FS.writeFile('cp_model_wasm.py',await response.text())
  const {CpSat}=await import('../runtime/ortools/browser/cp-sat.js')
  // 提前加载 WASM，避免首次下载占用综合模式的六段搜索预算。
  await CpSat.solveProto(new Uint8Array(),{executor:'direct',numWorkers,maxTimeInSeconds:0.05})
  return CpSat
}

self.solveCp=async(model,numWorkers,maxTimeInSeconds,cpModelPresolve)=>{
  const bytes=await cp.createModel(model)
  const {response:r}=await cp.solveProto(bytes,{executor:'direct',numWorkers,maxTimeInSeconds,cpModelPresolve})
  if(!r)throw Error('No CP-SAT response')
  return {status:r.status??'UNKNOWN',solution:r.solution??[],bound:r.bestObjectiveBound??0,
    wall:r.wallTime??0,info:r.solutionInfo??''}
}

self.onmessage=async({data:{input,threads}})=>{
  try{
    python??=await init()
    self.postMessage('ready')
    if(threads){
      try{cp??=await initCp(threads)}
      catch(err){self.postMessage({runtimeError:String(err)});return}
    }
    python.globals.set('payload',JSON.stringify(input))
    python.globals.set('threads',threads)
    const result=await python.runPythonAsync('await calculate(payload, threads)')
    self.postMessage(JSON.parse(result))
  }catch(err){
    console.error('Browser solver failed',err)
    self.postMessage({error:python?'计算出错，请检查输入或使用本机版。':'运行库加载失败，请检查网络后重试。'})
  }
}
