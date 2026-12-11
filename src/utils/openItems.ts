import {useCallback, useEffect, useState} from 'react';

/** 열어 둔 항목 (브라우저 탭처럼 위쪽 띠에 남는다, 이 기기에만 저장) */
const KEY = 'memo.open';
export const MAX_OPEN = 10;

export interface OpenState {
    items: string[];            // uid, 최근에 연 것이 앞
    primary: string | null;     // 지금 보는 항목 (PC: 오른쪽 패널)
    secondary: string | null;   // 나란히 보기 (PC에서 Shift+클릭)
}

const EMPTY: OpenState = {items: [], primary: null, secondary: null};

const read = (): OpenState => {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
        if (!v || !Array.isArray(v.items)) return EMPTY;
        const items = v.items.filter((x: unknown) => typeof x === 'string').slice(0, MAX_OPEN);
        // 다시 들어왔을 때 패널이 갑자기 열려 있지 않도록 띠만 복원한다
        return {items, primary: null, secondary: null};
    } catch {
        return EMPTY;
    }
};

export function useOpenItems() {
    const [state, setState] = useState<OpenState>(read);

    useEffect(() => {
        try {
            localStorage.setItem(KEY, JSON.stringify({items: state.items}));
        } catch { /* 저장 불가 환경은 무시 */ }
    }, [state.items]);

    const open = useCallback((uid: string, split = false) => {
        setState(s => {
            const items = s.items.includes(uid) ? s.items : [uid, ...s.items].slice(0, MAX_OPEN);
            if (split && s.primary && s.primary !== uid) return {items, primary: s.primary, secondary: uid};
            if (s.secondary === uid) return {items, primary: uid, secondary: s.primary};
            return {...s, items, primary: uid};
        });
    }, []);

    const close = useCallback((uid: string) => {
        setState(s => {
            const items = s.items.filter(x => x !== uid);
            let {primary, secondary} = s;
            if (secondary === uid) secondary = null;
            if (primary === uid) {
                primary = secondary;
                secondary = null;
            }
            return {items, primary, secondary};
        });
    }, []);

    /** 패널만 닫기 (띠에는 남김) */
    const hide = useCallback((slot: 'primary' | 'secondary' | 'all' = 'all') => {
        setState(s =>
            slot === 'secondary' ? {...s, secondary: null}
                : slot === 'primary' ? {...s, primary: s.secondary, secondary: null}
                    : {...s, primary: null, secondary: null},
        );
    }, []);

    const prune = useCallback((exists: (uid: string) => boolean) => {
        setState(s => {
            const items = s.items.filter(exists);
            if (items.length === s.items.length) return s;
            return {
                items,
                primary: s.primary && exists(s.primary) ? s.primary : null,
                secondary: s.secondary && exists(s.secondary) ? s.secondary : null,
            };
        });
    }, []);

    const clear = useCallback(() => setState(EMPTY), []);

    return {...state, open, close, hide, prune, clear};
}

/** PC 너비(사이드바가 보이는 lg 이상)인지 */
export function useWide(query = '(min-width: 1024px)') {
    const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
    useEffect(() => {
        const mq = window.matchMedia?.(query);
        if (!mq) return;
        const on = () => setWide(mq.matches);
        mq.addEventListener?.('change', on);
        return () => mq.removeEventListener?.('change', on);
    }, [query]);
    return wide;
}
