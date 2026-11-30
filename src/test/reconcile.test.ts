import { describe, it, expect } from 'vitest';
import {
    RECOVERY_AFTER,
    RECOVERY_AFTER_STILL_LOST,
    RECOVERY_BEFORE,
    RECOVERY_BEFORE_LOST,
    accountedMessageIds,
    chooseRoute,
    findOrphans,
} from '@/index/reconcile';
import { buildSnapshot, replay, serializeManifest, type IndexOp, type IndexRecord } from '@/index/oplog';
import { groupDocuments, type ChannelDocument } from '@/services/rebuildChannelCore';
import { beginManifest } from '@/lib/fileManifest';

/**
 * The reconciliation rule, asserted rather than described.
 *
 * The case that matters most is the third: a channel holding BOTH an oplog and documents
 * the oplog does not mention. That is the real state of -1004332910998 the moment
 * seeding runs, because all six current files predate the oplog.
 */

const TS = '2026-09-13T10:00:00.000Z';
const CHAT = '-1004332910998';

function doc(messageId: number, fileName: string, size = 100): ChannelDocument {
    return {
        messageId,
        chatId: CHAT,
        fileName,
        docId: `doc${messageId}`,
        dcId: 2,
        size,
        mimeType: 'application/octet-stream',
        dateMs: Date.parse(TS),
        mediaType: 'document',
    };
}

/** A record whose manifest claims the given channel messages as its parts. */
function recordWith(id: string, name: string, messageIds: number[]): IndexRecord {
    const m = beginManifest({
        id,
        name,
        mimeType: 'video/mp4',
        size: 100 * messageIds.length,
        sourceLastModified: 0,
        chatId: CHAT,
    });
    const parts = messageIds.map((messageId, index) => ({ ...m.parts[0], index, messageId }));
    return {
        id,
        name,
        parentId: null,
        kind: 'file',
        createdAt: TS,
        updatedAt: TS,
        trashedAt: null,
        manifest: serializeManifest({ ...m, parts, contentRoot: 'root', status: 'complete' }),
        verifiable: true,
    };
}

describe('choosing a route', () => {
    it('takes the document scan when the channel has no index at all', () => {
        const route = chooseRoute({ snapshot: null, snapshotMessageId: null, oplogMessages: 0 });
        expect(route.route).toBe('document-scan');
        expect(route.why).toContain('no snapshot and no oplog');
        // The state -1004332910998 is in today, stated in the reason rather than implied.
        expect(route.why).toContain('root');
    });

    it('prefers the oplog when a snapshot exists', () => {
        const snapshot = buildSnapshot([], 50, 'seed', TS);
        const route = chooseRoute({ snapshot, snapshotMessageId: 51, oplogMessages: 0 });
        expect(route.route).toBe('oplog');
        if (route.route !== 'oplog') return;
        expect(route.snapshotMessageId).toBe(51);
        expect(route.why).toContain('origin seed');
    });

    it('prefers the oplog when there are only loose ops and no snapshot', () => {
        // A channel whose snapshot was deleted but whose oplog survives must NOT fall
        // back to a flat document scan: the ops still carry the tree.
        const route = chooseRoute({ snapshot: null, snapshotMessageId: null, oplogMessages: 3 });
        expect(route.route).toBe('oplog');
        if (route.route !== 'oplog') return;
        expect(route.oplogMessages).toBe(3);
    });
});

