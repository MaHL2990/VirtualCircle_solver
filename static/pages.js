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

// Pyodide 与 CP-SAT 留在后台线程，故障时丢弃可能损坏的 WASM 实例。
const cores=navigator.hardwareConcurrency||2
const mobile=navigator.userAgentData?.mobile||/Android|iPhone|iPad/.test(navigator.userAgent)
let threads=window.crossOriginIsolated&&typeof SharedArrayBuffer==='function'
  ?Math.min(mobile?4:6,Math.max(1,cores-1)):1
let worker
window.solveInBrowser=(input,onReady)=>new Promise((resolve,reject)=>{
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
      if(data==='ready'){
        onReady(threads)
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
