import type {GeoPoint, Memo, PlaceInfo, PlanInfo} from '../types/memo';
import {addDays, parseDate} from './journal';
import {loadKakao} from './kakao';

/** 여행 = 자리(폴더) 하나에 붙는 설정. meta 'trips'에 저장 */
export interface Trip {
    path: string;            // 폴더 경로
    title: string;
    start?: string;          // 'YYYY-MM-DD'
    end?: string;
    days: number;            // 일차 수 (날짜가 없을 때도 쓰임)
    origin?: Partial<GeoPoint> & {name: string};
    dayMemos?: Record<string, string>;   // 일차 → 짧은 메모
    dayTitles?: Record<string, string>;
    updatedAt: string;
}

export const TRIPS_KEY = 'trips';
export const DAY_COLORS = ['#10b981', '#fb923c', '#60a5fa', '#f472b6', '#facc15', '#a78bfa', '#22d3ee'];
export const dayColor = (d: number) => DAY_COLORS[(d - 1) % DAY_COLORS.length];

export function hasPos<T extends {lat?: number; lng?: number}>(p?: T | null): p is T & {lat: number; lng: number} {
    return !!p && typeof p.lat === 'number' && typeof p.lng === 'number' && isFinite(p.lat) && isFinite(p.lng);
}

export const isPlace = (m: Memo) => m.kind === 'place';
export const pointOf = (m: Memo): (GeoPoint & {memo?: string}) | null =>
    hasPos(m.place) ? {name: m.title, lat: m.place.lat, lng: m.place.lng} : null;

export const dayDate = (t: Trip, day: number) => (t.start ? addDays(t.start, day - 1) : undefined);
export const tripDays = (t: Trip) => {
    if (t.start && t.end) {
        const n = Math.round((parseDate(t.end).getTime() - parseDate(t.start).getTime()) / 86400000) + 1;
        if (n >= 1 && n <= 60) return n;
    }
    return Math.max(1, Math.min(60, t.days || 1));
};

/** 일차별 장소 (순서대로) */
export const placesOf = (places: Memo[], day: number | null) =>
    places.filter(p => (p.plan?.day ?? null) === day).sort((a, b) => (a.plan?.order ?? 0) - (b.plan?.order ?? 0) || (a.plan?.time ?? '').localeCompare(b.plan?.time ?? ''));

/** 일차 출발지: 1일차 = 여행 출발지, 이후 = 전날 마지막 위치 있는 장소 */
export function startOf(t: Trip, places: Memo[], day: number): GeoPoint | null {
    for (let d = day - 1; d >= 1; d--) {
        const last = placesOf(places, d).map(pointOf).filter(Boolean).pop();
        if (last) return last;
    }
    return hasPos(t.origin) ? {name: t.origin.name, lat: t.origin.lat, lng: t.origin.lng} : null;
}

// 직선거리 × 1.3으로 도로 거리 어림, 평균 45km/h (실제 도로 경로는 TMAP 경로 API 연결 후)
export const km = (a: {lat: number; lng: number}, b: {lat: number; lng: number}) => {
    const r = (x: number) => (x * Math.PI) / 180;
    const dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng);
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3;
};
export const fmtDur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`);
export const driveMin = (k: number) => Math.max(3, Math.round((k / 45) * 60 + 3));
export const legText = (a: {lat: number; lng: number}, b: {lat: number; lng: number}) => {
    const k = km(a, b);
    return `${k < 10 ? k.toFixed(1) : Math.round(k)}km · 약 ${fmtDur(driveMin(k))}`;
};
export const walkText = (a: {lat: number; lng: number}, b: {lat: number; lng: number}) =>
    `도보 약 ${Math.max(1, Math.round(((km(a, b) / 1.3) * 1.2 / 4.5) * 60))}분`;

// ─── T맵 / 웹 지도 링크 (휴대폰에서 확인: 도착지만 · 출발지 포함 모두 동작) ───
const enc = encodeURIComponent;
export const tmapRoute = (to: GeoPoint, from?: GeoPoint | null) =>
    `tmap://route?referrer=com.skt.Tmap${from ? `&startname=${enc(from.name)}&startx=${from.lng}&starty=${from.lat}` : ''}&goalname=${enc(to.name)}&goalx=${to.lng}&goaly=${to.lat}`;
export const tmapSearch = (name: string) => `tmap://search?name=${enc(name)}`;
export const webMap = (name: string, p?: {lat: number; lng: number} | null) =>
    p ? `https://map.kakao.com/link/to/${enc(name)},${p.lat},${p.lng}` : `https://map.kakao.com/link/search/${enc(name)}`;

