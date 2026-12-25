import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {FiArrowUpRight, FiCalendar, FiCheckSquare, FiChevronRight, FiFileText, FiImage, FiInbox, FiLock, FiMapPin, FiPlus, FiStar, FiX} from 'react-icons/fi';
import type {JournalEntry, Memo, MemoKind} from '../types/memo';
import {stripRefs} from '../utils/links';
import {folderName, pathLabel} from '../utils/folders';
import {categoryIcon} from '../utils/presets';
import {hostOf, linkOf, type RecentEntry, relativeTime} from '../utils/recent';
import {localDate, parseTodo, shortStamp, todayStr, todoStats} from '../utils/todo';

export interface PinnedPlace {
    kind: MemoKind;
    path: string;
}

export interface QuickSave {
    text: string;
    place: string;      // '' = 정리 안 된 기록
    toJournal?: boolean; // 오늘 일지에 기록
}

const JOURNAL_CHIP_KEY = 'memo.qc.journal'; // 일지 칩을 켠 날짜 (다음 날 자동으로 꺼짐)

interface Props {
    memos: Memo[];                      // 숨긴 글 제외
    recent: RecentEntry[];
    pinnedPlaces: PinnedPlace[];
    quickPlaces: string[];              // 빠른 기록 아래 자리 칩 (자주 쓴 자리)
    latestDaily: Memo | null;
    stagedCount: number;
    onQuickSave: (q: QuickSave) => Promise<void>;
    onQuickImage: (files: File[], place: string) => Promise<void>;
    onExpand: (q: QuickSave) => void;   // 편집 화면에서 이어 쓰기
    onOpen: (memo: Memo, split?: boolean) => void;   // split: Shift+클릭 → PC에서 나란히 보기
    onOpenPlace: (p: PinnedPlace) => void;
    onOpenInbox: () => void;
    onOpenDaily: () => void;            // 오늘 일일업무 열기/만들기
    todayEntries: JournalEntry[];       // 오늘 일지 기록
    onOpenJournal: () => void;
    onEditPins: () => void;
    onUnpinPlace: (p: PinnedPlace) => void;
    onAddLink: () => void;
    onOpenImports: () => void;
}

const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const section = 'mb-2 mt-6 flex items-center justify-between px-0.5 text-sm text-gray-400 first:mt-0';
const tile = 'rounded-xl bg-gray-800 ring-1 ring-gray-700/60 hover:ring-gray-600';

const KindIcon: React.FC<{memo: Memo}> = ({memo}) =>
    memo.isSealed ? <FiLock className="shrink-0 text-violet-300" /> : memo.kind === 'todo' ? <FiCheckSquare className="shrink-0 text-sky-400" /> : memo.kind === 'place' ? <FiMapPin className="shrink-0 text-emerald-400" /> : linkOf(memo.content) ? <FiArrowUpRight className="shrink-0 text-violet-300" /> : <FiFileText className="shrink-0 text-gray-400" />;

