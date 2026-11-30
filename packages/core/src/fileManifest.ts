import { HASH_BLOCK_SIZE } from './contentHash';

/**
 * The persisted description of an uploaded file.
 *
 * This is the record that survives a page reload, which is what makes the 2.3a
 * gate meaningful: after a reload the File handle is gone, so a read-back digest
 * can only have come from Telegram. From 2.3b it also carries enough state to
 * RESUME an interrupted upload, which is why it is written while the upload is
 * still running rather than only at the end.
 */

/**
 * Bump when the manifest shape changes.
 *
 * v2 (2.3b): logical parts, per-part protocol bitmaps, an in-progress `status`,
 * and a durable frontier. v1 manifests described exactly one part and had no
 * resume state, so they are not readable here — see assertComparable.
 */
export const MANIFEST_SCHEMA_VERSION = 2;

/**
 * 🔒 One logical part is 1 GiB. Locked in ARCHITECTURE-V3 §4.1.
 *
 * The number is not arbitrary and 2.3b gives it a hard arithmetic floor:
 * Telegram accepts at most 4000 parts per file for a non-premium account
 * (`MAX_PART_COUNT`, 8000 with premium), and our protocol part is 512 KiB. So one
 * Telegram file tops out at 4000 × 512 KiB ≈ 1.95 GiB. A 1 GiB logical part is
 * 2048 protocol parts — comfortably inside the non-premium cap, with room for the
 * part size to be halved later without a format change. A 2 GiB logical part would
 * not fit at all.
 */
export const LOGICAL_PART_SIZE = 1024 * 1024 * 1024;

/**
 * 🔒 THE MERKLE ROOT IS OVER PLAINTEXT.
 *
 * Decided deliberately, 2026-09-03, because the root doubles as the dedupe id and
 * so becomes a permanent format commitment the moment any digest is stored.
 *
 * WHY PLAINTEXT:
 *
 * 1. It verifies the property that actually matters — the bytes the user gets back
 *    are the bytes they put in. A ciphertext root would still pass if decryption
 *    were broken, certifying storage integrity while serving garbage.
 *
 * 2. The usual objection to plaintext roots is cross-user correlation: equal roots
 *    reveal that two people hold the same file. That does not apply here, because
 *    there is no shared index to correlate against — each user's index lives in
 *    their OWN storage channel (§5.1). Dedupe is intra-user by construction, so the
 *    leak has nobody to leak to.
 *
 * 3. AES-256-CTR (§4.3) preserves length and byte offsets, so plaintext block
 *    boundaries stay aligned to the 1 MiB read chunk. Hashing plaintext costs
 *    nothing structurally.
 *
 * 4. It keeps 2.3a's digests valid when encryption lands. They are plaintext roots
 *    today with `encryption: null`, and they remain plaintext roots afterwards —
 *    no silent invalidation, no migration.
 *
 * WHAT WE GIVE UP, AND HOW IT IS RECOVERED: a plaintext root cannot verify stored
 * bytes without decrypting them. That is what the out-of-band per-block integrity
 * tags in §4.3 are for. Tags detect tampering with the ciphertext; the Merkle root
 * proves the plaintext round-tripped. Both properties, from two mechanisms, rather
 * than one mechanism doing neither job well.
 *
 * Consequence for the read path: read-back MUST decrypt before hashing once
 * encryption exists. Hashing ciphertext and comparing to a plaintext root would
 * report corruption on every encrypted file.
 */
export type HashDomain = 'plaintext';

export const HASH_DOMAIN: HashDomain = 'plaintext';

export interface UploadedPart {
    /** Index in the ordered logical-part sequence. */
    index: number;
    /** Bytes in this logical part. */
    size: number;
    /** Durable coordinates. A file_id is bot/session-scoped; these are not. */
    chatId: string;
    /** null until the part has been posted to the channel. */
    messageId: number | null;

    /**
     * Telegram's client-chosen file id for this logical part, as a decimal string.
     *
     * A string because IndexedDB cannot store a `Long`, and because resume needs
     * the SAME id: `upload.saveBigFilePart` accumulates parts server-side under
     * this id, so a new id on resume would silently start a second, half-empty
     * upload and the first would be discarded.
     */
    fileId: string;

