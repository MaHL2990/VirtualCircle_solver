import {loadPyodide} from '../runtime/pyodide.mjs'
import stdLibURL from '../runtime/stdlib.js'

let python
async function init(){
  const py=await loadPyodide({indexURL:new URL('../runtime/',self.location.href).href,stdLibURL})
  await Promise.all(['rules.py','solver.py','cards.json'].map(async name=>{
    const response=await fetch('../'+name)
    if(!response.ok)throw Error('Cannot load '+name)
    py.FS.writeFile(name,await response.text())
  }))
  py.runPython(`
import json
from solver import solve_browser

def calculate(payload):
    try:
        return json.dumps(solve_browser(json.loads(payload)))
    except ValueError as exc:
        return json.dumps({"error": str(exc)})
`)
  return py
}

self.onmessage=async({data})=>{
  try{
    python??=await init()
    self.postMessage('ready')
    python.globals.set('payload',JSON.stringify(data))
    self.postMessage(JSON.parse(python.runPython('calculate(payload)')))
  }catch(err){
    console.error('Browser solver failed',err)
    self.postMessage({error:python?'计算出错，请检查输入或使用本机版。':'运行库加载失败，请检查网络后重试。'})
  }
}
