const CACHE='tsume-standalone-v3-assets';
const CORE=['./','./index.html','./style.css?v=3','./app.mjs?v=3','./rules.mjs','./store.mjs?v=3','./first-move-clock.mjs?v=3','./feedback.mjs','./manifest.webmanifest','./icon.svg','./data/manifest.json'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const target=await caches.open(CACHE);for(const key of await caches.keys())if(key!==CACHE&&/^tsume-standalone-v\d+-assets$/.test(key)){
    const old=await caches.open(key);for(const request of await old.keys())if(/\/data\/\d+-\d+\.json$/.test(new URL(request.url).pathname)&&!(await target.match(request))){const response=await old.match(request);if(response)await target.put(request,response)}
    await caches.delete(key);
  }await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{if(event.request.method!=='GET'||!event.request.url.startsWith(self.registration.scope))return;
  event.respondWith(caches.open(CACHE).then(async c=>{
    if(event.request.mode==='navigate'){try{let r=await fetch(event.request);if(r.ok){await c.put(event.request,r.clone());return r}}catch{}let fallback=await c.match(event.request)||await c.match('./index.html');if(fallback)return fallback;return Response.error()}
    let cached=await c.match(event.request);if(cached)return cached;let r=await fetch(event.request);if(r.ok)await c.put(event.request,r.clone());return r;
  }));
});
