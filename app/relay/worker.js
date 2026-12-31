// 앱뷰어 토지정보 중계 서버 (Cloudflare Workers) — V4.8 / 2026-12-31
// V4.8: 전력시설 월별 저장본(저장소 KV 바인딩 PVKV 필요 · 정기 실행 Cron Trigger 필요, 권장 "5 * * * *" = 매시 5분)
//       ① 정기 실행이 매달 처음 며칠 동안 한 번에 조금씩(실행마다 최대 8건 · 25초) 전국 자료를 미리 받아 저장(40일 보관)
//          - 한전 분산전원연계정보: 시도 19개(구·신 강원·전북 코드 모두) 원문 그대로 → pwr/kepm/{시도}
//          - 오픈스트리트맵 전력선·변전소: 전국 0.5° 칸 143개(북위 33~38.5 · 동경 124.5~131) 원문 그대로 → pwr/ovp/{칸}
//          - 받은 글을 풀지 않고 그대로 저장(무료 요금제 계산 시간 1회 10 ms 안)
//       ② GET /pwrovp?t=37.0_127.0 → 저장본 원문(없으면 404) · GET /pwrkep?metroCd=41 → 시도 원문(없으면 404)
//       ③ /kepco: 시군구 결과를 35일 저장해 다시 씀(&fresh=1 이면 원본을 새로 받아 저장본도 바꿈 · &cache=only 면 저장본만)
//       ④ /ping에 저장 진행 상태(pwr)
// V4.7: ① /asos 일조시간·가조시간·일조율(연·월)과 월별 일사 추가(저장 키 asos2 — 예전 저장분과 섞이지 않게)
//       ② /mois 행정안전부 법정동별(행정동 통반단위) 주민등록 인구·세대(DATA_GO_KR_KEY 공용, 15108071 활용신청 필요) — 월 1회 갱신, 30일 저장
//       ③ /sgis 통계청 SGIS 읍면동 총인구·가구·평균연령·인구밀도(SGIS_KEY·SGIS_SECRET 비밀값, 연 단위) — 1년 저장
//       ④ /apitest에 mois·sgis 점검 추가 · /ping에 sgis 키 여부
// V4.6: 에너지연 일사량 첫 조회 빠르게 — 2022년 12일(매월 15일)로 먼저 값을 돌려주고, 2020·2021년 24일은 응답 뒤에 받아
//       36일 값으로 저장(다음 조회부터 36일 값). 저장은 KV(PVKV) 우선, 없으면 Cache API
// V4.5: 속도 개선 — ① 저장소(KV, 바인딩 이름 PVKV)가 연결돼 있으면 일사량·ASOS·시장가·전기사용량·실거래가·조례를 KV에 저장해 다시 씀
//        (연결 안 돼 있으면 예전처럼 Cache API 시도 — workers.dev 주소에서는 동작하지 않을 수 있음)
//       ② 조례: 목록 검색 2회를 동시에, 결과는 하루 저장
// V4.4: 공공데이터포털 API 5종 추가(DATA_GO_KR_KEY 공용, 각 서비스 활용신청 필요)
//   /bld2  건축HUB 총괄표제부(BldRgstHubService) + 건축인허가 기본개요(ArchPmsHubService)
//   /elec  건축HUB 건물에너지정보 — 지번별 월 전기사용량(최근 12개월, 2개월 전까지)
//   /ghi   한국에너지기술연구원 태양에너지 시공간 자원정보 — 부지 위치 일사량(2020~2022, 매월 15일 표본 36일, 30일 저장)
//   /asos  기상청 ASOS 일자료 — 가장 가까운 일사 관측소의 작년 합계일사(보조, 30일 저장)
//   /mkt   전력거래소 SMP(하루전 계통한계가격) + REC 현물시장 — 최신 평균(6시간 저장)
//   /apitest 위 API를 한 번씩 시험 호출해 성공·실패 사유·걸린 시간을 표로 돌려줌(배포 후 점검용)
//   기능(오퍼레이션) 이름이 기관 안내에 없거나 바뀌는 경우를 대비해 후보 이름을 차례로 시도하고, 맞은 이름을 기억함
// V4.2: 건축물대장 표제부에 기타용도(etc)·허가일(pms)·착공일(stc)·세대(hh)·가구(fm)·호수(ho) 추가 — 앱 V7.2 「건물 정보」 목록에 표시(같은 응답, 요청 늘지 않음)
// V4.1: 건축물대장 표제부에 대지면적(plat)·건폐율(bc)·용적률(vl)·주/부속 구분(atch) 추가 — 앱 V7.0이 건물 정보에 표시
// V4.0: /ovp — 오픈스트리트맵(Overpass) 대리 조회: 서버 3곳을 차례로 시도(각 25초), 오류 화면(XML·HTML)은 한 줄 이유로, 같은 질의는 Cloudflare 캐시에 하루 저장
// V3.9: /trade 달별 결과를 Cloudflare 캐시에 저장(지난 달 30일·이번 달 1일) → 공공데이터포털 호출 한도 절약, 한도 초과(LIMITED_NUMBER)면 즉시 멈추고 429로 안내 / /ping에 ecvamDomain 표시 / /ecvam: 국토환경성 오픈API는 브라우저 스크립트 방식이라 서버 대리 조회 불가 — 앱(V4.8)이 직접 조회
// V3.7: 건축물대장 「자료 없음」을 실패가 아닌 0동으로 처리·실패 사유 전달·1회 재시도 / /eco(국립생태원 생태자연도 WFS, DATA_GO_KR_KEY 공용) / /ecvam(국토환경성평가지도 WMS 등급 조회, ECVAM_KEY)
// V3.3: 행위제한 「검색결과 없음」이면 토지이음에 등록된 「발전」 관련 행위 이름(예: 발전시설, 발전소로 사용되는 건축물)으로 다시 조회
// V3.1: /trade 추가(국토교통부 토지 매매 실거래가, DATA_GO_KR_KEY 공용 — 공공데이터포털 「국토교통부_토지 매매 실거래가 자료」 활용신청 필요), 행위제한 「검색결과 없음」 진단(다른 행위 이름 후보)
// V4.3: /atch 추가(건축물대장 부속지번 — 대장 건물이 없는 필지가 다른 선택 필지 대장에 부속 지번으로 들어 있는지 확인)
// V2.9.1: 행위제한은 「토지이용행위 조회(DTsearchLunCd)」로 공식 행위 이름을 먼저 찾아 조회, 응답 항목(UNAME·UCODE_REF_LAW_NM·NODE_DESC) 반영 / /bldMany 추가(여러 필지 건축물대장 주용도 일괄)
// V2.9: 행위제한 요청을 동시에 보내지 않고 차례로(간격 0.35초), 초당 제한 오류 시 1초 뒤 1회 재시도, 「태양광」으로 못 찾을 때만 「발전시설」
// V2.8.3: 행위제한 필수 변수 landUseNm(행위 이름: 태양광·발전시설) 추가, ERROR_CODE 응답을 오류로 처리
// V2.8.2: 행위제한 응답 EUC-KR 해독·구조 무관 해석·진단(raw), 조례는 최신 시행본 선택·본문 진단
// V2.8: 국토교통부 토지이용규제정보서비스(행위제한) 조회 경로 /act 추가 (DATA_GO_KR_KEY 공용, 공공데이터포털 활용신청 필요)
// V2.7: 법제처 자치법규(도시·군계획 조례) 조회 경로 /ordin 추가 (환경변수 LAW_OC = 법제처 Open API 신청 이메일의 @ 앞부분)
// V2.6: 한전 전력데이터 개방포털 「분산전원연계정보」 조회 경로 /kepco 추가 (환경변수 KEPCO_KEY, 40자리 키)
// V1.4: 브이월드는 해외 IP(Cloudflare 포함)를 차단하므로 앱이 휴대폰에서 직접 조회함. 이 서버는 건축물대장(공공데이터포털) 조회용.
//       주소 끝 '/' 허용, 첫 주소(/)에서 안내 표시, /detail?only=bld 이면 브이월드 호출 생략.
// 역할: ① API 인증키를 휴대폰 앱에 노출하지 않음 ② 브라우저 교차 출처(CORS) 허용 ③ 세 기관 응답을 한 번에 정리
// 환경변수(Workers › Settings › Variables, 키는 "Secret"으로 등록):
//   VWORLD_KEY     브이월드 인증키        VWORLD_DOMAIN  브이월드에 등록한 서비스 URL (예: https://사용자명.github.io)
//   DATA_GO_KR_KEY 공공데이터포털 일반 인증키(Decoding 값)   ALLOWED_ORIGIN 앱 주소의 출처 (예: https://사용자명.github.io)
//   ECVAM_KEY      국토환경성평가지도 오픈API 인증키(선택)  ECVAM_DOMAIN  그 사이트에 등록한 사용 URL (없으면 ALLOWED_ORIGIN 첫 값)
// 경로: GET /parcels?lat=&lon=&r=  → 주변 필지(지번·주소·공시지가·경계)
//       GET /detail?pnu=           → 지목·면적·공시지가 이력·용도지역·건축물대장 표제부
// 소유자 등 개인정보는 요청하지 않으며, 응답은 저장하지 않음(Cache-Control: no-store).
const VW = 'https://api.vworld.kr';
const BLD = 'https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo';
const BLD_ATCH = 'https://apis.data.go.kr/1613000/BldRgstHubService/getBrAtchJibunInfo';

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(pwrCron(env)); },
  async fetch(req, env, ctx) {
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
      if (path.endsWith('/kepco')) return out(await kepco(u, env));
      if (path.endsWith('/pwrovp') || path.endsWith('/pwrkep')) return await pwrRaw(u, env, path.endsWith('/pwrovp') ? 'ovp' : 'kepm', cors);
      if (path.endsWith('/ordin')) return out(await ordin(u, env));
      if (path.endsWith('/act')) return out(await act(u, env));
      if (path.endsWith('/bldMany')) return out(await bldMany(u, env));
      if (path.endsWith('/atch')) return out(await atch(u, env));
      if (path.endsWith('/trade')) return out(await trade(u, env));
      if (path.endsWith('/eco')) return out(await eco(u, env));
      if (path.endsWith('/ecvam')) return out(await ecvam(u, env));
      if (path.endsWith('/ovp')) return out(await ovpRelay(req, u));
      if (path.endsWith('/bld2')) return out(await bld2(u, env));
      if (path.endsWith('/elec')) return out(await elec(u, env));
      if (path.endsWith('/ghi')) return out(await ghiKier(u, env, ctx));
      if (path.endsWith('/asos')) return out(await asos(u, env));
      if (path.endsWith('/mkt')) return out(await mkt(u, env));
      if (path.endsWith('/mois')) return out(await mois(u, env));
      if (path.endsWith('/sgis')) return out(await sgis(u, env));
      if (path.endsWith('/apitest')) return out(await apitest(u, env));
      if (path.endsWith('/ping')) return out({ ok: true, ver: '4.8', kv: !!env.PVKV, pwr: await pwrStateGet(env), apis79: ['bld2', 'elec', 'ghi', 'asos', 'mkt', 'mois', 'sgis', 'apitest'], sgis: !!(env.SGIS_KEY && env.SGIS_SECRET), vworld: !!env.VWORLD_KEY, data: !!env.DATA_GO_KR_KEY, kepco: !!env.KEPCO_KEY, law: !!env.LAW_OC, ecvam: !!env.ECVAM_KEY, ecvamDomain: env.ECVAM_DOMAIN || '', origin: env.ALLOWED_ORIGIN || '(제한 없음)' });
      if (path === '/') return out({ ok: true, ver: '4.8', msg: '중계 서버가 동작 중입니다. 점검은 주소 끝에 /ping 을 붙여 여세요.' });
      return out({ error: '경로 없음: /parcels, /detail, /kepco, /pwrovp, /pwrkep, /ordin, /act, /bldMany, /atch, /trade, /eco, /ecvam, /ovp, /bld2, /elec, /ghi, /asos, /mkt, /mois, /sgis, /apitest, /ping' }, 404);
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
    bld: env.DATA_GO_KR_KEY ? bldGet(pnu, env, 100) : null,
  };
  const keys = Object.keys(tasks), got = await Promise.allSettled(keys.map(k => tasks[k]));
  const R = {}, err = {};
  keys.forEach((k, i) => { if (got[i].status === 'fulfilled') R[k] = got[i].value; else err[k] = String(got[i].reason && got[i].reason.message || got[i].reason); });
  const land = (firstArr(R.ladfrl) || [])[0] || {};
  const prices = (firstArr(R.price) || []).map(x => ({ year: x.stdrYear, month: x.stdrMt, won: num(x.pblntfPclnd) }))
    .filter(x => x.won !== null).sort((a, b) => String(b.year).localeCompare(String(a.year))).slice(0, 5);
  const uses = [...new Set((firstArr(R.use) || []).map(x => x.prposAreaDstrcCodeNm).filter(Boolean))];
  const items = R.bld || [];
  return {
    pnu,
    jimok: land.lndcgrCodeNm || null, area: num(land.lndpclAr),
    prices, uses,
    bld: items.map(b => ({ name: b.bldNm || '', dong: b.dongNm || '', purpose: b.mainPurpsCdNm || '', struct: b.strctCdNm || '',
      roof: b.roofCdNm || '', arch: num(b.archArea), tot: num(b.totArea), floors: num(b.grndFlrCnt), ugrnd: num(b.ugrndFlrCnt), heit: num(b.heit), apr: b.useAprDay || '',
      kind: b.regstrKindCdNm || '', plat: num(b.platArea), bc: num(b.bcRat), vl: num(b.vlRat), atch: b.mainAtchGbCdNm || '', etc: b.etcPurps || '', pms: b.pmsDay || '', stc: b.stcnsDay || '', hh: num(b.hhldCnt), fm: num(b.fmlyCnt), ho: num(b.hoCnt) })),
    err,
  };
}

