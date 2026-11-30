import type { TelegramClient } from '@mtcute/web';
import {
    INDEX_MARKER_PREFIX,
    INDEX_SCHEMA_VERSION,
    MAX_TEXT_PAYLOAD,
    SNAPSHOT_FILENAME,
    SNAPSHOT_MIME,
    buildSnapshot,
    encodeOplogMessage,
    encodeOplogPointerCaption,
    encodeSnapshotCaption,
    encodeSnapshotDocument,
    canOpenFromTelegram,
    isIndexDocument,
    parseIndexMessage,
    parseSnapshotDocument,
    replay,
    type IndexOp,
    type IndexRecord,
    type IndexSnapshot,
} from '@/index/oplog';
import { chooseRoute, findOrphans, type RebuildRoute } from '@/index/reconcile';
import { ensureMarkerPinned } from '@/lib/storageChannel';
import { groupDocuments, buildManifest, sanitizeEntryName, type ChannelDocument } from '@/services/rebuildChannelCore';
import { scanChannel } from '@/services/rebuildChannel';
import { serializeManifest } from '@/index/oplog';

/**
 * The Telegram side of the index: posting ops, writing and finding the snapshot, and
 * loading the whole index back out of a channel.
 *
 * The format and the replay are in `oplog.ts`; the rule for which rebuild path wins is in
 * `reconcile.ts`. Both are pure and tested. This file is the part that needs a client and
 * therefore cannot be unit-tested — stated plainly, not hidden.
 *
 * 🔴 THE OPLOG LIVES IN THE EXISTING STORAGE CHANNEL. Nothing here creates a channel. The
 * caller resolves it with `resolveStorageChannel`, which identifies it by persisted id
 * plus pinned marker and never by title (§17.6d).
 */

/** Ops per message. Bounded so one message cannot grow past the text limit. */
export const MAX_BATCH_OPS = 20;

/**
 * How long an op may sit unposted before a flush is forced.
 *
 * §25.4: a message per rename or move would hit rate limits during any bulk operation,
 * and a download FLOOD_WAIT is invisible by default (§18.2) — the same failure on the
 * write path would present as a silently stalled UI. 1500 ms is long enough for a burst
 * of renames or a multi-select move to coalesce into one message, short enough that a
 * user who mutates and immediately closes the tab loses nothing (the queue is durable
 * regardless, so even then the op survives to the next open).
 */
export const FLUSH_DELAY_MS = 1500;

export interface ChannelIndexState {
    snapshot: IndexSnapshot | null;
    snapshotMessageId: number | null;
    /** Ops from every oplog message after the snapshot, in channel order. */
    ops: IndexOp[];
    oplogMessages: number;
    /** The user's file documents — index documents excluded. */
    documents: ChannelDocument[];
    messages: number;
    markerFound: boolean;
    /** How the snapshot was located. 'pin' is the fast path; 'scan' is the guarantee. */
    snapshotVia: 'pin' | 'scan' | 'none';
    /** Index messages that carried our marker but yielded no payload (§30.1). */
    unparseable: number[];
}

/** One index message found by a scan. */
interface FoundIndexMessage {
    messageId: number;
    parsed: ReturnType<typeof parseIndexMessage>;
    /** True when the payload lives in a document body rather than the message text. */
    isDocument?: boolean;
}

/**
 * Read the channel's index messages and file documents in one pass.
 *
 * ONE SCAN rather than a targeted read, because the same pass has to answer three
 * questions: where is the latest snapshot, which ops follow it, and which file documents
 * exist (needed for orphan detection, §reconcile). A cut-short scan throws — `scanChannel`
 * owns that rule, and a partial index presented as the whole one is the §27 failure.
 */
