// 태양궤도 카메라 — 오프라인 대비 캐시
// V8.0: 저장본 먼저(앱이 바로 열림) + 뒤에서 새 버전 받기 → 바뀌었으면 화면에 「새 버전 준비됨」 안내(다음 열 때 또는 「지금 적용」)
const C='pv-cam-v10.4.3';
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).catch(()=>{}))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
const verOf=t=>(String(t).match(/const APPV='(V[\d.]+)'/)||[])[1]||'';
async function refresh(req,old){try{const r=await fetch(req.url,{cache:'no-store',credentials:'same-origin'});if(!r.ok)return;   /* 화면 이동 요청은 그대로 다시 쓸 수 없어 주소로 새로 받음 */
  const c=await caches.open(C);
  const isPage=req.mode==='navigate'||/\/(index\.html)?$/.test(new URL(req.url).pathname);
  if(isPage){const t=await r.clone().text(),nv=verOf(t),ov=old?verOf(await old.clone().text()):'';await c.put(req,r.clone());await c.put('./index.html',r);
    if(nv&&ov&&nv!==ov){const cl=await self.clients.matchAll({type:'window'});cl.forEach(w=>w.postMessage({type:'pv-update',ver:nv}))}}
  else await c.put(req,r)}catch(e){}}
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return; // 외부 요청(브이월드·중계 서버 등)은 그대로
  e.respondWith((async()=>{const hit=await caches.match(e.request)||(e.request.mode==='navigate'?await caches.match('./index.html'):null);
    if(hit){e.waitUntil(refresh(e.request,hit.clone()));return hit}
    try{const r=await fetch(e.request);if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp)).catch(()=>{})}return r}catch(err){return (await caches.match('./index.html'))||Response.error()}})())});
