/**
 * 축제 목록 받기: 한국관광공사 행사정보(TourAPI searchFestival2)에서 앱 도시 둘레의 축제를 골라 파일 하나로 만든다.
 *  - 공개 저장소 where-to-go의 GitHub Actions가 날마다 돌려 festivals.json을 새로 올리고, 앱은 그 파일을 하루 한 번 받는다.
 *    (그 저장소의 tools/festivals.js는 이 파일을 그대로 복사한 것이다. 고치면 함께 올린다)
 *  - PC에서 돌리는 fetch-extra.js도 앱에 넣어 둘 축제 목록을 같은 규칙으로 만든다.
 * 실행: node festivals.js festivals.json   (인증키는 환경 변수 TOURAPI_KEY로만 받는다)
 * 인증키가 섞일 수 있으므로 부르는 주소와 받은 글은 화면에 찍지 않는다.
 */
const fs = require('fs');

const BASE = 'https://apis.data.go.kr/B551011/KorService2';
const MONTHS = 6; // 오늘부터 몇 달 뒤까지 받을지 (앱은 석 달 안에 출발하는 여행에 보여 준다)
const NEAR_KM = 35; // 도시에서 이만큼 안이면 그 도시 축제로 본다
const TOO_FEW = 10; // 전국 행사가 이보다 적게 오면 잘못 온 것으로 보고 지난 목록을 지킨다
const STALE_DAYS = 7; // 이만큼 새로 받지 못하면 실패로 알린다 (하루 이틀은 조용히 넘어간다)

// 앱 도시의 중심 좌표
const CITY = {
  서울: [37.5665, 126.978], 인천: [37.4563, 126.7052], 속초: [38.207, 128.5918], 강릉: [37.7519, 128.8761],
  대전: [36.3504, 127.3845], 대구: [35.8714, 128.6014], 경주: [35.8562, 129.2247], 울산: [35.5384, 129.3114],
  부산: [35.1796, 129.0756], 전주: [35.8242, 127.148], 광주: [35.1595, 126.8526], 여수: [34.7604, 127.6622],
  제주: [33.4996, 126.5312], 수원: [37.2636, 127.0286], 춘천: [37.8813, 127.7298], 평창: [37.3705, 128.3903],
  단양: [36.9846, 128.3655], 안동: [36.5684, 128.7294], 포항: [36.019, 129.3435], 공주: [36.4465, 127.119],
  군산: [35.9676, 126.7366], 목포: [34.8118, 126.3922], 순천: [34.9506, 127.4872], 통영: [34.8544, 128.4331],
};

