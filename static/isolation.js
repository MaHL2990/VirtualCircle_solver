// 部署在项目根目录，只给此项目同源的页面与 Worker 增加隔离头，不缓存对局或资源。
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
  const request=event.request
  if(!['document','worker','sharedworker'].includes(request.destination) ||
     !request.url.startsWith(self.registration.scope))return
  event.respondWith((async()=>{
    const response=await fetch(request)
    if(!response.ok)return response
    const headers=new Headers(response.headers)
    headers.set('Cross-Origin-Opener-Policy','same-origin')
    headers.set('Cross-Origin-Embedder-Policy','require-corp')
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers})
  })())
})
