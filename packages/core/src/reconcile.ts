import type { IndexRecord, IndexSnapshot } from './oplog';
import type { ChannelDocument, RebuiltFile } from './channelTypes';

/**
 * Which of the two rebuild paths wins, and what happens to bytes only one of them knows
 * about.
 *
 * 🔴 THERE ARE TWO WAYS TO GET A FILE LIST OUT OF THE CHANNEL AND THEY MUST NOT FIGHT.
 *
 *   • DOCUMENT SCAN (`rebuildChannelCore`) — reads the file documents themselves and
 *     groups them by the `.NNNofMMM` ordinal. Proven in a browser: it is how the six
 *     files came back after the 2026-09-12 wipe. It recovers BYTES and nothing else —
 *     every entry lands at the root, under the name it was uploaded with, with no
 *     digest.
 *
 *   • OPLOG REPLAY (`oplog.replay`) — reads the index the app wrote: the folder tree,
 *     renames, moves, trash state, and the full manifest including the Merkle root.
 *
 * THE RULE, in one sentence: **the oplog is authoritative wherever it speaks, the
 * document scan is the floor that catches what it does not.**
 *
 * Stated as cases, because "prefer the oplog" alone does not answer the real ones:
 *
 * 1. **Oplog or snapshot present** → the oplog decides the index. Its records carry the
 *    tree and the digests; a document scan cannot improve on any of them, and letting
 *    the scan contribute an opinion about an entry the oplog already describes would
 *    mean two ids for one file (the scan mints `reb-…`, an upload mints a uuid).
 *
 * 2. **Neither present** → full document scan, exactly as today. This is the state
 *    channel -1004332910998 is in before seeding: 11 messages, 8 documents, one pinned
 *    marker, no index message of any kind. The fallback is not a legacy path to be
 *    removed later — a user who deletes the oplog messages in their own Telegram client
 *    lands here, and the bytes must still come back.
 *
 * 3. **Both present** → case 1 for every document the oplog accounts for, and case 2 for
 *    every document it does not. That second half is `ORPHAN` below, and it is not
 *    hypothetical: all six files currently in the channel predate the oplog, so the
 *    first seeded snapshot describes them only because seeding reads them out of the
 *    local index. A file uploaded by an older build, or one whose `addFile` op was lost
 *    between the document being posted and the op being flushed, arrives here too.
 *
 * AN ORPHAN IS ADOPTED, NEVER DISCARDED AND NEVER MERGED. Adopted: written to the root
 * as an unverifiable entry, and REPORTED as adopted. Not discarded, because the bytes are
 * the user's and silence about them is the §27 failure again — a file that exists in
 * Telegram and appears nowhere in the UI is indistinguishable from a deleted one. Not
 * merged into a similarly-named oplog record either: matching on name would let two
 * genuinely different files collapse into one, and the manifest of the survivor would
 * address the wrong documents.
 *
 * WHAT "ACCOUNTED FOR" MEANS: a `messageId` in the channel that appears in some index
 * record's `manifest.parts[].messageId`. Matched on the message id and not on the name,
 * the size, or the document id, because the message id is the durable key (§5.2) and the
 * only one of those four that cannot legitimately change or collide.
 *
 * Pure and unit-tested. No mtcute, no IndexedDB — the async halves import this.
 */

/** Which path produced an index, and why that one. */
export type RebuildRoute =
    | { route: 'oplog'; why: string; snapshotMessageId: number | null; oplogMessages: number }
    | { route: 'document-scan'; why: string };

export interface ChannelIndexFacts {
    /** The snapshot found via the pin or a scan, or null. */
    snapshot: IndexSnapshot | null;
    /** Message id the snapshot was posted as, or null when there is none. */
    snapshotMessageId: number | null;
    /** Number of oplog batch messages found after the snapshot. */
    oplogMessages: number;
}

/**
 * Decide which path to take, from what the scan found.
 *
 * Deliberately takes facts rather than a client, so the decision is testable and so the
 * reason is a string that can be printed into a transcript instead of inferred from
 * behaviour.
 */