    /** Number of 512 KiB protocol parts in this logical part. */
    protocolParts: number;

    /**
     * One bit per protocol part, set when Telegram has acknowledged it.
     * LSB-first within each byte. Stored as bytes because IndexedDB clones a
     * Uint8Array natively — no encode/decode step to get wrong.
     */
    sentBitmap: Uint8Array;
}

export interface FileManifest {
    /** Manifest shape version. */
    schemaVersion: number;

    /**
     * Hash block size in bytes, recorded explicitly.
     *
     * The Merkle root is the dedupe id, so the block size is part of the digest's
     * meaning: the same file hashed at a different block size yields a different
     * root. Storing it means a future change is a detectable migration rather than
     * silent mismatches against every digest already written.
     */
    hashBlockSize: number;

    /** Whether the root covers plaintext or ciphertext. See HASH_DOMAIN. */
    hashDomain: HashDomain;

    /** Logical part size this file was split at. See LOGICAL_PART_SIZE. */
    logicalPartSize: number;

    id: string;
    name: string;
    mimeType: string;
    size: number;

    /**
     * `File.lastModified` of the source, so a resume cannot silently splice two
     * different files together. Checked against the re-picked File before any
     * resumed byte is read.
     */
    sourceLastModified: number;

    /** 'uploading' while parts are still going up; 'complete' once all are posted. */
    status: 'uploading' | 'complete';

    /** Merkle root over the hash blocks — the file's identity and dedupe key. Empty while uploading. */
    contentRoot: string;

    /**
     * Per-block digests, so a mismatch localises to one block.
     *
     * While `status` is 'uploading' this holds only the blocks below
     * `durableBytes`; it is the resumable prefix, not the whole file.
     */
    contentBlocks: string[];

    /**
     * Byte offset that both hashing and sending have durably passed.
     *
     * The upload reads the file once, hashing and sending from the same pass, so the
     * two advance together — but the senders lag the reader, and with several
     * senders in flight the acknowledged set has holes rather than being a clean
     * prefix. This is the offset below which BOTH every hash block is recorded AND
     * every protocol part is acknowledged. Resume re-reads from exactly here:
     * earlier bytes are never read again, and later acknowledged parts are skipped
     * via `sentBitmap` rather than re-sent.
     */
    durableBytes: number;

    /** Encryption parameters, or null while files are stored as plaintext. */
    encryption: null;

    parts: UploadedPart[];

    /** Wall-clock, for the lab UI. */
    uploadedAt: string;
    uploadMs: number;
}

/** Bytes needed to hold `bits` bits. */
export function bitmapBytes(bits: number): number {
    return Math.ceil(bits / 8);
}

export function bitmapGet(map: Uint8Array, bit: number): boolean {
    return (map[bit >> 3] & (1 << (bit & 7))) !== 0;
}

export function bitmapSet(map: Uint8Array, bit: number): void {
    map[bit >> 3] |= 1 << (bit & 7);
}

/** Number of set bits, counting only the first `bits` (the tail byte is padded). */
export function bitmapCount(map: Uint8Array, bits: number): number {
    let n = 0;
    for (let i = 0; i < bits; i++) if (bitmapGet(map, i)) n++;
    return n;
}

/** Length of the set prefix — how many parts are acknowledged with no gap. */
export function bitmapPrefix(map: Uint8Array, bits: number): number {
    let i = 0;
    while (i < bits && bitmapGet(map, i)) i++;
    return i;
}

/** Compact display, e.g. "1893/2048 parts, contiguous to 1888". */
export function bitmapSummary(part: UploadedPart): string {
    const done = bitmapCount(part.sentBitmap, part.protocolParts);
    const prefix = bitmapPrefix(part.sentBitmap, part.protocolParts);
    return `${done}/${part.protocolParts} parts, contiguous to ${prefix}`;
}

/** Protocol part size, restated here so the layout maths lives in one file. */
export const PROTOCOL_PART_SIZE = 512 * 1024;