// 한전 분산전원연계정보(전력데이터 개방포털). 법정동 시도코드 2자리(metroCd) + 시군구코드 3자리(cityCd)로 조회.
// 응답 항목 이름이 바뀌어도 쓸 수 있게 원본(raw)을 함께 돌려줌.
async function kepco(u, env) {
  const metroCd0 = (u.searchParams.get('metroCd') || '').replace(/\D/g, ''), cityCd0 = (u.searchParams.get('cityCd') || '').replace(/\D/g, '');
  const ck = `kep/${metroCd0}/${cityCd0 || 'all'}`, fresh = u.searchParams.get('fresh') === '1', only = u.searchParams.get('cache') === 'only';
  if (!fresh && env.PVKV) { try { const h = await env.PVKV.get('c/' + ck, 'json'); if (h) { h.cached = 'kv'; return h; } } catch (e) {} }
  if (only) throw bad('저장본 없음', 404);
  const o = await kepcoLive(u, env);
  if (env.PVKV && o && o.list) { try { await env.PVKV.put('c/' + ck, JSON.stringify(o), { expirationTtl: 35 * 86400 }); } catch (e) {} }
  return o;
}
async function kepcoLive(u, env) {
  if (!env.KEPCO_KEY) throw bad('KEPCO_KEY 미설정 — 한전 전력데이터 개방포털 인증키를 Secret으로 넣으세요.', 500);
  const metroCd = (u.searchParams.get('metroCd') || '').replace(/\D/g, ''), cityCd = (u.searchParams.get('cityCd') || '').replace(/\D/g, '');
  if (metroCd.length !== 2) throw bad('metroCd는 2자리 숫자입니다.');
  const q = new URLSearchParams({ metroCd, apiKey: env.KEPCO_KEY, returnType: 'json' });
  if (cityCd) q.set('cityCd', cityCd);
  const r = await fetch(`https://bigdata.kepco.co.kr/openapi/v1/dispersedGeneration.do?${q}`, { headers: { Accept: 'application/json' } });
  const t = await r.text();
  if (!r.ok) throw bad(`한전 API 오류 ${r.status}${r.status === 403 ? ' (해외 서버 접속 차단 또는 키 오류 가능)' : ''}`, 502);
  let j; try { j = JSON.parse(t); } catch (e) { throw bad('한전 API가 JSON이 아닌 응답을 보냈습니다: ' + t.slice(0, 120), 502); }
  const list = firstArr(j) || [];
  return { metroCd, cityCd, n: list.length, list: list.slice(0, 600), keys: list[0] ? Object.keys(list[0]) : [], at: new Date().toISOString() };
}

// V2.7 법제처 자치법규: 시·군 이름으로 도시·군계획 조례를 찾아 「태양」이 들어간 조문만 돌려줌
const LAW = 'https://www.law.go.kr/DRF/';
function allStr(o) { if (o == null) return ''; if (typeof o !== 'object') return String(o); return (Array.isArray(o) ? o : Object.values(o)).map(allStr).filter(Boolean).join('\n'); }
function pick(o, re) { for (const k of Object.keys(o || {})) if (re.test(k) && o[k] != null && typeof o[k] !== 'object') return String(o[k]); return ''; }
function arts(o, acc = []) {   // 조문·별표처럼 '내용' 키를 가진 객체를 모음(응답 구조가 달라도 동작)
  if (!o || typeof o !== 'object') return acc;
  if (Array.isArray(o)) { o.forEach(x => arts(x, acc)); return acc; }
  const ks = Object.keys(o);
  if (ks.some(k => /(조|조문|별표)내용$/.test(k))) { acc.push({ no: pick(o, /^(조문번호|조번호|별표번호)$/), title: pick(o, /(조제목|조문제목|별표제목)$/), text: allStr(o).slice(0, 6000) }); return acc; }
  ks.forEach(k => arts(o[k], acc)); return acc;
}
async function ordin(u, env) {
  if (!env.LAW_OC) throw bad('LAW_OC 미설정 — 법제처 Open API 신청 때 쓴 이메일의 @ 앞부분을 Secret으로 넣으세요.', 500);
  const sgg = (u.searchParams.get('sgg') || '').trim().slice(0, 20);
  if (!sgg) throw bad('sgg(시·군 이름)가 필요합니다.');
  const find = async q => {
    const r = await fetch(`${LAW}lawSearch.do?` + new URLSearchParams({ OC: env.LAW_OC, target: 'ordin', type: 'JSON', query: q, display: '50' }));
    const t = await r.text(); if (!r.ok) throw bad(`법제처 API 오류 ${r.status}`, 502);
    let j; try { j = JSON.parse(t); } catch (e) { throw bad('법제처 API가 JSON이 아닌 응답을 보냈습니다(OC 미승인·해외 차단 가능): ' + t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120), 502); }
    return (firstArr(j) || []).map(o => ({ name: pick(o, /^자치법규명$/), seq: pick(o, /자치법규일련번호|^MST$/i), org: pick(o, /지자체기관명/), ef: pick(o, /시행일자/), link: pick(o, /상세링크/) }));
  };
  return cachedE(env, `ordin/${encodeURIComponent(sgg)}`, 86400, async () => {
  const [L1, L2] = await Promise.all([find(sgg + ' 계획 조례'), find(sgg + ' 태양')]);   // V4.5: 두 검색을 동시에
  const L = [...L1, ...L2];
  const mine = L.filter(o => o.name.replace(/\s/g, '').startsWith(sgg) || o.org.includes(sgg));
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  const main = mine.filter(o => /(도시|군)계획\s*조례$/.test(o.name)).sort((a, b) => ((b.ef <= today) - (a.ef <= today)) || String(b.ef).localeCompare(String(a.ef)))[0] || null;
  const toLink = o => 'https://www.law.go.kr/자치법규/' + encodeURIComponent(o.name.replace(/\s/g, ''));
  const seen = new Set(main ? [main.name] : []);
  const others = mine.filter(o => /태양|개발행위|(도시|군)계획\s*조례/.test(o.name) && !seen.has(o.name) && seen.add(o.name)).slice(0, 6).map(o => ({ name: o.name, link: toLink(o) }));
  if (!main) return { sgg, name: '', arts: [], total: 0, others };
  const r = await fetch(`${LAW}lawService.do?` + new URLSearchParams({ OC: env.LAW_OC, target: 'ordin', MST: main.seq, type: 'JSON' }));
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { throw bad('조례 본문을 읽지 못했습니다: ' + t.slice(0, 100), 502); }
  const A = arts(j), rawHit = (t.match(/태양/g) || []).length;
  return { sgg, name: main.name, ef: main.ef, seq: main.seq, rawHit, versions: mine.filter(o => o.name === main.name).map(o => o.ef), link: toLink(main), total: A.length, arts: A.filter(a => /태양/.test(a.text)).slice(0, 12), others, at: new Date().toISOString() };
  });
}

