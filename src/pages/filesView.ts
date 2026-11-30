import { bitmapCount, MANIFEST_SCHEMA_VERSION } from '@/lib/fileManifest';
import { getExtension, getFileCategory, isAudioFile, isImageFile, isVideoFile, resolveMimeType } from '@/lib/fileTypes';
import { decideOpenMode, type ChromiumHint, type Confidence, type OpenMode, type Prober } from '@/lib/openMode';
import { isStreamWorker, resolveStreamUrl } from '@/lib/streamUrl';
import { getSeamStatus } from '@/lib/seamProbe';
import { isTauriShell } from '@/lib/tauriShell';
import { isActiveShare } from '@/pages/shareView';
import type { IndexEntry, ShareRecord } from '@/index/index';

/**
 * Everything /files decides, as pure functions.
 *
 * Extracted because none of it needs a browser and all of it can silently misreport
 * someone's files: a sort that hides a folder, a size that reads 0 B for a real file,
 * an "interrupted" badge on a finished upload, or an empty state shown while a listing
 * is still loading. The page renders these results and makes no decisions of its own.
 */

/**
 * Index-side failure stages, in the same vocabulary as `X-HCloud-Stage`.
 *
 * The streaming path names the hop that failed rather than returning one generic
 * error, because "it didn't work" sent us hunting for a codec bug that was really a
 * broken bridge (§21.6). Opening the index, listing a folder and resolving a
 * breadcrumb fail for different reasons and need different actions, so they are never
 * collapsed into one message.
 */
export type IndexStage = 'index-open' | 'index-list' | 'index-path';

export interface StageFailure {
    stage: IndexStage;
    message: string;
}

/**
 * The one-line cross-device sync status for the drive header.
 *
 * Sync evidence, stated plainly: the oplog in the user's own channel IS the sync
 * mechanism, so "synced" means "the channel was read/written at <time>" and
 * "arrived" means ops another device wrote. Two states never say "synced":
 *
 *   • while a reconcile is still running (`syncing`) — the list is the cached
 *     mirror, not yet confirmed by the channel — the line says "Syncing…";
 *   • before any exchange has completed (`lastSyncAt` null) — the line says
 *     nothing has been exchanged yet, never a bare "Synced".
 *
 * AUTO-SAVE (feedback round 3, item 9): a pending queue is NOT reported here.
 * Every change is saved to this device the moment it happens (mirror + durable
 * op queue) and the channel post follows on the 1500 ms batch; the queue is the
 * normal window between those two, not an unsaved state, so naming its size as
 * "not yet synced" after every rename or trash was a nag, not information. The
 * one exception is local-only, where the channel genuinely cannot be reached:
 * there the queued count is the failure state, and it is named as queued.
 *
 * `syncing` is optional so hand-built status literals keep compiling; an absent
 * value means "not syncing", the same contract as `TelegramIndexStatus`.
 */
export function syncLine(status: {
    connected: boolean;
    pending: number;
    lastSyncAt: string | null;
    arrivedFromChannel: number;
    error: string | null;
    syncing?: boolean;
}): string {
    if (!status.connected) {
        const queue = status.pending > 0 ? ` ${status.pending} change${status.pending === 1 ? '' : 's'} queued — they will sync when your storage is reachable.` : '';
        return `Local only — your storage is not reachable this session.${queue}`;
    }
    if (status.syncing) {
        // A reconcile is in flight: the cached mirror is listable, but nothing
        // in it is confirmed by the channel yet — so no "Synced", no arrival
        // count, and no timestamp from an earlier exchange.
        return `Syncing with your storage…`;
    }
    if (!status.lastSyncAt) {
        // Connected, but no exchange has ever completed: claiming "Synced"
        // here would be a sync that never happened.
        return `Connected — nothing has been exchanged with your storage yet.`;
    }
    const arrived =
        status.arrivedFromChannel > 0
            ? ` ${status.arrivedFromChannel} change${status.arrivedFromChannel === 1 ? '' : 's'} arrived from your other device${status.arrivedFromChannel === 1 ? '' : 's'}`
            : '';
    const when = ` at ${fmtDate(status.lastSyncAt)}`;
    const allSynced = status.pending > 0 ? '' : ' · all changes synced';
    return `Synced with your storage${when}.${arrived}${allSynced}`;
}