// ─── 장소 검색 (카카오 → 안 되면 OpenStreetMap Nominatim) ───
export interface SearchHit {
    name: string;
    address: string;
    lat: number;
    lng: number;
}
/** 카카오 장소 검색. 주차장은 카테고리(PK6)로 주변을 가까운 순으로 */
async function kakaoSearch(q: string, near?: {lat: number; lng: number} | null, radiusM = 1000): Promise<SearchHit[] | null> {
    const kakao = await loadKakao();
    if (!kakao) return null;
    const places = new kakao.maps.services.Places();
    const S = kakao.maps.services.Status;
    const opt = near ? {location: new kakao.maps.LatLng(near.lat, near.lng), radius: radiusM, sort: kakao.maps.services.SortBy.DISTANCE, size: 8} : {size: 8};
    const parking = !!near && /^(주차장|parking|주차)$/i.test(q.trim());
    return new Promise(resolve => {
        const cb = (data: {place_name: string; road_address_name?: string; address_name?: string; x: string; y: string}[], status: string) => {
            if (status === S.OK) resolve(data.map(d => ({name: d.place_name, address: d.road_address_name || d.address_name || '', lat: +(+d.y).toFixed(6), lng: +(+d.x).toFixed(6)})));
            else if (status === S.ZERO_RESULT) resolve([]);
            else resolve(null);
        };
        try {
            if (parking) places.categorySearch('PK6', cb, opt);
            else places.keywordSearch(q, cb, opt);
        } catch {
            resolve(null);
        }
    });
}