/** How the file is cut into logical parts. */
export function planLogicalParts(
    size: number,
    logicalPartSize: number = LOGICAL_PART_SIZE
): Array<{ index: number; offset: number; size: number; protocolParts: number }> {
    const out: Array<{ index: number; offset: number; size: number; protocolParts: number }> = [];
    // A zero-byte file still gets one part, so it has somewhere to be posted.
    const count = Math.max(1, Math.ceil(size / logicalPartSize));
    for (let i = 0; i < count; i++) {
        const offset = i * logicalPartSize;
        const partSize = Math.min(logicalPartSize, size - offset);
        out.push({
            index: i,
            offset,
            size: partSize,
            protocolParts: Math.max(1, Math.ceil(partSize / PROTOCOL_PART_SIZE)),
        });
    }
    return out;
}

/**
 * Start a manifest for an upload that has not happened yet.
 *
 * Written to storage BEFORE the first byte goes up, so an interruption at any point
 * leaves something to resume from. `contentRoot` is empty and `status` is
 * 'uploading' until every part is posted — a reader must never treat those as a
 * finished file.
 *
 * `logicalPartSize` is recorded rather than assumed, and every offset calculation
 * reads it back from the manifest. A file uploaded at one part size must stay
 * readable if the constant ever changes, for the same reason `hashBlockSize` is
 * stamped: the record describes the layout, the current constant does not.
 */
export function beginManifest(fields: {
    id: string;
    name: string;
    mimeType: string;
    size: number;
    sourceLastModified: number;
    chatId: string;
    /** Test seam. Production always uses the locked 1 GiB. */
    logicalPartSize?: number;
}): FileManifest {
    const logicalPartSize = fields.logicalPartSize ?? LOGICAL_PART_SIZE;
    const parts: UploadedPart[] = planLogicalParts(fields.size, logicalPartSize).map((p) => ({
        index: p.index,
        size: p.size,
        chatId: fields.chatId,
        messageId: null,
        fileId: '',
        protocolParts: p.protocolParts,
        sentBitmap: new Uint8Array(bitmapBytes(p.protocolParts)),
    }));

    return {
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        hashBlockSize: HASH_BLOCK_SIZE,
        hashDomain: HASH_DOMAIN,
        logicalPartSize,
        id: fields.id,
        name: fields.name,
        mimeType: fields.mimeType,
        size: fields.size,
        sourceLastModified: fields.sourceLastModified,
        status: 'uploading',
        contentRoot: '',
        contentBlocks: [],
        durableBytes: 0,
        encryption: null,
        parts,
        uploadedAt: new Date().toISOString(),
        uploadMs: 0,
    };
}

/**
 * Reject a manifest whose digest cannot be compared against a fresh hash.
 *
 * Called before verifying a read-back. Without this, a manifest written under a
 * different block size or hash domain would produce a mismatch that looks like
 * data corruption, sending the reader hunting for a transfer bug that is not there.
 */
export function assertComparable(m: FileManifest): void {
    if (m.hashBlockSize !== HASH_BLOCK_SIZE) {
        throw new Error(
            `manifest hashBlockSize ${m.hashBlockSize} != current ${HASH_BLOCK_SIZE} — ` +
            `digests are not comparable across block sizes; this needs a migration, not a retry`
        );
    }
    if (m.hashDomain !== HASH_DOMAIN) {
        throw new Error(
            `manifest hashDomain "${m.hashDomain}" != current "${HASH_DOMAIN}" — ` +
            `hashing a different domain would report corruption on every file`
        );
    }
    if (m.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
        throw new Error(
            `manifest schemaVersion ${m.schemaVersion} != current ${MANIFEST_SCHEMA_VERSION} — ` +
            `v1 manifests describe a single part and carry no resume state`
        );
    }
    if (m.status !== 'complete') {
        throw new Error(
            `manifest ${m.id} is still uploading (${m.durableBytes} of ${m.size} bytes durable) — ` +
            `there is no complete digest to compare against yet`
        );
    }
}
