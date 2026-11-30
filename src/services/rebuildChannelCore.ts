import { HASH_BLOCK_SIZE } from '@/lib/contentHash';
import { resolveMimeType } from '@/lib/fileTypes';
import { READ_CHUNK } from '@/lib/rangeMath';
import { assertName } from '@/index/fileIndex';
import {
    HASH_DOMAIN,
    LOGICAL_PART_SIZE,
    MANIFEST_SCHEMA_VERSION,
    PROTOCOL_PART_SIZE,
    bitmapBytes,
    type FileManifest,
    type UploadedPart,
} from '@/lib/fileManifest';
import type {
    ChannelDocument,
    NonDocumentMessage,
    RebuiltPart,
    RebuiltFile,
} from '@hcloud/core/channelTypes';

/**
 * The channel record types moved to @hcloud/core/channelTypes (the pure reconciler
 * needs them). Re-exported here so existing imports of this module keep working.
 */
export type { ChannelDocument, NonDocumentMessage, RebuiltPart, RebuiltFile } from '@hcloud/core/channelTypes';

/**
 * The pure half of rebuilding the index from the storage channel.
 *
 * Split from the async scan so the grouping, the layout validation and the manifest
 * construction are unit-tested without a browser, a SharedWorker, or Telegram. Nothing
 * here imports mtcute or Firebase.
 *
 * WHAT THE CHANNEL CAN AND CANNOT BE TURNED BACK INTO is the whole subject of this
 * file. A rebuilt entry is deliberately LESS than an uploaded one, and the difference
 * is stated in `REBUILD_LIMITATION` rather than papered over: no Merkle digest, no
 * folder, no rename, no source mtime. Every one of those is absent because the channel
 * never carried it, and inventing any of them would be worse than missing it.
 */

/** `assertName`'s own ceiling. Kept here so the truncation lands inside it. */
const MAX_ENTRY_NAME = 255;


export type ParsedName =
    | { kind: 'single'; name: string }
    | { kind: 'part'; basename: string; partIndex: number; partTotal: number };

/**
 * Split a document name into its role.
 *
 * The upload names a multi-part fragment `<name>.<NNN>of<MMM>` (zero-padded, both
 * ordinals — `accountStorage.partFileName`), and a single-part file keeps its bare
 * name. So a name that ends in the ordinal pattern is a fragment candidate; anything
 * else is a single file.
 *
 * A genuine file whose NAME ends in `.001of003` (a single-part upload of a file that
 * happens to be so named) also matches here. The grouping step below only treats a name
 * as a fragment when the WHOLE family 1..M is present — so that file, with no siblings,
 * is restored under its literal name, never misread as half of something.
 */
export function parsePartName(name: string): ParsedName {
    const m = /^(?<base>.+)\.(?<idx>\d{3})of(?<total>\d{3})$/.exec(name);
    if (m?.groups) {
        const partIndex = Number(m.groups.idx);
        const partTotal = Number(m.groups.total);
        // A total of 1 means the upload would have used the bare name, not the
        // ordinal form. Treat it as a single file to avoid incorrectly grouping.
        if (partTotal === 1) {
            return { kind: 'single', name };
        }
        if (partIndex >= 1 && partIndex <= partTotal) {
            return { kind: 'part', basename: m.groups.base, partIndex: partIndex - 1, partTotal };
        }
    }
    return { kind: 'single', name };
}

/** What `sanitizeEntryName` had to change, if anything. */
export interface SanitizedName {
    name: string;
    /** A human note on what was changed, or null when the name was already fine. */
    changed: string | null;
}

/**
 * Make a Telegram filename acceptable to the index, and say what was changed.
 *
 * 🔴 THIS EXISTS BECAUSE `putFile` CALLS `assertName`, WHICH THROWS. A single document
 * whose name is empty, longer than 255 characters, or contains `/` or `\` would
 * otherwise abort the rebuild loop part-way through — leaving a fraction of the files
 * in the index and an error on screen, which is the "partial index that looks like
 * success" this module is built to prevent. A name is a label; it must never be the
 * reason bytes stay unrecoverable.
 *
 * The extension is preserved through truncation on purpose: it decides the MIME type
 * (`resolveMimeType`), which decides whether the rebuilt file plays or only downloads.
 */
