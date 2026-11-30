import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    AlertTriangle,
    Check,
    ChevronDown,
    ChevronRight,
    ChevronUp,
    CloudOff,
    Download,
    Eye,
    Files,
    Folder,
    FolderInput,
    FolderOpen,
    FolderPlus,
    FolderUp,
    Home,
    Info,
    LayoutGrid,
    Link2,
    Link2Off,
    List,
    Loader2,
    PanelLeftClose,
    PanelLeftOpen,
    Pause,
    Pencil,
    Play,
    RefreshCw,
    RotateCcw,
    Search,
    Settings,
    Share2,
    Star,
    Users,
    Trash2,
    Upload,
    UploadCloud,
    User,
    X,
} from 'lucide-react';
import { getFileIndex, indexStatus, resyncIndexFromChannel, type FileIndex, type IndexEntry, type IndexTotals, type ShareRecord, type TelegramIndexStatus } from '@/index/index';
import { getMtprotoClient, handleSessionRevocation, supportsMtprotoWorker } from '@/lib/mtprotoPort';
import { attachRangeHandler, registerStreamWorker, selfTestBridge } from '@/lib/streamBridge';
import { installDesktopRangeProvider } from '@/lib/desktopRange';
import { saveBlobToDownloads } from '@/lib/desktopDownload';
import {
    downloadViaWorkingPath,
    readPrefixViaBridge,
    resolvePlaybackSource,
    retryPlayback,
    type PlaybackSource,
} from '@/lib/desktopPlayback';
import { getSeamStatus } from '@/lib/seamProbe';
import type { SyncConflict } from '@/lib/desktopSync';
import type { DesktopSyncDriver, DesktopSyncState } from '@/lib/desktopSyncDriver';
import { isTauriShell } from '@/lib/tauriShell';
import { isCapacitorShell } from '@/lib/capacitorShell';
import { classifyMediaFailure, type ClassifiedFailure } from '@/lib/mediaFailure';
import { resolveWebPlaybackSource, shouldAutoFallback } from '@/lib/webPlayback';
import { loadFileBytesViaReader, loadFileViaReader } from '@/lib/readerRange';
import { isIOSWebKit, MEMORY_PLAY_MAX_BYTES, memoryPlayPlan } from '@/lib/iosFallback';
import { collectDroppedFiles, droppedFilesNeedFolderFlow } from '@/lib/dropTraversal';
import { MediaPlayer } from '@/components/MediaPlayer';
import { PdfViewer } from '@/components/PdfViewer';
import { TopActionsMenu } from '@/components/TopActionsMenu';
import { RowThumb } from '@/components/RowThumb';
import { ViewerOverlay, ZoomableImage } from '@/components/ViewerOverlay';
import { Logo, ThemeToggle } from '@/components/Brand';
import { useTheme } from '@/components/ThemeProvider';
import { ToastStack, type ToastItem, type ToastTone } from '@/components/Toast';
import { SettingsDialog, type SignOutMode } from '@/components/SettingsDialog';
import { DetailsPane } from '@/components/DetailsPane';
import { CommandPalette } from '@/components/CommandPalette';
import { AccountPage } from '@/pages/AccountPage';
import { HeaderProfileMenu } from '@/components/HeaderProfileMenu';
import {
    HOME_ROUTE,
    routeFromLocation,
    routeFromState,
    stateFromRoute,
    urlForRoute,
    type DriveRoute,
} from '@/pages/driveRoutes';
import { TrashList } from '@/components/TrashList';
import { FileMenu, type FileMenuItem } from '@/components/FileMenu';
import { RecentsGrid } from '@/components/RecentsGrid';
import { defaultShareExpiry, newShareToken, revokeSharesForTrashed, shareLinkOrigin, shareUrl } from '@/pages/shareView';
import {
    PUBLIC_SHARE_MAX_BYTES,
    PUBLIC_SHARE_WORKER_ORIGIN,
    deletePublicShare,
    getPublicShare,
    isPublicShareable,
    loadPublicShares,
    revokePublicShare,
} from '@/lib/publicShare';
import { createPublicLinkForEntry } from '@/lib/publicShareFlow';
import { hasLockParams } from '@/lib/sessionLockStore';
import {
    allChecklistDone,
    onboardingEligible as checkOnboardingEligible,
    readOnboardingFlag,
    writeOnboardingFlag,
    type OnboardingFlag,
} from '@/lib/onboarding';
import { OnboardingCard } from '@/components/OnboardingCard';
import { revokeStreamTokens } from '@/lib/streamToken';
import { TEXT_PREVIEW_LIMIT } from '@/lib/openMode';
import { destructiveFunnel, UNDO_WINDOW_MS, type PendingOp } from '@/lib/destructiveOps';
import {
    checkRename,
    checkNewFolder,
    fmtBytes,
    fmtDate,
    fmtDateShort,
    moveTargetsForMany,
    planClick,
    RECLAIMS_STORAGE,
    RENAME_CAVEAT,
    crumbTrail,
    detailsActivity,
    dropVerdict,
    emptyState,
    purgePlan,
    recentEntries,
    RECENTS_GRID_LIMIT,
    selectedEntriesIn,
    nextDensity,
    selectionActions,
    selectionAfterClick,
    sharedEntries,
    starredEntries,
    toggleStarred,
    type SelectionModifier,
    selectView,
    DEFAULT_SORT,
    nextSort,
    type Density,
    type SortKey,
    type SortState,
    streamGate,
    thumbCaptureFor,
    thumbKind,
    displayKind,
    thumbUrlFor,
    type ThumbCapture,
    totalsLine,
    trashPlanMany,
    folderScopedSummary,
    uploadProgress,
    type ClickPlan,
    type MoveTarget,
    type StageFailure,
    type TrashPlan,
} from '@/pages/filesView';
import {
    cancelQueuedUpload,
    cancelUploadRow,
    checkResume,
    createPauseGate,
    interruptedNote,
    isAbortError,
    isFileDrag,
    isResumable,
    planFolderUpload,
    planUpload,
    advanceCalm,
    calmLine,
    newCalmProgress,
    queueHeaderLine,
    queueTotals,
    sortUploads,
    type PauseGateHandle,
    type PlannedUpload,
    type QueueSortKey,
    type UploadState,
    uploadFileKey,
} from '@/pages/uploadView';
import { putManifest } from '@/lib/manifestStore';
import type { FileManifest } from '@/lib/fileManifest';
import type { PhaseProgress } from '@/services/accountStorage';

/**
 * /files — the real file list, and opening a file.
 *
 * 🔴 THIS FILE IMPORTS `@/index/index` AND NOTHING ELSE FROM THE INDEX. No
 * implementation, no IndexedDB, no manifest store. Task 2.4 replaces the
 * implementation behind that module and this page does not change.
 *
 * 🔴 IT ALSO BUILDS NO STREAM URL. Every URL comes from `planClick`, which returns one
 * only when the gate is ready — so this page cannot issue a request the bridge has no
 * chance of answering. That is not politeness: on build d3a32ea every click here 404'd
 * in 7 ms because a second Service Worker held the scope, and the page had already
 * decided it was ready on the strength of `controller` being non-null. A test asserts
 * this file never calls the URL builder at all.
 *
 * Listing needs NO Telegram connection: it reads the local index, so the page works on
 * a cold load without `/lab/account` having been visited. OPENING does need one — the
 * index says what exists, the stream path fetches bytes, and only the second needs a
 * session.
 *
 * EVERY DECISION IS IN `filesView.ts`, WHICH IS TESTED. This component fetches,
 * subscribes and renders; it chooses nothing.
 */

function describe(err: unknown): string {
    return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** What the viewer is currently showing. */
interface Viewing {
    entry: IndexEntry;
    plan: Extract<ClickPlan, { kind: 'view' }>;
}

/**
 * Every folder, so `moveTargetsForMany` can exclude an entry's own descendants.
 *
 * A breadth-first walk rather than a new index method: the interface deliberately has no
 * "give me everything" call, and folders are few. Depth-capped because a corrupted store
 * with a parent cycle must not hang the page — `visited` already prevents revisiting, and
 * the cap is the second belt.
 */
async function collectFolders(index: FileIndex, maxDepth = 32): Promise<IndexEntry[]> {
    const out: IndexEntry[] = [];
    const visited = new Set<string>();
    let frontier: Array<string | null> = [null];
    for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth++) {
        const next: Array<string | null> = [];
        for (const parentId of frontier) {
            for (const row of await index.list(parentId)) {
                if (row.kind !== 'folder' || visited.has(row.id)) continue;
                visited.add(row.id);
                out.push(row);
                next.push(row.id);
            }
        }
        frontier = next;
    }
    return out;
}

/**
 * List or grid, remembered per browser.
 *
 * A view preference is not data: if the stored value is missing or unreadable the
 * drive opens as a list, which is the layout that shows every column. Nothing here
 * can fail a load.
 */
type ViewMode = 'list' | 'grid';
const VIEW_STORAGE_KEY = 'hcloud:files-view';
const STARRED_STORAGE_KEY = 'hcloud-starred-v1';
const DENSITY_STORAGE_KEY = 'hcloud-density-v1';
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'hcloud:sidebar-collapsed-v1';
const AUTO_SYNC_STORAGE_KEY = 'hcloud:auto-sync-v1';
const NO_SNAPSHOT_DISMISSED_KEY = 'hcloud-dismissed-no-snapshot-v1';
/** Background re-read cadence while auto-sync is on. */
const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000;

/** Starred ids are local-only (there is no starred flag in the index): a JSON
    array in this browser. Anything unparseable is treated as "nothing starred"
    rather than failing the page. */
function readStarredSet(): ReadonlySet<string> {
    try {
        const raw = window.localStorage.getItem(STARRED_STORAGE_KEY);
        if (!raw) return new Set();
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    } catch {
        return new Set();
    }
}

type NavView = 'home' | 'starred' | 'shared' | 'files' | 'account';

function readViewMode(): ViewMode {
    try {
        return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'list';
    } catch {
        return 'list';
    }
}

/* The Kind column reads displayKind (filesView): a PDF is "PDF" and a .txt
   is "Text", not the generic "File" thumbKind's five buckets would give.
   The ranking for sort-by-kind still lives in filesView's KIND_RANK. */

/** A sortable column header. The ordering itself is `nextSort`/`selectView`'s job. */
function SortHeader({
    label,
    sortKey,
    sort,
    onSort,
    className = '',
}: {
    label: string;
    sortKey: SortKey;
    sort: SortState;
    onSort: (key: SortKey) => void;
    className?: string;
}) {
    const active = sort.key === sortKey;
    return (
        <button
            type="button"
            onClick={() => onSort(sortKey)}
            className={`hc-sort ${className} ${active ? 'is-active' : ''}`}
            aria-label={`Sort by ${label}${active ? `, ${sort.dir === 'asc' ? 'ascending' : 'descending'}` : ''}`}
            title={`Sort by ${label}`}
        >
            <span>{label}</span>
            {active && (sort.dir === 'asc' ? <ChevronUp size={11} aria-hidden /> : <ChevronDown size={11} aria-hidden />)}
        </button>
    );
}