export function fmtBytes(n: number): string {
    if (!Number.isFinite(n) || n < 0) return 'unknown size';
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
    }
    return `${v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
}

/**
 * Absolute local date and time.
 *
 * Absolute rather than relative on purpose: "2 minutes ago" has to be recomputed to
 * stay true, and a stale relative timestamp is a lie that looks like data. An
 * unparseable value says so instead of rendering "Invalid Date".
 */
export function fmtDate(iso: string): string {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return 'unknown date';
    return new Date(t).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

/**
 * Date only, no time — for narrow surfaces where the full timestamp cannot
 * fit (the Recents card meta line). A Recents card is ~170px wide; the full
 * fmtDate ("Nov 24, 2026, 12:58 PM") clipped to "Nov 24, 2…" in the live
 * check. The time adds nothing on a card whose job is recency, and the
 * full timestamp is one click away in the Details pane.
 */
export function fmtDateShort(iso: string): string {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return 'unknown date';
    return new Date(t).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
    });
}

/**
 * Folders first by name, then files newest first.
 *
 * Case-insensitive for folders, because a user reading a list does not think of
 * "Photos" and "archive" as being in different alphabets. Ties fall back to the id so
 * the order is stable across renders rather than depending on the storage layer.
 */
export function sortEntries(entries: readonly IndexEntry[]): IndexEntry[] {
    return [...entries].sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        if (a.kind === 'folder') {
            const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'accent' });
            return byName !== 0 ? byName : a.id.localeCompare(b.id);
        }
        const byDate = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        if (byDate !== 0 && !Number.isNaN(byDate)) return byDate;
        return a.id.localeCompare(b.id);
    });
}

/* ── An explicit sort, chosen by the user ────────────────────────────────────── */

export type SortKey = 'name' | 'size' | 'modified' | 'kind';
export type SortDir = 'asc' | 'desc';
export interface SortState {
    key: SortKey;
    dir: SortDir;
}

/** The default the drive opens with: A→Z, folders first. */
export const DEFAULT_SORT: SortState = { key: 'name', dir: 'asc' };

/**
 * What clicking a column header does.
 *
 * Clicking the already-active key reverses it. Clicking a new key adopts the direction
 * that key is normally read in: dates newest-first and sizes biggest-first (the useful
 * end of both), names and kinds A→Z. Starting dates on "oldest first" would make the
 * first click look broken to anyone looking for what changed recently.
 */
export function nextSort(current: SortState, key: SortKey): SortState {
    if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
    return { key, dir: key === 'modified' || key === 'size' ? 'desc' : 'asc' };
}

/**
 * Kind order for the "Kind" column. Folder is present so the map is total, but folders
 * are grouped ahead of files before this is ever consulted.
 */
const KIND_RANK: Record<ThumbKind, number> = { folder: 0, image: 1, video: 2, audio: 3, file: 4 };

function modifiedTime(entry: IndexEntry): number {
    return Date.parse(entry.updatedAt || entry.createdAt);
}

function nameOrder(a: IndexEntry, b: IndexEntry): number {
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'accent' });
}

function compareByKey(a: IndexEntry, b: IndexEntry, key: SortKey): number {
    switch (key) {
        case 'size': {
            // A broken size sorts as zero rather than poisoning every comparison with NaN.
            const sa = Number.isFinite(a.size) ? a.size : 0;
            const sb = Number.isFinite(b.size) ? b.size : 0;
            return sa - sb;
        }
        case 'modified': {
            const ta = modifiedTime(a);
            const tb = modifiedTime(b);
            const aBad = Number.isNaN(ta);
            const bBad = Number.isNaN(tb);
            if (aBad || bBad) return aBad === bBad ? 0 : aBad ? 1 : -1;
            return ta - tb;
        }
        case 'kind':
            return KIND_RANK[thumbKind(a)] - KIND_RANK[thumbKind(b)];
        default:
            return nameOrder(a, b);
    }
}

/**
 * The listing order the sort control asked for.
 *
 * 🔴 FOLDERS ARE ALWAYS ABOVE FILES. Direction applies WITHIN the folder group and
 * WITHIN the file group, never across the boundary — a "newest first" sort that
 * interleaved folders with files would make a folder you use every day disappear into
 * the middle of the page. `updatedAt` is the meaning of "Modified": a rename or move
 * today really did modify the record, even if the bytes were uploaded last year.
 *
 * An unparseable date is parked LAST in both directions, because a corrupt timestamp is
 * not "oldest" and not "newest" and bouncing it between the two ends on a direction flip
 * would put a broken row in front of the user half the time. Every comparison ends on
 * name then id, so no two renders can disagree about equal rows.
 */
export function sortEntriesBy(entries: readonly IndexEntry[], state: SortState): IndexEntry[] {
    return [...entries].sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        const bothDated = state.key === 'modified';
        const aBad = bothDated && Number.isNaN(modifiedTime(a));
        const bBad = bothDated && Number.isNaN(modifiedTime(b));
        // Park a corrupt date last without letting the direction flip move it to the top.
        if (aBad !== bBad) return aBad ? 1 : -1;
        let cmp = compareByKey(a, b, state.key);
        if (cmp !== 0 && state.dir === 'desc') cmp = -cmp;
        if (cmp !== 0) return cmp;
        return nameOrder(a, b) || a.id.localeCompare(b.id);
    });
}

export interface UploadProgress {
    /** True only when bytes are genuinely still missing. */
    interrupted: boolean;
    durableBytes: number;
    ackedParts: number;
    totalParts: number;
}

/**
 * Whether an entry's upload actually finished.
 *
 * `status` is authoritative, but it is written by the finalising step, so there is a
 * window where every protocol part is acknowledged and the status still says
 * 'uploading'. Calling that "interrupted" would tell a user bytes are missing when
 * they are not, so a full bitmap counts as finished too.
 */
export function uploadProgress(entry: IndexEntry): UploadProgress {
    const parts = entry.manifest?.parts ?? [];
    let acked = 0;
    let total = 0;
    for (const part of parts) {
        total += part.protocolParts;
        acked += bitmapCount(part.sentBitmap, part.protocolParts);
    }
    const allAcked = total > 0 && acked === total;
    return {
        interrupted: entry.kind === 'file' && entry.status !== 'complete' && !allAcked,
        durableBytes: entry.durableBytes,
        ackedParts: acked,
        totalParts: total,
    };
}

export type FilesView =
    | { kind: 'loading'; title: string; detail: string }
    | { kind: 'error'; stage: IndexStage; headline: string; detail: string }
    | { kind: 'empty'; title: string; detail: string }
    | {
          kind: 'list';
          entries: IndexEntry[];
          folders: number;
          files: number;
          summary: string;
          /** Bytes of the VISIBLE entries (folders contribute 0), so a view
              can state its own total instead of the whole account's. A query
              scopes it to the matches. */
          bytes: number;
      };

export interface ViewInput {
    loading: boolean;
    failure: StageFailure | null;
    entries: readonly IndexEntry[];
    /** null at the root. Changes the empty-state wording, which is the point. */
    parentId: string | null;
    /** Live name filter from the search box. '' (or absent) means no filtering. */
    query?: string;
    /** Explicit column sort. Absent means the drive's default order, unchanged. */
    sort?: SortState;
    /** Override for the empty state — Starred/Shared name their own emptiness
        ("Nothing starred yet") instead of claiming the drive has no files. */
    empty?: { title: string; detail: string };
}

/**
 * Case-insensitive substring match on the entry name (which includes the extension,
 * so "mp4" finds videos and "report" finds report.pdf). A blank query returns every
 * entry in its given order — filtering must never reorder or drop anything by itself.
 */
export function filterByQuery(entries: readonly IndexEntry[], query: string): IndexEntry[] {
    const q = query.trim().toLowerCase();
    if (!q) return [...entries];
    return entries.filter((e) => e.name.toLowerCase().includes(q));
}

/* ── Recents, global search, density, starring ───────────────────────────── */

/**
 * Recents (Box model, research D-2026-11-27-K).
 *
 * Box's Recents page holds the last 1,000 files accessed; the grid on Home
 * shows the most recent few (parent folder in the card tooltip, not under
 * the name — the card is too narrow for both, see the round-2 date fix).
 * Files only — a folder is a place, not a thing you reopen — newest `updatedAt`
 * first, an unparseable date parks last (same rule as sortEntriesBy).
 */
export const RECENTS_CAP = 1000;
export const RECENTS_GRID_LIMIT = 8;

export function recentEntries(
    entries: readonly IndexEntry[],
    opts: { limit?: number } = {}
): IndexEntry[] {
    const limit = opts.limit ?? RECENTS_GRID_LIMIT;
    // A trashed file is never recent: Trash is where it lives now. The
    // caller passes the whole account, and listAll() already excludes
    // trashed entries — but a stale snapshot must not resurrect one here
    // either (Batch 4G: trashed files sat in Recents with "Move to Trash"
    // still offered, so every trash click looked dead).
    const files = entries.filter((e) => e.kind === 'file' && e.trashedAt === null);
    const time = (e: IndexEntry): number => {
        const t = Date.parse(e.updatedAt);
        return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
    };
    return [...files]
        .sort((a, b) => time(b) - time(a) || a.name.localeCompare(b.name))
        .slice(0, Math.min(limit, RECENTS_CAP));
}

/**
 * Global search (audit #12).
 *
 * `filterByQuery` only ever saw the current folder. This searches a flat
 * all-folders list (from `FileIndex.listAll`) by name, ranked the way Drive
 * ranks: an exact-name match first, then folders before files, then most
 * recently updated first. A blank query matches nothing — global search with
 * no query is the whole drive, which is what the list already shows.
 */
export function globalSearch(allEntries: readonly IndexEntry[], query: string): IndexEntry[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const matched = allEntries.filter((e) => e.name.toLowerCase().includes(q));
    const time = (e: IndexEntry): number => {
        const t = Date.parse(e.updatedAt);
        return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
    };
    const exact = (e: IndexEntry): number => (e.name.toLowerCase() === q ? 0 : 1);
    const folderFirst = (e: IndexEntry): number => (e.kind === 'folder' ? 0 : 1);
    return [...matched].sort(
        (a, b) =>
            exact(a) - exact(b) ||
            folderFirst(a) - folderFirst(b) ||
            time(b) - time(a) ||
            a.name.localeCompare(b.name)
    );
}

/**
 * Density (Drive model, research D-2026-11-27-B / D-2026-11-27-I).
 *
 * Two densities, not three: Comfortable 56 px (the frozen default) and Compact
 * 44 px (Dropbox's row height). No text-size change, no removed information.
 * Touch stays 56 px whatever the setting — 44 px is below the touch minimum,
 * so the compact value only ever applies to a fine pointer.
 */
export type Density = 'comfortable' | 'compact';

export function densityRowHeight(density: Density, isTouch: boolean): number {
    if (isTouch) return 56;
    return density === 'compact' ? 44 : 56;
}

export function nextDensity(density: Density): Density {
    return density === 'compact' ? 'comfortable' : 'compact';
}

/**
 * Starring is local-only by design: there is no server and no starred flag in
 * the index, so the set of starred ids lives in this browser's localStorage.
 * A star survives a reload on this device; it does not sync, and the UI must
 * never claim otherwise. Pure set helpers — the page owns persistence.
 */
export function toggleStarred(starred: ReadonlySet<string>, id: string): ReadonlySet<string> {
    const next = new Set(starred);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
}

export function starredEntries(
    entries: readonly IndexEntry[],
    starred: ReadonlySet<string>
): IndexEntry[] {
    return entries.filter((e) => starred.has(e.id));
}

/**
 * The Shared view: entries with at least one LIVE share link. Revoked and
 * expired links do not count — a file whose only link was revoked is not
 * "shared" any more, and showing it there would be a lie. Shares for entries
 * that no longer exist are ignored.
 */
export function sharedEntries(
    entries: readonly IndexEntry[],
    shares: readonly ShareRecord[],
    nowMs: number
): IndexEntry[] {
    const live = new Set<string>();
    for (const share of shares) {
        if (isActiveShare(share, nowMs)) live.add(share.entryId);
    }
    return entries.filter((e) => live.has(e.id));
}

export interface ActivityEvent {
    at: string;
    label: string;
}

/**
 * Activity for the details pane (P5) — and the honesty rule that goes with it.
 *
 * The tab lists ONLY facts the app actually knows: when the entry was created,
 * when it was last modified, and when each share link was created or revoked.
 * Nothing is inferred, nothing is backfilled, and an entry with no share has
 * no share event. A file the user only just uploaded has exactly one line.
 * Newest first.
 */
export function detailsActivity(
    entry: IndexEntry,
    shares: readonly ShareRecord[]
): ActivityEvent[] {
    const events: ActivityEvent[] = [
        { at: entry.createdAt, label: 'File created' },
    ];
    if (entry.updatedAt && entry.updatedAt !== entry.createdAt) {
        events.push({ at: entry.updatedAt, label: 'File modified' });
    }
    for (const share of shares) {
        if (share.entryId !== entry.id) continue;
        const expiry = share.expiresAt ? ` — expires ${fmtDate(share.expiresAt)}` : '';
        events.push({ at: share.createdAt, label: `Share link created${expiry}` });
        if (share.revokedAt) {
            events.push({ at: share.revokedAt, label: 'Share link revoked' });
        }
    }
    return events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

const HEADLINES: Record<IndexStage, string> = {
    'index-open': 'The file index could not be opened on this device.',
    'index-list': 'This folder could not be listed.',
    'index-path': 'The folder path could not be resolved.',
};

/**
 * Exactly one of four states.
 *
 * Ordered so a failure is never hidden by a stale list and an empty state is never
 * shown while a listing is still in flight — both of which read as "your files are
 * gone" to someone who has just uploaded something.
 */
export function selectView(input: ViewInput): FilesView {
    if (input.failure) {
        return {
            kind: 'error',
            stage: input.failure.stage,
            headline: HEADLINES[input.failure.stage],
            detail: input.failure.message,
        };
    }
    if (input.loading) {
        return {
            kind: 'loading',
            title: 'Loading your files…',
            detail: 'Reading the index on this device.',
        };
    }
    if (input.entries.length === 0) {
        if (input.empty) return { kind: 'empty', title: input.empty.title, detail: input.empty.detail };
        return input.parentId === null
            ? { kind: 'empty', title: 'No files yet', detail: 'Nothing is stored on this device yet.' }
            : { kind: 'empty', title: 'This folder is empty', detail: 'Nothing has been put in this folder.' };
    }
    const sorted = input.sort ? sortEntriesBy(input.entries, input.sort) : sortEntries(input.entries);
    const query = (input.query ?? '').trim();
    const visible = query ? filterByQuery(sorted, query) : sorted;
    if (visible.length === 0) {
        // The folder is NOT empty — the filter is. Saying "this folder is empty" here
        // would make the user think their files vanished behind a typo.
        return {
            kind: 'empty',
            title: `No matches for "${query}"`,
            detail: `${sorted.length} item${sorted.length === 1 ? '' : 's'} in this folder — try a different spelling.`,
        };
    }
    const folders = visible.filter((e) => e.kind === 'folder').length;
    const files = visible.length - folders;
    const bytes = visible.reduce((sum, e) => sum + (Number.isFinite(e.size) && e.size > 0 ? e.size : 0), 0);
    return {
        kind: 'list',
        entries: visible,
        folders,
        files,
        bytes,
        summary: query
            ? `${visible.length} of ${sorted.length} match${sorted.length === 1 ? 'es' : ''} "${query}"`
            : `${folders} folder${folders === 1 ? '' : 's'} · ${files} file${files === 1 ? '' : 's'}`,
    };
}

/* ── What clicking a row does ────────────────────────────────────────────────── */

/**
 * Why a file cannot be opened. Each one needs a different action from the user, so
 * they are never collapsed into "this file cannot be opened".
 */
export type BlockedWhy = 'incomplete' | 'finalising' | 'no-manifest' | 'stale-manifest' | 'empty';

export type RowAction =
    | { kind: 'open-folder'; folderId: string }
    | {
          kind: 'view';
          manifestId: string;
          fileName: string;
          mode: OpenMode;
          confidence: Confidence;
          /** A caveat worth showing before the viewer decides for itself. */
          userMessage?: string;
      }
    | { kind: 'download'; manifestId: string; fileName: string; reason: string }
    | { kind: 'blocked'; why: BlockedWhy; headline: string; detail: string };

/**
 * 🔴 A ROW NEVER STARTS A STREAM THAT CANNOT COMPLETE.
 *
 * The refusals below mirror, on this side of the bridge, the failures the serving path
 * already returns — a missing manifest is its 404, an unfinished upload its 409. Firing
 * the request anyway would spend a Service Worker round trip to be told what is already
 * known here, and the user would watch a player fail instead of reading a sentence
 * saying what to do. §21.6: a transport that cannot deliver must never be presented as
 * a format problem, and the cheapest way to honour that is not to ask.
 *
 * `probeFn` and `chromiumHint` are injectable for the same reason `decideOpenMode`
 * takes them: jsdom's `canPlayType` returns '' for everything, so without them every
 * video would test as unplayable and the interesting branches would be unreachable.
 */
export function decideRowAction(
    entry: IndexEntry,
    probeFn?: Prober,
    chromiumHint?: ChromiumHint
): RowAction {
    if (entry.kind === 'folder') return { kind: 'open-folder', folderId: entry.id };

    const manifest = entry.manifest;
    if (!manifest) {
        return {
            kind: 'blocked',
            why: 'no-manifest',
            headline: 'This device does not know where this file’s bytes are.',
            detail:
                'The list has the file, but not the manifest that records which stored messages ' +
                'hold its parts, so there is nothing to fetch from. Rebuilding the index from the ' +
                'your storage restores it.',
        };
    }

    if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
        return {
            kind: 'blocked',
            why: 'stale-manifest',
            headline: 'This file was stored by an older version of HCloud.',
            detail:
                `Its manifest is schema v${manifest.schemaVersion} and this build reads ` +
                `v${MANIFEST_SCHEMA_VERSION}. The bytes are still stored; the record that ` +
                'describes them has to be migrated before they can be read back.',
        };
    }

    // The bridge's own gate is `manifest.status !== 'complete'`, so that is the
    // predicate used here too. The two refusals below differ because "bytes are
    // missing" and "the last write has not landed" are different facts, and telling
    // someone their bytes are missing when they are not is the mislabelling this
    // codebase keeps having to undo.
    if (manifest.status !== 'complete') {
        const progress = uploadProgress(entry);
        if (!progress.interrupted && progress.totalParts > 0) {
            return {
                kind: 'blocked',
                why: 'finalising',
                headline: 'This file has just finished uploading.',
                detail:
                    `All ${progress.totalParts} parts are acknowledged as stored, but the record ` +
                    'has not been marked complete yet. Nothing is missing — this clears on its own ' +
                    'in a moment.',
            };
        }
        return {
            kind: 'blocked',
            why: 'incomplete',
            headline: 'This file is still uploading.',
            detail:
                `${fmtBytes(progress.durableBytes)} of ${fmtBytes(entry.size)} are stored so far` +
                (progress.totalParts > 0
                    ? ` (${progress.ackedParts} of ${progress.totalParts} parts)`
                    : '') +
                '. Opening it would ask for bytes it does not have yet, so it is not ' +
                'offered until the upload is resumed and finished.',
        };
    }

    if (entry.size <= 0) {
        return {
            kind: 'blocked',
            why: 'empty',
            headline: 'This file is empty.',
            detail: 'It was stored with a length of zero bytes, so there is nothing to show.',
        };
    }

    const decision = decideOpenMode(entry.name, manifest.mimeType || entry.mimeType, probeFn, chromiumHint);
    // The manifest's own id, not the entry's: the serving path looks the file up in the
    // manifest store by that key, and an index entry is not required to reuse it.
    if (decision.mode.kind === 'download') {
        return {
            kind: 'download',
            manifestId: manifest.id,
            fileName: entry.name,
            reason: decision.userMessage ?? decision.mode.note,
        };
    }
    return {
        kind: 'view',
        manifestId: manifest.id,
        fileName: entry.name,
        mode: decision.mode,
        confidence: decision.confidence,
        userMessage: decision.userMessage,
    };
}

/* ── Whether the serving path can answer at all ──────────────────────────────── */

/**
 * Why a stream cannot be served, in the same vocabulary as `X-HCloud-Stage`.
 *
 * `sw-foreign-worker` is the one that cost a whole round. A page can be controlled by a
 * Service Worker that is not ours, and `navigator.serviceWorker.controller` cannot tell
 * the difference — it answers "is SOME worker controlling this page". On build d3a32ea
 * `sw.js` held the scope, the gate passed, and every click 404'd in 7 ms while the error
 * card said "This is not a problem with the file or its format". True, and useless.
 */
export type GateStage =
    | 'worker-unsupported'
    | 'sw-unsupported'
    | 'sw-not-controlling'
    | 'sw-foreign-worker';

export interface GateInput {
    /**
     * Account mode needs one MTProto client per device. Normally a SharedWorker; a
     * native single-window shell (Capacitor/Tauri) may use a dedicated Worker instead.
     */
    workerSupported: boolean;
    /** The bytes are served by a Service Worker intercepting our own stream URLs. */
    serviceWorkerSupported: boolean;
    /**
     * `navigator.serviceWorker.controller?.scriptURL ?? null`.
     *
     * The SCRIPT, not a boolean. A boolean is what let a foreign worker satisfy this.
     */
    controllerScriptUrl: string | null;
    /**
     * DESKTOP ARM (Phase 3 recheck, 29 Nov 2026): true when the page runs in the
     * Tauri shell AND the Rust chunk provider is installed
     * (`installDesktopRangeProvider`, FilesPage mount effect). The shell
     * deliberately never registers a Service Worker, so `controllerScriptUrl`
     * is always null there — without this arm every click was refused. When
     * set, the seam is the transport and the SW checks below are skipped.
     * Absent/false on the web: the web path is unchanged.
     */
    seamReady?: boolean;
}

export type StreamGate =
    | { kind: 'ready' }
    | { kind: 'blocked'; stage: GateStage; headline: string; detail: string; reloadFixes: boolean };

/**
 * Can a file be served right now?
 *
 * Discriminated on a STRING and not on an `ok: boolean`. `tsconfig.app.json` sets
 * `strict: false`, which turns off `strictNullChecks`, and without it TypeScript does
 * not narrow a boolean-literal discriminant by truthiness — `if (!gate.ok)` compiles
 * but leaves the union unnarrowed, so the blocked branch silently accepts the ready
 * one. Every other decision in this file discriminates on `kind` for the same reason.
 */
export function streamGate(input: GateInput): StreamGate {
    if (!input.workerSupported) {
        return {
            kind: 'blocked',
            stage: 'worker-unsupported',
            headline: 'This browser cannot open your files.',
            detail:
                'HCloud keeps one connection per device, which needs a SharedWorker. ' +
                'This browser does not have one. Updating Android System WebView (148 or newer) ' +
                'or using a desktop browser fixes it.',
            reloadFixes: false,
        };
    }
    // Desktop arm: the Tauri shell serves bytes through the Rust Range seam,
    // never through a Service Worker — a null controller is expected there,
    // not a fault. Checked before the SW checks so the shell is never
    // refused for not having a worker it deliberately never registers.
    if (input.seamReady) return { kind: 'ready' };
    if (!input.serviceWorkerSupported) {
        return {
            kind: 'blocked',
            stage: 'sw-unsupported',
            headline: 'This browser cannot stream stored files.',
            detail:
                'Files are served to the player by a Service Worker, which this browser does not ' +
                'support. Downloading still works.',
            reloadFixes: false,
        };
    }
    if (!input.controllerScriptUrl) {
        return {
            kind: 'blocked',
            stage: 'sw-not-controlling',
            headline: 'The part of HCloud that fetches your files has not started yet.',
            detail:
                'Nothing is controlling this page, so a request for your file would go to the ' +
                'network instead of to your storage and come back empty. This is not a problem ' +
                'with the file. Reload once and it will be there.',
            reloadFixes: true,
        };
    }
    if (!isStreamWorker(input.controllerScriptUrl)) {
        return {
            kind: 'blocked',
            stage: 'sw-foreign-worker',
            headline: 'Another service worker is holding this page.',
            detail:
                `This page is controlled by ${input.controllerScriptUrl}, not by HCloud's file ` +
                'server, so a request for your file would be handed to the network and come back ' +
                '404. Reloading replaces it. This is not a problem with the file or its format.',
            reloadFixes: true,
        };
    }
    return { kind: 'ready' };
}

