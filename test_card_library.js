const {test}=require('node:test')
const assert=require('node:assert/strict')
const {runInNewContext}=require('node:vm')
const {readFileSync}=require('node:fs')

test('Pages 校验草稿时保留进行中的求解，按提交时的内容依次校验',async()=>{
  const pending=[],window={}
  class Worker{
    postMessage(message){pending.push({worker:this,...message})}
    terminate(){this.closed=true}
  }
  runInNewContext(readFileSync('static/pages.js','utf8'),{
    Worker,window,structuredClone,isSecureContext:false,navigator:{},clearTimeout,
    setTimeout:(fn,ms)=>setTimeout(fn,ms).unref()
  })
  const solution=window.solveInBrowser({seconds:1,cardOverrides:{'user:one':{name:'原卡'}}})
  const solve=pending.shift()
  solve.worker.onmessage({data:'ready'})
  const draft={'user:one':{name:'初稿'}}
  const a=window.validateCardLibrary(draft)
  draft['user:one'].name='修改版'
  const b=window.validateCardLibrary(draft)
  await Promise.resolve()
  assert.equal(pending.length,1)
  const first=pending.shift()
  assert.equal(first.validate,true)
  assert.notEqual(first.worker,solve.worker)
  assert.equal(first.input['user:one'].name,'初稿')
  first.worker.onmessage({data:{error:'规则有误'}})
  assert.equal((await a).error,'规则有误')
  await Promise.resolve()
  const second=pending.shift()
  assert.equal(second.input['user:one'].name,'修改版')
  solve.worker.onmessage({data:{total:5}})
  second.worker.onmessage({data:{dbVersion:'v2'}})
  assert.equal((await b).dbVersion,'v2')
  assert.equal((await solution).total,5)
  assert.equal(solve.input.cardOverrides['user:one'].name,'原卡')
  assert.ok(!solve.worker.closed)
})