export function chooseRoute(facts: ChannelIndexFacts): RebuildRoute {
    if (facts.snapshot || facts.oplogMessages > 0) {
        const parts: string[] = [];
        if (facts.snapshot) {
            parts.push(
                `a snapshot (${facts.snapshot.records.length} record(s), origin ${facts.snapshot.origin}` +
                (facts.snapshotMessageId !== null ? `, message ${facts.snapshotMessageId}` : '') +
                ')'
            );
        }
        if (facts.oplogMessages > 0) parts.push(`${facts.oplogMessages} oplog message(s)`);
        return {
            route: 'oplog',
            why:
                `the channel carries ${parts.join(' and ')}, which record the folder tree, renames and ` +
                `digests that a document scan cannot recover`,
            snapshotMessageId: facts.snapshotMessageId,
            oplogMessages: facts.oplogMessages,
        };
    }
    return {
        route: 'document-scan',
        why:
            'the channel carries no snapshot and no oplog message, so the only recoverable ' +
            'information is the file documents themselves — every entry will land at the root ' +
            'under the name it was uploaded with, with no digest',
    };
}

/** Every channel message id some index record claims as one of its parts. */
export function accountedMessageIds(records: readonly IndexRecord[]): Set<number> {
    const out = new Set<number>();
    for (const r of records) {
        for (const p of r.manifest?.parts ?? []) {
            if (typeof p.messageId === 'number') out.add(p.messageId);
        }
    }
    return out;
}

export interface OrphanReport {
    /** Files assembled from documents no index record accounts for. */
    orphans: RebuiltFile[];
    /** Channel documents belonging to those files, for the transcript. */
    documents: ChannelDocument[];
    /** One line per orphan, ready to print. */
    lines: string[];
}

/**
 * Documents in the channel that the oplog does not account for.
 *
 * `group` is passed in rather than imported so this module stays independent of the
 * grouping implementation and so a test can supply a trivial one.
 */
export function findOrphans(
    documents: readonly ChannelDocument[],
    records: readonly IndexRecord[],
    group: (docs: readonly ChannelDocument[]) => RebuiltFile[]
): OrphanReport {
    const accounted = accountedMessageIds(records);
    const unaccounted = documents.filter((d) => !accounted.has(d.messageId));
    if (unaccounted.length === 0) {
        return { orphans: [], documents: [], lines: [] };
    }
    const orphans = group(unaccounted);
    const lines = orphans.map(
        (f) =>
            `ORPHAN ${f.name}: ${f.size} bytes in ${f.parts.length} document(s) ` +
            `(message ${f.parts.map((p) => p.messageId).join(', ')}) — present in the channel, ` +
            `absent from the index. Adopted at the root as unverifiable` +
            (f.refusal ? `, but REFUSED: ${f.refusal}` : '')
    );
    return { orphans, documents: unaccounted, lines };
}

/**
 * What a rebuild recovers by each route, as concrete lists rather than a claim.
 *
 * Lives here, next to the rule it describes, so the two cannot drift: if the route
 * changes what it recovers, this is in the same file as the change.
 */
export const RECOVERY_BEFORE = [
    'every file document, grouped into files by the .NNNofMMM ordinal suffix',
    'the name each file was UPLOADED with',
    'the byte size, the part layout, and the coordinates needed to read it back',
    'the MIME type — declared for a single-part file, derived from the extension otherwise',
] as const;

export const RECOVERY_BEFORE_LOST = [
    'the folder tree — every file landed at the ROOT, flat',
    'every rename — a file renamed after upload came back under its original name',
    'trash state — a trashed file came back untrashed, and vice versa was unknowable',
    'the Merkle root and per-block digests — read-back verification impossible',
    'File.lastModified of the source — stamped 0',
    'the real MIME of a multi-part file — every part was posted as octet-stream',
] as const;

export const RECOVERY_AFTER = [
    'the folder tree, with nesting, exactly as it was — createFolder and move are replayed',
    'every rename — rename is an oplog entry, so the display name survives independently of the document name',
    'trash state, including which entries were trashed in the same operation, so restore returns exactly that subtree',
    'the Merkle root and per-block digests for any file uploaded after this lands, so read-back verification works',
    'the real MIME type, sourceLastModified, and the uploading/complete status, from the manifest in the oplog',
    'the same files the document scan recovered, because the manifest in each addFile op carries the same coordinates',
    'any document the oplog does not mention, adopted at the root and reported as an orphan',
] as const;

export const RECOVERY_AFTER_STILL_LOST = [
    'the Merkle root of the six files that predate the oplog — the channel never carried it, and ' +
        'seeding must not invent one. They are marked verifiable: false, permanently.',
    'anything mutated while the oplog could not be written, if the pending queue is lost before it flushes',
    'bytes for a file whose documents were deleted from the channel — the index would describe a file that cannot be read',
] as const;