/* ── The one decision a click goes through ───────────────────────────────────── */

export type ClickPlan =
    | { kind: 'open-folder'; folderId: string }
    | {
          kind: 'view';
          manifestId: string;
          fileName: string;
          mode: OpenMode;
          confidence: Confidence;
          userMessage?: string;
          /** Prebuilt here so the component never constructs a stream URL itself. */
          inlineUrl: string;
          downloadUrl: string;
      }
    | { kind: 'download'; manifestId: string; fileName: string; reason: string; downloadUrl: string }
    | { kind: 'blocked'; why: BlockedWhy; headline: string; detail: string }
    | { kind: 'not-ready'; stage: GateStage; headline: string; detail: string; reloadFixes: boolean };

/**
 * 🔴 THE ONLY WAY A STREAM URL COMES INTO EXISTENCE.
 *
 * A URL is returned only on the `view` and `download` plans, and those are reachable
 * only when the gate is ready — so a page that uses nothing but this cannot issue a
 * request the bridge has no chance of answering. `FilesPage.tsx` contains no
 * `streamUrl(` call at all, and a test asserts that, because "the component is careful"
 * is not a property anything can check.
 *
 * The entry's own refusal is reported ahead of the gate: it is specific, actionable, and
 * true whether or not the worker is running.
 */
