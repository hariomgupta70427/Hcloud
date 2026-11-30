import { normalizeParentId } from '@/lib/parentId';
import type { FileManifest } from '@/lib/fileManifest';
import type { PendingPurge } from '@/index/pendingPurges';

/**
 * The index repository interface.
 *
 * 🔴 THE UI DEPENDS ON THIS FILE AND NOTHING ELSE. No page or component may import an
 * implementation directly.
 *
 * That rule is the whole point. There are two implementations, and only one of them
 * exists yet:
 *
 *   • `LocalFileIndex` (IndexedDB) — this device only. Ships first.
 *   • the Telegram-backed oplog of Task 2.4 — the real index, rebuildable from the
 *     storage channel alone (§5, §25).
 *
 * The second replaces the first underneath the same interface. If the surface were
 * written against IndexedDB and "swapped later", the swap would be a rewrite of every
 * page; written against this, it is a one-line change of constructor.
 *
 * `parentId` is `string | null` and NEVER `''` (invariant 4). Every entry point here
 * runs it through `normalizeParentId`, because a single `''` write makes a file
 * invisible in every folder view — a query for `parentId == null` can never match it.
 */

export type EntryKind = 'file' | 'folder';

export interface IndexEntry {
    id: string;

    /**
     * Display name. Rename changes THIS and not the Telegram document's filename:
     * the bytes in the channel keep the name they were uploaded with, because
     * rewriting them would mean re-uploading the file to change a label.
     */
    name: string;

    /** Root is `null`. Never `''`. */
    parentId: string | null;

    kind: EntryKind;

    /** Bytes of content. 0 for a folder. */
    size: number;
    mimeType: string;

    createdAt: string;
    updatedAt: string;

    /** Set when soft-deleted. The single funnel owns the transition (invariant 6). */
    trashedAt: string | null;

    /** 'uploading' until every part is posted. Folders are always 'complete'. */
    status: 'uploading' | 'complete';

    /** How far an interrupted upload got. Equals `size` when complete. */
    durableBytes: number;

    /** Merkle root — content identity and dedupe key. Empty while uploading. */
    contentRoot: string;

    /**
     * The stored file description, or null for a folder.
     *
     * Carried rather than duplicated: the viewer, the range reader and the read-back
     * verifier all need the part coordinates and the format fields, and a second copy
     * of those would be a second thing to keep in sync with the digests already
     * written.
     */
    manifest: FileManifest | null;
}

export interface IndexTotals {
    files: number;
    folders: number;
    /** Bytes of complete, untrashed files. */
    bytes: number;
    /** Bytes held by trashed files — still occupying Telegram storage (§16). */
    trashedBytes: number;
    /** Files with an unfinished upload. */
    uploading: number;
    /**
     * Trashed files and folders, counted — not just weighed.
     *
     * Batch 4I item 3: `trashedBytes` alone cannot say whether Trash is
     * empty. A trashed folder holds 0 B, so "nothing in Trash" was shown
     * while the Trash badge showed (1). Any reader that needs to say
     * "nothing in Trash" must check these counts, not the bytes.
     *
     * Optional so hand-built totals literals (tests, other tracks) keep
     * compiling; the real index always sets both. Readers must treat an
     * absent value as "unknown", never as zero.
     */
    trashedFiles?: number;
    /** Trashed folders. See `trashedFiles`. */
    trashedFolders?: number;
}

/**
 * A share, as a record only.
 *
 * Defined here from the start so sharing does not reshape the index later. **No field
 * holds a Telegram coordinate**: the token is opaque, and the document ids,
 * access hashes and file references live in the URL fragment, which is never
 * transmitted to any host. Enforcement of expiry and counters sits behind its own
 * interface because it depends on a decision that has not been made.
 */
export interface ShareRecord {
    /** 128 bits from `crypto.getRandomValues`, base64url. Never encodes anything. */
    token: string;
    entryId: string;
    createdAt: string;

    /** Set when revoked. Revocation only kills the link; the file and its bytes stay in the drive. */
    revokedAt: string | null;
    /** ISO timestamp, or null for no expiry. */
    expiresAt: string | null;

    views: number;
    downloads: number;