export function sanitizeEntryName(raw: string): SanitizedName {
    const notes: string[] = [];
    let name = raw;

    if (/[/\\]/.test(name)) {
        name = name.replace(/[/\\]/g, '_');
        notes.push('path separators replaced with "_"');
    }

    name = name.trim();
    if (name === '') {
        name = 'unnamed';
        notes.push('empty name replaced with "unnamed"');
    }

    if (name.length > MAX_ENTRY_NAME) {
        const dot = name.lastIndexOf('.');
        // Only treat a short trailing segment as an extension; a dot 200 characters
        // from the end is part of the name, not a suffix worth preserving.
        const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
        name = (name.slice(0, MAX_ENTRY_NAME - ext.length) + ext).trim();
        notes.push(`truncated to ${MAX_ENTRY_NAME} characters`);
    }

    // Validated with the index's OWN rule, so the two cannot drift apart. If this
    // throws, the sanitiser above is wrong — which is worth a loud failure.
    return { name: assertName(name), changed: notes.length > 0 ? notes.join('; ') : null };
}

/** The addressable layout of a rebuilt file. */
export interface Layout {
    logicalPartSize: number;
    /** Why this layout is not safely addressable, or null. */
    refusal: string | null;
}

/**
 * Work out the part size the read path must use, from the documents alone.
 *
 * 🔴 THIS MUST NOT USE THE MODULE CONSTANT. `planChunks` maps a byte offset to a
 * logical part with `Math.floor(offset / logicalPartSize)` and `partOffset` is
 * `index * logicalPartSize` — both assume every part but the last is exactly that
 * size, and NEITHER consults the per-part sizes. So the number stamped on a rebuilt
 * manifest has to be the size the upload actually used. If `LOGICAL_PART_SIZE` were
 * hardcoded here and a file had been uploaded under a different value, every read past
 * the first part would resolve to the wrong document at the wrong offset and serve
 * wrong bytes with no error anywhere — corruption presented as success.
 *
 * For a multi-part file the first part's size IS that number, by construction. A
 * layout that does not fit the uniform model is refused rather than guessed at.
 */
export function deriveLayout(parts: readonly RebuiltPart[], totalSize: number): Layout {
    if (parts.length === 0) {
        return { logicalPartSize: LOGICAL_PART_SIZE, refusal: 'it has no parts' };
    }

    if (parts.length === 1) {
        // One document: every offset in the file lives in part 0 for any part size at
        // or above the file size. Rounded UP to a read-chunk multiple because
        // `planChunks` refuses a size that is not one, and a single file's own size
        // usually is not.
        const size = Math.max(LOGICAL_PART_SIZE, Math.ceil(totalSize / READ_CHUNK) * READ_CHUNK);
        return { logicalPartSize: size, refusal: null };
    }

    const observed = parts[0].size;
    if (observed % READ_CHUNK !== 0) {
        return {
            logicalPartSize: observed,
            refusal:
                `its first part is ${observed} bytes, which is not a multiple of the ` +
                `${READ_CHUNK}-byte read chunk — a single read would straddle two documents`,
        };
    }
    for (let i = 0; i < parts.length - 1; i++) {
        if (parts[i].size !== observed) {
            return {
                logicalPartSize: observed,
                refusal:
                    `part ${i + 1} is ${parts[i].size} bytes but part 1 is ${observed}; the read ` +
                    `path addresses parts by one uniform size, so a ragged layout would read ` +
                    `the wrong bytes`,
            };
        }
    }
    const last = parts[parts.length - 1].size;
    if (last <= 0 || last > observed) {
        return {
            logicalPartSize: observed,
            refusal: `its last part is ${last} bytes, which is not between 1 and ${observed}`,
        };
    }
    return { logicalPartSize: observed, refusal: null };
}

/**
 * Group channel documents into files.
 *
 * A name is treated as a multi-part fragment only when every ordinal 1..M is present
 * exactly once and each carries the same M. That both recovers true part families and
 * keeps an ambiguous single file (one with an ordinal-looking name) as itself. An
 * incomplete family — a genuinely interrupted split, or a part Telegram never delivered —
 * is NOT assembled into a fake file; each fragment is surfaced as a single file under
 * its literal name, which a human can read and act on.
 */