/* ── row thumbnails ────────────────────────────────────────────────────────── */

/**
 * What a row's leading tile should show. Pure classification from the name and
 * stored MIME (never the browser's File.type — see fileTypes.ts for why).
 *
 * Thumbnails are DERIVED CLIENT-SIDE from the same streamed bytes — no extra
 * thumbnail document is ever stored in the channel, which is what keeps "no own
 * server" true: an image row loads its own inline URL in an <img>, a video row
 * lets a metadata-only <video> show its first frame, everything else gets a
 * category glyph. An interrupted upload has no bytes to show, so it gets the
 * glyph too.
 */
export type ThumbKind = 'folder' | 'image' | 'video' | 'audio' | 'file';

export function thumbKind(entry: IndexEntry): ThumbKind {
    if (entry.kind === 'folder') return 'folder';
    if (entry.status !== 'complete') return 'file';
    if (isImageFile(entry.name, entry.mimeType)) return 'image';
    if (isVideoFile(entry.name, entry.mimeType)) return 'video';
    if (isAudioFile(entry.name, entry.mimeType)) return 'audio';
    return 'file';
}

/**
 * The human Kind-column label for a row. `thumbKind` is a thumbnail decision
 * (five buckets); the Kind column is what the person reads, so it names the
 * real kind: a PDF is a PDF and a .txt is Text, not the generic "File" both
 * used to share. Folders stay "Folder" here — the SIZE column is the one
 * that must not repeat it (it renders "—" for a folder).
 *
 * The extension wins over a generic stored MIME, the same rule
 * `resolveMimeType` applies: Windows leaves File.type empty for common
 * containers, so a file stored as application/octet-stream is still a Video
 * when its name ends in .mkv. An interrupted upload has no kind to show
 * yet — its bytes are not all here — so it reads "File" until it completes.
 */