// V2.8 지역·지구별 행위제한: 시군구(areaCd 5자리) × 지역지구코드(ucode, 예 UQA110) → 태양광·발전 관련 행위만 추림
const ACT = 'https://apis.data.go.kr/1613000/arLandUseInfoService/DTarLandUseInfo';
async function decodeKr(r) {
  const buf = await r.arrayBuffer(), head = new TextDecoder('utf-8').decode(buf.slice(0, 200));
  if (/euc-kr|ks_c_5601|cp949/i.test(head + (r.headers.get('content-type') || ''))) { try { return new TextDecoder('euc-kr').decode(buf); } catch (e) {} }
  return new TextDecoder('utf-8').decode(buf);
}
function xmlItems(t) {
  let blocks = t.match(/<item>[\s\S]*?<\/item>/g) || t.match(/<field>[\s\S]*?<\/field>/g);
  if (!blocks) { // 구조를 모를 때: 잎 태그만 2개 이상 가진 요소를 한 건으로 봄
    blocks = []; const re = /<([A-Za-z_][\w]*)>((?:\s*<([A-Za-z_][\w]*)>[^<]*<\/\3>){2,}\s*)<\/\1>/g; let m; while ((m = re.exec(t))) blocks.push(m[0]);
  }
  return blocks.map(b => { const o = {}; b.replace(/<([A-Za-z_][\w]*)>([^<]*)<\/\1>/g, (_, k, v) => { o[k] = v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim(); return ''; }); return o; });
}
const fk = (o, re) => { for (const k of Object.keys(o)) if (re.test(k) && o[k]) return o[k]; return ''; };
async function act(u, env) {
  if (!env.DATA_GO_KR_KEY) throw bad('DATA_GO_KR_KEY 미설정', 500);
  const areaCd = (u.searchParams.get('areaCd') || '').replace(/\D/g, '').slice(0, 5);
  const codes = (u.searchParams.get('ucode') || '').split(',').map(s => s.trim()).filter(c => /^[A-Z0-9]{6}$/.test(c)).slice(0, 10);
  if (areaCd.length !== 5 || !codes.length) throw bad('areaCd(5자리)와 ucode(지역지구코드)가 필요합니다.');
  const kw = /태양|발전|전기공급|공작물|개발행위/;
  const rows = [], keys = new Set(), noHit = []; let total = 0, errs = [], raw = '';
  const LUN = ACT.replace('DTarLandUseInfo', 'DTsearchLunCd');
  let NAMES = [], lunRaw = '';
  try {
    const r = await fetch(`${LUN}?${new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, landUseNm: '태양광', numOfRows: '50', pageNo: '1', pageNum: '1' })}`);
    const t = await decodeKr(r); lunRaw = t.slice(0, 500);
    for (const o of xmlItems(t)) for (const [k, v] of Object.entries(o)) if (/NM|Nm|nm/.test(k) && /태양/.test(v) && !NAMES.includes(v)) NAMES.push(v);
  } catch (e) { lunRaw = 'ERR ' + e.message; }
  NAMES = NAMES.slice(0, 3); const lunNames = NAMES.slice();
  if (!NAMES.length) NAMES = ['태양광발전시설', '태양광'];
  await new Promise(r => setTimeout(r, 350));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const call = async (c, nm) => {
    const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, areaCd, ucodeList: c, landUseNm: nm, numOfRows: '100', pageNo: '1', pageNum: '1' });
    for (let k = 0; k < 2; k++) {
      const r = await fetch(`${ACT}?${q}`); const t = await decodeKr(r);
      if (/요청제한|LIMITED_NUMBER|EXCEEDS/.test(t) && k === 0) { await sleep(1100); continue; }
      return { r, t };
    }
  };
  const runNames = async (NAMES) => {
  for (const c of codes) {
    let found = false;
    for (const nm of NAMES) {
      if (found) break;
      const { r, t } = await call(c, nm); if (!raw) raw = t.slice(0, 700); await sleep(350);
      if (!r.ok || /<returnAuthMsg>|SERVICE_KEY_IS_NOT_REGISTERED|SERVICE ERROR/.test(t)) {
        errs.push(c + ': ' + ((t.match(/<returnAuthMsg>([^<]*)/) || t.match(/<resultMsg>([^<]*)/) || [, r.status])[1])); continue; }
      for (const o of xmlItems(t)) {
        if (o.ERROR_CODE || o.ERROR_MSG) { errs.push(`${c}/${nm}: ${o.ERROR_CODE || ''} ${o.ERROR_MSG || ''}`.trim()); continue; }
        total++; Object.keys(o).forEach(k => keys.add(k));
        const desc = (o.NODE_DESC || fk(o, /desc|cond|조건|rmk|cn$/i) || '').trim();
        if (/검색결과\s*없음/.test(desc)) { noHit.push(c + '/' + nm); continue; }
        found = true;
        const ok = fk(o, /posbl|possible|able|perm|result|ynNm|가능|여부|lmt|rstrct/i) || (/불가|금지|할 수 없/.test(desc) ? '불가' : /조례|허가|조건|이하|이상|경우/.test(desc) ? '조건부(원문 확인)' : /가능|허용|할 수 있/.test(desc) ? '가능' : '원문 확인');
        rows.push({ code: c, zone: o.UNAME || fk(o, /uname|ucodeNm|zone|지역지구/i) || c, act: o.LAND_USE_NM || fk(o, /landUseNm|luNm|actNm|행위/i) || nm,
          ok, cond: desc.slice(0, 400), law: (o.UCODE_REF_LAW_NM || fk(o, /law|법령|조항/i) || '').slice(0, 120) });
      }
    }
  }
  };
  await runNames(NAMES);
  if (!rows.length && errs.length >= codes.length * NAMES.length) throw bad('토지이용규제정보서비스 오류 — ' + errs.join(' / ') + ' (공공데이터포털에서 「국토교통부_토지이용규제정보서비스」 활용신청 필요)', 502);
  let alt = [];
  if (!rows.length && noHit.length) { // V3.1 진단: 「검색결과 없음」뿐이면 다른 행위 이름 후보를 찾아 돌려줌
    for (const w of ['발전', '전기', '공작물']) {
      try { const r = await fetch(`${LUN}?${new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, landUseNm: w, numOfRows: '50', pageNo: '1', pageNum: '1' })}`); const t = await decodeKr(r);
        for (const o of xmlItems(t)) for (const [k, v] of Object.entries(o)) if (/NM|Nm|nm/.test(k) && v && v.length < 40 && !alt.includes(v) && !NAMES.includes(v)) alt.push(v);
      } catch (e) {}
      await sleep(350);
    }
    alt = alt.slice(0, 15);
    // V3.3: 진단에서 찾은 「발전」 행위 이름으로 다시 조회
    const alt2 = alt.filter(n => /발전/.test(n)).slice(0, 3);
    if (alt2.length) { noHit.length = 0; await runNames(alt2); if (rows.length) NAMES.push(...alt2.filter(n => !NAMES.includes(n))); }
  }
  const seen = new Set();
  return { alt, areaCd, codes, total, rows: rows.filter(r => { const k = r.code + r.act + r.ok; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 80), keys: [...keys], errs: errs.slice(0, 8), names: NAMES, lunNames, noHit: noHit.slice(0, 20), lunRaw: lunNames.length ? undefined : lunRaw, raw: rows.length ? undefined : raw, at: new Date().toISOString() };
}

// V2.9.1 여러 필지 건축물대장 주용도 일괄 조회(주변 주택 판별용) — pnus=19자리,… 최대 40필지, 4건씩 나눠 간격 두고 조회
async function bldMany(u, env) {
  if (!env.DATA_GO_KR_KEY) throw bad('DATA_GO_KR_KEY 미설정', 500);
  const P = [...new Set((u.searchParams.get('pnus') || '').split(',').map(s => s.trim()).filter(p => /^\d{19}$/.test(p)))].slice(0, 40);
  if (!P.length) throw bad('pnus(19자리 필지 고유번호 목록)가 필요합니다.');
  const res = {}, errs = [];
  const one = async pnu => {
    const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0',
      bun: pnu.slice(11, 15), ji: pnu.slice(15, 19), _type: 'json', numOfRows: '50', pageNo: '1' });
    try { const it = await bldGet(pnu, env, 50);
      res[pnu] = it.map(b => b.mainPurpsCdNm || '').filter(Boolean);
    } catch (e) { errs.push(pnu + ': ' + e.message); }
  };
  for (let i = 0; i < P.length; i += 4) { await Promise.all(P.slice(i, i + 4).map(one)); await new Promise(r => setTimeout(r, 250)); }
  return { n: P.length, res, errs: errs.slice(0, 5), at: new Date().toISOString() };
}

// V3.1 토지 매매 실거래가(국토교통부) — lawd=시군구 5자리, months=최근 개월 수(최대 24). 지번 일부는 원자료에서 가려져 옴. 저장하지 않음.
const RTMS = 'https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade';
async function trade(u, env) {
  if (!env.DATA_GO_KR_KEY) throw bad('DATA_GO_KR_KEY 미설정', 500);
  const lawd = (u.searchParams.get('lawd') || '').replace(/\D/g, '').slice(0, 5), months = Math.min(24, Math.max(1, +(u.searchParams.get('months') || 24)));
  if (lawd.length !== 5) throw bad('lawd(시군구 5자리)가 필요합니다.');
  const now = new Date(Date.now() + 9 * 3600e3), yms = [];
  for (let i = 0; i < months; i++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); yms.push(d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0')); }
  const items = [], errs = [], keys = new Set(); let raw = '';
  const num = v => +String(v || '').replace(/[^\d.]/g, '') || 0;
  let quota = false, cached = 0;
  const cache = (typeof caches !== 'undefined' && caches.default) || null, thisYm = yms[0];
  const one = async ym => {
    if (quota) return;
    const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, LAWD_CD: lawd, DEAL_YMD: ym, numOfRows: '1000', pageNo: '1' });
    const ck = new Request(`https://pv-cache.local/trade/${lawd}/${ym}`);
    try { let t = null, r = null;
      if (env.PVKV) { try { const h = await env.PVKV.get(`trade/${lawd}/${ym}`); if (h !== null) { t = h; cached++; } } catch (e) {} }
      else if (cache) { const hit = await cache.match(ck); if (hit) { t = await hit.text(); cached++; } }
      if (t === null) { r = await fetch(`${RTMS}?${q}`); t = await decodeKr(r); }
      if (!raw) raw = t.slice(0, 400);
      if (/LIMITED_NUMBER|요청제한|EXCEEDS/.test(t)) { quota = true; errs.push(ym + ': 서비스 요청 제한 초과'); return; }
      if ((r && !r.ok) || /returnAuthMsg|SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED/.test(t)) { errs.push(ym + ': ' + ((t.match(/<returnAuthMsg>([^<]*)/) || t.match(/<resultMsg>([^<]*)/) || [, r ? r.status : '?'])[1])); return; }
      if (r && env.PVKV) { try { await env.PVKV.put(`trade/${lawd}/${ym}`, t, { expirationTtl: ym === thisYm ? 86400 : 2592000 }); } catch (e) {} }
      else if (r && cache) { try { await cache.put(ck, new Response(t, { headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'max-age=' + (ym === thisYm ? 86400 : 2592000) } })); } catch (e) {} }
      for (const o of xmlItems(t)) { Object.keys(o).forEach(k => keys.add(k));
        const y = o.dealYear || o['년'] || '', m = o.dealMonth || o['월'] || '', d = o.dealDay || o['일'] || '';
        items.push({ ymd: y ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '', umd: o.umdNm || o['법정동'] || '', jibun: o.jibun || o['지번'] || '', jimok: o.jimok || o['지목'] || '',
          use: o.landUse || o['용도지역'] || '', area: num(o.dealArea || o['거래면적']), amt: num(o.dealAmount || o['거래금액']),
          share: /지분/.test(o.shareDealingType || o['지분거래구분'] || ''), cancel: /O/.test(o.cdealType || o['해제여부'] || '') });
      }
    } catch (e) { errs.push(ym + ': ' + e.message); }
  };
  for (let i = 0; i < yms.length; i += 4) { await Promise.all(yms.slice(i, i + 4).map(one)); await new Promise(r => setTimeout(r, 200)); }
  if (quota && !items.length) throw bad('실거래 조회 한도 초과(공공데이터포털 하루 호출 한도) — 오늘은 더 조회되지 않습니다. 자정 이후 다시 하세요. 이미 받은 달은 중계 서버에 저장되어 다음부터 한도를 덜 씁니다.', 429);
  if (!items.length && errs.length >= yms.length) throw bad('토지 매매 실거래가 오류 — ' + errs.slice(0, 3).join(' / ') + ' (공공데이터포털 「국토교통부_토지 매매 실거래가 자료」 활용신청 확인)', 502);
  return { lawd, months, quota, cached, n: items.length, items: items.slice(0, 3000), keys: [...keys].slice(0, 30), errs: errs.slice(0, 5), raw: items.length ? undefined : raw };
}

