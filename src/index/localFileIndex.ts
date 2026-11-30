import {
    assertName,
    normalizeParentId,
    type FileIndex,
    type IndexEntry,
    type IndexTotals,
    type ListOptions,
    type ShareRecord,
} from '@/index/fileIndex';
import type { FileManifest } from '@/lib/fileManifest';
import {
    listPendingPurges,
    removePendingPurge,
    storePendingPurge,
    type PendingPurge,
} from '@/index/pendingPurges';
import { UNDO_WINDOW_MS } from '@/lib/destructiveOps';

/**
 * IndexedDB implementation of the index — this device only.
 *
 * The first of two. It is honest about what it is: clearing site data loses the file
 * list while the bytes stay in Telegram, which is exactly why Task 2.4 exists. Until
 * then this is the whole index, so it must not lose or corrupt anything.
 *
 * 🔴 STORAGE IS BEHIND A PORT, and that is a testing decision rather than an
 * abstraction for its own sake. jsdom has no IndexedDB, so the alternative was a new
 * dependency (`fake-indexeddb`) whose licence would need verifying under §23 for the
 * sake of test-only code. With the port, every rule in this file — parentId
 * normalisation, cycle refusal, trash semantics, totals — is tested against a memory
 * store, and only the ~40 lines of the IndexedDB adapter are not.
 *
 * That gap is stated rather than hidden: `IdbStore` itself has no unit test and is
 * exercised only by running the app.
 */

/** The narrow slice of a key-value store this index needs. */
export interface RecordStore<T> {
    get(key: string): Promise<T | undefined>;
    put(key: string, value: T): Promise<void>;
    delete(key: string): Promise<void>;
    all(): Promise<T[]>;
}

export class MemoryStore<T> implements RecordStore<T> {
    private map = new Map<string, T>();
    async get(key: string): Promise<T | undefined> {
        return this.map.get(key);
    }
    async put(key: string, value: T): Promise<void> {
        this.map.set(key, value);
    }
    async delete(key: string): Promise<void> {
        this.map.delete(key);
    }
    async all(): Promise<T[]> {
        return [...this.map.values()];
    }
}

/** What is persisted. The manifest is NOT duplicated here; it is joined on read. */
export interface StoredEntry {
    id: string;
    name: string;
    parentId: string | null;
    kind: 'file' | 'folder';
    createdAt: string;
    updatedAt: string;
    trashedAt: string | null;
}

export interface LocalFileIndexPorts {
    entries: RecordStore<StoredEntry>;
    shares: RecordStore<ShareRecord>;
    /** Manifests, owned by the upload path. Read-only from here except on purge. */
    manifests: {
        all(): Promise<FileManifest[]>;
        get(id: string): Promise<FileManifest | null>;
        delete(id: string): Promise<void>;
        /**
         * Written only by hydration from the channel (Task 2.4).
         *
         * Optional so the local-only composition does not have to supply it: without a
         * Telegram-backed index there is nothing that writes a manifest through here.
         */
        put?(m: FileManifest): Promise<void>;
    };
}

export class LocalFileIndex implements FileIndex {
    private listeners = new Set<() => void>();

    constructor(private readonly ports: LocalFileIndexPorts) {}

    /**
     * Backfill an entry for every manifest that has none.
     *
     * Lazy rather than an IndexedDB upgrade hook: an upgrade transaction cannot await
     * a read from another store, and the files already on this device were written
     * before entries existed. Adopting them on open means an existing install keeps
     * its files instead of appearing empty.
     */
    async open(): Promise<void> {
        const [manifests, entries] = await Promise.all([
            this.ports.manifests.all(),
            this.ports.entries.all(),
        ]);
        const known = new Set(entries.map((e) => e.id));
        let adopted = 0;
        for (const m of manifests) {
            if (known.has(m.id)) continue;
            await this.ports.entries.put(m.id, {
                id: m.id,
                name: m.name,
                parentId: null,
                kind: 'file',
                createdAt: m.uploadedAt,
                updatedAt: m.uploadedAt,
                trashedAt: null,
            });
            adopted++;
        }
        if (adopted > 0) this.emit();
    }

    private emit(): void {
        for (const l of this.listeners) l();
    }