export function displayKind(entry: IndexEntry): string {
    if (entry.kind === 'folder') return 'Folder';
    if (entry.status !== 'complete') return 'File';
    const mime = resolveMimeType(entry.name, entry.mimeType);
    const ext = getExtension(entry.name);
    if (mime === 'application/pdf') return 'PDF';
    if (ext === 'txt' || ext === 'md' || ext === 'log') return 'Text';
    if (
        ext === 'xls' ||
        ext === 'xlsx' ||
        ext === 'ods' ||
        ext === 'csv' ||
        ext === 'numbers'
    ) {
        return 'Spreadsheet';
    }
    if (ext === 'ppt' || ext === 'pptx' || ext === 'odp' || ext === 'key') return 'Presentation';
    if (
        ext === 'doc' ||
        ext === 'docx' ||
        ext === 'odt' ||
        ext === 'rtf' ||
        ext === 'epub' ||
        ext === 'pages'
    ) {
        return 'Document';
    }
    switch (getFileCategory(entry.name, entry.mimeType)) {
        case 'image':
            return 'Image';
        case 'video':
            return 'Video';
        case 'audio':
            return 'Audio';
        case 'archive':
            return 'Archive';
        case 'code':
            return 'Code';
        case 'document':
            return 'Document';
        default:
            return 'File';
    }
}

/**
 * The inline stream URL to render a media thumbnail from, or null when the row
 * should show its glyph (folders, non-media, audio, VIDEO, not-ready gate,
 * unviewable file).
 *
 * 🔴 IMAGES ONLY. A video row used to mount a metadata-only `<video>` pointed at the
 * file's own stream URL — so a folder of N videos fired N concurrent full-bridge reads
 * through the single page client, and opening a file queued behind the very thumbnails
 * it had asked for, worst for long files. The ONLY element allowed to open a video's
 * stream is the player (`FilesPage`'s `MediaPlayer`); every video row renders the
 * glyph. Images keep their thumbnail: an `<img>` read is bounded and small, and it is
 * the row thumbnail that never visibly stalls.
 *
 * The URL is built HERE — the only sanctioned constructor — so FilesPage passes a
 * plain string to the tile component and never sees `streamUrl(` itself (a test
 * asserts that). A 'view' plan means the gate is ready AND the file is openable;
 * anything else falls back to the glyph rather than showing a broken image.
 */
export function thumbUrlFor(
    entry: IndexEntry,
    gate: StreamGate,
    probeFn?: Prober,
    chromiumHint?: ChromiumHint
): string | null {
    if (entry.kind !== 'file' || thumbKind(entry) !== 'image') return null;
    // Track A: on a dead seam the <img> would fail and the tile would show
    // a broken image — the glyph is the honest fallback. The viewer still
    // opens the image through the bridge; only the row tile degrades.
    if (isTauriShell() && getSeamStatus().state === 'failed') return null;
    const plan = planClick(entry, gate, probeFn, chromiumHint);
    return plan.kind === 'view' ? plan.inlineUrl : null;
}

/** A capture request for a video poster or a PDF first page, or null. */
export interface ThumbCapture {
    entryId: string;
    kind: 'video' | 'pdf';
    /** The stream URL to capture from — the same one the player would use. */
    url: string;
    name: string;
    /** Bridge ref for the dead-seam prefix capture (Track A). */
    ref?: { id: string; name: string; size: number; mimeType?: string };
}

/**
 * The thumbnail decision for video + PDF rows.
 *
 * Images already get a real thumbnail from `thumbUrlFor` (the browser paints
 * the image directly); video and PDF rows get a CAPTURE request instead: the
 * inline stream URL, handed to the thumbnail service in
 * `src/lib/thumbnails.ts`, which captures one poster at a time, only for a
 * row that is actually visible, and caches it per file. The row itself still
 * never mounts a media element — the service owns the one detached element.
 *
 * The gate is the same one `planClick` enforces, so no capture URL can come
 * into existence before the stream is servable, and an interrupted or
 * unmanifested file never gets one. Audio returns null on purpose: no
 * meaningful visual thumbnail exists for sound.
 */
export function thumbCaptureFor(
    entry: IndexEntry,
    gate: StreamGate,
    probeFn?: Prober,
    chromiumHint?: ChromiumHint
): ThumbCapture | null {
    if (entry.kind !== 'file' || entry.status !== 'complete') return null;
    const kind = thumbKind(entry);
    const isPdf = kind === 'file' && resolveMimeType(entry.name, entry.mimeType) === 'application/pdf';
    if (kind !== 'video' && !isPdf) return null;
    const plan = planClick(entry, gate, probeFn, chromiumHint);
    if (plan.kind !== 'view') return null;
    return {
        entryId: entry.id,
        kind: isPdf ? 'pdf' : 'video',
        url: plan.inlineUrl,
        name: entry.name,
        ref: { id: plan.manifestId, name: plan.fileName, size: entry.size, mimeType: entry.mimeType },
    };
}

export function planClick(
    entry: IndexEntry,
    gate: StreamGate,
    probeFn?: Prober,
    chromiumHint?: ChromiumHint
): ClickPlan {
    const action = decideRowAction(entry, probeFn, chromiumHint);
    if (action.kind === 'open-folder' || action.kind === 'blocked') return action;

    if (gate.kind === 'blocked') {
        return {
            kind: 'not-ready',
            stage: gate.stage,
            headline: gate.headline,
            detail: gate.detail,
            reloadFixes: gate.reloadFixes,
        };
    }

    // The size + mime ride along so the desktop shell can build an
    // hcloud-range:// URL (Rust needs both before it can answer a Range);
    // on the web resolveStreamUrl() ignores them and returns the SW URL.
    const ref = {
        id: action.manifestId,
        name: action.fileName,
        size: entry.size,
        mimeType: entry.mimeType,
    };
    if (action.kind === 'download') {
        return { ...action, downloadUrl: resolveStreamUrl(ref, 'attachment') };
    }
    return { ...action, inlineUrl: resolveStreamUrl(ref), downloadUrl: resolveStreamUrl(ref, 'attachment') };
}

/* ── Task 2b: rename ─────────────────────────────────────────────────────────── */

export type RenameCheck =
    | { kind: 'ok'; name: string }
    | { kind: 'unchanged' }
    | { kind: 'invalid'; reason: string };