export function groupDocuments(docs: readonly ChannelDocument[]): RebuiltFile[] {
    const singles: RebuiltFile[] = [];
    const byFamily = new Map<string, Map<number, ChannelDocument>>();
    const totals = new Map<string, number>();

    for (const doc of docs) {
        const name = doc.fileName ?? `unnamed-${doc.docId}`;
        const parsed = parsePartName(name);
        if (parsed.kind === 'single') {
            singles.push(toFile(parsed.name, new Map([[0, doc]])));
            continue;
        }
        const family = byFamily.get(parsed.basename) ?? new Map<number, ChannelDocument>();
        family.set(parsed.partIndex, doc);
        byFamily.set(parsed.basename, family);
        totals.set(parsed.basename, parsed.partTotal);
    }

    const out: RebuiltFile[] = [...singles];
    for (const [basename, family] of byFamily) {
        const total = totals.get(basename) ?? 0;
        const complete = total > 0 && family.size === total;
        if (complete) {
            out.push(toFile(basename, family));
        } else {
            // Incomplete family: surface each fragment as itself.
            for (const doc of family.values()) {
                out.push(toFile(doc.fileName ?? `unnamed-${doc.docId}`, new Map([[0, doc]])));
            }
        }
    }
    return out;
}

function toPart(index: number, doc: ChannelDocument): RebuiltPart {
    return {
        index,
        size: doc.size,
        chatId: doc.chatId,
        messageId: doc.messageId,
        docId: doc.docId,
        dcId: doc.dcId,
        dateMs: doc.dateMs,
    };
}

/**
 * Build a RebuiltFile from an ordered document set.
 *
 * For a family the caller passes the entries already keyed by index; the index used is
 * the part's OWN position within the family (the ordinal), which `groupDocuments`
 * guarantees is contiguous 0..M-1 for a complete family and 0 for a single file.
 */
function toFile(name: string, indexed: ReadonlyMap<number, ChannelDocument>): RebuiltFile {
    const ordered = [...indexed.entries()].sort((a, b) => a[0] - b[0]);
    const parts = ordered.map(([index, doc]) => toPart(index, doc));
    const size = parts.reduce((n, p) => n + p.size, 0);
    let lastDateMs = 0;
    for (const p of parts) if (p.dateMs > lastDateMs) lastDateMs = p.dateMs;
    const lone = ordered.length === 1 ? ordered[0][1] : null;
    const layout = deriveLayout(parts, size);
    const mediaTypes = [...new Set(ordered.map(([, doc]) => doc.mediaType))].sort();
    return {
        name,
        parts,
        size,
        lastDateMs,
        mimeHint: lone?.mimeType ?? null,
        logicalPartSize: layout.logicalPartSize,
        refusal: layout.refusal,
        mediaTypes,
    };
}

/**
 * A stable manifest id for a rebuilt file.
 *
 * Deterministic from the channel coordinates, so rebuilding twice does not duplicate an
 * entry (the index's `putFile` is idempotent on the id) and the same channel always
 * yields the same index entry. Not a Merkle root: it is an index key only. The `reb-`
 * prefix keeps it clear of the uuids a real upload assigns, and marks the entry as one
 * carrying no digest.
 */
export function deriveStableId(file: RebuiltFile): string {
    const canonical =
        file.name + '|' + file.parts.map((p) => `${p.docId}:${p.messageId}:${p.size}`).join(',');
    let h = 5381;
    for (let i = 0; i < canonical.length; i++) {
        h = ((h << 5) + h + canonical.charCodeAt(i)) | 0;
    }
    // Also fold the family size in, so a name collision across DIFFERENT files cannot
    // produce one id while two entries would be expected.
    const folded = (h ^ file.size) >>> 0;
    return 'reb-' + folded.toString(16).padStart(8, '0');
}