// V4.3 건축물대장 부속지번: 이 지번 대장의 「부속 지번」 목록 — 대장 건물이 없는 필지가 다른 지번 대장에 함께 등록됐는지 확인
async function atch(u, env) {
  const pnu = (u.searchParams.get('pnu') || '').trim();
  if (!/^\d{19}$/.test(pnu)) throw bad('PNU는 19자리 숫자입니다.');
  if (!env.DATA_GO_KR_KEY) throw bad('DATA_GO_KR_KEY 미설정', 500);
  const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0',
    bun: pnu.slice(11, 15), ji: pnu.slice(15, 19), _type: 'json', numOfRows: '200', pageNo: '1' });
  const r = await fetch(`${BLD_ATCH}?${q}`, { headers: { Accept: 'application/json' } }); const t = await decodeKr(r);
  let it = [], j = null; try { j = JSON.parse(t); } catch (e) {}
  if (j) {
    const h = (j.response && j.response.header) || {}, code = String(h.resultCode || '00');
    if (!(code === '03' || /NODATA/i.test(h.resultMsg || ''))) {
      if (code !== '00' && code !== '0') throw bad('부속지번: ' + (h.resultMsg || code), 502);
      const x = j.response && j.response.body && j.response.body.items; it = x && x.item ? (Array.isArray(x.item) ? x.item : [x.item]) : [];
    }
  } else if (/<item>/.test(t)) it = xmlItems(t);
  else if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|NOT_REGISTERED|ACCESS_DENIED/i.test(t)) throw bad('부속지번: 건축물대장정보 서비스 활용신청·승인 확인 필요', 502);
  const p4 = v => String(v == null ? '' : v).replace(/\D/g, '').padStart(4, '0').slice(-4);
  const list = it.map(b => ({
    pnu: String(b.atchSigunguCd || '') + String(b.atchBjdongCd || '') + (String(b.atchPlatGbCd) === '1' ? '2' : '1') + p4(b.atchBun) + p4(b.atchJi),
    bldNm: b.bldNm || '', kind: b.atchRegstrGbCdNm || b.regstrKindCdNm || '' })).filter(x => /^\d{19}$/.test(x.pnu));
  return { pnu, n: list.length, list };
}

// V3.7 건축물대장 표제부: JSON·XML 어느 쪽 응답이든 해석, 「자료 없음(NODATA·03)」은 0동, 인증·승인 오류는 사유를 그대로 전달, 일시 오류는 1회 재시도
async function bldGet(pnu, env, rows) {
  const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0',
    bun: pnu.slice(11, 15), ji: pnu.slice(15, 19), _type: 'json', numOfRows: String(rows), pageNo: '1' });
  let last = '';
  for (let k = 0; k < 2; k++) {
    try {
      const r = await fetch(`${BLD}?${q}`, { headers: { Accept: 'application/json' } }); const t = await decodeKr(r);
      let j = null; try { j = JSON.parse(t); } catch (e) {}
      if (j) {
        const h = (j.response && j.response.header) || {}, code = String(h.resultCode || '00');
        if (code === '03' || /NODATA/i.test(h.resultMsg || '')) return [];
        if (code !== '00' && code !== '0') throw bad('건축물대장: ' + (h.resultMsg || code), 502);
        let it = j.response && j.response.body && j.response.body.items; it = it && it.item ? (Array.isArray(it.item) ? it.item : [it.item]) : [];
        return it;
      }
      const code = (t.match(/<(?:resultCode|returnReasonCode)>([^<]*)/) || [])[1] || '', msg = (t.match(/<(?:resultMsg|returnAuthMsg|errMsg)>([^<]*)/) || [])[1] || '';
      if (code === '03' || /NODATA/i.test(msg)) return [];
      if (/<item>/.test(t)) return xmlItems(t);
      if (/<items\s*\/>|<items>\s*<\/items>|<totalCount>0</.test(t)) return [];
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|NOT_REGISTERED|ACCESS_DENIED/i.test(t)) throw bad('건축물대장: 공공데이터포털 「국토교통부_건축HUB_건축물대장정보 서비스」 활용신청·승인 확인 필요 (' + (msg || code) + ')', 502);
      if (!r.ok) throw bad(`건축물대장 응답 오류 ${r.status}`, 502);
      throw bad('건축물대장: 해석할 수 없는 응답 — ' + t.slice(0, 80).replace(/\s+/g, ' '), 502);
    } catch (e) { last = e; if (/활용신청/.test(e.message || '')) break; await new Promise(z => setTimeout(z, 400)); }
  }
  throw last;
}

// V3.7 좌표 변환: EPSG:5186 (Korea 2000 중부원점, GRS80, TM) ↔ 경위도
const TM = { a: 6378137, f: 1 / 298.257222101, lat0: 38, lon0: 127, k0: 1, x0: 200000, y0: 600000 };
function tmMeridian(phi) { const e2 = TM.f * (2 - TM.f), e4 = e2 * e2, e6 = e4 * e2;
  return TM.a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi) + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi) - (35 * e6 / 3072) * Math.sin(6 * phi)); }
function toTM(lon, lat) { const d = Math.PI / 180, e2 = TM.f * (2 - TM.f), ep2 = e2 / (1 - e2), phi = lat * d, lam = (lon - TM.lon0) * d;
  const N = TM.a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = lam * Math.cos(phi), M = tmMeridian(phi), M0 = tmMeridian(TM.lat0 * d);
  const x = TM.x0 + TM.k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120);
  const y = TM.y0 + TM.k0 * (M - M0 + N * Math.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  return [x, y]; }
function fromTM(x, y) { const d = Math.PI / 180, e2 = TM.f * (2 - TM.f), ep2 = e2 / (1 - e2), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const M = tmMeridian(TM.lat0 * d) + (y - TM.y0) / TM.k0, mu = M / (TM.a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const N1 = TM.a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2), T1 = Math.tan(p1) ** 2, C1 = ep2 * Math.cos(p1) ** 2, R1 = TM.a * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5, D = (x - TM.x0) / (N1 * TM.k0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = TM.lon0 * d + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(p1);
  return [lon / d, lat / d]; }

// V3.7 생태자연도(국립생태원, 공공데이터포털 DATA_GO_KR_KEY): bbox=경도1,위도1,경도2,위도2 → 등급별 다각형(경위도)
const ECO = 'https://apis.data.go.kr/B553084/ecoapi/EcologyzmpService';
function parseFeatures(t) {
  const out = [];
  let j = null; try { j = JSON.parse(t); } catch (e) {}
  if (j) {
    const F = j.features || (j.response && j.response.body && (j.response.body.features || (j.response.body.items && j.response.body.items.item))) || [];
    for (const f of (Array.isArray(F) ? F : [F])) { const p = f.properties || f, g = f.geometry || null;
      const gr = p.eczm_grad ?? p.eczmGr ?? p.ECZM_GRAD ?? null; let rings = [];
      if (g && g.coordinates) rings = g.type === 'MultiPolygon' ? g.coordinates.map(pg => pg[0]) : g.type === 'Polygon' ? [g.coordinates[0]] : [];
      out.push({ gr: gr == null ? null : String(gr), rings }); }
    return { out, kind: 'json' };
  }
  const blocks = t.match(/<(?:gml:|wfs:)?(?:featureMember|member)>[\s\S]*?<\/(?:gml:|wfs:)?(?:featureMember|member)>/g) || [];
  for (const b of blocks) {
    const gr = (b.match(/<[^>]*eczm_grad[^>]*>\s*([^<\s]*)\s*</i) || [])[1] || null, rings = [];
    for (const m of b.matchAll(/<(?:gml:)?posList[^>]*>([^<]+)</g)) { const v = m[1].trim().split(/\s+/).map(Number), r = []; for (let i = 0; i + 1 < v.length; i += 2) r.push([v[i], v[i + 1]]); rings.push(r); }
    for (const m of b.matchAll(/<(?:gml:)?coordinates[^>]*>([^<]+)</g)) rings.push(m[1].trim().split(/\s+/).map(c => c.split(',').map(Number)));
    out.push({ gr, rings });
  }
  return { out, kind: 'xml' };
}
async function eco(u, env) {
  if (!env.DATA_GO_KR_KEY) throw bad('DATA_GO_KR_KEY 미설정', 500);
  const b = (u.searchParams.get('bbox') || '').split(',').map(Number);
  if (b.length !== 4 || b.some(v => !isFinite(v))) throw bad('bbox=경도1,위도1,경도2,위도2 가 필요합니다.');
  const [x1, y1] = toTM(b[0], b[1]), [x2, y2] = toTM(b[2], b[3]), X0 = Math.min(x1, x2), X1 = Math.max(x1, x2), Y0 = Math.min(y1, y2), Y1 = Math.max(y1, y2);
  const tries = [[X0, Y0, X1, Y1], [Y0, X0, Y1, X1]], diag = [];
  for (const bb of tries) {
    const q = new URLSearchParams({ ServiceKey: env.DATA_GO_KR_KEY, typeName: 'tbl_opn_eczm', bbox: bb.map(v => v.toFixed(2)).join(','), maxFeatures: '500', srsName: 'EPSG:5186' });
    let t = '';
    try { const r = await fetch(`${ECO}/wfs/getEcologyzmpWFS?${q}`); t = await decodeKr(r); diag.push(r.status + ' ' + t.slice(0, 160).replace(/\s+/g, ' '));
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|ACCESS_DENIED/i.test(t)) throw bad('생태자연도: 공공데이터포털 「국립생태원_생태자연도 서비스」 활용신청·승인 확인 필요', 502);
    } catch (e) { if (/활용신청/.test(e.message)) throw e; diag.push(String(e.message || e)); continue; }
    const P = parseFeatures(t), feats = [];
    for (const f of P.out) { const rings = [];
      for (const r of f.rings) { if (r.length < 3) continue;
        const inA = r.filter(([a, c]) => a >= X0 - 2000 && a <= X1 + 2000 && c >= Y0 - 2000 && c <= Y1 + 2000).length, inB = r.filter(([c, a]) => a >= X0 - 2000 && a <= X1 + 2000 && c >= Y0 - 2000 && c <= Y1 + 2000).length;
        rings.push(r.map(([a, c]) => inB > inA ? fromTM(c, a) : fromTM(a, c)).map(([lo, la]) => [+lo.toFixed(7), +la.toFixed(7)])); }
      if (rings.length) feats.push({ gr: f.gr, rings }); }
    if (feats.length) return { feats, n: feats.length, kind: P.kind, at: new Date().toISOString() };
  }
  return { feats: [], n: 0, diag: diag.slice(0, 4), at: new Date().toISOString() };
}