/**
 * Is this a name the index will accept?
 *
 * The same rules as `assertName` in the index interface, evaluated BEFORE the call so
 * the user sees why while they are still typing rather than as a thrown error. The rules
 * are restated rather than imported because `assertName` throws, and a form needs a
 * value; the index remains the enforcer, so a drift here cannot corrupt anything.
 *
 * `unchanged` is a distinct answer, not an error: renaming a file to its own name is a
 * no-op, and reporting it as a failure would be a lie.
 */
export function checkRename(entry: IndexEntry, raw: string): RenameCheck {
    const name = raw.trim();
    if (name.length === 0) return { kind: 'invalid', reason: 'A name cannot be empty.' };
    if (name.length > 255) {
        return { kind: 'invalid', reason: `A name cannot exceed 255 characters (this one is ${name.length}).` };
    }
    if (/[/\\]/.test(name)) {
        return { kind: 'invalid', reason: 'A name cannot contain "/" or "\\".' };
    }
    if (name === entry.name) return { kind: 'unchanged' };
    return { kind: 'ok', name };
}

/**
 * Is this a usable name for a NEW folder in this listing?
 *
 * 🔴 THE PAGE CHOOSES NOTHING. Same rule as `checkRename` — the name rules themselves come
 * from `assertName`, which the index enforces and which would THROW on a bad name. A page
 * that called `createFolder` with unvalidated input would surface that throw as a generic
 * error toast, so the decision is made here, tested, and the page only renders the answer.
 *
 * The duplicate check is a courtesy rather than a rule: the index permits two folders with
 * the same name in one parent (they have different ids and the tree stays well-formed), but
 * a person cannot tell them apart afterwards. So it is a WARNING that still allows the
 * create, not a refusal — refusing would be inventing a constraint the data model does not
 * have, which is worse than a duplicate the user chose.
 */
export type NewFolderCheck =
    | { kind: 'ok'; name: string; warning: string | null }
    | { kind: 'invalid'; reason: string };

export function checkNewFolder(raw: string, siblings: readonly IndexEntry[]): NewFolderCheck {
    const name = raw.trim();
    if (name.length === 0) return { kind: 'invalid', reason: 'A folder needs a name.' };
    if (name.length > 255) {
        return { kind: 'invalid', reason: `A name cannot exceed 255 characters (this one is ${name.length}).` };
    }
    if (/[/\\]/.test(name)) {
        return { kind: 'invalid', reason: 'A name cannot contain "/" or "\\".' };
    }
    const clash = siblings.some(
        (e) => e.kind === 'folder' && e.trashedAt === null && e.name.toLowerCase() === name.toLowerCase()
    );
    return {
        kind: 'ok',
        name,
        warning: clash ? `This folder already has something called "${name}". You will have two.` : null,
    };
}

/**
 * What a rename does and does not change.
 *
 * 🔴 REWRITTEN FOR TASK 2.4, AND THE OLD WORDING WAS THE INTERESTING PART. It said
 * "rebuilding the index from your channel would restore the old name", which was true and
 * is now false: a rename is an oplog entry, so a rebuild replays it. Leaving that sentence
 * standing would have told the user their rename was fragile when it had just been made
 * durable — and §26.2's open question, whether a rename is user data, is what changed
 * underneath it.
 *
 * The first sentence stays true and still matters: the document in Telegram keeps the name
 * it was uploaded with, because rewriting it would mean re-uploading the file to change a
 * label. So the two names legitimately differ, and anyone reading the channel directly in
 * a Telegram client sees the original.
 */
export const RENAME_CAVEAT =
    'This changes the name in HCloud only. The stored copy keeps the original name it was ' +
    'uploaded with — but the new ' +
    'name is saved too, so it survives clearing this browser.';

/* ── Task 2b: move ───────────────────────────────────────────────────────────── */

export interface MoveTarget {
    /** null is the root. Never ''. */
    id: string | null;
    name: string;
    /** Nesting depth, for indentation. Root is 0. */
    depth: number;
}

/**
 * The folders this entry may be moved into.
 *
 * 🔴 A CYCLE IS NOT OFFERED, RATHER THAN REFUSED LATER. `LocalFileIndex.move` already
 * rejects a move into an entry's own descendant, but an option that throws when picked is
 * a defect in the list, not a safety feature: moving a folder into its own child would
 * detach that whole subtree from the root, and every file under it would vanish from
 * every folder view — the same shape of loss as `parentId: ''` (invariant 4).
 *
 * Excluded: the entry itself, everything beneath it, and its current parent (a no-op).
 */
export function moveTargets(entry: IndexEntry, allFolders: readonly IndexEntry[]): MoveTarget[] {
    const children = new Map<string | null, IndexEntry[]>();
    for (const f of allFolders) {
        const key = f.parentId;
        const list = children.get(key) ?? [];
        list.push(f);
        children.set(key, list);
    }

    const forbidden = new Set<string>([entry.id]);
    const collect = (id: string) => {
        for (const child of children.get(id) ?? []) {
            if (forbidden.has(child.id)) continue;
            forbidden.add(child.id);
            collect(child.id);
        }
    };
    collect(entry.id);

    const out: MoveTarget[] = [];
    if (entry.parentId !== null) out.push({ id: null, name: 'My Files', depth: 0 });

    const walk = (parentId: string | null, depth: number) => {
        const sorted = [...(children.get(parentId) ?? [])].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'accent' })
        );
        for (const folder of sorted) {
            if (forbidden.has(folder.id)) continue;
            if (folder.id !== entry.parentId) out.push({ id: folder.id, name: folder.name, depth });
            walk(folder.id, depth + 1);
        }
    };
    walk(null, entry.parentId === null ? 0 : 1);
    return out;
}

/**
 * The folders a WHOLE SELECTION may be moved into.
 *
 * Not `moveTargets` of the first entry: a destination legal for one member can be illegal
 * for another — dragging a folder and a file together onto the folder's own child must not
 * be offered, because the move would half-succeed and leave the pair split across a
 * detached subtree. The answer is the intersection, so every row in the list is legal for
 * every selected item.
 *
 * A single entry's own parent is excluded by `moveTargets` as a no-op; with several items
 * from different parents that exclusion cannot apply, so the common parent is only dropped
 * when they all share it.
 */
export function moveTargetsForMany(
    entries: readonly IndexEntry[],
    allFolders: readonly IndexEntry[]
): MoveTarget[] {
    if (entries.length === 0) return [];
    if (entries.length === 1) return moveTargets(entries[0], allFolders);

    const lists = entries.map((entry) => moveTargets(entry, allFolders));
    const counts = new Map<string, number>();
    for (const list of lists) {
        // One entry's list cannot contain a duplicate id, so counting is a safe intersection.
        for (const target of list) counts.set(target.id ?? '\u0000root', (counts.get(target.id ?? '\u0000root') ?? 0) + 1);
    }
    const out: MoveTarget[] = [];
    for (const target of lists[0]) {
        if (counts.get(target.id ?? '\u0000root') === entries.length) out.push(target);
    }
    return out;
}

/**
 * The selected entries, in the order they are shown.
 *
 * A `Set` has no order worth relying on, and the ORDER matters: "rename the selection"
 * acts on the first, and a move or download runs in this sequence. Taken from the visible
 * list so what happens first is what the user sees first.
 */
export function selectedEntriesIn(
    entries: readonly IndexEntry[],
    selected: ReadonlySet<string>
): IndexEntry[] {
    const out: IndexEntry[] = [];
    for (const entry of entries) if (selected.has(entry.id)) out.push(entry);
    return out;
}

/* ── Task 2b: trash, restore, and what the numbers may claim ─────────────────── */