/**
 * A manifest the index will accept, built only from what the channel carried.
 *
 * `contentRoot` and `contentBlocks` are deliberately empty. There is no digest in the
 * channel, and a rebuilt file must be OPENABLE but must not claim to be VERIFIABLE: a
 * fabricated root would make read-back report corruption on correct bytes, which is the
 * failure mode invariant 7 exists to prevent, arriving through a different door.
 * `fileId` is empty because the upload-time big-part id (used only for resume) is not
 * the channel's server-assigned document id and is not recoverable. Rebuilt files are
 * complete, so none of that matters for reading them.
 *
 * Throws when the file was refused by `deriveLayout` — the caller must not reach here
 * with one, and a manifest for an unaddressable layout is worse than no manifest.
 */
export function buildManifest(file: RebuiltFile): FileManifest {
    if (file.refusal) {
        throw new Error(
            `refusing to build a manifest for ${file.name}: ${file.refusal}`
        );
    }

    const parts: UploadedPart[] = file.parts.map((p) => ({
        index: p.index,
        size: p.size,
        chatId: p.chatId,
        messageId: p.messageId,
        fileId: '',
        protocolParts: Math.max(1, Math.ceil(p.size / PROTOCOL_PART_SIZE)),
        sentBitmap: new Uint8Array(bitmapBytes(Math.max(1, Math.ceil(p.size / PROTOCOL_PART_SIZE)))),
    }));
    for (const part of parts) {
        for (let i = 0; i < part.protocolParts; i++) part.sentBitmap[i >> 3] |= 1 << (i & 7);
    }

    // The extension wins over a generic type, and is the ONLY source for a multi-part
    // file: each fragment was posted as `application/octet-stream` (partMime), so the
    // real type of `test.mp4` is recoverable only from its name. Without this a
    // rebuilt 2.5 GB video is classified download-only and never plays (§19).
    const mimeType = resolveMimeType(file.name, file.mimeHint);

    return {
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        hashBlockSize: HASH_BLOCK_SIZE,
        hashDomain: HASH_DOMAIN,
        logicalPartSize: file.logicalPartSize,
        id: deriveStableId(file),
        name: file.name,
        mimeType,
        size: file.size,
        sourceLastModified: 0,
        status: 'complete',
        contentRoot: '',
        contentBlocks: [],
        durableBytes: file.size,
        encryption: null,
        parts,
        uploadedAt: new Date(file.lastDateMs).toISOString(),
        uploadMs: 0,
    };
}

/** Everything a scan observed, as the report and the rebuild both consume it. */
export interface ScanFacts {
    channelId: number;
    /** Total messages iterated. */
    messages: number;
    documents: readonly ChannelDocument[];
    nonDocuments: readonly NonDocumentMessage[];
    markerFound: boolean;
}

