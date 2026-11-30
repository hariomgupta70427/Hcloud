import { describe, it, expect } from 'vitest';
import {
    buildManifest,
    deriveLayout,
    deriveStableId,
    formatScanReport,
    groupDocuments,
    parsePartName,
    sanitizeEntryName,
    type ChannelDocument,
    type ScanFacts,
} from '@/services/rebuildChannelCore';
import { LOGICAL_PART_SIZE, MANIFEST_SCHEMA_VERSION, PROTOCOL_PART_SIZE } from '@/lib/fileManifest';
import { READ_CHUNK, planChunks } from '@/lib/rangeMath';

/**
 * The pure half of rebuild-from-channel.
 *
 * The event that motivated this: a browser data wipe emptied the manifest store while
 * every byte stayed in the storage channel. These tests pin what the channel alone can
 * and cannot be turned into — a grouping that invents a file from half a family is a
 * defect here, so is a manifest that claims a Merkle digest nobody computed, and so is
 * a part size that makes the read path address the wrong document.
 */

const GIB = 1024 * 1024 * 1024;
/** The flagship file's real tail part: 2499363605 - 2 GiB. */
const TAIL = 2499363605 - 2 * GIB;

function doc(messageId: number, over: Partial<ChannelDocument> = {}): ChannelDocument {
    return {
        messageId,
        chatId: '-1004332910998',
        fileName: 'clip.mp4',
        docId: String(1000 + messageId),
        dcId: 5,
        size: 1024,
        mimeType: 'application/octet-stream',
        dateMs: 1_700_000_000_000 + messageId * 1000,
        mediaType: 'document',
        ...over,
    };
}

/** The three real parts of the flagship file. */
function flagshipDocs(): ChannelDocument[] {
    return [
        doc(31, { fileName: 'test.mp4.001of003', size: GIB }),
        doc(32, { fileName: 'test.mp4.002of003', size: GIB }),
        doc(33, { fileName: 'test.mp4.003of003', size: TAIL }),
    ];
}

describe('parsePartName', () => {
    it('reads a multi-part fragment name', () => {
        expect(parsePartName('test.mp4.001of003')).toEqual({
            kind: 'part',
            basename: 'test.mp4',
            partIndex: 0,
            partTotal: 3,
        });
        const p = parsePartName('test.mp4.003of003');
        expect(p.kind).toBe('part');
        if (p.kind === 'part') expect(p.partIndex).toBe(2);
    });

    it('treats a bare name as a single file', () => {
        expect(parsePartName('test.mp4')).toEqual({ kind: 'single', name: 'test.mp4' });
    });

    it('does not mistake an out-of-range ordinal for a fragment', () => {
        expect(parsePartName('a.000of003').kind).toBe('single');
        expect(parsePartName('a.004of003').kind).toBe('single');
        expect(parsePartName('a.002of002').kind).toBe('part');
    });
});

describe('groupDocuments', () => {
    it('groups a complete 3-part family into one file, parts in order', () => {
        const files = groupDocuments([flagshipDocs()[0], flagshipDocs()[2], flagshipDocs()[1]]);
        expect(files).toHaveLength(1);
        expect(files[0].name).toBe('test.mp4');
        expect(files[0].parts.map((p) => p.messageId)).toEqual([31, 32, 33]);
        expect(files[0].parts.map((p) => p.index)).toEqual([0, 1, 2]);
        expect(files[0].size).toBe(2499363605);
        // Multi-part: the real MIME is not recoverable from the part documents.
        expect(files[0].mimeHint).toBeNull();
        expect(files[0].refusal).toBeNull();
    });

    it('keeps a single-part file as itself under its own name', () => {
        const files = groupDocuments([doc(5, { fileName: 'notes.md', mimeType: 'text/markdown' })]);
        expect(files).toHaveLength(1);
        expect(files[0].name).toBe('notes.md');
        expect(files[0].parts).toHaveLength(1);
        expect(files[0].mimeHint).toBe('text/markdown');
    });

    it('does NOT assemble an incomplete family into a file — each part is surfaced', () => {
        // Only 2 of 3 parts of test.mp4 are present. A rebuild that joins them into
        // "test.mp4" would silently produce a truncated file that reads as complete.
        const files = groupDocuments([flagshipDocs()[0], flagshipDocs()[1]]);
        expect(files).toHaveLength(2);
        expect(files.map((f) => f.name).sort()).toEqual([
            'test.mp4.001of003',
            'test.mp4.002of003',
        ]);
        expect(files.every((f) => f.parts.length === 1)).toBe(true);
    });

    it('treats a lone ordinal-looking name as the literal file, not half of a family', () => {
        const files = groupDocuments([doc(9, { fileName: 'backup.001of003' })]);
        expect(files).toHaveLength(1);
        expect(files[0].name).toBe('backup.001of003');
    });

    it('separates two files whose names collide only after the ordinal', () => {
        const docs = [
            doc(1, { fileName: 'a.mp4.001of002', size: READ_CHUNK }),
            doc(2, { fileName: 'a.mp4.002of002', size: 100 }),
            doc(3, { fileName: 'a.mp4' }),
            doc(4, { fileName: 'b.001of001', size: 100 }),
        ];
        const files = groupDocuments(docs);
        expect(files).toHaveLength(3);
        const fam = files.find((f) => f.parts.length === 2);
        expect(fam?.name).toBe('a.mp4');
        expect(files.some((f) => f.name === 'b.001of001')).toBe(true);
    });

    it('derives a date from the newest part', () => {
        const files = groupDocuments([
            doc(1, { fileName: 'x.001of002', dateMs: 1000, size: READ_CHUNK }),
            doc(2, { fileName: 'x.002of002', dateMs: 5000 }),
        ]);
        expect(files[0].lastDateMs).toBe(5000);
    });

    it('records every media type seen, so an invariant-7 violation is visible', () => {
        const files = groupDocuments([doc(7, { fileName: 'clip.mp4', mediaType: 'video' })]);
        expect(files[0].mediaTypes).toEqual(['video']);
    });
});