export interface TrashPlan {
    headline: string;
    detail: string;
    /** Seconds the undo bar stays available, from `UNDO_WINDOW_MS`. */
    undoSeconds: number;
    confirmLabel: string;
}

/**
 * What deleting actually does, in the words the user is entitled to.
 *
 * 🔴 TRASH NEVER FREES STORAGE. Soft delete hides the record; the bytes stay in the
 * channel until "Delete forever" (§16, real since 2026-11-06). The wording must keep
 * saying so — a user who trashes 2 GB to "make room" must not be told it worked.
 *
 * Recursive for a folder, because `trash` is recursive in the index; saying otherwise
 * would understate what one click does.
 */
export function trashPlan(entry: IndexEntry, undoWindowMs: number): TrashPlan {
    const isFolder = entry.kind === 'folder';
    return {
        headline: isFolder
            ? `Remove “${entry.name}” and everything in it from your file list?`
            : `Remove “${entry.name}” from your file list?`,
        detail:
            (isFolder
                ? 'The folder and everything inside it move to Trash, where you can restore them. '
                : 'It moves to Trash, where you can restore it. ') +
            'The bytes stay in your private storage and this frees no storage — nothing is ' +
            'destroyed until you empty the Trash.',
        undoSeconds: Math.round(undoWindowMs / 1000),
        confirmLabel: 'Move to Trash',
    };
}

/**
 * The same warning for a whole selection.
 *
 * A separate function rather than a loop over `trashPlan`, because the counts are the
 * point: "Remove 12 items" has to say how many of them are folders, since a folder takes
 * its whole subtree with it and twelve rows can be far more than twelve files. Delegates
 * to `trashPlan` for a single item so the one-item wording stays in one place.
 */
export function trashPlanMany(entries: readonly IndexEntry[], undoWindowMs: number): TrashPlan {
    if (entries.length === 1) return trashPlan(entries[0], undoWindowMs);
    const folders = entries.filter((e) => e.kind === 'folder').length;
    return {
        headline: `Remove ${entries.length} items from your file list?`,
        detail:
            (folders > 0
                ? `${folders} of them ${folders === 1 ? 'is a folder' : 'are folders'}, and everything ` +
                  'inside goes to Trash too. '
                : 'They move to Trash, where you can restore them. ') +
            'The bytes stay in your private storage and this frees no storage — nothing is ' +
            'destroyed until you empty the Trash.',
        undoSeconds: Math.round(undoWindowMs / 1000),
        confirmLabel: entries.length === 1 ? 'Move to Trash' : `Move ${entries.length} items to Trash`,
    };
}

export interface TotalsLine {
    /** The headline figure. Excludes trashed bytes. */
    stored: string;
    /** Always present, even at zero, so the number cannot look like it was reclaimed. */
    trashed: string;
    counts: string;
    /** Set when an upload is unfinished. */
    uploading: string | null;
}

/**
 * The storage line.
 *
 * Trashed bytes are reported SEPARATELY and never subtracted into thin air. A user who
 * deletes a 2.5 GB file and watches the total drop would reasonably conclude the space
 * came back; it did not, and telling them so is the whole point of §16's rule that the
 * UI must not claim storage was reclaimed.
 */
export function totalsLine(totals: {
    files: number;
    folders: number;
    bytes: number;
    trashedBytes: number;
    uploading: number;
    trashedFiles?: number;
    trashedFolders?: number;
}): TotalsLine {
    // Batch 4I integration (item 6): whether Trash holds anything is a
    // COUNT, not a byte sum — a trashed folder holds 0 B and still counts,
    // so "nothing in Trash" was shown while Trash held a folder. Absent
    // counts mean "unknown", never zero, so hand-built totals literals
    // (tests, other tracks) keep the old bytes-based reading. And "in
    // Trash" is dropped from this string: the caller already says it
    // ("2 items in Trash · …"), so keeping it here repeated it.
    const countsKnown = totals.trashedFiles !== undefined || totals.trashedFolders !== undefined;
    const trashedCount = (totals.trashedFiles ?? 0) + (totals.trashedFolders ?? 0);
    const trashed =
        countsKnown && trashedCount > 0
            ? totals.trashedBytes > 0
                ? `${fmtBytes(totals.trashedBytes)} — still held in your storage, not reclaimed`
                : `${trashedCount} item${trashedCount === 1 ? '' : 's'} — still held in your storage, not reclaimed`
            : !countsKnown && totals.trashedBytes > 0
              ? `${fmtBytes(totals.trashedBytes)} — still held in your storage, not reclaimed`
              : 'nothing in Trash';
    return {
        stored: `${fmtBytes(totals.bytes)} stored`,
        trashed,
        counts:
            `${totals.files} file${totals.files === 1 ? '' : 's'} · ` +
            `${totals.folders} folder${totals.folders === 1 ? '' : 's'}`,
        uploading:
            totals.uploading > 0
                ? `${totals.uploading} upload${totals.uploading === 1 ? '' : 's'} unfinished`
                : null,
    };
}

/**
 * A folder's counts, labelled as the folder's.
 *
 * Track D (screenshots 29 Nov 2026): the header read "3 folders · 16 files"
 * while the sidebar and Account read "24 files", and both numbers were
 * right — the header counted the current folder's direct children
 * (selectView's summary) and the others counted the whole account
 * (totals()). Nothing said which scope either number was. The root now
 * shows the account totals instead (see FilesPage's pageMeta); inside a
 * folder the view-scoped summary stays, but labelled, so "0 folders ·
 * 3 files in this folder" can never be read as the account total.
 *
 * A search summary is left alone: "2 of 11 match ..." already scopes
 * itself, and appending "in this folder" to it would read as if the
 * matches were folder-scoped when the query ran over the view in front
 * of the user.
 */
export function folderScopedSummary(summary: string, query: string): string {
    if (query.trim().length > 0) return summary;
    return `${summary} in this folder`;
}





export interface StorageSegment {
    key: 'stored' | 'trashed';
    bytes: number;
    pct: number;
}

/**
 * The storage bar's two segments.
 *
 * Only bytes that exist are drawn: a zero segment is omitted rather than rendered as a
 * sliver, and an empty drive returns no segments at all. The LAST segment takes the
 * rounding remainder so the widths always add up to exactly 100% — otherwise two
 * one-decimal percentages could sum to 99.9 and leave a hairline gap that reads as a
 * rendering bug. Negative, NaN and infinite inputs are treated as zero: a bar cannot
 * represent a quantity the totals do not have.
 */
export function storageSegments(storedBytes: number, trashedBytes: number): StorageSegment[] {
    const safe = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
    const stored = safe(storedBytes);
    const trashed = safe(trashedBytes);
    const total = stored + trashed;
    if (total <= 0) return [];
    const parts = [
        { key: 'stored' as const, bytes: stored },
        { key: 'trashed' as const, bytes: trashed },
    ].filter((part) => part.bytes > 0);
    let used = 0;
    return parts.map((part, i) => {
        const pct =
            i === parts.length - 1
                ? Math.round((100 - used) * 10) / 10
                : Math.round((part.bytes / total) * 1000) / 10;
        used += pct;
        return { ...part, pct };
    });
}

/* ── Item 3: the drive ────────────────────────────────────────────────────────── */

/**
 * The folder shown, carried in the URL.
 *
 * 🔴 IN THE URL SO A RELOAD DOES NOT SEND YOU HOME. Folder position was component state,
 * so refreshing inside a folder dropped the user at the root with no way back except
 * re-navigating — and browser Back did nothing at all, because nothing had been pushed.
 * A query parameter rather than a path segment: `/files` is a single route, and a path of
 * folder ids would need the router to resolve ids it cannot see.
 *
 * Root is the ABSENCE of the parameter, never `?folder=`. An empty string would round-trip
 * to `''`, which invariant 4 forbids and which matches no folder query.
 */
