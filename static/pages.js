// Pages 无法直接配置 COOP/COEP。首次接管后只刷新一次，避免输入后再刷新。
async function isolate(){
  if(!isSecureContext||!navigator.serviceWorker||window!==top)return
  const key='isolation:'+new URL('./',location.href).pathname
  const active=navigator.serviceWorker.controller
  if(active||crossOriginIsolated||sessionStorage.getItem(key))return
  document.body.inert=true
  const timer=setTimeout(()=>{document.body.inert=false},3000)
  try{
    await navigator.serviceWorker.register('./isolation.js')
    await navigator.serviceWorker.ready
    if(document.body.inert){
      sessionStorage.setItem(key,'1')
      location.reload()
    }
  }finally{
    clearTimeout(timer)
    document.body.inert=false
  }
}
isolate().catch(err=>console.warn('Cross-origin isolation unavailable, using one thread',err))

// 编辑校验独占一个按需加载的 Pyodide 实例，不触碰运行中的求解器和它的回调。
// 连续保存按顺序响应，空闲后回收校验线程。
let validator,validatorIdle,validationQueue=Promise.resolve()
function validateLibrary(input,review=false){
  return new Promise(resolve=>{
    clearTimeout(validatorIdle)
    const timeout=setTimeout(failed,60000)
    function failed(){
      clearTimeout(timeout)
      validator?.terminate()
      validator=null
      resolve({error:(review?'实盘复核':'卡库校验')+'失败，请检查运行库加载情况后重试。'})
    }
    try{
      validator??=new Worker('static/worker.js',{type:'module'})
      validator.onerror=failed
      validator.onmessage=({data})=>{
        clearTimeout(timeout)
        validatorIdle=setTimeout(()=>{validator.terminate();validator=null},90000)
        resolve(data)
      }
      validator.postMessage({input,validate:true,review})
    }catch{failed()}
  })
}
function localCheck(cardOverrides,review=false){
  // 等待上一个草稿时，用户可能继续编辑同一个对象。
  let snapshot
  try{snapshot=structuredClone(cardOverrides)}
  catch{return Promise.resolve({error:'卡库包含无效字段。'})}
  const next=validationQueue.then(()=>validateLibrary(snapshot,review))
  validationQueue=next.then(()=>{})
  return next
}
window.validateCardLibrary=input=>localCheck(input)
window.reviewInBrowser=input=>localCheck(input,true)

// Pyodide 与 CP-SAT 留在后台线程，故障时丢弃可能损坏的 WASM 实例。
const cores=navigator.hardwareConcurrency||2
const mobile=navigator.userAgentData?.mobile||/Android|iPhone|iPad/.test(navigator.userAgent)
let threads=window.crossOriginIsolated&&typeof SharedArrayBuffer==='function'
  ?Math.min(mobile?4:6,Math.max(1,cores-1)):1
let worker
window.solveInBrowser=(input,onReady,onProgress)=>new Promise((resolve,reject)=>{
  let timer
  function attempt(){
    worker??=new Worker('static/worker.js',{type:'module'})
    const current=worker
    function failed(err){
      if(worker!==current)return
      clearTimeout(timer)
      current.terminate()
      worker=null
      if(!threads){reject(err);return}
      threads=threads>1?1:0
      console.warn('Solver runtime failed, retrying with worker count',threads,err)
      attempt()
    }
    current.onerror=failed
    current.onmessage=({data})=>{
      if(worker!==current)return
      if(data.progress)onProgress?.(data.progress)
      else if(data==='ready'){
        onReady?.(threads)
        // 原生线程启动失败可能无法返回 Promise。允许额外的下载和建模时间。
        if(threads)timer=setTimeout(()=>failed(Error('CP-SAT timeout')),input.seconds*1000+60000)
      }else if(data.runtimeError)failed(data.runtimeError)
      else{
        clearTimeout(timer)
        resolve(data)
      }
    }
    current.postMessage({input,threads})
  }
  attempt()
})