    /**
     * Replace the entire local mirror with rows from the channel.
     *
     * 🔴 THE HYDRATION PATH FOR TASK 2.4, and the reason it cannot go through the public
     * surface: `createFolder` mints a new uuid and `putFile` stamps its own timestamps, so
     * replaying a channel index through them would produce different ids and lose
     * `trashedAt` and `createdAt` entirely. This writes the rows as they are.
     *
     * REPLACE rather than merge. A merge would keep a local entry the channel does not
     * have, which after a clear-site-data is impossible, and after a divergence is exactly
     * the case where the channel must win — it is the source of truth (invariant 2). Any
     * local-only mutation that still matters is in the pending-op queue, which is flushed
     * BEFORE this is called, never after.
     */
    async loadFromChannel(rows: Array<{ entry: StoredEntry; manifest: FileManifest | null }>): Promise<void> {
        const keep = new Set(rows.map((r) => r.entry.id));
        for (const existing of await this.ports.entries.all()) {
            if (!keep.has(existing.id)) await this.ports.entries.delete(existing.id);
        }
        for (const row of rows) {
            await this.ports.entries.put(row.entry.id, row.entry);
            if (row.manifest && this.ports.manifests.put) {
                await this.ports.manifests.put(row.manifest);
            }
        }
        this.emit();
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Announce a change that did not go through a mutation — a background channel
     * sync settling, for example — so subscribers re-read the mirror and the
     * status. The rows themselves did not change here; the fact that the sync
     * finished is what the UI needs to hear.
     */
    announce(): void {
        this.emit();
    }

    private async hydrate(stored: StoredEntry): Promise<IndexEntry> {
        if (stored.kind === 'folder') {
            return {
                ...stored,
                parentId: normalizeParentId(stored.parentId),
                size: 0,
                mimeType: 'inode/directory',
                status: 'complete',
                durableBytes: 0,
                contentRoot: '',
                manifest: null,
            };
        }
        const manifest = await this.ports.manifests.get(stored.id);
        return {
            ...stored,
            parentId: normalizeParentId(stored.parentId),
            size: manifest?.size ?? 0,
            mimeType: manifest?.mimeType ?? 'application/octet-stream',
            status: manifest?.status ?? 'uploading',
            durableBytes: manifest?.durableBytes ?? 0,
            contentRoot: manifest?.contentRoot ?? '',
            manifest: manifest ?? null,
        };
    }

    private async requireStored(id: string): Promise<StoredEntry> {
        const stored = await this.ports.entries.get(id);
        if (!stored) throw new Error(`no index entry ${id}`);
        return stored;
    }

    async list(parentId: string | null, opts: ListOptions = {}): Promise<IndexEntry[]> {
        const want = normalizeParentId(parentId);
        const all = await this.ports.entries.all();
        const rows = all.filter(
            (e) => normalizeParentId(e.parentId) === want && (opts.includeTrashed || e.trashedAt === null)
        );
        const hydrated = await Promise.all(rows.map((r) => this.hydrate(r)));
        // Folders first, then newest file first — the order a person expects.
        return hydrated.sort((a, b) => {
            if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
            if (a.kind === 'folder') return a.name.localeCompare(b.name);
            return Date.parse(b.createdAt) - Date.parse(a.createdAt);
        });
    }

    async listTrash(): Promise<IndexEntry[]> {
        const all = await this.ports.entries.all();
        // A confirmed delete is already gone from Trash while its undo
        // window is still open (Batch 4I item 1): the row vanished at once
        // in the UI, and a list that still returned it would keep the
        // header count and the sidebar badge one behind the rows.
        const purging = await this.livePendingPurgeIds(all);
        const rows = all.filter((e) => e.trashedAt !== null && !purging.has(e.id));
        const hydrated = await Promise.all(rows.map((r) => this.hydrate(r)));
        return hydrated.sort((a, b) => Date.parse(b.trashedAt!) - Date.parse(a.trashedAt!));
    }

    async listAll(): Promise<IndexEntry[]> {
        const all = await this.ports.entries.all();
        const rows = all.filter((e) => e.trashedAt === null);
        return Promise.all(rows.map((r) => this.hydrate(r)));
    }

    async get(id: string): Promise<IndexEntry | null> {
        const stored = await this.ports.entries.get(id);
        return stored ? this.hydrate(stored) : null;
    }

    async path(id: string | null): Promise<IndexEntry[]> {
        const start = normalizeParentId(id);
        if (start === null) return [];
        const chain: IndexEntry[] = [];
        const seen = new Set<string>();
        let cursor: string | null = start;
        while (cursor !== null) {
            // A cycle would otherwise loop forever. It should be impossible because
            // `move` refuses to create one, but a breadcrumb is not the place to find
            // out that something else wrote a cycle.
            if (seen.has(cursor)) throw new Error(`cycle in the folder path at ${cursor}`);
            seen.add(cursor);
            const stored = await this.ports.entries.get(cursor);
            if (!stored) break;
            chain.unshift(await this.hydrate(stored));
            cursor = normalizeParentId(stored.parentId);
        }
        return chain;
    }

    async createFolder(name: string, parentId: string | null): Promise<IndexEntry> {
        const clean = assertName(name);
        const parent = normalizeParentId(parentId);
        if (parent !== null) {
            const p = await this.ports.entries.get(parent);
            if (!p) throw new Error(`cannot create a folder in ${parent}: no such entry`);
            if (p.kind !== 'folder') throw new Error('cannot create a folder inside a file');
        }
        const now = new Date().toISOString();
        const stored: StoredEntry = {
            id: crypto.randomUUID(),
            name: clean,
            parentId: parent,
            kind: 'folder',
            createdAt: now,
            updatedAt: now,
            trashedAt: null,
        };
        await this.ports.entries.put(stored.id, stored);
        this.emit();
        return this.hydrate(stored);
    }

    /**
     * Record a file, keyed on the MANIFEST id.
     *
     * Idempotent on purpose: the manifest is written repeatedly during an upload —
     * every 16 acknowledged parts — and a resumed upload writes it again. Each write
     * must update the existing row rather than add a second one.
     *
     * 🔴 THE MANIFEST IS PERSISTED HERE TOO, which it was not before Task 2.4. The upload
     * path calls `putManifest` itself, so this was redundant for the two callers that
     * existed — but the Telegram-backed index builds its snapshot by reading entries back
     * out of this mirror, joining each against the manifest store. An entry whose caller
     * recorded the file but not the manifest would be seeded into the channel with
     * `manifest: null`: listed after a rebuild, and impossible to OPEN, with nothing
     * reporting why. Recording a file now means recording what is needed to read it.
     */
    async putFile(manifest: FileManifest, parentId: string | null): Promise<IndexEntry> {
        const parent = normalizeParentId(parentId);
        const existing = await this.ports.entries.get(manifest.id);
        const now = new Date().toISOString();
        const stored: StoredEntry = existing
            ? { ...existing, updatedAt: now }
            : {
                  id: manifest.id,
                  name: assertName(manifest.name),
                  parentId: parent,
                  kind: 'file',
                  createdAt: manifest.uploadedAt,
                  updatedAt: now,
                  trashedAt: null,
              };
        await this.ports.entries.put(stored.id, stored);
        if (this.ports.manifests.put) await this.ports.manifests.put(manifest);
        this.emit();
        return this.hydrate(stored);
    }

    async rename(id: string, name: string): Promise<void> {
        const clean = assertName(name);
        const stored = await this.requireStored(id);
        await this.ports.entries.put(id, {
            ...stored,
            name: clean,
            updatedAt: new Date().toISOString(),
        });
        this.emit();
    }

    async move(id: string, parentId: string | null): Promise<void> {
        const target = normalizeParentId(parentId);
        const stored = await this.requireStored(id);
        if (target === id) throw new Error('cannot move an entry into itself');
        if (target !== null) {
            const dest = await this.ports.entries.get(target);
            if (!dest) throw new Error(`cannot move into ${target}: no such entry`);
            if (dest.kind !== 'folder') throw new Error('cannot move into a file');
            // Refuse a cycle rather than create an unreachable subtree: moving a folder
            // into its own descendant detaches both from the root, and nothing in the
            // UI would ever list them again.
            let cursor: string | null = target;
            const seen = new Set<string>();
            while (cursor !== null) {
                if (cursor === id) throw new Error('cannot move a folder into its own descendant');
                if (seen.has(cursor)) break;
                seen.add(cursor);
                const next: StoredEntry | undefined = await this.ports.entries.get(cursor);
                cursor = next ? normalizeParentId(next.parentId) : null;
            }
        }
        await this.ports.entries.put(id, {
            ...stored,
            parentId: target,
            updatedAt: new Date().toISOString(),
        });
        this.emit();
    }

    /**
     * Soft delete, recursive for a folder.
     *
     * Recursive because a trashed folder whose children stayed untrashed would list
     * them nowhere — their parent is in no listing, so they become unreachable without
     * being marked deleted. Each row records the SAME `trashedAt`, which is what lets
     * restore put back exactly this operation's subtree.
     */
    async trash(id: string): Promise<void> {
        const stored = await this.requireStored(id);
        if (stored.trashedAt !== null) return;
        const at = new Date().toISOString();
        for (const target of await this.subtree(id)) {
            const row = await this.ports.entries.get(target);
            if (!row || row.trashedAt !== null) continue;
            await this.ports.entries.put(target, { ...row, trashedAt: at, updatedAt: at });
        }
        this.emit();
    }

    async restore(id: string): Promise<void> {
        const stored = await this.requireStored(id);
        if (stored.trashedAt === null) return;
        const at = stored.trashedAt;
        const now = new Date().toISOString();
        // Only what was trashed in the SAME operation, so a child trashed separately
        // beforehand is not silently resurrected along with its parent.
        for (const target of await this.subtree(id)) {
            const row = await this.ports.entries.get(target);
            if (!row || row.trashedAt !== at) continue;
            await this.ports.entries.put(target, { ...row, trashedAt: null, updatedAt: now });
        }
        // A restored entry whose parent is still trashed would be unreachable, so it
        // comes back to the root instead of into a folder nobody can open.
        const parent = normalizeParentId(stored.parentId);
        if (parent !== null) {
            const p = await this.ports.entries.get(parent);
            if (!p || p.trashedAt !== null) {
                const row = await this.requireStored(id);
                await this.ports.entries.put(id, { ...row, parentId: null, updatedAt: now });
            }
        }
        this.emit();
    }

    async purge(id: string): Promise<void> {
        for (const target of await this.subtree(id)) {
            await this.ports.entries.delete(target);
            // The manifest goes with the record. The BYTES do not — there is no
            // Telegram deletion yet (§16), so no caller may claim storage was
            // reclaimed.
            await this.ports.manifests.delete(target);
        }
        this.emit();
    }

    // ── delete forever, durably (Batch 4E) ───────────────────────────────
    // Same contract as TelegramFileIndex: the intent is durable so a reload
    // inside the undo window cannot lose a confirmed delete. Here there are
    // no channel bytes to delete — `purge` is the whole delete — so resume
    // just runs due intents against the mirror.

    async requestPurge(ids: readonly string[]): Promise<number> {
        const deadlineMs = Date.now() + UNDO_WINDOW_MS.purge;
        await storePendingPurge({ ids: [...ids], deadlineMs, requestedAtMs: Date.now() });
        // Batch 4I item 1: the counts must move at the confirm, not at the
        // execution 10 s later. `totals()` and `listTrash()` already exclude
        // a live intent, so the subscribers have to re-read NOW — otherwise
        // the header, badge and Account stats stay stale until the purge
        // runs and the funnel's settled handler reloads.
        this.emit();
        return deadlineMs;
    }

    async listPendingPurges(): Promise<PendingPurge[]> {
        return listPendingPurges();
    }

    async cancelPendingPurge(ids: readonly string[]): Promise<void> {
        await removePendingPurge(ids);
        // The undo brings the entry back into every count, at once.
        this.emit();
    }

    async executePurge(ids: readonly string[]): Promise<void> {
        for (const id of ids) {
            const entry = await this.get(id);
            if (!entry) continue;
            await this.purge(id);
        }
        await removePendingPurge(ids);
    }

    async resumePendingPurges(): Promise<void> {
        const nowMs = Date.now();
        for (const intent of await listPendingPurges()) {
            const remaining = intent.deadlineMs - nowMs;
            if (remaining <= 0) {
                // The local index has no log sink; a failure is swallowed here
                // but the intent stays queued (executePurge clears it only on
                // success), so the delete is retried, not lost.
                await this.executePurge(intent.ids).catch(() => {});
            } else {
                setTimeout(() => {
                    // Track D: the intent may have been undone after this timer
                    // was armed — a reconcile can arm it while the funnel's
                    // own timer is still pending, and the user can undo in
                    // between. Re-check the durable intent before deleting
                    // anything; a cancelled intent must never purge.
                    void (async () => {
                        const live = await listPendingPurges();
                        if (!intent.ids.some((id) => live.some((p) => p.ids.includes(id)))) return;
                        await this.executePurge(intent.ids).catch(() => {});
                    })();
                }, remaining);
            }
        }
    }

    /** Mirror-only: there is no channel to post to, so this is a no-op. */
    async flushNow(): Promise<void> {}

    /** An entry and every descendant. */
    private async subtree(id: string): Promise<string[]> {
        const all = await this.ports.entries.all();
        const byParent = new Map<string | null, StoredEntry[]>();
        for (const e of all) {
            const key = normalizeParentId(e.parentId);
            const list = byParent.get(key) ?? [];
            list.push(e);
            byParent.set(key, list);
        }
        const out: string[] = [];
        const seen = new Set<string>();
        const walk = (node: string) => {
            if (seen.has(node)) return;
            seen.add(node);
            out.push(node);
            for (const child of byParent.get(node) ?? []) walk(child.id);
        };
        walk(id);
        return out;
    }

    /**
     * Ids a confirmed delete is about to remove, while its undo window is
     * still open.
     *
     * Batch 4I item 1: a purge the user confirmed is already gone from the
     * user's point of view — the row vanished, the undo bar is counting
     * down — so every count must read as if it is gone, not as if it is
     * still there until the irreversible step runs 10 s later. The set is
     * the intent's ids plus their whole subtrees (a folder purge takes
     * everything under it), and it is gated on the deadline: once the
     * window has elapsed, an intent that is STILL queued is a purge that
     * failed to run, and the entry must become visible — and counted —
     * again, so the user can see it is still in Trash and retry it.
     *
     * A purge store that cannot be read falls back to no exclusion rather
     * than failing the whole read: slightly stale counts are better than
     * no listing at all.
     */
    private async livePendingPurgeIds(rows: readonly StoredEntry[]): Promise<ReadonlySet<string>> {
        let intents: PendingPurge[];
        try {
            intents = await listPendingPurges();
        } catch {
            return new Set();
        }
        const now = Date.now();
        const live = intents.filter((p) => p.deadlineMs > now);
        if (live.length === 0) return new Set();
        const byParent = new Map<string | null, StoredEntry[]>();
        for (const e of rows) {
            const key = normalizeParentId(e.parentId);
            const list = byParent.get(key) ?? [];
            list.push(e);
            byParent.set(key, list);
        }
        const out = new Set<string>();
        const walk = (id: string) => {
            if (out.has(id)) return;
            out.add(id);
            for (const child of byParent.get(id) ?? []) walk(child.id);
        };
        for (const intent of live) for (const id of intent.ids) walk(id);
        return out;
    }

    async totals(): Promise<IndexTotals> {
        const rows = await this.ports.entries.all();
        // Batch 4I item 1: a confirmed delete leaves the counts at the
        // confirm, not at the execution. See `livePendingPurgeIds`.
        const purging = await this.livePendingPurgeIds(rows);
        const totals: IndexTotals = {
            files: 0,
            folders: 0,
            bytes: 0,
            trashedBytes: 0,
            uploading: 0,
            trashedFiles: 0,
            trashedFolders: 0,
        };
        for (const row of rows) {
            if (purging.has(row.id)) continue;
            if (row.kind === 'folder') {
                // A trashed folder holds 0 B but IS an item in Trash: it is
                // counted here, never inferred from `trashedBytes` (Batch 4I
                // item 3 — "nothing in Trash" while the badge showed (1)).
                if (row.trashedAt === null) totals.folders++;
                else totals.trashedFolders++;
                continue;
            }
        }
        // One manifest read per file, issued together: the old loop awaited each
        // in turn, so a totals read behind the first paint stacked N IndexedDB
        // round trips in series (Track A — the load path already waits on the
        // channel; the local reads must not queue behind each other too).
        const files = rows.filter((row) => row.kind !== 'folder' && !purging.has(row.id));
        const manifests = await Promise.all(files.map((row) => this.ports.manifests.get(row.id)));
        files.forEach((row, i) => {
            const manifest = manifests[i];
            const size = manifest?.size ?? 0;
            if (row.trashedAt !== null) {
                // Separate from `bytes` and NOT counted as reclaimed: these bytes are
                // still in Telegram until real deletion exists.
                totals.trashedBytes += size;
                totals.trashedFiles++;
                return;
            }
            totals.files++;
            if (manifest?.status === 'complete') totals.bytes += size;
            else totals.uploading++;
        });
        return totals;
    }

    async putShare(record: ShareRecord): Promise<void> {
        await this.ports.shares.put(record.token, record);
        this.emit();
    }

    async getShare(token: string): Promise<ShareRecord | null> {
        return (await this.ports.shares.get(token)) ?? null;
    }

    async listShares(entryId: string): Promise<ShareRecord[]> {
        const all = await this.ports.shares.all();
        return all
            .filter((s) => s.entryId === entryId)
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }
}
