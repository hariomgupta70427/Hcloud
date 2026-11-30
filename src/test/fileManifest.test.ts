import { describe, it, expect } from 'vitest';
import {
    LOGICAL_PART_SIZE,
    MANIFEST_SCHEMA_VERSION,
    HASH_DOMAIN,
    PROTOCOL_PART_SIZE,
    assertComparable,
    beginManifest,
    bitmapCount,
    bitmapGet,
    bitmapPrefix,
    bitmapSet,
    planLogicalParts,
    type FileManifest,
} from '@/lib/fileManifest';
import { HASH_BLOCK_SIZE } from '@/lib/contentHash';

/**
 * The Merkle root is the dedupe id, so block size and hash domain are part of what
 * a digest MEANS. If either drifts, every stored digest silently stops matching and
 * the failure looks like data corruption. These lock that down.
 */
function complete(over: Partial<FileManifest> = {}): FileManifest {
    const m = beginManifest({
        id: 'f1',
        name: 'v.mp4',
        mimeType: 'video/mp4',
        size: 123,
        sourceLastModified: 0,
        chatId: '-1001',
    });
    m.status = 'complete';
    m.contentRoot = 'a'.repeat(64);
    m.contentBlocks = ['a'.repeat(64)];
    m.durableBytes = 123;
    m.parts[0].messageId = 2;
    return { ...m, ...over };
}

describe('manifest records the format decisions', () => {
    it('stamps hashBlockSize, hashDomain, logicalPartSize and schemaVersion from one source', () => {
        const m = complete();
        expect(m.hashBlockSize).toBe(HASH_BLOCK_SIZE);
        expect(m.hashDomain).toBe('plaintext');
        expect(m.logicalPartSize).toBe(LOGICAL_PART_SIZE);
        expect(m.schemaVersion).toBe(MANIFEST_SCHEMA_VERSION);
        expect(m.encryption).toBeNull();
    });

    it('declares the root is over plaintext, so read-back must decrypt first', () => {
        expect(HASH_DOMAIN).toBe('plaintext');
    });

    it('starts an upload with no root and nothing durable', () => {
        const m = beginManifest({
            id: 'x', name: 'a.bin', mimeType: '', size: 5, sourceLastModified: 7, chatId: '-1',
        });
        expect(m.status).toBe('uploading');
        expect(m.contentRoot).toBe('');
        expect(m.contentBlocks).toEqual([]);
        expect(m.durableBytes).toBe(0);
        expect(m.parts[0].messageId).toBeNull();
    });
});

describe('assertComparable refuses incomparable digests', () => {
    it('accepts a current, complete manifest', () => {
        expect(() => assertComparable(complete())).not.toThrow();
    });

    it('rejects a different block size as a migration, not a retry', () => {
        expect(() => assertComparable(complete({ hashBlockSize: 512 * 1024 }))).toThrow(
            /migration, not a retry/
        );
    });

    it('rejects a different hash domain rather than reporting corruption', () => {
        expect(() => assertComparable(complete({ hashDomain: 'ciphertext' as never }))).toThrow(
            /report corruption/
        );
    });

    it('rejects an unknown schema version', () => {
        expect(() => assertComparable(complete({ schemaVersion: 99 }))).toThrow(/schemaVersion/);
    });

    it('rejects a manifest that is still uploading, rather than comparing half a digest', () => {
        expect(() => assertComparable(complete({ status: 'uploading', durableBytes: 64 }))).toThrow(
            /still uploading/
        );
    });
});

describe('logical part layout', () => {
    it('cuts at 1 GiB and sizes the tail exactly', () => {
        const size = LOGICAL_PART_SIZE * 2 + 1234;
        const parts = planLogicalParts(size);
        expect(parts).toHaveLength(3);
        expect(parts[0].size).toBe(LOGICAL_PART_SIZE);
        expect(parts[1].size).toBe(LOGICAL_PART_SIZE);
        expect(parts[2].size).toBe(1234);
        expect(parts.reduce((n, p) => n + p.size, 0)).toBe(size);
    });

    it('keeps every logical part inside Telegram non-premium 4000-part cap', () => {
        // 1 GiB / 512 KiB = 2048 protocol parts. If this ever exceeds 4000, uploads
        // start failing with FILE_PARTS_INVALID on large files.
        const parts = planLogicalParts(LOGICAL_PART_SIZE * 3);
        for (const p of parts) expect(p.protocolParts).toBeLessThanOrEqual(4000);
        expect(parts[0].protocolParts).toBe(LOGICAL_PART_SIZE / PROTOCOL_PART_SIZE);
    });

    it('aligns logical parts to the hash block, so a part boundary is a block boundary', () => {
        expect(LOGICAL_PART_SIZE % HASH_BLOCK_SIZE).toBe(0);
        expect(HASH_BLOCK_SIZE % PROTOCOL_PART_SIZE).toBe(0);
    });

    it('gives a small file one part', () => {
        expect(planLogicalParts(10)).toHaveLength(1);
    });
});

describe('part bitmap', () => {
    it('sets and reads individual bits across byte boundaries', () => {
        const map = new Uint8Array(3);
        for (const bit of [0, 7, 8, 15, 23]) bitmapSet(map, bit);
        for (const bit of [0, 7, 8, 15, 23]) expect(bitmapGet(map, bit)).toBe(true);
        for (const bit of [1, 6, 9, 16, 22]) expect(bitmapGet(map, bit)).toBe(false);
    });

    it('counts only the requested bits, ignoring padding in the tail byte', () => {
        const map = new Uint8Array([0xff]);
        expect(bitmapCount(map, 3)).toBe(3);
        expect(bitmapCount(map, 8)).toBe(8);
    });

    it('reports the contiguous prefix, which is what the resume frontier uses', () => {
        const map = new Uint8Array(2);
        bitmapSet(map, 0);
        bitmapSet(map, 1);
        bitmapSet(map, 5); // a hole at 2 must stop the prefix
        expect(bitmapPrefix(map, 16)).toBe(2);
        expect(bitmapCount(map, 16)).toBe(3);
    });
});
