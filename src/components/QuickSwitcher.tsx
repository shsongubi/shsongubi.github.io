import React, {useEffect, useMemo, useRef, useState} from 'react';
import {FiArrowUpRight, FiCheckSquare, FiCornerDownLeft, FiFileText, FiFolder, FiLock, FiSearch, FiZap} from 'react-icons/fi';
import type {Memo} from '../types/memo';
import {pathLabel} from '../utils/folders';
import {linkOf, type RecentEntry} from '../utils/recent';

export interface SwitcherAction {
    id: string;
    label: string;
    hint?: string;
    run: () => void;
}

interface Props {
    memos: Memo[];
    folders: string[];
    recent: RecentEntry[];
    actions: SwitcherAction[];
    canSplit: boolean;
    onOpen: (memo: Memo, split: boolean) => void;
    onPlace: (path: string) => void;
    onClose: () => void;
}

type Row =
    | {type: 'memo'; key: string; memo: Memo}
    | {type: 'place'; key: string; path: string}
    | {type: 'action'; key: string; action: SwitcherAction};

const norm = (s: string) => s.toLowerCase();

/** 점수: 제목 앞부분 일치 > 제목 포함 > 폴더 포함 > 본문 포함 */
function score(m: Memo, terms: string[]) {
    const t = norm(m.title);
    const body = norm(m.content);
    const cat = norm(m.category);
    let s = 0;
    for (const term of terms) {
        if (t.startsWith(term)) s += 6;
        else if (t.includes(term)) s += 4;
        else if (cat.includes(term)) s += 2;
        else if (body.includes(term)) s += 1;
        else return 0;
    }
    return s;
}

/** Ctrl/⌘+K 빠른 이동: 글·자리·명령을 한 곳에서 찾아 바로 연다 */
const QuickSwitcher: React.FC<Props> = ({memos, folders, recent, actions, canSplit, onOpen, onPlace, onClose}) => {
    const [q, setQ] = useState('');
    const [sel, setSel] = useState(0);
    const listRef = useRef<HTMLUListElement>(null);

    const rows = useMemo<Row[]>(() => {
        const terms = norm(q).split(/\s+/).filter(Boolean);
        if (!terms.length) {
            const byUid = new Map(memos.map(m => [m.uid, m]));
            const rec = recent.map(r => byUid.get(r.uid)).filter((m): m is Memo => !!m).slice(0, 8);
            return [
                ...rec.map(m => ({type: 'memo' as const, key: `m:${m.uid}`, memo: m})),
                ...actions.map(a => ({type: 'action' as const, key: `a:${a.id}`, action: a})),
            ];
        }
        const ms = memos
            .map(m => ({m, s: score(m, terms)}))
            .filter(x => x.s > 0)
            .sort((a, b) => b.s - a.s || b.m.updatedAt.localeCompare(a.m.updatedAt))
            .slice(0, 30)
            .map(({m}) => ({type: 'memo' as const, key: `m:${m.uid}`, memo: m}));
        const ps = folders
            .filter(p => terms.every(t => norm(p).includes(t)))
            .slice(0, 6)
            .map(p => ({type: 'place' as const, key: `p:${p}`, path: p}));
        const as = actions
            .filter(a => terms.every(t => norm(a.label).includes(t)))
            .map(a => ({type: 'action' as const, key: `a:${a.id}`, action: a}));
        return [...ps, ...ms, ...as];
    }, [q, memos, folders, recent, actions]);

    useEffect(() => setSel(0), [q]);
    useEffect(() => {
        listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({block: 'nearest'});
    }, [sel]);

    const choose = (row: Row | undefined, split = false) => {
        if (!row) return;
        onClose();
        if (row.type === 'memo') onOpen(row.memo, split);
        else if (row.type === 'place') onPlace(row.path);
        else row.action.run();
    };

    const icon = (r: Row) =>
        r.type === 'place' ? <FiFolder className="text-amber-300" />
            : r.type === 'action' ? <FiZap className="text-emerald-400" />
                : r.memo.isSealed ? <FiLock className="text-violet-300" />
                    : r.memo.kind === 'todo' ? <FiCheckSquare className="text-sky-400" />
                        : linkOf(r.memo.content) ? <FiArrowUpRight className="text-violet-300" />
                            : <FiFileText className="text-gray-400" />;

    return (
        <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/60 px-3 pt-[12vh]" onClick={onClose}>
            <div role="dialog" aria-label="빠른 이동" onClick={e => e.stopPropagation()} className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-gray-900 shadow-2xl ring-1 ring-gray-700">
                <label className="flex items-center gap-2 border-b border-gray-800 px-4">
                    <FiSearch className="shrink-0 text-gray-500" />
                    <input
                        autoFocus
                        value={q}
                        onChange={e => setQ(e.target.value)}
                        onKeyDown={e => {
                            if (e.nativeEvent.isComposing) return;
                            if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                setSel(i => Math.min(rows.length - 1, i + 1));
                            } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                setSel(i => Math.max(0, i - 1));
                            } else if (e.key === 'Enter') {
                                e.preventDefault();
                                choose(rows[sel], e.shiftKey);
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                onClose();
                            }
                        }}
                        placeholder="글 제목, 폴더, 명령 찾기…"
                        aria-label="빠른 이동 검색"
                        className="min-w-0 flex-1 bg-transparent py-3.5 text-base text-gray-100 outline-none placeholder:text-gray-500"
                    />
                    <kbd className="hidden rounded border border-gray-700 px-1.5 text-[11px] text-gray-500 sm:block">Esc</kbd>
                </label>
                <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1.5">
                    {!q.trim() && rows.length > 0 && <li className="px-4 pb-1 pt-1.5 text-xs text-gray-500">최근 본 항목 · 명령</li>}
                    {rows.map((r, i) => (
                        <li key={r.key}>
                            <button
                                data-idx={i}
                                onMouseMove={() => setSel(i)}
                                onClick={e => choose(r, e.shiftKey)}
                                className={`flex w-full items-center gap-3 px-4 py-2 text-left text-sm ${i === sel ? 'bg-gray-800' : ''}`}
                            >
                                <span className="shrink-0">{icon(r)}</span>
                                <span className="min-w-0 flex-1 truncate text-gray-100">
                                    {r.type === 'memo' ? r.memo.title : r.type === 'place' ? pathLabel(r.path) : r.action.label}
                                </span>
                                <span className="max-w-[40%] shrink-0 truncate text-xs text-gray-500">
                                    {r.type === 'memo' ? (r.memo.category ? pathLabel(r.memo.category) : '정리 안 된 기록') : r.type === 'place' ? '자리' : r.action.hint ?? ''}
                                </span>
                                {i === sel && <FiCornerDownLeft className="hidden shrink-0 text-gray-500 sm:block" />}
                            </button>
                        </li>
                    ))}
                    {!rows.length && <li className="px-4 py-8 text-center text-sm text-gray-500">찾는 항목이 없습니다</li>}
                </ul>
                <div className="hidden gap-4 border-t border-gray-800 px-4 py-2 text-[11px] text-gray-500 sm:flex">
                    <span>↑↓ 이동</span>
                    <span>Enter 열기</span>
                    {canSplit && <span>Shift+Enter 나란히 보기</span>}
                </div>
            </div>
        </div>
    );
};

export default QuickSwitcher;
