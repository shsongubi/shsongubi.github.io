import React, {useState} from 'react';
import {FiMapPin, FiX} from 'react-icons/fi';
import {normalizePath} from '../utils/folders';
import {hasPos, searchPlaces, type SearchHit, type Trip} from '../utils/trip';

interface Props {
    trip: Trip | null;              // null = 새 여행
    existingPaths: string[];
    onClose: () => void;
    onSave: (t: Trip, isNew: boolean) => Promise<void>;
    onDelete?: (t: Trip) => void;
}

const box = 'mt-1 w-full rounded-lg bg-gray-950/60 px-3 py-2 text-base text-gray-100 outline-none ring-1 ring-gray-700 focus:ring-emerald-600';

/** 새 여행 만들기 / 여행 설정 (이름·기간·출발지) */
const TripSettingsDialog: React.FC<Props> = ({trip, existingPaths, onClose, onSave, onDelete}) => {
    const [title, setTitle] = useState(trip?.title ?? '');
    const [start, setStart] = useState(trip?.start ?? '');
    const [end, setEnd] = useState(trip?.end ?? '');
    const [days, setDays] = useState(trip?.days ?? 2);
    const [origin, setOrigin] = useState(trip?.origin?.name ?? '');
    const [pos, setPos] = useState<{lat: number; lng: number} | null>(hasPos(trip?.origin) ? {lat: trip!.origin!.lat!, lng: trip!.origin!.lng!} : null);
    const [hits, setHits] = useState<SearchHit[]>([]);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);

    const find = async () => {
        if (!origin.trim()) return;
        setNote('찾는 중…');
        try {
            const r = await searchPlaces(origin.trim());
            setHits(r);
            setNote(r.length ? '맞는 곳을 고르세요' : '찾지 못했어요. 역·주소 등 다른 이름으로 찾아 보세요');
        } catch {
            setNote('검색에 실패했어요');
        }
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const name = title.trim();
        if (!name) return;
        if (start && end && end < start) return setNote('끝나는 날이 시작보다 빠릅니다');
        const path = trip?.path ?? normalizePath(`여행/${name.replace(/\//g, '·')}`);
        if (!trip && existingPaths.includes(path)) return setNote('같은 이름의 여행이 이미 있어요');
        setBusy(true);
        try {
            await onSave({
                ...(trip ?? {dayMemos: {}, dayTitles: {}}),
                path, title: name, start: start || undefined, end: end || undefined, days: Math.max(1, Math.min(60, days || 1)),
                origin: origin.trim() ? {name: origin.trim(), ...(pos ?? {})} : undefined,
                updatedAt: new Date().toISOString(),
            } as Trip, !trip);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
            <form role="dialog" aria-label={trip ? '여행 설정' : '새 여행'} onClick={e => e.stopPropagation()} onSubmit={submit} className="max-h-[92dvh] w-full space-y-3 overflow-y-auto rounded-t-2xl bg-gray-900 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-2xl">
                <div className="flex items-center"><h2 className="flex-1 text-lg font-semibold text-gray-50">{trip ? '여행 설정' : '🧳 새 여행'}</h2><button type="button" onClick={onClose} aria-label="닫기" className="-mr-2 rounded-full p-2 hover:bg-gray-800"><FiX /></button></div>
                <label className="block text-sm text-gray-400">여행 이름<input value={title} onChange={e => setTitle(e.target.value)} required autoFocus placeholder="예: 울산 1박 2일" className={box} /></label>
                {!trip && <p className="-mt-1 text-xs text-gray-500">‘여행/{title.trim() || '이름'}’ 자리가 만들어지고, 장소·메모·할일이 이 안에 모입니다.</p>}
                <div className="grid grid-cols-2 gap-2">
                    <label className="block text-sm text-gray-400">시작<input type="date" value={start} onChange={e => setStart(e.target.value)} className={box} /></label>
                    <label className="block text-sm text-gray-400">끝<input type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} className={box} /></label>
                </div>
                {!(start && end) && <label className="block text-sm text-gray-400">날짜를 모르면 일수<input type="number" min={1} max={60} value={days} onChange={e => setDays(+e.target.value)} className={box} /></label>}
                <div>
                    <label className="block text-sm text-gray-400">출발지 (1일차 첫 구간 계산)
                        <div className="flex gap-1.5">
                            <input value={origin} onChange={e => { setOrigin(e.target.value); setPos(null); }} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); find(); } }} placeholder="예: 울산역, 집 주소" className={box} />
                            <button type="button" onClick={find} className="mt-1 shrink-0 rounded-lg bg-gray-800 px-3 text-sm text-gray-100">찾기</button>
                        </div>
                    </label>
                    <p className={`mt-1 flex items-center gap-1 text-xs ${pos ? 'text-emerald-300' : 'text-gray-500'}`}><FiMapPin /> {pos ? `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}` : origin ? '위치 없음 — 찾기로 위치를 정하면 첫 구간도 계산돼요' : '선택'}</p>
                    {hits.length > 0 && (
                        <ul className="mt-1.5 space-y-1">
                            {hits.map((h, i) => (
                                <li key={i}><button type="button" onClick={() => { setOrigin(h.name); setPos({lat: h.lat, lng: h.lng}); setHits([]); setNote(''); }} className="w-full rounded-lg bg-gray-800 px-3 py-2 text-left text-sm"><b className="block font-medium text-gray-100">{h.name}</b><span className="block truncate text-xs text-gray-400">{h.address}</span></button></li>
                            ))}
                        </ul>
                    )}
                    {note && <p className="mt-1 text-xs text-amber-300">{note}</p>}
                </div>
                <div className="flex gap-2 pt-1">
                    {trip && onDelete && <button type="button" onClick={() => onDelete(trip)} className="rounded-lg bg-gray-800 px-3 py-2.5 text-sm text-red-300">여행 설정 지우기</button>}
                    <button disabled={busy} className="flex-1 rounded-lg bg-emerald-600 py-2.5 font-semibold text-white disabled:opacity-50">{trip ? '저장' : '여행 만들기'}</button>
                </div>
            </form>
        </div>
    );
};

export default TripSettingsDialog;
