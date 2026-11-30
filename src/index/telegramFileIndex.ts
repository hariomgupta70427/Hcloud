import type { TelegramClient } from '@mtcute/web';
import {
    type FileIndex,
    type IndexEntry,
    type IndexTotals,
    type ListOptions,
    type ShareRecord,
} from '@/index/fileIndex';
import type { LocalFileIndex, StoredEntry } from '@/index/localFileIndex';
import type { FileManifest } from '@/lib/fileManifest';
import {
    buildSnapshot,
    canOpenFromTelegram,
    deserializeManifest,
    openableSentence,
    replay,
    serializeManifest,
    type IndexOp,
    type IndexRecord,
} from '@/index/oplog';
import {
    buildSeedSnapshot,
    loadIndexFromChannel,
    postOplogBatch,
    writeSnapshot,
    FLUSH_DELAY_MS,
    MAX_BATCH_OPS,
} from '@/services/channelIndex';
import { deleteFileDocuments } from '@/services/accountStorage';
import { claimOps, dropClaimed, enqueueOps, pendingCount, pendingOps, releaseClaim } from '@/index/pendingOps';
import {
    listPendingPurges,
    removePendingPurge,
    storePendingPurge,
    type PendingPurge,
} from '@/index/pendingPurges';
import { UNDO_WINDOW_MS } from '@/lib/destructiveOps';

/**
 * The Telegram-backed index — the second implementation behind `FileIndex` (§25.1).
 *
 * 🔴 WHAT THIS IS AND IS NOT. It is not a replacement for `LocalFileIndex`; it WRAPS one.
 * Reads are served from the local mirror, because a folder listing cannot afford a channel
 * round trip. Writes go to the mirror AND to the oplog, and the oplog is what survives a
 * browser wipe. The mirror is a cache of the channel, which is invariant 2 stated as code:
 * Telegram is the source of truth and the index is derived and rebuildable from it.
 *
 * THE FAILURE THIS EXISTS TO PREVENT, restated because it actually happened (§27): on
 * 2026-09-12 a browser wipe destroyed the index while every byte sat safe in Telegram. A
 * rebuild returned six files to the root under the names they were uploaded with. The
 * folder tree and every rename were gone, because they had never been written anywhere but
 * IndexedDB. Any mutation that reaches only the mirror reintroduces exactly that.
 *
 * WHEN THE CHANNEL IS READ, AND WHEN IT IS NOT:
 *
 *   • Mirror EMPTY on open → hydrate from the channel, blocking. This is the §25.5 gate:
 *     clear site data, reload, and the list comes back from Telegram alone.
 *   • Mirror POPULATED on open → serve it immediately; do NOT auto-hydrate. Replacing a
 *     list the user is already looking at is its own defect, and a background replace could
 *     discard a local change whose op had not flushed. Re-reading the channel is an
 *     explicit action (`resyncFromChannel`).
 *   • Either way, pending ops are flushed FIRST, before anything reads or replaces.
 */

export interface IndexTransport {
    tg: TelegramClient;
    channelId: number;
}

/** Resolved lazily so constructing the index never forces a connection. */
export type ConnectTransport = () => Promise<IndexTransport>;

export interface TelegramIndexStatus {
    /** Whether the channel has been reached in this session. */
    connected: boolean;
    /**
     * True while the background channel reconcile started by `open()` is still
     * running. The cached mirror is listable during this window — that is the
     * cache-first contract (Track A) — and the UI must label the list as
     * syncing until this flips false, never as confirmed by the channel.
     *
     * Optional so hand-built status literals (tests, other tracks) keep
     * compiling; `TelegramFileIndex` itself always sets it. Readers must
     * treat an absent value as "not syncing".
     */
    syncing?: boolean;
    /** Ops applied locally and not yet in the channel. */
    pending: number;
    /** How the last load resolved, for the UI to state plainly. */
    route: 'oplog' | 'document-scan' | 'local-only';
    /** Entries with no Merkle digest — honest headline, never rounded to zero. */
    unverifiable: number;
    /** Set when the channel could not be reached, with why. */
    error: string | null;
    /**
     * Set when the last channel flush failed, with why — cleared by a flush that
     * drains the queue. This is the quiet failure signal for auto-save: a pending
     * queue on its own is the normal 1500 ms batching window, not a failure, so the
     * UI must not nag about it; a failed flush is the failure, and this names it.
     *
     * Optional so hand-built status literals (tests, other tracks) keep compiling;
     * `TelegramFileIndex` itself always sets it. Readers must treat an absent value
     * as "no flush failure".
     */
    flushError?: string | null;
    /** True once a snapshot exists in the channel. */
    snapshotPresent: boolean;
    /**
     * ISO timestamp of the last successful channel exchange (a read that returned,
     * or a flush that drained). Null until the first one — "never synced" must be
     * visible as itself, not as a missing clock.
     */
    lastSyncAt: string | null;
    /**
     * Ops read from the channel's oplog this session that were not duplicates —
     * i.e. changes another device wrote. This is the cross-device sync evidence
     * the UI shows: "N changes arrived from your channel".
     */
    arrivedFromChannel: number;
    lines: string[];
}