// V3.7 국토환경성평가지도(ECVAM_KEY): 경위도 점 목록의 평가등급(1~5)을 WMS GetFeatureInfo로 조회 — pts=경도:위도;경도:위도… (최대 12점)
const ECV = 'https://webgis.neins.go.kr/apiConfirm.do';
function merc(lon, lat) { return [lon * 20037508.34 / 180, Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137]; }
function gradeOf(t) {
  let j = null; try { j = JSON.parse(t); } catch (e) {}
  if (j) { const F = j.features || []; for (const f of F) { const p = f.properties || {}; for (const [k, v] of Object.entries(p)) if (/grad|grd|grade|등급|ecvam|class|val/i.test(k) && /^[1-5]$/.test(String(v).trim())) return +v; } }
  const m = t.match(/(?:grad|grd|grade|등급|ecvam|class|val)[^0-9<]{0,30}?([1-5])\b/i); return m ? +m[1] : null;
}
async function ecvam(u, env) {
  if (u.searchParams.get('legacy') !== '1') throw bad('국토환경성평가지도 오픈API는 등록 도메인의 브라우저 화면에서 스크립트로만 쓸 수 있어 중계 서버로는 조회되지 않습니다 — 앱 V4.8 이상은 앱에서 직접 조회합니다.', 410);
  if (!env.ECVAM_KEY) throw bad('ECVAM_KEY 미설정 — 국토환경성평가지도 인증키를 Secret으로 넣으세요.', 500);
  const dom = env.ECVAM_DOMAIN || (env.ALLOWED_ORIGIN || '').split(',')[0].trim() || 'https://localhost';
  const pts = (u.searchParams.get('pts') || '').split(';').map(s => s.split(':').map(Number)).filter(p => p.length === 2 && p.every(isFinite)).slice(0, 12);
  if (!pts.length) throw bad('pts=경도:위도;… 가 필요합니다.');
  const layer = u.searchParams.get('layer') || 'nem_ecvam', res = [], diag = [];
  for (const [lon, lat] of pts) {
    const [x, y] = merc(lon, lat), h = 5, bb = [x - h, y - h, x + h, y + h].map(v => v.toFixed(2)).join(',');
    let g = null;
    for (const fmt of ['application/json', 'text/plain', 'text/html']) {
      const q = new URLSearchParams({ APIKEY: env.ECVAM_KEY, DOMAIN: dom, SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetFeatureInfo', LAYERS: layer, QUERY_LAYERS: layer, STYLES: '', SRS: 'EPSG:3857', BBOX: bb, WIDTH: '101', HEIGHT: '101', X: '50', Y: '50', INFO_FORMAT: fmt, FEATURE_COUNT: '1' });
      try { const r = await fetch(`${ECV}?${q}`, { headers: { Referer: dom + '/' } }); const t = await decodeKr(r); if (diag.length < 3) diag.push(fmt + ' ' + r.status + ' ' + t.slice(0, 140).replace(/\s+/g, ' '));
        if (/인증|APIKEY|불일치/i.test(t) && !/<html/i.test(t.slice(0, 50))) throw bad('국토환경성평가지도: ' + t.slice(0, 80), 502);
        g = gradeOf(t); if (g) break; } catch (e) { if (/국토환경성평가지도:/.test(e.message)) throw e; }
    }
    res.push({ lon, lat, g });
  }
  return { pts: res, layer, diag: res.some(o => o.g) ? undefined : diag, at: new Date().toISOString() };
}

// V4.0 오픈스트리트맵(Overpass) 대리 조회 — 브라우저에서 공개 서버가 자주 무응답이라 서버에서 대신 묻고 하루 저장
const OVPS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
async function ovpRelay(req, u) {
  let q = u.searchParams.get('data') || '';
  if (!q && req.method === 'POST') { const t = await req.text(); q = new URLSearchParams(t).get('data') || ''; }
  if (!q || q.length > 4000 || !/\[out:json\]/.test(q)) throw bad('질의(data)가 없거나 형식이 맞지 않습니다.');
  const dg = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(q)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const cache = (typeof caches !== 'undefined' && caches.default) || null, ck = new Request('https://pv-cache.local/ovp/' + dg);
  if (cache) { const hit = await cache.match(ck); if (hit) { const j = await hit.json(); j.cached = true; return j; } }
  const errs = [];
  for (const sv of OVPS) {
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 25000);
    try {
      const r = await fetch(sv, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pv-site-review/4.0 (Cloudflare Worker)' }, body: 'data=' + encodeURIComponent(q), signal: ac.signal });
      const t = await r.text();
      if (!r.ok || /^\s*</.test(t)) { errs.push(sv.split('/')[2] + ': ' + (/rate_limited|Too Many/.test(t) || r.status === 429 ? '요청 과다' : /timeout|runtime error|Dispatcher/.test(t) ? '처리 시간 초과' : '오류 ' + r.status)); continue; }
      const j = JSON.parse(t); j.server = sv.split('/')[2];
      if (cache) { try { await cache.put(ck, new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' } })); } catch (e) {} }
      return j;
    } catch (e) { errs.push(sv.split('/')[2] + ': ' + (e.name === 'AbortError' ? '응답 없음(25초)' : e.message)); }
    finally { clearTimeout(tm); }
  }
  throw bad('오픈스트리트맵 서버 3곳 모두 실패 — ' + errs.join(' / '), 502);
}

// ===================== V4.4 공공데이터포털 API 추가 =====================
const DGO = 'https://apis.data.go.kr';
const OPS = {};   // 서비스별로 맞은 기능 이름 기억(같은 서버 인스턴스 동안)
const NOT_OP = /API not found|Unexpected errors|NO_OPENAPI_SERVICE|<title>404|Not Found|요청한 오픈API 서비스가 존재하지/i;
const AUTH = /SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|NOT_REGISTERED|ACCESS_DENIED|PERMISSION_DENIED|DEADLINE_HAS_EXPIRED/i;
function itemsOf(t) {
  let j = null; try { j = JSON.parse(t); } catch (e) {}
  if (j) {
    const h = (j.response && j.response.header) || j.header || {}, code = String(h.resultCode ?? '00'), msg = h.resultMsg || '';
    if (code === '03' || /NODATA/i.test(msg)) return { items: [], code: '03', msg };
    let it = (j.response && j.response.body && j.response.body.items) || (j.body && j.body.items) || null;
    if (it && it.item !== undefined) it = it.item;
    if (it && !Array.isArray(it)) it = typeof it === 'object' ? [it] : [];
    if (!it) it = firstArr(j) || [];
    return { items: it, code, msg };
  }
  const code = (t.match(/<(?:resultCode|returnReasonCode)>([^<]*)/) || [])[1] || '', msg = (t.match(/<(?:resultMsg|returnAuthMsg|errMsg)>([^<]*)/) || [])[1] || '';
  if (code === '03' || /NODATA/i.test(msg)) return { items: [], code: '03', msg };
  if (/<item>/.test(t)) return { items: xmlItems(t), code: code || '00', msg };
  return { items: /<items\s*\/>|<items>\s*<\/items>|<totalCount>0</.test(t) ? [] : null, code, msg, raw: t.slice(0, 160).replace(/\s+/g, ' ') };
}
// svc: 'B552115/SmpWithForecastDemand' 같은 서비스 경로, ops: 기능 이름 후보('' = 서비스 주소 그대로), label: 오류에 쓸 이름
async function dgo(svc, ops, params, env, label) {
  if (!env.DATA_GO_KR_KEY) throw bad('DATA_GO_KR_KEY 미설정', 500);
  const list = OPS[svc] ? [OPS[svc]] : ops;
  const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, ...params });
  let last = '';
  for (const op of list) {
    const url = `${DGO}/${svc}${op === '' ? '' : '/' + op}?${q}`;
    const r = await fetch(url, { headers: { Accept: 'application/json' } }); const t = await decodeKr(r);
    if (AUTH.test(t)) throw bad(`${label}: 공공데이터포털 활용신청·승인 확인 필요 (${(t.match(/<returnAuthMsg>([^<]*)/) || t.match(/"resultMsg"\s*:\s*"([^"]*)/) || [, '인증 오류'])[1]})`, 502);
    if (r.status === 404 || (NOT_OP.test(t.slice(0, 600)) && !/<item>|"items"/.test(t))) { last = `${op || '(기본)'} 없음`; continue; }
    if (/LIMITED_NUMBER|EXCEEDS/i.test(t)) throw bad(`${label}: 오늘 호출 한도 초과`, 429);
    const x = itemsOf(t);
    if (x.items === null) { last = `${op || '(기본)'}: 해석 불가 ${x.raw || r.status}`; if (!r.ok) continue; throw bad(`${label}: 해석할 수 없는 응답 — ${x.raw || r.status}`, 502); }
    if (x.code !== '00' && x.code !== '0' && x.code !== '03' && x.code !== '') throw bad(`${label}: ${x.msg || x.code}`, 502);
    OPS[svc] = op; return { items: x.items, op };
  }
  throw bad(`${label}: 기능 이름을 찾지 못함(${last}) — 기관 안내의 요청 주소 확인 필요`, 502);
}
const nOf = v => { const x = +String(v ?? '').replace(/,/g, ''); return Number.isFinite(x) ? x : null; };
function numKey(o, good, badRe) {   // 숫자 값을 가진 항목 중 이름이 good에 맞는 첫 키
  for (const k of Object.keys(o || {})) if (good.test(k) && !(badRe && badRe.test(k)) && nOf(o[k]) !== null && String(o[k]).trim() !== '') return k;
  return null;
}
const pnuQ = pnu => ({ sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19) });
const PNU = u => { const p = (u.searchParams.get('pnu') || '').trim(); if (!/^\d{19}$/.test(p)) throw bad('PNU는 19자리 숫자입니다.'); return p; };
const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const ymOf = (d, back) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)); return x.getUTCFullYear() + String(x.getUTCMonth() + 1).padStart(2, '0'); };
const cachedE = (env, key, ttl, fn) => cached(key, ttl, fn, env);
async function cacheGet(env, key) {
  try { if (env && env.PVKV) { const h = await env.PVKV.get('c/' + key, 'json'); if (h) { h.cached = 'kv'; return h; } return null; }
    const cache = (typeof caches !== 'undefined' && caches.default) || null; if (!cache) return null; const h = await cache.match(new Request('https://pv-cache.local/' + key)); if (h) { const o = await h.json(); o.cached = true; return o; } } catch (e) {}
  return null;
}
async function cachePut(env, key, ttl, o) {
  try { if (env && env.PVKV) { await env.PVKV.put('c/' + key, JSON.stringify(o), { expirationTtl: Math.max(60, ttl) }); return; }
    const cache = (typeof caches !== 'undefined' && caches.default) || null; if (cache) await cache.put(new Request('https://pv-cache.local/' + key), new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttl } })); } catch (e) {}
}
async function cached(key, ttl, fn, env) {
  const kv = env && env.PVKV;
  if (kv) {
    try { const h = await kv.get('c/' + key, 'json'); if (h) { h.cached = 'kv'; return h; } } catch (e) {}
    const o = await fn();
    if (o && !o.err) { try { await kv.put('c/' + key, JSON.stringify(o), { expirationTtl: Math.max(60, ttl) }); } catch (e) {} }
    return o;
  }
  const cache = (typeof caches !== 'undefined' && caches.default) || null, ck = new Request('https://pv-cache.local/' + key);
  if (cache) { try { const h = await cache.match(ck); if (h) { const o = await h.json(); o.cached = true; return o; } } catch (e) {} }
  const o = await fn();
  if (cache && o && !o.err) { try { await cache.put(ck, new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttl } })); } catch (e) {} }
  return o;
}

