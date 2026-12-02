// 앱뷰어 토지정보 중계 서버 (Cloudflare Workers) — V1.4 / 2026-12-02
// V1.4: 브이월드는 해외 IP(Cloudflare 포함)를 차단하므로 앱이 휴대폰에서 직접 조회함. 이 서버는 건축물대장(공공데이터포털) 조회용.
//       주소 끝 '/' 허용, 첫 주소(/)에서 안내 표시, /detail?only=bld 이면 브이월드 호출 생략.
// 역할: ① API 인증키를 휴대폰 앱에 노출하지 않음 ② 브라우저 교차 출처(CORS) 허용 ③ 세 기관 응답을 한 번에 정리
// 환경변수(Workers › Settings › Variables, 키는 "Secret"으로 등록):
//   VWORLD_KEY     브이월드 인증키        VWORLD_DOMAIN  브이월드에 등록한 서비스 URL (예: https://사용자명.github.io)
//   DATA_GO_KR_KEY 공공데이터포털 일반 인증키(Decoding 값)   ALLOWED_ORIGIN 앱 주소의 출처 (예: https://사용자명.github.io)
// 경로: GET /parcels?lat=&lon=&r=  → 주변 필지(지번·주소·공시지가·경계)
//       GET /detail?pnu=           → 지목·면적·공시지가 이력·용도지역·건축물대장 표제부
// 소유자 등 개인정보는 요청하지 않으며, 응답은 저장하지 않음(Cache-Control: no-store).
const VW = 'https://api.vworld.kr';
const BLD = 'https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo';

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allow = (env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
    const path0 = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    const isPing = path0.endsWith('/ping') || path0 === '/';
    const okOrigin = allow.length === 0 || allow.includes(origin) || (isPing && !origin); // /ping은 주소창에서 바로 점검 가능
    const cors = {
      'Access-Control-Allow-Origin': okOrigin ? (origin || '*') : 'null',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const out = (obj, status = 200) => new Response(JSON.stringify(obj), {
      status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (!okOrigin) return out({ error: '허용되지 않은 출처입니다.' }, 403);
    if (req.method !== 'GET') return out({ error: 'GET만 지원합니다.' }, 405);
    const u = new URL(req.url), path = u.pathname.replace(/\/+$/, '') || '/';
    try {
      if (path.endsWith('/parcels')) return out(await parcels(u, env));
      if (path.endsWith('/detail')) return out(await detail(u, env));
      if (path.endsWith('/ping')) return out({ ok: true, ver: '1.4', vworld: !!env.VWORLD_KEY, data: !!env.DATA_GO_KR_KEY, origin: env.ALLOWED_ORIGIN || '(제한 없음)' });
      if (path === '/') return out({ ok: true, ver: '1.4', msg: '중계 서버가 동작 중입니다. 점검은 주소 끝에 /ping 을 붙여 여세요.' });
      return out({ error: '경로 없음: /parcels, /detail, /ping' }, 404);
    } catch (e) {
      return out({ error: String(e.message || e) }, e.status || 502);
    }
  },
};

function bad(msg, status = 400) { const e = new Error(msg); e.status = status; return e; }
async function getJson(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  const t = await r.text();
  if (!r.ok) throw bad(`외부 API 오류 ${r.status}`, 502);
  try { return JSON.parse(t); } catch (e) { throw bad('외부 API가 JSON이 아닌 응답을 보냈습니다(인증키·도메인 확인).', 502); }
}
// 응답 구조가 기관·버전마다 달라 첫 번째 "객체 배열"을 찾아 씀
function firstArr(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 6) return null;
  if (Array.isArray(o)) return o.length && typeof o[0] === 'object' ? o : null;
  for (const k of Object.keys(o)) { const a = firstArr(o[k], depth + 1); if (a) return a; }
  return null;
}
const num = v => (v === undefined || v === null || v === '' ? null : +v);

async function parcels(u, env) {
  const lat = +u.searchParams.get('lat'), lon = +u.searchParams.get('lon');
  const r = Math.min(Math.max(+u.searchParams.get('r') || 15, 3), 60); // 반경 m (GPS 오차만큼)
  if (!(lat > 32 && lat < 39.5 && lon > 124 && lon < 132)) throw bad('국내 좌표가 아닙니다.');
  if (!env.VWORLD_KEY) throw bad('VWORLD_KEY 미설정', 500);
  const dLat = r / 111320, dLon = r / (111320 * Math.cos(lat * Math.PI / 180));
  const q = new URLSearchParams({
    service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN', format: 'json', size: '20', page: '1',
    geometry: 'true', attribute: 'true', crs: 'EPSG:4326',
    geomFilter: `BOX(${lon - dLon},${lat - dLat},${lon + dLon},${lat + dLat})`,
    key: env.VWORLD_KEY, domain: env.VWORLD_DOMAIN || '' });
  const j = await getJson(`${VW}/req/data?${q}`);
  const res = j.response || {};
  if (res.status === 'NOT_FOUND') return { list: [] };
  if (res.status !== 'OK') throw bad('브이월드: ' + ((res.error && res.error.text) || res.status || '응답 오류'), 502);
  const feats = (res.result && res.result.featureCollection && res.result.featureCollection.features) || [];
  return {
    list: feats.map(f => {
      const p = f.properties || {}, g = f.geometry || {};
      // MultiPolygon → 바깥 고리만 [[lon,lat],...] 목록으로
      const rings = g.type === 'MultiPolygon' ? g.coordinates.map(pg => pg[0]) : g.type === 'Polygon' ? [g.coordinates[0]] : [];
      return { pnu: p.pnu, jibun: p.jibun, addr: p.addr, jiga: num(p.jiga), gosi: p.gosi_year ? `${p.gosi_year}.${p.gosi_month || ''}` : '',
        rings: rings.map(rg => rg.map(([x, y]) => [+(+x).toFixed(7), +(+y).toFixed(7)])) };
    }),
  };
}

async function detail(u, env) {
  const pnu = (u.searchParams.get('pnu') || '').trim();
  if (!/^\d{19}$/.test(pnu)) throw bad('PNU는 19자리 숫자입니다.');
  const onlyBld = u.searchParams.get('only') === 'bld';
  const vk = !onlyBld && env.VWORLD_KEY;
  const vq = extra => new URLSearchParams({ pnu, format: 'json', numOfRows: '50', pageNo: '1', key: env.VWORLD_KEY || '', domain: env.VWORLD_DOMAIN || '', ...extra });
  const tasks = {
    ladfrl: vk ? getJson(`${VW}/ned/data/ladfrlList?${vq()}`) : null,
    price: vk ? getJson(`${VW}/ned/data/getIndvdLandPriceAttr?${vq()}`) : null,
    use: vk ? getJson(`${VW}/ned/data/getLandUseAttr?${vq({ cnflcAt: '1' })}`) : null,
    bld: env.DATA_GO_KR_KEY ? getJson(`${BLD}?${new URLSearchParams({
      serviceKey: env.DATA_GO_KR_KEY, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10),
      platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19),
      _type: 'json', numOfRows: '100', pageNo: '1' })}`) : null,
  };
  const keys = Object.keys(tasks), got = await Promise.allSettled(keys.map(k => tasks[k]));
  const R = {}, err = {};
  keys.forEach((k, i) => { if (got[i].status === 'fulfilled') R[k] = got[i].value; else err[k] = String(got[i].reason && got[i].reason.message || got[i].reason); });
  const land = (firstArr(R.ladfrl) || [])[0] || {};
  const prices = (firstArr(R.price) || []).map(x => ({ year: x.stdrYear, month: x.stdrMt, won: num(x.pblntfPclnd) }))
    .filter(x => x.won !== null).sort((a, b) => String(b.year).localeCompare(String(a.year))).slice(0, 5);
  const uses = [...new Set((firstArr(R.use) || []).map(x => x.prposAreaDstrcCodeNm).filter(Boolean))];
  let items = R.bld && R.bld.response && R.bld.response.body && R.bld.response.body.items;
  items = items && items.item ? (Array.isArray(items.item) ? items.item : [items.item]) : [];
  return {
    pnu,
    jimok: land.lndcgrCodeNm || null, area: num(land.lndpclAr),
    prices, uses,
    bld: items.map(b => ({ name: b.bldNm || '', dong: b.dongNm || '', purpose: b.mainPurpsCdNm || '', struct: b.strctCdNm || '',
      roof: b.roofCdNm || '', arch: num(b.archArea), tot: num(b.totArea), floors: num(b.grndFlrCnt), apr: b.useAprDay || '',
      kind: b.regstrKindCdNm || '' })),
    err,
  };
}
