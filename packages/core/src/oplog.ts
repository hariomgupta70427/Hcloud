import type { FileManifest, UploadedPart } from './fileManifest';
import { normalizeParentId } from './parentId';

/**
 * The pure core of the Telegram-backed index (Task 2.4, §5).
 *
 * Nothing here imports mtcute, IndexedDB or the DOM. This file owns the FORMAT and the
 * REPLAY; the transport that posts messages, writes the snapshot and finds it again
 * lives beside it and is the only part that needs a client.
 *
 * 🔴 THE DECISION THIS IMPLEMENTS, 2026-09-13. The folder tree and renames are user
 * data. Before this, they lived only in IndexedDB, so the browser wipe of §27 destroyed
 * them while the bytes sat safe in Telegram — a rebuild could return six files to the
 * root under the names they were UPLOADED with, and nothing else. So `createFolder`,
 * `move`, `rename`, `trash`, `restore` and `addFile` are all first-class oplog entries,
 * and a replay reconstructs the tree rather than flattening it.
 *
 * 🔴 REPLAY IS TOTAL. No operation here throws on bad input. A rebuild is the last line
 * of defence for a user whose index is already gone; if one malformed or impossible op
 * could abort it, a single bad record would cost the whole file list. Problems are
 * collected into `ReplayResult.problems` and reported, never raised.
 */

/** Bump when the message payload shape changes. */
export const INDEX_SCHEMA_VERSION = 1;

/**
 * Self-describing marker, per §25.3.
 *
 * The oplog shares the channel with file bytes and with whatever the user forwards into
 * their own channel. A scan must tell an index message apart FROM ITS CONTENT — never
 * from position, recency or message type. Same discipline as the channel's own
 * bootstrap marker, and deliberately a different string so the two can never be
 * confused for one another.
 */
export const INDEX_MARKER_PREFIX = 'HCLOUD-INDEX';
export const OPLOG_MARKER = `${INDEX_MARKER_PREFIX}-OPLOG`;
export const SNAPSHOT_MARKER = `${INDEX_MARKER_PREFIX}-SNAPSHOT`;

/**
 * Largest JSON payload that may ride in a message's TEXT.
 *
 * Telegram caps a text message at 4096 UTF-16 code units. A snapshot, and any op
 * carrying a manifest, blows past that without trying: a 2.5 GB file's `contentBlocks`
 * alone is 2384 digests of 64 hex characters, ~150 KB. So size decides the carrier —
 * text for a small batch, a tiny document otherwise (§5.1) — and this is the threshold
 * the transport asks about. Left well under 4096 so the marker, the prose line and any
 * multi-byte filename cannot push a payload over the real limit.
 */
export const MAX_TEXT_PAYLOAD = 3000;

/**
 * Filename the snapshot document is posted under.
 *
 * 🔴 A SNAPSHOT IS A DOCUMENT IN THE SAME CHANNEL AS THE USER'S FILES, so a document
 * scan would otherwise group it as a file called `hcloud-index-snapshot.json` and list it
 * in the UI — and, worse, report it as an orphan on every rebuild because no index record
 * claims it. `isIndexDocument` is how both paths exclude it, and it tests the CAPTION
 * marker rather than this name: a user can rename a document in their own client, exactly
 * the reason the channel is never identified by its title (§17.6d). The name is a
 * convenience for a human reading the channel, never load-bearing.
 */
export const SNAPSHOT_FILENAME = 'hcloud-index-snapshot.json';

export const SNAPSHOT_MIME = 'application/json';

/**
 * Is this channel document part of the index rather than one of the user's files?
 *
 * Decided from the caption, which carries the same versioned self-describing marker as
 * every other index message (§25.3).
 */