    /**
     * base64 of the 16-byte PBKDF2 salt, when the share is password-protected.
     * The password itself is never stored, logged, or persisted anywhere.
     */
    passwordSalt: string | null;
}

export interface ListOptions {
    includeTrashed?: boolean;
}

export interface FileIndex {
    /** Load or rebuild enough state to answer queries. Idempotent. */
    open(): Promise<void>;

    list(parentId: string | null, opts?: ListOptions): Promise<IndexEntry[]>;
    listTrash(): Promise<IndexEntry[]>;
    /**
     * Every non-trashed entry in every folder, flat. Recents, global search and
     * the Shared view read this instead of walking folders one `list()` at a
     * time — one IndexedDB scan, not N round trips. Order is unspecified; the
     * caller sorts (recentEntries / globalSearch own the order).
     */
    listAll(): Promise<IndexEntry[]>;
    get(id: string): Promise<IndexEntry | null>;

    /** Root-to-entry chain for a breadcrumb. `null` yields an empty array. */
    path(id: string | null): Promise<IndexEntry[]>;

    createFolder(name: string, parentId: string | null): Promise<IndexEntry>;
    /** Record an uploaded or resumed file. Idempotent on the manifest id. */
    putFile(manifest: FileManifest, parentId: string | null): Promise<IndexEntry>;

    rename(id: string, name: string): Promise<void>;
    move(id: string, parentId: string | null): Promise<void>;

    /** Soft delete. Reversible; the bytes stay in Telegram. */
    trash(id: string): Promise<void>;
    restore(id: string): Promise<void>;
    /**
     * Hard delete of the RECORD and its BYTES. Purge deletes the posted part
     * documents from the channel first (`deleteFileDocuments`, §16) and throws,
     * keeping the record, if the channel is unreachable — so a caller may say
     * storage was reclaimed only after this resolves.
     */
    purge(id: string): Promise<void>;
    /**
     * Delete forever, durably (Batch 4E). A purge is confirmed in the UI, then
     * its irreversible step runs after a 10 s undo window — and the window is
     * in-memory only, so a reload inside it used to lose the confirmed delete
     * silently. These methods make the intent durable in IndexedDB:
     * `requestPurge` records the confirmation (returns the wall-clock
     * deadline), `executePurge` runs a confirmed purge end to end and clears
     * the intent, `cancelPendingPurge` drops it on undo, and
     * `resumePendingPurges` runs intents whose window has elapsed and re-arms
     * a timer for the rest. A failed execution keeps its intent queued for a
     * later open instead of silently dropping the delete.
     */
    requestPurge(ids: readonly string[]): Promise<number>;
    listPendingPurges(): Promise<PendingPurge[]>;
    cancelPendingPurge(ids: readonly string[]): Promise<void>;
    executePurge(ids: readonly string[]): Promise<void>;
    resumePendingPurges(): Promise<void>;

    totals(): Promise<IndexTotals>;

    putShare(record: ShareRecord): Promise<void>;
    getShare(token: string): Promise<ShareRecord | null>;
    listShares(entryId: string): Promise<ShareRecord[]>;

    /** Called after any mutation, so the UI never polls. Returns an unsubscribe. */
    subscribe(listener: () => void): () => void;

    /**
     * Post every queued op to Telegram NOW.
     *
     * Batch 4H: the page calls this right after a confirmed trash/restore (and
     * a purge calls it after the delete) instead of relying on the 1.5 s
     * batching delay — the user asked for the sync to start immediately, so a
     * reload a second later can never catch the op still unposted. A failed
     * flush leaves the ops queued durably for the next open; it never throws
     * away the local change. Local-only indexes have nothing to post.
     */
    flushNow(): Promise<void>;
}

/** Shared by both implementations, so the rules cannot drift between them. */
export function assertName(name: string): string {
    const trimmed = name.trim();
    if (trimmed.length === 0) throw new Error('a name cannot be empty');
    if (trimmed.length > 255) throw new Error(`a name cannot exceed 255 characters (got ${trimmed.length})`);
    // Path separators would make a name ambiguous with a path in any future export.
    if (/[/\\]/.test(trimmed)) throw new Error('a name cannot contain "/" or "\\"');
    return trimmed;
}

export { normalizeParentId };