export async function scanChannelIndex(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void
): Promise<ChannelIndexState> {
    const scan = await scanChannel(tg, channelId, log);

    const found: FoundIndexMessage[] = [];
    /**
     * Messages that carry our marker but did not yield a payload.
     *
     * 🔴 THIS COUNTER EXISTS BECAUSE THE FAILURE WAS SILENT. Before §30, a message whose
     * marker matched but whose JSON would not parse was dropped with no trace — the scan
     * pushed only `kind !== 'none'` and never looked at `why`. That is precisely how a
     * truncated oplog message became "0 oplog message(s)" in a log that also said "snapshot
     * present": the reader reported the absence of records, not the failure to read them.
     */
    const unparseable: number[] = [];

    for (const nd of scan.nonDocuments) {
        if (nd.isMarker) continue; // the channel's own bootstrap marker
        const parsed = parseIndexMessage(nd.text);
        if (parsed.kind !== 'none') {
            found.push({ messageId: nd.messageId, parsed });
        } else if (nd.text?.startsWith(INDEX_MARKER_PREFIX)) {
            unparseable.push(nd.messageId);
            log(
                `INDEX MESSAGE ${nd.messageId} CARRIES OUR MARKER BUT NO READABLE PAYLOAD ` +
                `(${parsed.why}) — it is being skipped, and whatever it recorded is NOT in the ` +
                `index below`
            );
        }
    }
    // A snapshot is a DOCUMENT with a marker caption, so it arrives as a document rather
    // than a non-document. Its caption is what identifies it (§25.3).
    for (const doc of scan.documents) {
        if (!isIndexDocument(doc)) continue;
        const parsed = parseIndexMessage(doc.caption ?? null);
        if (parsed.kind !== 'none') {
            found.push({ messageId: doc.messageId, parsed, isDocument: true });
        } else if (doc.caption?.startsWith(INDEX_MARKER_PREFIX)) {
            unparseable.push(doc.messageId);
            log(`INDEX DOCUMENT ${doc.messageId} has a marker caption with no readable payload`);
        }
    }

    // Ascending message id IS the order ops were written in. Sorted explicitly rather
    // than relying on the direction `iterHistory` happens to page in, because a replay
    // applied in the wrong order would silently produce a different tree.
    found.sort((a, b) => a.messageId - b.messageId);

    const snapshots = found.filter((f) => f.parsed.kind === 'snapshot');
    const latest = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;

    let snapshot: IndexSnapshot | null = null;
    let snapshotMessageId: number | null = null;
    let snapshotVia: 'pin' | 'scan' | 'none' = 'none';

    if (latest) {
        snapshotMessageId = latest.messageId;
        snapshot = await downloadSnapshot(tg, channelId, latest.messageId, log);
        if (!snapshot) {
            // The pointer is there but the body would not parse. Do NOT fall back
            // silently to a flat scan: say so, and let the ops after it still apply.
            log(
                `snapshot message ${latest.messageId} did not parse as a snapshot document — ` +
                `continuing from the oplog alone`
            );
            snapshotMessageId = null;
        } else {
            snapshotVia = 'scan';
            if (snapshots.length > 1) {
                log(
                    `${snapshots.length} snapshots in the channel — using the newest ` +
                    `(message ${latest.messageId}); older ones are stale and may be deleted`
                );
            }
        }
    }

    // Ops AFTER the snapshot.
    //
    // 🔴 THE CURSOR IS `throughMessageId`, NOT THE SNAPSHOT'S OWN MESSAGE ID. The snapshot
    // is posted AFTER the ops it contains, so an op that landed while the snapshot was being
    // written has a LOWER message id and would be skipped by an id-based cursor — silently,
    // and forever. `throughMessageId` is the snapshot's own statement of what it folded in;
    // a seed snapshot sets 0, meaning "I claim nothing", so every op replays on top of it.
    // Replay is idempotent (§30.3), so replaying an op the snapshot already contains costs
    // nothing, while skipping one loses it.
    const after = snapshot ? snapshot.throughMessageId : 0;
    const ops: IndexOp[] = [];
    let oplogMessages = 0;
    for (const f of found) {
        const isOplogCarrier = f.parsed.kind === 'oplog' || f.parsed.kind === 'oplog-document';
        if (!isOplogCarrier) continue;
        if (f.messageId <= after) continue;
        oplogMessages++;
        // A pointer caption NEVER carries ops; only the body does. An old caption (kind
        // 'oplog' on a document, with manifests nulled to fit) is treated the same way for
        // the same reason — see `encodeOplogPointerCaption`.
        if (f.isDocument || f.parsed.kind === 'oplog-document') {
            // 🔴 THE CAPTION OF AN OPLOG DOCUMENT IS LOSSY BY DESIGN. `postOplogBatch`
            // strips the manifest out of it (`stripManifestForCaption`) because a caption
            // has 4096 characters and a manifest does not fit. Replaying the caption would
            // add a file with `manifest: null` — listed after a rebuild, impossible to OPEN,
            // and nothing reporting why. The full ops are in the body.
            const body = await downloadOplogDocument(tg, channelId, f.messageId, log);
            if (body) {
                ops.push(...body);
                continue;
            }
            log(
                `OPLOG DOCUMENT ${f.messageId} could not be downloaded — its ops are NOT in the ` +
                `index below, and the caption was NOT used as a substitute because it omits manifests`
            );
            continue;
        }
        if (f.parsed.kind === 'oplog') ops.push(...f.parsed.batch.ops);
    }

    const documents = scan.documents.filter((d) => !isIndexDocument(d));

    log(
        `channel index: ${snapshot ? `snapshot with ${snapshot.records.length} record(s)` : 'no snapshot'}` +
        (snapshot ? ` (throughMessageId ${snapshot.throughMessageId}, origin ${snapshot.origin})` : '') +
        `, ${oplogMessages} oplog message(s) after it carrying ${ops.length} op(s), ` +
        `${documents.length} file document(s)` +
        (unparseable.length > 0 ? `, ${unparseable.length} UNREADABLE index message(s)` : '')
    );

    return {
        snapshot,
        snapshotMessageId,
        ops,
        oplogMessages,
        documents,
        messages: scan.messages,
        markerFound: scan.markerFound,
        snapshotVia,
        unparseable,
    };
}

