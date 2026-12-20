const C='lavero-v3',F=['./','./index.html','./manifest.json','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||e.request.url.includes('thesportsdb')||e.request.url.includes('counterapi')||e.request.url.includes('bauval'))return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(C).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request).then(m=>m||caches.match('./index.html'))));
});

self.addEventListener('push',e=>{e.waitUntil(self.registration.showNotification('🎫 Coupons du jour disponibles !',{body:'Le coupon cote 20 et les coupons cote 5 sont prêts. Ouvre LAVERO PREDICTOR.',icon:'./icon-192.png',badge:'./icon-192.png',tag:'coupons',renotify:true,data:{url:'./'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c)return c.focus()}return clients.openWindow('./')}))});
