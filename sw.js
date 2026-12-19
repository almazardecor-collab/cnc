const V='cncv-7';
const FILES=['./','./index.html','./jszip.min.js','./three.min.js','./OrbitControls.js','./sim3d.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==V&&n!=='cncv-share').map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method==='POST'&&u.pathname.endsWith('/partage')){
    e.respondWith((async()=>{const fd=await e.request.formData();const f=fd.get('file');
      if(f){const c=await caches.open('cncv-share');await c.put('./partage-fichier',new Response(f,{headers:{'x-name':encodeURIComponent(f.name||'programme.cnc')}}))}
      return Response.redirect('./?partage',303)})());return}
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request,{cache:'no-store'}).then(r=>{const c=r.clone();caches.open(V).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