// /bld2 총괄표제부 + 건축인허가 기본개요 (둘 중 하나가 실패해도 다른 쪽은 돌려줌)
async function bld2(u, env) {
  const pnu = PNU(u), q = { ...pnuQ(pnu), _type: 'json', numOfRows: '30', pageNo: '1' }, err = {};
  const [a, b] = await Promise.allSettled([
    dgo('1613000/BldRgstHubService', ['getBrRecapTitleInfo'], q, env, '총괄표제부'),
    dgo('1613000/ArchPmsHubService', ['getApBasisOulnInfo'], q, env, '건축인허가')]);
  if (a.status === 'rejected') err.recap = a.reason.message; if (b.status === 'rejected') err.pms = b.reason.message;
  const d = v => String(v || '').replace(/\D/g, '').slice(0, 8);
  const recap = (a.value ? a.value.items : []).map(o => ({ name: o.bldNm || '', purpose: o.mainPurpsCdNm || '', etc: o.etcPurps || '', plat: nOf(o.platArea), arch: nOf(o.archArea), tot: nOf(o.totArea), bc: nOf(o.bcRat), vl: nOf(o.vlRat),
    main: nOf(o.mainBldCnt), atch: nOf(o.atchBldCnt), atchArea: nOf(o.atchBldArea), hh: nOf(o.hhldCnt), park: nOf(o.totPkngCnt), pms: d(o.pmsDay), stc: d(o.stcnsDay), apr: d(o.useAprDay), kind: o.regstrKindCdNm || '' }));
  const pms = (b.value ? b.value.items : []).map(o => ({ name: o.bldNm || '', gb: o.archGbCdNm || '', purpose: o.mainPurpsCdNm || '', plat: nOf(o.platArea), arch: nOf(o.archArea), tot: nOf(o.totArea), dong: nOf(o.mainBldCnt),
    pms: d(o.archPmsDay || o.pmsDay), stc: d(o.realStcnsDay || o.stcnsSchedDay || o.stcnsDay), apr: d(o.useAprDay), kind: o.jiyukCdNm || '' }))
    .sort((x, y) => String(y.pms).localeCompare(String(x.pms))).slice(0, 10);
  return { pnu, recap, pms, err, at: new Date().toISOString() };
}

// /elec 지번별 월 전기사용량 — 최근 12개월(자료가 늦게 올라와 2개월 전까지)
async function elec(u, env) {
  const pnu = PNU(u), n = Math.min(24, Math.max(1, +(u.searchParams.get('months') || 12))), now = kstNow();
  const yms = []; for (let i = 0; i < n; i++) yms.push(ymOf(now, 2 + i));
  return cachedE(env, `elec/${pnu}/${yms[0]}/${n}`, 86400, async () => {
    const q = pnuQ(pnu); delete q.platGbCd; const out = [], errs = []; let key = null, keys = [];
    const one = async ym => { try { const r = await dgo('1613000/BldEngyHubService', ['getBeElctyUsgInfo', 'getElctyUsgInfo', 'getBeElctyUsg', ''], { ...q, useYm: ym, _type: 'json', numOfRows: '10', pageNo: '1' }, env, '건물 전기사용량');
      let v = null; for (const o of r.items) { if (!keys.length) keys = Object.keys(o); const k = key || numKey(o, /qty|usg|usage|use|kwh|amt|elec/i, /ym$|cd$|^bun$|^ji$|^seq|^no$|yr$|cnt$/i); if (k) { key = key || k; v = (v || 0) + nOf(o[k]); } }
      out.push({ ym, kwh: v }); } catch (e) { errs.push(ym + ': ' + e.message); if (/활용신청|한도/.test(e.message)) throw e; } };
    for (let i = 0; i < yms.length; i += 4) await Promise.all(yms.slice(i, i + 4).map(one));
    out.sort((a, b) => a.ym.localeCompare(b.ym));
    if (!out.length && errs.length) throw bad(errs[0], 502);
    const got = out.filter(x => x.kwh !== null);
    return { pnu, months: out, n: got.length, sum: got.reduce((a, x) => a + x.kwh, 0), key, keys: keys.slice(0, 20), errs: errs.slice(0, 3), op: OPS['1613000/BldEngyHubService'] };
  });
}

// /ghi 에너지연 위치별 일사량: 2020~2022 매월 15일(36일) 표본 → 연평균 일일 수평면 일사(kWh/m²/일)
async function ghiKier(u, env, ctx) {
  const lat = +u.searchParams.get('lat'), lon = +u.searchParams.get('lon');
  if (!(lat > 33.1 && lat < 38.62 && lon > 125.08 && lon < 130.94)) throw bad('에너지연 일사량 제공 범위(국내 육지) 밖입니다.');
  const la = (Math.round(lat * 20) / 20).toFixed(2), lo = (Math.round(lon * 20) / 20).toFixed(2), probe = u.searchParams.get('probe') === '1';
  if (probe) {   // 점검용: 하루(2022-06-15)만
    const r = await dgo('B551184/SolarGhiService_v2', ['getSolarGhiList', 'getSolarGhi', 'getGhiList', 'getSolarGhiInfo', ''], { date: '20220615', lat: String(lat), lon: String(lon), type: 'json', dataType: 'json', _type: 'json', numOfRows: '200', pageNo: '1' }, env, '에너지연 일사량');
    const o = r.items[0] || {}; return { probe: true, rows: r.items.length, keys: Object.keys(o).slice(0, 15), sample: o, op: r.op };
  }
  const fullKey = `ghi/${la}/${lo}`, fastKey = `ghi12/${la}/${lo}`;
  const hit = await cacheGet(env, fullKey); if (hit) return hit;
  const MD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const sample = async years => {
    const days = []; for (const y of years) for (let m = 1; m <= 12; m++) days.push(`${y}${String(m).padStart(2, '0')}15`);
    const mon = Array.from({ length: 12 }, () => []), errs = []; let key = null, keys = [];
    const one = async date => { try {
      const r = await dgo('B551184/SolarGhiService_v2', ['getSolarGhiList', 'getSolarGhi', 'getGhiList', 'getSolarGhiInfo', ''], { date, lat: String(lat), lon: String(lon), type: 'json', dataType: 'json', _type: 'json', numOfRows: '200', pageNo: '1' }, env, '에너지연 일사량');
      const v = []; for (const o of r.items) { if (!keys.length) keys = Object.keys(o); const k = key || (('ghi' in o) ? 'ghi' : numKey(o, /ghi|irr|rad|일사/i, /cghi|clear|lat|lon|time|date/i)); if (k) { key = key || k; const x = nOf(o[k]); if (x !== null && x >= 0) v.push(x); } }
      if (!v.length) return; const mean = v.reduce((a, b) => a + b, 0) / v.length;
      const kwh = v.length >= 20 ? mean * 24 / 1000 : v.reduce((a, b) => a + b, 0) / 1000;   // 하루 전체(1시간·10분 간격)면 평균×24, 낮 시간만 오면 합계
      mon[+date.slice(4, 6) - 1].push(kwh);
    } catch (e) { errs.push(date + ': ' + e.message); if (/활용신청|한도|기능 이름/.test(e.message)) throw e; } };
    for (let i = 0; i < days.length; i += 6) await Promise.all(days.slice(i, i + 6).map(one));   // 한 번에 6개(동시 연결 한도)
    return { mon, errs, key, keys };
  };
  const make = (mon, errs, key, keys, src, extra) => {
    const mv = mon.map(a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null), n = mon.reduce((a, x) => a + x.length, 0);
    if (mv.some(x => x === null)) { if (errs.length) throw bad(errs[0], 502); throw bad('에너지연 일사량: 일부 달 자료 없음', 502); }
    const G = mv.reduce((a, x, i) => a + x * MD[i], 0) / 365;
    if (!(G > 0.5 && G < 8)) throw bad(`에너지연 일사량: 값이 비정상(${G.toFixed(2)} kWh/m²/일, 항목 ${key})`, 502);
    return { lat: +la, lon: +lo, G: +G.toFixed(3), months: mv.map(x => +x.toFixed(3)), n, key, keys: keys.slice(0, 15), src, op: OPS['B551184/SolarGhiService_v2'], ...extra };
  };
  const fill = async first => {   // 2020·2021년 24일을 더 받아 36일 값으로 저장
    try { const b = await sample([2020, 2021]); const mon = first.mon.map((a, i) => a.concat(b.mon[i]));
      const o = make(mon, b.errs, first.key || b.key, first.keys.length ? first.keys : b.keys, '한국에너지기술연구원 위치별 일사량(2020~2022, 매월 15일 표본)', {});
      await cachePut(env, fullKey, 2592000, o); } catch (e) {}
  };
  const fast = await cacheGet(env, fastKey); if (fast) return fast;
  const a = await sample([2022]);
  const o = make(a.mon, a.errs, a.key, a.keys, '한국에너지기술연구원 위치별 일사량(2022년, 매월 15일 표본 · 3년 값 보강 중)', { partial: true });
  await cachePut(env, fastKey, 86400, o);
  if (ctx && ctx.waitUntil) ctx.waitUntil(fill(a)); else fill(a);   // 응답은 먼저 보내고 나머지는 뒤에서
  return o;
}
// /asos 기상청 ASOS 일자료 — 일사 관측 지점 중 가까운 곳의 작년 합계일사(MJ/m²) → kWh/m²/일
const ASOS_ST = [[101, '춘천', 37.90, 127.74], [105, '강릉', 37.75, 128.89], [108, '서울', 37.57, 126.97], [112, '인천', 37.48, 126.62], [114, '원주', 37.34, 127.95], [119, '수원', 37.27, 126.99],
  [129, '서산', 36.78, 126.49], [131, '청주', 36.64, 127.44], [133, '대전', 36.37, 127.37], [136, '안동', 36.57, 128.71], [138, '포항', 36.03, 129.38], [143, '대구', 35.88, 128.65], [146, '전주', 35.82, 127.15],
  [152, '울산', 35.56, 129.32], [156, '광주', 35.17, 126.89], [159, '부산', 35.10, 129.03], [165, '목포', 34.82, 126.38], [168, '여수', 34.74, 127.74], [184, '제주', 33.51, 126.53], [192, '진주', 35.16, 128.04]];
