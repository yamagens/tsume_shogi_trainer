const CACHE='tsume-standalone-v9-assets';
const INDEX=new URL('index.html',self.registration.scope).href;
self.addEventListener('install',event=>event.waitUntil((async()=>{const response=await fetch(INDEX,{cache:'reload'});if(!response.ok)throw Error('index.html unavailable');const text=await response.clone().text();if(!text.includes('詰将棋トレーナー v9（本詰1400問・13手詰対応）'))throw Error('index.html version mismatch');const c=await caches.open(CACHE);await c.put(INDEX,response);await self.skipWaiting()})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE&&/^tsume-standalone-v\d+-assets$/.test(key))await caches.delete(key);await self.clients.claim()})()));
self.addEventListener('fetch',event=>{if(event.request.method!=='GET'||!event.request.url.startsWith(self.registration.scope)||event.request.mode!=='navigate')return;
  const url=new URL(event.request.url),root=new URL(self.registration.scope);if(url.pathname!==root.pathname&&url.pathname!==new URL(INDEX).pathname)return;
  event.respondWith((async()=>{const c=await caches.open(CACHE);try{const r=await fetch(event.request,{cache:'no-store'});if(r.ok){await c.put(INDEX,r.clone());return r}}catch{}return await c.match(INDEX)||Response.error()})());
});
