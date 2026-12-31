// 本机请求与静态版使用一致的请求和错误格式。模拟线程不占用搜索或卡库校验线程。
const BattleClient=(()=>{
  let worker,idle,queue=Promise.resolve()
  function close(){
    worker?.terminate()
    worker=null
    clearTimeout(idle)
  }
  function local(payload){
    return new Promise((resolve,reject)=>{
      clearTimeout(idle)
      const timeout=setTimeout(()=>fail('模拟超时，请减少局数或检查本地运行库。'),120000)
      function fail(message){
        clearTimeout(timeout)
        close()
        reject(Error(message))
      }
      try{
        worker??=new Worker('static/battle-worker.js',{type:'module'})
        worker.onerror=()=>fail('模拟运行库加载失败，请刷新页面后重试。')
        worker.onmessage=({data})=>{
          clearTimeout(timeout)
          idle=setTimeout(close,90000)
          if(data.runtimeError)fail(data.runtimeError)
          else resolve(data)
        }
        worker.postMessage(payload)
      }catch(e){fail(e.message)}
    })
  }
  async function send(op,config,observations){
    const payload=observations===undefined?{op,config}:{op,config,observations}
    let data
    if(window.solveInBrowser){
      const job=queue.then(()=>local(payload))
      queue=job.catch(()=>{})
      data=await job
    }else{
      const res=await fetch('battle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      if(!res.headers.get('Content-Type')?.includes('application/json'))throw Error('无法连接模拟服务，请重启本机版。')
      data=await res.json()
      if(!res.ok)throw Error(data.error||'模拟请求失败')
    }
    if(data.error)throw Error(data.error)
    return data
  }
  return {validate:config=>send('validate',config),simulate:config=>send('simulate',config),
    template:config=>send('template',config),calibrate:(config,rows)=>send('calibrate',config,rows)}
})()