async function asos(u, env) {
  const lat = +u.searchParams.get('lat'), lon = +u.searchParams.get('lon');
  if (!(lat > 32 && lat < 39.5 && lon > 124 && lon < 132)) throw bad('국내 좌표가 아닙니다.');
  const km = s => Math.hypot((s[2] - lat) * 111, (s[3] - lon) * 111 * Math.cos(lat * Math.PI / 180));
  const near = ASOS_ST.map(s => [s, km(s)]).sort((a, b) => a[1] - b[1]).slice(0, 3), y = kstNow().getUTCFullYear() - 1;
  return cachedE(env, `asos2/${near[0][0][0]}/${y}`, 2592000, async () => {
    let last = '';
    for (const [s, d] of near) {
      try { const r = await dgo('1360000/AsosDalyInfoService', ['getWthrDataList'], { dataCd: 'ASOS', dateCd: 'DAY', startDt: `${y}0101`, endDt: `${y}1231`, stnIds: String(s[0]), numOfRows: '366', pageNo: '1', dataType: 'JSON' }, env, '기상청 ASOS');
        const v = r.items.map(o => nOf(o.sumGsr)).filter(x => x !== null && x > 0);
        if (v.length < 300) { last = `${s[1]} 일사 자료 ${v.length}일`; continue; }
        const G = v.reduce((a, b) => a + b, 0) / v.length / 3.6;
        // V4.7 월별 일사(kWh/m²/일)·일조시간(sumSsHr)·가조시간(ssDur) → 일조율(%)
        const mg = Array.from({ length: 12 }, () => []), ms = Array.from({ length: 12 }, () => [0, 0]);
        for (const o of r.items) { const m = +String(o.tm || '').slice(5, 7) - 1; if (!(m >= 0 && m < 12)) continue; const g = nOf(o.sumGsr); if (g !== null && g > 0) mg[m].push(g / 3.6);
          const hr = nOf(o.sumSsHr), du = nOf(o.ssDur); if (hr !== null && du !== null && du > 0) { ms[m][0] += hr; ms[m][1] += du; } }
        const mon = mg.map(a => a.length ? +(a.reduce((x, z) => x + z, 0) / a.length).toFixed(3) : null);
        const sh = ms.reduce((a, x) => a + x[0], 0), du = ms.reduce((a, x) => a + x[1], 0);
        const ss = du > 0 ? { hr: +sh.toFixed(1), dur: +du.toFixed(1), rate: +(sh / du * 100).toFixed(1), mon: ms.map(x => x[1] > 0 ? +(x[0] / x[1] * 100).toFixed(1) : null), monHr: ms.map(x => +x[0].toFixed(1)) } : null;
        return { stn: s[0], name: s[1], km: +d.toFixed(1), year: y, days: v.length, G: +G.toFixed(3), mon, ss, src: `기상청 ASOS ${s[1]} 관측소(${d.toFixed(0)} km, ${y}년 실측)` };
      } catch (e) { last = e.message; if (/활용신청|한도/.test(e.message)) throw e; }
    }
    throw bad('기상청 ASOS: ' + last, 502);
  });
}

// /mkt SMP(하루전, 육지) + REC 현물시장 최신 거래일
async function mkt(u, env) {
  const now = kstNow(), dstr = d => d.toISOString().slice(0, 10).replace(/-/g, '');
  return cachedE(env, `mkt/${dstr(now)}/${Math.floor(now.getUTCHours() / 6)}`, 21600, async () => {
    const res = { err: undefined }, errs = {};
    try { let r = null, day = '';
      for (const back of [0, 1, 2]) { day = dstr(new Date(now.getTime() - back * 86400e3)); r = await dgo('B552115/SmpWithForecastDemand', ['getSmpWithForecastDemand'], { dataType: 'json', date: day, numOfRows: '100', pageNo: '1' }, env, 'SMP'); if (r.items.length) break; }
      const land = r.items.filter(o => !/제주|jeju/i.test(Object.values(o).join(' ')));
      const k = land[0] && (('smp' in land[0]) ? 'smp' : numKey(land[0], /smp|price|prc/i, /date|hour|time|area/i));
      const v = k ? land.map(o => nOf(o[k])).filter(x => x !== null && x > 0) : [];
      res.smp = v.length ? { date: day, avg: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2), max: Math.max(...v), min: Math.min(...v), n: v.length, key: k } : null;
      if (!res.smp) errs.smp = 'SMP 값 없음(' + (r.items[0] ? Object.keys(r.items[0]).join(',') : '빈 응답') + ')';
    } catch (e) { errs.smp = e.message; }
    try { const r = await dgo('B552115/RecMarketInfo2', ['getRecMarketInfo2', 'getRecMarketInfo', ''], { dataType: 'json', numOfRows: '30', pageNo: '1' }, env, 'REC');
      const land = r.items.filter(o => !/제주|jeju/i.test(Object.values(o).join(' '))), o = land[0] || r.items[0];
      const ka = o && numKey(o, /avg|평균/i), kc = o && numKey(o, /cls|close|end|종가/i), kd = o && Object.keys(o).find(k => /dd|date|일자/i.test(k));
      res.rec = o && ka ? { date: kd ? String(o[kd]) : '', avg: nOf(o[ka]), close: kc ? nOf(o[kc]) : null, key: ka, keys: Object.keys(o).slice(0, 15) } : null;
      if (!res.rec) errs.rec = 'REC 평균가 항목 없음(' + (o ? Object.keys(o).join(',') : '빈 응답') + ')';
    } catch (e) { errs.rec = e.message; }
    if (!res.smp && !res.rec) throw bad('시장가: ' + [errs.smp, errs.rec].filter(Boolean).join(' / '), 502);
    res.errs = errs; res.at = new Date().toISOString(); delete res.err; return res;
  });
}

// /apitest 배포 후 점검: 각 API 한 번씩
async function apitest(u, env) {
  const pnu = /^\d{19}$/.test(u.searchParams.get('pnu') || '') ? u.searchParams.get('pnu') : '1168010300100120000';
  const lat = +(u.searchParams.get('lat') || 37.5), lon = +(u.searchParams.get('lon') || 127.04), R = {};
  const t = async (k, fn) => { const t0 = Date.now(); try { const o = await fn(); R[k] = { ok: true, ms: Date.now() - t0, note: o }; } catch (e) { R[k] = { ok: false, ms: Date.now() - t0, msg: e.message }; } };
  const P = new URL('https://x/?pnu=' + pnu + '&lat=' + lat + '&lon=' + lon + '&months=1');
  await t('bld2', async () => { const o = await bld2(P, env); if (o.err.recap && o.err.pms) throw bad(o.err.recap + ' / ' + o.err.pms); return `총괄 ${o.recap.length}건 · 인허가 ${o.pms.length}건${o.err.recap ? ' · 총괄 오류' : ''}${o.err.pms ? ' · 인허가 오류' : ''}`; });
  await t('elec', async () => { const o = await elec(P, env); return `${o.n}개월 값 · 항목 ${o.key || '-'} · 기능 ${o.op ?? '-'}`; });
  await t('mkt', async () => { const o = await mkt(P, env); return `SMP ${o.smp ? o.smp.avg : '-'} · REC ${o.rec ? o.rec.avg : '-'}${o.errs && (o.errs.smp || o.errs.rec) ? ' · ' + (o.errs.smp || o.errs.rec) : ''}`; });
  await t('asos', async () => { const o = await asos(P, env); return `${o.name} ${o.G} kWh/m²/일`; });
  await t('ghi', async () => { const o = await ghiKier(new URL(P.href + '&probe=1'), env); return `2022-06-15 ${o.rows}행 · 항목 ${o.keys.join(',')} · 기능 ${o.op || '(기본)'}`; });
  await t('mois', async () => { const o = await mois(new URL('https://x/?stdg=' + pnu.slice(0, 10) + '&lv=4'), env); return `${o.ym} · 인구 ${o.pop ?? '-'} · 세대 ${o.hh ?? '-'} · ${o.rows.length}행 · 항목 ${o.keys.slice(0, 8).join(',')} · 기능 ${o.op || '(기본)'}`; });
  await t('sgis', async () => { const o = await sgis(P, env); return `${o.name} ${o.year}년 · 인구 ${o.pop ?? '-'} · 가구 ${o.hh ?? '-'}`; });
  return { ver: '4.7', pnu, lat, lon, res: R, ops: OPS, at: new Date().toISOString() };
}