export const FOLDER_PARAM = 'folder';

export function folderFromSearch(search: string): string | null {
    const raw = new URLSearchParams(search).get(FOLDER_PARAM);
    return raw === null || raw === '' ? null : raw;
}

export function searchForFolder(id: string | null): string {
    return id === null || id === '' ? '' : `?${FOLDER_PARAM}=${encodeURIComponent(id)}`;
}

/** Breadcrumb segments, root first. Root is always present and always labelled. */
export interface Crumb {
    id: string | null;
    name: string;
    /** The last segment is where you already are. */
    current: boolean;
}

export function crumbTrail(path: readonly IndexEntry[]): Crumb[] {
    const out: Crumb[] = [{ id: null, name: 'My Files', current: path.length === 0 }];
    for (const [i, entry] of path.entries()) {
        out.push({ id: entry.id, name: entry.name, current: i === path.length - 1 });
    }
    return out;
}

/* ── Selection ───────────────────────────────────────────────────────────────── */

export type SelectionModifier = 'none' | 'toggle' | 'range';

/**
 * What clicking a row does to the selection.
 *
 * Pure, and takes the VISIBLE order rather than reading the DOM, because a shift-range is
 * defined over what the user can see — a range computed over unsorted data selects rows
 * between two points nobody was looking at.
 *
 * `anchor` is the last row clicked without a modifier; a range extends from it. Returned
 * alongside the selection so the caller stores it rather than recomputing it wrongly.
 */
export function selectionAfterClick(
    current: ReadonlySet<string>,
    anchor: string | null,
    clickedId: string,
    modifier: SelectionModifier,
    visibleOrder: readonly string[]
): { selected: Set<string>; anchor: string | null } {
    if (modifier === 'toggle') {
        const next = new Set(current);
        if (next.has(clickedId)) next.delete(clickedId);
        else next.add(clickedId);
        return { selected: next, anchor: clickedId };
    }
    if (modifier === 'range' && anchor !== null) {
        const from = visibleOrder.indexOf(anchor);
        const to = visibleOrder.indexOf(clickedId);
        if (from >= 0 && to >= 0) {
            const [lo, hi] = from <= to ? [from, to] : [to, from];
            // The anchor stays put, so shift-clicking again re-ranges from the same start
            // instead of walking the selection along.
            return { selected: new Set(visibleOrder.slice(lo, hi + 1)), anchor };
        }
    }
    return { selected: new Set([clickedId]), anchor: clickedId };
}

/** What the toolbar may do with the current selection. */
export interface SelectionActions {
    count: number;
    /** Files only — a folder has no bytes to download. */
    downloadable: number;
    canTrash: boolean;
    canMove: boolean;
    /** Rename is single-target: renaming ten things to one name is not a thing. */
    canRename: boolean;
    label: string;
}

export function selectionActions(selected: readonly IndexEntry[]): SelectionActions {
    const files = selected.filter((e) => e.kind === 'file');
    return {
        count: selected.length,
        downloadable: files.length,
        canTrash: selected.length > 0,
        canMove: selected.length > 0,
        canRename: selected.length === 1,
        label:
            selected.length === 0
                ? ''
                : selected.length === 1
                  ? selected[0].name
                  : `${selected.length} items selected`,
    };
}

/* ── Delete forever ──────────────────────────────────────────────────────────── */

export interface PurgePlan {
    title: string;
    /** What the user is agreeing to, in plain words. */
    body: string;
    confirmLabel: string;
    /** True when the bytes genuinely go (purge deletes the channel documents, §16). */
    reclaimsStorage: boolean;
}

/**
 * The one warning shown before a permanent delete.
 *
 * §16 closed 2026-11-06: `purge` now deletes every part document from the channel
 * before removing the record, so `RECLAIMS_STORAGE` is true and "delete forever"
 * really does free space. The flag still exists so the wording lives in ONE place
 * and a future transport change flips it deliberately, not by search-and-replace.
 */
export const RECLAIMS_STORAGE = true;

export function purgePlan(entries: readonly IndexEntry[], reclaimsStorage = RECLAIMS_STORAGE): PurgePlan {
    const what =
        entries.length === 1 ? `"${entries[0].name}"` : `${entries.length} items`;
    const folders = entries.filter((e) => e.kind === 'folder').length;
    const subtree = folders > 0 ? ' Everything inside the selected folder(s) goes too.' : '';
    return {
        title: `Delete ${what} forever?`,
        body: reclaimsStorage
            ? `This removes ${what} from HCloud and deletes the stored data from your storage. ` +
              `It cannot be undone.${subtree}`
            : `This removes ${what} from your file list and cannot be undone.${subtree} ` +
              `The uploaded data still occupies space in your private storage — HCloud ` +
              `cannot delete it yet, so this does NOT free up storage.`,
        confirmLabel: 'Delete forever',
        reclaimsStorage,
    };
}

/* ── Empty states ────────────────────────────────────────────────────────────── */

export interface EmptyState {
    title: string;
    detail: string;
}

/** What an empty view says. Never a blank page, and never the same text everywhere. */
export function emptyState(kind: 'root' | 'folder' | 'trash' | 'loading', folderName = ''): EmptyState {
    switch (kind) {
        case 'loading':
            return { title: 'Loading your files…', detail: 'Reading the index stored on this device.' };
        case 'trash':
            return {
                title: 'Trash is empty',
                detail: 'Items you move to Trash appear here, and can be restored.',
            };
        case 'folder':
            return {
                title: `${folderName} is empty`,
                detail: 'Drag files here, or use Upload files / Upload folder to add something.',
            };
        default:
            return {
                title: 'No files yet',
                detail: 'Use Upload files or Upload folder, or drag files anywhere on this page, to store your first file.',
            };
    }
}

/* ── Drag a row onto a folder ────────────────────────────────────────────────── */

export type DropVerdict =
    | { kind: 'ok'; ids: string[]; targetId: string | null; label: string }
    | { kind: 'refused'; reason: string };

/**
 * Can this dragged selection be dropped on this row?
 *
 * The cycle check is the one that matters: moving a folder into its own descendant
 * detaches both from the root and nothing would list them again. `LocalFileIndex.move`
 * refuses it too, but by then the drop has happened and the error arrives as a thrown
 * exception over a UI that already animated the move.
 */
export function dropVerdict(
    draggedIds: readonly string[],
    target: IndexEntry | null,
    all: readonly IndexEntry[]
): DropVerdict {
    const ids = [...draggedIds];
    if (ids.length === 0) return { kind: 'refused', reason: 'nothing is being dragged' };
    const targetId = target ? target.id : null;

    if (target && target.kind !== 'folder') {
        return { kind: 'refused', reason: 'a file is not a folder — drop onto a folder or the breadcrumb' };
    }
    if (targetId !== null && ids.includes(targetId)) {
        return { kind: 'refused', reason: 'a folder cannot be moved into itself' };
    }

    const byId = new Map(all.map((e) => [e.id, e]));
    for (const id of ids) {
        let cursor: string | null = targetId;
        const seen = new Set<string>();
        while (cursor !== null) {
            if (cursor === id) {
                return { kind: 'refused', reason: 'a folder cannot be moved inside itself' };
            }
            if (seen.has(cursor)) break;
            seen.add(cursor);
            cursor = byId.get(cursor)?.parentId ?? null;
        }
    }

    const where = target ? `"${target.name}"` : 'My Files';
    return {
        kind: 'ok',
        ids,
        targetId,
        label: ids.length === 1 ? `Move 1 item to ${where}` : `Move ${ids.length} items to ${where}`,
    };
}