/**
 * What a re-read actually did — the artifact the §25.5 rehearsal was missing.
 *
 * 🔴 A REHEARSAL THAT CANNOT FAIL IS WORTHLESS. On 2026-09-13 "index re-read from the
 * channel" ran twice, printed nothing beneath either run, and left the list unchanged. The
 * user reasonably read that as a pass. The channel it read was empty. Every field here
 * exists so that outcome is impossible to mistake for success.
 */
export interface HydrateReport {
    channelId: number;
    route: 'oplog' | 'document-scan';
    /** Entries the channel yielded. ZERO IS A RESULT, not a no-op. */
    entriesRead: number;
    snapshotPresent: boolean;
    snapshotRecords: number;
    oplogMessages: number;
    ops: number;
    /** Ops the replay recognised as duplicates and did not apply (§30.4). */
    duplicatesSkipped: number;
    /** Files that survived the replay but could not be opened from Telegram alone. */
    unopenable: number;
    /** Of those, how many this device could and did repair by re-posting a manifest. */
    repaired: number;
    /** The plain-English sentence the report ends with. */
    openable: string;
    documents: number;
    orphans: number;
    /** Entries on the device before the read. */
    mirrorBefore: number;
    /** Whether the mirror was actually replaced. */
    replaced: boolean;
    /** Set when the read was refused to protect local data. */
    refusedReason: string | null;
}

/**
 * What a seed attempt actually did.
 *
 * Three outcomes, never two. `already-has-index` is a success (nothing to do) and
 * `nothing-to-seed` is a warning (nothing to make durable) — collapsing them into one
 * `false` is what made §30 hard to see.
 */
export type SeedOutcome = {
    kind: 'seeded' | 'already-has-index' | 'nothing-to-seed';
    channelId: number;
    snapshotRecords: number;
    oplogMessages: number;
    localEntries: number;
    detail: string;
};

export class TelegramFileIndex implements FileIndex {
    private flushTimer: ReturnType<typeof setTimeout> | null = null;
    private flushing: Promise<void> | null = null;
    private transport: IndexTransport | null = null;
    /**
     * The background channel reconcile started by `open()`, if any. It never
     * rejects — a channel that cannot be reached is recorded in the status,
     * not thrown — so awaiting it is always safe.
     */
    private reconcile: Promise<void> | null = null;
    /**
     * Ids with a purge execution currently in flight (commit or resume). Two
     * executors racing the same id would both delete the same documents and
     * both post a purge op; the second run is a no-op instead.
     */
    private purgeInFlight = new Set<string>();

    private status: TelegramIndexStatus = {
        connected: false,
        syncing: false,
        pending: 0,
        route: 'local-only',
        unverifiable: 0,
        error: null,
        flushError: null,
        snapshotPresent: false,
        lastSyncAt: null,
        arrivedFromChannel: 0,
        lines: [],
    };

    constructor(
        private readonly inner: LocalFileIndex,
        private readonly connect: ConnectTransport,
        private readonly log: (line: string) => void = () => {}
    ) {}

    getStatus(): TelegramIndexStatus {
        return { ...this.status, lines: [...this.status.lines] };
    }

    // ── lifecycle ────────────────────────────────────────────────────────────

    /**
     * Open the mirror, and reconcile with the channel behind it.
     *
     * 🔴 CACHE-FIRST (Track A). This used to await the whole channel reconcile —
     * MTProto connect, channel resolve, op flush, then a FULL scan of the channel's
     * history (`loadIndexFromChannel` → `scanChannel` → unbounded `iterHistory`,
     * plus the snapshot download and oplog replay) — before the dashboard could
     * list a single file, even though the mirror on this device already held the
     * list. Every dashboard load paid a network round trip and a full-history
     * scan for data it already had, including the `seedIfChannelHasNoIndex`
     * check, which re-read the whole channel on every open even when the mirror
     * was populated and nothing needed seeding.
     *
     * Now `open()` returns as soon as the local mirror is open. The reconcile
     * runs in the background, `status.syncing` says so, and the UI renders the
     * cached list with a "Syncing…" label until it settles. The reconcile still
     * does exactly what it did — flush first, hydrate an empty mirror, seed a
     * channel with no index — just not on the critical path of the first paint.
     * Nothing is faked: until the live read confirms it, the list is the cached
     * mirror, and the status says syncing.
     */
    async open(): Promise<void> {
        await this.inner.open();

        if (this.reconcile === null) {
            this.status.syncing = true;
            this.reconcile = this.reconcileWithChannel().finally(() => {
                this.status.syncing = false;
                // The mirror may have changed (hydrate) and the status certainly
                // has — subscribers re-read both, so a "Syncing…" label cannot
                // stick after the sync it describes has settled.
                this.inner.announce();
            });
        }
    }

    /**
     * Await the background channel reconcile started by `open()`, if any.
     *
     * Resolves even when the channel could not be reached — the failure is in
     * `getStatus()`, not in a throw. A fresh instance with no reconcile yet
     * resolves immediately.
     */
    reconcileSettled(): Promise<void> {
        return this.reconcile ?? Promise.resolve();
    }

