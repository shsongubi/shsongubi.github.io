import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {
    FiArrowDown, FiArrowUp, FiCheckSquare, FiChevronDown, FiCornerLeftUp, FiEye, FiEyeOff, FiFolder, FiFolderPlus, FiGrid, FiInbox,
    FiCalendar, FiCommand, FiEdit2, FiHome, FiList, FiMaximize2, FiLock, FiPlus, FiSearch, FiSettings, FiStar, FiTrash2, FiUnlock, FiX,
} from 'react-icons/fi';
import {LinkDialog} from '../components/CommentInput';
import HomeView, {type PinnedPlace, type QuickSave} from '../components/HomeView';
import InlineEditor from '../components/InlineEditor';
import JournalView from '../components/JournalView';
import TripSettingsDialog from '../components/TripSettingsDialog';
import TripView from '../components/TripView';
import {type Trip, TRIPS_KEY} from '../utils/trip';
import QuickSwitcher, {type SwitcherAction} from '../components/QuickSwitcher';
import {useOpenItems, useWide} from '../utils/openItems';
import {
    entryHead, type EntryRef, isJournal, journalRefs, journalsOn, newEntry, newJournal, nowTime, withEntries,
} from '../utils/journal';
import {useFolderActions} from '../components/FolderActions';
import {countStaged} from '../db/importStore';
import FolderPicker from '../components/FolderPicker';
import FolderTree, {dropHandlers, type FolderDnd, MIME_MEMOS, useExpanded} from '../components/FolderTree';
import ImageGallery, {type ImageEntry, ImageViewer} from '../components/ImageGallery';
import {type MemoLinkApi, MemoLinkContext} from '../components/MemoLinkContext';
import MemoCard from '../components/MemoCard';
import MemoEditor from '../components/MemoEditor';
import MemoPicker from '../components/MemoPicker';
import Pager from '../components/Pager';
import VaultDialog from '../components/VaultDialog';
import {type LinkTarget, type TaskLinkApi, TaskLinkContext} from '../components/TaskLinkContext';
import {
    addFolder, addImage, deleteImages, deleteMemoWithImages, type FolderMap, getAllMemos, getFolderMap, getImage, getMetaValue, getVaultRecords, moveMemosTo, saveMemo,
    setMetaValue, updateMemos,
} from '../db/memoDB';
import type {JournalEntry, Memo, MemoKind, SortKey} from '../types/memo';
import {
    buildTree, collectFolders, countByFolder, folderName, type FolderNode, isInside, joinPath, movePath, parentPath, pathLabel,
} from '../utils/folders';
import {copyText, deriveTitle, newId} from '../utils/format';
import {IMG_PROTOCOL, prepareImage, releaseImageUrls} from '../utils/image';
import {hostOf, isUrlOnly, linkOf, toUrl, useRecent} from '../utils/recent';
import {commentLabel, linkedUids, refMarkdown, type RefTarget} from '../utils/links';
import {DAILY, isDaily, presetsFor} from '../utils/presets';
import {SORT_LABELS, useSettings} from '../utils/settings';
import {addTaskLink, localDate, normalizeTodo, parseTodo, todayStr, toReportText} from '../utils/todo';
import {isUnlocked, lockVault, subscribeVault, useAutoLock, useVaultState} from '../utils/vault';

// 자리(폴더)는 하나 — 종류는 위쪽 칩으로 거른다
type Tab = 'all' | 'memos' | 'todos' | 'links' | 'places' | 'images';
type EditorState = {memo: Memo | null; kind: MemoKind; preset?: string; folder?: string; linkTo?: LinkTarget; content?: string} | null;
type Section = 'home' | 'list' | 'journal' | 'trip';
const SECTION_KEY = 'memo.section';
const PINS_KEY = 'pins:places';
const VIEWS_KEY = 'views:saved';

/** 저장된 보기: 자주 쓰는 조건(종류·자리·검색어)에 이름을 붙여 둔다 */
interface SavedView {
    id: string;
    name: string;
    tab: Tab;
    folder: string | null;
    query: string;
    favoritesOnly: boolean;
}

const TABS: {id: Tab; label: string}[] = [
    {id: 'all', label: '전체'},
    {id: 'memos', label: '메모'},
    {id: 'todos', label: '할일'},
    {id: 'links', label: '링크'},
    {id: 'places', label: '장소'},
    {id: 'images', label: '이미지'},
];
const TAB_IDS = TABS.map(t => t.id);
const isLink = (m: Memo) => m.kind === 'memo' && !m.isSealed && !!linkOf(m.content);
const ofTab = (m: Memo, tab: Tab) => m.kind !== 'journal' && (
    tab === 'all' || tab === 'images' ? true : tab === 'todos' ? m.kind === 'todo' : tab === 'links' ? isLink(m) : tab === 'places' ? m.kind === 'place' : m.kind === 'memo' && !isLink(m));
const tabKind = (tab: Tab): MemoKind => (tab === 'todos' ? 'todo' : 'memo');
const TAB_KEY = 'memo.tab';

/** 공백으로 나눈 모든 단어가 포함되어야 일치 */
function matches(memo: Memo, query: string) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const haystack = [memo.title, memo.content, memo.category, ...memo.comments.map(c => c.content)].join('\n').toLowerCase();
    return terms.every(term => haystack.includes(term));
}

/** 폴더 필터: null = 전체, '' = 폴더 없음, 그 외 = 해당 폴더와 하위 폴더 */
const inFolder = (memo: Memo, folder: string | null) =>
    folder === null || (folder === '' ? !memo.category : isInside(memo.category, folder));

const findNode = (nodes: FolderNode[], path: string): FolderNode | undefined => {
    for (const n of nodes) {
        if (n.path === path) return n;
        if (isInside(path, n.path)) return findNode(n.children, path);
    }
    return undefined;
};

