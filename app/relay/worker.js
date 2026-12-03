// 앱뷰어 토지정보 중계 서버 (Cloudflare Workers) — V3.3 / 2026-12-04
// V3.3: 행위제한 「검색결과 없음」이면 토지이음에 등록된 「발전」 관련 행위 이름(예: 발전시설, 발전소로 사용되는 건축물)으로 다시 조회
// V3.1: /trade 추가(국토교통부 토지 매매 실거래가, DATA_GO_KR_KEY 공용 — 공공데이터포털 「국토교통부_토지 매매 실거래가 자료」 활용신청 필요), 행위제한 「검색결과 없음」 진단(다른 행위 이름 후보)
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
      if (path.endsWith('/kepco')) return out(await kepco(u, env));
      if (path.endsWith('/ordin')) return out(await ordin(u, env));
      if (path.endsWith('/act')) return out(await act(u, env));
      if (path.endsWith('/bldMany')) return out(await bldMany(u, env));
      if (path.endsWith('/trade')) return out(await trade(u, env));
      if (path.endsWith('/ping')) return out({ ok: true, ver: '3.3', vworld: !!env.VWORLD_KEY, data: !!env.DATA_GO_KR_KEY, kepco: !!env.KEPCO_KEY, law: !!env.LAW_OC, origin: env.ALLOWED_ORIGIN || '(제한 없음)' });
      if (path === '/') return out({ ok: true, ver: '3.3', msg: '중계 서버가 동작 중입니다. 점검은 주소 끝에 /ping 을 붙여 여세요.' });
      return out({ error: '경로 없음: /parcels, /detail, /kepco, /ordin, /act, /bldMany, /trade, /ping' }, 404);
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

// 한전 분산전원연계정보(전력데이터 개방포털). 법정동 시도코드 2자리(metroCd) + 시군구코드 3자리(cityCd)로 조회.
// 응답 항목 이름이 바뀌어도 쓸 수 있게 원본(raw)을 함께 돌려줌.
async function kepco(u, env) {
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
  const L = [...await find(sgg + ' 계획 조례'), ...await find(sgg + ' 태양')];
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
    try { const j = await getJson(`${BLD}?${q}`); let it = j.response && j.response.body && j.response.body.items; it = it && it.item ? (Array.isArray(it.item) ? it.item : [it.item]) : [];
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
  const one = async ym => {
    const q = new URLSearchParams({ serviceKey: env.DATA_GO_KR_KEY, LAWD_CD: lawd, DEAL_YMD: ym, numOfRows: '1000', pageNo: '1' });
    try { const r = await fetch(`${RTMS}?${q}`); const t = await decodeKr(r); if (!raw) raw = t.slice(0, 400);
      if (!r.ok || /returnAuthMsg|SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|LIMITED_NUMBER/.test(t)) { errs.push(ym + ': ' + ((t.match(/<returnAuthMsg>([^<]*)/) || t.match(/<resultMsg>([^<]*)/) || [, r.status])[1])); return; }
      for (const o of xmlItems(t)) { Object.keys(o).forEach(k => keys.add(k));
        const y = o.dealYear || o['년'] || '', m = o.dealMonth || o['월'] || '', d = o.dealDay || o['일'] || '';
        items.push({ ymd: y ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '', umd: o.umdNm || o['법정동'] || '', jibun: o.jibun || o['지번'] || '', jimok: o.jimok || o['지목'] || '',
          use: o.landUse || o['용도지역'] || '', area: num(o.dealArea || o['거래면적']), amt: num(o.dealAmount || o['거래금액']),
          share: /지분/.test(o.shareDealingType || o['지분거래구분'] || ''), cancel: /O/.test(o.cdealType || o['해제여부'] || '') });
      }
    } catch (e) { errs.push(ym + ': ' + e.message); }
  };
  for (let i = 0; i < yms.length; i += 4) { await Promise.all(yms.slice(i, i + 4).map(one)); await new Promise(r => setTimeout(r, 200)); }
  if (!items.length && errs.length >= yms.length) throw bad('토지 매매 실거래가 오류 — ' + errs.slice(0, 3).join(' / ') + ' (공공데이터포털 「국토교통부_토지 매매 실거래가 자료」 활용신청 확인)', 502);
  return { lawd, months, n: items.length, items: items.slice(0, 3000), keys: [...keys].slice(0, 30), errs: errs.slice(0, 5), raw: items.length ? undefined : raw };
}