    /** The channel half of `open()`: connect, flush owed ops, hydrate or seed. */
    private async reconcileWithChannel(): Promise<void> {
        try {
            this.transport = await this.connect();
            this.status.connected = true;
        } catch (err) {
            // Local-only is a legitimate state: no session yet, offline, or a
            // SharedWorker that will not start. Reads still work from the mirror, and
            // mutations still queue durably — they post on the next successful open.
            this.status.error = err instanceof Error ? err.message : String(err);
            this.status.route = 'local-only';
            this.status.pending = await pendingCount().catch(() => 0);
            this.log(
                `index is LOCAL-ONLY this session (${this.status.error}). ` +
                `${this.status.pending} op(s) are queued and will post when the channel is reachable.`
            );
            return;
        }

        // Owed writes go up BEFORE anything is read or replaced, so a hydration cannot
        // overwrite a local change whose op had not yet been posted.
        await this.flushNow();

        const existing = await this.inner.list(null, { includeTrashed: true });
        const trash = await this.inner.listTrash();
        const mirrorEmpty = existing.length === 0 && trash.length === 0;

        try {
            if (mirrorEmpty) {
                await this.hydrateFromChannel();
            } else {
                await this.seedIfChannelHasNoIndex();
            }
        } catch (err) {
            this.status.error = err instanceof Error ? err.message : String(err);
            this.log(`could not reconcile with the channel: ${this.status.error}`);
        }

        // A purge confirmed in an earlier session (or an earlier tab) whose
        // undo window has elapsed runs now; one still inside its window gets
        // its timer re-armed. A resume failure must not break the reconcile
        // that just ran — the intent stays queued for the next open.
        try {
            await this.resumePendingPurges();
        } catch (err) {
            this.log(
                `could not resume pending purges: ${err instanceof Error ? err.message : String(err)}`
            );
        }
    }

