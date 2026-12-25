import type {Sealed, VaultRecord} from '../utils/vault';

/** 편집기로 쓰는 종류 */
export type MemoKind = 'memo' | 'todo';
/** 저장되는 모든 종류. journal = 하루 하나인 업무 일지 (시각별 기록 entries), place = 여행 장소 */
export type ItemKind = MemoKind | 'journal' | 'place';

export interface GeoPoint {
    name: string;
    lat: number;
    lng: number;
}

/** 장소 정보 (kind 'place'). content는 장소 메모(마크다운) */
export interface PlaceInfo {
    lat?: number;
    lng?: number;
    address?: string;
    phone?: string;
    parking?: GeoPoint & {memo?: string};
    unverified?: boolean;   // AI가 준 좌표 등 아직 확인 안 한 위치 → T맵은 이름 검색으로
    source?: string;        // '검색' | '지도' | 'AI' …
}

/** 여행 일정 안의 자리 */
export interface PlanInfo {
    day: number | null;     // null = 미정 (가고 싶은 곳)
    order: number;
    time?: string;          // 'HH:MM'
    stay?: string;          // '1시간'
    visited?: boolean;
}

export interface JournalEntry {
    id: string;
    time: string;           // 'HH:MM'
    content: string;        // 마크다운. @연결은 [@제목](memo:uid) 링크로 저장 → 역링크·'기록' 칸에 쓰임
    createdAt: string;
    updatedAt: string;
}

export interface Memo {
    id?: number;            // IndexedDB autoIncrement 키 (장치마다 다를 수 있음)
    uid: string;            // 장치 간 이동 시 같은 메모인지 판별하는 고유 ID
    kind: ItemKind;         // 메모 / 할일 / 일지
    title: string;
    category: string;
    content: string;        // 마크다운 원문
    hashtags: string[];
    imageIds: string[];     // 본문에서 참조하는 이미지 ID 목록
    isFavorite: boolean;
    isHidden?: boolean;     // 숨긴 글: 평소 목록·검색에서 빠지고 '숨긴 글'에서만 보임
    isLocked?: boolean;     // 비밀번호로 잠근 글: 제목·본문·댓글·태그를 암호화해 저장
    sealed?: Sealed;        // (저장 형태) 암호화된 제목·본문·댓글·태그
    isSealed?: boolean;     // (화면 전용) 잠금을 풀지 않아 내용을 볼 수 없는 상태
    comments: MemoComment[]; // 오래된 순
    journalDate?: string;   // 일지: 'YYYY-MM-DD' (하루 하나)
    entries?: JournalEntry[]; // 일지: 시각 순. content에는 예전 앱·검색용으로 같은 내용을 글로 풀어 둔다
    place?: PlaceInfo;      // 장소
    plan?: PlanInfo;        // 장소가 여행 일정 안에 있을 때
    createdAt: string;      // ISO 문자열
    updatedAt: string;
}

export interface MemoComment {
    id: string;
    content: string;        // 마크다운
    createdAt: string;
    updatedAt: string;
}

export interface MemoImage {
    id: string;
    name: string;
    type: string;
    blob: Blob;             // enc가 있으면 암호화된 바이트
    createdAt: string;
    enc?: {v: string; iv: string};  // 잠근 글의 이미지: 어떤 금고 키로 암호화했는지
}

export type SortKey = 'updatedAt' | 'createdAt' | 'title';
export type SortDir = 'asc' | 'desc';

export interface BackupImage {
    id: string;
    name: string;
    type: string;
    createdAt: string;
    dataUrl: string;
    enc?: {v: string; iv: string};
}

export interface BackupFile {
    app: 'memo-app';
    version: 1;
    exportedAt: string;
    memos: Memo[];
    images: BackupImage[];
    folders?: {memo: string[]; todo: string[]};  // 빈 폴더까지 옮기기 위한 폴더 목록
    vaults?: VaultRecord[];                      // 잠근 글을 다른 기기에서 열기 위한 salt·확인값 (비밀번호는 없음)
    meta?: BackupMeta;                           // 여행 설정 · 첫 화면 고정 자리 · 저장된 보기
}

export interface BackupMeta {
    trips?: unknown[];
    pins?: unknown[];
    views?: unknown[];
}