let lastCall = 0;
export async function searchPlaces(q: string, near?: {lat: number; lng: number} | null, radius = 0.012): Promise<SearchHit[]> {
    // 카카오가 되면 카카오로 (상호·주차장이 잘 나옴), 안 되면 OpenStreetMap
    const k = await kakaoSearch(q, near).catch(() => null);
    if (k) return k;
    // 사용 정책: 1초에 한 번
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
    const box = near ? `&viewbox=${near.lng - radius},${near.lat + radius * 0.83},${near.lng + radius},${near.lat - radius * 0.83}&bounded=1` : '';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
        const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=kr&accept-language=ko&limit=6${box}&q=${enc(q)}`, {signal: ctl.signal});
        if (!r.ok) throw new Error(String(r.status));
        const list = (await r.json()) as {name?: string; display_name: string; lat: string; lon: string}[];
        return list.map(x => ({
            name: (x.name || x.display_name.split(',')[0]).trim() || q,
            address: x.display_name.split(',').slice(0, 4).join(',').trim(),
            lat: +(+x.lat).toFixed(6),
            lng: +(+x.lon).toFixed(6),
        }));
    } finally {
        clearTimeout(timer);
    }
}

// ─── AI 일정 가져오기 형식 (memo-trip/1) ───
export const TRIP_FORMAT = 'memo-trip/1';

export interface ImportPlace {
    name: string;
    time?: string;
    stay?: string;
    address?: string;
    lat?: number;
    lng?: number;
    phone?: string;
    memo?: string;
    parking?: {name: string; lat?: number; lng?: number; memo?: string};
}
export interface ImportDay {
    day: number;
    date?: string;
    title?: string;
    memo?: string;
    places: ImportPlace[];
}
export interface TripImport {
    trip?: {title?: string; start?: string; end?: string; origin?: {name: string; address?: string; lat?: number; lng?: number}; memo?: string};
    days: ImportDay[];
    places: ImportPlace[];     // 일차 미정
    kind: 'trip' | 'days' | 'places';
    warnings: string[];
}

const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() && isFinite(+v) ? +v : undefined);
const txt = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const time = (v: unknown) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(txt(v));
    return m && +m[1] < 24 ? `${m[1].padStart(2, '0')}:${m[2]}` : undefined;
};
const date = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(txt(v)) ? txt(v) : undefined);
// 한국 안쪽 좌표만 받는다 (위경도를 바꿔 쓴 경우도 바로잡음)
const korea = (lat?: number, lng?: number): {lat?: number; lng?: number} => {
    if (lat == null || lng == null) return {};
    const ok = (a: number, b: number) => a > 32 && a < 39.5 && b > 124 && b < 132;
    if (ok(lat, lng)) return {lat, lng};
    if (ok(lng, lat)) return {lat: lng, lng: lat};
    return {};
};

function place(r: Record<string, unknown>, warn: string[]): ImportPlace | null {
    const name = txt(r.name ?? r.title ?? r.place);
    if (!name) return null;
    const pos = korea(num(r.lat ?? r.latitude), num(r.lng ?? r.lon ?? r.longitude));
    if ((r.lat != null || r.latitude != null) && pos.lat == null) warn.push(`‘${name}’ 좌표가 한국 범위를 벗어나 뺐습니다`);
    const pk = r.parking && typeof r.parking === 'object' ? (r.parking as Record<string, unknown>) : null;
    const ppos = pk ? korea(num(pk.lat), num(pk.lng ?? pk.lon)) : {};
    return {
        name,
        time: time(r.time ?? r.start),
        stay: txt(r.stay ?? r.duration) || undefined,
        address: txt(r.address) || undefined,
        phone: txt(r.phone ?? r.tel) || undefined,
        memo: txt(r.memo ?? r.note ?? r.description) || undefined,
        ...pos,
        parking: pk && txt(pk.name) ? {name: txt(pk.name), memo: txt(pk.memo) || undefined, ...ppos} : typeof r.parking === 'string' && r.parking.trim() ? {name: r.parking.trim()} : undefined,
    };
}

/** AI가 준 글에서 JSON을 찾아 읽는다 (코드 블록, 앞뒤 설명, 끝 쉼표 허용) */
export function parseTripImport(text: string): TripImport {
    let s = text.trim();
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
    if (fence) s = fence[1].trim();
    const a = Math.min(...['{', '['].map(c => (s.indexOf(c) < 0 ? Infinity : s.indexOf(c))));
    const b = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
    if (!isFinite(a) || b < a) throw new Error('JSON 형식을 찾지 못했습니다. AI 답변의 코드 블록을 통째로 붙여 넣어 주세요.');
    s = s.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"');
    let raw: unknown;
    try {
        raw = JSON.parse(s);
    } catch (e) {
        throw new Error(`JSON을 읽지 못했습니다 (${e instanceof Error ? e.message : '형식 오류'}).`);
    }
    const warn: string[] = [];
    const o = (Array.isArray(raw) ? {places: raw} : raw) as Record<string, unknown>;
    const daysRaw = Array.isArray(o.days) ? (o.days as Record<string, unknown>[]) : [];
    const days: ImportDay[] = daysRaw
        .map((d, i) => ({
            day: Math.max(1, Math.round(num(d.day) ?? i + 1)),
            date: date(d.date),
            title: txt(d.title) || undefined,
            memo: txt(d.memo ?? d.note) || undefined,
            places: (Array.isArray(d.places) ? (d.places as Record<string, unknown>[]) : Array.isArray(d.stops) ? (d.stops as Record<string, unknown>[]) : [])
                .map(p => place(p, warn))
                .filter((p): p is ImportPlace => !!p),
        }))
        .filter(d => d.places.length || d.memo || d.title);
    const places = (Array.isArray(o.places) ? (o.places as Record<string, unknown>[]) : []).map(p => place(p, warn)).filter((p): p is ImportPlace => !!p);
    const t = o.trip && typeof o.trip === 'object' ? (o.trip as Record<string, unknown>) : null;
    const og = t?.origin && typeof t.origin === 'object' ? (t.origin as Record<string, unknown>) : null;
    const trip = t
        ? {
            title: txt(t.title) || undefined,
            start: date(t.start),
            end: date(t.end),
            memo: txt(t.memo ?? t.note) || undefined,
            origin: og && txt(og.name) ? {name: txt(og.name), address: txt(og.address) || undefined, ...korea(num(og.lat), num(og.lng ?? og.lon))} : typeof t.origin === 'string' && t.origin.trim() ? {name: t.origin.trim()} : undefined,
        }
        : undefined;
    if (!days.length && !places.length) throw new Error('일정이나 장소가 없습니다. days 또는 places가 필요합니다.');
    return {trip, days, places, kind: trip ? 'trip' : days.length ? 'days' : 'places', warnings: warn};
}

/** 지금 여행을 같은 형식으로 내보내기 (AI에 고쳐 달라고 할 때도 씀) */
export function exportTrip(t: Trip, places: Memo[], tripMemo?: string) {
    const toImport = (m: Memo): ImportPlace => ({
        name: m.title,
        ...(m.plan?.time ? {time: m.plan.time} : {}),
        ...(m.plan?.stay ? {stay: m.plan.stay} : {}),
        ...(m.place?.address ? {address: m.place.address} : {}),
        ...(hasPos(m.place) ? {lat: m.place.lat, lng: m.place.lng} : {}),
        ...(m.content.trim() ? {memo: m.content.trim()} : {}),
        ...(m.place?.parking ? {parking: {...m.place.parking}} : {}),
    });
    const n = tripDays(t);
    return {
        format: TRIP_FORMAT,
        trip: {title: t.title, ...(t.start ? {start: t.start} : {}), ...(t.end ? {end: t.end} : {}), ...(t.origin ? {origin: t.origin} : {}), ...(tripMemo ? {memo: tripMemo} : {})},
        days: Array.from({length: n}, (_, i) => i + 1).map(d => ({
            day: d,
            ...(dayDate(t, d) ? {date: dayDate(t, d)} : {}),
            ...(t.dayTitles?.[d] ? {title: t.dayTitles[d]} : {}),
            ...(t.dayMemos?.[d] ? {memo: t.dayMemos[d]} : {}),
            places: placesOf(places, d).map(toImport),
        })),
        places: placesOf(places, null).map(toImport),
    };
}

/** AI에 보낼 요청문 */
export function aiPrompt(scope: 'trip' | 'day' | 'places', ctx: {title?: string; start?: string; end?: string; day?: number}) {
    const what =
        scope === 'trip' ? `여행 전체 일정을 짜 주세요.${ctx.title ? ` 여행: ${ctx.title}.` : ''}${ctx.start ? ` 기간: ${ctx.start}${ctx.end ? ` ~ ${ctx.end}` : ''}.` : ''}`
            : scope === 'day' ? `${ctx.title ? `‘${ctx.title}’ 여행의 ` : ''}${ctx.day ?? 1}일차 일정만 짜 주세요.`
                : `${ctx.title ? `‘${ctx.title}’ 여행에서 ` : ''}가 볼 만한 장소 후보를 골라 주세요 (일차는 정하지 않음).`;
    const body =
        scope === 'trip' ? `{
  "format": "${TRIP_FORMAT}",
  "trip": { "title": "여행 이름", "start": "YYYY-MM-DD", "end": "YYYY-MM-DD",
            "origin": { "name": "출발지", "lat": 0, "lng": 0 }, "memo": "여행 전체 메모" },
  "days": [
    { "day": 1, "date": "YYYY-MM-DD", "title": "그날 주제", "memo": "그날 메모",
      "places": [
        { "time": "HH:MM", "name": "장소 이름", "address": "도로명 주소", "lat": 0, "lng": 0,
          "stay": "머무는 시간", "memo": "예약·입장료·팁", "parking": { "name": "주차장 이름", "lat": 0, "lng": 0 } }
      ] }
  ],
  "places": [ { "name": "시간 되면 갈 후보", "address": "", "memo": "" } ]
}`
            : scope === 'day' ? `{
  "format": "${TRIP_FORMAT}",
  "days": [ { "day": ${ctx.day ?? 1}, "title": "그날 주제", "memo": "그날 메모",
    "places": [ { "time": "HH:MM", "name": "장소 이름", "address": "도로명 주소", "lat": 0, "lng": 0,
                  "stay": "머무는 시간", "memo": "예약·입장료·팁", "parking": { "name": "주차장 이름" } } ] } ]
}`
                : `{
  "format": "${TRIP_FORMAT}",
  "places": [ { "name": "장소 이름", "address": "도로명 주소", "lat": 0, "lng": 0, "memo": "추천 이유·팁" } ]
}`;
    return `${what}
조건: (여기에 인원·이동 수단·취향 등을 적으세요. 예: 차로 이동, 아이 동반, 바다 위주)

답은 설명 없이 아래 JSON 하나만 코드 블록으로 주세요.
- 장소 이름은 지도 앱에서 검색되는 정식 상호/명칭으로
- lat/lng는 WGS84 위도/경도. 확실하지 않으면 빼 주세요 (주소만 있어도 됩니다)
- 시간은 24시간 HH:MM, 이동 시간을 고려한 순서로
- 영업시간·요금 등 바뀔 수 있는 정보는 memo에 "확인 필요"를 붙여 주세요

\`\`\`json
${body}
\`\`\``;
}

/** 가져온 장소 → 저장할 장소 필드 */
export const placeFields = (p: ImportPlace): {place: PlaceInfo; content: string; plan: Omit<PlanInfo, 'day' | 'order'>} => ({
    place: {
        ...(hasPos(p) ? {lat: p.lat, lng: p.lng, unverified: true} : {}),
        ...(p.address ? {address: p.address} : {}),
        ...(p.phone ? {phone: p.phone} : {}),
        ...(p.parking && hasPos(p.parking) ? {parking: {name: p.parking.name, lat: p.parking.lat, lng: p.parking.lng, memo: p.parking.memo}} : {}),
        source: 'AI',
    },
    content: [p.memo, p.parking && !hasPos(p.parking) ? `🅿️ ${p.parking.name}` : ''].filter(Boolean).join('\n'),
    plan: {...(p.time ? {time: p.time} : {}), ...(p.stay ? {stay: p.stay} : {})},
});
