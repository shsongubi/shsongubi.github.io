import {useCallback, useState} from 'react';

/** 최근 본 항목 (이 기기에만 저장) */
const KEY = 'memo.recent';
const MAX = 30;

export interface RecentEntry {
    uid: string;
    at: string;
}

const read = (): RecentEntry[] => {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
        return Array.isArray(v) ? v.filter(e => e && typeof e.uid === 'string') : [];
    } catch {
        return [];
    }
};

export function useRecent() {
    const [recent, setRecent] = useState<RecentEntry[]>(read);
    const push = useCallback((uid: string) => {
        setRecent(prev => {
            const next = [{uid, at: new Date().toISOString()}, ...prev.filter(e => e.uid !== uid)].slice(0, MAX);
            try {
                localStorage.setItem(KEY, JSON.stringify(next));
            } catch { /* 저장 불가 환경은 무시 */ }
            return next;
        });
    }, []);
    return [recent, push] as const;
}

/** "방금", "5분 전", "어제" … */
export function relativeTime(iso: string) {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return '방금';
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
    if (diff < 172800) return '어제';
    if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}일 전`;
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 본문이 주소 하나(또는 [이름](주소) 하나)인 글 → 링크로 취급 */
export function linkOf(content: string): string | null {
    const first = content.trim().split('\n')[0]?.trim() ?? '';
    const md = /^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)$/.exec(first);
    if (md) return md[1];
    return /^https?:\/\/\S+$/.test(first) ? first : null;
}

export const isUrlOnly = (text: string) => /^https?:\/\/\S+$/.test(text.trim()) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text.trim());
export const toUrl = (text: string) => (/^https?:\/\//.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
export const hostOf = (url: string) => {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
};