describe('deriveLayout', () => {
    /**
     * The read path maps offset -> part with `Math.floor(offset / logicalPartSize)` and
     * never consults the per-part sizes, so this number decides whether a rebuilt file
     * reads the right document. These are the tests that keep it honest.
     */
    it('uses the observed first-part size for a multi-part file', () => {
        const file = groupDocuments(flagshipDocs())[0];
        expect(file.logicalPartSize).toBe(GIB);
        expect(file.refusal).toBeNull();
    });

    it('addresses every byte of the flagship file to the correct part', () => {
        const file = groupDocuments(flagshipDocs())[0];
        // Last byte of part 1, first of part 2, and the final byte of the file.
        const at = (off: number) => planChunks(off, off, file.logicalPartSize)[0];
        expect(at(GIB - 1).partIndex).toBe(0);
        expect(at(GIB).partIndex).toBe(1);
        expect(at(GIB).partOffset).toBe(0);
        expect(at(2 * GIB).partIndex).toBe(2);
        expect(at(2 * GIB).partOffset).toBe(0);
        const lastByte = file.size - 1;
        expect(at(lastByte).partIndex).toBe(2);
        expect(at(lastByte).partOffset).toBeLessThan(TAIL);
    });

    it('refuses a ragged layout instead of reading the wrong bytes', () => {
        // A middle part smaller than the first cannot be addressed uniformly.
        const layout = deriveLayout(
            [
                { index: 0, size: 2 * READ_CHUNK, chatId: 'c', messageId: 1, docId: 'a', dcId: 1, dateMs: 0 },
                { index: 1, size: READ_CHUNK, chatId: 'c', messageId: 2, docId: 'b', dcId: 1, dateMs: 0 },
                { index: 2, size: READ_CHUNK, chatId: 'c', messageId: 3, docId: 'd', dcId: 1, dateMs: 0 },
            ],
            4 * READ_CHUNK
        );
        expect(layout.refusal).toMatch(/uniform size/);
    });

    it('refuses a first part that is not a multiple of the read chunk', () => {
        const layout = deriveLayout(
            [
                { index: 0, size: 1234, chatId: 'c', messageId: 1, docId: 'a', dcId: 1, dateMs: 0 },
                { index: 1, size: 10, chatId: 'c', messageId: 2, docId: 'b', dcId: 1, dateMs: 0 },
            ],
            1244
        );
        expect(layout.refusal).toMatch(/read chunk/);
    });

    it('gives a single-part file a chunk-aligned size that planChunks accepts', () => {
        // 100 bytes is not a multiple of READ_CHUNK; planChunks throws on such a size.
        const file = groupDocuments([doc(1, { fileName: 'tiny.txt', size: 100 })])[0];
        expect(file.logicalPartSize % READ_CHUNK).toBe(0);
        expect(file.refusal).toBeNull();
        expect(() => planChunks(0, 99, file.logicalPartSize)).not.toThrow();
        expect(planChunks(0, 99, file.logicalPartSize)[0].partIndex).toBe(0);
    });

    it('keeps a single part larger than the constant addressable at part 0', () => {
        const big = LOGICAL_PART_SIZE + 12345;
        const file = groupDocuments([doc(1, { fileName: 'big.bin', size: big })])[0];
        expect(planChunks(big - 1, big - 1, file.logicalPartSize)[0].partIndex).toBe(0);
    });

    it('refuses a file with no parts', () => {
        expect(deriveLayout([], 0).refusal).toMatch(/no parts/);
    });
});