    /**
     * Replace the mirror with the channel's index.
     *
     * The gate path. Also available as an explicit action, which is the only way it runs
     * when the mirror is not empty.
     *
     * 🔴 REFUSES TO REPLACE A POPULATED MIRROR WITH AN EMPTY CHANNEL. On 2026-09-13 the app
     * pointed at a freshly created, empty channel (§29) and "index re-read from the channel"
     * ran twice against it. Had this method overwritten the mirror with the nothing it
     * found, the user's entries and their rename would have been destroyed by a button
     * labelled as a rehearsal. A read that returns zero entries where the device holds many
     * is a SIGNAL — wrong channel, failed scan, deleted messages — never an instruction.
     */
    async hydrateFromChannel(opts: { allowEmpty?: boolean } = {}): Promise<HydrateReport> {
        const t = this.requireTransport();
        const beforeRows = await this.inner.list(null, { includeTrashed: true });
        const beforeTrash = await this.inner.listTrash();
        const before = beforeRows.length + beforeTrash.length;
        /** Ids the mirror held when the read started — anything else in it by replace time was made on this device while the channel was being read. */
        const beforeIds = new Set([...beforeRows, ...beforeTrash].map((e) => e.id));

        const loaded = await loadIndexFromChannel(t.tg, t.channelId, this.log);
        this.status.route = loaded.route.route;
        this.status.snapshotPresent = loaded.state.snapshot !== null;
        this.status.lines = loaded.lines;
        this.status.unverifiable = loaded.records.filter((r) => r.kind === 'file' && !r.verifiable).length;
        // The read returned — that IS a sync event, even if the hydrate below refuses
        // to replace the mirror. And the ops that were not duplicates are changes
        // another device wrote: the cross-device evidence.
        this.status.lastSyncAt = new Date().toISOString();
        this.status.arrivedFromChannel = Math.max(0, loaded.state.ops.length - loaded.duplicatesSkipped);

        const report: HydrateReport = {
            channelId: t.channelId,
            route: loaded.route.route,
            entriesRead: loaded.records.length,
            snapshotPresent: loaded.state.snapshot !== null,
            snapshotRecords: loaded.state.snapshot?.records.length ?? 0,
            oplogMessages: loaded.state.oplogMessages,
            ops: loaded.state.ops.length,
            duplicatesSkipped: loaded.duplicatesSkipped,
            unopenable: loaded.unopenable.length,
            repaired: 0,
            openable: openableSentence(
                loaded.unopenable.length,
                loaded.records.filter((r) => r.kind === 'file').length
            ),
            documents: loaded.state.documents.length,
            orphans: loaded.orphans,
            mirrorBefore: before,
            replaced: false,
            refusedReason: null,
        };

        // The refusal. Empty channel + populated device = do not touch the device.
        if (loaded.records.length === 0 && before > 0 && !opts.allowEmpty) {
            report.refusedReason =
                `the channel returned 0 entries while this device holds ${before}. REFUSING to ` +
                `replace them — an empty read means the wrong channel, a failed scan, or deleted ` +
                `messages, and none of those is a reason to erase what is here.`;
            this.status.error = report.refusedReason;
            this.log(`HYDRATE REFUSED: ${report.refusedReason}`);
            return report;
        }

        // 🔴 REPAIR BEFORE REPLACING. An entry whose channel record has no usable manifest
        // is listed after a wipe and fails when clicked (§32). If THIS device still holds a
        // complete manifest for it, that is the last copy in existence — re-post it now,
        // while it is still here, rather than reporting the hole and then overwriting the
        // only thing that could fill it.
        report.repaired = await this.repairUnopenable(loaded.unopenable);
        if (report.repaired > 0) {
            report.unopenable -= report.repaired;
            report.openable = openableSentence(
                report.unopenable,
                loaded.records.filter((r) => r.kind === 'file').length
            );
            // Take the repaired manifests into the rows about to be written, so the mirror
            // does not lose what was just re-posted.
            for (const rec of loaded.records) {
                if (canOpenFromTelegram(rec)) continue;
                const local = await this.inner.get(rec.id);
                if (local?.manifest && canOpenFromTelegram({ kind: 'file', manifest: serializeManifest(local.manifest) })) {
                    rec.manifest = serializeManifest(local.manifest);
                }
            }
        }

        // 🔴 ENTRIES MADE WHILE THE CHANNEL WAS BEING READ MUST SURVIVE THE REPLACE.
        // `open()` no longer blocks the UI on the reconcile (Track A), so a folder
        // can be made — or a file uploaded — after `before` was measured and before
        // this replace runs. The scan cannot contain them (it ran before they
        // existed), and `loadFromChannel` deletes every row it is not given, so
        // handing it only the channel's records would silently drop them. Their ops
        // are already queued durably, and the next flush posts them; the rows are
        // carried into the replace so the mirror never loses what the user just did.
        const newcomers: Array<{ entry: StoredEntry; manifest: FileManifest | null }> = [];
        const seenCurrent = new Set<string>();
        for (const row of [
            ...(await this.inner.list(null, { includeTrashed: true })),
            ...(await this.inner.listTrash()),
        ]) {
            if (beforeIds.has(row.id) || seenCurrent.has(row.id)) continue;
            seenCurrent.add(row.id);
            newcomers.push({
                entry: {
                    id: row.id,
                    name: row.name,
                    parentId: row.parentId,
                    kind: row.kind,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                    trashedAt: row.trashedAt,
                },
                manifest: row.manifest ?? null,
            });
        }
        if (newcomers.length > 0) {
            this.log(
                `${newcomers.length} entr${newcomers.length === 1 ? 'y' : 'ies'} made on this device ` +
                `while the channel was being read — keeping them through the hydrate`
            );
        }
        // 🔴 LOCAL MUTATIONS MADE WHILE THE CHANNEL WAS BEING READ MUST SURVIVE THE REPLACE.
        // Flushing before the read only covers ops queued BEFORE the hydrate started. A
        // trash / rename / move that lands mid-scan queues its op for the 1500 ms delayed
        // flush, so the scan's records still carry the old state — and the newcomers carry
        // above only saves NEW entries, not mutations of entries that already existed when
        // `before` was measured. Without this, trashing a file during a sync silently
        // un-trashes it: the replace writes `trashedAt: null` back, the file reappears in
        // the list, and Trash stays empty (feedback round 3, item 1). Replaying the
        // still-queued ops over the channel's records folds exactly those local mutations
        // back in. The queue is the discriminator, so another device's changes in the
        // channel records are left alone; and `replay` makes a double-apply harmless
        // (trash/rename/move are idempotent on re-apply) if an in-flight flush posted an
        // op after the scan read it. A queue that cannot be read falls back to the old
        // behaviour rather than failing the whole hydrate.
        let channelRecords = loaded.records;
        let queued: Array<{ op: IndexOp }> = [];
        try {
            queued = await pendingOps();
        } catch (err) {
            this.log(`could not read the pending-op queue during hydrate (${err instanceof Error ? err.message : String(err)}) — local mutations made mid-scan may be lost`);
        }
        if (queued.length > 0) {
            const merged = replay(buildSnapshot(loaded.records, 0, 'seed'), queued.map((p) => p.op));
            channelRecords = merged.records;
            this.log(
                `${queued.length} queued op(s) folded into the hydrate (${merged.applied} applied, ` +
                `${merged.skipped} skipped) so local changes made while the channel was being read survive it`
            );
        }
        await this.inner.loadFromChannel([...channelRecords.map(toStoredRow), ...newcomers]);
        report.replaced = true;
        this.log(
            `index hydrated from channel ${t.channelId}: route ${report.route}, ` +
            `${report.entriesRead} entr${report.entriesRead === 1 ? 'y' : 'ies'} read ` +
            `(snapshot ${report.snapshotPresent ? `present, ${report.snapshotRecords} record(s)` : 'ABSENT'}, ` +
            `${report.oplogMessages} oplog message(s) carrying ${report.ops} op(s), ` +
            `${report.duplicatesSkipped} duplicate(s) skipped, ` +
            `${report.documents} document(s), ${report.orphans} orphan(s)), ` +
            `${this.status.unverifiable} with no digest. Mirror had ${before}. ` +
            (report.repaired > 0 ? `${report.repaired} repaired. ` : '') +
            report.openable
        );

        // A channel with bytes but no index has just been read flat. Write that as a
        // snapshot so the NEXT rebuild has an index to replay rather than repeating the
        // flat scan — and so a folder the user makes from here is durable.
        if (loaded.route.route === 'document-scan' && loaded.records.length > 0) {
            await this.writeSeedSnapshot(loaded.records, 'the channel had bytes but no index');
        }
        return report;
    }