const MemoPage: React.FC = () => {
    const [settings, updateSettings] = useSettings();
    const [memos, setMemos] = useState<Memo[]>([]);
    const [folderMap, setFolderMap] = useState<FolderMap>({memo: [], todo: []});
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState<Tab>(() => {
        try {
            const v = sessionStorage.getItem(TAB_KEY) as Tab;
            return TAB_IDS.includes(v) ? v : 'all';
        } catch {
            return 'all';
        }
    });
    const navigate = useNavigate();
    const [editor, setEditor] = useState<EditorState>(null);
    // 첫 화면(홈) / 목록(자리)
    const [section, setSection] = useState<Section>(() => {
        try {
            return (sessionStorage.getItem(SECTION_KEY) as Section) || 'home';
        } catch {
            return 'home';
        }
    });
    const isHome = section === 'home';
    const isList = section === 'list';
    const inJournal = section === 'journal';
    const inTrip = section === 'trip';
    const [pinnedPlaces, setPinnedPlaces] = useState<PinnedPlace[]>([]);
    const [pinPick, setPinPick] = useState(false);
    const [linkDialog, setLinkDialog] = useState(false);
    const [recent, pushRecent] = useRecent();
    const searchRef = useRef<HTMLInputElement>(null);
    const openTripAfterSave = useRef<string | null>(null);
    // 열어 둔 항목 띠 · PC 오른쪽 보기 패널 · 바로 고치기 · 빠른 이동
    const openItems = useOpenItems();
    const wide = useWide();
    const [panelComment, setPanelComment] = useState<string | undefined>();
    const [editingUid, setEditingUid] = useState<string | null>(null);
    const [switcher, setSwitcher] = useState(false);
    // 업무 일지
    const [journalDate, setJournalDate] = useState(todayStr);
    const [highlightEntry, setHighlightEntry] = useState<string | undefined>();
    const [extractTarget, setExtractTarget] = useState<{journal: Memo; entry: JournalEntry} | null>(null);
    const [savedViews, setSavedViews] = useState<SavedView[]>([]);
    // 여행 (자리 + 기간·출발지·일차 메모)
    const [trips, setTrips] = useState<Trip[]>([]);
    const [tripPath, setTripPath] = useState<string | null>(() => {
        try {
            return sessionStorage.getItem('memo.trip');
        } catch {
            return null;
        }
    });
    const [tripFocus, setTripFocus] = useState<{uid: string | null; edit: string | null; n: number}>({uid: null, edit: null, n: 0});
    const [tripDialog, setTripDialog] = useState<null | 'new' | Trip>(null);
    const [fabOpen, setFabOpen] = useState(false);
    const [drawerOpen, setDrawerOpen] = useState(false);

    const [query, setQuery] = useState('');
    const [folder, setFolder] = useState<string | null>(null);
    const [favoritesOnly, setFavoritesOnly] = useState(false);
    const [hiddenView, setHiddenView] = useState(false); // '숨긴 글' 보기
    const [page, setPage] = useState(0);

    const [selecting, setSelecting] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
    const [moveTarget, setMoveTarget] = useState<{ids: number[]; current: string} | null>(null);

    const [focusId, setFocusId] = useState<number | null>(null);
    const [galleryKey, setGalleryKey] = useState(0);
    const [toast, setToast] = useState<string | null>(null);
    // 글 팝업: 할일 항목의 연결 메모, 본문·댓글 속 링크로 연 글
    const [popup, setPopup] = useState<{uids: string[]; title: string; commentId?: string} | null>(null);
    const [imageView, setImageView] = useState<{entries: ImageEntry[]; index: number} | null>(null);
    // 비밀번호 잠금
    const [hasVault, setHasVault] = useState(false);
    const [stagedCount, setStagedCount] = useState(0); // 가져온 글 보관함에 남은 글
    const [vaultDialog, setVaultDialog] = useState<{mode: 'unlock' | 'setup'; reason?: string; then?: () => void} | null>(null);
    const unlocked = useVaultState();
    const [picker, setPicker] = useState<LinkTarget | null>(null);

    const headerRef = useRef<HTMLElement>(null);
    const [headerH, setHeaderH] = useState(0);

    const kind = tabKind(tab);
    const kindLabel = kind === 'todo' ? '할일' : '메모';
    const {key: sortKey, dir: sortDir} = settings.sort[kind];
    const listView = settings.listView[kind];
    const compact = listView === 'compact';
    const pageSize = settings.pageSize;

    const reload = useCallback(async () => {
        const [list, folders, vaults] = await Promise.all([getAllMemos(), getFolderMap(), getVaultRecords()]);
        setMemos(list);
        setFolderMap(folders);
        setHasVault(vaults.length > 0);
        getMetaValue<PinnedPlace[]>(PINS_KEY, []).then(setPinnedPlaces).catch(() => undefined);
        getMetaValue<SavedView[]>(VIEWS_KEY, []).then(v => setSavedViews(Array.isArray(v) ? v : [])).catch(() => undefined);
        getMetaValue<Trip[]>(TRIPS_KEY, []).then(v => setTrips(Array.isArray(v) ? v : [])).catch(() => undefined);
        countStaged().then(setStagedCount).catch(() => setStagedCount(0));
        setGalleryKey(k => k + 1);
        setLoading(false);
    }, []);

    useEffect(() => {
        reload();
    }, [reload]);

    // 잠그거나 풀면 글을 다시 읽는다 (잠그면 내용이 화면에서 사라짐)
    useEffect(() => subscribeVault(() => reload()), [reload]);

    // PC 사이드바가 헤더 아래에 붙도록 헤더 높이를 잰다
    useLayoutEffect(() => {
        const el = headerRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => setHeaderH(el.offsetHeight));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const showToast = (msg: string) => {
        setToast(msg);
        setTimeout(() => setToast(t => (t === msg ? null : t)), 2500);
    };

    // ─── 파생 데이터 ────────────────────────────────
    // 메모/할일 탭은 해당 종류만, 이미지 탭은 전체
    const scopedAll = useMemo(() => memos.filter(m => ofTab(m, tab)), [memos, tab]);
    // 숨긴 글은 '숨긴 글' 보기에서만 (목록·검색·개수·태그·이미지 모두 이 목록을 바탕으로 함)
    const scoped = useMemo(() => scopedAll.filter(m => !!m.isHidden === hiddenView), [scopedAll, hiddenView]);
    const hiddenCount = useMemo(() => scopedAll.filter(m => m.isHidden).length, [scopedAll]);

    // 자리 목록은 종류와 상관없이 하나 (어느 칩에서 보든 같은 폴더 트리)
    const folderPaths = useMemo(() => collectFolders(folderMap.memo, memos.map(m => m.category)), [folderMap, memos]);
    const tree = useMemo(() => buildTree(folderPaths, countByFolder(scoped.map(m => m.category))), [folderPaths, scoped]);
    const unfiledCount = useMemo(() => scoped.filter(m => !m.category).length, [scoped]);
    const currentNode = folder ? findNode(tree, folder) : undefined;

    const frequentFolders = useMemo(
        () => [...countByFolder(memos.map(m => m.category)).entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, 6),
        [memos],
    );

    const journals = useMemo(() => memos.filter(isJournal), [memos]);
    const jRefs = useMemo(() => journalRefs(journals), [journals]);

    const latestDaily = useMemo(
        () =>
            memos
                .filter(m => m.kind === 'todo' && isDaily(m.category) && !m.isSealed)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
        [memos],
    );

    const visible = useMemo(() => {
        const list = scoped.filter(
            m =>
                inFolder(m, folder) &&
                (!favoritesOnly || m.isFavorite) &&
                (!query.trim() || matches(m, query)),
        );
        return list.sort((a, b) => {
            const cmp = sortKey === 'title' ? a.title.localeCompare(b.title, 'ko', {numeric: true}) : a[sortKey].localeCompare(b[sortKey]);
            return sortDir === 'asc' ? cmp : -cmp;
        });
    }, [scoped, folder, favoritesOnly, query, sortKey, sortDir]);

    const hasFilter = !!(folder !== null || favoritesOnly || hiddenView || query.trim());

    // 평소 보기에서 검색할 때 숨긴 글에도 일치하는 글이 있으면 알려준다
    const hiddenMatches = useMemo(
        () => (hiddenView || !query.trim() ? 0 : scopedAll.filter(m => m.isHidden && inFolder(m, folder) && matches(m, query)).length),
        [hiddenView, query, scopedAll, folder],
    );
    const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
    const currentPage = Math.min(page, pageCount - 1);
    const pageItems = visible.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

    // 조건이 바뀌면 첫 페이지로
    useEffect(() => {
        setPage(0);
    }, [tab, folder, favoritesOnly, hiddenView, query, sortKey, sortDir, pageSize]);

    useEffect(() => {
        try {
            sessionStorage.setItem(TAB_KEY, tab);
            sessionStorage.setItem(SECTION_KEY, section);
            if (tripPath) sessionStorage.setItem('memo.trip', tripPath);
        } catch { /* 무시 */ }
    }, [tab, section, tripPath]);

    const clearFilters = useCallback(() => {
        setFolder(null);
        setFavoritesOnly(false);
        setHiddenView(false);
        setQuery('');
    }, []);

    // 다른 화면에서 특정 글로 이동: 필터를 풀고, 그 글이 있는 페이지로 가서 스크롤
    useEffect(() => {
        if (focusId == null || tab === 'images') return;
        const focused = memos.find(m => m.id === focusId);
        if (focused && !!focused.isHidden !== hiddenView) {
            setHiddenView(!!focused.isHidden); // 숨긴 글로 이동할 때는 숨긴 글 보기로
            return;
        }
        const idx = visible.findIndex(m => m.id === focusId);
        if (idx < 0) {
            if (hasFilter) clearFilters();
            return;
        }
        const target = Math.floor(idx / pageSize);
        if (target !== currentPage) {
            setPage(target);
            return;
        }
        requestAnimationFrame(() => document.getElementById(`memo-${focusId}`)?.scrollIntoView({behavior: 'smooth', block: 'start'}));
        const t = setTimeout(() => setFocusId(null), 2500);
        return () => clearTimeout(t);
    }, [focusId, tab, visible, pageSize, currentPage, hasFilter, clearFilters, memos, hiddenView]);

    // ─── 폴더 ───────────────────────────────────────
    const folderActions = useFolderActions(
        folderPaths,
        async (from, to) => {
            await reload();
            // 보고 있던 폴더가 옮겨지면 새 위치를 따라간다
            if (from !== undefined && to !== undefined && folder && isInside(folder, from)) setFolder(movePath(folder, from, to) || null);
        },
        showToast,
    );
    const expanded = useExpanded('memo.folderOpen');
    const canManage = tab !== 'images';

    const selectFolder = (path: string | null) => {
        setSection('list');
        setFolder(path);
        setFavoritesOnly(false);
        if (path) expanded.reveal(path);
        setDrawerOpen(false);
    };

    const moveMemos = async (ids: number[], dest: string) => {
        setMoveTarget(null);
        if (!ids.length) return;
        try {
            await moveMemosTo(ids, dest);
            await reload();
            setSelectedIds(new Set());
            showToast(`${ids.length}개를 '${dest ? pathLabel(dest) : '정리 안 된 기록'}'(으)로 옮겼습니다`);
        } catch {
            showToast('옮기지 못했습니다');
        }
    };

    const dnd: FolderDnd | undefined = canManage
        ? {
              onDropMemos: (ids, path) => moveMemos(ids, path),
              onDropFolder: (from, toParent) => folderActions.relocate(from, joinPath(toParent, folderName(from))),
          }
        : undefined;
    const [dropOver, setDropOver] = useState<string | null>(null);

    const startDrag = (e: React.DragEvent, memo: Memo) => {
        const ids = selecting && memo.id != null && selectedIds.has(memo.id) ? [...selectedIds] : memo.id != null ? [memo.id] : [];
        e.dataTransfer.setData(MIME_MEMOS, JSON.stringify(ids));
        e.dataTransfer.effectAllowed = 'move';
    };

    // ─── 선택 모드 ──────────────────────────────────
    const toggleSelect = (memo: Memo) =>
        memo.id != null &&
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(memo.id as number)) next.delete(memo.id as number);
            else next.add(memo.id as number);
            return next;
        });

    const endSelecting = () => {
        setSelecting(false);
        setSelectedIds(new Set());
    };

    const pageIds = pageItems.map(m => m.id).filter((id): id is number => id != null);
    const allPageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.has(id));

    const deleteSelected = async () => {
        const targets = memos.filter(m => m.id != null && selectedIds.has(m.id));
        if (!targets.length || !window.confirm(`선택한 ${targets.length}개를 삭제할까요?\n첨부한 이미지도 함께 삭제됩니다.`)) return;
        for (const m of targets) {
            await deleteMemoWithImages(m);
            releaseImageUrls(m.imageIds);
        }
        endSelecting();
        await reload();
        showToast(`${targets.length}개를 삭제했습니다`);
    };

    // ─── 글 동작 ────────────────────────────────────
    const handleSave = async (memo: Memo, removedImageIds: string[], {close}: {close: boolean}) => {
        const id = await saveMemo(memo);
        const saved = {...memo, id};
        // 할일 항목에서 만든 메모면 그 항목에 연결 (처음 저장할 때 한 번만)
        const target = editor?.linkTo;
        const todo = target && memos.find(m => m.id === target.todoId);
        if (target && todo) {
            await saveMemo({...todo, content: addTaskLink(todo.content, target.line, memo.uid, target.text), updatedAt: new Date().toISOString()});
        }
        if (removedImageIds.length) {
            await deleteImages(removedImageIds);
            releaseImageUrls(removedImageIds);
        }
        if (close) setEditor(null);
        else setEditor(prev => prev && {...prev, memo: saved, linkTo: undefined});
        await reload();
        showToast('저장했습니다');
        return saved;
    };

    const handleDelete = async (memo: Memo) => {
        if (!window.confirm(`"${memo.title}" 메모를 삭제할까요?\n첨부한 이미지도 함께 삭제됩니다.`)) return;
        await deleteMemoWithImages(memo);
        releaseImageUrls(memo.imageIds);
        await reload();
        showToast('삭제했습니다');
    };

    /** 화면을 먼저 갱신하고 DB에 저장 */
    const persist = async (next: Memo) => {
        setMemos(list => list.map(m => (m.id === next.id ? next : m)));
        try {
            await saveMemo(next);
        } catch {
            showToast('저장하지 못했습니다');
            await reload();
        }
    };

    // 댓글도 기록 활동이므로 메모의 수정일을 갱신한다 (다른 기기와 합칠 때 최신본 판단에도 쓰임)
    const addComment = (memo: Memo, content: string) => {
        const now = new Date().toISOString();
        return persist({...memo, updatedAt: now, comments: [...memo.comments, {id: newId(), content, createdAt: now, updatedAt: now}]});
    };

    const editComment = (memo: Memo, commentId: string, content: string) => {
        const now = new Date().toISOString();
        return persist({
            ...memo,
            updatedAt: now,
            comments: memo.comments.map(c => (c.id === commentId ? {...c, content, updatedAt: now} : c)),
        });
    };

    const removeComment = (memo: Memo, commentId: string) => {
        if (!window.confirm('댓글을 삭제할까요?')) return Promise.resolve();
        return persist({...memo, updatedAt: new Date().toISOString(), comments: memo.comments.filter(c => c.id !== commentId)});
    };

    const updateContent = (memo: Memo, content: string) => persist({...memo, content, updatedAt: new Date().toISOString()});

    const copyReport = async (memo: Memo) => {
        const ok = await copyText(toReportText(memo.title, memo.content));
        showToast(ok ? '보고용 텍스트를 복사했습니다' : '복사하지 못했습니다');
    };

    const setHidden = async (ids: number[], hidden: boolean) => {
        if (!ids.length) return;
        await updateMemos(ids, {isHidden: hidden});
        await reload();
        setSelectedIds(new Set());
        showToast(
            hidden
                ? `${ids.length > 1 ? `${ids.length}개를 ` : ''}보관했습니다. '보관함'에서 다시 볼 수 있습니다`
                : `${ids.length > 1 ? `${ids.length}개의 ` : ''}보관을 해제했습니다`,
        );
    };

    // 비밀번호 필요 → 먼저 정하거나 풀고, 이어서 원래 하려던 일을 한다
    const withVault = (reason: string, action: () => void) => {
        if (!hasVault) return setVaultDialog({mode: 'setup', reason: `${reason} 먼저 비밀번호를 정하세요.`, then: action});
        if (!isUnlocked()) return setVaultDialog({mode: 'unlock', reason, then: action});
        action();
    };

    const toggleLock = (memo: Memo) =>
        withVault(memo.isLocked ? '잠금을 해제하려면' : '이 글을 잠그려면', async () => {
            try {
                await saveMemo({...memo, isLocked: !memo.isLocked});
                await reload();
                showToast(memo.isLocked ? '잠금을 해제했습니다' : '잠갔습니다. 잠금 상태에서는 제목과 내용이 보이지 않습니다');
            } catch {
                showToast('처리하지 못했습니다');
            }
        });

    // 편집 중에는 자동으로 잠그지 않는다 (잠근 글을 편집 중이면 저장할 수 없게 되므로)
    useAutoLock(settings.autoLockMinutes, settings.lockOnHide, !!editor);

    const toggleFavorite = async (memo: Memo) => {
        // 즐겨찾기는 내용 수정이 아니므로 수정일을 바꾸지 않는다
        const next = {...memo, isFavorite: !memo.isFavorite};
        setMemos(list => list.map(m => (m.id === memo.id ? next : m)));
        await saveMemo(next);
    };

    // ─── 항목 열기 (띠 · 패널 · 팝업) ─────────────────
    /** PC에서는 오른쪽 패널(Shift면 나란히), 휴대폰에서는 팝업으로 연다. 열린 항목은 위쪽 띠에 남는다 */
    const showItem = (uid: string, o: {title?: string; commentId?: string; split?: boolean; popup?: boolean} = {}) => {
        const target = memos.find(m => m.uid === uid);
        if (target?.kind === 'journal' && target.journalDate) {
            setPopup(null);
            openJournal(target.journalDate, o.commentId);
            return;
        }
        openItems.open(uid, o.split && wide);
        pushRecent(uid);
        if (wide && !o.popup) {
            setPopup(null);
            setPanelComment(o.commentId);
        } else {
            setPopup({uids: [uid], title: o.title ?? '보기', commentId: o.commentId});
        }
    };
    const showItemRef = useRef(showItem);
    showItemRef.current = showItem;

    // 지워진 글은 띠에서 뺀다
    useEffect(() => {
        if (!loading) openItems.prune(uid => memos.some(m => m.uid === uid));
    }, [loading, memos]); // eslint-disable-line react-hooks/exhaustive-deps

    // Ctrl/⌘+K: 빠른 이동 (전체 편집 화면이 열려 있을 때는 제외)
    const editorOpenRef = useRef(false);
    editorOpenRef.current = !!editor;
    useEffect(() => {
        const on = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k' && !editorOpenRef.current) {
                e.preventDefault();
                setSwitcher(v => !v);
            }
        };
        window.addEventListener('keydown', on);
        return () => window.removeEventListener('keydown', on);
    }, []);

    // ─── 할일 ↔ 메모 연결 ───────────────────────────
    const memosByUid = useMemo(() => new Map(memos.filter(m => m.kind === 'memo').map(m => [m.uid, m])), [memos]);

    /** 메모 uid → 이 메모가 연결된 할일 항목 (최근 할일 먼저, 같은 문구는 한 번만) */
    const backlinks = useMemo(() => {
        const map = new Map<string, {todo: Memo; text: string}[]>();
        memos
            .filter(m => m.kind === 'todo')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .forEach(todo =>
                parseTodo(todo.content).tasks.forEach(task =>
                    task.links.forEach(uid => {
                        const list = map.get(uid) ?? [];
                        if (!list.some(x => x.text === task.text)) list.push({todo, text: task.text});
                        map.set(uid, list);
                    }),
                ),
            );
        return map;
    }, [memos]);

    const linkApi = useMemo<TaskLinkApi>(
        () => ({
            memosByUid,
            openMemos: uids => (uids.length === 1 ? showItemRef.current(uids[0], {title: '연결된 메모'}) : setPopup({uids, title: '연결된 메모'})),
            createMemo: target => setEditor({memo: null, kind: 'memo', linkTo: target}),
            pickMemo: target => setPicker(target),
        }),
        [memosByUid],
    );

    // ─── 내부 링크 (글 · 댓글 · 이미지) ───────────────
    const allByUid = useMemo(() => new Map(memos.map(m => [m.uid, m])), [memos]);

    /** 글 uid → 본문이나 댓글에서 그 글을 링크한 글들 */
    const refBacklinks = useMemo(() => {
        const map = new Map<string, Memo[]>();
        memos.forEach(src => {
            if (src.kind === 'journal') return; // 일지에서 언급한 것은 '기록' 칸에 따로 보인다
            const uids = new Set([...linkedUids(src.content), ...src.comments.flatMap(c => linkedUids(c.content))]);
            uids.forEach(uid => {
                if (uid === src.uid) return;
                map.set(uid, [...(map.get(uid) ?? []), src]);
            });
        });
        return map;
    }, [memos]);

    const openRef = useCallback(async (target: RefTarget, opts?: {split?: boolean}) => {
        if (target.type !== 'image') {
            setImageView(null);
            showItemRef.current(target.uid, {
                title: target.type === 'comment' ? '링크된 댓글' : '링크된 글', commentId: target.type === 'comment' ? target.commentId : undefined, split: opts?.split,
            });
            return;
        }
        const image = await getImage(target.imageId);
        if (!image) return showToast('이미지를 찾을 수 없습니다');
        setImageView({entries: [{image, memo: memos.find(m => m.imageIds.includes(target.imageId))}], index: 0});
    }, [memos]); // eslint-disable-line react-hooks/exhaustive-deps

    const refApi = useMemo<MemoLinkApi>(
        () => ({all: memos.filter(m => !m.isSealed), byUid: allByUid, open: openRef, showLinkButton: settings.showLinkButton, interactive: true}),
        [memos, allByUid, openRef, settings.showLinkButton],
    );

    const copyLink = async (memo: Memo, commentId?: string) => {
        const comment = commentId ? memo.comments.find(c => c.id === commentId) : undefined;
        const md = comment
            ? refMarkdown(commentLabel(memo.title, comment.content), {type: 'comment', uid: memo.uid, commentId: comment.id})
            : refMarkdown(memo.title, {type: 'memo', uid: memo.uid});
        const ok = await copyText(md);
        showToast(ok ? '링크를 복사했습니다. 다른 글이나 댓글에 붙여넣으세요' : '복사하지 못했습니다');
    };

    const linkExisting = async (target: LinkTarget, uid: string) => {
        const todo = memos.find(m => m.id === target.todoId);
        setPicker(null);
        if (!todo) return;
        await persist({...todo, content: addTaskLink(todo.content, target.line, uid, target.text), updatedAt: new Date().toISOString()});
        showToast('메모를 연결했습니다');
    };

    const changeTab = (t: Tab) => {
        setTab(t); // 자리는 종류와 상관없이 같으므로 보고 있던 폴더를 유지
        setHiddenView(false);
        setFabOpen(false);
        endSelecting();
    };

    const openTodo = (todoId: number) => {
        setPopup(null);
        changeTab('todos');
        setFocusId(todoId);
    };

    const pickerTask = picker && parseTodo(memos.find(m => m.id === picker.todoId)?.content ?? '').tasks.find(t => t.line === picker.line);

    const openNew = (k: MemoKind, preset?: string) => {
        setFabOpen(false);
        if (k === 'todo' && preset === DAILY && latestDaily && localDate(latestDaily.createdAt) === todayStr()) {
            if (!window.confirm(`오늘 일일업무가 이미 있습니다.\n"${latestDaily.title}"\n\n새로 만들까요? (취소하면 기존 항목으로 이동)`)) {
                changeTab('todos');
                setFocusId(latestDaily.id ?? null);
                return;
            }
        }
        // 빈 글은 지금 보고 있는 폴더에 만든다
        setEditor({memo: null, kind: k, preset, folder: !preset && folder ? folder : undefined});
    };

    // 한 글만 띄우는 팝업은 최근 본 항목에 남긴다
    useEffect(() => {
        if (popup?.uids.length === 1) pushRecent(popup.uids[0]);
    }, [popup, pushRecent]);

    // ─── 첫 화면 (홈) ───────────────────────────────
    /** 항목 열기: 팝업으로 보여주고 최근 본 항목에 남긴다 */
    const openItem = (memo: Memo, split = false) => showItem(memo.uid, {title: memo.kind === 'todo' ? '할일' : '메모', split});

    const createMemo = async (m: Partial<Memo> & Pick<Memo, 'kind' | 'title' | 'content'>) => {
        const now = new Date().toISOString();
        const memo: Memo = {
            uid: newId(), category: '', hashtags: [], imageIds: [], isFavorite: false, comments: [], createdAt: now, updatedAt: now, ...m,
        };
        await saveMemo(memo);
        return memo;
    };

    const placeLabel = (p: string) => (p ? `'${pathLabel(p)}'` : '정리 안 된 기록');

    /** 빠른 기록: '- [ ]'로 시작하면 할일, 주소 하나면 링크, 나머지는 메모 */
    const quickSave = async ({text, place, toJournal}: QuickSave) => {
        const t = text.trim();
        if (toJournal) {
            await addEntry(todayStr(), t);
            showToast('오늘 일지에 기록했습니다');
            return;
        }
        if (/^(-\s*)?\[\s?\]/.test(t)) {
            const content = normalizeTodo(t.split('\n').map(l => l.replace(/^(\s*)(?:-\s*)?\[\s?\]\s*/, '$1- [ ] ')).join('\n'), todayStr());
            await createMemo({kind: 'todo', title: deriveTitle(content), content, category: place});
        } else if (!t.includes('\n') && isUrlOnly(t)) {
            const url = toUrl(t);
            await createMemo({kind: 'memo', title: hostOf(url), content: url, category: place});
        } else {
            await createMemo({kind: 'memo', title: deriveTitle(t), content: t, category: place});
        }
        await reload();
        showToast(`${placeLabel(place)}에 저장했습니다`);
    };

    const quickImage = async (files: File[], place: string) => {
        try {
            const ids: string[] = [];
            for (const file of files) {
                const blob = await prepareImage(file);
                const id = newId();
                await addImage({id, name: file.name || 'image', type: blob.type || file.type, blob, createdAt: new Date().toISOString()});
                ids.push(id);
            }
            const d = new Date();
            const content = ids.map(id => `![사진](${IMG_PROTOCOL}${id})`).join('\n');
            await createMemo({kind: 'memo', title: `사진 ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, content, imageIds: ids, category: place});
            await reload();
            showToast(`사진 ${ids.length}장을 ${placeLabel(place)}에 저장했습니다`);
        } catch {
            showToast('사진을 저장하지 못했습니다');
        }
    };

    const savePins = async (next: PinnedPlace[]) => {
        setPinnedPlaces(next);
        await setMetaValue(PINS_KEY, next);
    };
    const isPinned = (path: string) => pinnedPlaces.some(p => p.path === path);
    const togglePin = (path: string) => {
        if (isPinned(path)) savePins(pinnedPlaces.filter(p => p.path !== path));
        else {
            savePins([...pinnedPlaces, {kind: 'memo', path}]);
            showToast(`'${pathLabel(path)}'을(를) 첫 화면에 고정했습니다`);
        }
    };

    const goList = (t: Tab, f: string | null = null) => {
        setSection('list');
        setTab(t);
        setFolder(f);
        setFavoritesOnly(false);
        setHiddenView(false);
        endSelecting();
        if (f) expanded.reveal(f);
        window.scrollTo({top: 0});
    };

    const openDaily = () => {
        if (latestDaily && localDate(latestDaily.createdAt) === todayStr()) openItem(latestDaily);
        else openNew('todo', DAILY);
    };

    const goSearch = () => {
        goList(tab === 'images' ? 'all' : tab);
        setTimeout(() => searchRef.current?.focus(), 50);
    };


    // ─── 업무 일지 ───────────────────────────────────
    const openJournal = (date = todayStr(), entryId?: string) => {
        setSection('journal');
        setJournalDate(date);
        setHighlightEntry(entryId);
        setDrawerOpen(false);
        endSelecting();
        if (!entryId) window.scrollTo({top: 0});
    };
    const goJournal = () => openJournal(todayStr());

    /** 그날 일지에 기록 추가 (일지가 없으면 만든다). 오늘이면 지금 시각, 다른 날이면 23:59 */
    const addEntry = async (date: string, content: string) => {
        if (!content.trim()) return;
        const journal = journalsOn(journals, date)[0] ?? newJournal(date);
        const entry = newEntry(content, date === todayStr() ? nowTime() : '23:59');
        await saveMemo(withEntries(journal, [...(journal.entries ?? []), entry]));
        await reload();
        return entry;
    };
    const updateEntry = async (journal: Memo, entryId: string, content: string) => {
        const now = new Date().toISOString();
        await persist(withEntries(journal, (journal.entries ?? []).map(e => (e.id === entryId ? {...e, content: content.trim(), updatedAt: now} : e))));
    };
    const deleteEntry = async (journal: Memo, entryId: string) => {
        await persist(withEntries(journal, (journal.entries ?? []).filter(e => e.id !== entryId)));
        showToast('기록을 삭제했습니다');
    };
    const openEntry = (r: EntryRef) => {
        setPopup(null);
        if (r.journal.journalDate) openJournal(r.journal.journalDate, r.entry.id);
    };
    /** 메모의 '기록' 칸에서 쓰면 오늘 일지에 그 메모를 @로 연결해 저장 */
    const addJournalFromMemo = async (memo: Memo, content: string) => {
        await addEntry(todayStr(), `${refMarkdown(`@${memo.title}`, {type: 'memo', uid: memo.uid})} ${content.trim()}`);
        showToast('오늘 일지에 기록했습니다');
    };
    /** @자동완성에서 없는 이름 → 정리 안 된 기록에 빈 메모를 만들어 연결 */
    const createMention = async (title: string) => {
        const m = await createMemo({kind: 'memo', title, content: ''});
        await reload();
        showToast(`'${title}' 메모를 만들었습니다 (정리 안 된 기록)`);
        return m;
    };
    /** 기록을 메모로 꺼내기: 새 메모가 생기고 일지에는 링크만 남는다 */
    const extractEntry = async (journal: Memo, entry: JournalEntry, dest: string) => {
        const title = entryHead(entry.content);
        const memo = await createMemo({kind: 'memo', title, content: entry.content, category: dest});
        const fresh = memos.find(m => m.uid === journal.uid) ?? journal;
        const now = new Date().toISOString();
        await saveMemo(withEntries(fresh, (fresh.entries ?? []).map(e => (e.id === entry.id ? {...e, content: `↗ ${refMarkdown(title, {type: 'memo', uid: memo.uid})}`, updatedAt: now} : e))));
        await reload();
        showToast(`'${title}' 메모로 꺼냈습니다`);
    };
    const copyEntryLink = async (journal: Memo, entry: JournalEntry) => {
        const label = `${journal.journalDate?.slice(5).replace('-', '/') ?? ''} ${entry.time} 일지`;
        const ok = await copyText(refMarkdown(label, {type: 'comment', uid: journal.uid, commentId: entry.id}));
        showToast(ok ? '링크를 복사했습니다. 다른 글에 붙여넣으세요' : '복사하지 못했습니다');
    };
    const dailyOn = (date: string) =>
        memos
            .filter(m => m.kind === 'todo' && isDaily(m.category) && !m.isSealed && localDate(m.createdAt) === date)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;

    // ─── 여행 ───────────────────────────────────────
    const saveTrips = async (next: Trip[]) => {
        setTrips(next);
        await setMetaValue(TRIPS_KEY, next);
    };
    const saveTrip = async (t: Trip) => saveTrips([...trips.filter(x => x.path !== t.path), t]);
    const tripOf = (path: string | null) => trips.find(t => t.path === path) ?? null;
    /** 여행 화면 열기. 장소 자리가 여행이 아니면 그 자리를 여행으로 만들 수 있게 설정 창을 띄운다 */
    const openTrip = (path: string, focusUid: string | null = null, edit = false) => {
        setPopup(null);
        if (!tripOf(path)) {
            setTripDialog({path, title: folderName(path) || '여행', days: 1, updatedAt: new Date().toISOString()});
            return;
        }
        setTripPath(path);
        setSection('trip');
        setDrawerOpen(false);
        endSelecting();
        setTripFocus(f => ({uid: focusUid, edit: edit ? focusUid : null, n: f.n + 1}));
        window.scrollTo({top: 0});
    };
    // 여행을 만들거나 설정을 저장한 뒤 그 여행 화면으로
    useEffect(() => {
        const p = openTripAfterSave.current;
        if (p && trips.some(t => t.path === p)) {
            openTripAfterSave.current = null;
            openTrip(p);
        }
    }, [trips]); // eslint-disable-line react-hooks/exhaustive-deps
    const recordCount = (uid: string) => {
        const m = memos.find(x => x.uid === uid);
        return (m?.comments.length ?? 0) + (jRefs.get(uid)?.length ?? 0) + (refBacklinks.get(uid)?.length ?? 0);
    };

    // ─── 저장된 보기 ─────────────────────────────────
    const saveViews = async (next: SavedView[]) => {
        setSavedViews(next);
        await setMetaValue(VIEWS_KEY, next);
    };
    const saveCurrentView = () => {
        const suggestion = [folder === '' ? '정리 안 된 기록' : folder ? folderName(folder) : '', TABS.find(t => t.id === tab)?.label, query.trim()].filter(Boolean).join(' · ');
        const name = window.prompt('이 보기의 이름', suggestion)?.trim();
        if (!name) return;
        saveViews([...savedViews, {id: newId(), name, tab, folder, query: query.trim(), favoritesOnly}]);
        showToast(`'${name}' 보기를 저장했습니다`);
    };
    const applyView = (v: SavedView) => {
        goList(v.tab, v.folder);
        setQuery(v.query);
        setFavoritesOnly(v.favoritesOnly);
    };
    const removeView = (v: SavedView) => window.confirm(`'${v.name}' 보기를 지울까요? (글은 지워지지 않습니다)`) && saveViews(savedViews.filter(x => x.id !== v.id));

    const renderCard = (memo: Memo, opts: {highlight?: boolean; inList?: boolean; focusCommentId?: string} = {}) => (
        <MemoCard
            key={memo.id}
            memo={memo}
            highlight={opts.highlight}
            compact={opts.inList && compact}
            commentPageSize={settings.commentPageSize}
            selectable={opts.inList && selecting}
            selected={memo.id != null && selectedIds.has(memo.id)}
            onToggleSelect={toggleSelect}
            onDragHandleStart={opts.inList && canManage ? startDrag : undefined}
            onEdit={m => {
                if (m.isSealed || m.kind === 'journal') return;
                pushRecent(m.uid);
                if (m.kind === 'place') return openTrip(m.category, m.uid, true);
                setEditor({memo: m, kind: m.kind});
            }}
            onOpenPlace={m => openTrip(m.category, m.uid)}
            journalRefs={jRefs.get(memo.uid)}
            onOpenEntry={openEntry}
            onAddJournal={addJournalFromMemo}
            onDelete={handleDelete}
            onMove={m => m.id != null && setMoveTarget({ids: [m.id], current: m.category})}
            onToggleHidden={m => m.id != null && setHidden([m.id], !m.isHidden)}
            onToggleFavorite={toggleFavorite}
            onAddComment={addComment}
            onEditComment={editComment}
            onDeleteComment={removeComment}
            onUpdateContent={updateContent}
            onCopyReport={copyReport}
            backlinks={backlinks.get(memo.uid)}
            refBacklinks={refBacklinks.get(memo.uid)}
            focusCommentId={opts.focusCommentId}
            onCopyLink={copyLink}
            onToggleLock={toggleLock}
            onUnlockRequest={() => setVaultDialog({mode: 'unlock'})}
            onOpenTodo={openTodo}
            onCategoryClick={c => {
                setPopup(null);
                if (!ofTab(memo, tab)) setTab('all');
                selectFolder(c);
            }}
        />
    );

    const goPage = (p: number) => {
        setPage(p);
        window.scrollTo({top: 0});
    };

    // ─── 화면 조각 ──────────────────────────────────
    const chip = (active: boolean) =>
        `flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm ${active ? 'bg-gray-100 font-medium text-gray-900' : 'bg-gray-800 text-gray-300'}`;

    const navRow = (active: boolean) =>
        `flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${active ? 'bg-gray-700 text-white' : 'text-gray-300 hover:bg-gray-800'}`;

    /** 사이드바(PC)와 폴더 서랍(모바일)에서 같이 쓰는 폴더 목록 */
    const folderPanel = (
        <div className="space-y-1">
            <button onClick={() => { setSection('home'); setDrawerOpen(false); }} className={`${navRow(section === 'home')} hidden lg:flex`}>
                <FiHome size={15} className="shrink-0 text-emerald-400" />
                <span className="flex-1">홈</span>
            </button>
            <button onClick={goJournal} className={`${navRow(inJournal)} hidden lg:flex`}>
                <FiCalendar size={15} className="shrink-0 text-emerald-400" />
                <span className="flex-1">일지</span>
            </button>
            <div className="hidden pb-1 pt-2 lg:block"><div className="border-t border-gray-800" /></div>
            <button onClick={() => { selectFolder(null); setHiddenView(false); }} className={navRow(isList && folder === null && !favoritesOnly && !hiddenView)}>
                <FiList size={15} className="shrink-0 text-gray-400" />
                <span className="flex-1">전체</span>
                <span className="text-xs text-gray-500">{scoped.length}</span>
            </button>
            <button
                onClick={() => {
                    setFavoritesOnly(v => !v);
                    setDrawerOpen(false);
                }}
                aria-pressed={favoritesOnly}
                className={navRow(favoritesOnly)}
            >
                <FiStar size={15} className="shrink-0 text-amber-400" fill="currentColor" />
                <span className="flex-1">고정한 항목</span>
                <span className="text-xs text-gray-500">{scoped.filter(m => m.isFavorite).length}</span>
            </button>
            {(hiddenCount > 0 || hiddenView) && (
                <button
                    onClick={() => {
                        setHiddenView(v => !v);
                        setDrawerOpen(false);
                    }}
                    aria-pressed={hiddenView}
                    className={navRow(hiddenView)}
                >
                    <FiEyeOff size={15} className="shrink-0 text-gray-400" />
                    <span className="flex-1">보관함</span>
                    <span className="text-xs text-gray-500">{hiddenCount}</span>
                </button>
            )}
            <button
                onClick={() => selectFolder('')}
                className={`${navRow(folder === '')} ${dropOver === '' ? 'bg-emerald-900/60 ring-1 ring-emerald-500' : ''}`}
                {...dropHandlers('', dnd, setDropOver)}
            >
                <FiInbox size={15} className="shrink-0 text-gray-400" />
                <span className="flex-1">정리 안 된 기록</span>
                <span className="text-xs text-gray-500">{unfiledCount}</span>
            </button>

            <div className="flex items-center justify-between px-2 pb-1 pt-4">
                <span className="text-xs font-medium text-gray-500">여행</span>
                <button onClick={() => setTripDialog('new')} aria-label="새 여행" title="새 여행" className="rounded-md p-1 text-gray-500 hover:bg-gray-800 hover:text-gray-200"><FiPlus size={14} /></button>
            </div>
            {trips.length ? [...trips].sort((a, b) => (b.start ?? '').localeCompare(a.start ?? '')).map(t => (
                <button key={t.path} onClick={() => openTrip(t.path)} className={navRow(inTrip && tripPath === t.path)}>
                    <span className="shrink-0">🧳</span>
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    {t.start && <span className="shrink-0 text-xs text-gray-500">{t.start.slice(5).replace('-', '/')}</span>}
                </button>
            )) : (
                <button onClick={() => setTripDialog('new')} className={`${navRow(false)} text-gray-500`}><FiPlus size={14} className="shrink-0" /><span className="flex-1">새 여행 만들기</span></button>
            )}
            {savedViews.length > 0 && (
                <>
                    <div className="px-2 pb-1 pt-4 text-xs font-medium text-gray-500">저장된 보기</div>
                    {savedViews.map(v => (
                        <div key={v.id} className="group flex items-center">
                            <button onClick={() => { applyView(v); setDrawerOpen(false); }} className={`${navRow(false)} min-w-0 flex-1`}>
                                <FiSearch size={14} className="shrink-0 text-gray-500" />
                                <span className="min-w-0 flex-1 truncate">{v.name}</span>
                            </button>
                            <button onClick={() => removeView(v)} aria-label={`${v.name} 보기 지우기`} className="rounded-lg p-1.5 text-gray-600 opacity-60 hover:text-gray-300 group-hover:opacity-100">
                                <FiX size={13} />
                            </button>
                        </div>
                    ))}
                </>
            )}
            <div className="flex items-center justify-between px-2 pb-1 pt-4">
                <span className="text-xs font-medium text-gray-500">폴더</span>
                {canManage && (
                    <button onClick={() => folderActions.createIn('')} aria-label="새 폴더" title="새 폴더" className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-gray-200">
                        <FiFolderPlus size={16} />
                    </button>
                )}
            </div>
            {tree.length ? (
                <FolderTree
                    nodes={tree}
                    open={expanded.open}
                    onToggle={expanded.toggle}
                    selected={folder}
                    onSelect={selectFolder}
                    menu={canManage ? node => [
                        ...folderActions.menuFor(node),
                        {label: isPinned(node.path) ? '첫 화면 고정 해제' : '첫 화면에 고정', icon: <FiHome />, onClick: () => togglePin(node.path)},
                    ] : undefined}
                    dnd={dnd}
                />
            ) : (
                <p className="px-2 text-sm text-gray-500">폴더가 없습니다.{canManage && ' + 버튼으로 만들어 보세요.'}</p>
            )}
            {stagedCount > 0 && (
                <Link to="/memo/imports" className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-950/50 px-2 py-2 text-sm text-emerald-200 hover:bg-emerald-950">
                    <FiInbox size={15} className="shrink-0" />
                    <span className="flex-1">가져온 글 보관함</span>
                    <span className="text-xs text-emerald-300/80">{stagedCount}</span>
                </Link>
            )}
            {canManage && tree.length > 0 && (
                <p className="hidden px-2 pt-2 text-xs leading-relaxed text-gray-600 lg:block">글의 ⠿ 손잡이를 끌어 폴더에 놓으면 이동합니다. 폴더끼리도 끌어서 옮길 수 있습니다.</p>
            )}
        </div>
    );

 
    const homeMemos = useMemo(() => memos.filter(m => !m.isHidden && m.kind !== 'journal'), [memos]);
    const panelOpen = wide && !!openItems.primary && !!allByUid.get(openItems.primary);
    const splitOpen = panelOpen && !!openItems.secondary;

    const renderPane = (uid: string, slot: 'primary' | 'secondary') => {
        const m = allByUid.get(uid);
        const editing = editingUid === uid;
        const iconBtn = 'rounded-lg p-1.5 text-gray-400 hover:bg-gray-800 hover:text-gray-100';
        return (
            <div key={slot} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-gray-900 ring-1 ring-gray-800">
                <div className="flex items-center gap-0.5 border-b border-gray-800 py-1 pl-3 pr-1.5">
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-400">{m ? (m.category ? pathLabel(m.category) : '정리 안 된 기록') : ''}</span>
                    {m && !m.isSealed && (
                        <>
                            <button onClick={() => setEditingUid(editing ? null : uid)} title={editing ? '보기로 돌아가기' : '바로 고치기 (자동 저장)'} className={`${iconBtn} flex items-center gap-1 text-xs`}>
                                {editing ? <FiEye size={15} /> : <FiEdit2 size={15} />} {editing ? '보기' : '고치기'}
                            </button>
                            <button onClick={() => (m.kind === 'place' ? openTrip(m.category, m.uid, true) : m.kind !== 'journal' && setEditor({memo: m, kind: m.kind}))} title="전체 편집 화면" aria-label="전체 편집 화면" className={iconBtn}>
                                <FiMaximize2 size={15} />
                            </button>
                        </>
                    )}
                    <button onClick={() => openItems.hide(slot)} title="패널 닫기 (띠에는 남음)" aria-label="패널 닫기" className={iconBtn}>
                        <FiX size={16} />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    {!m ? (
                        <p className="py-8 text-center text-sm text-gray-500">글이 삭제되었습니다.</p>
                    ) : editing ? (
                        <InlineEditor key={uid} memo={m} onSave={persist} onDone={() => setEditingUid(null)} />
                    ) : (
                        renderCard(m, {focusCommentId: slot === 'primary' ? panelComment : undefined})
                    )}
                    {slot === 'primary' && !splitOpen && !editing && (
                        <p className="pt-3 text-center text-[11px] text-gray-600">링크나 위쪽 띠를 Shift+클릭하면 나란히 볼 수 있습니다</p>
                    )}
                </div>
            </div>
        );
    };

    const switcherActions: SwitcherAction[] = [
        {id: 'home', label: '홈으로', run: () => setSection('home')},
        {id: 'journal', label: '오늘 일지', hint: '업무 기록', run: goJournal},
        {id: 'daily', label: '오늘 일일업무 (할일)', run: openDaily},
        ...savedViews.map(v => ({id: `view:${v.id}`, label: v.name, hint: '저장된 보기', run: () => applyView(v)})),
        {id: 'new-memo', label: '새 메모 쓰기', run: () => openNew('memo')},
        {id: 'new-todo', label: '새 할일 쓰기', run: () => openNew('todo')},
        {id: 'new-link', label: '링크 추가', run: () => setLinkDialog(true)},
        {id: 'inbox', label: '정리 안 된 기록 보기', run: () => goList('all', '')},
        {id: 'new-trip', label: '새 여행 만들기', hint: '여행', run: () => setTripDialog('new')},
        ...trips.map(t => ({id: `trip:${t.path}`, label: `🧳 ${t.title}`, hint: '여행', run: () => openTrip(t.path)})),
        {id: 'search', label: '목록에서 검색', hint: '본문·댓글', run: goSearch},
        {id: 'settings', label: '설정', run: () => navigate('/memo/settings')},
    ];

    const emptyFolder = folder && !favoritesOnly && !hiddenView && !query.trim();

    return (
        <MemoLinkContext.Provider value={refApi}>
        <TaskLinkContext.Provider value={linkApi}>
        <div className="min-h-[100dvh] overflow-x-clip bg-gray-900 text-gray-200">
            {/* 상단: 탭 · 검색 · 필터 · 정렬 */}
            <header ref={headerRef} className="sticky top-0 z-30 border-b border-gray-800 bg-gray-900/95 pt-[env(safe-area-inset-top)] backdrop-blur">
                <div className={`mx-auto max-w-3xl space-y-2 px-4 py-2 lg:px-6 ${panelOpen ? 'lg:max-w-[1800px]' : 'lg:max-w-7xl'}`}>
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className={!isList ? 'order-1 flex-1 text-lg font-semibold text-gray-100 lg:w-72 lg:flex-none' : 'sr-only'}>{isHome ? '홈' : inJournal ? '일지' : inTrip ? '여행' : '메모'}</h1>
                        <div className={`order-1 flex-1 rounded-lg bg-gray-800 p-0.5 text-sm lg:w-72 lg:flex-none ${!isList ? 'hidden' : 'flex'}`}>
                            {TABS.map(t => (
                                <button
                                    key={t.id}
                                    onClick={() => changeTab(t.id)}
                                    aria-pressed={tab === t.id}
                                    className={`flex-1 rounded-md py-1.5 ${tab === t.id ? 'bg-gray-600 font-medium text-white' : 'text-gray-400'}`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                        <label className={`order-3 w-full items-center gap-2 rounded-lg bg-gray-800 px-3 lg:order-2 lg:flex lg:w-auto lg:flex-1 ${!isList ? 'hidden' : 'flex'}`}>
                            <FiSearch className="shrink-0 text-gray-500" />
                            <input
                                type="search"
                                ref={searchRef}
                                value={query}
                                onChange={e => {
                                    setQuery(e.target.value);
                                    if (!isList) goList(tab);
                                }}
                                placeholder="제목, 내용, 댓글 검색"
                                enterKeyHint="search"
                                className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-gray-500"
                            />
                            {query && (
                                <button onClick={() => setQuery('')} aria-label="검색어 지우기" className="p-1 text-gray-400">
                                    <FiX />
                                </button>
                            )}
                        </label>
                        {hasVault && (
                            <button
                                onClick={() => (unlocked ? lockVault() : setVaultDialog({mode: 'unlock'}))}
                                aria-label={unlocked ? '지금 잠그기' : '잠금 풀기'}
                                title={unlocked ? '잠금 풀림 — 누르면 바로 잠급니다' : '잠긴 글이 있습니다 — 눌러서 풀기'}
                                className={`order-2 rounded-full p-2 hover:bg-gray-800 lg:order-3 ${unlocked ? 'text-violet-300' : 'text-gray-400'}`}
                            >
                                {unlocked ? <FiUnlock size={19} /> : <FiLock size={19} />}
                            </button>
                        )}
                        <button
                            onClick={() => setSwitcher(true)}
                            title="빠른 이동 (Ctrl+K)"
                            className="order-2 hidden items-center gap-1.5 rounded-lg bg-gray-800 px-2.5 py-2 text-sm text-gray-400 hover:bg-gray-700 hover:text-gray-200 lg:order-3 lg:flex"
                        >
                            <FiCommand size={14} /> 빠른 이동 <kbd className="rounded border border-gray-600 px-1 text-[10px]">Ctrl K</kbd>
                        </button>
                        <Link to="/memo/settings" aria-label="설정" title="설정" className="order-2 -mr-2 rounded-full p-2 text-gray-300 hover:bg-gray-800 lg:order-3">
                            <FiSettings size={20} />
                        </Link>
                    </div>

                    {/* 모바일: 전체 · 즐겨찾기 · 폴더 (PC는 왼쪽 사이드바) */}
                    {isList && <>
                    <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden">
                        <button onClick={() => { setFolder(null); setFavoritesOnly(false); setHiddenView(false); }} className={chip(folder === null && !favoritesOnly && !hiddenView)}>
                            전체 {scopedAll.length - hiddenCount}
                        </button>
                        <button onClick={() => setFavoritesOnly(v => !v)} className={chip(favoritesOnly)}>
                            <FiStar className={favoritesOnly ? 'text-amber-500' : 'text-amber-400'} fill="currentColor" size={14} /> 고정
                        </button>
                        {(hiddenCount > 0 || hiddenView) && (
                            <button onClick={() => setHiddenView(v => !v)} className={chip(hiddenView)}>
                                <FiEyeOff size={14} /> 보관 {hiddenCount}
                            </button>
                        )}
                        <button onClick={() => setDrawerOpen(true)} className={`${chip(folder !== null)} max-w-[55%]`}>
                            <FiFolder size={14} className="shrink-0" />
                            <span className="truncate">{folder === null ? '폴더' : folder === '' ? '정리 안 된 기록' : pathLabel(folder)}</span>
                            <FiChevronDown size={14} className="shrink-0" />
                        </button>
                    </div>
                    {/* 모바일: 지금 폴더의 상위 / 하위 폴더로 빠르게 이동 */}
                    {folder && (
                        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden">
                            <button onClick={() => selectFolder(parentPath(folder) || null)} className="flex shrink-0 items-center gap-1 rounded-full border border-gray-700 px-2.5 py-1 text-sm text-gray-400">
                                <FiCornerLeftUp size={14} /> {parentPath(folder) ? folderName(parentPath(folder)) : '전체'}
                            </button>
                            {currentNode?.children.map(c => (
                                <button key={c.path} onClick={() => selectFolder(c.path)} className="flex shrink-0 items-center gap-1 rounded-full bg-gray-800 px-2.5 py-1 text-sm text-gray-300">
                                    <FiFolder size={13} className="text-gray-500" /> {c.name} <span className="text-xs text-gray-500">{c.total}</span>
                                </button>
                            ))}
                        </div>
                    )}

                    {tab !== 'images' && (
                        <div className="flex items-center gap-2 text-sm">
                            <span className="min-w-0 flex-1 truncate text-gray-500">
                                <span className="hidden lg:inline">
                                    {hiddenView ? '보관함 · ' : ''}
                                    {favoritesOnly ? '고정 · ' : ''}
                                    {folder === null ? '전체' : folder === '' ? '정리 안 된 기록' : pathLabel(folder)} ·{' '}
                                </span>
                                {visible.length}개
                            </span>
                            {isList && (
                                <>
                                    {folder && tripOf(folder) && (
                                        <button onClick={() => openTrip(folder)} className="shrink-0 rounded-lg bg-emerald-700 px-2.5 py-1.5 font-medium text-white">🧳 여행 화면</button>
                                    )}
                                    {hasFilter && !hiddenView && (
                                        <button onClick={saveCurrentView} title="지금 조건을 이름 붙여 저장" className="shrink-0 rounded-lg bg-gray-800 px-2 py-1.5 text-gray-200">
                                            보기 저장
                                        </button>
                                    )}
                                    <select
                                        value={sortKey}
                                        onChange={e => updateSettings(s => ({...s, sort: {...s.sort, [kind]: {...s.sort[kind], key: e.target.value as SortKey}}}))}
                                        aria-label="정렬 기준"
                                        className="rounded-lg bg-gray-800 px-2 py-1.5 text-gray-200 outline-none"
                                    >
                                        {(Object.keys(SORT_LABELS) as SortKey[]).map(k => (
                                            <option key={k} value={k}>{SORT_LABELS[k]}순</option>
                                        ))}
                                    </select>
                                    <button
                                        onClick={() => updateSettings(s => ({...s, sort: {...s.sort, [kind]: {...s.sort[kind], dir: sortDir === 'asc' ? 'desc' : 'asc'}}}))}
                                        className="flex shrink-0 items-center gap-1 rounded-lg bg-gray-800 px-2 py-1.5 text-gray-200"
                                    >
                                        {sortDir === 'asc' ? <FiArrowUp /> : <FiArrowDown />}
                                        {sortKey === 'title' ? (sortDir === 'asc' ? '가→하' : '하→가') : sortDir === 'asc' ? '오래된 순' : '최신 순'}
                                    </button>
                                    <button
                                        onClick={() => updateSettings(s => ({...s, listView: {...s.listView, [kind]: compact ? 'full' : 'compact'}}))}
                                        aria-label={compact ? '기본 보기로 바꾸기' : '간략히 보기로 바꾸기'}
                                        title={compact ? '지금: 간략히 (누르면 기본)' : '지금: 기본 (누르면 간략히)'}
                                        className="shrink-0 rounded-lg bg-gray-800 p-2 text-gray-200"
                                    >
                                        {compact ? <FiList size={15} /> : <FiGrid size={15} />}
                                    </button>
                                    <button
                                        onClick={() => (selecting ? endSelecting() : setSelecting(true))}
                                        aria-pressed={selecting}
                                        className={`shrink-0 rounded-lg px-2 py-1.5 ${selecting ? 'bg-emerald-600 text-white' : 'bg-gray-800 text-gray-200'}`}
                                    >
                                        선택
                                    </button>
                                </>
                            )}
                        </div>
                    )}
                    </>}
                    {/* 열어 둔 항목 띠 */}
                    {openItems.items.length > 0 && (
                        <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden" aria-label="열어 둔 항목">
                            {openItems.items.map(uid => {
                                const m = allByUid.get(uid);
                                if (!m) return null;
                                const active = wide && (openItems.primary === uid || openItems.secondary === uid);
                                return (
                                    <span key={uid} className={`flex max-w-[12rem] shrink-0 items-center rounded-lg text-xs ${active ? 'bg-gray-700 text-white ring-1 ring-emerald-600/70' : 'bg-gray-800/80 text-gray-400'}`}>
                                        <button
                                            onClick={e => showItem(uid, {split: e.shiftKey})}
                                            title={wide ? `${m.title} (Shift+클릭: 나란히 보기)` : m.title}
                                            className="flex min-w-0 items-center gap-1 py-1.5 pl-2.5 pr-1"
                                        >
                                            {m.kind === 'todo' ? <FiCheckSquare size={11} className="shrink-0 text-sky-400" /> : null}
                                            <span className="truncate">{m.title}</span>
                                        </button>
                                        <button onClick={() => openItems.close(uid)} aria-label={`${m.title} 닫기`} className="rounded-r-lg py-1.5 pl-0.5 pr-2 text-gray-500 hover:text-gray-200">
                                            <FiX size={12} />
                                        </button>
                                    </span>
                                );
                            })}
                            {openItems.items.length > 1 && (
                                <button onClick={openItems.clear} className="shrink-0 px-1.5 py-1 text-xs text-gray-500 hover:text-gray-300">모두 닫기</button>
                            )}
                        </div>
                    )}
                </div>
            </header>

            <div className={`mx-auto lg:flex lg:gap-6 lg:px-6 ${panelOpen ? 'lg:max-w-[1800px]' : 'lg:max-w-7xl'}`}>
                {/* PC: 왼쪽 폴더 사이드바 (패널을 열면 좁은 화면에서는 접음) */}
                <aside className={`hidden w-60 shrink-0 xl:w-64 ${panelOpen ? 'xl:block' : 'lg:block'}`}>
                    <div className="sticky overflow-y-auto py-4 pr-1" style={{top: headerH, maxHeight: `calc(100dvh - ${headerH}px)`}}>
                        {folderPanel}
                    </div>
                </aside>

                <main className={`mx-auto min-w-0 max-w-3xl flex-1 px-4 pb-32 pt-4 lg:mx-0 lg:max-w-none lg:px-0 ${splitOpen ? 'lg:hidden' : ''}`}>
                    {loading ? (
                        <p className="py-10 text-center text-gray-500">불러오는 중…</p>
                    ) : inTrip && tripOf(tripPath) ? (
                        <TripView
                            key={tripPath!}
                            trip={tripOf(tripPath)!}
                            places={memos.filter(m => m.kind === 'place' && m.category === tripPath)}
                            memos={memos.filter(m => m.category === tripPath && (m.kind === 'memo' || m.kind === 'todo') && !m.isHidden)}
                            top={headerH}
                            focusPlace={tripFocus.uid}
                            editPlace={tripFocus.edit}
                            focusKey={tripFocus.n}
                            recordCount={recordCount}
                            onChanged={reload}
                            onSaveTrip={saveTrip}
                            onSettings={() => setTripDialog(tripOf(tripPath))}
                            onOpenItem={m => showItem(m.uid, {title: m.kind === 'place' ? '장소 메모·기록' : '여행 메모', popup: true})}
                            onNewMemo={k => setEditor({memo: null, kind: k, folder: tripPath!})}
                            onOpenJournal={d => openJournal(d)}
                            toast={showToast}
                        />
                    ) : inTrip ? (
                        <div className="py-16 text-center text-gray-500">
                            <p>여행을 골라 주세요.</p>
                            <button onClick={() => setTripDialog('new')} className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-white">새 여행 만들기</button>
                        </div>
                    ) : inJournal ? (
                        <JournalView
                            date={journalDate}
                            journals={journals}
                            items={homeMemos}
                            dailyTodo={dailyOn(journalDate)}
                            highlightEntry={highlightEntry}
                            onDate={d => {
                                setJournalDate(d);
                                setHighlightEntry(undefined);
                            }}
                            onAdd={async c => { await addEntry(journalDate, c); }}
                            onUpdate={updateEntry}
                            onDelete={deleteEntry}
                            onExtract={(journal, entry) => setExtractTarget({journal, entry})}
                            onCopyLink={copyEntryLink}
                            onCreateMention={createMention}
                            onOpen={(m, split) => openItem(m, split)}
                            onOpenDaily={() => openNew('todo', DAILY)}
                        />
                    ) : isHome ? (
                        <HomeView
                            memos={homeMemos}
                            recent={recent}
                            pinnedPlaces={pinnedPlaces}
                            quickPlaces={frequentFolders}
                            latestDaily={latestDaily}
                            stagedCount={stagedCount}
                            onQuickSave={quickSave}
                            onQuickImage={quickImage}
                            onExpand={({text, place}) => setEditor({
                                memo: null, kind: /^\s*(-\s*)?\[\s?\]/.test(text) ? 'todo' : 'memo', folder: place || undefined, content: text,
                            })}
                            onOpen={openItem}
                            onOpenPlace={p => goList('all', p.path)}
                            onOpenInbox={() => goList('all', '')}
                            onOpenDaily={openDaily}
                            todayEntries={journalsOn(journals, todayStr()).flatMap(j => j.entries ?? []).sort((a, b) => a.time.localeCompare(b.time))}
                            onOpenJournal={goJournal}
                            onEditPins={() => setPinPick(true)}
                            onUnpinPlace={p => togglePin(p.path)}
                            onAddLink={() => setLinkDialog(true)}
                            onOpenImports={() => navigate('/memo/imports')}
                        />
                    ) : tab === 'images' ? (
                        <ImageGallery
                            memos={visible.filter(m => !m.isSealed)}
                            refreshKey={galleryKey}
                            pageSize={settings.imagePageSize}
                            onOpenMemo={id => {
                                setTab('all');
                                setFocusId(id);
                            }}
                        />
                    ) : visible.length ? (
                        <>
                            {hiddenMatches > 0 && (
                                <button onClick={() => setHiddenView(true)} className="mb-3 flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-200">
                                    <FiEyeOff size={14} /> 보관함에서 {hiddenMatches}개 더 찾음 · 보기
                                </button>
                            )}
                            <div className={`grid grid-cols-1 items-start ${compact ? 'gap-2' : 'gap-3'} ${!compact && settings.pcColumns === 2 ? 'xl:grid-cols-2' : ''}`}>
                                {pageItems.map(memo => renderCard(memo, {highlight: focusId === memo.id, inList: true}))}
                            </div>
                            {pageCount > 1 && (
                                <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
                                    <span className="text-xs text-gray-500">
                                        {currentPage * pageSize + 1}–{Math.min(visible.length, (currentPage + 1) * pageSize)} / {visible.length}
                                    </span>
                                    <Pager label="목록 페이지" page={currentPage} count={pageCount} onPage={goPage} edges />
                                </div>
                            )}
                        </>
                    ) : emptyFolder ? (
                        <div className="py-16 text-center text-sm text-gray-500">
                            {folder === '' ? '정리 안 된 기록이 없습니다.' : `'${pathLabel(folder as string)}' 폴더가 비어 있습니다.`}
                            {folder !== '' && (
                                <button onClick={() => openNew(kind)} className="mt-3 block w-full text-emerald-400">
                                    여기에 새 {kindLabel} 쓰기
                                </button>
                            )}
                        </div>
                    ) : hasFilter ? (
                        <div className="py-16 text-center text-sm text-gray-500">
                            조건에 맞는 글이 없습니다.
                            {hiddenMatches > 0 && (
                                <button onClick={() => setHiddenView(true)} className="mt-3 block w-full text-gray-300">
                                    보관함에서 {hiddenMatches}개 찾음 · 보기
                                </button>
                            )}
                            <button onClick={clearFilters} className="mt-3 block w-full text-emerald-400">필터 모두 해제</button>
                        </div>
                    ) : (
                        <div className="py-12 text-center">
                            <p className="mb-4 text-gray-400">{tab === 'todos' ? '어떤 할일부터 정리할까요?' : '무엇부터 기록할까요?'}</p>
                            <div className="mx-auto flex max-w-xs flex-col gap-2">
                                {presetsFor(kind).map(p => (
                                    <button key={p.name} onClick={() => openNew(kind, p.name)} className="rounded-xl bg-gray-800 px-4 py-3 text-left hover:bg-gray-700">
                                        {p.icon} {p.name} {tab === 'todos' ? '할일 만들기' : '기록하기'}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </main>

                {/* PC: 오른쪽 보기 패널 (Shift+클릭으로 두 개 나란히) */}
                {panelOpen && (
                    <section
                        aria-label="보기 패널"
                        className={`sticky hidden gap-3 self-start py-4 lg:flex ${splitOpen ? 'min-w-0 flex-1' : 'w-[44%] max-w-[44rem] shrink-0'}`}
                        style={{top: headerH, height: `calc(100dvh - ${headerH}px)`}}
                    >
                        {renderPane(openItems.primary as string, 'primary')}
                        {openItems.secondary && renderPane(openItems.secondary, 'secondary')}
                    </section>
                )}
            </div>

            {/* 선택 모드: 아래 작업 막대 */}
            {selecting ? (
                <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-700 bg-gray-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
                    <div className="mx-auto flex max-w-3xl items-center gap-1.5 px-4 py-2.5 text-sm lg:max-w-7xl lg:gap-2 lg:px-6">
                        <span className="shrink-0 font-medium text-gray-100">{selectedIds.size}개</span>
                        <button
                            onClick={() => setSelectedIds(prev => {
                                const next = new Set(prev);
                                pageIds.forEach(id => (allPageSelected ? next.delete(id) : next.add(id)));
                                return next;
                            })}
                            className="shrink-0 rounded-lg px-2 py-1.5 text-gray-400 hover:bg-gray-800"
                        >
                            {allPageSelected ? '선택 해제' : '페이지 전체'}
                        </button>
                        <span className="flex-1" />
                        <button
                            onClick={() => setMoveTarget({ids: [...selectedIds], current: folder ?? ''})}
                            disabled={!selectedIds.size}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-gray-800 px-2.5 py-1.5 text-gray-100 disabled:opacity-40"
                        >
                            <FiFolder className="hidden sm:block" /> 이동
                        </button>
                        <button
                            onClick={() => setHidden([...selectedIds], !hiddenView)}
                            disabled={!selectedIds.size}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-gray-800 px-2.5 py-1.5 text-gray-100 disabled:opacity-40"
                        >
                            {hiddenView ? <FiEye className="hidden sm:block" /> : <FiEyeOff className="hidden sm:block" />}
                            {hiddenView ? '해제' : '보관'}
                        </button>
                        <button
                            onClick={deleteSelected}
                            disabled={!selectedIds.size}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-gray-800 px-2.5 py-1.5 text-red-300 disabled:opacity-40"
                        >
                            <FiTrash2 className="hidden sm:block" /> 삭제
                        </button>
                        <button onClick={endSelecting} className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-medium text-white">
                            <FiCheckSquare className="hidden sm:block" /> 완료
                        </button>
                    </div>
                </div>
            ) : !isList ? null : (
                <>
                    {/* 새 글 버튼: 누르면 종류 선택 */}
                    {fabOpen && <div className="fixed inset-0 z-20 bg-black/40" onClick={() => setFabOpen(false)} />}
                    <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-5 z-30 lg:bottom-[calc(1.25rem+env(safe-area-inset-bottom))] flex flex-col items-end gap-2 lg:right-8">
                        {fabOpen &&
                            [
                                ...(tab === 'links' ? [] : (tab === 'all' || tab === 'images' ? (['todo', 'memo'] as MemoKind[]) : [kind]).flatMap(k => [
                                    ...presetsFor(k).map(p => ({key: `${k}:${p.name}`, label: `${p.icon} ${p.name}`, kind: k, preset: p.name as string | undefined})),
                                    {key: `${k}:blank`, label: `${k === 'todo' ? '☑️ 빈 할일' : '📝 빈 메모'}${folder ? ` (${folderName(folder)})` : ''}`, kind: k, preset: undefined},
                                ])),
                                ...(tab === 'all' || tab === 'links' ? [{key: 'link', label: '🔗 링크', kind: 'link' as const, preset: undefined}] : []),
                            ].map(item => (
                                <button
                                    key={item.key}
                                    onClick={() => {
                                        if (item.kind === 'link') {
                                            setFabOpen(false);
                                            setLinkDialog(true);
                                        } else openNew(item.kind, item.preset);
                                    }}
                                    className="rounded-full bg-gray-100 px-4 py-2.5 font-medium text-gray-900 shadow-lg"
                                >
                                    {item.label}
                                </button>
                            ))}
                        <button
                            onClick={() => setFabOpen(v => !v)}
                            aria-label={fabOpen ? '닫기' : '새 글'}
                            aria-expanded={fabOpen}
                            className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg hover:bg-emerald-500"
                        >
                            <FiPlus size={26} className={`transition-transform ${fabOpen ? 'rotate-45' : ''}`} />
                        </button>
                    </div>
                </>
            )}

            {/* 모바일: 아래 이동 막대 (홈 · 자리 · 일지 · 찾기) */}
            {!selecting && (
                <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-800 bg-gray-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="주요 화면">
                    <div className="mx-auto grid max-w-3xl grid-cols-4">
                        {[
                            {id: 'home', label: '홈', icon: <FiHome size={20} />, active: isHome, onClick: () => { setSection('home'); window.scrollTo({top: 0}); }},
                            {id: 'list', label: '자리', icon: <FiFolder size={20} />, active: isList, onClick: () => goList(tab, folder)},
                            {id: 'journal', label: '일지', icon: <FiCalendar size={20} />, active: inJournal, onClick: goJournal},
                            {id: 'search', label: '찾기', icon: <FiSearch size={20} />, active: switcher, onClick: () => setSwitcher(true)},
                        ].map(b => (
                            <button key={b.id} onClick={b.onClick} aria-current={b.active ? 'page' : undefined} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${b.active ? 'text-emerald-400' : 'text-gray-400'}`}>
                                {b.icon}
                                {b.label}
                            </button>
                        ))}
                    </div>
                </nav>
            )}

            {pinPick && (
                <FolderPicker
                    title="첫 화면에 고정할 자리"
                    folders={folderPaths}
                    rootLabel="(폴더를 골라 주세요)"
                    confirmLabel="고정"
                    isDisabled={p => !p || isPinned(p)}
                    onClose={() => setPinPick(false)}
                    onConfirm={dest => {
                        setPinPick(false);
                        if (dest && !isPinned(dest)) togglePin(dest);
                    }}
                />
            )}
            {extractTarget && (
                <FolderPicker
                    title={`'${entryHead(extractTarget.entry.content, 20)}' 메모로 꺼내기 — 둘 자리`}
                    folders={folderPaths}
                    rootLabel="정리 안 된 기록"
                    confirmLabel="꺼내기"
                    onClose={() => setExtractTarget(null)}
                    onConfirm={dest => {
                        const t = extractTarget;
                        setExtractTarget(null);
                        extractEntry(t.journal, t.entry, dest);
                    }}
                />
            )}
            {tripDialog && (
                <TripSettingsDialog
                    trip={tripDialog === 'new' ? null : tripDialog}
                    existingPaths={trips.map(t => t.path)}
                    onClose={() => setTripDialog(null)}
                    onDelete={t => {
                        if (!tripOf(t.path)) return setTripDialog(null);
                        if (!window.confirm(`‘${t.title}’ 여행 설정(기간·출발지·일차 메모)을 지울까요?\n장소와 메모는 ‘${pathLabel(t.path)}’ 자리에 그대로 남습니다.`)) return;
                        saveTrips(trips.filter(x => x.path !== t.path));
                        setTripDialog(null);
                        if (tripPath === t.path) setSection('list');
                    }}
                    onSave={async (t, isNew) => {
                        if (isNew || !folderPaths.includes(t.path)) await addFolder(t.path);
                        await saveTrip(t);
                        await reload();
                        setTripDialog(null);
                        showToast(isNew ? `‘${t.title}’ 여행을 만들었어요` : '여행 설정을 저장했어요');
                        openTripAfterSave.current = t.path;
                    }}
                />
            )}
            {linkDialog && (
                <LinkDialog
                    initialText=""
                    onClose={() => setLinkDialog(false)}
                    onInsert={async md => {
                        setLinkDialog(false);
                        const m = md.match(/^\[([^\]]*)\]\((.+)\)$/);
                        const url = m ? m[2] : md;
                        await createMemo({kind: 'memo', title: m?.[1] || hostOf(url), content: md, category: section === 'list' && folder ? folder : '링크', isFavorite: true});
                        await reload();
                        showToast('자주 쓰는 링크에 추가했습니다');
                    }}
                />
            )}

            {/* 모바일: 폴더 서랍 */}
            {drawerOpen && (
                <div className="fixed inset-0 z-40 flex items-end bg-black/60 lg:hidden" onClick={() => setDrawerOpen(false)}>
                    <div
                        role="dialog"
                        aria-label="폴더"
                        onClick={e => e.stopPropagation()}
                        className="flex max-h-[80dvh] w-full flex-col rounded-t-2xl bg-gray-900"
                    >
                        <div className="flex items-center border-b border-gray-800 px-4 py-2">
                            <h2 className="flex-1 font-semibold text-gray-100">자리</h2>
                            <button onClick={() => setDrawerOpen(false)} aria-label="닫기" className="-mr-2 rounded-full p-2 hover:bg-gray-800">
                                <FiX size={20} />
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">{folderPanel}</div>
                    </div>
                </div>
            )}

            {editor && (
                <MemoEditor
                    memo={editor.memo}
                    kind={editor.kind}
                    preset={editor.preset}
                    latestDaily={latestDaily}
                    initialTitle={editor.linkTo?.text}
                    linkNote={editor.linkTo?.text}
                    initialFolder={editor.folder}
                    initialContent={editor.content}
                    folders={folderPaths}
                    frequentFolders={frequentFolders}
                    indentKeys={settings.indentKeys}
                    onSave={handleSave}
                    onClose={() => setEditor(null)}
                />
            )}

            {moveTarget && (
                <FolderPicker
                    title={moveTarget.ids.length > 1 ? `${moveTarget.ids.length}개 폴더 이동` : '폴더 이동'}
                    folders={folderPaths}
                    current={moveTarget.current}
                    onClose={() => setMoveTarget(null)}
                    onConfirm={dest => moveMemos(moveTarget.ids, dest)}
                />
            )}

            {folderActions.dialogs}

            {vaultDialog && (
                <VaultDialog
                    mode={vaultDialog.mode}
                    reason={vaultDialog.reason}
                    onClose={() => setVaultDialog(null)}
                    onDone={() => {
                        const then = vaultDialog.then;
                        setVaultDialog(null);
                        setHasVault(true);
                        then?.();
                    }}
                />
            )}

            {toast && (
                <div role="status" className="fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-[70] mx-auto w-fit max-w-[90%] rounded-full bg-gray-100 px-4 py-2 text-sm text-gray-900 shadow-lg">
                    {toast}
                </div>
            )}

            {/* 할일 항목에 연결된 메모 팝업 (편집기는 이 위에 열림) */}
            {popup && (
                <div className="fixed inset-0 z-[35] flex items-end justify-center bg-black/60 sm:items-center" onClick={() => { setPopup(null); setEditingUid(null); }}>
                    <div
                        role="dialog"
                        aria-label={popup.title}
                        onClick={e => e.stopPropagation()}
                        className="flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-gray-900 sm:max-w-2xl sm:rounded-2xl"
                    >
                        <div className="flex items-center border-b border-gray-800 px-4 py-2">
                            <h2 className="flex-1 font-semibold text-gray-100">{popup.title} {popup.uids.length > 1 ? popup.uids.length : ''}</h2>
                            {popup.uids.length === 1 && allByUid.get(popup.uids[0]) && !allByUid.get(popup.uids[0])?.isSealed && (
                                <button
                                    onClick={() => setEditingUid(editingUid === popup.uids[0] ? null : popup.uids[0])}
                                    className="mr-1 flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-gray-300 hover:bg-gray-800"
                                >
                                    {editingUid === popup.uids[0] ? <><FiEye size={15} /> 보기</> : <><FiEdit2 size={15} /> 바로 고치기</>}
                                </button>
                            )}
                            <button onClick={() => { setPopup(null); setEditingUid(null); }} aria-label="닫기" className="-mr-2 rounded-full p-2 hover:bg-gray-800">
                                <FiX size={20} />
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                            {popup.uids
                                .map(uid => allByUid.get(uid))
                                .filter((m): m is Memo => !!m)
                                .map(m => (editingUid === m.uid ? (
                                    <InlineEditor key={m.uid} memo={m} onSave={persist} onDone={() => setEditingUid(null)} />
                                ) : renderCard(m, {focusCommentId: popup.commentId})))}
                            {!popup.uids.some(uid => allByUid.has(uid)) && <p className="py-8 text-center text-sm text-gray-500">글이 삭제되었습니다.</p>}
                        </div>
                    </div>
                </div>
            )}

            {switcher && (
                <QuickSwitcher
                    memos={memos}
                    folders={folderPaths}
                    recent={recent}
                    actions={switcherActions}
                    canSplit={wide}
                    onOpen={(m, split) => openItem(m, split)}
                    onPlace={path => (tripOf(path) ? openTrip(path) : goList(tab === 'images' ? 'all' : tab, path))}
                    onClose={() => setSwitcher(false)}
                />
            )}

            {imageView && (
                <ImageViewer
                    entries={imageView.entries}
                    index={imageView.index}
                    onIndex={i => setImageView(v => v && {...v, index: i})}
                    onClose={() => setImageView(null)}
                    onOpenMemo={id => {
                        const m = memos.find(x => x.id === id);
                        setImageView(null);
                        if (m) setPopup({uids: [m.uid], title: '이미지가 있는 글'});
                    }}
                />
            )}

            {picker && (
                <MemoPicker
                    taskText={picker.text}
                    memos={[...memosByUid.values()]}
                    linked={pickerTask?.links ?? []}
                    onPick={uid => linkExisting(picker, uid)}
                    onCreate={() => {
                        setPicker(null);
                        setEditor({memo: null, kind: 'memo', linkTo: picker});
                    }}
                    onClose={() => setPicker(null)}
                />
            )}
        </div>
        </TaskLinkContext.Provider>
        </MemoLinkContext.Provider>
    );
};

export default MemoPage;
