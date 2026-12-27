// 仅在静态网页版加载。独立线程保留运行库，计算期间不阻塞编辑和截图。
let worker
window.solveInBrowser=(input,onReady)=>new Promise((resolve,reject)=>{
  worker??=new Worker('static/worker.js',{type:'module'})
  worker.onerror=err=>{
    worker.terminate()
    worker=null
    reject(err)
  }
  worker.onmessage=({data})=>{
    if(data==='ready')onReady()
    else resolve(data)
  }
  worker.postMessage(input)
})