    /**
     * Re-post a correct `addFile` for every entry the channel cannot open.
     *
     * Only where THIS device still has the complete manifest. Nothing is fabricated: an
     * entry with no local manifest either is left alone and reported, because the honest
     * outcome for bytes whose coordinates are genuinely gone is to say so — the
     * document-scan fallback can still adopt those documents as orphans.
     *
     * A repaired manifest keeps whatever `contentRoot` it already had. A file recovered
     * from documents alone has none, and it stays `verifiable: false` (§28).
     */
    private async repairUnopenable(broken: readonly IndexRecord[]): Promise<number> {
        let repaired = 0;
        for (const rec of broken) {
            const local = await this.inner.get(rec.id);
            const m = local?.manifest;
            if (!m) {
                this.log(
                    `cannot repair "${rec.name}" (${rec.id}): this device has no manifest for it ` +
                    `either. Its documents may still be recoverable as orphans.`
                );
                continue;
            }
            const serialized = serializeManifest(m);
            if (!canOpenFromTelegram({ kind: 'file', manifest: serialized })) {
                this.log(
                    `cannot repair "${rec.name}" (${rec.id}): the local manifest has no posted ` +
                    `part ids either — the upload never finished`
                );
                continue;
            }
            await this.append({
                opId: crypto.randomUUID(),
                op: 'addFile',
                ts: new Date().toISOString(),
                id: rec.id,
                parentId: rec.parentId,
                manifest: serialized,
            });
            repaired++;
            this.log(
                `REPAIRED "${rec.name}" (${rec.id}): re-posted a complete manifest with ` +
                `${serialized.parts.length} part(s) so it can be opened from Telegram alone`
            );
        }
        if (repaired > 0) await this.flushNow();
        return repaired;
    }

    /** Explicit re-read of the channel, discarding the local mirror. */
    async resyncFromChannel(opts: { allowEmpty?: boolean } = {}): Promise<HydrateReport> {
        await this.flushNow();
        return this.hydrateFromChannel(opts);
    }

    /**
     * Write the first snapshot from what this device already knows.
     *
     * Returns WHAT HAPPENED, not a boolean.
     *
     * 🔴 THE OLD RETURN CONFLATED TWO OPPOSITE CONDITIONS. `false` meant either "the
     * channel already has an index" (good — nothing to do) or "this device has no entries"
     * (bad — there is nothing to make durable), and the message said both at once:
     * *"not seeded: either the channel already carries an index, or this device has no
     * entries"*. On 2026-09-15 that line printed twice while the real situation was the
     * first, and it made a genuine read defect (§30) far harder to see. Zero must be an
     * explicit outcome, never an ambiguous refusal.
     */
    async seedIfChannelHasNoIndex(): Promise<SeedOutcome> {
        const t = this.requireTransport();
        const loaded = await loadIndexFromChannel(t.tg, t.channelId, this.log);
        this.status.route = loaded.route.route;
        this.status.snapshotPresent = loaded.state.snapshot !== null;
        this.status.lines = loaded.lines;

        if (loaded.route.route !== 'document-scan') {
            const local = await this.localRecords();
            this.status.unverifiable = local.filter((r) => r.kind === 'file' && !r.verifiable).length;
            const outcome: SeedOutcome = {
                kind: 'already-has-index',
                channelId: t.channelId,
                snapshotRecords: loaded.state.snapshot?.records.length ?? 0,
                oplogMessages: loaded.state.oplogMessages,
                localEntries: local.length,
                detail:
                    `the channel ALREADY carries an index — ` +
                    `${loaded.state.snapshot?.records.length ?? 0} snapshot record(s) and ` +
                    `${loaded.state.oplogMessages} oplog message(s). Nothing was written, and nothing ` +
                    `is wrong: your ${local.length} local entr${local.length === 1 ? 'y' : 'ies'} are ` +
                    `already being recorded as you change them.`,
            };
            this.log(`NOT SEEDED — ${outcome.detail}`);
            return outcome;
        }

        const records = await this.localRecords();
        if (records.length === 0) {
            const outcome: SeedOutcome = {
                kind: 'nothing-to-seed',
                channelId: t.channelId,
                snapshotRecords: 0,
                oplogMessages: 0,
                localEntries: 0,
                detail:
                    `the channel has NO index AND this device has NO entries, so there is nothing ` +
                    `to make durable. If you expected files here, this is the wrong channel or the ` +
                    `scan found nothing — do not clear site data.`,
            };
            this.log(`NOT SEEDED — ${outcome.detail}`);
            return outcome;
        }

        await this.writeSeedSnapshot(records, 'first durable snapshot for a channel that had no index');
        return {
            kind: 'seeded',
            channelId: t.channelId,
            snapshotRecords: records.length,
            oplogMessages: 0,
            localEntries: records.length,
            detail: `wrote ${records.length} entr${records.length === 1 ? 'y' : 'ies'} into the channel`,
        };
    }

    private async writeSeedSnapshot(records: IndexRecord[], why: string): Promise<void> {
        const t = this.requireTransport();
        const snapshot = buildSeedSnapshot(records, 0);
        const result = await writeSnapshot(t.tg, t.channelId, snapshot, this.log);
        this.status.snapshotPresent = true;
        this.status.unverifiable = result.unverifiable;
        this.status.route = 'oplog';
        this.log(
            `SEEDED (${why}): ${result.records} record(s) now durable in the channel. ` +
            `${result.unverifiable} of them have no Merkle digest and are recorded as ` +
            `verifiable: false — those files predate the oplog and no digest was invented for them.`
        );
    }