// ===================== V4.7 인구·가구 =====================
// /mois?stdg=법정동코드10자리&lv=4 — 행정안전부 법정동별(행정동 통반단위) 주민등록 인구 및 세대현황
//   lv: 2 시군구 · 3 읍면동 · 4 읍면동 통반(기본) · 6 단일 시군구 · 7 단일 리동. 응답 항목 이름이 바뀌어도 쓸 수 있게 이름 규칙으로 찾고 원래 항목 이름(keys)을 함께 돌려줌
async function mois(u, env) {
  const cd = (u.searchParams.get('stdg') || '').replace(/\D/g, ''); if (!/^\d{10}$/.test(cd)) throw bad('법정동코드 10자리가 필요합니다.');
  const lv = /^[1-7]$/.test(u.searchParams.get('lv') || '') ? u.searchParams.get('lv') : '4', now = kstNow();
  return cachedE(env, `mois/${cd}/${lv}/${ymOf(now, 1)}`, 2592000, async () => {
    let last = '';
    for (const back of [1, 2, 3]) {   // 지난달 → 자료가 늦으면 한두 달 전
      const ym = ymOf(now, back), items = []; let op = '';
      for (let pg = 1; pg <= 10; pg++) {
        const r = await dgo('1741000/stdgPpltnHhStus', ['selectStdgPpltnHhStus', 'getStdgPpltnHhStus', ''], { stdgCd: cd, srchFrYm: ym, srchToYm: ym, lv, regSeCd: '1', type: 'JSON', numOfRows: '100', pageNo: String(pg) }, env, '주민등록 인구');
        op = r.op; items.push(...r.items); if (r.items.length < 100) break;
      }
      if (!items.length) { last = `${ym} 자료 없음`; continue; }
      return moisParse(items, cd, lv, ym, op);
    }
    throw bad('주민등록 인구: ' + last, 502);
  });
}
function moisParse(items, cd, lv, ym, op) {
  const keys = Object.keys(items[0] || {});
  const K = re => keys.find(k => re.test(k));
  const kPop = K(/^tot.*(nmpr|ppltn|pop|cnt)|totNmpr|totPpl|ppltnCnt/i), kHh = K(/^hh(cnt|num|co)?$|hhCnt|hshld.*cnt|sehd|houseHold/i) || keys.find(k => /hh/i.test(k) && !/nmpr|ppl|per|avg/i.test(k)),
    kPer = K(/hh.*(nmpr|ppl)|per.*hh|avg/i), kM = K(/^male|maleNmpr|mlNmpr/i), kF = K(/^feml|female|femlNmpr|fmlNmpr/i),
    kTong = K(/^tong|tongNm|tongNo/i), kBan = K(/^ban/i), kLi = K(/^(li|ri)(Nm)?$|liNm|riNm/i), kDong = K(/dongNm|admmNm|admNm|^admm.*nm/i), kStdg = K(/stdgNm|lgdongNm|bjdNm/i), kYm = K(/statsYm|^ym$|srchYm/i);
  const n = (o, k) => k ? (v => Number.isFinite(v) ? v : null)(+String(o[k] ?? '').replace(/,/g, '')) : null;
  const rows = items.map(o => ({ dong: kDong ? String(o[kDong] || '') : '', stdg: kStdg ? String(o[kStdg] || '') : '', li: kLi ? String(o[kLi] || '') : '', tong: kTong ? String(o[kTong] ?? '') : '', ban: kBan ? String(o[kBan] ?? '') : '',
    pop: n(o, kPop), hh: n(o, kHh), m: n(o, kM), f: n(o, kF) }));
  const det = rows.filter(r => r.tong !== '' && r.tong !== '0' && r.tong !== '00'), use = det.length ? det : rows;   // 합계 줄(통 없음)이 섞여 오면 통·반 줄만 더함
  const pop = use.reduce((a, r) => a + (r.pop || 0), 0), hh = use.reduce((a, r) => a + (r.hh || 0), 0);
  const tg = {}; for (const r of det) { const k = (r.dong || '') + '|' + r.tong; const g = tg[k] || (tg[k] = { dong: r.dong, tong: r.tong, pop: 0, hh: 0, ban: 0 }); g.pop += r.pop || 0; g.hh += r.hh || 0; g.ban++; }
  return { cd, lv, ym: kYm && items[0][kYm] ? String(items[0][kYm]) : ym, pop: pop || null, hh: hh || null, per: hh ? +(pop / hh).toFixed(2) : null, rows: rows.slice(0, 300), tongs: Object.values(tg).slice(0, 120),
    keys: keys.slice(0, 20), map: { pop: kPop, hh: kHh, tong: kTong, ban: kBan, li: kLi, dong: kDong }, op, src: '행정안전부 주민등록 인구·세대현황(법정동별 행정동 통반단위)' };
}
// /sgis?lat=&lon= — 통계청 SGIS(국가데이터처) 좌표 → 읍면동 → 총조사 인구·가구(가장 최근 연도)
const SGIS_BASE = ['https://sgisapi.mods.go.kr', 'https://sgisapi.kostat.go.kr'];
let SG_TOK = null;
async function sgJson(path) {
  let last = '';
  for (const b of SGIS_BASE) { try { const r = await fetch(b + path, { headers: { Accept: 'application/json' } }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { last = `${b}: JSON 아님`; continue; } j.__b = b; return j; } catch (e) { last = `${b}: ${e.message}`; } }
  throw bad('SGIS 연결 실패 — ' + last, 502);
}
async function sgTok(env, force) {
  if (!env.SGIS_KEY || !env.SGIS_SECRET) throw bad('SGIS 키 미설정(Worker 비밀값 SGIS_KEY·SGIS_SECRET)', 500);
  if (SG_TOK && !force && SG_TOK.exp > Date.now()) return SG_TOK.v;
  const j = await sgJson(`/OpenAPI3/auth/authentication.json?consumer_key=${encodeURIComponent(env.SGIS_KEY)}&consumer_secret=${encodeURIComponent(env.SGIS_SECRET)}`);
  if (String(j.errCd) !== '0' || !j.result || !j.result.accessToken) throw bad('SGIS 인증 실패: ' + (j.errMsg || j.errCd), 502);
  SG_TOK = { v: j.result.accessToken, exp: Date.now() + 3 * 3600e3 }; return SG_TOK.v;
}
async function sgCall(env, path) {
  let tok = await sgTok(env), j = await sgJson(path.replace('{T}', encodeURIComponent(tok)));
  if (String(j.errCd) === '-401') { tok = await sgTok(env, true); j = await sgJson(path.replace('{T}', encodeURIComponent(tok))); }
  return j;
}
async function sgis(u, env) {
  const lat = +u.searchParams.get('lat'), lon = +u.searchParams.get('lon');
  if (!(lat > 32 && lat < 39.5 && lon > 124 && lon < 132)) throw bad('국내 좌표가 아닙니다.');
  const g = await sgCall(env, `/OpenAPI3/addr/rgeocodewgs84.json?accessToken={T}&x_coor=${lon}&y_coor=${lat}&addr_type=20`);
  const a = g.result && (Array.isArray(g.result) ? g.result[0] : g.result);
  if (String(g.errCd) !== '0' || !a) throw bad('SGIS 주소 변환 실패: ' + (g.errMsg || g.errCd), 502);
  const adm = String(a.sido_cd || '') + String(a.sgg_cd || '') + String(a.emdong_cd || ''), name = [a.sido_nm, a.sgg_nm, a.emdong_nm].filter(Boolean).join(' ');
  if (!/^\d{7,8}$/.test(adm)) throw bad('SGIS 읍면동 코드 없음', 502);
  return cachedE(env, `sgis/${adm}`, 31536000, async () => {
    const y0 = kstNow().getUTCFullYear(); let last = '';
    for (const y of [y0 - 1, y0 - 2, y0 - 3, y0 - 4]) {
      const p = await sgCall(env, `/OpenAPI3/stats/population.json?accessToken={T}&year=${y}&adm_cd=${adm}`);
      const o = p.result && (Array.isArray(p.result) ? p.result[0] : p.result);
      if (String(p.errCd) !== '0' || !o) { last = `${y}: ${p.errMsg || p.errCd}`; continue; }
      let h = null; try { const hj = await sgCall(env, `/OpenAPI3/stats/household.json?accessToken={T}&year=${y}&adm_cd=${adm}`); h = hj.result && (Array.isArray(hj.result) ? hj.result[0] : hj.result); } catch (e) {}
      const n = v => (v === undefined || v === null || v === '' || v === 'N/A') ? null : +v;
      return { adm, name, year: y, pop: n(o.tot_ppltn), avgAge: n(o.avg_age), dens: n(o.ppltn_dnsty), hh: h ? n(h.household_cnt) : n(o.tot_family), perHh: h ? n(h.avg_family_member_cnt) : null, src: `통계청 SGIS 총조사 주요지표(${y}년, 읍면동)` };
    }
    throw bad('SGIS 통계 없음: ' + last, 502);
  });
}


// ===================== V4.8 전력시설 월별 저장본 =====================
const PWR_METROS = ['11', '26', '27', '28', '29', '30', '31', '36', '41', '42', '43', '44', '45', '46', '47', '48', '50', '51', '52'];
const PWR_TILES = (() => { const a = []; for (let la = 33.0; la < 38.5; la += 0.5) for (let lo = 124.5; lo < 131.0; lo += 0.5) a.push(la.toFixed(1) + '_' + lo.toFixed(1)); return a; })();
const PWR_TTL = 40 * 86400, PWR_PER_RUN = 8, PWR_RUN_MS = 25000;
const kstYm = () => { const d = new Date(Date.now() + 9 * 3600e3); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0'); };
async function pwrStateGet(env) { if (!env || !env.PVKV) return null; try { return await env.PVKV.get('pwr/state', 'json'); } catch (e) { return null; } }
// 저장본 원문을 풀지 않고 그대로 돌려줌(계산 시간 거의 없음)
async function pwrRaw(u, env, kind, cors) {
  const k = kind === 'ovp' ? (u.searchParams.get('t') || '') : (u.searchParams.get('metroCd') || '').replace(/\D/g, '');
  const okK = kind === 'ovp' ? /^\d{2}\.\d_\d{3}\.\d$/.test(k) : /^\d{2}$/.test(k);
  const h = { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Expose-Headers': 'X-At' };
  if (!okK) return new Response(JSON.stringify({ error: '칸 이름이 맞지 않습니다.' }), { status: 400, headers: h });
  if (!env.PVKV) return new Response(JSON.stringify({ error: '저장소(KV) 없음' }), { status: 404, headers: h });
  const r = await env.PVKV.getWithMetadata(`pwr/${kind}/${k}`, 'stream');
  if (!r || !r.value) return new Response(JSON.stringify({ error: '저장본 없음' }), { status: 404, headers: h });
  return new Response(r.value, { status: 200, headers: { ...h, 'X-At': (r.metadata && r.metadata.at) || '' } });
}
// 정기 실행: 이번 달 목록을 이어서 몇 건씩 받아 저장
async function pwrCron(env) {
  if (!env.PVKV) return;
  const ym = kstYm(), t0 = Date.now();
  let S = await pwrStateGet(env);
  if (!S || S.ym !== ym) S = { ym, i: 0, ok: 0, fail: 0, last: '' };
  const items = PWR_METROS.map(m => ['kepm', m]).concat(PWR_TILES.map(t => ['ovp', t]));
  if (S.i >= items.length) return;
  let n = 0;
  while (S.i < items.length && n < PWR_PER_RUN && Date.now() - t0 < PWR_RUN_MS) {
    const [kind, k] = items[S.i]; S.i++; n++;
    if (kind === 'kepm' && !env.KEPCO_KEY) continue;
    try { await pwrFetchPut(env, kind, k); S.ok++; } catch (e) { S.fail++; S.last = `${kind}/${k}: ${String(e.message || e).slice(0, 80)}`; }
  }
  S.at = new Date().toISOString();
  try { await env.PVKV.put('pwr/state', JSON.stringify(S)); } catch (e) {}
}
async function pwrFetchPut(env, kind, k) {
  let r;
  if (kind === 'kepm') {
    const q = new URLSearchParams({ metroCd: k, apiKey: env.KEPCO_KEY, returnType: 'json' });
    r = await fetch(`https://bigdata.kepco.co.kr/openapi/v1/dispersedGeneration.do?${q}`, { headers: { Accept: 'application/json' } });
  } else {
    const [la, lo] = k.split('_').map(Number), bb = `${la},${lo},${(la + 0.5).toFixed(1)},${(lo + 0.5).toFixed(1)}`;
    const q = `[out:json][timeout:60];(way["power"~"^(line|minor_line|cable)$"](${bb});node["power"="substation"](${bb});way["power"="substation"](${bb}););out geom;`;
    let last = '';
    for (const sv of OVPS) {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 20000);
      try { r = await fetch(sv, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pv-site-review/4.8 (Cloudflare Worker, monthly)' }, body: 'data=' + encodeURIComponent(q), signal: ac.signal });
        if (r.ok && /json/.test(r.headers.get('Content-Type') || '')) break; last = sv.split('/')[2] + ' ' + r.status; r = null; }
      catch (e) { last = sv.split('/')[2] + ' ' + (e.name === 'AbortError' ? '응답 없음' : e.message); r = null; }
      finally { clearTimeout(tm); }
    }
    if (!r) throw new Error(last || '오픈스트리트맵 실패');
  }
  if (!r.ok) throw new Error('응답 ' + r.status);
  // 원문 그대로 저장(풀지 않음)
  await env.PVKV.put(`pwr/${kind}/${k}`, r.body, { expirationTtl: PWR_TTL, metadata: { at: new Date().toISOString() } });
}
