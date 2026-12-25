import React, {useMemo, useState} from 'react';
import {FiAlertTriangle, FiCheck, FiCopy, FiX} from 'react-icons/fi';
import {saveMemo} from '../db/memoDB';
import type {Memo} from '../types/memo';
import {copyText, newId} from '../utils/format';
import {
    aiPrompt, hasPos, type ImportPlace, km, parseTripImport, placeFields, placesOf, searchPlaces, type Trip, type TripImport, tripDays,
} from '../utils/trip';
import {addDays} from '../utils/journal';

interface Props {
    trip: Trip;
    places: Memo[];
    currentDay: number | null;
    onClose: () => void;
    onDone: (msg: string, focusDay?: number | null) => void;
    onSaveTrip: (t: Trip) => Promise<void>;
}

type Check = {state: 'ok' | 'far' | 'found' | 'none' | 'error'; lat?: number; lng?: number; address?: string; dist?: number};
const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const box = 'w-full rounded-lg bg-gray-950/60 px-3 py-2 text-base text-gray-100 outline-none ring-1 ring-gray-700 focus:ring-emerald-600';

/** AI 일정 가져오기: 요청문 복사 → AI 답 붙여 넣기 → 미리보기·위치 확인 → 가져오기 */
const TripImportDialog: React.FC<Props> = ({trip, places, currentDay, onClose, onDone, onSaveTrip}) => {
    const nDays = tripDays(trip);
    const [scope, setScope] = useState<'trip' | 'day' | 'places'>(places.length ? 'day' : 'trip');
    const [scopeDay, setScopeDay] = useState(currentDay ?? 1);
    const [text, setText] = useState('');
    const [err, setErr] = useState('');
    const [data, setData] = useState<TripImport | null>(null);
    const [targetDay, setTargetDay] = useState(currentDay ?? 1);
    const [mode, setMode] = useState<'append' | 'replace'>('append');
    const [dup, setDup] = useState<'skip' | 'merge' | 'new'>('merge');
    const [withTrip, setWithTrip] = useState(true);
    const [checks, setChecks] = useState<Record<string, Check>>({});
    const [checking, setChecking] = useState<{done: number; total: number} | null>(null);
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);

    const existing = useMemo(() => new Map(places.map(p => [norm(p.title), p])), [places]);
    // 가져올 장소 목록 (일차 → 장소). 일차 하나만 있으면 고른 일차로
    const rows = useMemo(() => {
        if (!data) return [] as {key: string; day: number | null; p: ImportPlace}[];
        const single = data.days.length === 1 && data.kind === 'days';
        const out: {key: string; day: number | null; p: ImportPlace}[] = [];
        data.days.forEach(d => d.places.forEach((p, i) => out.push({key: `${d.day}:${i}`, day: single ? targetDay : d.day, p})));
        data.places.forEach((p, i) => out.push({key: `w:${i}`, day: data.kind === 'places' && targetDay > 0 && mode === 'append' && scope === 'day' ? targetDay : null, p}));
        return out;
    }, [data, targetDay, mode, scope]);

    const read = () => {
        setErr('');
        try {
            const r = parseTripImport(text);
            setData(r);
            setChecks({});
            if (r.days.length === 1) setTargetDay(r.kind === 'days' ? currentDay ?? r.days[0].day : r.days[0].day);
            setWithTrip(!!r.trip && (!trip.start || !trip.origin));
        } catch (e) {
            setErr(e instanceof Error ? e.message : '읽지 못했습니다');
        }
    };

    /** 이름·주소로 검색해서 AI 좌표가 맞는지 확인 (1초에 하나씩) */
    const verify = async () => {
        const todo = rows.filter(r => !checks[r.key]);
        setChecking({done: 0, total: todo.length});
        for (let i = 0; i < todo.length; i++) {
            const {key, p} = todo[i];
            let c: Check = {state: 'none'};
            try {
                let hits = await searchPlaces([p.name, p.address?.split(' ').slice(0, 2).join(' ')].filter(Boolean).join(' '));
                if (!hits.length && p.address) hits = await searchPlaces(p.address);
                if (!hits.length) hits = await searchPlaces(p.name);
                const near = hasPos(p) ? [...hits].sort((a, b) => km(p, a) - km(p, b))[0] : hits[0];
                if (near) {
                    const dist = hasPos(p) ? km(p, near) / 1.3 : undefined;
                    c = {state: dist == null ? 'found' : dist < 2 ? 'ok' : 'far', lat: near.lat, lng: near.lng, address: near.address, dist};
                }
            } catch {
                c = {state: 'error'};
            }
            setChecks(x => ({...x, [key]: c}));
            setChecking({done: i + 1, total: todo.length});
        }
        setChecking(null);
    };

    const apply = async () => {
        if (!data) return;
        setBusy(true);
        try {
            const now = new Date().toISOString();
            // 여행 정보·일차 메모
            let t: Trip = {...trip};
            const maxDay = Math.max(nDays, ...rows.map(r => r.day ?? 0), ...data.days.map(d => (data.kind === 'days' && data.days.length === 1 ? targetDay : d.day)));
            if (withTrip && data.trip) {
                const o = data.trip.origin;
                t = {
                    ...t,
                    start: data.trip.start ?? t.start,
                    end: data.trip.end ?? t.end,
                    origin: o ? {name: o.name, ...(hasPos(o) ? {lat: o.lat, lng: o.lng} : hasPos(t.origin) && t.origin?.name === o.name ? {lat: t.origin.lat, lng: t.origin.lng} : {})} : t.origin,
                };
            }
            if (maxDay > tripDays(t)) {
                if (t.start) t.end = addDays(t.start, maxDay - 1);
                t.days = maxDay;
            }
            const memos = {...(t.dayMemos ?? {})}, titles = {...(t.dayTitles ?? {})};
            data.days.forEach(d => {
                const n = data.kind === 'days' && data.days.length === 1 ? targetDay : d.day;
                if (d.memo && !(memos[n] ?? '').includes(d.memo)) memos[n] = [memos[n], d.memo].filter(Boolean).join('\n');
                if (d.title) titles[n] = d.title;
            });
            t = {...t, dayMemos: memos, dayTitles: titles, updatedAt: now};
            await onSaveTrip(t);

            // 일차 바꾸기: 그 일차의 기존 장소는 미정으로
            const touched = new Set(rows.map(r => r.day).filter((d): d is number => d != null));
            const saves: Memo[] = [];
            if (mode === 'replace') places.filter(p => p.plan?.day != null && touched.has(p.plan.day)).forEach(p => saves.push({...p, plan: {...p.plan!, day: null}, updatedAt: now}));
            const orderBase = new Map<number | null, number>();
            const nextOrder = (d: number | null) => {
                if (!orderBase.has(d)) {
                    const cur = mode === 'replace' && d != null ? [] : placesOf(places, d);
                    orderBase.set(d, cur.length ? Math.max(...cur.map(p => p.plan?.order ?? 0)) + 10 : 0);
                }
                const v = orderBase.get(d)!;
                orderBase.set(d, v + 10);
                return v;
            };
            let added = 0, merged = 0, skipped = 0;
            rows.forEach(({key, day, p}) => {
                const c = checks[key];
                const f = placeFields(p);
                if (c && (c.state === 'ok' || c.state === 'found') && c.lat != null) {
                    f.place = {...f.place, lat: c.lat, lng: c.lng, unverified: false, source: c.state === 'ok' ? 'AI · 검색으로 확인' : '검색', address: f.place.address ?? c.address};
                }
                const old = existing.get(norm(p.name));
                if (old && dup === 'skip') return void skipped++;
                if (old && dup === 'merge') {
                    merged++;
                    const keepPos = hasPos(old.place) && !old.place?.unverified;
                    saves.push({
                        ...old,
                        content: f.content && !old.content.includes(f.content) ? [old.content, f.content].filter(Boolean).join('\n') : old.content,
                        place: {...f.place, ...old.place, ...(keepPos ? {} : {lat: f.place.lat, lng: f.place.lng, unverified: f.place.unverified}), address: old.place?.address ?? f.place.address, parking: old.place?.parking ?? f.place.parking},
                        plan: {...(old.plan ?? {order: 0, day}), day, order: nextOrder(day), time: f.plan.time ?? old.plan?.time, stay: f.plan.stay ?? old.plan?.stay},
                        updatedAt: now,
                    });
                    return;
                }
                added++;
                saves.push({
                    uid: newId(), kind: 'place', title: p.name, category: trip.path, content: f.content, hashtags: [], imageIds: [], isFavorite: false, comments: [],
                    createdAt: now, updatedAt: now, place: f.place, plan: {...f.plan, day, order: nextOrder(day)},
                });
            });
            // 같은 장소가 두 번 저장되지 않게 마지막 것만
            const last = new Map(saves.map(m => [m.uid, m]));
            for (const m of last.values()) await saveMemo(m);
            if (data.trip?.memo) {
                await saveMemo({
                    uid: newId(), kind: 'memo', title: '여행 메모 (AI)', category: trip.path, content: data.trip.memo, hashtags: [], imageIds: [], isFavorite: true, comments: [], createdAt: now, updatedAt: now,
                });
            }
            const firstDay = rows[0]?.day ?? null;
            onDone(`장소 ${added}곳 추가${merged ? ` · ${merged}곳 합침` : ''}${skipped ? ` · ${skipped}곳 건너뜀` : ''}`, firstDay);
        } finally {
            setBusy(false);
        }
    };

    const promptText = aiPrompt(scope, {title: trip.title, start: trip.start, end: trip.end, day: scopeDay});
    const coordState = (key: string, p: ImportPlace) => {
        const c = checks[key];
        if (c?.state === 'ok') return <span className="text-emerald-300"><FiCheck className="inline" /> 위치 확인됨</span>;
        if (c?.state === 'found') return <span className="text-emerald-300"><FiCheck className="inline" /> 검색으로 위치 찾음</span>;
        if (c?.state === 'far') return <span className="text-amber-300"><FiAlertTriangle className="inline" /> 검색 결과와 {c.dist!.toFixed(1)}km 차이 · AI 좌표로 넣고 ‘확인 필요’ 표시</span>;
        if (c?.state === 'none') return <span className="text-amber-300">검색에서 못 찾음 · {hasPos(p) ? 'AI 좌표로(확인 필요)' : '위치 미정'}</span>;
        if (c?.state === 'error') return <span className="text-red-300">검색 실패</span>;
        return hasPos(p) ? <span className="text-amber-300">AI 좌표 · 확인 필요</span> : p.address ? <span className="text-gray-400">주소만 · 위치 확인 권장</span> : <span className="text-gray-500">이름만 · 위치 미정</span>;
    };
    const singleDay = data?.kind === 'days' && data.days.length === 1;

    return (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
            <div role="dialog" aria-label="AI 일정 가져오기" onClick={e => e.stopPropagation()} className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-gray-900 sm:max-w-2xl sm:rounded-2xl">
                <div className="flex items-center border-b border-gray-800 px-4 py-3">
                    <h2 className="flex-1 text-lg font-semibold text-gray-50">AI 일정 가져오기</h2>
                    <button onClick={onClose} aria-label="닫기" className="-mr-2 rounded-full p-2 hover:bg-gray-800"><FiX /></button>
                </div>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                    {!data ? (
                        <>
                            <section>
                                <h3 className="font-medium text-gray-200">① AI에 보낼 요청문 복사</h3>
                                <div className="mt-2 grid grid-cols-3 rounded-lg bg-gray-950/60 p-1 text-sm">
                                    {([['trip', '여행 전체'], ['day', '일차 하나'], ['places', '장소 후보']] as const).map(([v, l]) => (
                                        <button key={v} onClick={() => setScope(v)} aria-pressed={scope === v} className={`rounded-md py-2 ${scope === v ? 'bg-gray-800 font-semibold text-white' : 'text-gray-400'}`}>{l}</button>
                                    ))}
                                </div>
                                {scope === 'day' && (
                                    <label className="mt-2 flex items-center gap-2 text-sm text-gray-400">몇 일차?
                                        <select value={scopeDay} onChange={e => setScopeDay(+e.target.value)} className="rounded-lg bg-gray-800 px-2 py-1.5 text-gray-100">
                                            {Array.from({length: Math.max(nDays, 7)}, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}일차</option>)}
                                        </select>
                                    </label>
                                )}
                                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-950 p-3 text-xs leading-relaxed text-gray-400">{promptText}</pre>
                                <button
                                    onClick={async () => {
                                        const ok = await copyText(promptText);
                                        setCopied(ok);
                                        setErr(ok ? '' : '복사하지 못했어요. 위 글을 길게 눌러 복사하세요');
                                    }}
                                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-gray-800 py-2.5 text-sm text-gray-100 hover:bg-gray-700"
                                >
                                    {copied ? <><FiCheck /> 복사했어요 — ‘조건:’ 줄을 채워 AI에 보내세요</> : <><FiCopy /> 요청문 복사</>}
                                </button>
                            </section>
                            <section>
                                <h3 className="font-medium text-gray-200">② AI 답을 붙여 넣기</h3>
                                <textarea value={text} onChange={e => setText(e.target.value)} rows={7} placeholder={'```json\n{ "format": "memo-trip/1", "days": [ … ] }\n```'} aria-label="AI 답 붙여 넣기" className={`${box} mt-2 font-mono text-sm`} />
                                {err && <p className="mt-1.5 text-sm text-red-300">{err}</p>}
                                <button onClick={read} disabled={!text.trim()} className="mt-2 w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white disabled:opacity-40">읽고 미리보기</button>
                                <p className="mt-2 text-xs text-gray-500">설명이 섞인 답, 코드 블록, 끝에 쉼표가 남은 JSON도 읽습니다. 내보낸 일정 파일 내용을 붙여 넣어도 됩니다.</p>
                            </section>
                        </>
                    ) : (
                        <>
                            <section className="space-y-2 text-sm">
                                <p className="text-gray-300">
                                    {data.kind === 'trip' ? '여행 전체 일정' : data.kind === 'days' ? `일정 ${data.days.length}일치` : '장소 후보'} · 장소 {rows.length}곳
                                    {data.warnings.length > 0 && <span className="block text-amber-300">{data.warnings.join(' · ')}</span>}
                                </p>
                                {data.trip && (
                                    <label className="flex items-start gap-2 rounded-lg bg-gray-800/60 p-3">
                                        <input type="checkbox" checked={withTrip} onChange={e => setWithTrip(e.target.checked)} className="mt-1 h-4 w-4 accent-emerald-500" />
                                        <span>여행 정보도 넣기 <span className="block text-xs text-gray-400">{[data.trip.start && `${data.trip.start}${data.trip.end ? ` ~ ${data.trip.end}` : ''}`, data.trip.origin && `출발 ${data.trip.origin.name}`].filter(Boolean).join(' · ') || '기간·출발지 없음'}</span></span>
                                    </label>
                                )}
                                {(singleDay || (data.kind === 'places' && scope === 'day')) && (
                                    <label className="flex items-center gap-2 text-gray-300">넣을 일차
                                        <select value={targetDay} onChange={e => setTargetDay(+e.target.value)} className="rounded-lg bg-gray-800 px-2 py-1.5">
                                            {Array.from({length: Math.max(nDays, targetDay)}, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}일차</option>)}
                                        </select>
                                    </label>
                                )}
                                {data.kind !== 'places' && (
                                    <div className="grid grid-cols-2 rounded-lg bg-gray-950/60 p-1">
                                        <button onClick={() => setMode('append')} aria-pressed={mode === 'append'} className={`rounded-md py-2 ${mode === 'append' ? 'bg-gray-800 font-semibold text-white' : 'text-gray-400'}`}>기존 일정 뒤에 붙이기</button>
                                        <button onClick={() => setMode('replace')} aria-pressed={mode === 'replace'} className={`rounded-md py-2 ${mode === 'replace' ? 'bg-gray-800 font-semibold text-white' : 'text-gray-400'}`}>그 일차 바꾸기</button>
                                    </div>
                                )}
                                {mode === 'replace' && <p className="text-xs text-gray-500">바뀌는 일차의 기존 장소는 지우지 않고 ‘미정’으로 옮깁니다.</p>}
                                {rows.some(r => existing.has(norm(r.p.name))) && (
                                    <label className="flex flex-wrap items-center gap-2 text-gray-300">이미 있는 장소
                                        <select value={dup} onChange={e => setDup(e.target.value as typeof dup)} className="rounded-lg bg-gray-800 px-2 py-1.5">
                                            <option value="merge">합치기 (일차·시각 갱신, 메모 덧붙임)</option>
                                            <option value="skip">건너뛰기</option>
                                            <option value="new">따로 하나 더</option>
                                        </select>
                                    </label>
                                )}
                            </section>
                            <section>
                                <div className="mb-2 flex items-center gap-2">
                                    <h3 className="flex-1 font-medium text-gray-200">미리보기</h3>
                                    <button onClick={verify} disabled={!!checking} className="rounded-lg bg-gray-800 px-3 py-2 text-sm text-gray-100 hover:bg-gray-700 disabled:opacity-60">
                                        {checking ? `위치 확인 중 ${checking.done}/${checking.total}` : '🔍 위치 확인 (검색)'}
                                    </button>
                                </div>
                                <p className="mb-2 text-xs text-gray-500">AI가 준 좌표는 틀릴 때가 많아요. ‘위치 확인’은 이름·주소로 검색해 2km 안이면 확인됨으로, 못 찾으면 ‘확인 필요’로 넣습니다. 확인 필요인 장소는 T맵에서 이름으로 검색됩니다.</p>
                                <ul className="space-y-1">
                                    {rows.map(r => (
                                        <li key={r.key} className="rounded-lg bg-gray-800/60 px-3 py-2 text-sm">
                                            <div className="flex gap-2">
                                                <span className="shrink-0 text-gray-500">{r.day ? `${r.day}일차` : '미정'}</span>
                                                <span className="min-w-0 flex-1"><b className="font-medium text-gray-100">{r.p.time && <span className="mr-1 font-normal text-gray-400">{r.p.time}</span>}{r.p.name}</b>
                                                    {existing.has(norm(r.p.name)) && <span className="ml-1.5 rounded bg-gray-700 px-1.5 text-xs text-gray-300">이미 있음</span>}</span>
                                            </div>
                                            <div className="mt-0.5 text-xs">{coordState(r.key, r.p)}</div>
                                            {r.p.memo && <div className="mt-0.5 truncate text-xs text-gray-500">{r.p.memo}</div>}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                            <div className="flex gap-2">
                                <button onClick={() => setData(null)} className="flex-1 rounded-lg bg-gray-800 py-2.5 text-gray-200">다시 붙여 넣기</button>
                                <button onClick={apply} disabled={busy || !!checking} className="flex-[2] rounded-lg bg-emerald-600 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? '가져오는 중…' : `${rows.length}곳 가져오기`}</button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );

};

export default TripImportDialog;
