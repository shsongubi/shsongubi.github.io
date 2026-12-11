import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
    FiArrowUpRight, FiAtSign, FiCalendar, FiCheckSquare, FiChevronLeft, FiChevronRight, FiCopy, FiEdit2, FiFileText, FiMoreHorizontal, FiTrash2,
} from 'react-icons/fi';
import type {JournalEntry, Memo} from '../types/memo';
import {pathLabel} from '../utils/folders';
import {addDays, countsByDate, dateLabel, fmtDate, journalsOn, parseDate} from '../utils/journal';
import {localDate, todayStr, todoStats} from '../utils/todo';
import MarkdownView from './MarkdownView';
import MentionInput, {type MentionInputHandle} from './MentionInput';

interface Props {
    date: string;
    journals: Memo[];
    items: Memo[];                  // 일지가 아닌 글 (숨긴 글 제외)
    dailyTodo: Memo | null;         // 그날의 일일업무 (예전 방식 할일)
    highlightEntry?: string;
    onDate: (d: string) => void;
    onAdd: (content: string) => Promise<void>;
    onUpdate: (journal: Memo, entryId: string, content: string) => Promise<void>;
    onDelete: (journal: Memo, entryId: string) => Promise<void>;
    onExtract: (journal: Memo, entry: JournalEntry) => void;
    onCopyLink: (journal: Memo, entry: JournalEntry) => void;
    onCreateMention: (title: string) => Promise<Memo | null>;
    onOpen: (memo: Memo, split?: boolean) => void;
    onOpenDaily: () => void;
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

const Calendar: React.FC<{date: string; counts: ReturnType<typeof countsByDate>; onPick: (d: string) => void}> = ({date, counts, onPick}) => {
    const [month, setMonth] = useState(() => date.slice(0, 7));
    useEffect(() => setMonth(date.slice(0, 7)), [date]);
    const first = parseDate(`${month}-01`);
    const startPad = first.getDay();
    const daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const shift = (n: number) => {
        const d = new Date(first.getFullYear(), first.getMonth() + n, 1);
        setMonth(fmtDate(d).slice(0, 7));
    };
    const today = todayStr();
    return (
        <div className="mx-auto max-w-sm rounded-xl bg-gray-800/70 p-3 ring-1 ring-gray-700/60">
            <div className="mb-2 flex items-center justify-between">
                <button onClick={() => shift(-1)} aria-label="이전 달" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-700"><FiChevronLeft /></button>
                <span className="text-sm font-medium text-gray-200">{first.getFullYear()}년 {first.getMonth() + 1}월</span>
                <button onClick={() => shift(1)} aria-label="다음 달" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-700"><FiChevronRight /></button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
                {WEEK.map((w, i) => <span key={w} className={`py-1 ${i === 0 ? 'text-red-300/70' : 'text-gray-500'}`}>{w}</span>)}
                {Array.from({length: startPad}, (_, i) => <span key={`p${i}`} />)}
                {Array.from({length: daysIn}, (_, i) => {
                    const d = `${month}-${String(i + 1).padStart(2, '0')}`;
                    const e = counts.entries.get(d) ?? 0;
                    const c = counts.created.get(d) ?? 0;
                    return (
                        <button
                            key={d}
                            onClick={() => onPick(d)}
                            aria-label={`${dateLabel(d)}${e ? `, 일지 기록 ${e}개` : ''}${c ? `, 만든 글 ${c}개` : ''}`}
                            aria-pressed={d === date}
                            className={`flex aspect-square flex-col items-center justify-center rounded-lg text-sm ${d === date ? 'bg-emerald-600 text-white' : d === today ? 'text-emerald-300 ring-1 ring-emerald-600/60' : 'text-gray-300 hover:bg-gray-700'}`}
                        >
                            {i + 1}
                            <span className="mt-0.5 flex h-1.5 gap-0.5">
                                {e > 0 && <span className={`h-1.5 w-1.5 rounded-full ${d === date ? 'bg-white' : 'bg-emerald-400'}`} />}
                                {c > 0 && <span className={`h-1.5 w-1.5 rounded-full ${d === date ? 'bg-white/60' : 'bg-gray-500'}`} />}
                            </span>
                        </button>
                    );
                })}
            </div>
            <p className="mt-2 flex gap-3 text-[11px] text-gray-500">
                <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> 일지 기록</span>
                <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-gray-500" /> 그날 만든 글</span>
            </p>
        </div>
    );
};

const EntryRow: React.FC<{
    journal: Memo;
    entry: JournalEntry;
    highlight: boolean;
    candidates: Memo[];
    props: Props;
}> = ({journal, entry, highlight, candidates, props}) => {
    const [menu, setMenu] = useState(false);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(entry.content);
    const rowRef = useRef<HTMLLIElement>(null);

    useEffect(() => {
        if (highlight) rowRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'});
    }, [highlight]);

    const save = async () => {
        if (draft.trim() && draft !== entry.content) await props.onUpdate(journal, entry.id, draft);
        setEditing(false);
    };

    return (
        <li ref={rowRef} id={`entry-${entry.id}`} className={`group relative flex gap-3 rounded-lg px-2 py-2.5 ${highlight ? 'bg-emerald-950/60 ring-1 ring-emerald-700/60' : 'hover:bg-gray-800/50'}`}>
            <time className="w-11 shrink-0 pt-0.5 text-sm tabular-nums text-gray-500">{entry.time}</time>
            <div className="min-w-0 flex-1">
                {editing ? (
                    <div className="rounded-lg bg-gray-900 p-2 ring-1 ring-emerald-600/70">
                        <MentionInput
                            value={draft}
                            onChange={setDraft}
                            candidates={candidates}
                            onCreate={props.onCreateMention}
                            onSubmit={save}
                            onEscape={() => setEditing(false)}
                            autoFocus
                            ariaLabel="기록 고치기"
                            className="text-[15px] text-gray-100"
                        />
                        <div className="mt-1.5 flex justify-end gap-1.5 text-sm">
                            <button onClick={() => setEditing(false)} className="rounded-lg px-2.5 py-1 text-gray-400 hover:bg-gray-800">취소</button>
                            <button onClick={save} className="rounded-lg bg-emerald-600 px-2.5 py-1 text-white">저장</button>
                        </div>
                    </div>
                ) : (
                    <MarkdownView content={entry.content} />
                )}
            </div>
            {!editing && (
                <div className="relative shrink-0">
                    <button onClick={() => setMenu(v => !v)} aria-label="기록 메뉴" aria-expanded={menu} className="rounded-lg p-1.5 text-gray-500 opacity-70 hover:bg-gray-700 hover:text-gray-200 group-hover:opacity-100">
                        <FiMoreHorizontal />
                    </button>
                    {menu && (
                        <>
                            <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
                            <div className="absolute right-0 top-8 z-40 w-48 overflow-hidden rounded-xl bg-gray-800 py-1 text-sm shadow-2xl ring-1 ring-gray-700">
                                {[
                                    {label: '고치기', icon: <FiEdit2 />, run: () => { setDraft(entry.content); setEditing(true); }},
                                    {label: '메모로 꺼내기', icon: <FiArrowUpRight />, run: () => props.onExtract(journal, entry)},
                                    {label: '링크 복사', icon: <FiCopy />, run: () => props.onCopyLink(journal, entry)},
                                    {label: '삭제', icon: <FiTrash2 />, danger: true, run: () => window.confirm('이 기록을 삭제할까요?') && props.onDelete(journal, entry.id)},
                                ].map(it => (
                                    <button
                                        key={it.label}
                                        onClick={() => {
                                            setMenu(false);
                                            it.run();
                                        }}
                                        className={`flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-gray-700 ${it.danger ? 'text-red-300' : 'text-gray-200'}`}
                                    >
                                        {it.icon} {it.label}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            )}
        </li>
    );
};

/** 업무 일지: 하루 하나, 쓰면 시각이 붙어 쌓인다. @로 관련 글을 연결하면 그 글의 '기록' 칸에도 보인다 */
const JournalView: React.FC<Props> = props => {
    const {date, journals, items, dailyTodo, highlightEntry, onDate} = props;
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [calendar, setCalendar] = useState(false);
    const inputRef = useRef<MentionInputHandle>(null);
    const today = todayStr();
    const isToday = date === today;

    const dayJournals = useMemo(() => journalsOn(journals, date), [journals, date]);
    const entries = useMemo(
        () => dayJournals.flatMap(j => (j.entries ?? []).map(e => ({j, e}))).sort((a, b) => a.e.time.localeCompare(b.e.time) || a.e.createdAt.localeCompare(b.e.createdAt)),
        [dayJournals],
    );
    const candidates = useMemo(() => items.filter(m => m.kind !== 'journal'), [items]);
    const madeThatDay = useMemo(() => items.filter(m => localDate(m.createdAt) === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [items, date]);
    const counts = useMemo(() => countsByDate(journals, items), [journals, items]);
    const dailyStats = dailyTodo ? todoStats(dailyTodo.content) : null;

    const submit = async () => {
        if (!draft.trim() || busy) return;
        setBusy(true);
        try {
            await props.onAdd(draft);
            setDraft('');
        } finally {
            setBusy(false);
            inputRef.current?.focus();
        }
    };

    return (
        <div className="mx-auto max-w-2xl lg:mx-0 lg:max-w-3xl">
            <div className="mb-3 flex items-center gap-1">
                <button onClick={() => onDate(addDays(date, -1))} aria-label="전날" className="rounded-lg p-2 text-gray-400 hover:bg-gray-800"><FiChevronLeft size={18} /></button>
                <h2 className="min-w-0 flex-1 text-center text-lg font-semibold text-gray-100">
                    {dateLabel(date, date.slice(0, 4) !== today.slice(0, 4))} 일지
                </h2>
                <button onClick={() => onDate(addDays(date, 1))} aria-label="다음날" className="rounded-lg p-2 text-gray-400 hover:bg-gray-800"><FiChevronRight size={18} /></button>
            </div>
            <div className="mb-3 flex items-center justify-center gap-2 text-sm">
                {!isToday && <button onClick={() => onDate(today)} className="rounded-full bg-gray-800 px-3 py-1 text-gray-300 hover:bg-gray-700">오늘로</button>}
                <button onClick={() => setCalendar(v => !v)} aria-pressed={calendar} className={`flex items-center gap-1 rounded-full px-3 py-1 ${calendar ? 'bg-gray-200 text-gray-900' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`}>
                    <FiCalendar size={13} /> 달력
                </button>
            </div>
            {calendar && (
                <div className="mb-4">
                    <Calendar date={date} counts={counts} onPick={d => onDate(d)} />
                </div>
            )}

            {/* 그날 할일 (일일업무) */}
            {(dailyTodo || isToday) && (
                <button
                    onClick={() => (dailyTodo ? props.onOpen(dailyTodo) : props.onOpenDaily())}
                    className="mb-3 flex w-full items-center gap-2 rounded-xl bg-gray-800/70 px-3 py-2.5 text-left text-sm ring-1 ring-gray-700/60 hover:bg-gray-800"
                >
                    <FiCheckSquare className="shrink-0 text-sky-400" />
                    <span className="min-w-0 flex-1 truncate text-gray-200">{dailyTodo ? dailyTodo.title : '오늘 할일(일일업무) 만들기'}</span>
                    {dailyStats && dailyStats.total > 0 && <span className="shrink-0 text-xs text-gray-400">완료 {dailyStats.done}/{dailyStats.total}</span>}
                    <FiChevronRight className="shrink-0 text-gray-500" />
                </button>
            )}

            {/* 기록 */}
            {entries.length ? (
                <ul className="space-y-0.5">
                    {entries.map(({j, e}) => (
                        <EntryRow key={e.id} journal={j} entry={e} highlight={highlightEntry === e.id} candidates={candidates} props={props} />
                    ))}
                </ul>
            ) : (
                <p className="py-6 text-center text-sm text-gray-500">{isToday ? '오늘 있었던 일을 적어 보세요. 시각은 자동으로 붙습니다.' : '이날 일지 기록이 없습니다.'}</p>
            )}

            {/* 쓰기 */}
            <div className="mt-3 rounded-2xl bg-gray-800 p-3 ring-1 ring-emerald-600/70 focus-within:ring-2 focus-within:ring-emerald-500">
                <MentionInput
                    ref={inputRef}
                    value={draft}
                    onChange={setDraft}
                    candidates={candidates}
                    onCreate={props.onCreateMention}
                    onSubmit={submit}
                    placeholder={isToday ? '무슨 일이 있었나요? @로 관련 글 연결' : `${dateLabel(date)}에 기록 추가 (@로 연결)`}
                    ariaLabel="일지 기록"
                    className="text-base text-gray-100"
                />
                <div className="mt-2 flex items-center gap-2 text-[11px] text-gray-500">
                    <button onClick={() => inputRef.current?.insertMention()} className="flex items-center gap-1 rounded-lg bg-gray-900 px-2 py-1 text-xs text-gray-300 hover:bg-gray-700">
                        <FiAtSign size={12} /> 연결
                    </button>
                    <span className="min-w-0 flex-1 truncate">Enter 저장 · Shift+Enter 줄바꿈{isToday ? ' · 시각 자동' : ' · 이날 23:59로 저장'}</span>
                    <button onClick={submit} disabled={!draft.trim() || busy} className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">기록</button>
                </div>
            </div>

            {/* 그날 만든 글 */}
            {madeThatDay.length > 0 && (
                <div className="mt-6">
                    <div className="mb-2 px-0.5 text-sm text-gray-400">이날 만든 글 {madeThatDay.length}</div>
                    <ul className="divide-y divide-gray-800 rounded-xl bg-gray-800/50">
                        {madeThatDay.map(m => (
                            <li key={m.uid}>
                                <button onClick={e => props.onOpen(m, e.shiftKey)} className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm hover:bg-gray-800">
                                    {m.kind === 'todo' ? <FiCheckSquare className="shrink-0 text-sky-400" /> : <FiFileText className="shrink-0 text-gray-400" />}
                                    <span className="min-w-0 flex-1 truncate text-gray-100">{m.title}</span>
                                    {m.category && <span className="max-w-[40%] shrink-0 truncate text-xs text-gray-500">{pathLabel(m.category)}</span>}
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
};

export default JournalView;