// ───────── 작은 계산 ─────────
const pad = (n) => String(n).padStart(2, '0');
// 한국 날짜
const today = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
const addMonths = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10);
};
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const isoOf = (s) => (/^\d{8}$/.test(String(s)) ? `${String(s).slice(0, 4)}-${String(s).slice(4, 6)}-${String(s).slice(6, 8)}` : null);
function km(a, b) {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function nearestCity(lat, lng, within = NEAR_KM) {
  let best = null;
  for (const [c, p] of Object.entries(CITY)) {
    const d = km([lat, lng], p);
    if (d <= within && (!best || d < best.d)) best = { c, d };
  }
  return best ? best.c : null;
}
const clean = (t) =>
  String(t || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, 300);

// ───────── 축제 고르기 ─────────
// 어느 도시 축제인지: 주소에 앱 도시가 적혀 있으면 그 도시, 아니면 가장 가까운 도시 (평창 진부면은 강릉이 더 가깝다)
function cityOf(addr, lat, lng) {
  const named = Object.keys(CITY).find((c) => (new RegExp(`^${c}(특별|광역)`).test(addr) || new RegExp(` ${c}(시|군)( |$)`).test(addr)) && km([lat, lng], CITY[c]) < 60);
  return named || nearestCity(lat, lng);
}
// 여행 가서 볼 축제가 아닌 것: 공연 한 편, 전시, 장터, 강연, 대회, 1년 내내 하는 상설 행사(100일 넘게).
// 앱은 이 목록을 그대로 믿으므로, 여기만 고치면 앱을 업데이트하지 않아도 다음 날 바로잡힌다
const NOT_TRIP = [/[《〈]|^쿼드|뮤지컬|연극(?!제|예술|축제)|독주회|연주회|리사이틀|영화제/, /전시회|특별전|기획전|문구전|페어(?!리)|박람회|코믹월드|세일(?!링)/, /교육|영재|\bAI\b|컨퍼런스|콘퍼런스|세미나|심포지엄|포럼|학술|총회|공모전|경진대회|체육대회/, /마라톤|\bRUN\b|런$/i];
const BUT_OK = /(꽃|정원|원예|산림|미식)[^ ]*박람회|국제(음악|산악)?영화제|산골영화제|정동진독립영화제/;
const festOk = (f) => daysBetween(f.from, f.to) < 100 && (BUT_OK.test(f.name) || !NOT_TRIP.some((re) => re.test(f.name)));
function toFestival(r) {
  const lat = Number(r.mapy);
  const lng = Number(r.mapx);
  const addr = clean(r.addr1);
  const f = { id: String(r.contentid), name: clean(r.title), city: lat && lng ? cityOf(addr, lat, lng) : null, place: addr.split(' ').slice(0, 3).join(' '), from: isoOf(r.eventstartdate), to: isoOf(r.eventenddate) };
  return f.city && f.name && f.from && f.to && f.from <= f.to ? f : null;
}
// call(기능, 값) → 받은 줄들. 끝나지 않은 축제와 until까지 시작하는 축제를 모두 받는다
async function collect(call, from, until) {
  const by = new Map();
  const dropped = new Set();
  let total = 0;
  for (let page = 1; page <= 20; page++) {
    const rows = await call('searchFestival2', { eventStartDate: from.replace(/-/g, ''), eventEndDate: until.replace(/-/g, ''), arrange: 'A', numOfRows: '100', pageNo: String(page) });
    total += rows.length;
    for (const f of rows.map(toFestival)) {
      if (!f || f.to < from) continue;
      if (festOk(f)) by.set(f.id, f);
      else dropped.add(f.name);
    }
    if (rows.length < 100) break;
  }
  return { total, list: [...by.values()].sort((a, b) => (a.from + a.name < b.from + b.name ? -1 : 1)), dropped: [...dropped] };
}

// ───────── GitHub에서 날마다 돌리기 ─────────
class ApiError extends Error {
  constructor(message, kind = '') {
    super(message);
    this.kind = kind; // 'key' 인증키가 틀림 · 'quota' 하루 횟수를 다 씀 → 다시 해도 소용없다
  }
}
// 받은 글 → 줄들. 받은 글은 오류에도 옮겨 적지 않는다
function readRows(text, status) {
  if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS|returnReasonCode>22</.test(text) || status === 429) throw new ApiError('오늘 부를 수 있는 횟수를 모두 썼습니다', 'quota');
  if (/SERVICE_?KEY|SERVICE_ACCESS_DENIED|returnReasonCode>(20|3[0-3])</.test(text) || status === 401 || status === 403) throw new ApiError(`인증키가 맞지 않습니다 (응답 ${status})`, 'key');
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new ApiError(`알 수 없는 응답입니다 (응답 ${status})`);
  }
  const { header, body } = (json && json.response) || {};
  if (!header || header.resultCode !== '0000') throw new ApiError(`관광공사 서버 오류입니다 (번호 ${(header && header.resultCode) || status})`);
  const items = body && body.items && body.items.item;
  return items ? [].concat(items) : [];
}
const why = (e) => (e instanceof ApiError ? e.message : `접속하지 못했습니다 (${(e.cause && e.cause.code) || e.name})`);
// 세 번까지 다시 해 본다
const caller = (key, doFetch, pause) => async (op, params) => {
  const qs = new URLSearchParams({ serviceKey: key, MobileOS: 'ETC', MobileApp: 'WhereToGo', _type: 'json', ...params });
  for (let n = 1; ; n++) {
    try {
      const res = await doFetch(`${BASE}/${op}?${qs}`, { signal: AbortSignal.timeout(20000) });
      return readRows(await res.text(), res.status);
    } catch (e) {
      if (n === 3 || e.kind) throw e;
      await pause(5000 * n);
    }
  }
};
// 공공데이터포털은 인증키를 두 가지(Encoding, Decoding)로 준다. 어느 것을 넣어도, 앞뒤에 빈칸이 붙어도 쓴다
function cleanKey(raw) {
  const k = String(raw || '').replace(/[\s"'\uFEFF]/g, '');
  return /%[0-9a-f]{2}/i.test(k) ? decodeURIComponent(k) : k;
}

function readFile(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(d.festivals)) return { ...d, festivals: d.festivals.filter(festOk) };
  } catch (e) {}
  return { asOf: '', until: '', festivals: [] };
}
// 한 줄에 축제 하나 (무엇이 바뀌었는지 보기 쉽게)
const toText = ({ asOf, until, festivals }) =>
  `{"v":1,"source":"한국관광공사 TourAPI 행사정보","asOf":${JSON.stringify(asOf)},"until":${JSON.stringify(until)},"festivals":[\n${festivals.map(({ id, name, city, place, from, to }) => JSON.stringify({ id, name, city, place, from, to })).join(',\n')}\n]}\n`;

