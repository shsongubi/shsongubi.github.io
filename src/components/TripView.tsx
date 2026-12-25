import React, {useEffect, useMemo, useState} from 'react';
import {
    FiArrowDown, FiArrowUp, FiCalendar, FiCheck, FiCheckSquare, FiCopy, FiDownload, FiEdit2, FiFileText, FiMapPin, FiMessageCircle,
    FiNavigation, FiPlus, FiSettings, FiUpload, FiX,
} from 'react-icons/fi';
import {deleteMemoWithImages, saveMemo} from '../db/memoDB';
import type {GeoPoint, Memo} from '../types/memo';
import {copyText, newId} from '../utils/format';
import {dateLabel} from '../utils/journal';
import {
    dayColor, dayDate, exportTrip, hasPos, km, legText, placesOf, pointOf, searchPlaces, type SearchHit, startOf, tmapRoute, tmapSearch, type Trip,
    tripDays, walkText, webMap,
} from '../utils/trip';
import TripImportDialog from './TripImportDialog';
import TripMap, {type MapLine, type MapMarker} from './TripMap';

interface Props {
    trip: Trip;
    places: Memo[];             // 이 여행 자리의 장소
    memos: Memo[];              // 이 여행 자리의 메모·할일
    top: number;                // 머리글 높이 (PC에서 지도 고정 위치)
    focusPlace?: string | null;
    editPlace?: string | null;
    focusKey?: number;
    recordCount: (uid: string) => number;   // 댓글 + 일지 언급 + 링크한 글
    onChanged: () => Promise<void>;
    onSaveTrip: (t: Trip) => Promise<void>;
    onSettings: () => void;
    onOpenItem: (m: Memo) => void;
    onNewMemo: (kind: 'memo' | 'todo') => void;
    onOpenJournal: (date: string) => void;
    toast: (t: string) => void;
}

type Tab = number | 'want';
interface Draft {
    id: number | null;          // 고치는 장소의 DB id
    uid?: string;
    mode: 'search' | 'map' | 'name' | 'edit';
    name: string;
    day: number | null;
    time: string;
    stay: string;
    memo: string;
    lat?: number;
    lng?: number;
    address?: string;
    parking?: GeoPoint & {memo?: string};
    src?: string;
    q: string;
    pq: string;
    unverified?: boolean;
}
type Pick = 'place' | 'parking' | 'me' | null;

const field = 'w-full rounded-lg bg-gray-950/60 px-3 py-2 text-base text-gray-100 outline-none ring-1 ring-gray-700 focus:ring-emerald-600';
const chip = (on: boolean) => `shrink-0 rounded-full px-3.5 py-2 text-sm ${on ? 'bg-emerald-600 font-semibold text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`;
const ghost = 'flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-gray-950/60 px-2 py-2.5 text-sm text-gray-200 ring-1 ring-gray-700 hover:bg-gray-800';

