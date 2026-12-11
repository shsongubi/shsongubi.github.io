import React, {forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {FiCheckSquare, FiFileText, FiPlus} from 'react-icons/fi';
import type {Memo} from '../types/memo';
import {pathLabel} from '../utils/folders';
import {refMarkdown} from '../utils/links';
import {continueList, replaceWithUndo} from '../utils/textEdit';

interface Props {
    value: string;
    onChange: (v: string) => void;
    candidates: Memo[];                                  // @로 연결할 수 있는 글 (메모·할일)
    onCreate?: (title: string) => Promise<Memo | null>;   // 없으면 그 자리에서 새 메모
    onSubmit?: () => void;                               // Enter (Shift+Enter는 줄바꿈)
    onEscape?: () => void;
    placeholder?: string;
    autoFocus?: boolean;
    minHeight?: number;
    className?: string;
    ariaLabel?: string;
}

export interface MentionInputHandle {
    focus: () => void;
    /** 커서 자리에 @연결 끼워 넣기 (버튼으로 고를 때) */
    insertMention: () => void;
}

/** 커서 앞의 '@검색어' (공백 없이 30자까지) */
const MENTION = /(^|[\s(])@([^\s@[\]()]{0,30})$/;

/** @를 치면 글 이름이 뜨는 입력창. 고르면 [@제목](memo:uid) 링크로 들어간다 */
const MentionInput = forwardRef<MentionInputHandle, Props>(
    ({value, onChange, candidates, onCreate, onSubmit, onEscape, placeholder, autoFocus, minHeight = 44, className = '', ariaLabel}, ref) => {
        const taRef = useRef<HTMLTextAreaElement>(null);
        const [mention, setMention] = useState<{query: string; start: number} | null>(null);
        const [sel, setSel] = useState(0);

        useImperativeHandle(ref, () => ({
            focus: () => taRef.current?.focus(),
            insertMention: () => {
                const ta = taRef.current;
                if (!ta) return;
                const pos = ta.selectionStart ?? value.length;
                const pad = pos > 0 && !/\s$/.test(value.slice(0, pos)) ? ' ' : '';
                const next = `${value.slice(0, pos)}${pad}@${value.slice(pos)}`;
                if (!replaceWithUndo(ta, next)) onChange(next);
                const at = pos + pad.length + 1;
                requestAnimationFrame(() => {
                    ta.setSelectionRange(at, at);
                    detect(ta);
                });
            },
        }));

        useLayoutEffect(() => {
            const el = taRef.current;
            if (!el) return;
            el.style.height = 'auto';
            el.style.height = `${Math.max(minHeight, Math.min(el.scrollHeight, 320))}px`;
        }, [value, minHeight]);

        const detect = (ta: HTMLTextAreaElement) => {
            const pos = ta.selectionStart;
            if (pos !== ta.selectionEnd) return setMention(null);
            const m = MENTION.exec(ta.value.slice(0, pos));
            if (!m) return setMention(null);
            setMention({query: m[2], start: pos - m[2].length - 1});
            setSel(0);
        };

        const matches = useMemo(() => {
            if (!mention) return [];
            const q = mention.query.toLowerCase();
            return candidates
                .filter(m => !m.isSealed && (!q || m.title.toLowerCase().includes(q)))
                .sort((a, b) => Number(b.title.toLowerCase().startsWith(q)) - Number(a.title.toLowerCase().startsWith(q)) || b.updatedAt.localeCompare(a.updatedAt))
                .slice(0, 7);
        }, [mention, candidates]);

        const canCreate = !!onCreate && !!mention?.query.trim() && !matches.some(m => m.title === mention?.query);
        const options = matches.length + (canCreate ? 1 : 0);

        const pick = async (idx: number) => {
            const ta = taRef.current;
            if (!ta || !mention) return;
            const target = idx < matches.length ? matches[idx] : await onCreate?.(mention.query.trim());
            if (!target) return;
            const md = `${refMarkdown(`@${target.title}`, {type: 'memo', uid: target.uid})} `;
            const end = mention.start + 1 + mention.query.length;
            const next = value.slice(0, mention.start) + md + value.slice(end);
            const at = mention.start + md.length;
            setMention(null);
            // 브라우저 입력 명령이 되면 커서가 이미 링크 뒤에 있다. 아니면 상태를 바꾼 뒤 커서를 옮긴다
            if (replaceWithUndo(ta, next)) {
                ta.setSelectionRange(at, at);
            } else {
                onChange(next);
                requestAnimationFrame(() => {
                    ta.focus();
                    ta.setSelectionRange(at, at);
                });
            }
        };

        return (
            <div className="relative">
                <textarea
                    ref={taRef}
                    value={value}
                    autoFocus={autoFocus}
                    aria-label={ariaLabel}
                    placeholder={placeholder}
                    rows={1}
                    onChange={e => {
                        onChange(e.target.value);
                        detect(e.target);
                    }}
                    onClick={e => detect(e.currentTarget)}
                    onBlur={() => setTimeout(() => setMention(null), 150)}
                    onKeyDown={e => {
                        if (e.nativeEvent.isComposing) return;
                        if (mention && options) {
                            if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                return setSel(i => (i + 1) % options);
                            }
                            if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                return setSel(i => (i - 1 + options) % options);
                            }
                            if (e.key === 'Enter' || e.key === 'Tab') {
                                e.preventDefault();
                                pick(sel);
                                return;
                            }
                        }
                        if (e.key === 'Escape') {
                            if (mention) {
                                e.preventDefault();
                                return setMention(null);
                            }
                            onEscape?.();
                            return;
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                            const ta = e.currentTarget;
                            // 목록 줄이면 다음 항목으로 이어 쓰기, 아니면 저장
                            const r = ta.selectionStart === ta.selectionEnd ? continueList(ta.value, ta.selectionStart) : null;
                            if (r && r.text.length > ta.value.length) {
                                e.preventDefault();
                                if (!replaceWithUndo(ta, r.text)) onChange(r.text);
                                requestAnimationFrame(() => ta.setSelectionRange(r.selStart, r.selEnd));
                                return;
                            }
                            if (onSubmit) {
                                e.preventDefault();
                                onSubmit();
                            }
                        }
                    }}
                    className={`block w-full resize-none bg-transparent leading-relaxed outline-none placeholder:text-gray-500 ${className}`}
                />
                {mention && options > 0 && (
                    <ul role="listbox" aria-label="연결할 글" className="absolute inset-x-0 bottom-full z-40 mb-2 max-h-64 overflow-y-auto rounded-xl bg-gray-800 py-1 shadow-2xl ring-1 ring-gray-700">
                        {matches.map((m, i) => (
                            <li key={m.uid} role="option" aria-selected={i === sel}>
                                <button
                                    type="button"
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => pick(i)}
                                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${i === sel ? 'bg-gray-700' : ''}`}
                                >
                                    {m.kind === 'todo' ? <FiCheckSquare className="shrink-0 text-sky-400" /> : <FiFileText className="shrink-0 text-gray-400" />}
                                    <span className="min-w-0 flex-1 truncate text-gray-100">{m.title}</span>
                                    {m.category && <span className="max-w-[40%] shrink-0 truncate text-xs text-gray-500">{pathLabel(m.category)}</span>}
                                </button>
                            </li>
                        ))}
                        {canCreate && (
                            <li role="option" aria-selected={sel === matches.length}>
                                <button
                                    type="button"
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => pick(matches.length)}
                                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-emerald-300 ${sel === matches.length ? 'bg-gray-700' : ''}`}
                                >
                                    <FiPlus className="shrink-0" /> ‘{mention.query}’(으)로 새 메모 만들기
                                </button>
                            </li>
                        )}
                    </ul>
                )}
            </div>
        );
    },
);

export default MentionInput;