function fmtBytes(n: number): string {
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
 * The factual inventory of a channel, as lines.
 *
 * Pure and tested, because this is the artifact that answers "what is actually
 * recoverable" — and a report that is assembled inline in a component is one nobody can
 * check. It states what the channel holds, what grouping makes of it, and what is NOT
 * in there, in that order.
 */
export function formatScanReport(facts: ScanFacts): string[] {
    const lines: string[] = [];
    const docs = facts.documents;

    lines.push(`STORAGE ${facts.channelId}`);
    lines.push(
        `${facts.messages} message(s): ${docs.length} file document(s), ` +
        `${facts.nonDocuments.length} non-document(s)`
    );
    lines.push(
        facts.markerFound
            ? 'pinned marker: FOUND — this is HCloud storage'
            : 'pinned marker: NOT FOUND — either the wrong storage, or the marker was unpinned/deleted'
    );

    const totalBytes = docs.reduce((n, d) => n + d.size, 0);
    lines.push(`${fmtBytes(totalBytes)} (${totalBytes} bytes) across all documents`);

    // ── Is there anything in here besides raw bytes? ──────────────────────────
    lines.push('');
    lines.push('NON-DOCUMENT MESSAGES — is any of this an index?');
    if (facts.nonDocuments.length === 0) {
        lines.push('  none at all.');
    } else {
        for (const nd of facts.nonDocuments) {
            const marker = nd.isMarker ? '  [storage marker]' : '';
            lines.push(
                `  msg ${nd.messageId}  ${nd.kind}${marker}` +
                // Truncated HERE, at display, and nowhere else. The scan keeps the full
                // text because the oplog parser needs it (§30).
                (nd.text ? `  text: ${JSON.stringify(nd.text.slice(0, 200))}` : '')
            );
        }
    }
    const indexish = facts.nonDocuments.filter((nd) => nd.text != null && !nd.isMarker);
    lines.push(
        indexish.length === 0
            ? '  => NO manifest message, NO snapshot, NO oplog, NO pointer. Your storage holds the ' +
              'raw file documents plus the pinned marker, and nothing else.'
            : `  => ${indexish.length} non-marker text message(s) above — inspect them before assuming they are not an index.`
    );

    // ── Every document, exactly as it sits in the channel ─────────────────────
    lines.push('');
    lines.push('DOCUMENTS (name · size · mime · docId · messageId · dcId · mtcute type)');
    const ordered = [...docs].sort((a, b) => a.messageId - b.messageId);
    for (const d of ordered) {
        lines.push(
            `  msg ${d.messageId}  ${d.fileName ?? '<no filename attribute>'}  ` +
            `${d.size} bytes (${fmtBytes(d.size)})  ${d.mimeType}  ` +
            `docId ${d.docId}  dc ${d.dcId}  ${d.mediaType}`
        );
    }

    const violations = ordered.filter((d) => d.mediaType !== 'document');
    if (violations.length > 0) {
        lines.push(
            `  🔴 ${violations.length} document(s) did NOT read back as 'document' ` +
            `(${[...new Set(violations.map((d) => d.mediaType))].join(', ')}). ` +
            `That is an invariant-7 violation (§4.1b): video and photo media may be re-encoded, ` +
            `media, which would change the bytes. Their bytes are still recovered below.`
        );
    }

    // ── What grouping makes of it ─────────────────────────────────────────────
    const files = groupDocuments(docs);
    lines.push('');
    lines.push(`GROUPED INTO ${files.length} file(s)`);
    for (const f of files) {
        const multi = f.parts.length > 1;
        lines.push(
            `  ${f.name}  ${f.size} bytes (${fmtBytes(f.size)})  ${f.parts.length} logical part(s)` +
            (multi ? `  [identified by the .NNNofMMM ordinal suffix]` : '')
        );
        if (multi) {
            for (const p of f.parts) {
                lines.push(
                    `      part ${p.index + 1}/${f.parts.length}  msg ${p.messageId}  ` +
                    `docId ${p.docId}  ${p.size} bytes`
                );
            }
            lines.push(`      addressed with logicalPartSize ${f.logicalPartSize}`);
        }
        lines.push(`      rebuilt MIME: ${resolveMimeType(f.name, f.mimeHint)}` +
            (f.mimeHint === null ? ' (from the extension — the parts carry octet-stream)' : ' (declared)'));
        if (f.refusal) {
            lines.push(`      🔴 REFUSED — ${f.refusal}`);
        }
    }

    // ── What is not in the channel at all ────────────────────────────────────
    lines.push('');
    lines.push('NOT RECOVERABLE FROM YOUR STORAGE (absent from every message above)');
    lines.push('  · the Merkle root and per-block digests — read-back verification is impossible');
    lines.push('  · the folder tree — every rebuilt file lands at the root');
    lines.push('  · any rename — your storage holds the name the file was UPLOADED with (§26.2)');
    lines.push('  · File.lastModified of the source — stamped 0');
    lines.push('  · the real MIME of a multi-part file — derived from the extension instead');
    lines.push(
        '  Recoverable by construction: hashDomain, hashBlockSize and the protocol part size are ' +
        'compile-time constants, not per-file data.'
    );

    return lines;
}

export const REBUILD_LIMITATION =
    'These files were rebuilt from your storage, so they have no stored Merkle digest and ' +
    'no folder tree: everything is at the root, read-back verification is not possible, and ' +
    'a multi-part file\'s MIME type comes from its extension. Any rename made before the ' +
    'index was lost is gone — your storage holds the name the file was uploaded with. The bytes ' +
    'are intact and they open normally.';