/** Download an oplog posted as a document and return its ops, or null. */
async function downloadOplogDocument(
    tg: TelegramClient,
    channelId: number,
    messageId: number,
    log: (line: string) => void
): Promise<IndexOp[] | null> {
    try {
        const [msg] = await tg.getMessages(channelId, [messageId]);
        const media = msg?.media as { type?: string } | null | undefined;
        if (!media || media.type !== 'document') return null;
        const bytes = await tg.downloadAsBuffer(media as never);
        const parsed = parseIndexMessage(new TextDecoder().decode(bytes));
        return parsed.kind === 'oplog' ? parsed.batch.ops : null;
    } catch (err) {
        log(`could not read oplog document ${messageId}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
    }
}

/** Download and parse the snapshot document attached to a message. */
async function downloadSnapshot(
    tg: TelegramClient,
    channelId: number,
    messageId: number,
    log: (line: string) => void
): Promise<IndexSnapshot | null> {
    try {
        const [msg] = await tg.getMessages(channelId, [messageId]);
        const media = msg?.media as { type?: string } | null | undefined;
        if (!media || media.type !== 'document') {
            log(`snapshot pointer ${messageId} carries no document`);
            return null;
        }
        const bytes = await tg.downloadAsBuffer(media as never);
        return parseSnapshotDocument(new TextDecoder().decode(bytes));
    } catch (err) {
        log(`could not read snapshot ${messageId}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
    }
}

/**
 * Find the snapshot via the PIN.
 *
 * 🔒 §25.2: THE PIN IS AN OPTIMISATION, NEVER THE ONLY ROUTE. A user can unpin or delete
 * the pinned message in their own Telegram client, and if that orphaned the index we would
 * have rebuilt the channel-title-is-load-bearing mistake with a different field. So this
 * returns null on any failure and the caller scans instead — it never throws, and no
 * caller may treat a null as "there is no index".
 *
 * Note the pin is also where the channel's own bootstrap marker lives. Both can be pinned;
 * `getFullChat` reports one `pinnedMsgId`, so whichever is pinned last wins, and that is
 * precisely why the scan fallback is mandatory rather than a nicety.
 */
export async function findSnapshotViaPin(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void
): Promise<{ snapshot: IndexSnapshot; messageId: number } | null> {
    try {
        const full = await tg.getFullChat(channelId);
        const pinnedId = full.pinnedMsgId;
        if (!pinnedId) return null;
        const [msg] = await tg.getMessages(channelId, [pinnedId]);
        if (!msg) return null;
        const parsed = parseIndexMessage(typeof msg.text === 'string' ? msg.text : null);
        if (parsed.kind !== 'snapshot') return null;
        const snapshot = await downloadSnapshot(tg, channelId, pinnedId, log);
        if (!snapshot) return null;
        log(`snapshot found via the pin (message ${pinnedId}) — scan skipped`);
        return { snapshot, messageId: pinnedId };
    } catch {
        // Any failure is "use the scan", never an error the caller has to handle.
        return null;
    }
}

export interface SnapshotWriteResult {
    messageId: number;
    records: number;
    unverifiable: number;
    bytes: number;
    pinned: boolean;
}

/**
 * Write a snapshot.
 *
 * Posted as a document with `type: 'document'`, which mtcute maps to
 * `forceFile: true` (invariant 7). That matters less for JSON than for media, but the
 * invariant is unconditional and a snapshot Telegram decided to re-interpret would be a
 * corrupt index.
 *
 * 🔴 THE SNAPSHOT IS NOT PINNED, AND THAT IS THE FIX FOR §29. It used to be. `pinMessage`
 * has no unpin flag, so pins STACK and `getFullChat().pinnedMsgId` reports only the TOP
 * one — so pinning a snapshot pushed the channel's bootstrap marker out of the only place
 * `readMarker` looked. The channel then read as "not ours", discovery found no marked
 * candidate anywhere, and the app created a replacement channel beside the user's data. Six
 * accumulated that way on 2026-09-13, one per run.
 *
 * §5.1 calls the pinned message the pointer to the latest snapshot. That is now explicitly
 * superseded: **the pin belongs to the channel marker, and the snapshot is found by
 * scanning.** Nothing is lost, because §25.2 already required the scan to work without the
 * pin — the pin was never the source of truth, and a fast path that can orphan a user's
 * entire library is not a fast path worth having.
 *
 * The marker is re-pinned afterwards if anything has displaced it, so a channel damaged by
 * the old behaviour heals the next time a snapshot is written.
 */
export async function writeSnapshot(
    tg: TelegramClient,
    channelId: number,
    snapshot: IndexSnapshot,
    log: (line: string) => void
): Promise<SnapshotWriteResult> {
    const json = encodeSnapshotDocument(snapshot);
    const bytes = new TextEncoder().encode(json);
    const unverifiable = snapshot.records.filter((r) => r.kind === 'file' && !r.verifiable).length;

    const msg = await tg.sendMedia(channelId, {
        type: 'document',
        file: bytes,
        fileName: SNAPSHOT_FILENAME,
        fileMime: SNAPSHOT_MIME,
        caption: encodeSnapshotCaption(snapshot),
    });

    // Heal a channel whose marker was pinned over by an earlier build.
    const repinned = await ensureMarkerPinned(tg, channelId, log);

    log(
        `snapshot written: message ${msg.id}, ${snapshot.records.length} record(s), ` +
        `${bytes.length} bytes, origin ${snapshot.origin}, ` +
        `${unverifiable} entr${unverifiable === 1 ? 'y' : 'ies'} with no digest (verifiable: false). ` +
        `NOT pinned — the pin belongs to the channel marker; this snapshot is found by scanning (§29).` +
        (repinned ? ' The marker was re-pinned.' : '')
    );

    return { messageId: msg.id, records: snapshot.records.length, unverifiable, bytes: bytes.length, pinned: false };
}

/** Post one batch of ops. Returns the message id. */
export async function postOplogBatch(
    tg: TelegramClient,
    channelId: number,
    ops: IndexOp[],
    log: (line: string) => void
): Promise<number> {
    const text = encodeOplogMessage(ops);
    if (text.length <= MAX_TEXT_PAYLOAD) {
        const msg = await tg.sendText(channelId, text);
        log(`oplog message ${msg.id}: ${ops.length} op(s), ${text.length} chars`);
        return msg.id;
    }
    // Too big for a text message — an `addFile` carrying a large manifest does this
    // routinely, because contentBlocks is one digest per MiB (§5.1: "anything larger
    // goes as a tiny document"). The caption carries the marker so the scan still
    // identifies it from content alone.
    const bytes = new TextEncoder().encode(text);
    const msg = await tg.sendMedia(channelId, {
        type: 'document',
        file: bytes,
        fileName: 'hcloud-index-oplog.json',
        fileMime: SNAPSHOT_MIME,
        caption: encodeOplogPointerCaption(ops.length, new Date().toISOString()),
    });
    log(`oplog document ${msg.id}: ${ops.length} op(s), ${bytes.length} bytes (too large for a text message)`);
    return msg.id;
}

export interface LoadedIndex {
    records: IndexRecord[];
    route: RebuildRoute;
    /** Documents the index did not account for, adopted at the root. */
    orphans: number;
    /** Lines for the transcript, in order. */
    lines: string[];
    /** Problems from the replay — reported, never thrown. */
    problems: string[];
    /** Ops recognised as duplicates and deliberately not applied (§30.4). */
    duplicatesSkipped: number;
    /** Index messages that carried our marker but no readable payload (§30.1). */
    unreadableIndexMessages: number;
    /** Files present after replay that could NOT be opened from Telegram alone (§32). */
    unopenable: IndexRecord[];
    state: ChannelIndexState;
}

/**
 * Load the whole index from the channel, by whichever route applies.
 *
 * This is the §25.5 gate's read path: after site data is cleared, everything the UI shows
 * comes from here. The route decision and the orphan rule are `reconcile.ts`'s, tested
 * there; this applies them.
 */
export async function loadIndexFromChannel(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void
): Promise<LoadedIndex> {
    const state = await scanChannelIndex(tg, channelId, log);
    const route = chooseRoute({
        snapshot: state.snapshot,
        snapshotMessageId: state.snapshotMessageId,
        oplogMessages: state.oplogMessages,
    });
    const lines: string[] = [`ROUTE=${route.route} — ${route.why}`];
    log(lines[0]);

    if (route.route === 'document-scan') {
        // No index in the channel at all. Recover the bytes flat, exactly as before —
        // and say what is missing rather than presenting a flat list as the index.
        const files = groupDocuments(state.documents);
        const records: IndexRecord[] = [];
        for (const file of files) {
            if (file.refusal) {
                lines.push(`REFUSED ${file.name}: ${file.refusal}`);
                continue;
            }
            records.push(recordFromScannedFile(file));
        }
        lines.push(
            `${records.length} file(s) recovered flat at the root, with no digest and no folder tree — ` +
            `the channel carried no index to replay`
        );
        for (const line of lines.slice(1)) log(line);
        return {
            records,
            route,
            orphans: 0,
            lines,
            problems: [],
            duplicatesSkipped: 0,
            unreadableIndexMessages: state.unparseable.length,
            unopenable: records.filter((r) => !canOpenFromTelegram(r)),
            state,
        };
    }

    const { records, problems, skipped } = replay(state.snapshot, state.ops);
    lines.push(
        `replayed ${state.ops.length} op(s) onto ${state.snapshot?.records.length ?? 0} snapshot record(s) ` +
        `-> ${records.length} entr${records.length === 1 ? 'y' : 'ies'}` +
        (skipped > 0 ? ` (${skipped} duplicate(s) skipped)` : '')
    );

    // Case 3 of the rule: documents the oplog does not account for.
    const { orphans, lines: orphanLines } = findOrphans(state.documents, records, groupDocuments);
    for (const line of orphanLines) lines.push(line);
    for (const file of orphans) {
        if (file.refusal) continue; // already reported by findOrphans
        records.push(recordFromScannedFile(file));
    }

    for (const p of problems) lines.push(`REPLAY PROBLEM: ${p}`);
    for (const line of lines.slice(1)) log(line);

    const unopenable = records.filter((r) => !canOpenFromTelegram(r));
    for (const r of unopenable) {
        lines.push(
            `CANNOT BE OPENED: "${r.name}" (${r.id}) has ${r.manifest ? 'a manifest with no posted part ids' : 'no manifest'} ` +
            `in the channel — it would be listed after a wipe and fail when clicked`
        );
    }

    return {
        records,
        route,
        orphans: orphans.filter((f) => !f.refusal).length,
        lines,
        problems,
        duplicatesSkipped: skipped,
        unreadableIndexMessages: state.unparseable.length,
        unopenable,
        state,
    };
}

/**
 * An index record for a file known only from its channel documents.
 *
 * Always `verifiable: false` — there is no digest in the channel and one must never be
 * fabricated. `buildManifest` leaves `contentRoot` empty, and `isVerifiable` reads that,
 * so the flag cannot disagree with the manifest.
 */
function recordFromScannedFile(file: Parameters<typeof buildManifest>[0]): IndexRecord {
    const safe = sanitizeEntryName(file.name);
    const manifest = buildManifest({ ...file, name: safe.name });
    return {
        id: manifest.id,
        name: manifest.name,
        parentId: null,
        kind: 'file',
        createdAt: manifest.uploadedAt,
        updatedAt: manifest.uploadedAt,
        trashedAt: null,
        manifest: serializeManifest(manifest),
        verifiable: false,
    };
}

/**
 * Build the seed snapshot from records that already exist on this device.
 *
 * 🔴 THE ONE-TIME PATH THAT MAKES TODAY'S STATE DURABLE. Channel -1004332910998 holds six
 * files and no index. Their entries came from a document-scan rebuild, so they carry no
 * `contentRoot`, and the snapshot records that as `verifiable: false` rather than omitting
 * the field — an omission would read as "verified" to the next piece of code that looked.
 * `buildSnapshot` recomputes the flag from the manifest, so this cannot be got wrong here.
 *
 * `origin: 'seed'` is stamped so a later reader knows these entries predate the oplog and
 * must not take their presence as evidence that the ops which would have created them were
 * ever recorded.
 */
export function buildSeedSnapshot(records: IndexRecord[], throughMessageId: number): IndexSnapshot {
    return buildSnapshot(records, throughMessageId, 'seed');
}

export { INDEX_SCHEMA_VERSION };