export default function FilesPage() {
    /**
     * The route the page loaded with, parsed once from the URL (driveRoutes).
     * Every navigation state below is seeded from it, so a cold deep link
     * renders the right view on the very first paint — never Home first.
     * `routeFromLocation` falls back to Home for unknown or malformed URLs,
     * and still honours the legacy `?folder=` query.
     */
    const [initialRoute] = useState<DriveRoute>(() =>
        typeof window === 'undefined' ? HOME_ROUTE : routeFromLocation(window.location.pathname, window.location.search)
    );
    /**
     * The folder shown, seeded FROM the route so a reload stays put.
     *
     * 🔴 IT WAS PLAIN STATE, AND THAT BROKE TWO THINGS. Refreshing inside a folder dropped
     * the user at the root, and browser Back did nothing because nothing had been pushed.
     * State changes flow through the URL-sync effect below, so history and
     * state cannot disagree.
     */
    const [parentId, setParentIdRaw] = useState<string | null>(() => stateFromRoute(initialRoute).parentId);
    const [entries, setEntries] = useState<IndexEntry[]>([]);
    /** Live name filter for the current listing; '' means no filtering. Decided in filesView. */
    const [query, setQuery] = useState('');
    /** List or grid. The preference is remembered, the ordering decision is not made here. */
    const [viewMode, setViewMode] = useState<ViewMode>(readViewMode);
    /* Row density (research Top 10 #5): Comfortable 56px is the default;
       Compact 44px is a stored preference. Touch always stays 56px — the CSS
       enforces that, so a compact preference can never shrink a phone row. */
    const [density, setDensity] = useState<Density>(() => {
        try {
            return window.localStorage.getItem(DENSITY_STORAGE_KEY) === 'compact' ? 'compact' : 'comfortable';
        } catch {
            return 'comfortable';
        }
    });
    useEffect(() => {
        try {
            window.localStorage.setItem(DENSITY_STORAGE_KEY, density);
        } catch {
            /* a refused write loses the preference, never the page */
        }
    }, [density]);
    /* Collapsible sidebar (Track C item 8): Drive-style icon rail, remembered
       like density and starred — a refused write loses the preference,
       never the page. */
    const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
        try {
            return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'collapsed';
        } catch {
            return false;
        }
    });
    useEffect(() => {
        try {
            window.localStorage.setItem(
                SIDEBAR_COLLAPSED_STORAGE_KEY,
                sidebarCollapsed ? 'collapsed' : 'expanded'
            );
        } catch {
            /* a refused write loses the preference, never the page */
        }
    }, [sidebarCollapsed]);
    /* Auto-sync (Track C item 5): on by default — the drive re-reads the
       channel on its own, so sync never depends on repeated clicks. */
    const [autoSync, setAutoSync] = useState<boolean>(() => {
        try {
            return window.localStorage.getItem(AUTO_SYNC_STORAGE_KEY) !== 'off';
        } catch {
            return true;
        }
    });
    useEffect(() => {
        try {
            window.localStorage.setItem(AUTO_SYNC_STORAGE_KEY, autoSync ? 'on' : 'off');
        } catch {
            /* a refused write loses the preference, never the page */
        }
    }, [autoSync]);
    /* Batch 4I integration (item 1): the theme lives in the provider above
       the app, so the page reads it here and hands it to SettingsDialog
       controlled — a theme picked in Settings then applies at once, not on
       the next load. FilesPage only ever renders under ThemeProvider
       (App.tsx), so useTheme cannot throw here. */
    const { theme, setTheme } = useTheme();
    /** Which column orders the list, and in which direction. Decided by nextSort/selectView. */
    const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
    const searchRef = useRef<HTMLInputElement | null>(null);
    /** Transient confirmations, separate from the undo bar for reversible work. */
    const [toasts, setToasts] = useState<ToastItem[]>([]);
    const toastSeq = useRef(0);
    const [crumbs, setCrumbs] = useState<IndexEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [failure, setFailure] = useState<StageFailure | null>(null);
    const indexRef = useRef<FileIndex | null>(null);

    const [viewing, setViewing] = useState<Viewing | null>(null);
    const [refused, setRefused] = useState<Extract<ClickPlan, { kind: 'blocked' }> | null>(null);
    const [notReady, setNotReady] = useState<Extract<ClickPlan, { kind: 'not-ready' }> | null>(null);
    const [controllerScript, setControllerScript] = useState<string | null>(null);
    /**
     * Desktop arm of the stream gate (Phase 3 recheck, 29 Nov 2026,
     * finding 1): true once the Rust chunk provider is installed in the
     * Tauri shell. The shell never registers a Service Worker, so the
     * gate would refuse every click without this. Set in the mount
     * effect below, next to installDesktopRangeProvider.
     */
    const [seamReady, setSeamReady] = useState(false);
    /**
     * Desktop folder sync (Windows sync track, 29 Nov 2026): the driver
     * state the Account page's Folder sync card renders, and the open
     * conflicts it offers for resolution. Null until the driver reports
     * in the Tauri shell; always null in a plain browser. The driver
     * itself lives in a ref — it is started once in the mount effect
     * below, next to installDesktopRangeProvider.
     */
    const [desktopSyncState, setDesktopSyncState] = useState<DesktopSyncState | null>(null);
    const [desktopSyncConflicts, setDesktopSyncConflicts] = useState<SyncConflict[]>([]);
    const desktopSyncDriverRef = useRef<DesktopSyncDriver | null>(null);
    /**
     * The one gate construction. Every click, thumbnail, share and
     * download builds the gate here, so the desktop arm cannot be
     * forgotten at one call site and present at the others.
     */
    const buildStreamGate = useCallback(
        () =>
            streamGate({
                workerSupported: supportsMtprotoWorker(),
                serviceWorkerSupported: 'serviceWorker' in navigator,
                controllerScriptUrl: navigator.serviceWorker?.controller?.scriptURL ?? null,
                seamReady,
            }),
        [seamReady]
    );
    // Track D: defined before saveDownload, which lists it as a dep --
    // a useCallback dep array evaluates at render time, so a notify
    // declared below saveDownload would throw a TDZ error on every mount.
    const notify = useCallback((message: string, tone: ToastTone = 'success') => {
        const id = ++toastSeq.current;
        setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    }, []);

    /**
     * Save one file to disk. On the web the Service Worker streams the
     * response to disk as it arrives (a 3.4 GB file never sits in
     * memory). In the Tauri shell a synthetic anchor pointed at
     * hcloud-range:// does NOT download — Chromium's download manager
     * does not handle custom schemes — so the file is fetched in
     * size-verified closed ranges (downloadFullFile, finding 3) and
     * saved through a same-origin blob: URL, which Chromium does
     * handle. No download hook, plugin, or fs/shell/dialog capability
     * grant is needed for the blob route (finding 4).
     */
    const saveDownload = useCallback(async (entry: IndexEntry, downloadUrl: string, fileName: string) => {
        if (isTauriShell()) {
            const blob = await downloadViaWorkingPath(
                {
                    id: entry.manifest?.id ?? entry.id,
                    name: fileName,
                    size: entry.size,
                    mimeType: entry.mimeType,
                },
                entry.size
            );
            saveBlobToDownloads(blob, fileName);
            return;
        }
        if (typeof window !== 'undefined' && 'Capacitor' in window) {
            // Track D: an Android WebView without a DownloadListener silently
            // drops <a download> clicks -- MainActivity is a bare
            // BridgeActivity and Capacitor ships no listener -- so the anchor
            // below is a dead button on a phone. Stream the bytes through
            // the page instead (fetch reaches the Service Worker) and append
            // them to the public Documents folder in 1 MiB chunks
            // (nativeDownload.ts). A failure is reported, never silent.
            const { downloadFileToDevice } = await import('@/lib/nativeDownload');
            const result = await downloadFileToDevice({ fileName, url: downloadUrl });
            if (result.status === 'saved') {
                notify(`Saved to Documents/${result.path}`);
                return;
            }
            setOpenError(`That could not be downloaded: ${result.error}`);
            return;
        }
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }, [notify]);
    const [opening, setOpening] = useState<string | null>(null);
    const [mediaFailure, setMediaFailure] = useState<ClassifiedFailure | null>(null);
    /**
     * R7 fallback: when the media element's own request cannot be served (iOS
     * WebKit bypasses the SW for media-element requests), the whole file is
     * fetched through the bridge into a Blob and the player is pointed at the
     * blob: URL, which makes no network request. Null means "use the stream URL".
     */
    const [memorySrc, setMemorySrc] = useState<string | null>(null);
    const [memoryBusy, setMemoryBusy] = useState(false);
    const [playbackNote, setPlaybackNote] = useState<string | null>(null);
    const [playbackDownloadOnly, setPlaybackDownloadOnly] = useState(false);
    const progressiveCancelRef = useRef<(() => void) | null>(null);
    const [textPreview, setTextPreview] = useState<{ text: string; truncated: boolean } | null>(null);
    const [openError, setOpenError] = useState<string | null>(null);
    const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

    /* ── Task 2b state. Every decision below comes from filesView.ts. ── */
    const [totals, setTotals] = useState<IndexTotals | null>(null);
    const [showTrash, setShowTrash] = useState(() => stateFromRoute(initialRoute).showTrash);
    /* Drive-order navigation (P3): Home is the default view; Starred and
       Shared are filtered views over the whole account, Files is the folder
       browser. Trash stays a mode of Files, reached from the sidebar and the
       page-head button — not from the mobile bottom nav — but the address
       bar names it /trash (driveRoutes), so a reload stays in Trash. */
    const [navView, setNavView] = useState<NavView>(() => stateFromRoute(initialRoute).navView);
    /** The file the URL says is open (`?open=`), if any. Cleared when the
        viewer closes or the user navigates away; the open effect below
        turns it into a viewer once the listing holds the entry. */
    const [routeOpenId, setRouteOpenId] = useState<string | null>(() => initialRoute.openId);
    const [starred, setStarred] = useState<ReadonlySet<string>>(readStarredSet);
    const [allEntries, setAllEntries] = useState<IndexEntry[]>([]);
    const [allLoading, setAllLoading] = useState(false);
    const [sharedShares, setSharedShares] = useState<ShareRecord[]>([]);
    const [showSettings, setShowSettings] = useState(false);
    /*
     * First-run onboarding (29 Nov 2026): the welcome + Get-started
     * checklist on Home. The flag is read once (lazy initialiser); the
     * eligibility is sticky — decided once when the drive's totals settle
     * (see the effect by `totalsUnconfirmed`), never revoked afterwards,
     * so the checklist survives the first upload. `pinSet` is the IndexedDB
     * lock record, re-checked when Settings closes (the user may have set
     * a PIN there); the check is worker-free, unlike `getLockStatus`.
     */
    const [onboardingFlag, setOnboardingFlag] = useState<OnboardingFlag>(() => readOnboardingFlag());
    const [onboardingEligible, setOnboardingEligible] = useState(false);
    const [pinSet, setPinSet] = useState(false);
    const [pinRefreshKey, setPinRefreshKey] = useState(0);
    const [cmdkOpen, setCmdkOpen] = useState(false);
    /* Details pane (P5): the entry being inspected, and its shares.
       shares === null means the share list could not be loaded — the pane
       says so rather than claiming there are none. */
    const [detailsEntry, setDetailsEntry] = useState<IndexEntry | null>(null);
    const [detailsShares, setDetailsShares] = useState<ShareRecord[] | null>(null);
    const [signingOut, setSigningOut] = useState(false);
    const [trashRows, setTrashRows] = useState<IndexEntry[]>([]);

    /**
     * Batch 4H — optimistic vanish (his spec). Confirming a trash or a
     * delete-forever must move the file AT ONCE with a vanish animation,
     * not after the 7/10 s undo window: `vanishing` holds the rows mid-
     * animation (still rendered, with .hc-vanishing), `hiddenIds` holds the
     * ones already gone from every view until a fresh load re-reads the
     * mirror. Undo clears both, so the rows come straight back.
     */
    const VANISH_MS = 300;
    // Counts loads: hideNow's timer must not re-hide a row after a load has
    // already refreshed the lists (see below).
    const loadGen = useRef(0);
    const [vanishing, setVanishing] = useState<ReadonlyMap<string, IndexEntry>>(new Map());
    const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
    const vanishingIds = useMemo(() => new Set(vanishing.keys()), [vanishing]);

    const hideNow = useCallback((rows: readonly IndexEntry[]) => {
        if (rows.length === 0) return;
        const ids = rows.map((r) => r.id);
        const gen = loadGen.current;
        setVanishing((prev) => {
            const next = new Map(prev);
            for (const row of rows) next.set(row.id, row);
            return next;
        });
        window.setTimeout(() => {
            setVanishing((prev) => {
                if (!ids.some((id) => prev.has(id))) return prev;
                const next = new Map(prev);
                for (const id of ids) next.delete(id);
                return next;
            });
            // Only hide from stale snapshots: if a load has already refreshed
            // the lists since the confirm, the fresh data governs — re-hiding
            // here would hide a trashed folder from the Trash list itself,
            // where the fresh load just (correctly) put it.
            if (loadGen.current === gen) {
                setHiddenIds((prev) => {
                    const next = new Set(prev);
                    for (const id of ids) next.add(id);
                    return next;
                });
            }
        }, VANISH_MS);
    }, []);

    const unhide = useCallback((ids: readonly string[]) => {
        if (ids.length === 0) return;
        setVanishing((prev) => {
            if (!ids.some((id) => prev.has(id))) return prev;
            const next = new Map(prev);
            for (const id of ids) next.delete(id);
            return next;
        });
        setHiddenIds((prev) => {
            if (!ids.some((id) => prev.has(id))) return prev;
            const next = new Set(prev);
            for (const id of ids) next.delete(id);
            return next;
        });
    }, []);

    /**
     * Rows mid-vanish stay rendered (with the vanish class) until the
     * animation finishes, even though fresh data already excludes them.
     * `withLiveGhosts` is for the file list, Recents and Starred/Shared
     * (snapshots taken before the trash, so trashedAt is null);
     * `withTrashGhosts` is for the Trash list (snapshots already trashed).
     * `folder` scopes the ghosts to one listing; omit it for whole-account
     * views.
     */
    const withLiveGhosts = useCallback(
        (rows: readonly IndexEntry[], folder?: string | null): IndexEntry[] => {
            const out = rows.filter((e) => !hiddenIds.has(e.id));
            for (const ghost of vanishing.values()) {
                if (ghost.trashedAt !== null || hiddenIds.has(ghost.id)) continue;
                if (folder !== undefined && ghost.parentId !== folder) continue;
                if (out.some((e) => e.id === ghost.id)) continue;
                out.push(ghost);
            }
            return out;
        },
        [hiddenIds, vanishing]
    );
    const withTrashGhosts = useCallback(
        (rows: readonly IndexEntry[]): IndexEntry[] => {
            const out = rows.filter((e) => !hiddenIds.has(e.id));
            for (const ghost of vanishing.values()) {
                if (ghost.trashedAt === null || hiddenIds.has(ghost.id)) continue;
                if (out.some((e) => e.id === ghost.id)) continue;
                out.push(ghost);
            }
            return out;
        },
        [hiddenIds, vanishing]
    );
    const [folders, setFolders] = useState<IndexEntry[]>([]);
    const [renaming, setRenaming] = useState<{ entry: IndexEntry; value: string } | null>(null);
    const [moving, setMoving] = useState<{ entries: IndexEntry[]; targets: MoveTarget[] } | null>(null);
    const [confirming, setConfirming] = useState<{ entries: IndexEntry[]; plan: TrashPlan } | null>(null);
    const [pending, setPending] = useState<{ op: PendingOp; label: string; deadlineMs: number } | null>(null);
    /**
     * Clock for the undo countdown. The bar promises a number of seconds, so it
     * shows the number counting down — a static label was a claim with no
     * evidence. The interval runs only while an op is pending.
     */
    const [nowMs, setNowMs] = useState(() => Date.now());
    useEffect(() => {
        if (!pending) return;
        // Set at once: the state seeded at mount would otherwise read stale on
        // the first render after the op starts.
        setNowMs(Date.now());
        const id = window.setInterval(() => setNowMs(Date.now()), 250);
        return () => window.clearInterval(id);
    }, [pending]);
    /** Seconds left in the undo window, never above the window the op was given. */
    const undoSecondsLeft = pending
        ? Math.max(
              0,
              Math.min(
                  Math.ceil((pending.deadlineMs - nowMs) / 1000),
                  Math.round(UNDO_WINDOW_MS[pending.op.kind] / 1000),
              ),
          )
        : 0;
    /** Whether the "no snapshot" banner was dismissed on this device. */
    const [snapshotBannerDismissed, setSnapshotBannerDismissed] = useState<boolean>(() => {
        try {
            return window.localStorage.getItem(NO_SNAPSHOT_DISMISSED_KEY) === '1';
        } catch {
            return false;
        }
    });
    const dismissSnapshotBanner = useCallback(() => {
        setSnapshotBannerDismissed(true);
        try {
            window.localStorage.setItem(NO_SNAPSHOT_DISMISSED_KEY, '1');
        } catch {
            /* a refused write loses the dismiss, never the page */
        }
    }, []);
    const [manageError, setManageError] = useState<string | null>(null);
    const [idx, setIdx] = useState<TelegramIndexStatus | null>(null);
    /** True while an explicit "Sync now" re-read of the channel is running. */
    const [syncing, setSyncing] = useState(false);
    const [creatingFolder, setCreatingFolder] = useState(false);
    const [folderName, setFolderName] = useState('');

    /* ── Upload state. Every decision below comes from uploadView.ts. ── */
    const [uploads, setUploads] = useState<UploadState[]>([]);
    /** Transfer manager (P4): queue sort, pause, and the FAB sheet. */
    const [queueSort, setQueueSort] = useState<QueueSortKey>('status');
    const [queuePaused, setQueuePaused] = useState(false);
    const [fabSheetOpen, setFabSheetOpen] = useState(false);
    const [checksumNoticeDismissed, setChecksumNoticeDismissed] = useState(false);
    /** Ids the user cancelled while queued: the chained runOne becomes a no-op. */
    const cancelledUploadIds = useRef(new Set<string>());
    const queuePausedRef = useRef(false);
    queuePausedRef.current = queuePaused;
    /** Resolvers for runOne steps waiting on Resume. */
    const pauseWaiters = useRef<Array<() => void>>([]);
    /**
     * Per-file controls for running uploads, keyed by uploadFileKey(file):
     * the AbortController the transport watches, and the PauseGate the
     * transport waits on between blocks. A row's Cancel aborts the
     * controller; a row's Pause holds the gate. Deleted when runOne ends.
     */
    const uploadControls = useRef(new Map<string, { abort: AbortController; gate: PauseGateHandle }>());
    const [dragging, setDragging] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    /** Offer to sync the folder that was just uploaded (desktop only: the
     * driver only starts in the shell, so `desktopSyncDriverRef` is null
     * on the web and no offer is ever set there). */
    const [syncOffer, setSyncOffer] = useState<{ folderName: string; remoteFolderId: string } | null>(
        null
    );
    const [syncOfferBusy, setSyncOfferBusy] = useState(false);
    /** Technical line, off by default — the calm line is what a person reads. */
    const [showDetails, setShowDetails] = useState(false);
    /** Upload tray collapsed to its head row, so a full batch stops owning the corner. */
    const [trayMin, setTrayMin] = useState(false);

    /* Confirm before closing the tab while uploads are in flight (Drive
       confirm-on-close). The browser shows its own wording; this only stops
       the tab closing silently mid-upload. */
    const uploadsActive = uploads.some((u) => u.kind === 'running' || u.kind === 'queued' || u.kind === 'paused');
    useEffect(() => {
        if (!uploadsActive) return;
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [uploadsActive]);

    /* ── Selection. Decisions in filesView.ts. ── */
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [anchorId, setAnchorId] = useState<string | null>(null);
    const [dropTarget, setDropTarget] = useState<string | null>(null);
    const [purging, setPurging] = useState<{ entries: IndexEntry[]; plan: ReturnType<typeof purgePlan> } | null>(null);

    // Batch 4H: Escape closes a confirm dialog, wherever focus is. The
    // dialogs are portalled to document.body, so a key handler on the dialog
    // itself would miss keys pressed while focus sits on the row behind it.
    useEffect(() => {
        if (!confirming && !purging) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setConfirming(null);
                setPurging(null);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [confirming, purging]);

    // Track D: Escape closes the FAB "Add" sheet too. It is a role="dialog"
    // like the confirms above, so the Android back button (delivered as a
    // synthetic Escape by nativeShell.ts) otherwise did nothing while it
    // was open.
    useEffect(() => {
        if (!fabSheetOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setFabSheetOpen(false);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [fabSheetOpen]);
    const pickRef = useRef<HTMLInputElement | null>(null);
    const folderPickRef = useRef<HTMLInputElement | null>(null);
    /*
     * First-run onboarding (29 Nov 2026): the one upload trigger.
     * The onboarding card's Upload CTA and its share fallback call
     * this, never the hidden input directly — Track C (4) pins
     * exactly five direct picker clicks in this file (sidebar, page
     * head, empty state, FAB sheet, and this trigger), and every
     * entry point must still land on the one picker.
     */
    const triggerUpload = useCallback(() => pickRef.current?.click(), []);
    const resumeRef = useRef<HTMLInputElement | null>(null);
    const resumeTarget = useRef<IndexEntry | null>(null);
    /** One upload at a time (MAX_CONCURRENT_UPLOADS), so the queue is a promise chain. */
    const uploadChain = useRef<Promise<void>>(Promise.resolve());

    /**
     * Enter a folder. Sets state only — the URL-sync effect below owns the
     * address bar, so a folder change, a view change and a viewer open/close
     * can never push competing URLs. Leaving a folder also drops any open
     * file: the viewer belongs to the folder it opened from.
     */
    const navigate = useCallback((folder: string | null) => {
        setNavView('files');
        setShowTrash(false);
        setParentIdRaw(folder);
        setSelected(new Set());
        setAnchorId(null);
        setRouteOpenId(null);
    }, []);

    /**
     * Browser Back and Forward.
     *
     * Reads the URL rather than the history state object, because a state object is absent
     * on the first entry and on any URL the user typed or bookmarked. The
     * whole route is restored — view, folder and open file — not just the
     * folder: before this, Back inside Files changed the folder while the
     * view stayed put, and Back out of a view did nothing at all.
     */
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onPop = () => {
            const route = routeFromLocation(window.location.pathname, window.location.search);
            const next = stateFromRoute(route);
            setNavView(next.navView);
            setShowTrash(next.showTrash);
            setParentIdRaw(next.parentId);
            setSelected(new Set());
            setRouteOpenId(route.openId);
            if (!route.openId) setViewing(null);
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    /**
     * Canonicalise the loaded URL once, without adding a history entry: a
     * legacy `?folder=` link becomes `/files/<id>`, `/home` becomes the bare
     * base, and an unknown path becomes Home. The first paint already shows
     * the parsed route (state was seeded from it), so this only rewrites the
     * bar — the user never sees a wrong view first.
     */
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const canonical = urlForRoute(routeFromLocation(window.location.pathname, window.location.search));
        const current = `${window.location.pathname}${window.location.search}`;
        if (canonical !== current) window.history.replaceState(null, '', canonical);
    }, []);

    /**
     * Keep the address bar in sync on EVERY navigation: sidebar, bottom
     * nav, folder open, file open, Trash toggle, Account. One effect owns
     * the bar so the call sites stay plain setState — nothing else pushes.
     *
     * A new view or folder pushes a history entry, so Back returns there.
     * Opening a file pushes too, so Back closes the viewer. Closing the
     * viewer only drops `?open=`: that replaces, so Back from a closed
     * viewer goes to the previous view instead of re-opening the file.
     */
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const target = urlForRoute(
            routeFromState({
                navView,
                showTrash,
                parentId,
                openId: viewing?.entry.id ?? routeOpenId,
            })
        );
        const current = `${window.location.pathname}${window.location.search}`;
        if (target === current) return;
        if (target.split('?')[0] === window.location.pathname && !viewing) {
            window.history.replaceState(null, '', target);
        } else {
            window.history.pushState(null, '', target);
        }
    }, [navView, showTrash, parentId, viewing, routeOpenId]);

    /** Remember the chosen view; a refused write (private mode) changes nothing. */
    useEffect(() => {
        try {
            window.localStorage.setItem(VIEW_STORAGE_KEY, viewMode);
        } catch {
            /* preference only — the page still works for this session */
        }
    }, [viewMode]);

    useEffect(() => {
        try {
            window.localStorage.setItem(STARRED_STORAGE_KEY, JSON.stringify([...starred]));
        } catch {
            /* a refused write loses stars on reload, never the page */
        }
    }, [starred]);

    /* Home/Starred/Shared need the whole account, not the current folder:
       listAll() once per view switch. Shared also reads every file's share
       list (files only — folders cannot be shared from the preview). */
    useEffect(() => {
        if (showTrash || (navView === 'files' && !cmdkOpen)) return;
        let cancelled = false;
        setAllLoading(true);
        (async () => {
            try {
                const index = indexRef.current ?? (await getFileIndex());
                indexRef.current = index;
                const all = await index.listAll();
                if (cancelled) return;
                setAllEntries(all);
                const ids = new Set(all.map((e) => e.id));
                setStarred((prev) => new Set([...prev].filter((id) => ids.has(id))));
                if (navView === 'shared') {
                    const files = all.filter((e) => e.kind !== 'folder');
                    const lists = await Promise.all(
                        files.map((f) => index.listShares(f.id).catch(() => [] as ShareRecord[]))
                    );
                    if (!cancelled) setSharedShares(lists.flat());
                }
            } catch {
                if (!cancelled) {
                    setAllEntries([]);
                    setSharedShares([]);
                }
            } finally {
                if (!cancelled) setAllLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [navView, showTrash, cmdkOpen]);

    /**
     * A transient confirmation, capped at four so a burst cannot cover the drive.
     * Errors and explanations leave on their own; the undo bar stays for the things
     * that can actually be taken back.
     */
    const dismissToast = useCallback((id: number) => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, []);

    /** Clicking a column: the ordering choice is `nextSort`'s, not the page's. */
    const changeSort = useCallback((key: SortKey) => {
        setSort((current) => nextSort(current, key));
    }, []);

    /**
     * Load the current folder.
     *
     * Each stage is caught separately so the error names which one failed. `open()` is
     * attempted once per page: after it has succeeded, a later listing failure is a
     * listing failure and not a re-open problem.
     */
    const load = useCallback(async (folder: string | null) => {
        let index = indexRef.current;
        if (!index) {
            try {
                index = await getFileIndex();
                indexRef.current = index;
            } catch (err) {
                setFailure({ stage: 'index-open', message: describe(err) });
                setLoading(false);
                return;
            }
        }

        // List and path are independent reads of the same mirror: run them
        // together rather than stacking two IndexedDB walks behind the channel
        // sync (Track A — the local reads must not queue behind each other).
        const [rowsResult, pathResult] = await Promise.allSettled([
            index.list(folder),
            index.path(folder),
        ]);
        if (rowsResult.status === 'rejected') {
            setFailure({ stage: 'index-list', message: describe(rowsResult.reason) });
            setLoading(false);
            return;
        }
        if (pathResult.status === 'rejected') {
            // A cycle in the folder chain surfaces here. Different failure, different
            // fix, so it is never reported as a listing error.
            setFailure({ stage: 'index-path', message: describe(pathResult.reason) });
            setLoading(false);
            return;
        }
        const rows = rowsResult.value;
        const path = pathResult.value;

        setEntries(rows);
        setCrumbs(path);
        setFailure(null);
        setLoading(false);

        // Totals, trash and the folder tree are decorations on the same load: a failure
        // in any of them must not blank the file list, so none of them touches `failure`.
        // They are independent reads, so they run together rather than stacked
        // (Track A — same reason as the list/path pair above).
        const [totalsResult, trashResult, foldersResult, allResult] = await Promise.allSettled([
            index.totals(),
            index.listTrash(),
            collectFolders(index),
            index.listAll(),
        ]);
        if (totalsResult.status === 'fulfilled') setTotals(totalsResult.value);
        else setManageError(`Storage totals could not be read: ${describe(totalsResult.reason)}`);
        if (trashResult.status === 'fulfilled') setTrashRows(trashResult.value);
        /* a rejected trash read reports its own emptiness; a failure here is not the list's */
        if (foldersResult.status === 'fulfilled') setFolders(foldersResult.value);
        else setManageError(`The folder list could not be read, so Move is unavailable: ${describe(foldersResult.reason)}`);
        // Batch 4G: Recents, Starred, Shared and the Command Palette all draw
        // from allEntries, and load() is the one refresh path every mutation
        // ends on — but it never refreshed allEntries, so a trashed file stayed
        // visible on Home with "Move to Trash" still offered and every trash
        // click looked dead. listAll() excludes trashed entries, so the refresh
        // also drops them from Recents without a second filter.
        if (allResult.status === 'fulfilled') setAllEntries(allResult.value);
        else setManageError(`The whole-account list could not be read, so Recents, Starred and Shared may be out of date: ${describe(allResult.reason)}`);
        // Where the index lives, read after every load so the pending count reflects the
        // mutation that just happened rather than the one before it.
        const status = indexStatus();
        setIdx(status);
        // Cache-first (Track A): while the background channel sync is still running,
        // the Sync button reads "Syncing…" — the cached list above is labelled by
        // it, not presented as confirmed by the channel.
        setSyncing(status?.syncing ?? false);
        // Batch 4H: a fresh load is authoritative — the hidden set is only a
        // guard for stale snapshots, so it resets here, and the generation
        // bump tells in-flight vanish timers not to re-hide. (The vanish map
        // itself is owned by its timer, not by load.)
        loadGen.current += 1;
        setHiddenIds(new Set());
    }, []);

    /**
     * Explicit cross-device sync: re-read the index from the channel (after flushing
     * owed ops), then reload the listing and the status line. The report is logged,
     * and a refusal (empty channel vs populated device) surfaces as the status error
     * rather than silently replacing anything.
     */
    const resyncNow = useCallback(async (quiet = false) => {
        setSyncing(true);
        try {
            await resyncIndexFromChannel();
            await load(parentId);
        } catch (err) {
            // A quiet (background) failure shows in the Account status,
            // never as a toast every few minutes.
            if (!quiet) setManageError(`Sync failed: ${describe(err)}`);
        } finally {
            setSyncing(false);
            setIdx(indexStatus());
        }
    }, [load, parentId]);

    /**
     * Auto-sync (Track C item 5): with the preference on, the drive re-reads
     * the channel when the tab becomes visible and every 5 minutes while it
     * is open, so sync keeps working without repeated clicks. The re-read is
     * quiet (see resyncNow) and only runs while the tab is visible. Off
     * means manual Sync now only — and never loses access to anything:
     * the index and the files both live in the channel, not in this tab.
     */
    const resyncRef = useRef(resyncNow);
    resyncRef.current = resyncNow;
    useEffect(() => {
        if (!autoSync) return;
        const onVisible = () => {
            if (document.visibilityState === 'visible') void resyncRef.current(true);
        };
        document.addEventListener('visibilitychange', onVisible);
        const timer = setInterval(() => {
            if (document.visibilityState === 'visible') void resyncRef.current(true);
        }, AUTO_SYNC_INTERVAL_MS);
        return () => {
            document.removeEventListener('visibilitychange', onVisible);
            clearInterval(timer);
        };
    }, [autoSync]);

    /**
     * Pause only ever holds the NEXT file: a running upload finishes, then the
     * chain waits here until Resume. Cancelling a queued file removes its row
     * AND marks its id, so the chained step becomes a no-op when its turn comes.
     * The optional signal is the run's own AbortController: cancelling while
     * the queue is paused rejects here instead of waiting for Resume.
     */
    const waitForResume = useCallback(async (signal?: AbortSignal) => {
        while (queuePausedRef.current) {
            if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
            await new Promise<void>((resolve, reject) => {
                const waiter = () => {
                    signal?.removeEventListener('abort', onAbort);
                    resolve();
                };
                const onAbort = () => {
                    const i = pauseWaiters.current.indexOf(waiter);
                    if (i >= 0) pauseWaiters.current.splice(i, 1);
                    reject(new DOMException('The operation was aborted.', 'AbortError'));
                };
                signal?.addEventListener('abort', onAbort, { once: true });
                pauseWaiters.current.push(waiter);
            });
        }
    }, []);
    const resumeQueue = useCallback(() => {
        setQueuePaused(false);
        pauseWaiters.current.splice(0).forEach((resolve) => resolve());
    }, []);
    const cancelQueued = useCallback((id: string) => {
        cancelledUploadIds.current.add(id);
        setUploads((prev) => cancelQueuedUpload(prev, id));
    }, []);
    /**
     * Cancel any row — queued, paused, or running. A queued or paused row
     * drops from the list at once; a running row's transport is aborted (its
     * bytes stop) and runOne removes the row when the abort lands. The gate
     * is resumed first so a paused transport is not left waiting behind it.
     */
    const cancelUpload = useCallback((id: string) => {
        const controls = uploadControls.current.get(id);
        if (controls) {
            controls.gate.resume();
            controls.abort.abort();
        }
        cancelledUploadIds.current.add(id);
        setUploads((prev) => cancelUploadRow(prev, id));
    }, []);
    /** Hold a running row's gate and show it paused; the transport finishes its in-flight block, then waits. */
    const pauseUploadRow = useCallback((id: string) => {
        uploadControls.current.get(id)?.gate.pause();
        setUploads((prev) =>
            prev.map((u) => (u.kind === 'running' && u.id === id ? { ...u, kind: 'paused' } : u))
        );
    }, []);
    /** Release a paused row's gate; the transport picks up at the next block and its reports flip the row back to running. */
    const resumeUploadRow = useCallback((id: string) => {
        const controls = uploadControls.current.get(id);
        if (controls) {
            controls.gate.resume();
            return;
        }
        // No live transport (paused before its turn): back to queued.
        setUploads((prev) =>
            prev.map((u) => (u.kind === 'paused' && u.id === id ? { kind: 'queued', name: u.name, size: u.size, id: u.id } : u))
        );
    }, []);

    /**
     * Run one upload, start to finish.
     *
     * 🔴 IT WRITES THROUGH THE INDEX, NOT AROUND IT. `index.putFile` is what appends the
     * `addFile` op to the storage channel, through the same transport as `createFolder` and
     * `move`. An upload that called `putManifest` alone would land in IndexedDB only, and a
     * site-data clear would lose it exactly as §27 lost the folder tree.
     *
     * `putFile` is called TWICE and that is deliberate:
     *
     *   • once as soon as the manifest exists, so the file appears in the folder
     *     immediately and its existence is durable even if the upload never finishes;
     *   • once at the end with the complete manifest, which is the one carrying
     *     `contentRoot` and every block digest.
     *
     * The saves in between go to IndexedDB only. Posting an oplog message every 16
     * acknowledged parts would put hundreds of messages in the channel for one large file —
     * precisely the rate §25.4's batching exists to stay under.
     */
    const runOne = useCallback(
        async (planned: PlannedUpload, resuming: FileManifest | null) => {
            const { file, parentId: dest } = planned;
            // Folder uploads label rows by relative path; plain picks by file name.
            const label = planned.label ?? file.name;
            // Cancelled while queued: the row is already gone; do no work.
            if (cancelledUploadIds.current.has(uploadFileKey(file))) return;
            // Per-file controls for this run, live until it ends: Cancel aborts
            // the transport, Pause holds the gate between blocks.
            const controls = { abort: new AbortController(), gate: createPauseGate() };
            uploadControls.current.set(uploadFileKey(file), controls);
            /** The row this run owns — by stable id when it has one, by label otherwise. */
            const dropRow = () =>
                setUploads((prev) =>
                    prev.filter((u) => (u.id ? u.id !== uploadFileKey(file) : u.name !== label))
                );
            try {
                await waitForResume(controls.abort.signal);
            } catch (err) {
                if (isAbortError(err)) {
                    uploadControls.current.delete(uploadFileKey(file));
                    dropRow();
                    await load(parentId);
                    return;
                }
                throw err;
            }
            if (cancelledUploadIds.current.has(uploadFileKey(file))) {
                uploadControls.current.delete(uploadFileKey(file));
                return;
            }
            const setRow = (s: UploadState) =>
                setUploads((prev) => {
                    const i = prev.findIndex((p) => p.name === label);
                    const next = [...prev];
                    if (i >= 0) next[i] = s;
                    else next.push(s);
                    return next;
                });

            const index = indexRef.current ?? (await getFileIndex());
            indexRef.current = index;
            let announced = false;

            /** Persist during the upload; announce the entry the first time only. */
            const save = async (m: FileManifest) => {
                if (!announced) {
                    announced = true;
                    await index.putFile(m, dest);
                    await load(parentId);
                } else {
                    await putManifest(m);
                }
            };

            try {
                const { getMtprotoClient } = await import('@/lib/mtprotoPort');
                const { resolveStorageChannel } = await import('@/lib/storageChannel');
                const { startUpload, resumeUpload } = await import('@/services/accountStorage');
                const { tg } = await getMtprotoClient();
                const channel = await resolveStorageChannel(tg);

                // 🔴 FOLD, DO NOT RENDER. Raw reports arrive hundreds of times a second and
                // alternate between hashing and sending, which is what made the status
                // thrash. `advanceCalm` turns them into one monotonic number and a label
                // that changes at most once a second.
                let calm = newCalmProgress(Date.now());
                const onPhase = (p: PhaseProgress) => {
                    calm = advanceCalm(calm, p, Date.now());
                    setRow({ kind: 'running', name: label, size: file.size, calm, id: uploadFileKey(file) });
                };
                const say = (line: string) => console.info(`[upload] ${line}`);

                const result = resuming
                    ? await resumeUpload(tg, file, resuming, onPhase, say, save, {
                          signal: controls.abort.signal,
                          pauseGate: controls.gate,
                      })
                    : await startUpload(tg, channel.id, file, onPhase, say, undefined, save, {
                          signal: controls.abort.signal,
                          pauseGate: controls.gate,
                      });

                // The complete manifest — the one with contentRoot — reaches the channel here.
                await index.putFile(result.manifest, dest);
                setRow({
                    kind: 'done',
                    name: label,
                    size: file.size,
                    elapsedMs: result.manifest.uploadMs,
                    verifiable: result.manifest.contentRoot !== '',
                    id: uploadFileKey(file),
                });
                // Phase 2, Track A: a finished upload buzzes in the shell.
                // Dynamic import — the web bundle never loads the plugin —
                // and a missing vibrator never fails the finished upload.
                void import('@/lib/nativeHaptics').then((m) => m.hapticSuccess()).catch(() => {});
                await load(parentId);
                uploadControls.current.delete(uploadFileKey(file));
            } catch (err) {
                if (isAbortError(err)) {
                    // Cancelled by the user: the bytes already stopped, so the
                    // row goes away with no failed state and no retry. The
                    // partial manifest stays resumable (the interrupted
                    // banner shows it); the load below shows it.
                    uploadControls.current.delete(uploadFileKey(file));
                    dropRow();
                    await load(parentId);
                    return;
                }
                await handleSessionRevocation(err);
                setRow({
                    kind: 'failed',
                    name: label,
                    size: file.size,
                    reason: describe(err),
                    durableBytes: resuming?.durableBytes ?? 0,
                    id: uploadFileKey(file),
                    // One click re-runs the same upload (resuming from durable bytes when
                    // there are any) once the channel is reachable again.
                    onRetry: () => {
                        setRow({ kind: 'queued', name: label, size: file.size, id: uploadFileKey(file) });
                        uploadChain.current = uploadChain.current.then(() => runOne(planned, resuming));
                    },
                });
                // Reload anyway: a partial upload leaves a resumable entry worth showing.
                await load(parentId);
                uploadControls.current.delete(uploadFileKey(file));
            }
        },
        [load, parentId, waitForResume]
    );

    /** Queue files behind whatever is already running. */
    const enqueue = useCallback(
        (files: readonly File[]) => {
            setUploadError(null);
            const plan = planUpload(files, parentId);
            for (const r of plan.refused) {
                setUploads((prev) => [
                    ...prev,
                    { kind: 'failed', name: r.name, size: 0, reason: r.reason, durableBytes: 0 },
                ]);
            }
            for (const p of plan.accepted) {
                setUploads((prev) => [
                    ...prev,
                    { kind: 'queued', name: p.label ?? p.file.name, size: p.file.size, id: uploadFileKey(p.file) },
                ]);
                uploadChain.current = uploadChain.current.then(() => runOne(p, null));
            }
        },
        [parentId, runOne]
    );

    /**
     * Whole-folder upload. The picker gives every file a `webkitRelativePath`; the plan
     * (pure, tested) says which folders must exist under the folder being viewed. Each
     * segment chain is resolved to a real folder id HERE, because only this page can
     * call the index — and existing folders are REUSED by name, never duplicated.
     */
    const onFolderPick = useCallback(
        async (files: readonly File[]) => {
            const list = Array.from(files);
            if (list.length === 0) return;
            setUploadError(null);
            const plan = planFolderUpload(list);
            for (const r of plan.refused) {
                setUploads((prev) => [
                    ...prev,
                    { kind: 'failed', name: r.name, size: 0, reason: r.reason, durableBytes: 0 },
                ]);
            }
            try {
                const index = indexRef.current ?? (await getFileIndex());
                indexRef.current = index;
                const base: string | null = parentId === '' ? null : parentId;
                // Shallowest first, so a parent id exists before its children resolve.
                const idByKey = new Map<string, string | null>([['', base]]);
                for (const segs of plan.folders) {
                    const key = segs.join('\u0000');
                    if (idByKey.has(key)) continue;
                    const parentKey = segs.slice(0, -1).join('\u0000');
                    const parent = idByKey.get(parentKey) ?? null;
                    const name = segs[segs.length - 1];
                    const existing = (await index.list(parent)).find(
                        (e) => e.kind === 'folder' && e.name === name
                    );
                    const id = existing
                        ? existing.id
                        : (await index.createFolder(name, parent)).id;
                    idByKey.set(key, id);
                }
                for (const u of plan.uploads) {
                    const dest = idByKey.get(u.folderPath.join('\u0000')) ?? base;
                    const planned: PlannedUpload = { file: u.file, parentId: dest, label: u.label };
                    setUploads((prev) => [
                        ...prev,
                        { kind: 'queued', name: u.label, size: u.file.size },
                    ]);
                    uploadChain.current = uploadChain.current.then(() => runOne(planned, null));
                }
                // Offer to sync the folder that was just uploaded — but only
                // for a single top-level folder, and only when it is not
                // already watched. The browser never exposes the local path,
                // so accepting opens the native picker and the user points
                // at the same folder on disk. Desktop only: the driver ref
                // is null on the web, so no offer is ever set there.
                const topFolders = plan.folders.filter((segs) => segs.length === 1);
                if (topFolders.length === 1 && desktopSyncDriverRef.current) {
                    const topKey = topFolders[0].join('\u0000');
                    const topId = idByKey.get(topKey);
                    const alreadyWatched =
                        topId !== undefined &&
                        desktopSyncDriverRef.current
                            .getState()
                            .watchedFolders.some((w) => w.remote_folder_id === topId);
                    if (topId && !alreadyWatched) {
                        setSyncOffer({ folderName: topFolders[0][0], remoteFolderId: topId });
                    }
                }
                // Newly created folders live in the folder being viewed, so refresh the list.
                await load(parentId);
            } catch (err) {
                // An async picker callback that throws would be an unhandled rejection;
                // the user gets the same error line the flat picker shows.
                setUploadError(describe(err));
            }
        },
        [parentId, runOne, load]
    );

    /**
     * Accept the "sync this folder" offer: the native picker asks the user
     * to point at the same folder on disk (the browser never exposes the
     * path), then the driver registers it as watched. Cancelling the picker
     * leaves the offer up. Registering is what makes new files upload
     * automatically; the just-uploaded contents are not re-uploaded.
     */
    const onSyncOfferAccept = useCallback(async () => {
        const driver = desktopSyncDriverRef.current;
        if (!driver || !syncOffer) return;
        setSyncOfferBusy(true);
        try {
            const picked = await driver.pickFolder();
            if (!picked) return;
            await driver.registerWatchedFolder(picked, syncOffer.remoteFolderId);
            setSyncOffer(null);
            notify(`“${syncOffer.folderName}” will sync — new files upload automatically.`);
        } catch (err) {
            setUploadError(describe(err));
        } finally {
            setSyncOfferBusy(false);
        }
    }, [syncOffer]);

    /**
     * Resume an interrupted upload.
     *
     * 🔴 THE USER MUST RE-PICK THE FILE, AND THAT IS NOT A UI SHORTCUT. A browser cannot
     * re-open a `File` from a previous page load — the handle dies with the document — so
     * there is no way to continue without the user pointing at the same file again. Nothing
     * stops them picking a DIFFERENT one, which is why `checkResume` compares size and
     * mtime before a single byte is read: splicing two files together would produce a
     * Merkle root matching neither, and read-back would report corruption on a transfer
     * that was never at fault.
     */
    const askToResume = useCallback((entry: IndexEntry) => {
        setUploadError(null);
        resumeTarget.current = entry;
        resumeRef.current?.click();
    }, []);

    const onResumePick = useCallback(
        (files: FileList | null) => {
            const entry = resumeTarget.current;
            resumeTarget.current = null;
            const file = files?.[0];
            if (!entry || !file) return;

            const check = checkResume(entry, file);
            if (check.kind !== 'ok') {
                setUploadError(check.reason);
                return;
            }
            setUploads((prev) => [...prev, { kind: 'queued', name: file.name, size: file.size }]);
            uploadChain.current = uploadChain.current.then(() =>
                runOne({ file, parentId: entry.parentId }, check.manifest)
            );
        },
        [runOne]
    );

    useEffect(() => {
        setLoading(true);
        void load(parentId);
        // Cache-first (Track A): the first load renders the cached mirror while
        // the channel sync runs behind it. The sync announces itself when it
        // settles (the subscribe effect below re-loads), but if it settles
        // before that subscription attaches, this bounded re-check is the
        // backstop: watch the status, and reload once when it flips. It only
        // reloads if a sync was actually observed, and it stops after 30s, so
        // a sync that never settles cannot poll forever.
        let sawSyncing = false;
        const timer = window.setInterval(() => {
            if (indexStatus()?.syncing ?? false) {
                sawSyncing = true;
                return;
            }
            window.clearInterval(timer);
            if (sawSyncing) void load(parentId);
        }, 1000);
        const stop = window.setTimeout(() => window.clearInterval(timer), 30000);
        return () => {
            window.clearInterval(timer);
            window.clearTimeout(stop);
        };
    }, [load, parentId]);

    /** Subscribe rather than poll: the index announces its own mutations. */
    useEffect(() => {
        let cancelled = false;
        let off: (() => void) | undefined;
        void (async () => {
            try {
                const index = await getFileIndex();
                if (cancelled) return;
                off = index.subscribe(() => void load(parentId));
            } catch {
                // A failed open is already reported by `load`; there is nothing to
                // subscribe to and nothing useful to add here.
            }
        })();
        return () => {
            cancelled = true;
            off?.();
        };
    }, [load, parentId]);

    /**
     * Attach the range handler at MOUNT and claim the scope straight away.
     *
     * Both before any click. A Service Worker from an earlier session is already
     * controlling this page on load and can ask for bytes immediately, so a handler
     * installed later would leave that request unanswered until the worker's timeout —
     * which the first version of the lab page reported as a codec failure (§21.6).
     *
     * `registerStreamWorker` also unregisters any OTHER worker holding our scope, which
     * is what actually fixes the d3a32ea 404s on a device that still has `sw.js`
     * installed. Its log goes to the console: with a no-op logger the absence of a line
     * proved nothing, which is how the last report managed to be wrong about whether
     * registration had even been attempted.
     */
    useEffect(() => {
        const say = (line: string) => console.log('[hcloud-stream]', line);
        // The hop lines go to the console rather than a panel: this is the product page,
        // not the lab, so it gets no debug UI — but a stream opened from here must still
        // be diagnosable. `/lab/files` keeps its on-screen log.
        attachRangeHandler({ log: say });
        if (isTauriShell()) {
            // Desktop (Phase 3 Track B): the native Rust Range seam serves
            // bytes, not a Service Worker - SW registration is unproven
            // inside a Tauri WebView (S2 FAIL on Linux) and the seam is the
            // design default (PLAN D4). The provider must be live before any
            // click builds a seam URL. This installs only the chunk
            // listener; FilesPage still never builds a stream URL itself
            // (planClick owns that - a test asserts it).
            const disposeRangeProvider = installDesktopRangeProvider(say);
            // The gate's desktop arm: the provider is live from here, so a
            // click may build a seam URL. (Finding 1: without this the gate
            // saw a null controller and refused every file.)
            setSeamReady(true);
            // Desktop folder sync (Windows sync track, 29 Nov 2026): the
            // driver starts here, next to the Range provider — same mount
            // effect, same shell-only gate. Dynamic import like the
            // mtcute path: the sync modules stay out of the entry chunk
            // for the web build.
            let stopDriver: (() => void) | undefined;
            let driverCancelled = false;
            void (async () => {
                try {
                    const { getDesktopSyncDriver } = await import('@/lib/desktopSyncDriver');
                    const driver = getDesktopSyncDriver();
                    desktopSyncDriverRef.current = driver;
                    await driver.start();
                    if (driverCancelled) return;
                    setDesktopSyncState(driver.getState());
                    const unsubscribe = driver.subscribe((state) => {
                        setDesktopSyncState(state);
                        if (state.openConflicts > 0) {
                            void driver
                                .listConflicts()
                                .then(setDesktopSyncConflicts)
                                .catch(() => {});
                        } else {
                            setDesktopSyncConflicts((prev) => (prev.length === 0 ? prev : []));
                        }
                    });
                    void driver.listConflicts().then(setDesktopSyncConflicts).catch(() => {});
                    stopDriver = () => {
                        unsubscribe();
                        void driver.stop();
                    };
                } catch (err) {
                    say(`desktop sync failed to start: ${describe(err)}`);
                }
            })();
            return () => {
                driverCancelled = true;
                setSeamReady(false);
                disposeRangeProvider();
                stopDriver?.();
            };
        }
        if (!('serviceWorker' in navigator)) return;
        setControllerScript(navigator.serviceWorker.controller?.scriptURL ?? null);
        const onChange = () => setControllerScript(navigator.serviceWorker.controller?.scriptURL ?? null);
        navigator.serviceWorker.addEventListener('controllerchange', onChange);
        void registerStreamWorker(say)
            .then(() => setControllerScript(navigator.serviceWorker.controller?.scriptURL ?? null))
            .catch((err: unknown) => say(`service worker registration failed: ${describe(err)}`));
        return () => navigator.serviceWorker.removeEventListener('controllerchange', onChange);
    }, []);

    const dismiss = useCallback(() => {
        setViewing(null);
        setRouteOpenId(null);
        setRefused(null);
        setNotReady(null);
        setMediaFailure(null);
        setTextPreview(null);
        setOpenError(null);
        setMemorySrc((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
        });
        setMemoryBusy(false);
        progressiveCancelRef.current?.();
        progressiveCancelRef.current = null;
        setPlaybackNote(null);
        setPlaybackDownloadOnly(false);
    }, []);

    /**
     * R7 "play from memory": fetch the file THROUGH the bridge (a fetch reaches
     * the SW even on iOS) into a Blob, then swap the player to the blob: URL.
     * The blob URL makes no network request, so the media-element bypass cannot
     * touch it. Size cap and applicability are decided by memoryPlayPlan.
     *
     * v1.2.2 (issue 1): in the Capacitor shell the SW URL is the one that
     * just failed — the shell's local server answers it before the worker
     * sees it — so "play from memory" fetches through the READER there, not
     * through a fetch of the same dead URL. On the web the SW fetch stays:
     * the worker serves it, and a retry may catch it recovered.
     */
    const playFromMemory = useCallback(async () => {
        if (!viewing || viewing.plan.kind !== 'view') return;
        setMemoryBusy(true);
        try {
            // In the Tauri shell a plain fetch of the seam URL returns at
            // most the 32 MiB window, silently truncated (finding 3): fetch
            // the whole file in size-verified closed ranges instead. On the
            // web the SW path serves the full file, so the plain fetch stays.
            const blob = isTauriShell()
                ? await downloadViaWorkingPath(
                      {
                          id: viewing.entry.manifest?.id ?? viewing.entry.id,
                          name: viewing.entry.name,
                          size: viewing.entry.size,
                          mimeType: viewing.entry.mimeType,
                      },
                      viewing.entry.size
                  )
                : isCapacitorShell()
                  ? await loadFileViaReader({
                        id: viewing.entry.manifest?.id ?? viewing.entry.id,
                        name: viewing.entry.name,
                        size: viewing.entry.size,
                        mimeType: viewing.entry.mimeType,
                    })
                  : await (async () => {
                        const res = await fetch(viewing.plan.inlineUrl);
                        if (!res.ok) throw new Error(`fetch answered ${res.status}`);
                        return res.blob();
                    })();
            setMediaFailure(null);
            setMemorySrc((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return URL.createObjectURL(blob);
            });
        } catch (err) {
            setMediaFailure({
                kind: 'no-response',
                headline: 'The in-memory fallback could not fetch the file either.',
                detail: err instanceof Error ? err.message : String(err),
                downloadHelps: true,
                probe: {
                    ok: false,
                    status: 0,
                    statusText: '',
                    contentRange: null,
                    contentType: null,
                    bytes: 0,
                    expectedBytes: 0,
                    stage: null,
                    error: err instanceof Error ? err.message : String(err),
                    swVersion: null,
                    bridgeMs: null,
                    elapsedMs: 0,
                    networkError: err instanceof Error ? err.message : String(err),
                },
            });
        } finally {
            setMemoryBusy(false);
        }
    }, [viewing]);

    const applyPlaybackSource = useCallback((source: PlaybackSource) => {
        progressiveCancelRef.current?.();
        progressiveCancelRef.current = null;
        if (source.kind === 'seam' || source.kind === 'web') {
            setPlaybackNote(null);
            setPlaybackDownloadOnly(false);
            return;
        }
        if (source.kind === 'blob') {
            setMemorySrc((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return source.url;
            });
            setPlaybackNote(source.note);
            setPlaybackDownloadOnly(false);
            return;
        }
        if (source.kind === 'progressive') {
            progressiveCancelRef.current = () => source.handle.cancel();
            setPlaybackNote(source.note);
            setPlaybackDownloadOnly(false);
            return;
        }
        setPlaybackNote(source.reason);
        setPlaybackDownloadOnly(true);
    }, []);

    const openViaWorkingPath = useCallback(async (entry: IndexEntry, manifestId: string, fileName: string, modeKind: string) => {
        const mediaKind =
            modeKind === 'video' ? 'video'
            : modeKind === 'audio' ? 'audio'
            : modeKind === 'image' ? 'image'
            : modeKind === 'pdf' ? 'pdf' : 'other';
        try {
            const source = await resolvePlaybackSource(
                { id: manifestId, name: fileName, size: entry.size, mimeType: entry.mimeType },
                mediaKind,
                {
                    onProgressiveUrl: (u) => {
                        setMemorySrc((prev) => {
                            if (prev) URL.revokeObjectURL(prev);
                            return u.url;
                        });
                    },
                }
            );
            applyPlaybackSource(source);
        } catch (err) {
            setOpenError(describe(err));
        }
    }, [applyPlaybackSource]);

    const retryFromFailure = useCallback(async () => {
        if (!viewing || viewing.plan.kind !== 'view') return;
        setMemoryBusy(true);
        try {
            const mediaKind =
                viewing.plan.mode.kind === 'video' ? 'video'
                : viewing.plan.mode.kind === 'audio' ? 'audio'
                : viewing.plan.mode.kind === 'image' ? 'image'
                : viewing.plan.mode.kind === 'pdf' ? 'pdf' : 'other';
            const source = await retryPlayback(
                { id: viewing.plan.manifestId, name: viewing.plan.fileName, size: viewing.entry.size, mimeType: viewing.entry.mimeType },
                mediaKind,
                {
                    onProgressiveUrl: (u) => {
                        setMemorySrc((prev) => {
                            if (prev) URL.revokeObjectURL(prev);
                            return u.url;
                        });
                    },
                }
            );
            applyPlaybackSource(source);
            setMediaFailure(null);
        } catch (err) {
            setOpenError(describe(err));
        } finally {
            setMemoryBusy(false);
        }
    }, [viewing, applyPlaybackSource]);

    /**
     * Read the first bytes of a text file THROUGH the Service Worker.
     *
     * Deliberately the same path the player uses, with a real Range header, so a text
     * preview is also a live test that range serving works for a non-media consumer.
     * The URL comes from the plan; this function does not build one.
     */
    const loadTextPreview = useCallback(async (inlineUrl: string, size: number, ref?: { id: string; name: string; size: number; mimeType?: string }) => {
        try {
            if (isTauriShell() && ref && getSeamStatus().state === 'failed') {
                try {
                    const end = Math.min(TEXT_PREVIEW_LIMIT, size) - 1;
                    const bytes = await readPrefixViaBridge(ref, end);
                    setTextPreview({
                        text: new TextDecoder('utf-8', { fatal: false }).decode(bytes),
                        truncated: size > TEXT_PREVIEW_LIMIT,
                    });
                } catch (err) {
                    setOpenError(describe(err));
                }
                return;
            }
            const end = Math.min(TEXT_PREVIEW_LIMIT, size) - 1;
            const res = await fetch(inlineUrl, {
                headers: { Range: `bytes=0-${end}` },
            });
            if (!res.ok) {
                setOpenError(
                    `The preview request came back ${res.status} ${res.statusText} at stage ` +
                    `"${res.headers.get('x-hcloud-stage') ?? 'unknown'}"` +
                    `${res.headers.get('x-hcloud-error') ? `: ${res.headers.get('x-hcloud-error')}` : ''}`
                );
                return;
            }
            const buf = new Uint8Array(await res.arrayBuffer());
            setTextPreview({
                text: new TextDecoder('utf-8', { fatal: false }).decode(buf),
                truncated: size > TEXT_PREVIEW_LIMIT,
            });
        } catch (err) {
            setOpenError(describe(err));
        }
    }, []);

    /**
     * An image failed to load from its stream URL. In the native shell the
     * SW URL is the one that just failed (the shell's local server answers
     * it before the worker sees it), so the viewer falls back to reader
     * bytes in a blob — the same local-copy path as playFromMemory. Only
     * when no blob is already set (a blob that failed is a decode failure,
     * not a transport one) and only under the in-memory cap; a bigger image
     * cannot be held in memory, and the note says so instead of looping.
     */
    const onImageError = useCallback(async () => {
        if (!viewing || viewing.plan.kind !== 'view' || memorySrc) return;
        if (!isCapacitorShell()) return;
        if (viewing.entry.size > MEMORY_PLAY_MAX_BYTES) {
            setPlaybackNote(
                `This image is ${fmtBytes(viewing.entry.size)} — over the ${fmtBytes(MEMORY_PLAY_MAX_BYTES)} in-memory cap, ` +
                    `so it cannot be shown from a local copy. Use Download.`
            );
            return;
        }
        try {
            const blob = await loadFileViaReader({
                id: viewing.entry.manifest?.id ?? viewing.entry.id,
                name: viewing.entry.name,
                size: viewing.entry.size,
                mimeType: viewing.entry.mimeType,
            });
            setPlaybackNote('The stream did not answer — showing a local copy fetched through the reader.');
            setMemorySrc((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return URL.createObjectURL(blob);
            });
        } catch (err) {
            setPlaybackNote(`The image could not be loaded: ${describe(err)} — use Download.`);
        }
    }, [viewing, memorySrc]);

    /**
     * A row was clicked. `planClick` decides; this only carries the plan out.
     *
     * The gate is built from the CONTROLLER'S SCRIPT URL, read live rather than from
     * state, and `planClick` hands back a URL only when that script is ours. So there is
     * no branch here that can start a request the bridge cannot answer.
     */
    const activate = useCallback(
        async (entry: IndexEntry) => {
            dismiss();
            setOpening(entry.id);
            try {
                // The client is needed before the worker can be answered: the bytes come
                // from Telegram through this page. Attempted before the gate so a
                // SharedWorker fault surfaces as itself rather than as "not controlling".
                if (supportsMtprotoWorker()) await getMtprotoClient();
                const plan = planClick(
                    entry,
                    buildStreamGate()
                );

                if (plan.kind === 'open-folder') {
                    navigate(plan.folderId);
                    return;
                }
                if (plan.kind === 'blocked') {
                    setRefused(plan);
                    return;
                }
                if (plan.kind === 'not-ready') {
                    setNotReady(plan);
                    return;
                }
                if (plan.kind === 'download') {
                    await saveDownload(entry, plan.downloadUrl, plan.fileName);
                    return;
                }

                // A fresh file always starts on the stream URL, not a stale blob.
                setMemorySrc((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return null;
                });
                setMediaFailure(null);
                setPlaybackNote(null);
                setPlaybackDownloadOnly(false);
                // Track A: in the shell the transport is decided BEFORE the
                // viewer mounts, so the player never spends a click on a dead
                // seam URL. The probe verdict is cached from startup, so this
                // is fast unless the file needs a whole-blob bridge fetch.
                if (isTauriShell() && plan.kind === 'view') {
                    await openViaWorkingPath(entry, plan.manifestId, plan.fileName, plan.mode.kind);
                }
                // v1.2.2 (issue 2): a PDF over the in-memory cap cannot be
                // rendered from reader bytes in the native shell — the PDF
                // viewer would have to hold the whole file. Download-only,
                // like the desktop rule; the viewer body renders the reason.
                if (
                    isCapacitorShell() &&
                    plan.kind === 'view' &&
                    plan.mode.kind === 'pdf' &&
                    entry.size > MEMORY_PLAY_MAX_BYTES
                ) {
                    setPlaybackDownloadOnly(true);
                    setPlaybackNote(
                        `This file is ${fmtBytes(entry.size)} — over the ${fmtBytes(MEMORY_PLAY_MAX_BYTES)} in-memory cap, ` +
                            `and the Service Worker bridge does not answer reliably in the app. ` +
                            `Download the full file instead; a partial blob cannot be viewed.`
                    );
                }
                setViewing({ entry, plan });
                if (plan.mode.kind === 'text') await loadTextPreview(plan.inlineUrl, entry.size, { id: plan.manifestId, name: plan.fileName, size: entry.size, mimeType: entry.mimeType });
            } catch (err) {
                await handleSessionRevocation(err);
                setOpenError(describe(err));
            } finally {
                setOpening(null);
            }
        },
        [dismiss, loadTextPreview, navigate, saveDownload, buildStreamGate, openViaWorkingPath]
    );

    /**
     * Batch 4I integration (item 2, Track C item 14): when the viewer
     * opens it takes over — ViewerOverlay suspends the Details pane in
     * the DOM, and the page closes Details in state too, so the pane
     * cannot come back under the viewer. Close without restore:
     * reopening Details is the user's explicit act (the ⋯ menu),
     * never an automatic resurrection. The overlay's own DOM
     * suspension still restores the pane element on close (its own
     * test pins that); only the page state stays closed.
     */
    useEffect(() => {
        const closeDetails = () => setDetailsEntry(null);
        window.addEventListener('hcloud:viewer-opened', closeDetails);
        return () => window.removeEventListener('hcloud:viewer-opened', closeDetails);
    }, []);

    /**
     * A file deep-link (`?open=<entryId>`) opens the entry exactly as a double-click
     * would — same gate, same plan, same viewer. The id comes from the route
     * (`routeOpenId`), not from re-reading the URL: Back/Forward changes it,
     * and closing the viewer clears it, so the effect cannot re-open a file
     * the user just closed. The entry must be in the listing the link lands
     * on — its own folder for Files, the whole account for Home/Starred/
     * Shared — and a settled listing with no hit clears the id, so a stale
     * or wrong-folder link does not leave `?open=` in the bar forever.
     */
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const want = routeOpenId;
        if (!want) return;
        if (viewing?.entry.id === want) return;
        const candidates = navView === 'files' ? entries : allEntries.length > 0 ? allEntries : entries;
        const hit = candidates.find((e) => e.id === want);
        if (hit) {
            void activate(hit);
            return;
        }
        const settled = navView === 'files' ? !loading : !loading && !allLoading;
        if (settled) setRouteOpenId(null);
    }, [entries, allEntries, routeOpenId, viewing, navView, loading, allLoading, activate]);

    /**
     * Copy a share link for the file being viewed.
     *
     * Reuses the entry's live share when one exists (so the owner does not mint a new
     * link per click), otherwise creates a record in the oplog — which is what makes
     * the link work on the owner's other devices too. The token goes into the URL
     * fragment only; the clipboard gets the full link because that IS the share.
     */
    const [shareState, setShareState] = useState<
        { kind: 'idle' } | { kind: 'copied'; url: string; expiresAt: string | null } | { kind: 'error'; message: string }
    >({ kind: 'idle' });

    /**
     * Mint (or reuse) the same-account share link for the file being viewed.
     * Extracted from shareViewing so the native sheet can share the exact
     * same link the clipboard path copies — one mint, two exits.
     */
    const mintShareUrl = useCallback(async (): Promise<{ url: string; expiresAt: string | null } | null> => {
        if (!viewing) return null;
        try {
            const index = indexRef.current ?? (await getFileIndex());
            indexRef.current = index;
            const existing = await index.listShares(viewing.entry.id);
            const now = Date.now();
            const active = existing.find(
                (s) => s.revokedAt === null && (s.expiresAt === null || Date.parse(s.expiresAt) > now)
            );
            const token = active?.token ?? newShareToken();
            if (!active) {
                await index.putShare({
                    token,
                    entryId: viewing.entry.id,
                    createdAt: new Date().toISOString(),
                    revokedAt: null,
                    // New links expire by default (30 days, shareView) — never
                    // minted open-ended. The owner can pick 7/30/90 in the sheet.
                    expiresAt: defaultShareExpiry(now),
                    views: 0,
                    downloads: 0,
                    passwordSalt: null,
                });
            }
            const url = shareUrl(
                shareLinkOrigin(window.location.origin, isTauriShell() || isCapacitorShell()),
                token,
            );
            // A reused link keeps its own expiry; a legacy link minted before
            // expiry became the default honestly reports no expiry.
            const expiresAt = active ? active.expiresAt : defaultShareExpiry(now);
            return { url, expiresAt };
        } catch (err) {
            setShareState({ kind: 'error', message: describe(err) });
            return null;
        }
    }, [viewing]);

    const shareViewing = useCallback(async () => {
        if (!viewing) return;
        setShareState({ kind: 'idle' });
        const minted = await mintShareUrl();
        if (!minted) return;
        const { url, expiresAt } = minted;
        // Only claim the clipboard when the clipboard actually took it. A refused
        // write (permissions, insecure context) still leaves the link on screen.
        let copied = false;
        if (navigator.clipboard) {
            try {
                await navigator.clipboard.writeText(url);
                copied = true;
            } catch {
                /* the URL is shown in the share panel below */
            }
        }
        setShareState({ kind: 'copied', url, expiresAt });
        notify(
            copied ? 'Share link copied to the clipboard.' : 'Share link ready — copy it from the panel.',
            copied ? 'success' : 'info'
        );
    }, [viewing, mintShareUrl, notify]);

    /**
     * The native shell owns a `Capacitor` bridge on window; the web never
     * does. The "Share via…" button below renders only when this is true,
     * so the web never imports the native share module at all. The check is
     * `isCapacitorShell()` (lib/capacitorShell.ts) — the one place that
     * answers it — not a local constant, so the viewer, the share sheet and
     * the playback selection cannot drift apart.
     */
    const isNativeApp = isCapacitorShell();

    /**
     * Share via the native sheet (Phase 2, Track A). Mints the same link as
     * the clipboard path, hands it to Android's share sheet, and falls back
     * to the copy-link behaviour when the sheet is unavailable — except when
     * the user dismissed the sheet, which is a deliberate no, not a failure.
     */
    const shareViewingViaNative = useCallback(async () => {
        if (!viewing) return;
        setShareState({ kind: 'idle' });
        const minted = await mintShareUrl();
        if (!minted) return;
        const { shareLinkViaNative } = await import('@/lib/nativeShare');
        const result = await shareLinkViaNative({
            title: viewing.entry.name,
            text: 'Shared from HCloud',
            url: minted.url,
        });
        if (result === 'shared') {
            setShareState({ kind: 'copied', url: minted.url, expiresAt: minted.expiresAt });
            notify('Shared.', 'success');
        } else if (result === 'cancelled') {
            notify('Share cancelled.', 'info');
        } else if (result === 'unavailable') {
            // The sheet is not there — fall back to the copy-link behaviour.
            void shareViewing();
        }
    }, [viewing, mintShareUrl, shareViewing, notify]);

    /* ── Public share link (R2 + Worker) ─────────────────────────────────────
       Additive to the same-account link above: the file's bytes are uploaded
       once to the hcloud-share Worker, which stores them in the private R2
       bucket under a random key and serves them to anyone with the link.
       The link expires after 30 days and is revocable. The stored record is
       local only — the Worker keeps no list and the token never leaves the
       owner's browser. Files over the 100 MB cap cannot go public. */

    const [publicShareState, setPublicShareState] = useState<
        | { kind: 'idle' }
        | { kind: 'uploading' }
        | { kind: 'ready'; url: string; expiresAt: string }
        | { kind: 'error'; message: string }
    >({ kind: 'idle' });

    /** Show the stored public link when the preview opens, if it is still live. */
    const viewingEntryId = viewing?.entry.id;
    useEffect(() => {
        if (!viewingEntryId) {
            setPublicShareState({ kind: 'idle' });
            return;
        }
        const stored = getPublicShare(undefined, viewingEntryId);
        if (stored && Date.parse(stored.expiresAt) > Date.now()) {
            setPublicShareState({ kind: 'ready', url: stored.url, expiresAt: stored.expiresAt });
        } else {
            setPublicShareState({ kind: 'idle' });
        }
    }, [viewingEntryId]);

    /* Read one entry's bytes for a public link (Round 3 — shared by the
       viewer and Details creators). In the Tauri shell a plain fetch
       returns at most the 32 MiB window — a truncated blob that would
       pass the 100 MB cap and upload as a corrupt file — so fetch in
       size-verified closed ranges; downloadViaWorkingPath throws loudly
       on any truncation. The web fetches the plan's download URL. */
    const readBlobForPublicShare = useCallback(
        async (entry: IndexEntry, plan: Extract<ClickPlan, { kind: 'view' | 'download' }>) => {
            if (isTauriShell()) {
                return downloadViaWorkingPath(
                    { id: plan.manifestId, name: entry.name, size: entry.size, mimeType: entry.mimeType },
                    entry.size
                );
            }
            const res = await fetch(plan.downloadUrl);
            if (!res.ok) {
                throw new Error(`The file could not be read for sharing (HTTP ${res.status}).`);
            }
            return res.blob();
        },
        []
    );

    /* Round 3 (29 Nov 2026): the viewer CAN create a public link again.
       Batch 4I deleted the viewer's creator and creation lived only in
       Details — which Windows users never found, so the only link they
       ever saw was the same-account one (login required). The creator is
       back, built on the shared helper in publicShareFlow.ts (the same
       one Details uses); the viewer body below shows the create button
       when there is no live link yet, and copy/revoke once there is. */

    const copyPublicLink = useCallback(async () => {
        if (publicShareState.kind !== 'ready') return;
        if (navigator.clipboard) {
            try {
                await navigator.clipboard.writeText(publicShareState.url);
                notify('Public link copied to the clipboard.', 'success');
                return;
            } catch {
                /* fall through to the panel hint */
            }
        }
        notify('Copy the public link from the panel.', 'info');
    }, [publicShareState, notify]);

    const revokePublicViewing = useCallback(async () => {
        if (!viewing) return;
        const stored = getPublicShare(undefined, viewing.entry.id);
        if (!stored) {
            setPublicShareState({ kind: 'idle' });
            return;
        }
        try {
            await revokePublicShare(PUBLIC_SHARE_WORKER_ORIGIN, stored.key, stored.revokeToken);
        } catch (err) {
            // The Worker already deleted it (expired or revoked elsewhere):
            // the link is dead either way, so clear the local record.
            if (err instanceof Error && /not found/i.test(err.message)) {
                deletePublicShare(undefined, viewing.entry.id);
                setPublicShareState({ kind: 'idle' });
                notify('That public link was already gone.', 'info');
                return;
            }
            setPublicShareState({ kind: 'error', message: describe(err) });
            return;
        }
        deletePublicShare(undefined, viewing.entry.id);
        setPublicShareState({ kind: 'idle' });
        notify('Public link revoked. It stops working at once.', 'success');
    }, [viewing, notify]);

    /** Create a public link for the file in the viewer (Round 3). */
    const createViewingPublicLink = useCallback(async () => {
        if (!viewing || viewing.entry.kind === 'folder') return;
        setPublicShareState({ kind: 'uploading' });
        try {
            const outcome = await createPublicLinkForEntry(viewing.entry, {
                plan: (entry) => planClick(entry, buildStreamGate()),
                readBlob: (p) => readBlobForPublicShare(viewing.entry, p),
            });
            if (outcome.kind === 'refused') {
                if (outcome.plan.kind === 'blocked') setRefused(outcome.plan);
                else setNotReady(outcome.plan);
                setPublicShareState({ kind: 'idle' });
                return;
            }
            setPublicShareState({ kind: 'ready', url: outcome.url, expiresAt: outcome.expiresAt });
            notify(
                outcome.reused ? 'Public link ready — copy it from the panel.' : 'Public link created.',
                outcome.reused ? 'info' : 'success'
            );
        } catch (err) {
            setPublicShareState({ kind: 'error', message: describe(err) });
        }
    }, [viewing, notify, buildStreamGate]);

    /* Details-pane public link: the same stored record and Worker as the
       preview, scoped to the entry the pane is inspecting. Creating one
       needs a download URL, so it plans a click through the same gate
       Download uses. */
    const [detailsPublicShare, setDetailsPublicShare] = useState<
        | { kind: 'idle' }
        | { kind: 'creating' }
        | { kind: 'ready'; url: string; expiresAt: string }
        | { kind: 'error'; message: string }
    >({ kind: 'idle' });
    const detailsEntryId = detailsEntry?.id;
    const detailsEntryKind = detailsEntry?.kind;
    useEffect(() => {
        if (!detailsEntryId || detailsEntryKind === 'folder') {
            setDetailsPublicShare({ kind: 'idle' });
            return;
        }
        const stored = getPublicShare(undefined, detailsEntryId);
        if (stored && Date.parse(stored.expiresAt) > Date.now()) {
            setDetailsPublicShare({ kind: 'ready', url: stored.url, expiresAt: stored.expiresAt });
        } else {
            setDetailsPublicShare({ kind: 'idle' });
        }
    }, [detailsEntryId, detailsEntryKind]);

    /* Round 3 (29 Nov 2026): Details creates through the same shared
       helper as the viewer (publicShareFlow.ts) — one creation path, one
       cap check, one stored-record rule. The old inline copy planned,
       read, capped and uploaded by hand; the helper owns all of that now
       and the refused plan is mapped onto the same refusal UI as before. */
    const createDetailsPublicLink = useCallback(async () => {
        if (!detailsEntry || detailsEntry.kind === 'folder') return;
        setDetailsPublicShare({ kind: 'creating' });
        try {
            const outcome = await createPublicLinkForEntry(detailsEntry, {
                plan: (entry) => planClick(entry, buildStreamGate()),
                readBlob: (p) => readBlobForPublicShare(detailsEntry, p),
            });
            if (outcome.kind === 'refused') {
                if (outcome.plan.kind === 'blocked') setRefused(outcome.plan);
                else setNotReady(outcome.plan);
                setDetailsPublicShare({ kind: 'idle' });
                return;
            }
            setDetailsPublicShare({ kind: 'ready', url: outcome.url, expiresAt: outcome.expiresAt });
            notify(
                outcome.reused ? 'Public link ready — copy it from the panel.' : 'Public link created.',
                outcome.reused ? 'info' : 'success'
            );
        } catch (err) {
            setDetailsPublicShare({ kind: 'error', message: describe(err) });
        }
    }, [detailsEntry, notify, buildStreamGate]);

    const copyDetailsPublicLink = useCallback(async () => {
        if (detailsPublicShare.kind !== 'ready') return;
        if (navigator.clipboard) {
            try {
                await navigator.clipboard.writeText(detailsPublicShare.url);
                notify('Public link copied to the clipboard.', 'success');
                return;
            } catch {
                /* fall through to the panel hint */
            }
        }
        notify('Copy the public link from the panel.', 'info');
    }, [detailsPublicShare, notify]);

    const revokeDetailsPublicLink = useCallback(async () => {
        if (!detailsEntry) return;
        const stored = getPublicShare(undefined, detailsEntry.id);
        if (!stored) {
            setDetailsPublicShare({ kind: 'idle' });
            return;
        }
        try {
            await revokePublicShare(PUBLIC_SHARE_WORKER_ORIGIN, stored.key, stored.revokeToken);
        } catch (err) {
            // The Worker already deleted it (expired or revoked elsewhere):
            // the link is dead either way, so clear the local record.
            if (err instanceof Error && /not found/i.test(err.message)) {
                deletePublicShare(undefined, detailsEntry.id);
                setDetailsPublicShare({ kind: 'idle' });
                notify('That public link was already gone.', 'info');
                return;
            }
            setDetailsPublicShare({ kind: 'error', message: describe(err) });
            return;
        }
        deletePublicShare(undefined, detailsEntry.id);
        setDetailsPublicShare({ kind: 'idle' });
        notify('Public link revoked. It stops working at once.', 'success');
    }, [detailsEntry, notify]);

    /* ── Task 2b: carrying out a management action ────────────────────────────── */

    /** The index, or an error the user can read. Never a silent no-op. */
    const withIndex = useCallback(async (what: string, fn: (index: FileIndex) => Promise<void>) => {
        setManageError(null);
        const index = indexRef.current ?? (await getFileIndex().catch(() => null));
        if (!index) {
            setManageError(`${what} failed: the file index could not be opened on this device.`);
            return;
        }
        try {
            await fn(index);
        } catch (err) {
            setManageError(`${what} failed: ${describe(err)}`);
        }
    }, []);

    const commitRename = useCallback(async () => {
        if (!renaming) return;
        const check = checkRename(renaming.entry, renaming.value);
        if (check.kind !== 'ok') {
            // 'unchanged' closes silently: renaming a file to its own name is a no-op, and
            // reporting it as a failure would be a lie.
            if (check.kind === 'unchanged') setRenaming(null);
            return;
        }
        const { entry } = renaming;
        setRenaming(null);
        await withIndex('Rename', async (index) => {
            await index.rename(entry.id, check.name);
            notify(`Renamed to “${check.name}”.`);
        });
    }, [renaming, withIndex, notify]);

    const commitMove = useCallback(
        async (target: MoveTarget) => {
            if (!moving) return;
            const rows = moving.entries;
            setMoving(null);
            await withIndex('Move', async (index) => {
                // `target.id` is `string | null` and never '' — invariant 4. The index
                // normalises again on the way in, so a drift here cannot make a file
                // invisible in every folder view.
                for (const row of rows) await index.move(row.id, target.id);
                notify(target.id === null ? 'Moved to My Files.' : `Moved to “${target.name}”.`);
                setSelected(new Set());
                setAnchorId(null);
                await load(parentId);
            });
        },
        [moving, withIndex, load, parentId, notify]
    );

    /**
     * 🔴 TRASH AND RESTORE GO THROUGH THE ONE FUNNEL (invariant 6).
     *
     * This page implements no delete of its own. The funnel applies the reversible change
     * at once, keeps it undoable for its window, and is the only place that could ever
     * defer an irreversible step.
     *
     * A WHOLE SELECTION IS ONE OP, not one per row. Twelve separate funnel requests would
     * give twelve undo bars of which only the last is visible, so eleven of them would
     * expire unreachable — the undo would be a claim rather than an affordance. One op
     * commits them all and rolls them all back.
     */
    const runReversible = useCallback(
        (kind: 'trash' | 'restore', rows: readonly IndexEntry[]) => {
            setManageError(null);
            if (rows.length === 0) return;
            const index = indexRef.current;
            if (!index) {
                setManageError(`${kind} failed: the file index is not open on this device.`);
                return;
            }
            const apply = kind === 'trash' ? index.trash.bind(index) : index.restore.bind(index);
            const undoIt = kind === 'trash' ? index.restore.bind(index) : index.trash.bind(index);
            const ids = rows.map((r) => r.id);
            // Batch 4H: the vanish starts at once — before the funnel, before
            // any network. A restore clears it, so the rows come straight back.
            if (kind === 'trash') hideNow(rows);
            else unhide(ids);
            const what = rows.length === 1 ? `“${rows[0].name}”` : `${rows.length} items`;
            try {
                const op = destructiveFunnel.request({
                    kind,
                    itemIds: ids,
                    commit: async () => {
                        for (const id of ids) await apply(id);
                        if (kind === 'trash') {
                            // Trashing kills the file's live stream tokens too:
                            // a copied stream URL for a trashed file dies now,
                            // not when its 60-minute window runs out.
                            for (const id of ids) revokeStreamTokens(id);
                            // Trash disables the link; restore does NOT revive it
                            // (MEGA rule, audit #6). Best-effort: a failed revoke
                            // must not fail the trash itself — SharePage also
                            // refuses trashed entries, so the link is dead either way.
                            const nowMs = Date.now();
                            for (const id of ids) {
                                try {
                                    const shares = await index.listShares(id);
                                    for (const revoked of revokeSharesForTrashed(shares, nowMs)) {
                                        await index.putShare(revoked);
                                    }
                                } catch {
                                    /* share metadata is best-effort; the trash stands */
                                }
                            }
                        }
                        // Batch 4H: post the op NOW. The 1.5 s batching delay
                        // meant a reload inside it relied on the queue; the user
                        // asked for the sync to start immediately. A failed post
                        // leaves the op queued durably for the next open.
                        await index.flushNow().catch(() => {
                            /* status.flushError names it; open retries */
                        });
                    },
                    rollback: async () => {
                        for (const id of ids) await undoIt(id);
                    },
                });
                setSelected(new Set());
                setAnchorId(null);
                setPending({
                    op,
                    deadlineMs: Date.now() + UNDO_WINDOW_MS[kind],
                    label:
                        kind === 'trash'
                            ? `${what} moved to Trash. The bytes are still in your private storage.`
                            : `${what} restored.`,
                });
                void op.settled.then((outcome) => {
                    setPending((current) => (current?.op.id === op.id ? null : current));
                    if (outcome.status === 'failed') {
                        setManageError(`${kind} failed: ${describe(outcome.error)}`);
                    }
                    void load(parentId);
                });
            } catch (err) {
                setManageError(`${kind} failed: ${describe(err)}`);
            }
        },
        [load, parentId, hideNow, unhide]
    );

    /**
     * Sign out (audit #7). Wires the existing core reset — it does not
     * re-implement it. `wipe` also erases this browser's HCloud preferences
     * and caches first, for a shared device. Either way the files stay in the
     * Telegram channel; only this device forgets the session.
     */
    const signOut = useCallback(async (mode: SignOutMode) => {
        setSigningOut(true);
        try {
            if (mode === 'wipe') {
                try {
                    window.localStorage.clear();
                } catch {
                    /* a refused clear must not block signing out */
                }
                try {
                    const keys = await window.caches.keys();
                    await Promise.all(keys.map((k) => window.caches.delete(k)));
                } catch {
                    /* same: sign-out is the point, cache cleanup is best-effort */
                }
            }
            const { resetLocalSession } = await import('@/lib/mtprotoPort');
            await resetLocalSession({ reload: true });
        } catch (err) {
            setSigningOut(false);
            setManageError(`Sign-out failed: ${describe(err)} — reload the page and try again.`);
        }
    }, []);

    const undoPending = useCallback(async () => {
        const current = pending;
        if (!current) return;
        const undone = await current.op.undo();
        setPending(null);
        if (undone) unhide(current.op.itemIds);
        if (!undone) {
            setManageError('That could no longer be undone — the window had closed.');
            return;
        }
        if (current.op.kind === 'purge') {
            // The durable intent must go with the undo, or the next open would
            // run a delete the user cancelled (Batch 4E).
            const index = indexRef.current;
            if (index) {
                try {
                    await index.cancelPendingPurge(current.op.itemIds);
                } catch (err) {
                    setManageError(
                        `The delete was undone, but its record could not be cleared: ${describe(err)} — it may run again on the next open.`
                    );
                }
            }
        }
    }, [pending, unhide]);

    /**
     * A media element failed. Find out WHAT failed before saying anything.
     *
     * Never assume a codec problem: the element reports "unsupported source" for a
     * missing response, an error status, an empty body and a real decode failure with
     * the same code. The classifier probes the same URL and reports what happened.
     *
     * v1.2.2 (issue 1): a TRANSPORT failure (the bridge never answered, answered
     * wrong, or answered empty) does not stop at the red card. In the Capacitor
     * shell the local server answers /hcloud-stream/... before the worker sees
     * it, and on the web the worker may not be controlling yet — so the player
     * switches to the reader path (a blob: URL, no network request) and only
     * shows the card if that path fails too. A decode failure is not a
     * transport failure — bytes WERE delivered, so the reader would deliver
     * the same bytes and fail the same way — and it stays on the card.
     */
    const onMediaError = useCallback(async () => {
        const el = mediaRef.current;
        if (!el || !viewing?.entry.manifest) return;
        // v1.2.2 (harness catch): once the player is already on the local
        // copy (a blob: URL), an error can only be decoding — the reader
        // delivered size-verified bytes, so the transport question is
        // already answered. Probing the SW URL here mislabels it: the probe
        // still fails (the bridge is still dead) while the failing source
        // is the blob, so a corrupt file would be reported as "Transport
        // failure" under a "local copy" note. No probe runs; the probe
        // record below is the local-copy delivery itself (size-verified),
        // not an HTTP probe.
        if (memorySrc) {
            setMediaFailure({
                kind: 'decode',
                headline:
                    `This browser cannot decode ${viewing.entry.name} from the local copy. ` +
                    'The bytes are intact in your storage — download it and open it in a player such as VLC.',
                detail:
                    `media error code ${el.error?.code ?? 0}, networkState ${el.networkState}, ` +
                    `readyState ${el.readyState}. The stream did not answer, so HCloud fetched a ` +
                    `local copy through the reader (size-verified, ${fmtBytes(viewing.entry.size)}) — ` +
                    'the player still cannot decode those bytes, so the failure is decoding, not delivery.',
                downloadHelps: true,
                probe: {
                    ok: true,
                    status: 200,
                    statusText: 'local copy',
                    contentRange: null,
                    contentType: viewing.entry.mimeType ?? null,
                    bytes: viewing.entry.size,
                    expectedBytes: viewing.entry.size,
                    stage: null,
                    error: null,
                    elapsedMs: 0,
                    transportName: 'local copy (reader)',
                },
            });
            return;
        }
        // The probe is passed explicitly: @hcloud/core takes it as a required
        // argument so the core package stays free of the web bridge import.
        const failure = await classifyMediaFailure(el, viewing.entry.manifest, selfTestBridge);
        if (isTauriShell()) {
            const seam = getSeamStatus();
            if (seam.state === 'failed') {
                setMediaFailure({
                    ...failure,
                    detail:
                        `${failure.detail} Range seam: ${seam.detail}` +
                        (seam.reason ? ` (${seam.reason})` : '') +
                        ' — the bridge fallback is in use.',
                });
                return;
            }
        }
        if (shouldAutoFallback(failure.kind) && !memorySrc && !playbackDownloadOnly) {
            const mediaKind =
                viewing.plan.mode.kind === 'video'
                    ? 'video'
                    : viewing.plan.mode.kind === 'audio'
                      ? 'audio'
                      : viewing.plan.mode.kind === 'image'
                        ? 'image'
                        : viewing.plan.mode.kind === 'pdf'
                          ? 'pdf'
                          : 'other';
            setPlaybackNote('The stream did not answer — fetching a local copy…');
            try {
                const source = await resolveWebPlaybackSource(
                    {
                        id: viewing.plan.manifestId,
                        name: viewing.plan.fileName,
                        size: viewing.entry.size,
                        mimeType: viewing.entry.mimeType,
                    },
                    mediaKind,
                    {
                        forceReader: true,
                        onProgressiveUrl: (u) => {
                            setMemorySrc((prev) => {
                                if (prev) URL.revokeObjectURL(prev);
                                return u.url;
                            });
                        },
                    }
                );
                applyPlaybackSource(source);
                if (source.kind !== 'download-only') {
                    setMediaFailure(null);
                    return;
                }
                // download-only: the note already explains why the file
                // cannot play in the viewer; the card below adds the
                // transport failure that led here.
            } catch (err) {
                // The reader path failed too — report the ORIGINAL transport
                // failure, with the reader error appended, not a bare retry.
                setMediaFailure({
                    ...failure,
                    detail: `${failure.detail} The local-copy fallback also failed: ${describe(err)}`,
                });
                return;
            }
        }
        setMediaFailure(failure);
    }, [viewing, memorySrc, playbackDownloadOnly, applyPlaybackSource]);

    /**
     * The view, memoised.
     *
     * `selectView` sorts, so recomputing it on every render would re-sort the whole folder
     * every time an upload progress tick arrives — and one of the gate criteria is a 10 000
     * file folder at 60 fps. It depends only on these four things.
     */
    const view = useMemo(
        () => selectView({ loading, failure, entries: withLiveGhosts(entries, parentId), parentId, query, sort }),
        [loading, failure, entries, parentId, query, sort, withLiveGhosts]
    );

    /**
     * Starred / Shared ride the SAME list rendering as Files: they are
     * selectView results over the whole account, with their own honest empty
     * copy. Home IS the Files root listing, plus the Recents grid and
     * quick-access chips rendered below — so `view` stays the list for Home.
     */
    const starredView = useMemo(
        () =>
            navView === 'starred'
                ? selectView({
                      loading: allLoading,
                      failure: null,
                      entries: starredEntries(withLiveGhosts(allEntries), starred),
                      parentId: null,
                      query,
                      sort,
                      empty: {
                          title: 'Nothing starred yet',
                          detail: 'Open a file or folder’s ⋯ menu and choose Star to pin it here.',
                      },
                  })
                : null,
        [navView, allLoading, allEntries, starred, query, sort, withLiveGhosts]
    );
    const sharedView = useMemo(
        () =>
            navView === 'shared'
                ? selectView({
                      loading: allLoading,
                      failure: null,
                      entries: sharedEntries(withLiveGhosts(allEntries), sharedShares, Date.now()),
                      parentId: null,
                      query,
                      sort,
                      empty: {
                          title: 'Nothing shared yet',
                          detail: 'Open a file, choose Share from its ⋯ menu, and copy the link — files you share appear here until the link expires or is revoked.',
                      },
                  })
                : null,
        [navView, allLoading, allEntries, sharedShares, query, sort, withLiveGhosts]
    );
    const displayView = navView === 'starred' ? starredView ?? view : navView === 'shared' ? sharedView ?? view : view;
    const displayEntries = displayView.kind === 'list' ? displayView.entries : entries;
    /**
     * v1.2.2 (issue 8): unfinished uploads live in their own collapsible
     * section above the main list, not as rows in it — fifteen
     * "interrupted — 0 of N pieces" cards bury the files. The section
     * starts collapsed so the list is clean; the header count still
     * points at it. Nothing is discarded: Resume and Discard stay on
     * each card, and Discard still asks first.
     */
    const [unfinishedOpen, setUnfinishedOpen] = useState(false);
    const unfinishedEntries =
        displayView.kind === 'list'
            ? displayView.entries.filter((e) => uploadProgress(e).interrupted)
            : [];
    const listEntries =
        displayView.kind === 'list'
            ? displayView.entries.filter((e) => !uploadProgress(e).interrupted)
            : [];

    /**
     * One file row (v1.2.2, issue 8): extracted from the list render so the
     * main list and the Unfinished uploads section share it — one row
     * definition, two lists, no drift between them.
     */
    const renderFileRow = (entry: IndexEntry) => {
        const progress = uploadProgress(entry);
        const kind = thumbKind(entry);
        const isFolder = entry.kind === 'folder';
        const isSelected = selected.has(entry.id);
        const isDropTarget = dropTarget === entry.id;
        return (
            <li
                key={entry.id}
                data-selected={isSelected ? 'true' : undefined}
                /*
                 * Drag-to-move, and why the row menu still has "Move to…".
                 * A drag is unusable on touch and with a keyboard, so it is
                 * an accelerator and never the only route. `draggable` on
                 * the <li> rather than the button, or the browser drags the
                 * button's text instead of the row.
                 */
                draggable
                onDragStart={(e) => {
                    const ids = targetsFor(entry).map((t) => t.id);
                    draggedIds.current = ids;
                    e.dataTransfer.effectAllowed = 'move';
                    // Written for completeness; the drop reads the ref,
                    // because getData() is empty during dragover.
                    e.dataTransfer.setData('text/plain', ids.join(','));
                }}
                onDragEnd={() => {
                    draggedIds.current = [];
                    setDropTarget(null);
                }}
                onDragOver={(e) => {
                    // Only a folder, and never the row being dragged.
                    if (!isFolder || draggedIds.current.length === 0) return;
                    if (draggedIds.current.includes(entry.id)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    setDropTarget(entry.id);
                }}
                onDragLeave={() => {
                    if (isDropTarget) setDropTarget(null);
                }}
                onDrop={(e) => {
                    if (draggedIds.current.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const ids = draggedIds.current;
                    draggedIds.current = [];
                    void applyDrop(entry, ids);
                }}
                className={`hc-file-row ${isDropTarget ? 'is-drop' : ''} ${isSelected ? 'is-selected' : ''}${vanishing.has(entry.id) ? ' hc-vanishing' : ''}`}
            >
                <button
                    /*
                     * Click selects, double-click opens — the Explorer and
                     * Finder convention, and the only one under which a
                     * multi-select is reachable with a mouse at all. On
                     * touch there is no second click worth waiting for, so
                     * `pointerType` decides and a tap opens straight away.
                     */
                    onPointerDown={(e) => {
                        lastPointerType.current = e.pointerType || 'mouse';
                    }}
                    onClick={(e) => onRowClick(entry, e)}
                    onDoubleClick={() => void activate(entry)}
                    disabled={opening !== null}
                    aria-busy={opening === entry.id}
                    /* `aria-pressed`, not `aria-selected`: this is a
                       button, and aria-selected is only meaningful
                       inside a listbox or grid. A click toggles the
                       row into the selection, which is exactly what a
                       pressed state means. */
                    aria-pressed={isSelected}
                    title={
                        isFolder
                            ? `${entry.name} — double-click to open`
                            : `${entry.name} — double-click to open, or drag onto a folder to move`
                    }
                    className="min-w-0 flex-1 text-left disabled:opacity-60"
                >
                    {/* Folders are a filled tile; media files with a ready
                        stream get a real client-side thumbnail from their
                        own bytes (see RowThumb), everything else an
                        outlined glyph tile. */}
                    <RowThumb
                        kind={kind}
                        url={thumbUrls.get(entry.id) ?? null}
                        capture={thumbCaptures.get(entry.id) ?? undefined}
                        name={entry.name}
                    />
                    <span className="hc-row-name">
                        <span
                            className={`hc-file-name ${
                                isFolder ? 'is-folder' : ''
                            }`}
                        >
                            {entry.name}
                        </span>
                        <span className="hc-row-meta">
                            {isFolder ? 'Folder' : fmtBytes(entry.size)}
                            {' · '}
                            {fmtDate(entry.updatedAt || entry.createdAt)}
                            {!isFolder && <> · {displayKind(entry)}</>}
                        </span>
                        {progress.interrupted && (
                            <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-amber-600">
                                <AlertTriangle size={10} aria-hidden />
                                interrupted — {progress.ackedParts} of{' '}
                                {progress.totalParts} pieces already stored (
                                {fmtBytes(progress.durableBytes)})
                            </span>
                        )}
                    </span>
                    {opening === entry.id && (
                        <Loader2 size={15} className="shrink-0 animate-spin text-primary" aria-hidden />
                    )}
                </button>
                {/* Size and Modified are their own grid columns, not a
                    caption under the name, so the column header above
                    them stays aligned. They are data cells, not part of
                    the open target. */}
                <span className="hc-row-size" title={isFolder ? 'Folder — no size of its own' : fmtBytes(entry.size)}>
                    {isFolder ? '—' : fmtBytes(entry.size)}
                </span>
                <span className="hc-row-date" title={fmtDate(entry.updatedAt || entry.createdAt)}>{fmtDate(entry.updatedAt || entry.createdAt)}</span>
                <span className="hc-row-kind">{displayKind(entry)}</span>
                {/* One ⋯ button, not nine inline actions. Every
                    per-file action (Open, Share, Resume, Download,
                    Star, Rename, Move, Details, Trash) lives in
                    the menu FileMenu renders; the row stays name
                    + tile + size + date. The handlers are the
                    same callbacks the inline buttons called — the
                    wiring moved, the operations did not. The menu
                    trigger stays a sibling of the row button, as
                    the inline buttons were: a button inside a
                    button is invalid and unreachable by keyboard. */}
                <div className="hc-file-actions">
                    {/* Track D (screenshots 29 Nov 2026): an interrupted
                        upload is a broken state, not a file to browse —
                        its Resume and Discard live HERE, on the card,
                        not only in the ⋯ menu. The header's "N uploads
                        unfinished" count points at these cards, and a
                        bare count with no way to act was the bug. Resume
                        reuses askToResume (file picker → checkResume →
                        resumeUpload); Discard reuses the trash confirm
                        (trashPlanMany) — the bytes already in Telegram
                        stay held until Delete forever, as the confirm
                        says. Both render only on interrupted rows, so the
                        one-⋯-button row rule still holds everywhere else. */}
                    {progress.interrupted && (
                        <>
                            <button
                                type="button"
                                onClick={() => askToResume(entry)}
                                className="btn-sm-ghost !px-2 !py-1 !text-[11px]"
                                aria-label={`Resume upload of ${entry.name}`}
                                title={interruptedNote(entry) ?? `Resume ${entry.name}`}
                            >
                                <RotateCcw size={11} aria-hidden /> Resume
                            </button>
                            <button
                                type="button"
                                onClick={() =>
                                    setConfirming({
                                        entries: [entry],
                                        plan: trashPlanMany([entry], UNDO_WINDOW_MS.trash),
                                    })
                                }
                                className="btn-sm-ghost !border-destructive/30 !px-2 !py-1 !text-[11px] !text-destructive hover:!bg-destructive/10"
                                aria-label={`Discard interrupted upload of ${entry.name}`}
                                title={`Discard the interrupted upload of ${entry.name} — the unfinished entry moves to Trash`}
                            >
                                <Trash2 size={11} aria-hidden /> Discard
                            </button>
                        </>
                    )}
                    <FileMenu
                        label={`More actions for ${entry.name}`}
                        items={menuItemsFor(entry)}
                    />
                </div>
            </li>
        );
    };


    /**
     * Per-row thumbnail URLs, memoised on the listing. thumbUrlFor builds the URL
     * through the one sanctioned constructor in filesView.ts, so this page still
     * contains no direct URL-builder call — the structural test keeps that true.
     * Rows without a viewable plan (folders, docs, gate not ready) map to null and
     * render their glyph.
     */
    const thumbUrls = useMemo(() => {
        const gate = buildStreamGate();
        const map = new Map<string, string | null>();
        if (displayView.kind === 'list') {
            for (const entry of displayView.entries) {
                map.set(entry.id, thumbUrlFor(entry, gate));
            }
        }
        // Batch 4I integration (item 8): the listing above excludes trash
        // rows, so trashed images showed a generic icon. Trash rows ride
        // the same map — withTrashGhosts, so a row mid-vanish keeps its
        // thumbnail until the animation finishes.
        for (const entry of withTrashGhosts(trashRows)) {
            if (!map.has(entry.id)) map.set(entry.id, thumbUrlFor(entry, gate));
        }
        return map;
    }, [displayView, trashRows, withTrashGhosts, buildStreamGate]);

    /**
     * Per-row thumbnail captures (video poster frames, PDF first pages),
     * memoised on the same listing as thumbUrls plus the Recents grid,
     * which draws from allEntries rather than the folder being viewed.
     * thumbCaptureFor only describes the capture — no bytes move until the
     * tile is visible, and the capture service runs one at a time.
     */
    const thumbCaptures = useMemo(() => {
        const gate = buildStreamGate();
        const map = new Map<string, ThumbCapture>();
        const seen = new Set<string>();
        const add = (entry: IndexEntry) => {
            if (seen.has(entry.id)) return;
            seen.add(entry.id);
            const capture = thumbCaptureFor(entry, gate);
            if (capture) map.set(entry.id, capture);
        };
        if (displayView.kind === 'list') {
            for (const entry of displayView.entries) add(entry);
        }
        for (const recent of recentEntries(allEntries, { limit: RECENTS_GRID_LIMIT })) add(recent);
        return map;
    }, [displayView, allEntries, buildStreamGate]);

    /* ── Selection, drag-move and keyboard. Decisions in filesView.ts. ── */

    /** The order the user can actually see — what a shift-range is defined over. */
    const visibleOrder = useMemo(
        () => (displayView.kind === 'list' ? displayView.entries.map((e) => e.id) : []),
        [displayView]
    );
    /* In Files, selection resolves against the folder (unchanged behaviour,
       including rows filtered out by the search box). In Starred/Shared it
       resolves against what is actually displayed, or the actions would
       silently do nothing for entries that live in another folder. */
    const selectedEntries = selectedEntriesIn(navView === 'files' ? entries : displayEntries, selected);
    const actions = selectionActions(selectedEntries);

    /**
     * Click a row.
     *
     * 🔴 CLICK SELECTS, DOUBLE-CLICK OPENS — except on touch, where there is no
     * double-click worth waiting for and a tap must just work. `pointerType` is recorded on
     * pointer-down because a `click` event does not carry it.
     */
    const lastPointerType = useRef<string>('mouse');

    const onRowClick = useCallback(
        (entry: IndexEntry, e: React.MouseEvent) => {
            if (lastPointerType.current === 'touch') {
                void activate(entry);
                return;
            }
            const modifier: SelectionModifier = e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'none';
            const next = selectionAfterClick(selected, anchorId, entry.id, modifier, visibleOrder);
            setSelected(next.selected);
            setAnchorId(next.anchor);
        },
        [selected, anchorId, visibleOrder, activate]
    );

    /** Act on the whole selection, or on one row when that row is not part of it. */
    const targetsFor = useCallback(
        (entry: IndexEntry): IndexEntry[] =>
            selected.has(entry.id) && selectedEntries.length > 0 ? selectedEntries : [entry],
        [selected, selectedEntries]
    );

    /**
     * Download a file to disk.
     *
     * Goes through `planClick` like every other byte-bearing action, so the gate decides
     * and this page never constructs a stream URL. An anchor rather than `fetch`: the
     * Service Worker streams the response and the browser writes it to disk as it arrives,
     * which is what makes a 3.4 GB file possible without holding it in memory.
     */
    const downloadOne = useCallback(async (entry: IndexEntry) => {
        if (entry.kind === 'folder') return;
        try {
            if (supportsMtprotoWorker()) await getMtprotoClient();
            const plan = planClick(
                entry,
                buildStreamGate()
            );
            if (plan.kind === 'blocked') {
                setRefused(plan);
                return;
            }
            if (plan.kind === 'not-ready') {
                setNotReady(plan);
                return;
            }
            if (plan.kind === 'open-folder') return;
            await saveDownload(entry, plan.downloadUrl, plan.fileName);
        } catch (err) {
            await handleSessionRevocation(err);
            throw err;
        }
    }, [saveDownload, buildStreamGate]);

    /**
     * Download several.
     *
     * Sequential, with a gap between clicks: a browser that is handed ten synchronous
     * anchor clicks keeps one or two and silently drops the rest, and there is no event to
     * tell us which. One at a time is slower and complete.
     */
    const downloadMany = useCallback(
        async (rows: readonly IndexEntry[]) => {
            setOpenError(null);
            try {
                for (const row of rows) {
                    if (row.kind !== 'file') continue;
                    await downloadOne(row);
                    await new Promise((r) => setTimeout(r, 400));
                }
            } catch (err) {
                setOpenError(describe(err));
            }
        },
        [downloadOne]
    );

    /**
     * The one ⋯ menu per file (feedback round 3, item 8). Every per-file
     * action that used to sit inline under the row lives here — Open, Share,
     * Resume upload, Download, Star, Rename, Move to…, Details, Move to
     * Trash — each calling the same handler its inline button called. The
     * wiring moved; no operation changed. Trash still opens the existing
     * confirm flow (Track A owns the trash operation itself).
     */
    const menuItemsFor = (entry: IndexEntry): FileMenuItem[] => {
        const isFolder = entry.kind === 'folder';
        const rows = targetsFor(entry);
        const items: FileMenuItem[] = [
            {
                id: 'open',
                label: isFolder ? `Open folder ${entry.name}` : `Open ${entry.name}`,
                icon: <Eye size={15} aria-hidden />,
                onSelect: () => void activate(entry),
            },
        ];
        if (!isFolder) {
            items.push({
                id: 'share',
                label: `Share ${entry.name}`,
                title: `Share ${entry.name} — copy link or create a public link`,
                icon: <Link2 size={15} aria-hidden />,
                onSelect: () => void activate(entry),
            });
        }
        if (isResumable(entry)) {
            items.push({
                id: 'resume',
                label: `Resume upload of ${entry.name}`,
                title: interruptedNote(entry) ?? `Resume ${entry.name}`,
                icon: <RotateCcw size={15} aria-hidden />,
                onSelect: () => askToResume(entry),
            });
        }
        if (!isFolder) {
            items.push({
                id: 'download',
                label: `Download ${entry.name}`,
                title: `Download ${entry.name} to this device`,
                icon: <Download size={15} aria-hidden />,
                onSelect: () => void downloadOne(entry),
            });
        }
        items.push(
            {
                id: 'star',
                label: starred.has(entry.id) ? `Remove star from ${entry.name}` : `Star ${entry.name}`,
                icon: (
                    <Star
                        size={15}
                        aria-hidden
                        fill={starred.has(entry.id) ? 'currentColor' : 'none'}
                        className={starred.has(entry.id) ? 'text-amber-500' : undefined}
                    />
                ),
                checked: starred.has(entry.id),
                onSelect: () => setStarred((prev) => toggleStarred(prev, entry.id)),
            },
            {
                id: 'rename',
                label: `Rename ${entry.name}`,
                title: `Rename ${entry.name} (F2)`,
                icon: <Pencil size={15} aria-hidden />,
                onSelect: () => setRenaming({ entry, value: entry.name }),
            },
            {
                id: 'move',
                label: `Move ${entry.name} to another folder`,
                icon: <FolderInput size={15} aria-hidden />,
                onSelect: () =>
                    setMoving({
                        entries: rows,
                        targets: moveTargetsForMany(rows, folders),
                    }),
            },
            {
                id: 'details',
                label: `Details for ${entry.name}`,
                title: `Details for ${entry.name} (I)`,
                icon: <Info size={15} aria-hidden />,
                onSelect: () => setDetailsEntry(entry),
            },
            {
                id: 'trash',
                label: `Move ${entry.name} to Trash`,
                icon: <Trash2 size={15} aria-hidden />,
                danger: true,
                onSelect: () =>
                    setConfirming({
                        entries: rows,
                        plan: trashPlanMany(rows, UNDO_WINDOW_MS.trash),
                    }),
            },
        );
        return items;
    };

    /** A folder we already hold, by id. Used to turn a breadcrumb id into a drop target. */
    const findFolder = useCallback(
        (id: string): IndexEntry | null => {
            for (const folder of folders) if (folder.id === id) return folder;
            for (const entry of entries) if (entry.id === id && entry.kind === 'folder') return entry;
            return null;
        },
        [folders, entries]
    );

    /**
     * Move everything dragged onto a folder row.
     *
     * `dropVerdict` refuses a cycle BEFORE anything moves. The index refuses it too, but by
     * then the drop has landed and the error arrives over a UI that already animated it.
     */
    const applyDrop = useCallback(
        async (target: IndexEntry | null, draggedIds: readonly string[]) => {
            setDropTarget(null);
            const verdict = dropVerdict(draggedIds, target, [...entries, ...folders]);
            if (verdict.kind === 'refused') {
                notify(`That move was refused: ${verdict.reason}.`, 'error');
                return;
            }
            const index = indexRef.current;
            if (!index) {
                setManageError('Move failed: the file index is not open on this device.');
                return;
            }
            setManageError(null);
            try {
                for (const id of verdict.ids) await index.move(id, verdict.targetId);
                notify(`${verdict.label}.`);
                setSelected(new Set());
                setAnchorId(null);
                await load(parentId);
            } catch (err) {
                setManageError(`That could not be moved: ${describe(err)}`);
            }
        },
        [entries, folders, load, parentId, notify]
    );

    /**
     * What a row drag is carrying.
     *
     * A ref, not `dataTransfer`: `getData` returns '' during `dragover` by design, so a
     * highlight that asks the drag what it holds never appears. The ids are written to
     * `dataTransfer` as well, which is what makes the drop itself work if this component
     * re-mounts mid-drag.
     */
    const draggedIds = useRef<string[]>([]);

    /**
     * Keyboard: F2 renames, Delete trashes, Escape clears.
     *
     * Ignored while a text field has focus, or F2 inside the rename box would reopen the
     * box the user is already typing in.
     *
     * The selection is read through a REF rather than a dependency: `selectedEntries` is a
     * fresh array on every render, so depending on it would tear down and re-add a window
     * listener on every keystroke anywhere on the page.
     */
    const selectionRef = useRef<IndexEntry[]>([]);
    selectionRef.current = selectedEntries;
    const detailsEntryRef = useRef<IndexEntry | null>(null);
    detailsEntryRef.current = detailsEntry;

    useEffect(() => {
        const onCmdK = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
                e.preventDefault();
                setCmdkOpen((v) => !v);
            }
        };
        window.addEventListener('keydown', onCmdK);
        return () => window.removeEventListener('keydown', onCmdK);
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement | null)?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            // `/` focuses search, the shortcut every file manager has. Nobody types a
            // slash into a drive, and the hint sits inside the field so it is discoverable.
            if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && searchRef.current) {
                e.preventDefault();
                searchRef.current.focus();
                return;
            }
            if (e.key === 'Escape') {
                if (detailsEntryRef.current) {
                    setDetailsEntry(null);
                    return;
                }
                setSelected(new Set());
                setAnchorId(null);
                return;
            }
            if ((e.key === 'i' || e.key === 'I') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const rows = selectionRef.current;
                if (rows.length > 0) {
                    e.preventDefault();
                    setDetailsEntry(rows[0]);
                }
                return;
            }
            const rows = selectionRef.current;
            if (rows.length === 0) return;
            if (e.key === 'F2' && rows.length === 1) {
                e.preventDefault();
                setRenaming({ entry: rows[0], value: rows[0].name });
            }
            if (e.key === 'Delete') {
                e.preventDefault();
                setConfirming({ entries: rows, plan: trashPlanMany(rows, UNDO_WINDOW_MS.trash) });
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (!detailsEntry) {
            setDetailsShares(null);
            return;
        }
        let cancelled = false;
        (async () => {
            try {
                const index = indexRef.current ?? (await getFileIndex());
                indexRef.current = index;
                const shares = await index.listShares(detailsEntry.id);
                if (!cancelled) setDetailsShares(shares);
            } catch {
                if (!cancelled) setDetailsShares(null);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [detailsEntry]);

    /* The pane follows navigation: leaving the folder (or trashing the entry)
       closes it, so it never shows a stale file. */
    useEffect(() => {
        if (detailsEntry && navView === 'files' && !showTrash && !entries.some((e) => e.id === detailsEntry.id)) {
            setDetailsEntry(null);
        }
    }, [entries, detailsEntry, showTrash, navView]);

    /* The heading and one honest line beneath it: where you are, what is here, how
       much is actually stored. The meta is scoped to the view in front of the
       user. Home IS the account overview, so it keeps the account total; every
       other view states its own counts and its own bytes — the old code appended
       the whole account's totals inside a folder and into empty Starred/Shared,
       which is how a two-PDF folder read "9.39 GB stored" and an empty Starred
       read "13 files · 2 folders · 9.39 GB stored".
       Track D (29 Nov 2026): that scoping was still half-wrong — the
       counts were the folder's while the bytes and the sidebar were
       the account's, so Home read "3 folders · 16 files" against the
       sidebar's "24 files". At the account root the header now shows
       the account totals; inside a folder the counts stay view-scoped
       but are labelled "in this folder". */
    /* Batch 4I integration (item 7): all-zero totals are only facts once
       the channel sync has settled — the same rule AccountPage applies
       (Batch 4I item 3). While the sync is still running, zeros stay a
       loading state, never a claim. */
    const totalsUnconfirmed =
        totals !== null &&
        totals.files === 0 &&
        totals.folders === 0 &&
        totals.bytes === 0 &&
        totals.trashedBytes === 0 &&
        totals.uploading === 0 &&
        (totals.trashedFiles ?? 0) === 0 &&
        (totals.trashedFolders ?? 0) === 0 &&
        idx?.syncing === true;
    const storageLine = totals ? totalsLine(totals) : null;
    const pageTitle = showTrash
        ? 'Trash'
        : navView === 'home'
          ? 'Home'
          : navView === 'starred'
            ? 'Starred'
            : navView === 'shared'
              ? 'Shared'
              : navView === 'account'
                ? 'Account'
                : crumbs.length > 0
                ? crumbs[crumbs.length - 1].name
                : 'My Files';
    /* Track D (screenshots 29 Nov 2026): the header counted the current
       folder's direct children while the sidebar and Account counted the
       whole account, so Home read "3 folders · 16 files" against the
       sidebar's "24 files". At the account root (Home, or My Files with
       no folder open) the header is the account overview, so it shows the
       same account totals the sidebar shows (totalsLine.counts) — never
       the folder listing's summary. Inside a folder the view-scoped counts
       stay, labelled "in this folder" by folderScopedSummary. A live search
       keeps its own summary in both places: the totals would ignore the
       filter. */
    const atAccountRoot =
        (navView === 'home' || navView === 'files') && parentId === null && query.trim().length === 0;
    const pageMeta = showTrash
        ? trashRows.length === 0
            ? 'Trash is empty'
            : `${trashRows.length} item${trashRows.length === 1 ? '' : 's'} in Trash${storageLine && !totalsUnconfirmed ? ` · ${storageLine.trashed}` : ''}`
        : navView === 'account'
          ? totals && !totalsUnconfirmed
              ? `${totals.files} file${totals.files === 1 ? '' : 's'} · ${totalsLine(totals).stored}`
              : 'Your account'
          : displayView.kind === 'list'
            ? atAccountRoot && storageLine && !totalsUnconfirmed
                ? `${storageLine.counts} · ${storageLine.stored}${storageLine.uploading ? ` · ${storageLine.uploading}` : ''}`
                : navView === 'home'
                  ? `${displayView.summary}${storageLine && !totalsUnconfirmed ? ` · ${storageLine.stored}` : ''}${storageLine?.uploading ? ` · ${storageLine.uploading}` : ''}`
                  : navView === 'files' && parentId !== null
                    ? `${folderScopedSummary(displayView.summary, query)} · ${fmtBytes(displayView.bytes)}${storageLine?.uploading ? ` · ${storageLine.uploading}` : ''}`
                    : `${displayView.summary} · ${fmtBytes(displayView.bytes)}${storageLine?.uploading ? ` · ${storageLine.uploading}` : ''}`
            : navView === 'starred'
              ? '0 starred files'
              : navView === 'shared'
                ? '0 shared files'
                : query.trim().length > 0
                  ? `No matches for "${query.trim()}"`
                  /* v1.2.1 (30 Nov 2026, issue 7): an empty listing with
                     unsettled totals used to read "0 folders · 0 files ·
                     0 B" — a zero claim while the sync is still running,
                     which the Account branch already guards. Until the
                     totals settle the honest text is that a sync is running. */
                  : !totals || totalsUnconfirmed
                    ? 'Syncing…'
                    : '0 folders · 0 files · 0 B';

    /*
     * First-run onboarding (29 Nov 2026): the three checklist signals,
     * all detected from real state. `uploaded` is any file in the
     * account; `shared` is any public link the user created (the owner's
     * records in localStorage — `sharedShares` is only loaded on the
     * Shared view, so it is not a signal here); `pinSet` is the IndexedDB
     * lock record, re-checked when Settings closes.
     */
    const onboardingUploaded = allEntries.some((e) => e.kind === 'file');
    const onboardingShared = Object.keys(loadPublicShares()).length > 0;

    /* Eligibility is sticky and decided once, when the totals settle: a
       syncing account reads as empty, so `totalsUnconfirmed` must be
       false before the zeros are facts (Batch 4I rule). */
    useEffect(() => {
        if (onboardingEligible || onboardingFlag !== 'unseen') return;
        if (!totals || totalsUnconfirmed) return;
        if (
            checkOnboardingEligible({
                flag: onboardingFlag,
                files: totals.files,
                folders: totals.folders,
                syncSettled: !totalsUnconfirmed,
            })
        ) {
            setOnboardingEligible(true);
        }
    }, [totals, totalsUnconfirmed, onboardingFlag, onboardingEligible]);

    /* Whether the welcome card is actually on screen right now — the empty
       state below reads it so it does not repeat the card's primary CTA. */
    const onboardingVisible = onboardingEligible && onboardingFlag === 'unseen';

    /* The PIN signal: re-checked on mount and whenever Settings closes. */
    useEffect(() => {
        let cancelled = false;
        void hasLockParams()
            .then((v) => {
                if (!cancelled) setPinSet(v);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [pinRefreshKey]);

    /* Retire the card the moment all three are done — the flag, not a
       render condition, is what keeps it gone for good. */
    useEffect(() => {
        if (!onboardingEligible || onboardingFlag !== 'unseen') return;
        if (
            allChecklistDone({
                uploaded: onboardingUploaded,
                shared: onboardingShared,
                pinSet,
            })
        ) {
            writeOnboardingFlag('done');
            setOnboardingFlag('done');
        }
    }, [onboardingEligible, onboardingFlag, onboardingUploaded, onboardingShared, pinSet]);

    return (
        <div
            className={`hc-app${detailsEntry ? ' has-details' : ''}${sidebarCollapsed ? ' is-collapsed' : ''}`}
            data-view={viewMode}
            data-density={density}
            /*
             * Drag-and-drop over the WHOLE page rather than a small target.
             *
             * `dragover` must call preventDefault or the browser navigates away to the
             * dropped file — the default action for a drop on a document is to open it, and
             * a half-written upload page that loses the user's session to a stray drag is
             * worse than having no drag support at all. `isFileDrag` reads `types` rather
             * than `items`, which is empty during dragover in some browsers.
             */
            onDragOver={(e) => {
                if (!isFileDrag(e.dataTransfer?.types as unknown as string[])) return;
                e.preventDefault();
                if (!showTrash) setDragging(true);
            }}
            onDragLeave={(e) => {
                // Only when the pointer leaves the page, not when it crosses a child.
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDragging(false);
            }}
            onDrop={async (e) => {
                if (!isFileDrag(e.dataTransfer?.types as unknown as string[])) return;
                e.preventDefault();
                setDragging(false);
                if (showTrash) return;
                // Windows round 2 item 4: a dropped FOLDER is not in
                // `dataTransfer.files` — the flat list holds the folder itself
                // as a zero-byte entry, which the flat planner refuses. Walk
                // the entries instead; every file comes back with the path
                // it had inside the drop, and the folder flow creates the
                // structure. A drop the entry API cannot read (an old
                // browser) falls back to the flat list, as before.
                const dropped = await collectDroppedFiles(Array.from(e.dataTransfer?.items ?? []));
                if (dropped.length > 0) {
                    const files = dropped.map((d) => d.file);
                    if (droppedFilesNeedFolderFlow(dropped)) {
                        void onFolderPick(files);
                    } else {
                        enqueue(files);
                    }
                    return;
                }
                enqueue(Array.from(e.dataTransfer.files));
            }}
        >
            {/*
              * The pickers. Both are hidden inputs driven by buttons, and the SECOND one
              * exists because resume cannot reuse the first: a browser cannot re-open a File
              * across a reload, so resuming means asking the user to point at the same file
              * again. `value` is cleared on every change so picking the same file twice in a
              * row still fires.
              */}
            <input
                ref={pickRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                    enqueue(Array.from(e.target.files ?? []));
                    e.target.value = '';
                }}
            />
            {/* The folder picker: webkitdirectory is non-standard but works in every
                Chromium/Firefox/Safari build that matters; React passes it through. */}
            <input
                ref={folderPickRef}
                type="file"
                hidden
                {...({ webkitdirectory: '', directory: '' } as unknown as React.InputHTMLAttributes<HTMLInputElement>)}
                onChange={(e) => {
                    void onFolderPick(Array.from(e.target.files ?? []));
                    e.target.value = '';
                }}
            />
            <input
                ref={resumeRef}
                type="file"
                hidden
                onChange={(e) => {
                    onResumePick(e.target.files);
                    e.target.value = '';
                }}
            />

            {dragging && (
                <div className="hc-drop-overlay">
                    <div className="hc-drop-frame" />
                    <div className="hc-drop-card">
                        <span className="icon-tile">
                            <UploadCloud />
                        </span>
                        <p className="hc-drop-title">
                            Drop to upload into {crumbs.length > 0 ? crumbs[crumbs.length - 1].name : 'My Files'}
                        </p>
                        <p className="hc-drop-detail">Every byte stays in your own account.</p>
                    </div>
                </div>
            )}

            <aside className="hc-sidebar" aria-label="Drive sidebar">
                <div className="hc-sidebar-brand">
                    <Logo size={30} />
                    <button
                        type="button"
                        className="hc-sidebar-collapse"
                        onClick={() => setSidebarCollapsed((v) => !v)}
                        aria-expanded={!sidebarCollapsed}
                        aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    >
                        {sidebarCollapsed ? (
                            <PanelLeftOpen size={15} aria-hidden />
                        ) : (
                            <PanelLeftClose size={15} aria-hidden />
                        )}
                    </button>
                </div>
                <button
                    type="button"
                    className="hc-upload-btn hc-sidebar-upload"
                    onClick={() => pickRef.current?.click()}
                    title="Upload files to this folder"
                >
                    <Upload aria-hidden /> <span>Upload</span>
                </button>
                <nav className="hc-nav" aria-label="Main navigation">
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('home');
                            dismiss();
                        }}
                        aria-current={!showTrash && navView === 'home' ? 'page' : undefined}
                        className={`hc-nav-btn ${!showTrash && navView === 'home' ? 'is-active' : ''}`}
                    >
                        <Home aria-hidden /> <span>Home</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('starred');
                            dismiss();
                        }}
                        aria-current={!showTrash && navView === 'starred' ? 'page' : undefined}
                        className={`hc-nav-btn ${!showTrash && navView === 'starred' ? 'is-active' : ''}`}
                    >
                        <Star aria-hidden /> <span>Starred</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('shared');
                            dismiss();
                        }}
                        aria-current={!showTrash && navView === 'shared' ? 'page' : undefined}
                        className={`hc-nav-btn ${!showTrash && navView === 'shared' ? 'is-active' : ''}`}
                    >
                        <Users aria-hidden /> <span>Shared</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('files');
                            navigate(null);
                            dismiss();
                        }}
                        aria-current={!showTrash && navView === 'files' ? 'page' : undefined}
                        className={`hc-nav-btn ${!showTrash && navView === 'files' ? 'is-active' : ''}`}
                    >
                        <Files aria-hidden /> <span>My Files</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('account');
                            dismiss();
                        }}
                        aria-current={!showTrash && navView === 'account' ? 'page' : undefined}
                        className={`hc-nav-btn ${!showTrash && navView === 'account' ? 'is-active' : ''}`}
                    >
                        <User aria-hidden /> <span>Account</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(true);
                            dismiss();
                        }}
                        aria-current={showTrash ? 'page' : undefined}
                        className={`hc-nav-btn ${showTrash ? 'is-active' : ''}`}
                    >
                        <Trash2 aria-hidden /> <span>Trash</span>
                        {trashRows.length > 0 && <span className="hc-nav-badge">{trashRows.length}</span>}
                    </button>
                </nav>
                {totals && (() => {
                    // Batch 4I integration (item 7): no fake percentages —
                    // there is no quota, so a percent is a percentage of
                    // nothing. The Trash row counts items (a trashed folder
                    // holds 0 B and still counts); the note says there is no
                    // limit. While the sync is still running, all-zero
                    // totals are a loading state, not zeros (same rule as
                    // AccountPage, Batch 4I item 3).
                    if (totalsUnconfirmed) {
                        return (
                            <div className="hc-storage">
                                <p className="hc-storage-note" role="status">Storage is still loading…</p>
                            </div>
                        );
                    }
                    const line = totalsLine(totals);
                    const trashedCountKnown =
                        totals.trashedFiles !== undefined || totals.trashedFolders !== undefined;
                    const trashedCount = (totals.trashedFiles ?? 0) + (totals.trashedFolders ?? 0);
                    const trashValue = trashedCountKnown
                        ? `${trashedCount} item${trashedCount === 1 ? '' : 's'}${totals.trashedBytes > 0 ? ` · ${fmtBytes(totals.trashedBytes)}` : ''}`
                        : totals.trashedBytes > 0
                          ? fmtBytes(totals.trashedBytes)
                          : 'nothing';
                    return (
                        <div className="hc-storage">
                            <div className="hc-storage-top">
                                <span className="hc-storage-value">{line.stored}</span>
                                <span className="hc-storage-count">
                                    {totals.files} file{totals.files === 1 ? '' : 's'}
                                </span>
                            </div>
                            <div className="hc-storage-breakdown">
                                <div className="hc-storage-row">
                                    <span><i className="hc-legend-dot is-stored" aria-hidden />Stored</span>
                                    <span>{fmtBytes(totals.bytes)}</span>
                                </div>
                                <div className="hc-storage-row">
                                    <span><i className="hc-legend-dot is-trashed" aria-hidden />Trash</span>
                                    <span>{trashValue}</span>
                                </div>
                            </div>
                            <p className="hc-storage-note">No storage limit: your files live in your own storage, which has no quota — so there is no percentage to show.</p>
                        </div>
                    );
                })()}
                <div className="hc-sidebar-foot">
                    <p className="hc-device-note">
                        Stored in your own private storage. This list is read from your device; the bytes stay in your account.
                    </p>
                </div>
            </aside>

            <div className="hc-main">
                <header className="hc-topbar">
                    {navView === 'files' && (
                    <nav aria-label="Breadcrumb" className="hc-crumbs">
                        <ol className="hc-crumb-list">
                            {crumbTrail(crumbs).map((crumb, i) => (
                                <li key={crumb.id ?? 'root'} className="flex items-center gap-1">
                                    {i > 0 && <ChevronRight size={13} aria-hidden className="text-muted-foreground/60" />}
                                    <button
                                        onClick={() => navigate(crumb.id)}
                                        disabled={crumb.current}
                                        aria-current={crumb.current ? 'page' : undefined}
                                        onDragOver={(e) => {
                                            if (crumb.current || draggedIds.current.length === 0) return;
                                            e.preventDefault();
                                            setDropTarget(`crumb:${crumb.id ?? 'root'}`);
                                        }}
                                        onDragLeave={() => setDropTarget(null)}
                                        onDrop={(e) => {
                                            if (crumb.current || draggedIds.current.length === 0) return;
                                            e.preventDefault();
                                            e.stopPropagation();
                                            const ids = draggedIds.current;
                                            draggedIds.current = [];
                                            // The crumb carries an id, not an entry. `null` is the
                                            // root; a named crumb is looked up among the folders we
                                            // already hold so `dropVerdict` can walk its ancestry.
                                            const target = crumb.id === null ? null : findFolder(crumb.id);
                                            if (crumb.id !== null && !target) {
                                                setManageError('That folder is no longer in view — reload and try again.');
                                                return;
                                            }
                                            void applyDrop(target, ids);
                                        }}
                                        className={`hc-crumb ${crumb.current ? 'is-current' : ''} ${
                                            dropTarget === `crumb:${crumb.id ?? 'root'}` ? 'is-drop' : ''
                                        }`}
                                    >
                                        {crumb.name}
                                    </button>
                                </li>
                            ))}
                        </ol>
                    </nav>
                    )}

                    {/* Live name search over the current listing. The filtering decision
                        (substring, case-insensitive, blank = everything) is filterByQuery
                        in filesView.ts, so it is unit-tested, not just eyeballed. */}
                    {!showTrash && (
                        <div className="hc-search">
                            <div className="hc-search-field">
                                <Search size={13} className="hc-search-icon" />
                                <input
                                    ref={searchRef}
                                    type="search"
                                    value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                            setQuery('');
                                            e.currentTarget.blur();
                                        }
                                    }}
                                    placeholder={
                                        navView === 'starred'
                                            ? 'Search starred'
                                            : navView === 'shared'
                                              ? 'Search shared'
                                              : 'Search this folder'
                                    }
                                    aria-label={
                                        navView === 'starred'
                                            ? 'Search starred by name'
                                            : navView === 'shared'
                                              ? 'Search shared by name'
                                              : 'Search this folder by name'
                                    }
                                    aria-keyshortcuts="/"
                                    className="hc-search-input"
                                />
                                <kbd className="hc-search-kbd" aria-hidden>/</kbd>
                            </div>
                        </div>
                    )}

                    <div className="hc-top-actions">
                        {!showTrash && (
                            <div className="hc-view-toggle" role="group" aria-label="File view">
                                <button
                                    type="button"
                                    data-view-set="list"
                                    aria-pressed={viewMode === 'list'}
                                    aria-label="List view"
                                    title="List view"
                                    onClick={() => setViewMode('list')}
                                    className={`hc-view-btn ${viewMode === 'list' ? 'is-active' : ''}`}
                                >
                                    <List size={14} aria-hidden />
                                </button>
                                <button
                                    type="button"
                                    data-view-set="grid"
                                    aria-pressed={viewMode === 'grid'}
                                    aria-label="Grid view"
                                    title="Grid view"
                                    onClick={() => setViewMode('grid')}
                                    className={`hc-view-btn ${viewMode === 'grid' ? 'is-active' : ''}`}
                                >
                                    <LayoutGrid size={14} aria-hidden />
                                </button>
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={() => setCmdkOpen(true)}
                            className="btn-sm-ghost hc-cmdk-btn"
                            aria-label="Search all files and folders"
                            aria-keyshortcuts="Control+K Meta+K"
                            title="Search all files and folders (Ctrl/⌘ K)"
                        >
                            <Search size={13} aria-hidden /> Search
                            <kbd className="hc-kbd-inline" aria-hidden>⌘K</kbd>
                        </button>
                        <button
                            type="button"
                            onClick={() => setDensity((d) => nextDensity(d))}
                            className="btn-sm-ghost hc-density-btn"
                            aria-pressed={density === 'compact'}
                            title="Toggle row density — Compact rows are 44px; touch stays at 56px"
                        >
                            Density: {density === 'compact' ? 'Compact' : 'Comfortable'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowSettings(true)}
                            className="icon-btn hc-settings-btn"
                            aria-label="Settings"
                            title="Settings"
                        >
                            <Settings size={15} aria-hidden />
                        </button>
                        <ThemeToggle />
                        {/* v1.2.2 (issue 5): on a phone the bar is one row —
                            search + avatar + this menu. The view toggle,
                            Search-all, Density, Settings and theme live in
                            the menu there; on desktop the controls stay
                            inline and this trigger hides (see index.css). */}
                        <TopActionsMenu
                            viewMode={viewMode}
                            onViewMode={(mode) => setViewMode(mode)}
                            onSearchAll={() => setCmdkOpen(true)}
                            density={density}
                            onDensity={() => setDensity((d) => nextDensity(d))}
                            onSettings={() => setShowSettings(true)}
                        />
                        <HeaderProfileMenu
                            onAccount={() => {
                                setShowTrash(false);
                                setNavView('account');
                                dismiss();
                            }}
                            onSettings={() => setShowSettings(true)}
                            onSignOut={() => setShowSettings(true)}
                        />
                    </div>
                </header>

                <main className="hc-content">
                    <div className="hc-page-head">
                        <div className="min-w-0">
                            <h1 className="hc-page-title">{pageTitle}</h1>
                            <p className="hc-page-meta">{pageMeta}</p>
                            {/* Batch 4I integration (item 9): the Trash toggle
                                sat in the far top-right action row, detached
                                from the Trash title it belongs to — in Trash it
                                reads "Back to files", and it belongs next to
                                the title, not the Upload buttons. */}
                            <button
                                onClick={() => {
                                    setShowTrash((v) => !v);
                                    dismiss();
                                }}
                                className={`btn-sm-ghost ${showTrash ? '!border-primary/50 !text-primary' : ''}`}
                            >
                                <Trash2 size={13} />
                                {showTrash ? 'Back to files' : `Trash${trashRows.length > 0 ? ` (${trashRows.length})` : ''}`}
                            </button>
                        </div>
                        <div className="hc-top-actions">
                            {!showTrash && (navView === 'files' || navView === 'home') && (
                                <>
                                    <button
                                        onClick={() => pickRef.current?.click()}
                                        className="hc-upload-btn"
                                    >
                                        <Upload aria-hidden /> Upload
                                    </button>
                                    {navView === 'files' && (
                                    <>
                                    <button
                                        onClick={() => folderPickRef.current?.click()}
                                        title="Recreate a whole folder tree in the folder you are viewing"
                                        className="btn-sm-ghost"
                                    >
                                        <FolderUp size={13} /> Upload folder
                                    </button>
                                    <button
                                        onClick={() => {
                                            setCreatingFolder(true);
                                            setFolderName('');
                                            dismiss();
                                        }}
                                        disabled={creatingFolder}
                                        className="btn-sm-ghost"
                                    >
                                        <FolderPlus size={13} /> New folder
                                    </button>
                                    </>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    {/*
                      * Creating a folder.
                      *
                      * The name is judged by `checkNewFolder` in filesView.ts, never here:
                      * `assertName` THROWS on a bad name, so a page that passed raw input to
                      * `createFolder` would surface that as a generic failure. A duplicate is
                      * a warning rather than a refusal — the index allows it, and inventing a
                      * constraint the data model does not have is worse than a duplicate the
                      * user chose.
                      */}
                    {creatingFolder && !showTrash && (() => {
                        const check = checkNewFolder(folderName, entries);
                        const submit = async () => {
                            if (check.kind !== 'ok') return;
                            const index = indexRef.current;
                            if (!index) {
                                setManageError('The index is not open yet — reload and try again.');
                                return;
                            }
                            setCreatingFolder(false);
                            try {
                                await index.createFolder(check.name, parentId);
                                notify(`Created “${check.name}”.`);
                                await load(parentId);
                            } catch (err) {
                                setManageError(`The folder could not be created: ${describe(err)}`);
                            }
                        };
                        return (
                            <div className="hc-inline-panel">
                                <label htmlFor="new-folder-name" className="flex items-center gap-1.5 text-xs font-semibold">
                                    <FolderPlus size={13} className="text-primary" />
                                    New folder in {crumbs.length > 0 ? crumbs[crumbs.length - 1].name : 'My Files'}
                                </label>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <input
                                        id="new-folder-name"
                                        autoFocus
                                        value={folderName}
                                        onChange={(e) => setFolderName(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') void submit();
                                            if (e.key === 'Escape') setCreatingFolder(false);
                                        }}
                                        placeholder="Folder name"
                                        className="input-premium min-w-48 flex-1 !py-2 !text-xs"
                                    />
                                    <button
                                        onClick={() => void submit()}
                                        disabled={check.kind !== 'ok'}
                                        className="btn-sm-primary"
                                    >
                                        <Check size={13} /> Create
                                    </button>
                                    <button
                                        onClick={() => setCreatingFolder(false)}
                                        className="btn-sm-ghost"
                                    >
                                        <X size={13} /> Cancel
                                    </button>
                                </div>
                                {folderName.trim().length > 0 && check.kind === 'invalid' && (
                                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-destructive">
                                        <AlertTriangle size={12} className="shrink-0" /> {check.reason}
                                    </p>
                                )}
                                {check.kind === 'ok' && check.warning && (
                                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-600">
                                        <AlertTriangle size={12} className="shrink-0" /> {check.warning}
                                    </p>
                                )}
                            </div>
                        );
                    })()}

                    {/*
                      * Where the index actually lives.
                      *
                      * A LOCAL-ONLY INDEX MUST NOT LOOK IDENTICAL TO A DURABLE ONE. That is
                      * the mislabelling shape — the state the user needs to act on being
                      * invisible because nothing reports it. Two cases matter to a person:
                      * mutations not yet in Telegram (a wipe now loses them), and no snapshot in
                      * the channel at all (a wipe now loses the whole tree). Both say what to do.
                      *
                      * Batch 4I: this used to fire whenever no snapshot DOCUMENT existed,
                      * including on an oplog-backed tree whose ops ARE in the channel — the
                      * audited session saw it with 36 changes synced. Only route
                      * "local-only" means nothing is in the channel at all, so only that
                      * route (with entries on this device to lose) shows it, only where the
                      * tree lives (Home / Files, never Trash or Account), and it dismisses.
                      */}
                    {idx && !idx.snapshotPresent && idx.route === 'local-only' && allEntries.length > 0 && (navView === 'home' || navView === 'files') && !showTrash && !snapshotBannerDismissed && (
                        <div className="notice notice-warn mt-3">
                            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" aria-hidden />
                            <p className="min-w-0 flex-1">
                                This folder tree is on this device only — the channel holds no index
                                snapshot yet. Clearing site data now would lose your folders and renames.
                            </p>
                            <button
                                type="button"
                                onClick={dismissSnapshotBanner}
                                className="hc-notice-dismiss"
                                aria-label="Dismiss this warning"
                            >
                                <X size={13} aria-hidden />
                            </button>
                        </div>
                    )}
                    {/*
                      * AUTO-SAVE (feedback round 3, item 9): a pending queue on its own is
                      * the normal 1500 ms batching window, NOT an unsaved state — every
                      * change is already saved on this device the moment it happens (mirror +
                      * durable op queue). So nothing shows while the save is merely in
                      * flight. This line appears only when the channel save actually failed:
                      * offline, a reconcile error, or a failed flush — and says so
                      * quietly, as one inline line, never as a popup or toast.
                      */}
                    {idx && idx.pending > 0 && (!idx.connected || idx.error || idx.flushError) && (
                        <p className="hc-notice-line">
                            {idx.pending} change{idx.pending === 1 ? '' : 's'} saved on this device
                            {idx.connected
                                ? ' — your storage could not be reached, so they will send on the next sync.'
                                : ' — will send when your storage is reachable.'}
                        </p>
                    )}
                    {syncOffer && (
                        <div className="notice mt-3" role="status">
                            <p>
                                <strong>{syncOffer.folderName}</strong> is uploaded. Sync this
                                folder so new files you add to it upload automatically?
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                                You will pick the same folder on your computer — the browser
                                cannot see its location. Files already uploaded are not
                                uploaded again.
                            </p>
                            <div className="mt-2 flex items-center gap-2">
                                <button
                                    type="button"
                                    className="btn-primary"
                                    onClick={() => void onSyncOfferAccept()}
                                    disabled={syncOfferBusy}
                                >
                                    Sync this folder
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSyncOffer(null)}
                                    className="btn-sm-ghost"
                                >
                                    Not now
                                </button>
                            </div>
                        </div>
                    )}
                    {/*
                      * Uploads in flight. One row per file, and the row states what phase
                      * it is in rather than one merged bar: hashing runs ahead of the
                      * senders, so a single number appears to stall while the senders catch
                      * up.
                      */}
                    {uploads.length > 0 && (
                        <aside className={`hc-tray ${trayMin ? 'is-minimized' : ''}`} aria-label="Uploads">
                            <div className="hc-tray-head">
                                <p className="flex min-w-0 items-center gap-2 text-xs font-semibold">
                                    <Loader2 size={13} className="animate-spin text-primary" aria-hidden />
                                    {queueHeaderLine(queueTotals(uploads), fmtBytes)}
                                </p>
                                <span className="flex items-center gap-2">
                                    <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                        Sort
                                        <select
                                            value={queueSort}
                                            onChange={(e) => setQueueSort(e.target.value as QueueSortKey)}
                                            aria-label="Sort uploads"
                                            className="rounded border bg-transparent px-1 py-0.5 text-[11px]"
                                        >
                                            <option value="status">Status</option>
                                            <option value="name">Name</option>
                                            <option value="size">Size</option>
                                            <option value="progress">Progress</option>
                                        </select>
                                    </label>
                                    {uploads.some((u) => u.kind === 'running' || u.kind === 'queued') && (
                                        <button
                                            onClick={() => (queuePaused ? resumeQueue() : setQueuePaused(true))}
                                            className="btn-sm-ghost !px-2 !py-1 !text-[11px]"
                                            aria-label={queuePaused ? 'Resume upload queue' : 'Pause upload queue'}
                                            title={
                                                queuePaused
                                                    ? 'Resume the queue — the next file starts'
                                                    : 'Pause the queue — the running file finishes, the next one waits'
                                            }
                                        >
                                            {queuePaused ? 'Resume' : 'Pause'}
                                        </button>
                                    )}
                                </span>
                                <span className="flex items-center gap-2">
                                    <button
                                        onClick={() => setTrayMin((v) => !v)}
                                        className="btn-sm-ghost !px-2 !py-1 !text-[11px]"
                                        aria-label={trayMin ? 'Show uploads' : 'Minimize upload tray'}
                                        title={trayMin ? 'Show uploads' : 'Minimize upload tray'}
                                    >
                                        {trayMin ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
                                    </button>
                                    <button
                                        onClick={() => setShowDetails((v) => !v)}
                                        className="btn-sm-ghost !px-2 !py-1 !text-[11px]"
                                    >
                                        {showDetails ? 'Hide details' : 'Details'}
                                    </button>
                                    {uploads.every((u) => u.kind === 'done' || u.kind === 'failed') && (
                                        <button
                                            onClick={() => setUploads([])}
                                            className="btn-sm-ghost !px-2 !py-1 !text-[11px]"
                                        >
                                            <X size={11} aria-hidden /> Clear
                                        </button>
                                    )}
                                </span>
                            </div>
                            {!trayMin && (
                                <ul>
                                    {sortUploads(uploads, queueSort).map((u) => (
                                    <li key={u.id ?? u.name}>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="flex min-w-0 items-center gap-1.5 font-medium">
                                                {u.kind === 'done' && <Check size={12} className="shrink-0 text-success" aria-hidden />}
                                                {u.kind === 'failed' && <AlertTriangle size={12} className="shrink-0 text-destructive" aria-hidden />}
                                                {u.kind !== 'done' && u.kind !== 'failed' && u.kind !== 'paused' && (
                                                    <Loader2 size={12} className="shrink-0 animate-spin text-primary" aria-hidden />
                                                )}
                                                {u.kind === 'paused' && <Pause size={12} className="shrink-0 text-primary" aria-hidden />}
                                                <span className="truncate">{u.name}</span>
                                            </span>
                                            <span className="text-muted-foreground tabular-nums">
                                                {u.kind === 'queued' && `queued · ${fmtBytes(u.size)}`}
                                                {u.kind === 'running' &&
                                                    (u.calm.stalled
                                                        ? 'Stalled — retrying'
                                                        : `${u.calm.percent}% · ${fmtBytes(u.calm.bytes)} of ${fmtBytes(u.calm.total || u.size)} · ${fmtBytes(u.calm.bytesPerSecond)}/s`)}
                                                {u.kind === 'paused' &&
                                                    `paused · ${fmtBytes(u.calm?.bytes ?? 0)} of ${fmtBytes(u.size)}`}
                                                {u.kind === 'done' && `uploaded · ${fmtBytes(u.size)}`}
                                                {u.kind === 'failed' && 'failed'}
                                            </span>
                                        </div>
                                        {u.kind === 'running' && (
                                            <div className="hc-progress-track mt-1.5">
                                                {/*
                                                 * No transition while stalled: a bar that keeps
                                                 * gliding implies motion that is not happening.
                                                 */}
                                                <div
                                                    className={`hc-progress-fill ${u.calm.stalled ? 'hc-progress-stalled' : ''}`}
                                                    style={{ width: `${u.calm.percent}%` }}
                                                />
                                            </div>
                                        )}
                                        {u.kind === 'running' && (
                                            <p className="mt-1 text-muted-foreground">{u.calm.label}</p>
                                        )}
                                        {u.kind === 'running' && showDetails && u.calm.detail && (
                                            <p className="mt-1 break-all font-mono text-muted-foreground">{u.calm.detail}</p>
                                        )}
                                        {u.kind === 'failed' && (
                                            <p className="mt-1 flex items-center gap-1 text-destructive">
                                                <AlertTriangle size={11} className="shrink-0" aria-hidden /> {u.reason}
                                            </p>
                                        )}
                                        {u.kind === 'failed' && u.onRetry && (
                                            <button
                                                onClick={u.onRetry}
                                                className="btn-sm-ghost mt-1.5 !px-2 !py-0.5 !text-[11px]"
                                            >
                                                <RotateCcw size={11} aria-hidden /> Retry
                                            </button>
                                        )}
                                        {u.kind === 'running' && u.id && (
                                            <>
                                                <button
                                                    onClick={() => pauseUploadRow(u.id as string)}
                                                    className="btn-sm-ghost mt-1.5 !px-2 !py-0.5 !text-[11px]"
                                                    aria-label={`Pause upload of ${u.name}`}
                                                >
                                                    <Pause size={11} aria-hidden /> Pause
                                                </button>
                                                <button
                                                    onClick={() => cancelUpload(u.id as string)}
                                                    className="btn-sm-ghost mt-1.5 !px-2 !py-0.5 !text-[11px]"
                                                    aria-label={`Cancel upload of ${u.name}`}
                                                >
                                                    <X size={11} aria-hidden /> Cancel
                                                </button>
                                            </>
                                        )}
                                        {u.kind === 'paused' && u.id && (
                                            <>
                                                <button
                                                    onClick={() => resumeUploadRow(u.id as string)}
                                                    className="btn-sm-ghost mt-1.5 !px-2 !py-0.5 !text-[11px]"
                                                    aria-label={`Resume upload of ${u.name}`}
                                                >
                                                    <Play size={11} aria-hidden /> Resume
                                                </button>
                                                <button
                                                    onClick={() => cancelUpload(u.id as string)}
                                                    className="btn-sm-ghost mt-1.5 !px-2 !py-0.5 !text-[11px]"
                                                    aria-label={`Cancel upload of ${u.name}`}
                                                >
                                                    <X size={11} aria-hidden /> Cancel
                                                </button>
                                            </>
                                        )}
                                        {u.kind === 'queued' && u.id && (
                                            <button
                                                onClick={() => cancelQueued(u.id as string)}
                                                className="btn-sm-ghost mt-1.5 !px-2 !py-0.5 !text-[11px]"
                                                aria-label={`Cancel upload of ${u.name}`}
                                            >
                                                <X size={11} aria-hidden /> Cancel
                                            </button>
                                        )}
                                        {u.kind === 'done' && !u.verifiable && (
                                            <p className="mt-1 text-muted-foreground">
                                                Stored, but no checksum was recorded for this file.
                                            </p>
                                        )}
                                    </li>
                                    ))}
                                </ul>
                            )}
                        </aside>
                    )}

                    {uploadError && (
                        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-destructive">
                            <AlertTriangle size={12} className="shrink-0" aria-hidden /> {uploadError}
                        </p>
                    )}

                    {idx && idx.unverifiable > 0 && !checksumNoticeDismissed && (
                        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/60 px-2.5 py-1 text-[11px] text-muted-foreground tabular-nums">
                            <CloudOff size={11} className="shrink-0" aria-hidden />
                            {idx.unverifiable} file{idx.unverifiable === 1 ? '' : 's'} recovered from your storage
                            have no stored checksum, so their contents cannot be verified.
                            <button
                                type="button"
                                onClick={() => setChecksumNoticeDismissed(true)}
                                className="ml-1 rounded p-0.5 hover:bg-card"
                                aria-label="Dismiss checksum notice"
                                title="Dismiss — these files stay unverifiable until they are re-uploaded with a checksum"
                            >
                                <X size={11} aria-hidden />
                            </button>
                        </p>
                    )}

                    {manageError && (
                        <div role="alert" className="notice notice-danger mt-4">
                            <AlertTriangle size={15} className="mt-px shrink-0 text-destructive" aria-hidden />
                            <p className="font-medium text-destructive">{manageError}</p>
                        </div>
                    )}

                    {/* Undo. The funnel keeps the op reversible for its window; this is the
                        only way to reach that, and it appears for restore as well as trash. */}
                    {pending && (
                        <div
                            role="status"
                            aria-live="polite"
                            className="notice notice-info mt-4 flex-wrap items-center justify-between gap-2"
                        >
                            <p className="flex items-center gap-2 text-xs font-medium">
                                <RotateCcw size={13} className="shrink-0 text-primary" aria-hidden />
                                {pending.label}
                                <span className="hc-undo-count" aria-hidden>
                                    {undoSecondsLeft}s
                                </span>
                            </p>
                            <button
                                onClick={() => void undoPending()}
                                className="btn-sm-ghost"
                            >
                                Undo
                            </button>
                        </div>
                    )}

                    {/* Rename. A controlled input rather than window.prompt(): a native dialog
                        cannot carry the caveat below, and this codebase has already replaced
                        ad-hoc native confirm() once. */}
                    {renaming && (() => {
                        const check = checkRename(renaming.entry, renaming.value);
                        return (
                            <div className="card-premium mt-4 p-4">
                                <p className="flex items-center gap-2 text-sm font-semibold tracking-tight">
                                    <Pencil size={13} className="text-primary" aria-hidden />
                                    Rename “{renaming.entry.name}”
                                </p>
                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        void commitRename();
                                    }}
                                >
                                    <input
                                        autoFocus
                                        value={renaming.value}
                                        onChange={(e) => setRenaming({ entry: renaming.entry, value: e.target.value })}
                                        aria-label="New name"
                                        aria-invalid={check.kind === 'invalid'}
                                        className="input-premium mt-2.5 !py-2 !text-xs"
                                    />
                                    {check.kind === 'invalid' && (
                                        <p role="alert" className="mt-1.5 flex items-center gap-1 text-[11px] text-destructive">
                                            <AlertTriangle size={11} className="shrink-0" aria-hidden /> {check.reason}
                                        </p>
                                    )}
                                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{RENAME_CAVEAT}</p>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <button
                                            type="submit"
                                            disabled={check.kind === 'invalid'}
                                            className="btn-sm-primary"
                                        >
                                            <Check size={13} aria-hidden /> Rename
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setRenaming(null)}
                                            className="btn-sm-ghost"
                                        >
                                            <X size={13} aria-hidden /> Cancel
                                        </button>
                                    </div>
                                </form>
                            </div>
                        );
                    })()}

                    {/* Move. Only valid destinations are listed — a cycle is not offered, so it
                        cannot be picked and then refused. With several items selected the list
                        is the INTERSECTION, so every row is legal for every item and a move
                        cannot half-succeed. */}
                    {moving && (
                        <div className="card-premium mt-4 p-4">
                            <p className="flex items-center gap-2 text-sm font-semibold tracking-tight">
                                <FolderInput size={13} className="text-primary" aria-hidden />
                                {moving.entries.length === 1
                                    ? `Move “${moving.entries[0].name}” to…`
                                    : `Move ${moving.entries.length} items to…`}
                            </p>
                            {moving.targets.length === 0 ? (
                                <p className="mt-2 text-xs text-muted-foreground">
                                    There is nowhere else to put this. Create a folder first.
                                </p>
                            ) : (
                                <ul className="mt-2 max-h-60 overflow-auto rounded-lg border border-border/60">
                                    {moving.targets.map((target) => (
                                        <li key={target.id ?? 'root'}>
                                            <button
                                                onClick={() => void commitMove(target)}
                                                className="flex w-full items-center gap-2 border-b border-border/40 px-3 py-2 text-left text-xs transition-colors last:border-b-0 hover:bg-accent"
                                                style={{ paddingLeft: `${12 + target.depth * 16}px` }}
                                            >
                                                {target.id === null ? (
                                                    <Home size={13} className="shrink-0 text-muted-foreground" aria-hidden />
                                                ) : (
                                                    <Folder size={13} className="shrink-0 text-primary" aria-hidden />
                                                )}
                                                <span className="truncate">{target.name}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <button
                                onClick={() => setMoving(null)}
                                className="btn-sm-ghost mt-3"
                            >
                                <X size={13} aria-hidden /> Cancel
                            </button>
                        </div>
                    )}

                    {/*
                     * Delete confirmation is a modal, below the app shell, so it cannot be
                     * scrolled away from and the wording comes from `trashPlanMany`.
                     */}
                    {/*
                     * Loading and empty, from `emptyState`. Never a blank panel, and never the
                     * same words in all four places: an empty root asks for a first upload, an
                     * empty folder names itself, Trash explains what it would hold, and loading
                     * says what is being read. A blank area with no text is indistinguishable
                     * from a failure that reported nothing.
                     */}
                    {navView === 'home' && !showTrash && (() => {
                        const visibleAll = withLiveGhosts(allEntries);
                        const recents = recentEntries(visibleAll, { limit: RECENTS_GRID_LIMIT });
                        const byId = new Map(visibleAll.map((e) => [e.id, e]));
                        return (
                            <>
                                {/*
                                  * First-run onboarding (29 Nov 2026): the
                                  * welcome + Get-started checklist. In-flow
                                  * at the top of Home, never a modal — a
                                  * returning user never sees it (the sticky
                                  * eligibility rule + the persisted flag).
                                  * The share action opens the first file's
                                  * details pane, where Share / public link
                                  * live; with no file yet it falls back to
                                  * the upload picker.
                                  */}
                                {onboardingVisible && (
                                    <OnboardingCard
                                        uploaded={onboardingUploaded}
                                        shared={onboardingShared}
                                        pinSet={pinSet}
                                        onUpload={triggerUpload}
                                        onShare={() => {
                                            const firstFile = allEntries.find((e) => e.kind === 'file');
                                            if (firstFile) {
                                                setDetailsEntry(firstFile);
                                            } else {
                                                triggerUpload();
                                            }
                                        }}
                                        onOpenSettings={() => setShowSettings(true)}
                                        onDismiss={() => {
                                            writeOnboardingFlag('dismissed');
                                            setOnboardingFlag('dismissed');
                                        }}
                                    />
                                )}
                                <div className="hc-chips" role="group" aria-label="Quick access">
                                    <button type="button" className="hc-chip" onClick={() => setNavView('starred')}>
                                        <Star size={13} aria-hidden /> Starred
                                    </button>
                                    <button type="button" className="hc-chip" onClick={() => setNavView('shared')}>
                                        <Users size={13} aria-hidden /> Shared
                                    </button>
                                    <button
                                        type="button"
                                        className="hc-chip"
                                        onClick={() => {
                                            setShowTrash(true);
                                            dismiss();
                                        }}
                                    >
                                        <Trash2 size={13} aria-hidden /> Trash
                                        {trashRows.length > 0 ? ` (${trashRows.length})` : ''}
                                    </button>
                                </div>
                                {recents.length > 0 && (
                                    <RecentsGrid
                                        recents={recents.map((recent) => ({
                                            entry: recent,
                                            parentName: recent.parentId
                                                ? byId.get(recent.parentId)?.name ?? 'My Files'
                                                : 'My Files',
                                            kind: thumbKind(recent),
                                            thumbUrl: thumbUrls.get(recent.id) ?? null,
                                            capture: thumbCaptures.get(recent.id),
                                        }))}
                                        hasMore={
                                            allEntries.filter((e) => e.kind === 'file').length >
                                            recents.length
                                        }
                                        onViewAll={() => {
                                            setSort({ key: 'modified', dir: 'desc' });
                                            navigate(null);
                                        }}
                                        onOpen={(entry) => void activate(entry)}
                                        menuItemsFor={menuItemsFor}
                                        vanishingIds={vanishingIds}
                                    />
                                )}
                            </>
                        );
                    })()}

                    {navView === 'account' && !showTrash && (
                        <AccountPage
                            sync={idx}
                            syncing={syncing}
                            onSyncNow={() => void resyncNow()}
                            autoSync={autoSync}
                            onAutoSyncChange={setAutoSync}
                            totals={totals}
                            desktopSync={
                                desktopSyncState
                                    ? {
                                          state: desktopSyncState,
                                          conflicts: desktopSyncConflicts,
                                          onPause: () => void desktopSyncDriverRef.current?.pause(),
                                          onResume: () => void desktopSyncDriverRef.current?.resume(),
                                          onSyncNow: () => void desktopSyncDriverRef.current?.syncNow(),
                                          onUnregisterWatchedFolder: (path) =>
                                              void desktopSyncDriverRef.current?.unregisterWatchedFolder(
                                                  path
                                              ),
                                          onResolveConflict: (conflictId, resolution) =>
                                              void (async () => {
                                                  await desktopSyncDriverRef.current?.resolveConflict(
                                                      conflictId,
                                                      resolution
                                                  );
                                                  const list = await desktopSyncDriverRef.current
                                                      ?.listConflicts()
                                                      .catch(() => []);
                                                  setDesktopSyncConflicts(list ?? []);
                                              })(),
                                      }
                                    : null
                            }
                        />
                    )}

                    {displayView.kind === 'loading' && !showTrash && navView !== 'account' && (() => {
                        const empty = emptyState('loading');
                        return (
                            <div className="hc-skeleton-list" aria-busy="true">
                                <span className="sr-only" role="status" aria-live="polite">{empty.title} {empty.detail}</span>
                                {Array.from({ length: 6 }, (_, i) => (
                                    <div key={i} className="hc-skeleton-row" aria-hidden>
                                        <span className="hc-skeleton-tile" />
                                        <span className="hc-skeleton-lines">
                                            <span className="hc-skeleton-line is-long" />
                                            <span className="hc-skeleton-line is-short" />
                                        </span>
                                    </div>
                                ))}
                            </div>
                        );
                    })()}

                    {displayView.kind === 'error' && !showTrash && navView !== 'account' && (
                        <div role="alert" className="notice notice-danger mt-4 flex-col items-stretch gap-0">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                Failed at stage &ldquo;{displayView.stage}&rdquo;
                            </p>
                            <p className="mt-1.5 flex items-center gap-2 text-sm font-semibold text-destructive">
                                <AlertTriangle size={14} className="shrink-0" aria-hidden />
                                {displayView.headline}
                            </p>
                            <p className="mt-1 break-all text-[11px] text-muted-foreground">{displayView.detail}</p>
                            <button
                                onClick={() => {
                                    setFailure(null);
                                    setLoading(true);
                                    void load(parentId);
                                }}
                                className="btn-sm-ghost mt-3 self-start"
                            >
                                <RefreshCw size={12} aria-hidden /> Try again
                            </button>
                        </div>
                    )}

                    {displayView.kind === 'empty' && !showTrash && navView !== 'account' && (() => {
                        const here = crumbs.length > 0 ? crumbs[crumbs.length - 1].name : '';
                        // No row-drop handler here on purpose: a row drag starts from a visible
                        // row, and an empty folder has none — a drop target that cannot be reached
                        // is a claim, not a feature. Dropping FILES still works here, through the
                        // page-wide upload handler.
                        const isRoot = parentId === null;
                        const filtering = query.trim().length > 0;
                        // A filtered empty folder is NOT an empty folder. The title/detail
                        // from selectView name the query and the count, and the next action is
                        // clearing the search — not uploading over a typo.
                        const empty =
                            filtering || navView !== 'files'
                                ? { title: displayView.title, detail: displayView.detail }
                                : emptyState(isRoot ? 'root' : 'folder', here);
                        return (
                            <div className={onboardingVisible ? 'hc-empty is-compact' : 'hc-empty'}>
                                <span className="hc-empty-icon" aria-hidden>
                                    {filtering ? (
                                        <Search size={26} />
                                    ) : navView === 'starred' ? (
                                        <Star size={26} />
                                    ) : navView === 'shared' ? (
                                        <Users size={26} />
                                    ) : isRoot ? (
                                        <UploadCloud size={26} />
                                    ) : (
                                        <FolderOpen size={26} />
                                    )}
                                </span>
                                <p className="hc-empty-title">{empty.title}</p>
                                <p className="hc-empty-detail">{empty.detail}</p>
                                {filtering ? (
                                    <button
                                        onClick={() => {
                                            setQuery('');
                                            searchRef.current?.focus();
                                        }}
                                        className="btn-ghost mt-6 !px-5 !py-2.5 !text-xs"
                                    >
                                        <X size={14} aria-hidden /> Clear search
                                    </button>
                                ) : navView === 'starred' || navView === 'shared' ? (
                                    <button
                                        onClick={() => {
                                            setNavView('files');
                                            navigate(null);
                                            dismiss();
                                        }}
                                        className="btn-primary mt-6 !px-5 !py-2.5 !text-xs"
                                    >
                                        <FolderOpen size={14} aria-hidden /> Browse My Files
                                    </button>
                                ) : onboardingVisible && isRoot && !filtering ? null : (
                                    <button
                                        onClick={() => pickRef.current?.click()}
                                        className="btn-primary mt-6 !px-5 !py-2.5 !text-xs"
                                    >
                                        <Upload size={14} aria-hidden /> Upload {isRoot ? 'your first file' : 'into this folder'}
                                    </button>
                                )}
                            </div>
                        );
                    })()}

                    {/* Why a file could not be opened — stated instead of attempted. */}
                    {refused && (
                        <div role="alert" className="notice notice-warn mt-3">
                            <AlertTriangle size={15} className="mt-px shrink-0 text-amber-600" aria-hidden />
                            <div className="min-w-0">
                                <p className="text-xs font-semibold">{refused.headline}</p>
                                <p className="mt-1 text-muted-foreground">{refused.detail}</p>
                                <button onClick={dismiss} className="btn-sm-ghost mt-2">
                                    <X size={12} aria-hidden /> Dismiss
                                </button>
                            </div>
                        </div>
                    )}

                    {/*
                     * The serving path is not up. Named with its stage, in the same
                     * vocabulary as X-HCloud-Stage, because "404, not a problem with the
                     * file" was true and told nobody that our own worker had not started.
                     */}
                    {notReady && (
                        <div role="alert" className="notice notice-warn mt-3">
                            <CloudOff size={15} className="mt-px shrink-0 text-amber-600" aria-hidden />
                            <div className="min-w-0">
                                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                    Not ready at stage &ldquo;{notReady.stage}&rdquo;
                                </p>
                                <p className="mt-1 text-xs font-semibold">{notReady.headline}</p>
                                <p className="mt-1 text-muted-foreground">{notReady.detail}</p>
                                <div className="mt-2 flex flex-wrap gap-2">
                                    {notReady.reloadFixes && (
                                        <button
                                            onClick={() => window.location.reload()}
                                            className="btn-sm-ghost"
                                        >
                                            <RefreshCw size={12} aria-hidden /> Reload and try again
                                        </button>
                                    )}
                                    <button onClick={dismiss} className="btn-sm-ghost">
                                        <X size={12} aria-hidden /> Dismiss
                                    </button>
                                </div>
                                <p className="mt-2 break-all text-[10px] text-muted-foreground tabular-nums">
                                    controller: {controllerScript ?? 'none'}
                                </p>
                            </div>
                        </div>
                    )}

                    {openError && (
                        <div role="alert" className="notice notice-danger mt-3">
                            <AlertTriangle size={15} className="mt-px shrink-0 text-destructive" aria-hidden />
                            <div className="min-w-0">
                                <p className="text-xs font-semibold text-destructive">This file could not be opened.</p>
                                <p className="mt-1 break-all text-[11px] text-muted-foreground">{openError}</p>
                            </div>
                        </div>
                    )}

                    {viewing && (
                        <ViewerOverlay
                            title={viewing.entry.name}
                            subtitle={`${viewing.entry.kind === 'folder' ? 'Folder' : fmtBytes(viewing.entry.size)} · ${fmtDate(viewing.entry.createdAt)}`}
                            thumb={
                                <RowThumb
                                    kind={thumbKind(viewing.entry)}
                                    url={thumbUrls.get(viewing.entry.id) ?? null}
                                    capture={thumbCaptures.get(viewing.entry.id) ?? undefined}
                                    name={viewing.entry.name}
                                />
                            }
                            actions={
                                // Batch 4I integration (item 3): one Share action —
                                // the header had two share buttons ("Copy share
                                // link" and "Public link") for the same file. The
                                // same-account link is the one action here — labelled
                                // as this-account so it is never mistaken for a
                                // public link; a public link is created from the
                                // viewer body below (or Details), and an existing
                                // one is shown there (copy/revoke). In the native
                                // shell a second button offers the Android share
                                // sheet for that same link (Phase 2, Track A); the
                                // web never sees it.
                                <>
                                    <button
                                        onClick={() => void shareViewing()}
                                        className="btn-sm-ghost hc-viewer-action"
                                    >
                                        <Link2 size={13} aria-hidden />{' '}
                                        <span className="hc-viewer-action-long">Share · this account</span>
                                        <span className="hc-viewer-action-short">Share</span>
                                    </button>
                                    {isNativeApp && (
                                        <button
                                            onClick={() => void shareViewingViaNative()}
                                            className="btn-sm-ghost hc-viewer-action"
                                        >
                                            <Share2 size={13} aria-hidden /> Share via…
                                        </button>
                                    )}
                                </>
                            }
                            variant={viewing.plan.mode.kind === 'pdf' ? 'pdf' : viewing.plan.mode.kind === 'video' || viewing.plan.mode.kind === 'audio' ? 'media' : 'page'}
                            onClose={dismiss}
                        >
                            <div className="hc-viewer-body p-4 sm:p-5">
                                {shareState.kind === 'copied' && (
                                    <p className="mt-2 flex items-center gap-1.5 break-all text-[11px] text-success" role="status">
                                        <Check size={12} className="shrink-0" aria-hidden />
                                        Link copied — it opens this file for anyone signed into this account
                                        {shareState.expiresAt ? ` until ${fmtDate(shareState.expiresAt)}` : ' with no expiry (it was created before links started expiring)'}. The token
                                        stays in the URL fragment; revoke it from the share page.
                                    </p>
                                )}
                                {shareState.kind === 'error' && (
                                    <p className="mt-2 flex items-center gap-1.5 break-all text-[11px] text-destructive" role="alert">
                                        <AlertTriangle size={12} className="shrink-0" aria-hidden />
                                        {shareState.message}
                                    </p>
                                )}
                                {publicShareState.kind === 'uploading' && (
                                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground" role="status">
                                        <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden />
                                        Uploading a copy for anyone with the link…
                                    </p>
                                )}
                                {publicShareState.kind === 'ready' && (
                                    <div className="mt-2 text-[11px]" role="status">
                                        <p className="flex items-center gap-1.5 break-all text-success">
                                            <Check size={12} className="shrink-0" aria-hidden />
                                            Public link — anyone with it can open this file until {fmtDate(publicShareState.expiresAt)}.
                                        </p>
                                        <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{publicShareState.url}</p>
                                        <div className="mt-2 flex flex-wrap gap-2">
                                            <button onClick={() => void copyPublicLink()} className="btn-sm-ghost">
                                                Copy public link
                                            </button>
                                            <button
                                                onClick={() => void revokePublicViewing()}
                                                className="btn-sm-ghost !border-destructive/40 !text-destructive hover:!bg-destructive/10"
                                            >
                                                <Link2Off size={13} aria-hidden /> Revoke public link
                                            </button>
                                        </div>
                                        <p className="mt-1 text-muted-foreground">
                                            Stored on Cloudflare R2 (10 GB free tier). Files over {fmtBytes(PUBLIC_SHARE_MAX_BYTES)} cannot be shared publicly.
                                        </p>
                                    </div>
                                )}
                                {publicShareState.kind === 'error' && (
                                    <p className="mt-2 flex items-center gap-1.5 break-all text-[11px] text-destructive" role="alert">
                                        <AlertTriangle size={12} className="shrink-0" aria-hidden />
                                        {publicShareState.message}
                                    </p>
                                )}
                                {/* Round 3 (29 Nov 2026): the viewer offers a
                                    public link where the file is opened — the
                                    user never found creation in Details, so
                                    the only link they ever saw was the
                                    same-account one. Over-cap and empty files
                                    are told so honestly instead of a button
                                    that would fail. */}
                                {publicShareState.kind === 'idle' && viewing.entry.kind !== 'folder' && (
                                    <div className="mt-2 text-[11px]">
                                        {viewing.entry.size === 0 ? (
                                            <p className="text-muted-foreground">This file is empty — there is nothing to share publicly.</p>
                                        ) : !isPublicShareable(viewing.entry.size) ? (
                                            <p className="text-muted-foreground">
                                                This file is {fmtBytes(viewing.entry.size)} — public links are capped at{' '}
                                                {fmtBytes(PUBLIC_SHARE_MAX_BYTES)}, so it cannot go out as a public link. Use the
                                                same-account share link above instead.
                                            </p>
                                        ) : (
                                            <>
                                                <button onClick={() => void createViewingPublicLink()} className="btn-sm-ghost">
                                                    Create public link
                                                </button>
                                                <p className="mt-1 text-muted-foreground">
                                                    Anyone with the link can open this file — no sign-in. It expires in 30 days and
                                                    you can revoke it any time.
                                                </p>
                                            </>
                                        )}
                                    </div>
                                )}

                                {viewing.plan.userMessage && (
                                    <p className="mt-2 text-[11px] text-muted-foreground">{viewing.plan.userMessage}</p>
                                )}

                                {mediaFailure && (
                                    <div
                                        className={`notice mt-3 flex-col items-stretch gap-0 ${
                                            mediaFailure.kind === 'decode' ? 'notice-warn' : 'notice-danger'
                                        }`}
                                    >
                                        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                            {mediaFailure.kind === 'decode' ? (
                                                <AlertTriangle size={12} className="text-amber-600" aria-hidden />
                                            ) : (
                                                <CloudOff size={12} className="text-destructive" aria-hidden />
                                            )}
                                            {mediaFailure.kind === 'decode'
                                                ? 'Decode failure — bytes were delivered'
                                                : `Transport failure — ${mediaFailure.kind}`}
                                        </p>
                                        <p className="mt-1.5 text-xs font-semibold">{mediaFailure.headline}</p>
                                        <p className="mt-1 break-all text-[11px] text-muted-foreground">
                                            {mediaFailure.detail}
                                        </p>
                                        {(() => {
                                            /*
                                             * The decision of what fallback to offer is memoryPlayPlan's,
                                             * not the template's. On iOS WebKit the media element's own
                                             * request bypasses the bridge, so "play from memory" (blob: URL)
                                             * is the real workaround; download reaches the bridge too.
                                             */
                                            const mode = viewing.plan.mode;
                                            const mediaKind =
                                                mode.kind === 'video' || mode.kind === 'audio' ? mode.kind : null;
                                            const memPlan = memoryPlayPlan(
                                                viewing.entry,
                                                mediaFailure.kind,
                                                mediaKind,
                                                isIOSWebKit()
                                            );
                                            return (
                                                <span className="mt-2.5 flex flex-wrap items-center gap-2">
                                                    {memPlan.kind === 'memory' && (
                                                        <button
                                                            onClick={() => void playFromMemory()}
                                                            disabled={memoryBusy}
                                                            className="btn-sm-primary"
                                                        >
                                                            {memoryBusy && <Loader2 size={12} className="animate-spin" aria-hidden />}
                                                            {memoryBusy ? 'Loading into memory…' : 'Play from memory instead'}
                                                        </button>
                                                    )}
                                                    {isTauriShell() && (
                                                        <button
                                                            onClick={() => void retryFromFailure()}
                                                            disabled={memoryBusy}
                                                            className="btn-sm-ghost"
                                                        >
                                                            Retry — re-check the seam
                                                        </button>
                                                    )}
                                                    {memPlan.kind === 'download-only' && (
                                                        <span className="text-[11px] text-muted-foreground">
                                                            Too big to hold in memory — use Download, which does reach the
                                                            bridge on this browser.
                                                        </span>
                                                    )}
                                                    {mediaFailure.downloadHelps ? (
                                                        isTauriShell() || isNativeApp ? (
                                                            <button
                                                                onClick={() => void downloadOne(viewing.entry)}
                                                                className="btn-sm-ghost"
                                                            >
                                                                <Download size={12} aria-hidden /> Download instead
                                                            </button>
                                                        ) : (
                                                            <a
                                                                href={viewing.plan.downloadUrl}
                                                                download={viewing.plan.fileName}
                                                                className="btn-sm-ghost"
                                                            >
                                                                <Download size={12} aria-hidden /> Download instead
                                                            </a>
                                                        )
                                                    ) : (
                                                        <span className="text-[11px] text-muted-foreground">
                                                            Downloading would use the same path that just failed, so it is
                                                            not offered.
                                                        </span>
                                                    )}
                                                </span>
                                            );
                                        })()}
                                    </div>
                                )}

                                {/* HCloud's own player: custom controls, seek-with-buffered bar,
                                    keyboard shortcuts, PiP/fullscreen. The ref stays the raw media
                                    element so the failure classifier can probe it. */}
                                {viewing.plan.mode.kind === 'video' && (
                                    <MediaPlayer
                                        ref={mediaRef as React.RefObject<HTMLVideoElement>}
                                        kind="video"
                                        src={memorySrc ?? viewing.plan.inlineUrl}
                                        fileName={viewing.entry.name}
                                        autoPlay
                                        preserveTimeOnSrcChange
                                        onError={() => void onMediaError()}
                                        className="mt-3 w-full"
                                    />
                                )}

                                {viewing.plan.mode.kind === 'audio' && (
                                    <MediaPlayer
                                        ref={mediaRef as React.RefObject<HTMLAudioElement>}
                                        kind="audio"
                                        src={memorySrc ?? viewing.plan.inlineUrl}
                                        fileName={viewing.entry.name}
                                        autoPlay
                                        preserveTimeOnSrcChange
                                        onError={() => void onMediaError()}
                                        className="mt-3 w-full"
                                    />
                                )}

                                {playbackNote ? (
                                    <p className="mt-1 text-[11px] text-muted-foreground" role="status">
                                        {playbackNote}
                                    </p>
                                ) : memorySrc ? (
                                    <p className="mt-1 text-[11px] text-muted-foreground" role="status">
                                        Playing from memory (iOS fallback) — the file was fetched through the bridge
                                        into a temporary blob, so no media request bypasses it.
                                    </p>
                                ) : null}

                                {viewing.plan.mode.kind === 'image' && !playbackDownloadOnly && (
                                    <ZoomableImage
                                        src={memorySrc ?? viewing.plan.inlineUrl}
                                        alt={viewing.entry.name}
                                        onError={() => void onImageError()}
                                    />
                                )}

                                {viewing.plan.mode.kind === 'pdf' && !playbackDownloadOnly && (
                                    <>
                                        {isNativeApp ? (
                                            /* v1.2.2 (issue 2): Android WebView has no built-in
                                               PDF viewer, so the iframe stayed a big blank white
                                               area — and its SW URL is answered by the shell's
                                               local server before the worker sees it. The PDF
                                               renders with the bundled pdf.js canvas renderer,
                                               from bytes the reader fetched. */
                                            <PdfViewer
                                                fileName={viewing.entry.name}
                                                getBytes={() =>
                                                    loadFileBytesViaReader({
                                                        id: viewing.entry.manifest?.id ?? viewing.entry.id,
                                                        name: viewing.entry.name,
                                                        size: viewing.entry.size,
                                                        mimeType: viewing.entry.mimeType,
                                                    })
                                                }
                                            />
                                        ) : (
                                            <>
                                                {/* An iframe, not <object>/<embed>: our CSP sets object-src 'none'. */}
                                                <iframe
                                                    src={memorySrc ?? viewing.plan.inlineUrl}
                                                    title={viewing.entry.name}
                                                    className="hc-viewer-pdf-frame"
                                                />
                                                <p className="mt-1 text-[11px] text-muted-foreground">
                                                    Some browsers download a PDF rather than framing it. If the frame stays
                                                    blank, use Download.
                                                </p>
                                            </>
                                        )}
                                    </>
                                )}

                                {playbackDownloadOnly && (
                                    <div className="mt-3">
                                        <p className="text-xs text-muted-foreground" role="status">{playbackNote}</p>
                                        <button onClick={() => void downloadOne(viewing.entry)} className="btn-sm-primary mt-2">
                                            <Download size={12} aria-hidden /> Download instead
                                        </button>
                                    </div>
                                )}

                                {viewing.plan.mode.kind === 'text' && (
                                    <>
                                        {textPreview ? (
                                            <>
                                                <pre className="mt-3 max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-xl border border-border/60 bg-muted/60 p-3 font-mono text-xs">
                                                    {textPreview.text}
                                                </pre>
                                                {textPreview.truncated && (
                                                    <p className="mt-1 text-[11px] text-muted-foreground">
                                                        First {fmtBytes(TEXT_PREVIEW_LIMIT)} of{' '}
                                                        {fmtBytes(viewing.entry.size)} — served as a byte range, not a
                                                        whole-file download.
                                                    </p>
                                                )}
                                            </>
                                        ) : (
                                            !openError && (
                                                <p className="mt-3 text-xs text-muted-foreground">Reading the first bytes…</p>
                                            )
                                        )}
                                    </>
                                )}
                            </div>
                        </ViewerOverlay>
                    )}

                    {displayView.kind === 'list' && !showTrash && navView !== 'account' && (
                        <>
                            {/*
                             * The selection toolbar.
                             *
                             * It appears only when something is selected, and every button here
                             * acts on the WHOLE selection — that is the point of multi-select.
                             * What it may do comes from `selectionActions`: Rename is single-target
                             * and Download counts files only, because a folder has no bytes.
                             */}
                            {actions.count > 0 && (
                                <div
                                    role="toolbar"
                                    aria-label="Selection"
                                    className="hc-selection-bar"
                                >
                                    <p className="truncate px-1.5">{actions.label}</p>
                                    <span className="flex-1" />
                                    {actions.downloadable > 0 && (
                                        <button
                                            onClick={() => void downloadMany(selectedEntries)}
                                            className="btn-sm-ghost"
                                        >
                                            <Download size={13} aria-hidden />
                                            Download{actions.downloadable > 1 ? ` (${actions.downloadable})` : ''}
                                        </button>
                                    )}
                                    {actions.canMove && (
                                        <button
                                            onClick={() =>
                                                setMoving({
                                                    entries: selectedEntries,
                                                    targets: moveTargetsForMany(selectedEntries, folders),
                                                })
                                            }
                                            className="btn-sm-ghost"
                                        >
                                            <FolderInput size={13} aria-hidden /> Move to…
                                        </button>
                                    )}
                                    {actions.canRename && (
                                        <button
                                            onClick={() =>
                                                setRenaming({
                                                    entry: selectedEntries[0],
                                                    value: selectedEntries[0].name,
                                                })
                                            }
                                            className="btn-sm-ghost"
                                        >
                                            <Pencil size={13} aria-hidden /> Rename
                                        </button>
                                    )}
                                    {actions.canTrash && (
                                        <button
                                            onClick={() =>
                                                setConfirming({
                                                    entries: selectedEntries,
                                                    plan: trashPlanMany(selectedEntries, UNDO_WINDOW_MS.trash),
                                                })
                                            }
                                            className="btn-sm-ghost !border-destructive/30 !text-destructive hover:!bg-destructive/10"
                                        >
                                            <Trash2 size={13} aria-hidden /> Move to Trash
                                        </button>
                                    )}
                                    <button
                                        onClick={() => {
                                            setSelected(new Set());
                                            setAnchorId(null);
                                        }}
                                        className="icon-btn !h-7 !w-7"
                                        title="Clear selection"
                                        aria-label="Clear selection"
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            )}

                            {navView === 'home' && displayView.kind === 'list' && (
                                <div className="hc-section-head">
                                    <h2>All files</h2>
                                </div>
                            )}

                            {unfinishedEntries.length > 0 && (
                                <section className="hc-unfinished" aria-label="Unfinished uploads">
                                    <button
                                        type="button"
                                        className="hc-unfinished-head"
                                        aria-expanded={unfinishedOpen}
                                        onClick={() => setUnfinishedOpen((v) => !v)}
                                    >
                                        <ChevronDown
                                            size={14}
                                            aria-hidden
                                            className={unfinishedOpen ? 'hc-unfinished-chevron is-open' : 'hc-unfinished-chevron'}
                                        />
                                        Unfinished uploads ({unfinishedEntries.length})
                                        <span className="hc-unfinished-hint">
                                            Resume or discard — nothing is deleted without asking
                                        </span>
                                    </button>
                                    {unfinishedOpen && (
                                        <ul className="hc-files hc-unfinished-list">
                                            {unfinishedEntries.map(renderFileRow)}
                                        </ul>
                                    )}
                                </section>
                            )}
                            <ul className="hc-files">
                                {/*
                                 * Column header — a real <li> sharing the row grid, so its
                                 * borders and column widths come from the same rules as the
                                 * rows and can never drift apart. aria-hidden: the row text
                                 * below is the real content, and a file manager's columns
                                 * are a visual affordance, not screen-reader labels.
                                 */}
                                <li className="hc-list-head">
                                    <span className="hc-col-name">
                                        <span className="hc-col-name-spacer" aria-hidden />
                                        <SortHeader label="Name" sortKey="name" sort={sort} onSort={changeSort} />
                                    </span>
                                    <SortHeader label="Size" sortKey="size" sort={sort} onSort={changeSort} className="hc-col-size" />
                                    <SortHeader label="Modified" sortKey="modified" sort={sort} onSort={changeSort} className="hc-col-date" />
                                    <SortHeader label="Kind" sortKey="kind" sort={sort} onSort={changeSort} className="hc-col-kind" />
                                    <span className="hc-col-actions">Actions</span>
                                </li>
                                {listEntries.map(renderFileRow)}
                            </ul>
                            <p className="hc-help">
                                <span className="hc-help-item">Click to select</span>
                                <span className="hc-help-sep" aria-hidden>·</span>
                                <span className="hc-help-item">double-click to open</span>
                                <span className="hc-help-sep" aria-hidden>·</span>
                                <span className="hc-help-item">Ctrl/Cmd-click and Shift-click for several</span>
                                <span className="hc-help-sep" aria-hidden>·</span>
                                <span className="hc-help-item">drag onto a folder or a breadcrumb to move</span>
                                <span className="hc-help-sep" aria-hidden>·</span>
                                <span className="hc-help-item inline-flex items-center gap-1"><kbd className="kbd">F2</kbd> renames</span>
                                <span className="hc-help-sep" aria-hidden>·</span>
                                <span className="hc-help-item inline-flex items-center gap-1"><kbd className="kbd">Del</kbd> moves to Trash</span>
                            </p>
                        </>
                    )}

                    {/* Trash. Restore goes through the same funnel as trash, so it is undoable too. */}
                    {showTrash && (
                        <TrashList
                            rows={withTrashGhosts(trashRows)}
                            thumbUrls={thumbUrls}
                            onRestoreAll={() => runReversible('restore', trashRows)}
                            onEmptyTrash={() =>
                                setPurging({ entries: trashRows, plan: purgePlan(trashRows, RECLAIMS_STORAGE) })
                            }
                            onRestoreOne={(entry) => runReversible('restore', [entry])}
                            onPurgeOne={(entry) =>
                                setPurging({ entries: [entry], plan: purgePlan([entry], RECLAIMS_STORAGE) })
                            }
                            onBack={() => setShowTrash(false)}
                            vanishingIds={vanishingIds}
                        />
                    )}

                </main>

                <nav className="hc-bottom-nav" aria-label="Quick actions">
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('home');
                            dismiss();
                            void import('@/lib/nativeHaptics').then((m) => m.hapticSelection()).catch(() => {});
                        }}
                        className={!showTrash && navView === 'home' ? 'is-active' : ''}
                    >
                        <Home aria-hidden /> <span>Home</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('starred');
                            dismiss();
                            void import('@/lib/nativeHaptics').then((m) => m.hapticSelection()).catch(() => {});
                        }}
                        className={!showTrash && navView === 'starred' ? 'is-active' : ''}
                    >
                        <Star aria-hidden /> <span>Starred</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('shared');
                            dismiss();
                            void import('@/lib/nativeHaptics').then((m) => m.hapticSelection()).catch(() => {});
                        }}
                        className={!showTrash && navView === 'shared' ? 'is-active' : ''}
                    >
                        <Users aria-hidden /> <span>Shared</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('files');
                            navigate(null);
                            dismiss();
                            void import('@/lib/nativeHaptics').then((m) => m.hapticSelection()).catch(() => {});
                        }}
                        className={!showTrash && navView === 'files' ? 'is-active' : ''}
                    >
                        <Files aria-hidden /> <span>Files</span>
                    </button>
                    <button
                        onClick={() => {
                            setShowTrash(false);
                            setNavView('account');
                            dismiss();
                            void import('@/lib/nativeHaptics').then((m) => m.hapticSelection()).catch(() => {});
                        }}
                        className={!showTrash && navView === 'account' ? 'is-active' : ''}
                    >
                        <User aria-hidden /> <span>Account</span>
                    </button>
                </nav>
                <button
                    className="hc-fab"
                    onClick={() => setFabSheetOpen(true)}
                    aria-label="Add files or folders"
                    disabled={showTrash}
                >
                    <Upload aria-hidden />
                </button>
                {fabSheetOpen && (
                    <div className="modal-backdrop" onClick={() => setFabSheetOpen(false)}>
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-label="Add"
                            className="hc-dialog card-premium w-full max-w-sm p-4"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between">
                                <h2 className="hc-dialog-title">Add to HCloud</h2>
                                <button
                                    type="button"
                                    onClick={() => setFabSheetOpen(false)}
                                    className="icon-btn"
                                    aria-label="Close add menu"
                                >
                                    <X size={15} aria-hidden />
                                </button>
                            </div>
                            <div className="mt-4 flex flex-col gap-2">
                                <button
                                    type="button"
                                    className="btn-sm-ghost justify-start"
                                    onClick={() => {
                                        setFabSheetOpen(false);
                                        pickRef.current?.click();
                                    }}
                                >
                                    <Upload size={13} aria-hidden /> Upload files
                                </button>
                                <button
                                    type="button"
                                    className="btn-sm-ghost justify-start"
                                    onClick={() => {
                                        setFabSheetOpen(false);
                                        folderPickRef.current?.click();
                                    }}
                                >
                                    <FolderUp size={13} aria-hidden /> Upload folder
                                </button>
                                <button
                                    type="button"
                                    className="btn-sm-ghost justify-start"
                                    onClick={() => {
                                        setFabSheetOpen(false);
                                        setCreatingFolder(true);
                                        setFolderName('');
                                        dismiss();
                                    }}
                                >
                                    <FolderPlus size={13} aria-hidden /> New folder
                                </button>
                                <button
                                    type="button"
                                    className="btn-sm-ghost justify-start"
                                    onClick={() => {
                                        setFabSheetOpen(false);
                                        setCmdkOpen(true);
                                    }}
                                >
                                    <Search size={13} aria-hidden /> Search files
                                </button>
                            </div>
                        </div>
                    </div>
                )}
                {uploadsActive && (
                    <button
                        type="button"
                        className="hc-upload-minibar"
                        onClick={() => setTrayMin(false)}
                        aria-label="Show uploads"
                    >
                        <Loader2 size={13} className="animate-spin text-primary" aria-hidden />
                        <span>{queueHeaderLine(queueTotals(uploads), fmtBytes)}</span>
                        <span className="hc-minibar-view">View</span>
                    </button>
                )}
            </div>

            {detailsEntry && (
                <DetailsPane
                    entry={detailsEntry}
                    parentName={crumbs.length > 0 ? crumbs[crumbs.length - 1].name : 'My Files'}
                    kind={thumbKind(detailsEntry)}
                    kindLabel={displayKind(detailsEntry)}
                    shares={detailsShares}
                    activity={detailsActivity(detailsEntry, detailsShares ?? [])}
                    thumbUrl={thumbUrls.get(detailsEntry.id) ?? null}
                    onClose={() => setDetailsEntry(null)}
                    onOpen={() => void activate(detailsEntry)}
                    onDownload={() => void downloadOne(detailsEntry)}
                    onShare={() => void activate(detailsEntry)}
                    thumbCapture={thumbCaptures.get(detailsEntry.id) ?? undefined}
                    publicShare={
                        detailsPublicShare.kind === 'ready'
                            ? { url: detailsPublicShare.url, expiresAt: detailsPublicShare.expiresAt }
                            : null
                    }
                    onCreatePublicLink={() => void createDetailsPublicLink()}
                    onRevokePublicLink={() => void revokeDetailsPublicLink()}
                    onCopyPublicLink={() => void copyDetailsPublicLink()}
                    publicShareBusy={detailsPublicShare.kind === 'creating'}
                    publicShareError={detailsPublicShare.kind === 'error' ? detailsPublicShare.message : null}
                />
            )}

            {cmdkOpen && (
                <CommandPalette
                    open={cmdkOpen}
                    folders={allEntries.filter((e) => e.kind === 'folder')}
                    files={allEntries.filter((e) => e.kind !== 'folder')}
                    onClose={() => setCmdkOpen(false)}
                    onNavigate={(folderId) => navigate(folderId)}
                    onOpenEntry={(entry) => void activate(entry)}
                />
            )}

            {showSettings && (
                <SettingsDialog
                    onClose={() => {
                        setShowSettings(false);
                        setPinRefreshKey((k) => k + 1);
                    }}
                    onSignOut={(mode) => void signOut(mode)}
                    signingOut={signingOut}
                    storageLine={totals ? `${totalsLine(totals).stored} · ${totals.files} file${totals.files === 1 ? '' : 's'}` : undefined}
                    density={density}
                    onDensityChange={setDensity}
                    autoSync={autoSync}
                    onAutoSyncChange={setAutoSync}
                    theme={theme}
                    onThemeChange={setTheme}
                />
            )}

            {/*
              * Move to Trash is confirmed here rather than in an inline bar, so the row the
              * user is about to lose stays visible behind the dialog. The wording is
              * `trashPlanMany`'s, which is tested not to claim storage was reclaimed.
              */}
            {confirming && createPortal(
                <div className="modal-backdrop">
                    <div
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="hc-trash-title"
                        aria-describedby="hc-trash-detail"
                        className="hc-dialog card-premium w-full max-w-md p-6"
                    >
                        <span className="hc-dialog-icon">
                            <Trash2 aria-hidden />
                        </span>
                        <h2 id="hc-trash-title" className="hc-dialog-title">{confirming.plan.headline}</h2>
                        <p id="hc-trash-detail" className="hc-dialog-body">{confirming.plan.detail}</p>
                        <p className="hc-dialog-note">
                            You will have {confirming.plan.undoSeconds} seconds to undo.
                        </p>
                        <div className="hc-dialog-actions">
                            <button
                                type="button"
                                onClick={() => setConfirming(null)}
                                className="btn-sm-ghost"
                                autoFocus
                            >
                                Keep it
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    const rows = confirming.entries;
                                    setConfirming(null);
                                    // Phase 2, Track A: confirming the trash taps
                                    // in the shell. Dynamic import — the web bundle
                                    // never loads the plugin — and a missing
                                    // vibrator never blocks the trash.
                                    void import('@/lib/nativeHaptics').then((m) => m.hapticConfirm()).catch(() => {});
                                    runReversible('trash', rows);
                                }}
                                className="hc-btn-danger"
                            >
                                <Trash2 size={13} aria-hidden />
                                {confirming.plan.confirmLabel}
                            </button>
                        </div>
                    </div>
                </div>, document.body)}

            {/*
              * Delete forever. Through the single destructive funnel. Purge deletes the part
              * documents from the channel first, so `purgePlan` (with RECLAIMS_STORAGE) tells
              * the user the bytes really go.
              */}
            {purging && createPortal(
                <div className="modal-backdrop">
                    <div className="card-premium w-full max-w-md p-6">
                        <span className="hc-dialog-icon" style={{ background: 'hsl(var(--destructive) / 0.12)' }}>
                            <Trash2 />
                        </span>
                        <h2 className="mt-4 text-base font-semibold tracking-tight text-destructive">{purging.plan.title}</h2>
                        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{purging.plan.body}</p>
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                onClick={() => setPurging(null)}
                                className="btn-sm-ghost"
                                autoFocus
                            >
                                Cancel
                            </button>
                            <button
                                onClick={async () => {
                                    const targets = purging.entries;
                                    // Batch 4H: the vanish starts at once, before the durable intent is even written.
                                    hideNow(targets);
                                    setPurging(null);
                                    const index = indexRef.current;
                                    if (!index) return;
                                    const ids = targets.map((t) => t.id);
                                    const what =
                                        targets.length === 1
                                            ? `“${targets[0].name}”`
                                            : `${targets.length} items`;
                                    try {
                                        // Persist the intent FIRST: the funnel defers the
                                        // irreversible step 10 s for its undo window, and the
                                        // funnel is in-memory only — a reload inside the
                                        // window used to lose the confirmed delete silently
                                        // (Batch 4E). The index resumes it on the next open.
                                        await index.requestPurge(ids);
                                        const op = destructiveFunnel.request({
                                            kind: 'purge',
                                            itemIds: ids,
                                            commit: async () => {
                                                await index.executePurge(ids);
                                            },
                                        });
                                        // The undo bar: without it the 10 s window was
                                        // invisible and unusable — no way to see the
                                        // pending delete, or to cancel it.
                                        setPending({
                                            op,
                                            deadlineMs: Date.now() + UNDO_WINDOW_MS.purge,
                                            label: `Deleting ${what} forever.`,
                                        });
                                        void op.settled.then((outcome) => {
                                            setPending((current) =>
                                                current?.op.id === op.id ? null : current
                                            );
                                            if (outcome.status === 'committed') {
                                                notify(`${what} deleted forever.`);
                                            } else if (outcome.status === 'failed') {
                                                // The record stays in Trash: the bytes were
                                                // not deleted, so the file must stay for a retry.
                                                setManageError(
                                                    `That could not be deleted: ${describe(outcome.error)} — the file is still in Trash.`
                                                );
                                            }
                                            // 'undone' needs no message: the file never left Trash.
                                            void load(parentId);
                                        });
                                    } catch (err) {
                                        setManageError(`That could not be deleted: ${describe(err)}`);
                                    }
                                }}
                                className="hc-btn-danger"
                            >
                                <Trash2 size={13} aria-hidden />
                                {purging.plan.confirmLabel}
                            </button>
                        </div>
                    </div>
                </div>, document.body)}

            <ToastStack toasts={toasts} onDismiss={dismissToast} />
        </div>
    );
}