export function isIndexDocument(doc: { caption?: string | null; fileName?: string | null }): boolean {
    const caption = doc.caption;
    if (typeof caption === 'string' && caption.startsWith(INDEX_MARKER_PREFIX)) return true;
    return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// Operations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One mutation.
 *
 * `ts` is informational — for display and for tie-breaks within a single batch. ORDER
 * COMES FROM THE CHANNEL, not from this field: messages in a channel carry monotonic
 * ids, and a clock that is wrong or skewed between devices must not be able to reorder
 * a replay. `replay` consumes an already-ordered array and says so.
 *
 * `opId` is the DEDUPE KEY. A message already posted cannot be unposted, so replay has to
 * tolerate a duplicate rather than prevent one — see `replay`. Optional because messages
 * written before this field existed do not carry one, and they must still replay; those
 * fall back to a composite key, which is exactly as good as the fields in it.
 */
export interface OpBase {
    /** Stable identity for this single mutation. Absent on pre-2026-09-15 messages. */
    opId?: string;
}

export type IndexOp = OpBase &
    (
        | { op: 'createFolder'; ts: string; id: string; name: string; parentId: string | null }
        | { op: 'addFile'; ts: string; id: string; parentId: string | null; manifest: SerializedManifest }
        | { op: 'rename'; ts: string; id: string; name: string }
        | { op: 'move'; ts: string; id: string; parentId: string | null }
        | { op: 'trash'; ts: string; id: string }
        | { op: 'restore'; ts: string; id: string }
        /** Removes the RECORD and its bytes: purge deletes the posted part documents from the channel first (§16, `deleteFileDocuments`). */
        | { op: 'purge'; ts: string; id: string }
    );

export type IndexOpKind = IndexOp['op'];

/**
 * The key replay dedupes on.
 *
 * Prefers `opId`. Falls back to `op|id|ts`, which is stable for every op type here because
 * `ts` is the timestamp of the UNDERLYING MUTATION rather than of the flush — the two
 * duplicate move messages on 2026-09-15 carried the same inner `ts`, which is precisely why
 * that pair is deduplicable.
 */
export function opKey(op: IndexOp): string {
    return op.opId ? `id:${op.opId}` : `k:${op.op}|${op.id}|${op.ts}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Records
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A manifest as it travels through JSON.
 *
 * Identical to `FileManifest` except that each part's `sentBitmap` is base64 rather than
 * a `Uint8Array`: IndexedDB clones a typed array natively, JSON does not, and
 * `JSON.stringify(new Uint8Array([1,2]))` silently produces `{"0":1,"1":2}` — an object
 * that reads back as a bitmap of length 0 and would make a resumed upload re-send every
 * part it had already acknowledged.
 */
export type SerializedManifest = Omit<FileManifest, 'parts'> & {
    parts: Array<Omit<UploadedPart, 'sentBitmap'> & { sentBitmap: string }>;
};

/**
 * One entry in the index, as the channel carries it.
 *
 * 🔴 `verifiable` IS NOT DERIVED AT DISPLAY TIME, IT IS STORED. The six files recovered
 * in §27.4 were rebuilt from channel documents, which carry no digest, so their
 * `contentRoot` is empty and always will be. An entry with no root must be marked
 * unverifiable in the index and must say so wherever integrity is claimed — omitting the
 * field, or leaving an empty string to be interpreted later, is the shape that lets
 * "no digest" read as "verified" to the next piece of code that looks.
 */
export interface IndexRecord {
    id: string;
    name: string;
    parentId: string | null;
    kind: 'file' | 'folder';
    createdAt: string;
    updatedAt: string;
    trashedAt: string | null;
    /** Files only. The manifest is carried so a wiped device can OPEN the file, not just list it. */
    manifest: SerializedManifest | null;
    /**
     * False when there is no Merkle root to compare a read-back against.
     *
     * True says a digest exists. It does NOT say the file has been verified.
     */
    verifiable: boolean;
}

/** The compacted whole index, written as one document and pointed at by the pin. */
export interface IndexSnapshot {
    v: number;
    kind: 'snapshot';
    /** When this snapshot was written. */
    ts: string;
    /**
     * The last oplog message folded into this snapshot, or 0.
     *
     * Recovery reads the snapshot then replays every INDEX message with a higher id. It
     * is recorded rather than assumed equal to the snapshot's own message id, because
     * the snapshot is posted AFTER the ops it contains and a concurrent write could land
     * between the two.
     */
    throughMessageId: number;
    records: IndexRecord[];
    /**
     * How this snapshot's contents came to exist, stated in the record itself.
     *
     * 'seed' marks the one-time write that makes today's device state durable. Its
     * entries predate the oplog, so a reader must not take their presence as evidence
     * that the ops which would have created them were ever recorded.
     */
    origin: 'seed' | 'compaction';
}

/** A batch of ops, as one message. */
export interface OplogBatch {
    v: number;
    kind: 'oplog';
    ts: string;
    ops: IndexOp[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Manifest serialisation
// ─────────────────────────────────────────────────────────────────────────────

function toBase64(bytes: Uint8Array): string {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
}

function fromBase64(text: string): Uint8Array {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
}

export function serializeManifest(m: FileManifest): SerializedManifest {
    return { ...m, parts: m.parts.map((p) => ({ ...p, sentBitmap: toBase64(p.sentBitmap) })) };
}

export function deserializeManifest(m: SerializedManifest): FileManifest {
    return {
        ...m,
        parts: m.parts.map((p) => ({
            ...p,
            sentBitmap: typeof p.sentBitmap === 'string' ? fromBase64(p.sentBitmap) : new Uint8Array(0),
        })),
    } as FileManifest;
}

/**
 * Whether a manifest carries a digest a read-back could be compared against.
 *
 * One function so the rule cannot drift between the writer and the reader.
 */
export function isVerifiable(m: { contentRoot?: string } | null | undefined): boolean {
    return typeof m?.contentRoot === 'string' && m.contentRoot.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Message encoding
// ─────────────────────────────────────────────────────────────────────────────

function markerLines(marker: string): string {
    return (
        `${marker} v${INDEX_SCHEMA_VERSION}\n` +
        `This message is part of your HCloud file index. Deleting it loses folder names and renames.\n`
    );
}

/** Encode a batch of ops as message text. */
export function encodeOplogMessage(ops: IndexOp[], ts: string = new Date().toISOString()): string {
    const body: OplogBatch = { v: INDEX_SCHEMA_VERSION, kind: 'oplog', ts, ops };
    return markerLines(OPLOG_MARKER) + JSON.stringify(body);
}

/** Encode a snapshot. Always a document — see MAX_TEXT_PAYLOAD. */
export function encodeSnapshotDocument(snapshot: IndexSnapshot): string {
    return JSON.stringify(snapshot);
}

/** The text of the message that ANNOUNCES a snapshot document, so a scan can find it. */
export function encodeSnapshotCaption(snapshot: Pick<IndexSnapshot, 'ts' | 'throughMessageId' | 'origin'>): string {
    return (
        markerLines(SNAPSHOT_MARKER) +
        JSON.stringify({
            v: INDEX_SCHEMA_VERSION,
            kind: 'snapshot-pointer',
            ts: snapshot.ts,
            throughMessageId: snapshot.throughMessageId,
            origin: snapshot.origin,
        })
    );
}

/**
 * The caption on an oplog posted as a DOCUMENT.
 *
 * 🔴 A FIXED-SIZE POINTER, AND THE SIZE IS THE WHOLE POINT. The previous caption was the
 * same batch of ops with every manifest replaced by `null`, then `.slice(0, 3000)`. Two
 * defects followed from that, both measured against the owner's real channel on 2026-09-18:
 *
 *   1. It is what a person reads in their Telegram client. For a 3.36 GB upload the caption
 *      said `"manifest":null`, which looks exactly like the record being empty — the full
 *      manifest was in the document BODY, but nothing said so.
 *   2. A stripped `addFile` op is still ~170 characters, so **17 ops overflowed 3000 and the
 *      caption was truncated into invalid JSON**. `parseIndexMessage` then returned `none`,
 *      the document never entered the found set, and its body was never downloaded — every
 *      op in that batch silently lost. `MAX_BATCH_OPS` is 20, so one multi-select move could
 *      reach it.
 *
 * This caption carries a COUNT and nothing else. It cannot grow with the batch, it cannot be
 * truncated, and it cannot be mistaken for the ops themselves — `kind` is `oplog-document`,
 * which the reader resolves by downloading the body and by no other route.
 */
export function encodeOplogPointerCaption(opCount: number, ts: string): string {
    return (
        markerLines(OPLOG_MARKER) +
        `The ${opCount} change(s) this message records are inside the attached file, not in this text.\n` +
        JSON.stringify({ v: INDEX_SCHEMA_VERSION, kind: 'oplog-document', ops: opCount, ts })
    );
}

export type ParsedIndexMessage =
    | { kind: 'oplog'; batch: OplogBatch }
    /** An oplog whose ops live in the attached document, never in this text. */
    | { kind: 'oplog-document'; ops: number; ts: string }
    | { kind: 'snapshot'; ts: string; throughMessageId: number; origin: 'seed' | 'compaction' }
    | { kind: 'none'; why: string };

/**
 * Classify a message from its text alone (§25.3).
 *
 * Returns `none` rather than throwing for anything unrecognised, because the channel is
 * full of messages this code did not write and never will: file documents, the channel
 * marker, and whatever the user posts. "Not ours" is the common case, not an error.
 *
 * The JSON is taken from the last line that parses, so prose can be added to the marker
 * block later without breaking a client that already shipped.
 */
export function parseIndexMessage(text: string | null | undefined): ParsedIndexMessage {
    if (!text) return { kind: 'none', why: 'no text' };
    const isOplog = text.startsWith(OPLOG_MARKER);
    const isSnapshot = text.startsWith(SNAPSHOT_MARKER);
    if (!isOplog && !isSnapshot) return { kind: 'none', why: 'no HCloud index marker' };

    for (const line of text.split('\n').reverse()) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        let parsed: unknown;
        try {
            parsed = JSON.parse(trimmed);
        } catch {
            continue;
        }
        const body = parsed as Partial<OplogBatch> & Partial<IndexSnapshot> & { kind?: string };
        if (typeof body?.v !== 'number') continue;
        if (isOplog && body.kind === 'oplog-document') {
            return { kind: 'oplog-document', ops: Number(body.ops ?? 0), ts: String(body.ts ?? '') };
        }
        if (isOplog && body.kind === 'oplog' && Array.isArray(body.ops)) {
            return {
                kind: 'oplog',
                batch: { v: body.v, kind: 'oplog', ts: String(body.ts ?? ''), ops: body.ops as IndexOp[] },
            };
        }
        if (isSnapshot && body.kind === 'snapshot-pointer') {
            return {
                kind: 'snapshot',
                ts: String(body.ts ?? ''),
                throughMessageId: Number(body.throughMessageId ?? 0),
                origin: body.origin === 'seed' ? 'seed' : 'compaction',
            };
        }
    }
    return { kind: 'none', why: 'marker present but no readable payload' };
}

/** Parse a snapshot document's bytes. Returns null rather than throwing on junk. */
export function parseSnapshotDocument(text: string): IndexSnapshot | null {
    try {
        const parsed = JSON.parse(text) as IndexSnapshot;
        if (parsed?.kind !== 'snapshot' || !Array.isArray(parsed.records)) return null;
        return parsed;
    } catch {
        return null;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Replay
// ─────────────────────────────────────────────────────────────────────────────

export interface ReplayResult {
    records: IndexRecord[];
    /** Ops that could not be applied, each with why. Reported, never thrown. */
    problems: string[];
    applied: number;
    /** Ops deliberately NOT applied as duplicates. Reported, never silent. */
    skipped: number;
}

function subtreeOf(byId: Map<string, IndexRecord>, id: string): string[] {
    const children = new Map<string | null, string[]>();
    for (const r of byId.values()) {
        const key = normalizeParentId(r.parentId);
        const list = children.get(key) ?? [];
        list.push(r.id);
        children.set(key, list);
    }
    const out: string[] = [];
    const seen = new Set<string>();
    const walk = (node: string) => {
        if (seen.has(node)) return;
        seen.add(node);
        out.push(node);
        for (const child of children.get(node) ?? []) walk(child);
    };
    walk(id);
    return out;
}

/**
 * Apply ops in order on top of a snapshot.
 *
 * `ops` MUST already be in channel order (ascending message id, and within a batch, array
 * order). Ordering is the transport's job because only it can see message ids; doing it
 * here from `ts` would let a skewed device clock reorder someone's folder tree.
 *
 * The semantics match `LocalFileIndex` exactly — recursive trash stamping one shared
 * `trashedAt`, restore limited to that same stamp, restore-to-root when the old parent is
 * still trashed, and a move that would create a cycle refused. They are duplicated
 * deliberately rather than shared: this half must stay free of IndexedDB, and a
 * divergence between the two is exactly what the round-trip test asserts against.
 */
export function replay(snapshot: IndexSnapshot | null, ops: readonly IndexOp[]): ReplayResult {
    const byId = new Map<string, IndexRecord>();
    for (const r of snapshot?.records ?? []) {
        byId.set(r.id, { ...r, parentId: normalizeParentId(r.parentId) });
    }
    const problems: string[] = [];
    let applied = 0;
    let skipped = 0;

    /**
     * 🔴 DUPLICATES ARE SKIPPED, NOT RE-APPLIED.
     *
     * On 2026-09-15 the flush posted one move twice (see `claimOps`). Duplication cannot be
     * prevented for messages already in the channel, so replay has to tolerate it — and for
     * most op types that is free:
     *
     *   • `move`, `rename` — assigning a field again lands on the same value.
     *   • `addFile` — idempotent on the manifest id.
     *   • `createFolder` — the folder already exists; the guard below returns silently.
     *
     * `trash` and `restore` are NOT free, and the danger is ORDER, not repetition. Both are
     * no-ops when the entry is already in the target state, and they share the `trashedAt`
     * stamp so that restore returns exactly one operation's subtree. A duplicate of an OLD
     * trash, replayed AFTER a newer restore, calls `restore` first (clearing `trashedAt`) and
     * then `trash` again — which now finds `trashedAt === null` and re-trashes the whole
     * subtree, undoing the user's restore. A duplicate is harmless only while it is adjacent
     * to its twin; the same message re-read after a later opposite op is not.
     *
     * So the dedupe runs BEFORE the switch, on `opKey`, and a repeat is counted rather than
     * applied. `skipped` is reported, because a silently-dropped op and a deliberately
     * deduped one look identical in a transcript and only one of them is fine.
     */
    const seen = new Set<string>();

    for (const op of ops) {
        const key = opKey(op);
        if (seen.has(key)) {
            skipped++;
            continue;
        }
        seen.add(key);

        const required = byId.get((op as { id?: string }).id ?? '');
        switch (op.op) {
            case 'createFolder': {
                if (byId.has(op.id)) {
                    // Benign, and silent on purpose: a legitimate re-add (a duplicate of a
                    // legitimately repeated op, or an id reminted by a re-seed) is not a
                    // problem worth reporting. It used to push a line here, which would now
                    // mean a false alarm on every replay of a seeded snapshot.
                    skipped++;
                    continue;
                }
                byId.set(op.id, {
                    id: op.id,
                    name: op.name,
                    parentId: normalizeParentId(op.parentId),
                    kind: 'folder',
                    createdAt: op.ts,
                    updatedAt: op.ts,
                    trashedAt: null,
                    manifest: null,
                    verifiable: false,
                });
                break;
            }
            case 'addFile': {
                // Idempotent on the id, like `putFile`: the manifest is rewritten during
                // an upload and again on resume, so the same file legitimately appears
                // more than once and the LAST one is the most complete.
                const existing = byId.get(op.id);
                byId.set(op.id, {
                    id: op.id,
                    name: op.manifest?.name ?? existing?.name ?? op.id,
                    parentId: existing ? existing.parentId : normalizeParentId(op.parentId),
                    kind: 'file',
                    createdAt: existing?.createdAt ?? op.ts,
                    updatedAt: op.ts,
                    trashedAt: existing?.trashedAt ?? null,
                    manifest: op.manifest ?? null,
                    verifiable: isVerifiable(op.manifest),
                });
                break;
            }
            case 'rename': {
                if (!required) {
                    problems.push(`rename ${op.id}: no such entry — ignored`);
                    continue;
                }
                byId.set(op.id, { ...required, name: op.name, updatedAt: op.ts });
                break;
            }
            case 'move': {
                if (!required) {
                    problems.push(`move ${op.id}: no such entry — ignored`);
                    continue;
                }
                const target = normalizeParentId(op.parentId);
                if (target === op.id) {
                    problems.push(`move ${op.id}: into itself — refused`);
                    continue;
                }
                if (target !== null) {
                    const dest = byId.get(target);
                    if (!dest) {
                        problems.push(`move ${op.id}: target ${target} does not exist — refused`);
                        continue;
                    }
                    if (dest.kind !== 'folder') {
                        problems.push(`move ${op.id}: target ${target} is a file — refused`);
                        continue;
                    }
                    // A move into a descendant detaches both from the root; nothing would
                    // ever list them again.
                    let cursor: string | null = target;
                    const seen = new Set<string>();
                    let cyclic = false;
                    while (cursor !== null) {
                        if (cursor === op.id) {
                            cyclic = true;
                            break;
                        }
                        if (seen.has(cursor)) break;
                        seen.add(cursor);
                        cursor = normalizeParentId(byId.get(cursor)?.parentId ?? null);
                    }
                    if (cyclic) {
                        problems.push(`move ${op.id}: into its own descendant — refused`);
                        continue;
                    }
                }
                byId.set(op.id, { ...required, parentId: target, updatedAt: op.ts });
                break;
            }
            case 'trash': {
                if (!required) {
                    problems.push(`trash ${op.id}: no such entry — ignored`);
                    continue;
                }
                if (required.trashedAt !== null) continue;
                for (const target of subtreeOf(byId, op.id)) {
                    const row = byId.get(target);
                    if (!row || row.trashedAt !== null) continue;
                    byId.set(target, { ...row, trashedAt: op.ts, updatedAt: op.ts });
                }
                break;
            }
            case 'restore': {
                if (!required) {
                    problems.push(`restore ${op.id}: no such entry — ignored`);
                    continue;
                }
                const stamp = required.trashedAt;
                if (stamp === null) continue;
                for (const target of subtreeOf(byId, op.id)) {
                    const row = byId.get(target);
                    if (!row || row.trashedAt !== stamp) continue;
                    byId.set(target, { ...row, trashedAt: null, updatedAt: op.ts });
                }
                const parent = normalizeParentId(required.parentId);
                if (parent !== null) {
                    const p = byId.get(parent);
                    if (!p || p.trashedAt !== null) {
                        const row = byId.get(op.id)!;
                        byId.set(op.id, { ...row, parentId: null, updatedAt: op.ts });
                    }
                }
                break;
            }
            case 'purge': {
                if (!required) {
                    problems.push(`purge ${op.id}: no such entry — ignored`);
                    continue;
                }
                for (const target of subtreeOf(byId, op.id)) byId.delete(target);
                break;
            }
            default: {
                // A record written by a NEWER client. Skipped and reported rather than
                // treated as corruption: forward compatibility is why `v` exists.
                problems.push(`unknown op "${(op as { op?: string }).op}" — skipped`);
                continue;
            }
        }
        applied++;
    }

    return { records: [...byId.values()], problems, applied, skipped };
}

/** Build a snapshot from replayed state. */
export function buildSnapshot(
    records: IndexRecord[],
    throughMessageId: number,
    origin: 'seed' | 'compaction',
    ts: string = new Date().toISOString()
): IndexSnapshot {
    return {
        v: INDEX_SCHEMA_VERSION,
        kind: 'snapshot',
        ts,
        throughMessageId,
        origin,
        // Recomputed rather than trusted: a record that reached here with `verifiable`
        // true and no root would launder "no digest" into "verified" on every future
        // read of this snapshot.
        records: records.map((r) => ({ ...r, verifiable: isVerifiable(r.manifest) })),
    };
}

/** How many entries in a snapshot have no digest — the honest headline for the UI. */
export function countUnverifiable(snapshot: IndexSnapshot): number {
    return snapshot.records.filter((r) => r.kind === 'file' && !r.verifiable).length;
}

/**
 * Can this record's file actually be opened from Telegram alone?
 *
 * 🔴 THE QUESTION A FILE LIST CANNOT ANSWER BY EXISTING. An entry that survives a rebuild
 * but has no part coordinates is worse than a missing entry: it is listed, it looks fine,
 * and it fails only when someone clicks it. Both halves are checked, because they fail
 * separately — a null manifest comes from a record written without one, and a null
 * `messageId` comes from a manifest captured before its parts were posted (the early
 * `addFile` an upload writes so the file appears immediately).
 *
 * A folder is always openable; it has nothing to open.
 */
export function canOpenFromTelegram(record: Pick<IndexRecord, 'kind' | 'manifest'>): boolean {
    if (record.kind !== 'file') return true;
    const parts = record.manifest?.parts;
    if (!parts || parts.length === 0) return false;
    return parts.every((p) => typeof p.messageId === 'number' && p.messageId > 0);
}

/** Files that exist after a replay but could not be opened. Plain count, no judgement. */
export function countUnopenable(records: readonly IndexRecord[]): number {
    return records.filter((r) => !canOpenFromTelegram(r)).length;
}

/**
 * The sentence the re-read line ends with.
 *
 * Written here rather than in the page so the wording is one string with one test, and so
 * it says the same thing in the lab transcript and in the UI.
 */
export function openableSentence(unopenable: number, files: number): string {
    if (files === 0) return 'no files yet';
    return unopenable === 0
        ? 'every file can be opened from Telegram alone'
        : `${unopenable} file(s) cannot be opened from Telegram alone`;
}
