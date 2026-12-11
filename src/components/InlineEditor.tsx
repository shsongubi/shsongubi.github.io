import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {Memo} from '../types/memo';
import {deriveTitle} from '../utils/format';
import {extractImageIds} from '../utils/image';
import {continueList, replaceWithUndo, shiftLines} from '../utils/textEdit';
import {normalizeTodo, todayStr} from '../utils/todo';

interface Props {
    memo: Memo;
    onSave: (next: Memo) => Promise<void> | void;
    onDone: () => void;
    autoFocus?: boolean;
}

const DELAY = 800;
const stamp = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * 보던 자리에서 바로 고치기: 입력을 멈추면 자동 저장된다.
 * 이미지 첨부·폴더 바꾸기 같은 일은 전체 편집 화면에서.
 */
const InlineEditor: React.FC<Props> = ({memo, onSave, onDone, autoFocus = true}) => {
    const [title, setTitle] = useState(memo.title);
    const [content, setContent] = useState(memo.content);
    const [status, setStatus] = useState<string>('');
    const taRef = useRef<HTMLTextAreaElement>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latest = useRef({title, content});
    const saved = useRef({title: memo.title, content: memo.content});
    const memoRef = useRef(memo);
    memoRef.current = memo;
    latest.current = {title, content};

    const flush = async (finalize = false) => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        const {title: t, content: c0} = latest.current;
        const c = finalize && memoRef.current.kind === 'todo' ? normalizeTodo(c0, todayStr()) : c0;
        if (t === saved.current.title && c === saved.current.content) return;
        saved.current = {title: t, content: c};
        const m = memoRef.current;
        await onSave({...m, title: t.trim() || deriveTitle(c), content: c, imageIds: [...new Set([...m.imageIds, ...extractImageIds(c)])], updatedAt: new Date().toISOString()});
        setStatus(`저장됨 ${stamp()}`);
    };

    const schedule = () => {
        setStatus('입력 중…');
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => flush(), DELAY);
    };

    // 닫히거나 다른 글로 바뀌면 남은 내용을 저장
    useEffect(() => () => {
        flush(true);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useLayoutEffect(() => {
        const el = taRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.max(el.scrollHeight, 160)}px`;
    }, [content]);

    useEffect(() => {
        if (autoFocus) taRef.current?.focus();
    }, [autoFocus]);

    const apply = (r: {text: string; selStart: number; selEnd: number} | null) => {
        const ta = taRef.current;
        if (!r || !ta) return;
        if (!replaceWithUndo(ta, r.text)) setContent(r.text);
        requestAnimationFrame(() => ta.setSelectionRange(r.selStart, r.selEnd));
        schedule();
    };

    return (
        <div className="space-y-2">
            <input
                value={title}
                onChange={e => {
                    setTitle(e.target.value);
                    schedule();
                }}
                placeholder="제목 (비우면 첫 줄)"
                aria-label="제목"
                className="w-full bg-transparent text-lg font-semibold text-gray-100 outline-none placeholder:text-gray-600"
            />
            <textarea
                ref={taRef}
                value={content}
                onChange={e => {
                    setContent(e.target.value);
                    schedule();
                }}
                onKeyDown={e => {
                    if (e.nativeEvent.isComposing) return;
                    const ta = e.currentTarget;
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                        e.preventDefault();
                        flush();
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        flush(true).then(onDone);
                    } else if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                        e.preventDefault();
                        apply(shiftLines(ta.value, ta.selectionStart, ta.selectionEnd, e.shiftKey ? -1 : 1));
                    } else if (e.key === 'Enter' && !e.shiftKey && ta.selectionStart === ta.selectionEnd) {
                        const r = continueList(ta.value, ta.selectionStart);
                        if (r) {
                            e.preventDefault();
                            apply(r);
                        }
                    }
                }}
                aria-label="본문"
                className="block w-full resize-none rounded-lg bg-gray-950/60 p-3 text-[15px] leading-relaxed text-gray-100 outline-none ring-1 ring-gray-800 focus:ring-emerald-600"
            />
            <div className="flex items-center gap-2 text-xs text-gray-500">
                <span className="flex-1">{status || '입력을 멈추면 자동 저장 · Esc 완료'}</span>
                <button onClick={() => flush(true).then(onDone)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500">완료</button>
            </div>
        </div>
    );
};

export default InlineEditor;