describe('sanitizeEntryName', () => {
    /**
     * `putFile` calls `assertName`, which THROWS. Without this, one badly named
     * document would abort the rebuild loop and leave a partial index.
     */
    it('passes an ordinary name through unchanged', () => {
        expect(sanitizeEntryName('test.mp4')).toEqual({ name: 'test.mp4', changed: null });
    });

    it('replaces path separators the index refuses', () => {
        const out = sanitizeEntryName('folder/sub\\file.mp4');
        expect(out.name).toBe('folder_sub_file.mp4');
        expect(out.changed).toMatch(/path separators/);
    });

    it('replaces an empty or whitespace-only name', () => {
        expect(sanitizeEntryName('   ').name).toBe('unnamed');
        expect(sanitizeEntryName('   ').changed).toMatch(/empty/);
    });

    it('truncates an over-long name but keeps the extension, so the MIME survives', () => {
        const long = 'a'.repeat(300) + '.mp4';
        const out = sanitizeEntryName(long);
        expect(out.name.length).toBeLessThanOrEqual(255);
        expect(out.name.endsWith('.mp4')).toBe(true);
        expect(out.changed).toMatch(/truncated/);
    });

    it('produces a name the index actually accepts', () => {
        // The real assertion: assertName is called inside, so these would throw.
        for (const raw of ['   ', '/'.repeat(10), 'x'.repeat(1000), 'a/b\\c']) {
            expect(() => sanitizeEntryName(raw)).not.toThrow();
        }
    });
});

describe('deriveStableId', () => {
    it('is deterministic across a re-run of the same channel', () => {
        const docs = [
            doc(1, { fileName: 'x.mp4.001of002', docId: '11', size: READ_CHUNK }),
            doc(2, { fileName: 'x.mp4.002of002', docId: '22' }),
        ];
        const a = deriveStableId(groupDocuments(docs)[0]);
        const b = deriveStableId(groupDocuments(docs)[0]);
        expect(a).toBe(b);
        expect(a.startsWith('reb-')).toBe(true);
    });

    it('differs when the part coordinates differ', () => {
        const mk = (docId: string) =>
            deriveStableId(
                groupDocuments([
                    doc(1, { fileName: 'x.mp4.001of002', docId, size: READ_CHUNK }),
                    doc(2, { fileName: 'x.mp4.002of002', docId: '22' }),
                ])[0]
            );
        expect(mk('11')).not.toBe(mk('99'));
    });
});

