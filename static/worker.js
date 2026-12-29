import {loadPyodide} from '../runtime/pyodide.mjs'
import stdLibURL from '../runtime/stdlib.js'

let python,cp
async function init(){
  const py=await loadPyodide({indexURL:new URL('../runtime/',self.location.href).href,stdLibURL})
  await Promise.all(['rules.py','solver.py','trade.py','card_lang.py','card_db.py','card_cp.py',
    'star_bounds.py','board_review.py','cards.schema.json','cards.v2.json'].map(async name=>{
    const response=await fetch('../'+name,{cache:'no-cache'})
    if(!response.ok)throw Error('Cannot load '+name)
    py.FS.writeFile(name,new Uint8Array(await response.arrayBuffer()))
  }))
  py.runPython(`
import json
from card_db import compile_library, parse_json
from solver import solve_shared, solve_browser
from board_review import review_board
from pyodide.ffi import JsException

def review_layout(payload):
    try:
        return json.dumps(review_board(parse_json(payload)))
    except (ValueError, KeyError, TypeError, IndexError, AttributeError) as exc:
        return json.dumps({"error": str(exc) if isinstance(exc, ValueError) else "请核对实盘输入"})

def report_progress(state):
    from js import sendProgress
    sendProgress(json.dumps(state))

def validate_library(payload):
    try:
        return json.dumps(compile_library(parse_json(payload)).view(), ensure_ascii=False)
    except ValueError as exc:
        return json.dumps({"error": str(exc) if not str(exc).isascii() else "卡库数据格式无效"})

async def calculate(payload, threads):
    try:
        d = parse_json(payload)
        if threads:
            import cp_model_wasm
            result = await solve_shared(d, cp_model_wasm, threads, progress=report_progress)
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

self.sendProgress=state=>self.postMessage({progress:JSON.parse(state)})
self.onmessage=async({data:{input,threads,validate,review}})=>{
  try{
    python??=await init()
    if(validate){
      python.globals.set('payload',JSON.stringify(input)??'null')
      self.postMessage(JSON.parse(python.runPython(review?'review_layout(payload)':'validate_library(payload)')))
      return
    }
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
