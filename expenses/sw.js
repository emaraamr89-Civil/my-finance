// Offline support: the page uses the network when it answers within 1.5 s (updates arrive), otherwise the cached copy opens at once; icons/manifest are cache-first.
const CACHE='my-expenses-v10';
const ASSETS=['./','./index.html','./manifest.json?v=2','./icon-v2-180.png','./icon-v2-192.png','./icon-v2-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 const req=e.request;if(req.method!=='GET'||new URL(req.url).origin!==location.origin)return;
 const isPage=req.mode==='navigate'||req.url.endsWith('/index.html')||req.url.endsWith('/expenses/');
 if(isPage){const net=fetch(req).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put('./index.html',copy))}return r});e.waitUntil(net.catch(()=>{}));
  e.respondWith(caches.match('./index.html').then(hit=>{if(!hit)return net;const slow=new Promise(ok=>setTimeout(()=>ok(hit),1500));return Promise.race([net.catch(()=>hit),slow])}));return}
 e.respondWith(caches.match(req).then(hit=>hit||fetch(req).then(r=>{const copy=r.clone();caches.open(CACHE).then(c=>c.put(req,copy));return r})));
});