describe('orphan detection', () => {
    it('matches on message id, not on name or size', () => {
        const records = [recordWith('f1', 'movie.mp4', [4])];
        expect([...accountedMessageIds(records)]).toEqual([4]);

        // Same name, different message: a DIFFERENT file, and must be reported as one.
        const { orphans, lines } = findOrphans([doc(4, 'movie.mp4'), doc(9, 'movie.mp4')], records, groupDocuments);
        expect(orphans).toHaveLength(1);
        expect(orphans[0].parts[0].messageId).toBe(9);
        expect(lines[0]).toContain('ORPHAN movie.mp4');
        expect(lines[0]).toContain('Adopted at the root as unverifiable');
    });

    it('reports nothing when the oplog accounts for every document', () => {
        const records = [recordWith('f1', 'movie.mp4', [4, 5, 6])];
        const docs = [doc(4, 'movie.mp4.001of003'), doc(5, 'movie.mp4.002of003'), doc(6, 'movie.mp4.003of003')];
        expect(findOrphans(docs, records, groupDocuments)).toMatchObject({ orphans: [], lines: [] });
    });

    it('groups an orphaned multi-part family into one file, not three', () => {
        const docs = [
            doc(7, 'big.mp4.001of003', 1048576),
            doc(8, 'big.mp4.002of003', 1048576),
            doc(9, 'big.mp4.003of003', 500),
        ];
        const { orphans } = findOrphans(docs, [], groupDocuments);
        expect(orphans).toHaveLength(1);
        expect(orphans[0].name).toBe('big.mp4');
        expect(orphans[0].parts).toHaveLength(3);
    });

    it('carries a refusal through, rather than adopting a file it cannot address', () => {
        // A ragged multi-part layout the read path cannot address by one uniform size.
        const docs = [doc(7, 'bad.mp4.001of002', 999), doc(8, 'bad.mp4.002of002', 5)];
        const { lines } = findOrphans(docs, [], groupDocuments);
        expect(lines[0]).toContain('REFUSED');
    });

    it('handles the real case: a seeded snapshot plus documents that predate the oplog', () => {
        // Seeding wrote records for the six files, but one file was posted by an older
        // build and never made it into the local index, so no record claims it.
        const seeded = [recordWith('f1', 'a.mp4', [4]), recordWith('f2', 'b.pdf', [10])];
        const snapshot = buildSnapshot(seeded, 12, 'seed', TS);
        const route = chooseRoute({ snapshot, snapshotMessageId: 13, oplogMessages: 0 });
        expect(route.route).toBe('oplog');

        const docs = [doc(4, 'a.mp4'), doc(10, 'b.pdf'), doc(11, 'forgotten.png')];
        const { orphans, lines } = findOrphans(docs, snapshot.records, groupDocuments);
        expect(orphans).toHaveLength(1);
        expect(orphans[0].name).toBe('forgotten.png');
        expect(lines[0]).toContain('absent from the index');
    });

    it('does not merge an orphan into a same-named oplog record', () => {
        const records = [recordWith('f1', 'report.pdf', [4])];
        const { orphans } = findOrphans([doc(4, 'report.pdf'), doc(20, 'report.pdf')], records, groupDocuments);
        // Two entries, not one with a rewritten manifest.
        expect(orphans).toHaveLength(1);
        expect(orphans[0].parts[0].messageId).toBe(20);
    });
});

describe('the oplog route reconstructs what the scan could not', () => {
    it('returns a nested tree where a document scan would return a flat root', () => {
        const ops: IndexOp[] = [
            { op: 'createFolder', ts: TS, id: 'd1', name: 'Movies', parentId: null },
            { op: 'createFolder', ts: TS, id: 'd2', name: 'Action', parentId: 'd1' },
        ];
        const m = beginManifest({
            id: 'f1',
            name: 'test.mp4',
            mimeType: 'video/mp4',
            size: 300,
            sourceLastModified: 7,
            chatId: CHAT,
        });
        ops.push({
            op: 'addFile',
            ts: TS,
            id: 'f1',
            parentId: 'd2',
            manifest: serializeManifest({ ...m, contentRoot: 'abc', status: 'complete' }),
        });
        ops.push({ op: 'rename', ts: TS, id: 'f1', name: 'renamed.mp4' });

        const { records } = replay(null, ops);
        const file = records.find((r) => r.id === 'f1')!;

        expect(file.parentId).toBe('d2');
        expect(file.name).toBe('renamed.mp4');
        expect(file.verifiable).toBe(true);
        expect(file.manifest?.sourceLastModified).toBe(7);
        expect(file.manifest?.mimeType).toBe('video/mp4');
    });
});

describe('the before/after recovery lists', () => {
    it('states the tree and renames as recovered after, and lost before', () => {
        expect(RECOVERY_BEFORE_LOST.join(' ')).toContain('folder tree');
        expect(RECOVERY_BEFORE_LOST.join(' ')).toContain('rename');
        expect(RECOVERY_AFTER.join(' ')).toContain('folder tree');
        expect(RECOVERY_AFTER.join(' ')).toContain('rename');
        // The bytes were never the problem; they must appear on both sides.
        expect(RECOVERY_BEFORE.join(' ')).toContain('byte size');
    });

    it('keeps the six pre-oplog files honestly unverifiable after the change', () => {
        const text = RECOVERY_AFTER_STILL_LOST.join(' ');
        expect(text).toContain('verifiable: false');
        expect(text).toContain('must not invent one');
    });
});