/** 빠른 기록: 쓰고 Enter면 저장. 종류는 첫 글자로 알아챈다 */
const QuickCapture: React.FC<Pick<Props, 'quickPlaces' | 'onQuickSave' | 'onQuickImage' | 'onExpand'>> = ({quickPlaces, onQuickSave, onQuickImage, onExpand}) => {
    const [text, setText] = useState('');
    const [place, setPlace] = useState('');
    const [toJournal, setToJournal] = useState(() => {
        try {
            return localStorage.getItem(JOURNAL_CHIP_KEY) === new Date().toDateString();
        } catch {
            return false;
        }
    });
    const pickJournal = (on: boolean) => {
        setToJournal(on);
        try {
            if (on) localStorage.setItem(JOURNAL_CHIP_KEY, new Date().toDateString());
            else localStorage.removeItem(JOURNAL_CHIP_KEY);
        } catch { /* 무시 */ }
    };
    const [busy, setBusy] = useState(false);
    const ref = useRef<HTMLTextAreaElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }, [text]);

    const kindHint = /^\s*(-\s*)?\[\s?\]/.test(text) ? '할일로 저장' : /^\s*(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?\s*$/.test(text) && text.includes('.') ? '링크로 저장' : null;

    const save = async () => {
        if (!text.trim() || busy) return;
        setBusy(true);
        try {
            await onQuickSave({text, place, toJournal});
            setText('');
        } finally {
            setBusy(false);
            ref.current?.focus();
        }
    };

    return (
        <div className="rounded-2xl bg-gray-800 p-3 ring-1 ring-emerald-600/70 focus-within:ring-2 focus-within:ring-emerald-500">
            <textarea
                ref={ref}
                rows={1}
                value={text}
                onChange={e => setText(e.target.value)}
                onKeyDown={e => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        save();
                    }
                }}
                placeholder="생각난 걸 바로 적기…"
                aria-label="빠른 기록"
                enterKeyHint="done"
                className="block w-full resize-none bg-transparent text-base leading-relaxed text-gray-100 outline-none placeholder:text-gray-500"
            />
            <div className="mt-2 flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <button
                        type="button"
                        onClick={() => pickJournal(!toJournal)}
                        aria-pressed={toJournal}
                        title="켜 두면 오늘은 일지에 바로 기록 (다음 날 자동으로 꺼짐)"
                        className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs ${toJournal ? 'bg-emerald-700/70 text-white' : 'bg-gray-900 text-gray-400'}`}
                    >
                        📅 일지
                    </button>
                    {['', ...quickPlaces.slice(0, 3)].map(p => (
                        <button
                            key={p || 'inbox'}
                            type="button"
                            onClick={() => {
                                setPlace(p);
                                pickJournal(false);
                            }}
                            aria-pressed={!toJournal && place === p}
                            className={`flex max-w-[11rem] shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs ${!toJournal && place === p ? 'bg-emerald-700/70 text-white' : 'bg-gray-900 text-gray-400'}`}
                        >
                            {p ? <span>{categoryIcon(p)}</span> : <FiInbox size={12} />}
                            <span className="truncate">{p ? folderName(p) : '정리 안 된 기록'}</span>
                        </button>
                    ))}
                </div>
                <button type="button" onClick={() => fileRef.current?.click()} aria-label="사진으로 기록" title="사진으로 기록" className="shrink-0 rounded-lg p-2 text-gray-400 hover:bg-gray-700">
                    <FiImage size={17} />
                </button>
                <button type="button" onClick={() => onExpand({text, place})} aria-label="편집 화면에서 이어 쓰기" title="편집 화면에서 이어 쓰기" className="shrink-0 rounded-lg p-2 text-gray-400 hover:bg-gray-700">
                    <FiArrowUpRight size={17} />
                </button>
                <button type="button" onClick={save} disabled={!text.trim() || busy} className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
                    저장
                </button>
            </div>
            <p className="mt-1.5 text-[11px] text-gray-500">
                {toJournal ? <span className="text-emerald-300">오늘 일지에 시각과 함께 기록</span> : kindHint ? <span className="text-emerald-300">{kindHint}</span> : 'Enter 저장 · Shift+Enter 줄바꿈'}<span className="hidden text-gray-600 sm:inline"> · - [ ] 로 시작하면 할일, 주소만 쓰면 링크</span>
            </p>
            <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={async e => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (files.length) await onQuickImage(files, place);
                }}
            />
        </div>
    );
};

const HomeView: React.FC<Props> = props => {
    const {memos, recent, pinnedPlaces, latestDaily, stagedCount, onOpen} = props;
    const today = todayStr();
    const now = new Date();
    const byUid = useMemo(() => new Map(memos.map(m => [m.uid, m])), [memos]);

    // 오늘: 진행 중이거나 오늘까지 마감인 할일 항목 (어느 할일 글에 있든)
    const todayTasks = useMemo(() => {
        const out: {memo: Memo; text: string; status: string; due?: string}[] = [];
        memos.filter(m => m.kind === 'todo' && !m.isSealed).forEach(m =>
            parseTodo(m.content).tasks.forEach(t => {
                if (!t.text || t.status === 'done' || t.status === 'hold') return;
                if (t.status === 'progress' || (t.due && t.due <= today)) out.push({memo: m, text: t.text, status: t.status, due: t.due});
            }),
        );
        return out.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')).slice(0, 8);
    }, [memos, today]);

    const dailyToday = latestDaily && localDate(latestDaily.createdAt) === today ? latestDaily : null;
    const dailyStats = dailyToday ? todoStats(dailyToday.content) : null;

    const links = useMemo(
        () => memos
            .filter(m => !m.isSealed && linkOf(m.content))
            .sort((a, b) => Number(!!b.isFavorite) - Number(!!a.isFavorite) || b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 12),
        [memos],
    );
    const linkUids = new Set(links.map(l => l.uid));
    const pinnedItems = memos.filter(m => m.isFavorite && !linkUids.has(m.uid)).slice(0, 8);
    const recentItems = recent.map(r => ({r, m: byUid.get(r.uid)})).filter((x): x is {r: RecentEntry; m: Memo} => !!x.m).slice(0, 8);
    const inboxCount = memos.filter(m => !m.category).length;
    const placeCount = (p: PinnedPlace) => memos.filter(m => m.category === p.path || m.category.startsWith(p.path + '/')).length;

    return (
        <div className="mx-auto max-w-2xl lg:mx-0 lg:max-w-3xl">
            <QuickCapture {...props} />

            {/* 오늘 */}
            <div className={section}>
                <span className="font-medium text-gray-200">오늘 · {now.getMonth() + 1}월 {now.getDate()}일 {DAYS[now.getDay()]}</span>
                <button onClick={props.onOpenJournal} className="flex items-center gap-0.5 text-xs text-gray-400 hover:text-gray-200">
                    일지 열기 <FiChevronRight />
                </button>
            </div>
            <div className={`${tile} p-3`}>
                {dailyToday && (
                    <button onClick={e => onOpen(dailyToday, e.shiftKey)} className="mb-2 flex w-full items-center gap-2 text-left">
                        <FiCalendar className="shrink-0 text-emerald-400" />
                        <span className="min-w-0 flex-1 truncate font-medium text-gray-100">{dailyToday.title}</span>
                        {dailyStats && dailyStats.total > 0 && <span className="shrink-0 text-xs text-gray-400">완료 {dailyStats.done}/{dailyStats.total}</span>}
                    </button>
                )}
                {props.todayEntries.length > 0 && (
                    <button onClick={props.onOpenJournal} className="mb-2 block w-full space-y-1 rounded-lg bg-gray-900/50 px-2.5 py-2 text-left text-sm hover:bg-gray-900">
                        <span className="block text-xs text-emerald-300/80">📅 오늘 일지 {props.todayEntries.length}</span>
                        {props.todayEntries.slice(-3).map(e => (
                            <span key={e.id} className="flex gap-2">
                                <span className="shrink-0 tabular-nums text-gray-500">{e.time}</span>
                                <span className="min-w-0 flex-1 truncate text-gray-300">{stripRefs(e.content).split('\n')[0]}</span>
                            </span>
                        ))}
                    </button>
                )}
                {!dailyToday && (
                    <button onClick={props.onOpenDaily} className="mb-1 flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-xs text-gray-500 hover:text-gray-300">
                        <FiCalendar className="shrink-0" /> 오늘 일일업무(할일) 만들기
                    </button>
                )}
                {todayTasks.length ? (
                    <ul className="space-y-0.5">
                        {todayTasks.map((t, i) => (
                            <li key={i}>
                                <button onClick={e => onOpen(t.memo, e.shiftKey)} className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-sm hover:bg-gray-700/60">
                                    <span className={`h-3 w-3 shrink-0 rounded-full border-2 ${t.status === 'progress' ? 'border-sky-400 bg-sky-400' : 'border-gray-500'}`} />
                                    <span className="min-w-0 flex-1 truncate text-gray-200">{t.text}</span>
                                    {t.due && t.due < today && <span className="shrink-0 text-xs font-medium text-red-400">{shortStamp(t.due)} 지남</span>}
                                    {t.due === today && <span className="shrink-0 text-xs text-amber-300">오늘 마감</span>}
                                    {!t.due && t.status === 'progress' && <span className="max-w-[35%] shrink-0 truncate text-xs text-gray-500">{t.memo.title}</span>}
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="px-1 text-sm text-gray-500">진행 중이거나 오늘 마감인 할일이 없습니다.</p>
                )}
            </div>

            {/* 고정한 자리 */}
            <div className={section}>
                <span>고정한 자리</span>
                <button onClick={props.onEditPins} className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-200"><FiPlus /> 추가</button>
            </div>
            {pinnedPlaces.length ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {pinnedPlaces.map(p => (
                        <div key={p.path} className={`${tile} group relative`}>
                            <button onClick={() => props.onOpenPlace(p)} className="block w-full p-3 text-left">
                                <span className="block text-lg leading-none">{categoryIcon(p.path)}</span>
                                <span className="mt-1.5 block truncate text-sm font-medium text-gray-100">{folderName(p.path)}</span>
                                <span className="block truncate text-xs text-gray-500">
                                    {placeCount(p)}개{p.path.includes('/') && ` · ${pathLabel(p.path.split('/').slice(0, -1).join('/'))}`}
                                </span>
                            </button>
                            <button
                                onClick={() => props.onUnpinPlace(p)}
                                aria-label={`${folderName(p.path)} 고정 해제`}
                                className="absolute right-1 top-1 rounded-full p-1.5 text-gray-500 opacity-0 hover:bg-gray-700 hover:text-gray-200 focus:opacity-100 group-hover:opacity-100 max-lg:opacity-60"
                            >
                                <FiX size={13} />
                            </button>
                        </div>
                    ))}
                </div>
            ) : (
                <button onClick={props.onEditPins} className="w-full rounded-xl border border-dashed border-gray-700 px-3 py-4 text-sm text-gray-500 hover:border-gray-500 hover:text-gray-300">
                    자주 가는 폴더를 고정하면 여기서 바로 열 수 있습니다
                </button>
            )}

            {/* 자주 쓰는 링크 */}
            <div className={section}>
                <span>자주 쓰는 링크</span>
                <button onClick={props.onAddLink} className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-200"><FiPlus /> 추가</button>
            </div>
            {links.length ? (
                <div className="flex flex-wrap gap-1.5">
                    {links.map(l => {
                        const url = linkOf(l.content) as string;
                        return (
                            <span key={l.uid} className="flex max-w-full items-stretch overflow-hidden rounded-full bg-violet-950/70 text-sm text-violet-200 ring-1 ring-violet-800/60">
                                <a href={url} target="_blank" rel="noopener noreferrer" title={url} className="flex min-w-0 items-center gap-1.5 py-1.5 pl-3 pr-2 hover:bg-violet-900/70">
                                    {l.isFavorite && <FiStar size={11} fill="currentColor" className="shrink-0 text-amber-300" />}
                                    <span className="truncate">{l.title || hostOf(url)}</span>
                                </a>
                                <button onClick={e => onOpen(l, e.shiftKey)} aria-label={`${l.title} 링크 정보`} className="border-l border-violet-800/60 px-2 text-violet-400 hover:bg-violet-900/70">⋯</button>
                            </span>
                        );
                    })}
                </div>
            ) : (
                <p className="px-0.5 text-sm text-gray-500">빠른 기록에 주소를 적거나 ‘추가’로 링크를 등록하세요.</p>
            )}

            {/* 고정한 항목 */}
            {pinnedItems.length > 0 && (
                <>
                    <div className={section}><span>고정한 항목</span></div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {pinnedItems.map(m => (
                            <button key={m.uid} onClick={e => onOpen(m, e.shiftKey)} className={`${tile} flex items-center gap-2 px-3 py-2.5 text-left text-sm`}>
                                <KindIcon memo={m} />
                                <span className="min-w-0 flex-1 truncate text-gray-100">{m.title}</span>
                                {m.category && <span className="max-w-[40%] shrink-0 truncate text-xs text-gray-500">{folderName(m.category)}</span>}
                            </button>
                        ))}
                    </div>
                </>
            )}

            {/* 최근 본 항목 */}
            <div className={section}>
                <span>최근 본 항목</span>
                <button onClick={props.onOpenInbox} className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-200">
                    <FiInbox /> 정리 안 된 기록 {inboxCount}
                </button>
            </div>
            {recentItems.length ? (
                <ul className="divide-y divide-gray-800 rounded-xl bg-gray-800/50">
                    {recentItems.map(({r, m}) => (
                        <li key={r.uid}>
                            <button onClick={e => onOpen(m, e.shiftKey)} className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm hover:bg-gray-800">
                                <KindIcon memo={m} />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-gray-100">{m.title}</span>
                                    {m.category && <span className="block truncate text-xs text-gray-500">{pathLabel(m.category)}</span>}
                                </span>
                                <span className="shrink-0 text-xs text-gray-500">{relativeTime(r.at)}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="px-0.5 text-sm text-gray-500">글을 열어 보면 여기에 쌓입니다.</p>
            )}

            {stagedCount > 0 && (
                <button onClick={props.onOpenImports} className="mt-6 flex w-full items-center gap-2 rounded-xl bg-emerald-950/50 px-3 py-2.5 text-sm text-emerald-200 hover:bg-emerald-950">
                    <FiInbox /> 가져온 글 보관함에 {stagedCount}개가 기다리고 있습니다 <FiChevronRight className="ml-auto" />
                </button>
            )}
            {memos.length === 0 && (
                <p className="mt-8 text-center text-sm text-gray-500">맨 위 입력창에 첫 기록을 남겨 보세요.</p>
            )}
        </div>
    );
};

export default HomeView;