const TripView: React.FC<Props> = props => {
    const {trip, places, memos, toast} = props;
    const nDays = tripDays(trip);
    const [tab, setTab] = useState<Tab>(1);
    const [active, setActive] = useState<string | null>(null);
    const [from, setFrom] = useState<'prev' | 'me'>('prev');
    const [me, setMe] = useState<GeoPoint | null>(null);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [pick, setPick] = useState<Pick>(null);
    const [results, setResults] = useState<SearchHit[]>([]);
    const [presults, setPresults] = useState<SearchHit[]>([]);
    const [searching, setSearching] = useState<'' | 'place' | 'parking'>('');
    const [searchNote, setSearchNote] = useState('');
    const [fitKey, setFitKey] = useState('init');
    const [importOpen, setImportOpen] = useState(false);
    const [dayMemo, setDayMemo] = useState('');

    const day = typeof tab === 'number' ? tab : null;
    const byUid = useMemo(() => new Map(places.map(p => [p.uid, p])), [places]);
    const list = useMemo(() => placesOf(places, day), [places, day]);
    const activePlace = active ? byUid.get(active) ?? null : null;

    // 다른 화면에서 장소를 눌러 들어온 경우
    useEffect(() => {
        const p = props.focusPlace ? byUid.get(props.focusPlace) : null;
        if (!p) return;
        setTab(p.plan?.day ?? 'want');
        setActive(p.uid);
        setFitKey(`focus:${p.uid}`);
        if (props.editPlace === p.uid) startEdit(p);
    }, [props.focusPlace, props.editPlace, props.focusKey]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => setDayMemo(day ? trip.dayMemos?.[day] ?? '' : ''), [day, trip.dayMemos]);
    useEffect(() => setFitKey(`tab:${tab}:${trip.path}`), [tab, trip.path]);

    const start = day ? startOf(trip, places, day) : null;
    const located = list.filter(p => hasPos(p.place));

    // 이전 장소 (위치 있는 것 중 바로 앞)
    const prevOf = (p: Memo): GeoPoint | null => {
        if (!day) return null;
        const i = list.indexOf(p);
        const before = list.slice(0, i).map(pointOf).filter(Boolean) as GeoPoint[];
        return before.pop() ?? start;
    };

    // ─── 지도 ───
    const {markers, lines} = useMemo(() => {
        const mk: MapMarker[] = [];
        const ln: MapLine[] = [];
        const ai = activePlace && day ? located.indexOf(activePlace) : -1;
        // 다른 일차는 흐리게
        for (let d = 1; d <= nDays; d++) {
            if (d === day) continue;
            const s = startOf(trip, places, d);
            const pts = [s, ...placesOf(places, d).map(pointOf)].filter(Boolean) as GeoPoint[];
            ln.push({points: pts, color: dayColor(d), weight: 2, opacity: 0.3, dash: '4 6'});
        }
        if (day) {
            const pts = [start, ...located.map(pointOf)].filter(Boolean) as GeoPoint[];
            ln.push({points: pts, color: dayColor(day), weight: ai >= 0 ? 3 : 5, opacity: ai >= 0 ? 0.35 : 0.9});
            if (activePlace && hasPos(activePlace.place) && !draft) {
                const to = pointOf(activePlace)!;
                const f = from === 'me' ? me : prevOf(activePlace);
                if (f) ln.push({points: [f, to], color: from === 'me' ? '#60a5fa' : '#34d399', weight: 7, opacity: 0.95});
                const pk = activePlace.place.parking;
                if (pk) {
                    ln.push({points: [pk, to], color: '#e5e7eb', weight: 2, dash: '2 5'});
                    mk.push({id: 'parking', ...pk, label: 'P', kind: 'parking'});
                }
            }
            if (start) mk.push({id: 'start', lat: start.lat, lng: start.lng, label: '출', kind: 'start', dim: ai > 0 || (ai === 0 && from === 'me')});
            list.forEach((p, i) => {
                if (!hasPos(p.place)) return;
                const on = p.uid === active;
                const prevActive = from === 'prev' && ai >= 0 && located.indexOf(p) === ai - 1;
                mk.push({id: p.uid, lat: p.place.lat, lng: p.place.lng, label: p.plan?.visited ? '✓' : String(i + 1), color: dayColor(day), active: on, done: p.plan?.visited, dim: ai >= 0 && !on && !prevActive});
            });
        } else {
            list.forEach(p => hasPos(p.place) && mk.push({id: p.uid, lat: p.place.lat, lng: p.place.lng, label: '★', color: '#8b5cf6', active: p.uid === active}));
        }
        if (draft) {
            if (draft.mode === 'search') results.forEach((r, i) => mk.push({id: `r${i}`, lat: r.lat, lng: r.lng, label: String(i + 1), kind: 'result'}));
            presults.forEach((r, i) => mk.push({id: `p${i}`, lat: r.lat, lng: r.lng, label: `P${i + 1}`, kind: 'result'}));
            if (hasPos(draft)) mk.push({id: 'draft', lat: draft.lat, lng: draft.lng, label: '＋', kind: 'new', draggable: true});
            if (draft.parking) mk.push({id: 'dpark', ...draft.parking, label: 'P', kind: 'parking', draggable: true});
        }
        if (me && (from === 'me' || pick === 'me')) mk.push({id: 'me', lat: me.lat, lng: me.lng, label: '', kind: 'me'});
        return {markers: mk, lines: ln};
    }, [places, list, located, start, day, nDays, trip, active, activePlace, from, me, draft, results, presults, pick]); // eslint-disable-line react-hooks/exhaustive-deps

    const fitTo = useMemo(() => {
        if (draft && presults.length && hasPos(draft)) return [draft, ...presults] as {lat: number; lng: number}[];
        if (draft && results.length) return results;
        if (draft && hasPos(draft)) return [draft as {lat: number; lng: number}];
        if (fitKey.startsWith('focus:') && activePlace && hasPos(activePlace.place)) return [activePlace.place as {lat: number; lng: number}];
        const pts = day ? [start, ...located.map(pointOf)] : list.map(pointOf);
        const ok = pts.filter(Boolean) as GeoPoint[];
        return ok.length ? ok : places.map(pointOf).filter(Boolean) as GeoPoint[];
    }, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const onMarker = (id: string) => {
        if (id.startsWith('r')) return chooseResult(+id.slice(1));
        if (id.startsWith('p') && id !== 'parking') return choosePark(+id.slice(1));
        if (draft || id === 'start' || id === 'parking' || id === 'me' || id === 'draft' || id === 'dpark') return;
        select(id);
    };
    const onPick = (p: {lat: number; lng: number}) => {
        if (pick === 'place') setDraft(d => (d ? {...d, ...p, src: '지도에서 찍음', unverified: false} : d));
        else if (pick === 'parking') setDraft(d => (d ? {...d, parking: {name: d.parking?.name || `${d.name || '장소'} 주차장`, ...p}} : d));
        else if (pick === 'me') setMe({name: '현재 위치', ...p});
        setPick(null);
    };
    const onDrag = (id: string, p: {lat: number; lng: number}) => {
        if (id === 'draft') setDraft(d => (d ? {...d, ...p, src: '지도에서 옮김', unverified: false} : d));
        if (id === 'dpark') setDraft(d => (d && d.parking ? {...d, parking: {...d.parking, ...p}} : d));
    };

    const select = (uid: string) => {
        setActive(a => (a === uid ? null : uid));
        if (from === 'me' && !me) locate();
    };
    const locate = () => {
        if (!navigator.geolocation) return setPick('me');
        navigator.geolocation.getCurrentPosition(
            p => setMe({name: '현재 위치', lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6)}),
            () => {
                toast('위치를 쓸 수 없어요. 지도를 눌러 현재 위치를 정하세요');
                setPick('me');
            },
            {enableHighAccuracy: true, timeout: 8000},
        );
    };

    // ─── 저장 ───
    const save = async (m: Memo) => {
        await saveMemo({...m, updatedAt: new Date().toISOString()});
    };
    const reorder = async (d: number | null, ordered: Memo[]) => {
        await Promise.all(ordered.map((m, i) => (m.plan?.order !== i * 10 || (m.plan?.day ?? null) !== d ? save({...m, plan: {...(m.plan ?? {order: 0, day: d}), day: d, order: i * 10}}) : null)));
    };
    const move = async (p: Memo, dir: -1 | 1) => {
        const arr = [...list];
        const i = arr.indexOf(p), j = i + dir;
        if (j < 0 || j >= arr.length) return;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        await reorder(day, arr);
        await props.onChanged();
    };
    const toDay = async (p: Memo, d: number | null) => {
        const target = placesOf(places, d).filter(x => x.uid !== p.uid);
        await reorder(d, [...target, p]);
        await props.onChanged();
        setTab(d ?? 'want');
        setActive(p.uid);
        toast(d ? `${d}일차 맨 뒤에 넣었어요` : '미정으로 옮겼어요');
    };
    const toggleVisited = async (p: Memo) => {
        await save({...p, plan: {...(p.plan ?? {day, order: 0}), visited: !p.plan?.visited}});
        await props.onChanged();
    };
    const markVerified = async (p: Memo) => {
        await save({...p, place: {...p.place, unverified: false}});
        await props.onChanged();
        toast('위치를 확인했어요');
    };

    // ─── 장소 추가 / 고치기 ───
    const blank = (mode: Draft['mode']): Draft => ({id: null, mode, name: '', day, time: '', stay: '', memo: '', q: '', pq: '주차장'});
    const startAdd = (mode: Draft['mode'] = 'search') => {
        setDraft(blank(mode));
        setResults([]);
        setPresults([]);
        setSearchNote('');
        setActive(null);
        setPick(mode === 'map' ? 'place' : null);
    };
    function startEdit(p: Memo) {
        setDraft({
            id: p.id ?? null, uid: p.uid, mode: 'edit', name: p.title, day: p.plan?.day ?? null, time: p.plan?.time ?? '', stay: p.plan?.stay ?? '', memo: p.content,
            lat: p.place?.lat, lng: p.place?.lng, address: p.place?.address, parking: p.place?.parking, src: p.place?.source, q: p.title, pq: '주차장', unverified: p.place?.unverified,
        });
        setResults([]);
        setPresults([]);
        setSearchNote('');
        setPick(null);
    }
    const cancel = () => {
        setDraft(null);
        setResults([]);
        setPresults([]);
        setPick(null);
        setFitKey(`cancel:${Date.now()}`);
    };
    const runSearch = async (q: string) => {
        if (!q.trim()) return;
        setSearching('place');
        setSearchNote('');
        try {
            const r = await searchPlaces(q.trim());
            setResults(r);
            setSearchNote(r.length ? 'OpenStreetMap 검색 · 상호는 안 나올 수 있어요. 없으면 ‘지도에서 찍기’로' : '찾지 못했어요. 다른 이름이나 주소로, 또는 지도에서 찍어 주세요');
            setFitKey(`search:${Date.now()}`);
        } catch {
            setResults([]);
            setSearchNote('검색에 실패했어요. 인터넷 연결을 확인하거나 지도에서 찍어 주세요');
        } finally {
            setSearching('');
        }
    };
    function chooseResult(i: number) {
        const r = results[i];
        if (!r) return;
        setDraft(d => (d ? {...d, name: d.mode === 'edit' && d.name ? d.name : r.name, address: r.address, lat: r.lat, lng: r.lng, src: '검색', unverified: false} : d));
        setFitKey(`chosen:${Date.now()}`);
    }
    const runParkSearch = async () => {
        if (!draft || !hasPos(draft)) return;
        const near = {lat: draft.lat, lng: draft.lng};
        setSearching('parking');
        try {
            let r = await searchPlaces(draft.pq.trim() || '주차장', near);
            if (!r.length) r = await searchPlaces('parking', near);
            r.sort((a, b) => km(near, a) - km(near, b));
            setPresults(r);
            setSearchNote(r.length ? '' : '주변에서 주차장을 찾지 못했어요. 지도에서 직접 찍어 주세요');
            setFitKey(`park:${Date.now()}`);
        } catch {
            setSearchNote('검색에 실패했어요. 지도에서 직접 찍어 주세요');
        } finally {
            setSearching('');
        }
    };
    function choosePark(i: number) {
        const r = presults[i];
        if (!r) return;
        setDraft(d => (d && hasPos(d) ? {...d, parking: {name: r.name, lat: r.lat, lng: r.lng, memo: walkText(r, d)}} : d));
    }

    const commit = async () => {
        const d = draft;
        if (!d) return;
        if (!d.name.trim()) return toast('이름을 적어 주세요');
        const now = new Date().toISOString();
        const old = d.uid ? byUid.get(d.uid) : null;
        const pos = hasPos(d) ? {lat: d.lat, lng: d.lng} : {};
        const parking = hasPos(d) && d.parking ? {...d.parking, memo: d.parking.memo || walkText(d.parking, d as {lat: number; lng: number})} : undefined;
        const base: Memo = old ?? {
            uid: newId(), kind: 'place', title: '', category: trip.path, content: '', hashtags: [], imageIds: [], isFavorite: false, comments: [], createdAt: now, updatedAt: now,
        };
        // 순서: 시각이 있으면 같은 일차 안에서 시각 순 자리에, 없으면 맨 뒤
        const sameDay = placesOf(places, d.day).filter(x => x.uid !== base.uid);
        let ordered = [...sameDay];
        const keepPos = old && (old.plan?.day ?? null) === d.day && (old.plan?.time ?? '') === d.time;
        const next: Memo = {
            ...base,
            title: d.name.trim(),
            content: d.memo,
            place: {...(old?.place ?? {}), ...pos, address: d.address, parking, source: d.src ?? old?.place?.source, unverified: hasPos(d) ? !!d.unverified : undefined},
            plan: {...(old?.plan ?? {}), day: d.day, order: 0, time: d.time || undefined, stay: d.stay || undefined},
        };
        if (!hasPos(d)) {
            delete next.place!.lat;
            delete next.place!.lng;
            delete next.place!.parking;
        }
        if (keepPos && old) {
            const i = placesOf(places, d.day).findIndex(x => x.uid === old.uid);
            ordered.splice(i, 0, next);
        } else {
            const after = d.time ? sameDay.findIndex(x => x.plan?.time && x.plan.time > d.time) : -1;
            ordered.splice(after < 0 ? ordered.length : after, 0, next);
        }
        ordered = ordered.map((m, i) => ({...m, plan: {...(m.plan ?? {day: d.day, order: 0}), day: d.day, order: i * 10}}));
        await Promise.all(ordered.map(m => (m.uid === next.uid || m.plan?.order !== sameDay.find(x => x.uid === m.uid)?.plan?.order ? save(m) : null)));
        await props.onChanged();
        toast(old ? '장소를 고쳤어요' : `‘${next.title}’을(를) ${d.day ? `${d.day}일차` : '미정'}에 추가했어요`);
        setDraft(null);
        setResults([]);
        setPresults([]);
        setPick(null);
        setTab(d.day ?? 'want');
        setActive(next.uid);
        setFitKey(`saved:${next.uid}`);
    };

    const removePlace = async () => {
        const p = draft?.uid ? byUid.get(draft.uid) : null;
        if (!p || !window.confirm(`‘${p.title}’을(를) 지울까요? 메모와 기록도 함께 지워집니다.`)) return;
        await deleteMemoWithImages(p);
        await props.onChanged();
        setDraft(null);
        setActive(null);
        toast('장소를 지웠어요');
    };

    const saveDayMemo = async () => {
        if (!day || (trip.dayMemos?.[day] ?? '') === dayMemo) return;
        await props.onSaveTrip({...trip, dayMemos: {...(trip.dayMemos ?? {}), [day]: dayMemo}, updatedAt: new Date().toISOString()});
        toast(`${day}일차 메모를 저장했어요`);
    };

    const doExport = async (asFile: boolean) => {
        const tripMemo = memos.find(m => m.title.startsWith('여행 메모'))?.content;
        const json = JSON.stringify(exportTrip(trip, places, tripMemo), null, 2);
        if (asFile) {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
            a.download = `여행-${trip.title}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            return;
        }
        const ok = await copyText(`아래 여행 일정을 (여기에 고칠 내용을 적으세요)대로 고쳐서, 같은 형식의 JSON 하나만 코드 블록으로 주세요.\n\n\`\`\`json\n${json}\n\`\`\``);
        toast(ok ? 'AI에 보낼 고치기 요청을 복사했어요. 고칠 내용을 적어 보내세요' : '복사하지 못했어요');
    };

    // ─── 그리기 ───
    const totals = (() => {
        if (!day) return null;
        const pts = [start, ...located.map(pointOf)].filter(Boolean) as GeoPoint[];
        let k = 0;
        for (let i = 1; i < pts.length; i++) k += km(pts[i - 1], pts[i]);
        return {k, m: Math.round((k / 45) * 60 + 3 * Math.max(0, pts.length - 1))};
    })();

    const placeCard = (p: Memo) => {
        const i = list.indexOf(p);
        const pos = pointOf(p);
        const prev = prevOf(p);
        const f = from === 'me' ? me : prev;
        const target = p.place?.parking ? {...p.place.parking} : pos;
        const next = list.slice(i + 1).find(x => !x.plan?.visited);
        const records = props.recordCount(p.uid);
        const safe = pos && !p.place?.unverified;
        return (
            <div className="rounded-2xl bg-gray-800 p-4">
                <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                        <h3 className="text-lg font-semibold text-gray-50">{day && i >= 0 ? `${i + 1} · ` : ''}{p.title}</h3>
                        <p className="text-sm text-gray-400">
                            {p.plan?.day ? `${p.plan.day}일차${p.plan.time ? ` ${p.plan.time}` : ''}` : '가고 싶은 곳'}{p.plan?.stay ? ` · ${p.plan.stay}` : ''}{p.place?.address ? ` · ${p.place.address}` : ''}
                        </p>
                    </div>
                    <button onClick={() => setActive(null)} aria-label="닫기" className="-mr-1 rounded-full p-2 text-gray-400 hover:bg-gray-700"><FiX /></button>
                </div>
                {pos && day && (
                    <>
                        <div className="mt-3 grid grid-cols-2 rounded-lg bg-gray-950/60 p-1 text-sm">
                            <button onClick={() => setFrom('prev')} aria-pressed={from === 'prev'} className={`truncate rounded-md px-2 py-2 ${from === 'prev' ? 'bg-gray-800 font-semibold text-white' : 'text-gray-400'}`}>{prev ? `${prev.name}에서` : '이전 장소에서'}</button>
                            <button onClick={() => { setFrom('me'); if (!me) locate(); }} aria-pressed={from === 'me'} className={`rounded-md px-2 py-2 ${from === 'me' ? 'bg-gray-800 font-semibold text-white' : 'text-gray-400'}`}>📍 현재 위치에서</button>
                        </div>
                        <p className={`mt-2 text-base font-bold ${from === 'me' ? 'text-sky-300' : 'text-emerald-300'}`}>
                            {f ? `${from === 'me' ? '지금 여기서 ' : ''}${legText(f, pos)}` : from === 'me' ? '현재 위치를 찾는 중… (안 되면 지도를 눌러 정하세요)' : '출발지가 없어요 (여행 설정에서 출발지를 정하세요)'}
                        </p>
                    </>
                )}
                {p.place?.unverified && pos && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-950/50 px-3 py-2 text-sm text-amber-200">
                        <span className="min-w-0 flex-1">AI가 알려 준 위치예요. 지도의 핀이 맞는지 확인해 주세요.</span>
                        <button onClick={() => markVerified(p)} className="rounded-md bg-amber-700/60 px-2.5 py-1.5 text-white">맞아요</button>
                        <button onClick={() => { startEdit(p); setDraft(d => (d ? {...d, mode: 'edit'} : d)); runSearch([p.title, p.place?.address].filter(Boolean).join(' ')); }} className="rounded-md bg-gray-800 px-2.5 py-1.5">다시 찾기</button>
                    </div>
                )}
                {!pos && <p className="mt-2 text-sm text-amber-300">위치가 없어 지도·경로에서 빠져요. ‘고치기’에서 위치를 정할 수 있어요.</p>}
                {(p.content.trim() || p.place?.parking) && (
                    <p className="mt-2 whitespace-pre-wrap text-sm text-gray-300">
                        {p.content.trim()}
                        {p.place?.parking && `${p.content.trim() ? '\n' : ''}🅿️ ${p.place.parking.name}${p.place.parking.memo ? ` — ${p.place.parking.memo}` : ''}`}
                    </p>
                )}
                <a
                    href={safe && target ? tmapRoute({name: target.name, lat: target.lat, lng: target.lng}, f) : tmapSearch(p.title)}
                    className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-base font-bold text-white hover:bg-emerald-500"
                >
                    <FiNavigation /> {safe ? `T맵으로 안내${p.place?.parking ? ' (주차장)' : ''}` : 'T맵에서 검색'}
                </a>
                {safe && target && <p className="mt-1 text-center text-xs text-gray-500">{f ? `출발: ${f.name}` : '출발: T맵의 현재 위치'} → 도착: {target.name}</p>}
                <div className="mt-2 flex gap-1.5">
                    {safe && <a href={tmapSearch(p.title)} className={ghost}>T맵 검색</a>}
                    <a href={webMap(p.title, pos)} target="_blank" rel="noopener noreferrer" className={ghost}>웹 지도</a>
                    <button onClick={() => props.onOpenItem(p)} className={ghost}><FiMessageCircle /> 메모·기록{records ? ` ${records}` : ''}</button>
                </div>
                <div className="mt-1.5 flex gap-1.5">
                    {p.plan?.day && <button onClick={() => toggleVisited(p)} className={ghost}><FiCheck /> {p.plan.visited ? '다녀옴 취소' : '다녀옴'}</button>}
                    {next && <button onClick={() => setActive(next.uid)} className={ghost}>다음: <span className="truncate">{next.title}</span> ›</button>}
                    <button onClick={() => startEdit(p)} className={ghost}><FiEdit2 /> 고치기</button>
                </div>
            </div>
        );
    };

    const form = (d: Draft) => {
        const isEdit = d.mode === 'edit';
        const showFields = d.mode !== 'search' || hasPos(d);
        const set = (patch: Partial<Draft>) => setDraft(x => (x ? {...x, ...patch} : x));
        return (
            <div className="rounded-2xl bg-gray-800 p-4">
                <div className="flex items-center">
                    <h3 className="flex-1 text-lg font-semibold text-gray-50">{isEdit ? '장소 고치기' : '＋ 장소 추가'}</h3>
                    <button onClick={cancel} aria-label="취소" className="-mr-1 rounded-full p-2 text-gray-400 hover:bg-gray-700"><FiX /></button>
                </div>
                {!isEdit && (
                    <div className="mt-3 grid grid-cols-3 rounded-lg bg-gray-950/60 p-1 text-sm">
                        {([['search', '🔍 이름 검색'], ['map', '📍 지도에서'], ['name', '✏️ 이름만']] as const).map(([m, l]) => (
                            <button key={m} onClick={() => { set({mode: m}); setResults([]); setPick(m === 'map' && !hasPos(d) ? 'place' : null); }} aria-pressed={d.mode === m} className={`rounded-md px-1 py-2 ${d.mode === m ? 'bg-gray-800 font-semibold text-white' : 'text-gray-400'}`}>{l}</button>
                        ))}
                    </div>
                )}
                {(d.mode === 'search' || (isEdit && results.length > 0)) && (
                    <form className="mt-3 flex gap-1.5" onSubmit={e => { e.preventDefault(); runSearch(d.q); }}>
                        <input value={d.q} onChange={e => set({q: e.target.value})} placeholder="예: 간절곶, 울산대공원, 주소" aria-label="장소 검색" enterKeyHint="search" className={field} autoFocus={!isEdit} />
                        <button disabled={searching === 'place'} className="shrink-0 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-50">{searching === 'place' ? '찾는 중' : '찾기'}</button>
                    </form>
                )}
                {results.length > 0 && (
                    <ul className="mt-2 space-y-1">
                        {results.map((r, i) => (
                            <li key={i}>
                                <button onClick={() => chooseResult(i)} aria-pressed={d.lat === r.lat && d.lng === r.lng} className={`flex w-full gap-2.5 rounded-lg px-3 py-2 text-left ring-1 ${d.lat === r.lat && d.lng === r.lng ? 'bg-emerald-950/60 ring-emerald-700' : 'bg-gray-950/60 ring-gray-700'}`}>
                                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-500 text-xs font-bold text-white">{i + 1}</span>
                                    <span className="min-w-0"><b className="block font-medium text-gray-100">{r.name}</b><span className="block truncate text-xs text-gray-400">{r.address}</span></span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {searchNote && <p className="mt-1.5 text-xs text-gray-500">{searchNote}</p>}
                {showFields ? (
                    <form className="mt-3 space-y-3" onSubmit={e => { e.preventDefault(); commit(); }}>
                        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ${hasPos(d) ? 'text-emerald-200 ring-emerald-800' : 'text-gray-400 ring-gray-700 ring-dashed'}`}>
                            <FiMapPin className="shrink-0" />
                            <span className="min-w-0 flex-1">{hasPos(d) ? `${d.lat!.toFixed(4)}, ${d.lng!.toFixed(4)}${d.src ? ` · ${d.src}` : ''}${d.unverified ? ' · 확인 필요' : ''}` : d.mode === 'name' ? '위치 없이 저장 — 지도·경로에선 빠지고 T맵은 이름으로 검색' : '아직 위치가 없어요'}</span>
                            <button type="button" onClick={() => setPick('place')} className="shrink-0 rounded-md bg-gray-700 px-2.5 py-1.5 text-gray-100">{hasPos(d) ? '지도에서 다시' : '지도에서 정하기'}</button>
                            {isEdit && !results.length && <button type="button" onClick={() => runSearch(d.name)} className="shrink-0 rounded-md bg-gray-700 px-2.5 py-1.5 text-gray-100">검색</button>}
                        </div>
                        {hasPos(d) && <p className="-mt-1.5 text-xs text-gray-500">주황 핀을 끌어서 위치를 조금씩 옮길 수 있어요</p>}
                        <label className="block text-sm text-gray-400">이름<input value={d.name} onChange={e => set({name: e.target.value})} required className={`${field} mt-1`} placeholder="장소 이름" /></label>
                        <div className="grid grid-cols-3 gap-2">
                            <label className="block text-sm text-gray-400">일차
                                <select value={d.day ?? ''} onChange={e => set({day: e.target.value ? +e.target.value : null})} className={`${field} mt-1 px-2`}>
                                    {Array.from({length: nDays}, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}일차</option>)}
                                    <option value="">미정</option>
                                </select>
                            </label>
                            <label className="block text-sm text-gray-400">시각<input type="time" value={d.time} onChange={e => set({time: e.target.value})} className={`${field} mt-1 px-2`} /></label>
                            <label className="block text-sm text-gray-400">머무는 시간<input value={d.stay} onChange={e => set({stay: e.target.value})} placeholder="1시간" className={`${field} mt-1 px-2`} /></label>
                        </div>
                        <label className="block text-sm text-gray-400">장소 메모<textarea value={d.memo} onChange={e => set({memo: e.target.value})} rows={3} placeholder="예약 번호, 입장료, 꼭 먹을 것… (마크다운)" className={`${field} mt-1`} /></label>
                        {hasPos(d) && (
                            <div className={`space-y-2 rounded-lg p-3 ring-1 ${d.parking ? 'ring-emerald-800' : 'ring-gray-700'}`}>
                                <p className="text-sm text-gray-400">🅿️ 주차장 {d.parking ? <b className="font-medium text-emerald-200">{d.parking.name} · {walkText(d.parking, d as {lat: number; lng: number})}</b> : '(선택) — 정하면 T맵 안내가 주차장으로 가요'}</p>
                                {d.parking && (
                                    <div className="flex gap-1.5">
                                        <input value={d.parking.name} onChange={e => set({parking: {...d.parking!, name: e.target.value}})} aria-label="주차장 이름" className={field} />
                                        <button type="button" onClick={() => set({parking: undefined})} className="shrink-0 rounded-lg bg-gray-700 px-3 text-sm">빼기</button>
                                    </div>
                                )}
                                <div className="flex gap-1.5">
                                    <input
                                        value={d.pq}
                                        onChange={e => set({pq: e.target.value})}
                                        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); runParkSearch(); } }}
                                        aria-label="주차장 검색어"
                                        className={field}
                                    />
                                    <button type="button" onClick={runParkSearch} disabled={searching === 'parking'} className="shrink-0 whitespace-nowrap rounded-lg bg-gray-700 px-3 text-sm disabled:opacity-50">{searching === 'parking' ? '찾는 중' : '주변 찾기'}</button>
                                    <button type="button" onClick={() => setPick('parking')} className="shrink-0 whitespace-nowrap rounded-lg bg-gray-700 px-3 text-sm">지도에서</button>
                                </div>
                                {presults.length > 0 && (
                                    <ul className="space-y-1">
                                        {presults.map((r, i) => (
                                            <li key={i}>
                                                <button type="button" onClick={() => choosePark(i)} className={`flex w-full gap-2.5 rounded-lg px-3 py-2 text-left ring-1 ${d.parking?.lat === r.lat ? 'bg-emerald-950/60 ring-emerald-700' : 'bg-gray-950/60 ring-gray-700'}`}>
                                                    <span className="mt-0.5 grid h-5 shrink-0 place-items-center rounded-full bg-indigo-500 px-1.5 text-xs font-bold text-white">P{i + 1}</span>
                                                    <span className="min-w-0"><b className="block font-medium text-gray-100">{r.name}</b><span className="block truncate text-xs text-gray-400">{walkText(r, d as {lat: number; lng: number})} · {r.address}</span></span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        )}
                        <div className="flex gap-1.5">
                            <button type="button" onClick={cancel} className={ghost}>취소</button>
                            {isEdit && <button type="button" onClick={removePlace} className={`${ghost} text-red-300`}>삭제</button>}
                            <button className="flex-[2] rounded-lg bg-emerald-600 px-4 py-2.5 font-semibold text-white hover:bg-emerald-500">{isEdit ? '저장' : '추가'}</button>
                        </div>
                    </form>
                ) : (
                    <p className="mt-3 text-sm text-gray-500">검색 결과(지도의 보라 번호)를 고르면 이름·위치가 채워져요.</p>
                )}
            </div>
        );
    };

    const date = day ? dayDate(trip, day) : undefined;

    return (
        <div className="lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(340px,1fr)] lg:gap-5">
            <div className="-mx-4 lg:sticky lg:mx-0 lg:self-start" style={{top: props.top + 16}}>
                <TripMap
                    markers={markers}
                    lines={lines}
                    fitKey={fitKey}
                    fitTo={fitTo}
                    picking={pick === 'place' ? '지도를 눌러 장소 위치를 정하세요' : pick === 'parking' ? '지도를 눌러 주차장 위치를 정하세요' : pick === 'me' ? '지도를 눌러 현재 위치를 정하세요' : null}
                    onMarker={onMarker}
                    onPick={onPick}
                    onDrag={onDrag}
                    className="h-[42vh] min-h-[280px] overflow-hidden lg:h-[calc(100dvh-var(--trip-top))] lg:rounded-2xl"
                />
                <style>{`:root{--trip-top:${props.top + 40}px}`}</style>
            </div>

            <div className="min-w-0 pt-3 lg:pt-0">
                <div className="mb-3 flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                        <h2 className="text-xl font-bold text-gray-50">🧳 {trip.title}</h2>
                        <p className="text-sm text-gray-400">
                            {trip.start ? `${dateLabel(trip.start)}${trip.end && trip.end !== trip.start ? ` – ${dateLabel(trip.end)}` : ''}` : `${nDays}일`}
                            {trip.origin?.name ? ` · 출발 ${trip.origin.name}` : ''}
                        </p>
                    </div>
                    <button onClick={() => setImportOpen(true)} className="flex items-center gap-1 rounded-lg bg-gray-800 px-2.5 py-2 text-sm text-gray-200 hover:bg-gray-700"><FiUpload /> AI 일정</button>
                    <button onClick={props.onSettings} aria-label="여행 설정" title="여행 설정" className="rounded-lg bg-gray-800 p-2.5 text-gray-300 hover:bg-gray-700"><FiSettings /></button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {Array.from({length: nDays}, (_, i) => i + 1).map(d => (
                        <button key={d} onClick={() => { setTab(d); setActive(null); }} aria-pressed={tab === d} className={chip(tab === d)}>
                            {d}일차{dayDate(trip, d) ? <span className="ml-1 text-xs opacity-75">{dayDate(trip, d)!.slice(5).replace('-', '/')}</span> : ''}
                        </button>
                    ))}
                    <button onClick={() => { setTab('want'); setActive(null); }} aria-pressed={tab === 'want'} className={chip(tab === 'want')}>미정 {placesOf(places, null).length}</button>
                    {!draft && <button onClick={() => startAdd()} className="ml-auto flex items-center gap-1 rounded-full bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-500"><FiPlus /> 장소</button>}
                </div>

                {totals && (
                    <p className="mt-3 flex flex-wrap gap-x-4 text-sm text-gray-400">
                        <span><b className="text-base text-gray-100">{list.length}</b>곳</span>
                        <span>이동 <b className="text-base text-gray-100">{Math.round(totals.k)}km</b></span>
                        <span>약 <b className="text-base text-gray-100">{fmt(totals.m)}</b></span>
                        <span className="text-xs text-gray-600">직선거리로 어림</span>
                    </p>
                )}

                {/* 일차 메모 */}
                {day && (
                    <div className="mt-3 rounded-xl bg-gray-800/60 p-3">
                        <div className="mb-1.5 flex items-center gap-2 text-sm text-gray-400">
                            <span className="flex-1">{day}일차 메모{date ? ` · ${dateLabel(date)}` : ''}</span>
                            {date && <button onClick={() => props.onOpenJournal(date)} className="flex items-center gap-1 rounded-md px-2 py-1 text-emerald-300 hover:bg-gray-700"><FiCalendar /> 그날 일지</button>}
                        </div>
                        <textarea value={dayMemo} onChange={e => setDayMemo(e.target.value)} onBlur={saveDayMemo} rows={dayMemo ? 2 : 1} placeholder="이날 주제, 날씨 대비, 예약 확인할 것…" aria-label={`${day}일차 메모`} className="block w-full resize-y bg-transparent text-sm text-gray-200 outline-none placeholder:text-gray-600" />
                    </div>
                )}

                <div className="mt-3">{draft ? form(draft) : activePlace ? placeCard(activePlace) : null}</div>

                {/* 일정 목록 */}
                <ol className="mt-3">
                    {day && start && (
                        <li className="flex items-center gap-3 px-2 py-2">
                            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gray-700 text-xs font-bold text-white">출</span>
                            <span className="min-w-0"><b className="block font-medium text-gray-100">{start.name}</b><span className="text-xs text-gray-500">{day === 1 ? '여행 출발지' : '전날 마지막 장소에서 출발'}</span></span>
                        </li>
                    )}
                    {day && !start && <li className="px-2 py-2 text-sm text-amber-300">출발지가 없어요. <button onClick={props.onSettings} className="underline">여행 설정</button>에서 정하면 첫 구간도 계산돼요.</li>}
                    {(() => {
                        let prev: GeoPoint | null = start;
                        return list.map((p, i) => {
                            const pos = pointOf(p);
                            const leg = day && pos && prev ? legText(prev, pos) : null;
                            const hot = active === p.uid && from === 'prev';
                            if (pos) prev = pos;
                            return (
                                <li key={p.uid}>
                                    {day && <div className={`ml-[21px] border-l-2 py-1 pl-4 text-xs ${hot ? 'border-emerald-400 font-bold text-emerald-300' : 'border-dotted border-gray-700 text-gray-500'}`}>{leg ? `🚗 ${leg}` : pos ? '' : '위치 미정 — 경로에서 빠짐'}</div>}
                                    <div className="flex items-center gap-1">
                                        <button onClick={() => select(p.uid)} aria-pressed={active === p.uid} className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2.5 text-left ${active === p.uid ? 'bg-emerald-950/60 ring-1 ring-emerald-800' : 'hover:bg-gray-800/60'}`}>
                                            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white" style={{background: p.plan?.visited ? '#1f3a33' : !pos ? '#374151' : day ? dayColor(day) : '#8b5cf6'}}>
                                                {p.plan?.visited ? '✓' : day ? i + 1 : '★'}
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <b className={`block truncate font-medium ${p.plan?.visited ? 'text-gray-500 line-through' : 'text-gray-100'}`}>
                                                    {p.plan?.time && <span className="mr-1.5 text-sm font-normal text-gray-400">{p.plan.time}</span>}{p.title}
                                                </b>
                                                <span className="block truncate text-xs text-gray-500">
                                                    {!pos && <span className="text-amber-400">📍 위치 미정 · </span>}
                                                    {p.place?.unverified && <span className="text-amber-400">확인 필요 · </span>}
                                                    {p.content.split('\n')[0]}
                                                </span>
                                            </span>
                                            {props.recordCount(p.uid) > 0 && <span className="shrink-0 text-xs text-gray-500"><FiMessageCircle className="inline" /> {props.recordCount(p.uid)}</span>}
                                        </button>
                                        {day ? (
                                            <span className="flex shrink-0 flex-col gap-0.5">
                                                <button onClick={() => move(p, -1)} disabled={i === 0} aria-label={`${p.title} 위로`} className="rounded-md bg-gray-800 px-2.5 py-1 text-gray-400 disabled:opacity-30"><FiArrowUp size={13} /></button>
                                                <button onClick={() => move(p, 1)} disabled={i === list.length - 1} aria-label={`${p.title} 아래로`} className="rounded-md bg-gray-800 px-2.5 py-1 text-gray-400 disabled:opacity-30"><FiArrowDown size={13} /></button>
                                            </span>
                                        ) : (
                                            <select value="" onChange={e => e.target.value && toDay(p, +e.target.value)} aria-label={`${p.title} 일차 정하기`} className="shrink-0 rounded-lg bg-gray-800 px-2 py-2 text-sm text-gray-300">
                                                <option value="">일차로 →</option>
                                                {Array.from({length: nDays}, (_, k) => k + 1).map(n => <option key={n} value={n}>{n}일차</option>)}
                                            </select>
                                        )}
                                    </div>
                                </li>
                            );
                        });
                    })()}
                    {!list.length && <li className="px-2 py-6 text-center text-sm text-gray-500">{day ? '아직 장소가 없어요. ＋ 장소나 AI 일정으로 채워 보세요.' : '가고 싶은 곳을 여기 모아 두었다가 일차로 옮기세요.'}</li>}
                </ol>

                {/* 여행 메모 */}
                <section className="mt-6">
                    <div className="mb-2 flex items-center gap-2 px-0.5 text-sm text-gray-400">
                        <span className="flex-1">여행 메모 · 할일 {memos.length}</span>
                        <button onClick={() => props.onNewMemo('memo')} className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-gray-800 hover:text-gray-200"><FiPlus /> 메모</button>
                        <button onClick={() => props.onNewMemo('todo')} className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-gray-800 hover:text-gray-200"><FiPlus /> 할일</button>
                    </div>
                    {memos.length ? (
                        <ul className="divide-y divide-gray-800 rounded-xl bg-gray-800/50">
                            {[...memos].sort((a, b) => Number(!!b.isFavorite) - Number(!!a.isFavorite) || b.updatedAt.localeCompare(a.updatedAt)).map(m => (
                                <li key={m.uid}>
                                    <button onClick={() => props.onOpenItem(m)} className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm hover:bg-gray-800">
                                        {m.kind === 'todo' ? <FiCheckSquare className="shrink-0 text-sky-400" /> : <FiFileText className="shrink-0 text-gray-400" />}
                                        <span className="min-w-0 flex-1 truncate text-gray-100">{m.isFavorite ? '★ ' : ''}{m.title}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="px-0.5 text-sm text-gray-500">예약 정보, 짐 목록 같은 여행 전체 메모를 여기에 두세요. 장소를 <span className="text-violet-300">@이름</span>으로 연결하면 장소의 ‘메모·기록’에도 보여요.</p>
                    )}
                </section>

                <section className="mt-6 flex flex-wrap gap-1.5 text-sm">
                    <button onClick={() => doExport(false)} className={ghost}><FiCopy /> AI에 고쳐 달라고 복사</button>
                    <button onClick={() => doExport(true)} className={ghost}><FiDownload /> 일정 파일로 내보내기</button>
                </section>
            </div>

            {importOpen && (
                <TripImportDialog
                    trip={trip}
                    places={places}
                    currentDay={day}
                    onClose={() => setImportOpen(false)}
                    onDone={async (msg, focusDay) => {
                        setImportOpen(false);
                        await props.onChanged();
                        if (focusDay !== undefined) setTab(focusDay ?? 'want');
                        setFitKey(`import:${Date.now()}`);
                        toast(msg);
                    }}
                    onSaveTrip={props.onSaveTrip}
                />
            )}
        </div>
    );
};

const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`);

export default TripView;
