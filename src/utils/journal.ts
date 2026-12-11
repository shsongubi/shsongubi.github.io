import type {JournalEntry, Memo} from '../types/memo';
import {newId} from './format';
import {linkedUids, stripRefs} from './links';
import {localDate} from './todo';

/** 업무 일지: 하루 하나, 시각별 기록(entries). @연결은 [@제목](memo:uid) 링크로 저장 */
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

export const parseDate = (d: string) => {
    const [y, m, day] = d.split('-').map(Number);
    return new Date(y, m - 1, day);
};
export const fmtDate = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
export const addDays = (d: string, n: number) => {
    const dt = parseDate(d);
    dt.setDate(dt.getDate() + n);
    return fmtDate(dt);
};
export const dateLabel = (d: string, withYear = false) => {
    const dt = parseDate(d);
    return `${withYear ? `${dt.getFullYear()}년 ` : ''}${dt.getMonth() + 1}월 ${dt.getDate()}일 ${DAYS[dt.getDay()]}`;
};
export const shortDate = (d: string) => {
    const dt = parseDate(d);
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
};
export const journalTitle = (d: string) => `${dateLabel(d)} 일지`;

export const nowTime = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const isJournal = (m: Memo) => m.kind === 'journal';

/** 예전 앱·검색·내보내기에서도 읽히도록 기록을 글로 풀어 둔다 */
export const entriesToContent = (entries: JournalEntry[]) =>
    entries.map(e => `**${e.time}** ${e.content.replace(/\n/g, '\n  ')}`).join('\n\n');

export const sortEntries = (entries: JournalEntry[]) =>
    [...entries].sort((a, b) => a.time.localeCompare(b.time) || a.createdAt.localeCompare(b.createdAt));

export function newJournal(date: string): Memo {
    const now = new Date().toISOString();
    return {
        uid: newId(), kind: 'journal', title: journalTitle(date), category: '', content: '', hashtags: [], imageIds: [],
        isFavorite: false, comments: [], createdAt: now, updatedAt: now, journalDate: date, entries: [],
    };
}

export function newEntry(content: string, time = nowTime()): JournalEntry {
    const now = new Date().toISOString();
    return {id: newId(), time, content: content.trim(), createdAt: now, updatedAt: now};
}

/** 일지 글에 기록 목록을 바꿔 넣는다 (본문도 함께 갱신) */
export function withEntries(j: Memo, entries: JournalEntry[]): Memo {
    const sorted = sortEntries(entries);
    return {...j, entries: sorted, content: entriesToContent(sorted), updatedAt: new Date().toISOString()};
}

/** 같은 날짜 일지가 여러 기기에서 따로 만들어졌을 수 있다 → 오래된 것을 기본으로 */
export const journalsOn = (journals: Memo[], date: string) =>
    journals.filter(j => j.journalDate === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

export interface EntryRef {
    journal: Memo;
    entry: JournalEntry;
}

/** 글 uid → 그 글을 @로 언급한 일지 기록 (최신 먼저) */
export function journalRefs(journals: Memo[]) {
    const map = new Map<string, EntryRef[]>();
    journals.forEach(j =>
        (j.entries ?? []).forEach(entry =>
            linkedUids(entry.content).forEach(uid => {
                const list = map.get(uid) ?? [];
                list.push({journal: j, entry});
                map.set(uid, list);
            }),
        ),
    );
    map.forEach(list => list.sort((a, b) => `${b.journal.journalDate} ${b.entry.time}`.localeCompare(`${a.journal.journalDate} ${a.entry.time}`)));
    return map;
}

/** 기록 글 앞부분 (꺼내기 제목 등) */
export const entryHead = (content: string, max = 40) => {
    const line = stripRefs(content).split('\n').find(l => l.trim()) ?? '';
    const t = line.replace(/^[-*+]\s+(\[[ xX/-]\]\s+)?/, '').replace(/[#>*_`~]/g, '').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t || '기록';
};

/** 날짜별 개수 (달력 표시용) */
export function countsByDate(journals: Memo[], items: Memo[]) {
    const entries = new Map<string, number>();
    const created = new Map<string, number>();
    journals.forEach(j => j.journalDate && entries.set(j.journalDate, (entries.get(j.journalDate) ?? 0) + (j.entries?.length ?? 0)));
    items.forEach(m => {
        const d = localDate(m.createdAt);
        created.set(d, (created.get(d) ?? 0) + 1);
    });
    return {entries, created};
}

/** 같은 일지를 두 기기에서 따로 쓴 경우: 기록을 id로 합친다 (같은 기록은 나중에 고친 쪽) */
export function mergeJournal(local: Memo, incoming: Memo): Memo {
    const byId = new Map<string, JournalEntry>();
    [...(local.entries ?? []), ...(incoming.entries ?? [])].forEach(e => {
        const prev = byId.get(e.id);
        if (!prev || e.updatedAt > prev.updatedAt) byId.set(e.id, e);
    });
    const newer = incoming.updatedAt > local.updatedAt ? incoming : local;
    const sorted = sortEntries([...byId.values()]);
    return {...newer, id: local.id, entries: sorted, content: entriesToContent(sorted)};
}