    /** The local mirror as index records — the input to a seed snapshot. */
    private async localRecords(): Promise<IndexRecord[]> {
        const seen = new Map<string, IndexEntry>();
        const walk = async (parentId: string | null): Promise<void> => {
            for (const entry of await this.inner.list(parentId, { includeTrashed: true })) {
                if (seen.has(entry.id)) continue;
                seen.set(entry.id, entry);
                if (entry.kind === 'folder') await walk(entry.id);
            }
        };
        await walk(null);
        // A trashed entry whose parent chain is broken would not be reached by the walk.
        for (const entry of await this.inner.listTrash()) {
            if (!seen.has(entry.id)) seen.set(entry.id, entry);
        }
        return [...seen.values()].map(toRecord);
    }

    // ── the oplog write path ─────────────────────────────────────────────────

    /**
     * Queue an op and schedule a flush.
     *
     * Queued durably before the flush is attempted, so an op cannot be lost by a closed
     * tab. §25.4: batched rather than one message per mutation, because a message per
     * rename would hit rate limits during any bulk operation.
     */
    private async append(op: IndexOp): Promise<void> {
        await enqueueOps([op]);
        this.status.pending = await pendingCount().catch(() => this.status.pending + 1);
        this.scheduleFlush();
    }

    private scheduleFlush(): void {
        if (this.flushTimer !== null) return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            void this.flushNow().catch(() => {
                // Left queued deliberately; the next mutation or open retries.
            });
        }, FLUSH_DELAY_MS);
    }

    /**
     * Post every queued op now.
     *
     * Serialised through `this.flushing` so two concurrent callers cannot post the same
     * ops twice. Ops are dropped from the queue by SEQUENCE after the channel
     * acknowledges them, never by count, because a mutation can be queued while a flush
     * is in flight.
     */
    async flushNow(): Promise<void> {
        if (this.flushing) return this.flushing;
        this.flushing = (async () => {
            // Auto-save's failure signal (feedback round 3, item 9): a flush that fails
            // records WHY in the status and announces, so the UI can show one quiet
            // inline line instead of nagging about the normal batching window — and a
            // flush that drains the queue clears it and announces the recovery, so the
            // line does not stick after the save actually landed.
            const hadFlushError = this.status.flushError !== null;
            try {
                if (!this.transport) return;
                for (;;) {
                    // Claimed inside one transaction, so a second flusher — another tab, or
                    // an instance left behind by `repairStorageChannel` with a live timer —
                    // cannot take the same ops and post them again (§30.4).
                    const { ops: batch, claimId } = await claimOps(MAX_BATCH_OPS);
                    if (batch.length === 0) break;
                    try {
                        await postOplogBatch(
                            this.transport.tg,
                            this.transport.channelId,
                            batch.map((p) => p.op),
                            this.log
                        );
                    } catch (err) {
                        // Released rather than left claimed, so the retry is prompt instead
                        // of waiting out the claim TTL. The ops stay queued either way.
                        await releaseClaim(claimId).catch(() => {});
                        this.status.flushError = err instanceof Error ? err.message : String(err);
                        this.inner.announce();
                        throw err;
                    }
                    await dropClaimed(batch.map((p) => p.seq), claimId);
                }
                this.status.pending = await pendingCount().catch(() => 0);
                if (this.status.pending === 0) {
                    this.status.lastSyncAt = new Date().toISOString();
                    if (hadFlushError) {
                        this.status.flushError = null;
                        this.inner.announce();
                    }
                }
            } finally {
                this.flushing = null;
            }
        })();
        return this.flushing;
    }

    private requireTransport(): IndexTransport {
        if (!this.transport) throw new Error('the storage channel is not reachable in this session');
        return this.transport;
    }

    // ── reads: straight through to the mirror ────────────────────────────────

    list(parentId: string | null, opts?: ListOptions): Promise<IndexEntry[]> {
        return this.inner.list(parentId, opts);
    }
    listTrash(): Promise<IndexEntry[]> {
        return this.inner.listTrash();
    }
    listAll(): Promise<IndexEntry[]> {
        return this.inner.listAll();
    }
    /**
     * A point lookup, not a listing — so a miss means something different here.
     *
     * The dashboard lists the cached mirror and says it is syncing; a single
     * entry is different, because "not in the mirror" during an in-flight
     * reconcile is UNKNOWN, not ABSENT — the hydrate that would bring it in
     * may not have run yet. A caller asking for one entry (a share link, a
     * file being opened) waits for the reconcile to settle and re-reads, rather
     * than reporting a file missing that the channel is about to deliver. A
     * hit never waits, and neither does a miss once the sync has settled.
     */
    async get(id: string): Promise<IndexEntry | null> {
        const found = await this.inner.get(id);
        if (found) return found;
        if (this.reconcile) {
            await this.reconcileSettled();
            return this.inner.get(id);
        }
        return null;
    }
    path(id: string | null): Promise<IndexEntry[]> {
        return this.inner.path(id);
    }
    totals(): Promise<IndexTotals> {
        return this.inner.totals();
    }
    subscribe(listener: () => void): () => void {
        return this.inner.subscribe(listener);
    }

    // ── writes: mirror first, then the oplog ─────────────────────────────────

    async createFolder(name: string, parentId: string | null): Promise<IndexEntry> {
        // Mirror first so the generated id is the one the op carries — a replay that
        // minted its own id would produce a different tree on every rebuild.
        const entry = await this.inner.createFolder(name, parentId);
        await this.append({
            opId: crypto.randomUUID(),
            op: 'createFolder',
            ts: entry.createdAt,
            id: entry.id,
            name: entry.name,
            parentId: entry.parentId,
        });
        return entry;
    }

    async putFile(manifest: FileManifest, parentId: string | null): Promise<IndexEntry> {
        const entry = await this.inner.putFile(manifest, parentId);
        await this.append({
            opId: crypto.randomUUID(),
            op: 'addFile',
            ts: entry.updatedAt,
            id: manifest.id,
            parentId: entry.parentId,
            manifest: serializeManifest(manifest),
        });
        return entry;
    }

    async rename(id: string, name: string): Promise<void> {
        await this.inner.rename(id, name);
        const entry = await this.inner.get(id);
        await this.append({ opId: crypto.randomUUID(), op: 'rename', ts: entry?.updatedAt ?? now(), id, name: entry?.name ?? name });
    }

    async move(id: string, parentId: string | null): Promise<void> {
        await this.inner.move(id, parentId);
        const entry = await this.inner.get(id);
        await this.append({ opId: crypto.randomUUID(), op: 'move', ts: entry?.updatedAt ?? now(), id, parentId: entry?.parentId ?? parentId });
    }

    /**
     * Soft delete.
     *
     * ONE op for a recursive operation, because `replay` is recursive too and stamps the
     * same `trashedAt` across the subtree — the same rule in both places, so a rebuild
     * reproduces exactly which entries were trashed together and `restore` returns exactly
     * that subtree.
     *
     * The bytes stay in Telegram: trash only hides the entry. Purging is what
     * deletes the posted part documents (§16, `deleteFileDocuments`), so a trash
     * op means HIDDEN, not deleted, and totals keep counting these bytes.
     */
    async trash(id: string): Promise<void> {
        await this.inner.trash(id);
        const entry = await this.inner.get(id);
        await this.append({ opId: crypto.randomUUID(), op: 'trash', ts: entry?.trashedAt ?? now(), id });
    }

    async restore(id: string): Promise<void> {
        await this.inner.restore(id);
        const entry = await this.inner.get(id);
        await this.append({ opId: crypto.randomUUID(), op: 'restore', ts: entry?.updatedAt ?? now(), id });
    }

    /**
     * Hard delete — the RECORD and the BYTES.
     *
     * §16 closed 2026-11-06: every posted part document is deleted from the channel
     * BEFORE the record goes (`deleteFileDocuments`), so "delete forever" really does
     * reclaim storage. If the channel is unreachable or a batch fails, this THROWS and
     * the record stays — deleting the record while the bytes remain would make them
     * orphans and the UI would have claimed space came back when it did not.
     */
    async purge(id: string): Promise<void> {
        const manifests = await this.collectManifests(id);
        // Only POSTED parts have a document in the channel; parts of an interrupted
        // upload were never sent, so there is nothing to delete and no transport needed.
        const posted = manifests.reduce((n, m) => n + m.parts.filter((p) => p.messageId !== null).length, 0);
        if (posted > 0) {
            let tg: TelegramClient;
            try {
                tg = this.requireTransport().tg;
            } catch {
                throw new Error(
                    'the storage channel is not reachable in this session, so the bytes ' +
                    'cannot be deleted — the record was kept. Reconnect and retry.'
                );
            }
            for (const m of manifests) {
                await deleteFileDocuments(tg, m, this.log);
            }
        }
        await this.inner.purge(id);
        await this.append({ opId: crypto.randomUUID(), op: 'purge', ts: now(), id });
    }

    // ── delete forever, durably (Batch 4E) ───────────────────────────────

    /**
     * Record that the user confirmed deleting these entries forever.
     *
     * The funnel defers the irreversible step for its undo window, and the
     * funnel is in-memory only — a reload inside the window used to lose the
     * confirmed delete silently, the toast having already said "deleted
     * forever". The intent is written here, in IndexedDB, BEFORE the funnel
     * is asked, and removed only when the purge has run or the user undoes.
     * Returns the wall-clock deadline.
     */
    async requestPurge(ids: readonly string[]): Promise<number> {
        const deadlineMs = Date.now() + UNDO_WINDOW_MS.purge;
        await storePendingPurge({ ids: [...ids], deadlineMs, requestedAtMs: Date.now() });
        // Batch 4I item 1: the mirror counts already exclude a live intent,
        // so announce at the confirm — otherwise the page keeps showing the
        // stale counts until the purge executes 10 s later.
        this.inner.announce();
        return deadlineMs;
    }

    /** Intents still waiting out their undo window. */
    async listPendingPurges(): Promise<PendingPurge[]> {
        return listPendingPurges();
    }

    /**
     * The user undid a purge inside its window — drop the durable intent so a
     * later open does not run a delete that was cancelled.
     */
    async cancelPendingPurge(ids: readonly string[]): Promise<void> {
        await removePendingPurge(ids);
        // The entry is back in Trash and back in every count, at once.
        this.inner.announce();
    }

    /**
     * Run one confirmed purge end to end — documents, record, op — for every
     * entry that still exists.
     *
     * Idempotent: an entry already gone (a resume after a commit, a second
     * execution) is skipped without re-posting a purge op, and the intent is
     * cleared only once every surviving entry has been purged. A failure
     * (Telegram deletion refused, channel unreachable) throws BEFORE the
     * intent is cleared, so the confirmed delete is retried on the next open
     * rather than silently dropped — and the record stays, so the file is
     * still in Trash for the user to retry instead of half-deleted.
     */
    async executePurge(ids: readonly string[]): Promise<void> {
        const todo = ids.filter((id) => !this.purgeInFlight.has(id));
        if (todo.length === 0) return;
        for (const id of todo) this.purgeInFlight.add(id);
        try {
            for (const id of todo) {
                const entry = await this.inner.get(id);
                if (!entry) continue;
                await this.purge(id);
            }
        } finally {
            for (const id of todo) this.purgeInFlight.delete(id);
        }
        await removePendingPurge(ids);
        // Batch 4H: post the purge op NOW. The delete is already durable in
        // the mirror; the channel copy of the op must not wait for the 1.5 s
        // batching timer, or a reload in that window would rely on the queue.
        // A failed post leaves the op queued for the next open.
        await this.flushNow().catch(() => {});
    }

    /**
     * On open (and on every reconcile): run intents whose window has elapsed,
     * re-arm a timer for the rest.
     *
     * The timer is a courtesy for the live tab; the durability is the intent
     * itself — if the tab closes again before the timer fires, the next open
     * retries. A failed execution keeps its intent queued, so a purge refused
     * by Telegram is retried, not lost.
     */
    async resumePendingPurges(): Promise<void> {
        const nowMs = Date.now();
        for (const intent of await listPendingPurges()) {
            const remaining = intent.deadlineMs - nowMs;
            if (remaining <= 0) {
                try {
                    await this.executePurge(intent.ids);
                } catch (err) {
                    this.log(
                        `pending purge for ${intent.ids.join(', ')} failed and stays queued: ` +
                            `${err instanceof Error ? err.message : String(err)}`
                    );
                }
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
                        await this.executePurge(intent.ids).catch((err) =>
                            this.log(
                                `pending purge for ${intent.ids.join(', ')} failed and stays queued: ` +
                                    `${err instanceof Error ? err.message : String(err)}`
                            )
                        );
                    })();
                }, remaining);
            }
        }
    }

    /**
     * The manifests of an entry and everything under it (a folder purge deletes the
     * documents of every file in the subtree). Trashed entries included — purge runs
     * on Trash. Depth-capped and cycle-guarded like the page's folder walk, so a
     * corrupted store cannot hang the delete.
     */
    private async collectManifests(id: string, maxDepth = 32): Promise<FileManifest[]> {
        const out: FileManifest[] = [];
        const entry = await this.inner.get(id);
        if (entry?.manifest) out.push(entry.manifest);
        if (entry?.kind !== 'folder') return out;
        const visited = new Set<string>([id]);
        let frontier = [id];
        for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth++) {
            const next: string[] = [];
            for (const parentId of frontier) {
                for (const row of await this.inner.list(parentId, { includeTrashed: true })) {
                    if (row.manifest) out.push(row.manifest);
                    if (row.kind === 'folder' && !visited.has(row.id)) {
                        visited.add(row.id);
                        next.push(row.id);
                    }
                }
            }
            frontier = next;
        }
        return out;
    }

    // ── shares: local only for now ───────────────────────────────────────────

    /**
     * Shares are NOT in the oplog yet, and that is deliberate rather than forgotten.
     *
     * The share record's shape is settled but the mechanism is not (§27.5 A/B/C is still
     * an open decision), and writing share records into the durable index now would commit
     * the format to a choice that has not been made. A share lost to a browser wipe is
     * recoverable by re-sharing; a wrong durable format is not.
     */
    putShare(record: ShareRecord): Promise<void> {
        return this.inner.putShare(record);
    }
    getShare(token: string): Promise<ShareRecord | null> {
        return this.inner.getShare(token);
    }
    listShares(entryId: string): Promise<ShareRecord[]> {
        return this.inner.listShares(entryId);
    }
}

function now(): string {
    return new Date().toISOString();
}

/** An index entry as an oplog record. */
function toRecord(entry: IndexEntry): IndexRecord {
    return {
        id: entry.id,
        name: entry.name,
        parentId: entry.parentId,
        kind: entry.kind,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        trashedAt: entry.trashedAt,
        manifest: entry.manifest ? serializeManifest(entry.manifest) : null,
        // Recomputed by `buildSnapshot` from the manifest, so a wrong value here cannot
        // survive into the channel.
        verifiable: !!entry.contentRoot,
    };
}

/** An oplog record as the rows `loadFromChannel` writes. */
function toStoredRow(record: IndexRecord): { entry: StoredEntry; manifest: FileManifest | null } {
    return {
        entry: {
            id: record.id,
            name: record.name,
            parentId: record.parentId,
            kind: record.kind,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
            trashedAt: record.trashedAt,
        },
        manifest: record.manifest ? deserializeManifest(record.manifest) : null,
    };
}