describe('buildManifest', () => {
    it('produces a complete, unverified manifest with no fabricated digest', () => {
        const file = groupDocuments(flagshipDocs())[0];
        const m = buildManifest(file);

        expect(m.schemaVersion).toBe(MANIFEST_SCHEMA_VERSION);
        expect(m.status).toBe('complete');
        expect(m.size).toBe(2499363605);
        expect(m.durableBytes).toBe(2499363605);
        expect(m.parts).toHaveLength(3);
        expect(m.parts.map((p) => p.messageId)).toEqual([31, 32, 33]);
        expect(m.parts.every((p) => p.fileId === '')).toBe(true);

        // The channel carries no digest. Claiming one would make read-back verification
        // report corruption on correct bytes — so the root stays empty, on purpose.
        expect(m.contentRoot).toBe('');
        expect(m.contentBlocks).toEqual([]);

        // Every protocol part reads as acknowledged, so the file opens.
        for (const part of m.parts) {
            expect(part.protocolParts).toBe(Math.ceil(part.size / PROTOCOL_PART_SIZE));
        }
    });

    it('stamps the OBSERVED part size, not the current constant', () => {
        // A file uploaded at a smaller part size must stay readable: the read path
        // addresses parts with this number and consults no per-part size.
        const docs = [
            doc(1, { fileName: 'old.bin.001of002', size: 2 * READ_CHUNK }),
            doc(2, { fileName: 'old.bin.002of002', size: READ_CHUNK }),
        ];
        const m = buildManifest(groupDocuments(docs)[0]);
        expect(m.logicalPartSize).toBe(2 * READ_CHUNK);
        expect(m.logicalPartSize).not.toBe(LOGICAL_PART_SIZE);
    });

    it('recovers a multi-part video MIME from the extension, so it still plays', () => {
        // Each fragment was posted as application/octet-stream, so without the
        // extension this 2.5 GB video would be classified download-only (§19).
        const m = buildManifest(groupDocuments(flagshipDocs())[0]);
        expect(m.mimeType).toBe('video/mp4');
    });

    it("keeps a single-part file's declared MIME type", () => {
        const file = groupDocuments([doc(5, { fileName: 'notes.md', mimeType: 'text/markdown' })])[0];
        expect(buildManifest(file).mimeType).toBe('text/markdown');
    });

    it('prefers the extension when a single part declares a generic type', () => {
        const file = groupDocuments([
            doc(5, { fileName: 'song.flac', mimeType: 'application/octet-stream' }),
        ])[0];
        expect(buildManifest(file).mimeType).toBe('audio/flac');
    });

    it('names the entry from the file, so /files shows the real name', () => {
        const file = groupDocuments([
            doc(5, { fileName: 'without background.png', mimeType: 'image/png' }),
        ])[0];
        expect(buildManifest(file).name).toBe('without background.png');
    });

    it('refuses to build a manifest for an unaddressable layout', () => {
        const docs = [
            doc(1, { fileName: 'ragged.bin.001of002', size: 1234 }),
            doc(2, { fileName: 'ragged.bin.002of002', size: 10 }),
        ];
        expect(() => buildManifest(groupDocuments(docs)[0])).toThrow(/refusing/);
    });
});

describe('formatScanReport', () => {
    function facts(over: Partial<ScanFacts> = {}): ScanFacts {
        return {
            channelId: -1004332910998,
            messages: 4,
            documents: flagshipDocs(),
            nonDocuments: [
                { messageId: 1, kind: 'no media (text or service)', text: 'HCLOUD-STORAGE-MARKER\n{}', isMarker: true },
            ],
            markerFound: true,
            ...over,
        };
    }

    it('states the storage, the counts and the marker', () => {
        const text = formatScanReport(facts()).join('\n');
        expect(text).toContain('STORAGE -1004332910998');
        expect(text).toContain('3 file document(s)');
        expect(text).toContain('pinned marker: FOUND');
    });

    it('says plainly when the channel carries no index of any kind', () => {
        const text = formatScanReport(facts()).join('\n');
        expect(text).toContain('NO manifest message, NO snapshot, NO oplog, NO pointer');
    });

    it('flags a non-marker text message rather than dismissing it', () => {
        const text = formatScanReport(
            facts({
                nonDocuments: [{ messageId: 9, kind: 'no media (text or service)', text: '{"v":1}', isMarker: false }],
            })
        ).join('\n');
        expect(text).toContain('inspect them before assuming they are not an index');
    });

    it('lists every document with the coordinates needed to verify it by hand', () => {
        const text = formatScanReport(facts()).join('\n');
        expect(text).toContain('msg 31');
        expect(text).toContain('test.mp4.001of003');
        expect(text).toContain('docId 1031');
    });

    it('shows the 3 parts resolving to one file, and how that was decided', () => {
        const text = formatScanReport(facts()).join('\n');
        expect(text).toContain('GROUPED INTO 1 file(s)');
        expect(text).toContain('3 logical part(s)');
        expect(text).toContain('.NNNofMMM ordinal suffix');
        expect(text).toContain('part 1/3');
    });

    it('reports the recovered MIME and where it came from', () => {
        const text = formatScanReport(facts()).join('\n');
        expect(text).toContain('rebuilt MIME: video/mp4');
        expect(text).toContain('from the extension');
    });

    it('flags an invariant-7 violation without hiding the recovery', () => {
        const text = formatScanReport(
            facts({ documents: [doc(3, { fileName: 'clip.mp4', mediaType: 'video' })] })
        ).join('\n');
        expect(text).toContain('invariant-7');
    });

    it('enumerates what the channel does NOT carry', () => {
        const text = formatScanReport(facts()).join('\n');
        expect(text).toContain('NOT RECOVERABLE');
        expect(text).toContain('Merkle root');
        expect(text).toContain('folder tree');
        expect(text).toContain('rename');
    });
});