// 돌려주는 값: 끝남 번호 (0 괜찮음, 1 사람이 봐야 함)
async function refresh({ file, rawKey, doFetch = fetch, pause = (ms) => new Promise((r) => setTimeout(r, ms)), say = console.log, now = Date.now() }) {
  const old = readFile(file);
  const save = (d) => fs.writeFileSync(file, toText(d));
  const key = cleanKey(rawKey);
  if (!key) {
    // 열쇠 없이 한 번 불러 본다: 거절하는 답이라도 오면 이곳에서 접속은 된다
    const seen = await doFetch(`${BASE}/searchFestival2`, { signal: AbortSignal.timeout(20000) }).then((r) => `접속됨, 응답 ${r.status}`, why);
    // 목록이 오래 멈춰 있으면 실패로 끝내 GitHub가 메일로 알리게 한다
    const late = !old.asOf || daysBetween(old.asOf, today(now)) > STALE_DAYS;
    say(`::${late ? 'error' : 'warning'} title=축제 목록::인증키(비밀 값 TOURAPI_KEY)가 없어 지난 목록(${old.asOf || '없음'})을 그대로 둡니다. 관광공사 서버: ${seen}`);
    if (old.asOf) save(old);
    return late ? 1 : 0;
  }
  const from = today(now);
  try {
    const { total, list, dropped } = await collect(caller(key, doFetch, pause), from, addMonths(from, MONTHS));
    if (total < TOO_FEW || !list.length) throw new ApiError(`전국 행사가 ${total}개(앱 도시 둘레 축제 ${list.length}개)뿐이라 믿기 어렵습니다`);
    save({ asOf: from, until: addMonths(from, MONTHS), festivals: list });
    say(`::notice title=축제 목록::${from} 기준 축제 ${list.length}개 (전국 행사 ${total}개 가운데 앱 도시 둘레). 지난 목록은 ${old.festivals.length}개`);
    say(`축제가 아니라고 보고 뺀 것 ${dropped.length}개: ${dropped.join(' · ')}`);
    return 0;
  } catch (e) {
    const late = !old.asOf || daysBetween(old.asOf, from) > STALE_DAYS;
    const bad = e.kind === 'key' || late;
    say(`::${bad ? 'error' : 'warning'} title=축제 목록::${why(e)}. 지난 목록(${old.asOf || '없음'})을 그대로 둡니다.${e.kind === 'key' ? ' 비밀 값 TOURAPI_KEY를 다시 넣어 주세요.' : ''}`);
    return bad ? 1 : 0;
  }
}

module.exports = { CITY, addMonths, cityOf, clean, cleanKey, collect, festOk, km, nearestCity, pad, readFile, refresh, today, toText };

if (require.main === module) {
  refresh({ file: process.argv[2] || 'festivals.json', rawKey: process.env.TOURAPI_KEY }).then((code) => process.exit(code));
}
