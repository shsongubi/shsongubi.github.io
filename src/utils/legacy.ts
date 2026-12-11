import type {Memo} from '../types/memo';

/**
 * 해시태그 기능을 없애면서(v4) 예전 태그를 본문 끝 '#태그' 줄로 옮긴다.
 * 본문 검색으로 계속 찾을 수 있고, 같은 글을 여러 번 거쳐도 태그 줄이 늘어나지 않는다.
 */
export function foldTags<T extends Pick<Memo, 'content' | 'hashtags'>>(m: T): T {
    const tags = (m.hashtags ?? []).map(t => t.trim()).filter(Boolean);
    if (!tags.length) return m.hashtags?.length ? {...m, hashtags: []} : m;
    const line = tags.map(t => `#${t.replace(/\s+/g, '_')}`).join(' ');
    const content = m.content.includes(line) ? m.content : `${m.content.replace(/\s+$/, '')}${m.content.trim() ? '\n\n' : ''}${line}`;
    return {...m, content, hashtags: []};
}
