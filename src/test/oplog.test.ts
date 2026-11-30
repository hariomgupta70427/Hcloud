import { describe, it, expect } from 'vitest';
import {
    INDEX_SCHEMA_VERSION,
    MAX_TEXT_PAYLOAD,
    OPLOG_MARKER,
    SNAPSHOT_MARKER,
    buildSnapshot,
    countUnverifiable,
    deserializeManifest,
    encodeOplogMessage,
    encodeSnapshotCaption,
    encodeSnapshotDocument,
    isVerifiable,
    parseIndexMessage,
    parseSnapshotDocument,
    opKey,
    replay,
    serializeManifest,
    type IndexOp,
    type IndexRecord,
} from '@/index/oplog';
import { beginManifest, bitmapSet } from '@/lib/fileManifest';

/**
 * The format and the replay, tested without a browser or Telegram.
 *
 * These are the rules a rebuild depends on, so they are asserted rather than reasoned
 * about: what a message IS decided from its content alone (§25.3), a replay that
 * reconstructs the tree rather than flattening it, and an entry with no digest that
 * stays marked unverifiable through every hop.
 */

const TS = '2026-09-13T10:00:00.000Z';

function op(partial: Partial<IndexOp> & { op: IndexOp['op']; id: string }): IndexOp {
    return { ts: TS, ...partial } as IndexOp;
}

function folder(id: string, name: string, parentId: string | null = null): IndexOp {
    return { op: 'createFolder', ts: TS, id, name, parentId };
}

function fileOp(id: string, name: string, parentId: string | null, contentRoot = 'abc123'): IndexOp {
    const m = beginManifest({
        id,
        name,
        mimeType: 'video/mp4',
        size: 10,
        sourceLastModified: 0,
        chatId: '-1004332910998',
    });
    return {
        op: 'addFile',
        ts: TS,
        id,
        parentId,
        manifest: serializeManifest({ ...m, contentRoot, status: 'complete' }),
    };
}

describe('manifest serialisation', () => {
    it('round-trips a sentBitmap through JSON', () => {
        const m = beginManifest({
            id: 'f1',
            name: 'big.mp4',
            mimeType: 'video/mp4',
            size: 3 * 1024 * 1024,
            sourceLastModified: 5,
            chatId: '-100',
            logicalPartSize: 2 * 1024 * 1024,
        });
        bitmapSet(m.parts[0].sentBitmap, 0);
        bitmapSet(m.parts[0].sentBitmap, 3);

        const back = deserializeManifest(JSON.parse(JSON.stringify(serializeManifest(m))));

        expect(back.parts[0].sentBitmap).toBeInstanceOf(Uint8Array);
        expect(back.parts[0].sentBitmap[0]).toBe(m.parts[0].sentBitmap[0]);
        expect(back.parts.length).toBe(m.parts.length);
        expect(back.logicalPartSize).toBe(2 * 1024 * 1024);
    });

    it('treats an empty contentRoot as unverifiable', () => {
        expect(isVerifiable({ contentRoot: '' })).toBe(false);
        expect(isVerifiable(null)).toBe(false);
        expect(isVerifiable(undefined)).toBe(false);
        expect(isVerifiable({ contentRoot: 'deadbeef' })).toBe(true);
    });
});

describe('message identification (§25.3)', () => {
    it('reads back an oplog batch it wrote', () => {
        const text = encodeOplogMessage([folder('d1', 'Movies')], TS);
        expect(text.startsWith(OPLOG_MARKER)).toBe(true);
        const parsed = parseIndexMessage(text);
        expect(parsed.kind).toBe('oplog');
        if (parsed.kind !== 'oplog') return;
        expect(parsed.batch.v).toBe(INDEX_SCHEMA_VERSION);
        expect(parsed.batch.ops).toHaveLength(1);
        expect(parsed.batch.ops[0]).toMatchObject({ op: 'createFolder', name: 'Movies' });
    });

    it('reads back a snapshot pointer', () => {
        const text = encodeSnapshotCaption({ ts: TS, throughMessageId: 42, origin: 'seed' });
        expect(text.startsWith(SNAPSHOT_MARKER)).toBe(true);
        const parsed = parseIndexMessage(text);
        expect(parsed).toMatchObject({ kind: 'snapshot', throughMessageId: 42, origin: 'seed' });
    });

    it('refuses anything without our marker, however JSON-shaped', () => {
        expect(parseIndexMessage('{"v":1,"kind":"oplog","ops":[]}').kind).toBe('none');
        expect(parseIndexMessage('HCLOUD-STORAGE-MARKER\n{"schemaVersion":1}').kind).toBe('none');
        expect(parseIndexMessage(null).kind).toBe('none');
        expect(parseIndexMessage('').kind).toBe('none');
    });

    it('survives extra prose added above the payload', () => {
        const text = encodeOplogMessage([folder('d1', 'Movies')], TS);
        const withProse = text.replace('\n{', '\nAn extra line a later version added.\n{');
        expect(parseIndexMessage(withProse).kind).toBe('oplog');
    });

    it('reports a marker with an unreadable payload rather than throwing', () => {
        const parsed = parseIndexMessage(`${OPLOG_MARKER} v1\nnot json at all`);
        expect(parsed).toMatchObject({ kind: 'none' });
    });

    it('keeps a small batch inside the text-message budget', () => {
        const text = encodeOplogMessage([folder('d1', 'Movies'), op({ op: 'rename', id: 'd1', name: 'Films' } as never)], TS);
        expect(text.length).toBeLessThan(MAX_TEXT_PAYLOAD);
    });
});

describe('replay reconstructs the tree', () => {
    it('rebuilds folders, nesting and renames — not a flat list', () => {
        const ops: IndexOp[] = [
            folder('d1', 'Movies'),
            folder('d2', 'Action', 'd1'),
            fileOp('f1', 'test.mp4', 'd2'),
            { op: 'rename', ts: TS, id: 'f1', name: 'renamed.mp4' },
            { op: 'rename', ts: TS, id: 'd2', name: 'Thrillers' },
        ];
        const { records, problems } = replay(null, ops);
        const byId = new Map(records.map((r) => [r.id, r]));

        expect(problems).toEqual([]);
        expect(byId.get('d1')).toMatchObject({ name: 'Movies', parentId: null, kind: 'folder' });
        expect(byId.get('d2')).toMatchObject({ name: 'Thrillers', parentId: 'd1' });
        expect(byId.get('f1')).toMatchObject({ name: 'renamed.mp4', parentId: 'd2', kind: 'file' });
    });

    it('applies a move, and refuses one into its own descendant', () => {
        const { records, problems } = replay(null, [
            folder('d1', 'A'),
            folder('d2', 'B', 'd1'),
            { op: 'move', ts: TS, id: 'd1', parentId: 'd2' },
        ]);
        expect(records.find((r) => r.id === 'd1')!.parentId).toBeNull();
        expect(problems.join(' ')).toContain('own descendant');
    });

    it('normalises "" to null rather than hiding the entry', () => {
        const { records } = replay(null, [
            { op: 'createFolder', ts: TS, id: 'd1', name: 'A', parentId: '' as unknown as null },
        ]);
        expect(records[0].parentId).toBeNull();
    });

    it('trashes a subtree under one stamp and restores exactly it', () => {
        const base: IndexOp[] = [folder('d1', 'A'), folder('d2', 'B', 'd1'), fileOp('f1', 'x.mp4', 'd2')];

        const trashed = replay(null, [...base, { op: 'trash', ts: TS, id: 'd1' }]);
        expect(trashed.records.every((r) => r.trashedAt === TS)).toBe(true);

        const later = '2026-09-13T11:00:00.000Z';
        const restored = replay(null, [
            ...base,
            { op: 'trash', ts: TS, id: 'd1' },
            { op: 'restore', ts: later, id: 'd1' },
        ]);
        expect(restored.records.every((r) => r.trashedAt === null)).toBe(true);
    });

    it('does not resurrect a child that was trashed separately beforehand', () => {
        const earlier = '2026-09-13T09:00:00.000Z';
        const { records } = replay(null, [
            folder('d1', 'A'),
            fileOp('f1', 'x.mp4', 'd1'),
            { op: 'trash', ts: earlier, id: 'f1' },
            { op: 'trash', ts: TS, id: 'd1' },
            { op: 'restore', ts: TS, id: 'd1' },
        ]);
        const byId = new Map(records.map((r) => [r.id, r]));
        expect(byId.get('d1')!.trashedAt).toBeNull();
        expect(byId.get('f1')!.trashedAt).toBe(earlier);
    });

    it('purges a record without claiming the bytes are gone', () => {
        const { records } = replay(null, [
            folder('d1', 'A'),
            fileOp('f1', 'x.mp4', 'd1'),
            { op: 'purge', ts: TS, id: 'd1' },
        ]);
        expect(records).toHaveLength(0);
    });

    it('never throws on impossible ops — it collects them', () => {
        const { records, problems, applied } = replay(null, [
            { op: 'rename', ts: TS, id: 'ghost', name: 'x' },
            { op: 'move', ts: TS, id: 'ghost', parentId: null },
            { op: 'trash', ts: TS, id: 'ghost' },
            { op: 'restore', ts: TS, id: 'ghost' },
            { op: 'purge', ts: TS, id: 'ghost' },
            { op: 'somethingNewer', ts: TS, id: 'x' } as unknown as IndexOp,
            folder('d1', 'survivor'),
        ]);
        expect(records).toHaveLength(1);
        expect(records[0].name).toBe('survivor');
        expect(problems).toHaveLength(6);
        expect(applied).toBe(1);
    });

    it('replays on top of a snapshot rather than from zero', () => {
        const seeded = replay(null, [folder('d1', 'Movies'), fileOp('f1', 'a.mp4', 'd1')]);
        const snapshot = buildSnapshot(seeded.records, 100, 'seed', TS);

        const { records } = replay(snapshot, [{ op: 'rename', ts: TS, id: 'd1', name: 'Films' }]);
        expect(records.find((r) => r.id === 'd1')!.name).toBe('Films');
        expect(records.find((r) => r.id === 'f1')!.parentId).toBe('d1');
    });

    it('keeps an addFile idempotent, taking the latest manifest', () => {
        // Two save points during one upload: same id, DIFFERENT ts, so they are distinct
        // mutations and the later one wins. An identical `op|id|ts` triple is the same
        // mutation and is skipped as a duplicate — see the §30 describe block.
        const first = fileOp('f1', 'a.mp4', null, '');
        const second = { ...fileOp('f1', 'a.mp4', null, 'root-now-known'), ts: '2026-09-15T12:00:00.000Z' } as IndexOp;
        const { records } = replay(null, [first, second]);
        expect(records).toHaveLength(1);
        expect(records[0].verifiable).toBe(true);
    });

    it('skips a byte-identical repeat of the same addFile', () => {
        const op = fileOp('f1', 'a.mp4', null, 'root');
        const { records, skipped } = replay(null, [op, { ...op }]);
        expect(records).toHaveLength(1);
        expect(skipped).toBe(1);
    });
});

describe('unverifiable entries stay unverifiable', () => {
    it('marks a manifest with no contentRoot, and keeps the mark through a snapshot', () => {
        const { records } = replay(null, [fileOp('f1', 'rebuilt.mkv', null, '')]);
        expect(records[0].verifiable).toBe(false);

        const snapshot = buildSnapshot(records, 10, 'seed', TS);
        expect(snapshot.records[0].verifiable).toBe(false);
        expect(countUnverifiable(snapshot)).toBe(1);
    });

    it('recomputes the flag, so a lying record cannot launder itself as verified', () => {
        const lying: IndexRecord = {
            id: 'f1',
            name: 'x.mp4',
            parentId: null,
            kind: 'file',
            createdAt: TS,
            updatedAt: TS,
            trashedAt: null,
            manifest: { contentRoot: '' } as never,
            verifiable: true,
        };
        expect(buildSnapshot([lying], 1, 'compaction', TS).records[0].verifiable).toBe(false);
    });

    it('records how a snapshot came to exist', () => {
        const seed = buildSnapshot([], 0, 'seed', TS);
        expect(seed.origin).toBe('seed');
        const doc = parseSnapshotDocument(encodeSnapshotDocument(seed));
        expect(doc).toMatchObject({ kind: 'snapshot', origin: 'seed', throughMessageId: 0 });
    });

    it('returns null for a snapshot document that is not one', () => {
        expect(parseSnapshotDocument('nonsense')).toBeNull();
        expect(parseSnapshotDocument('{"kind":"oplog"}')).toBeNull();
    });
});

describe('a long op message survives, and duplicates are skipped (§30)', () => {
    /**
     * 🔴 THE EXACT MESSAGE FROM THE CHANNEL ON 2026-09-15, that the reader could not see.
     *
     * The scan truncated message text to 200 characters before parsing. The marker block
     * alone is 114 characters, so this 310-character message reached `parseIndexMessage`
     * cut off mid-JSON — at `{"op":"createFolder","ts` — and failed. The log then read
     * "snapshot present (6 records), 0 oplog message(s)", and the folder the user had
     * created was not in the rebuilt list.
     */
    const REAL_FOLDER_OP =
        'HCLOUD-INDEX-OPLOG v1\n' +
        'This message is part of your HCloud file index. Deleting it loses folder names and renames.\n' +
        '{"v":1,"kind":"oplog","ts":"2026-09-15T09:40:13.299Z","ops":[{"op":"createFolder",' +
        '"ts":"2026-09-15T09:40:11.789Z","id":"8763baae-a9e6-4667-a384-44db6a0aa224",' +
        '"name":"Internship","parentId":null}]}';

    it('parses the real message, which is 310 characters', () => {
        expect(REAL_FOLDER_OP.length).toBe(310);
        const parsed = parseIndexMessage(REAL_FOLDER_OP);
        expect(parsed.kind).toBe('oplog');
        if (parsed.kind !== 'oplog') return;
        expect(parsed.batch.ops[0]).toMatchObject({ op: 'createFolder', name: 'Internship' });
    });

    it('would NOT have parsed at 200 characters — the defect, pinned', () => {
        // If this ever starts passing, the truncation has come back and the reader is blind
        // to every op message again.
        expect(parseIndexMessage(REAL_FOLDER_OP.slice(0, 200)).kind).toBe('none');
    });

    it('replays the folder, so a rebuild is not flat', () => {
        const parsed = parseIndexMessage(REAL_FOLDER_OP);
        if (parsed.kind !== 'oplog') throw new Error('unreachable');
        const { records } = replay(null, parsed.batch.ops);
        expect(records.map((r) => r.name)).toEqual(['Internship']);
    });

    it('skips a duplicate posted twice, as the channel now contains', () => {
        const op: IndexOp = {
            opId: 'same-op',
            op: 'move',
            ts: '2026-09-15T09:51:16.480Z',
            id: 'reb-34d1c7d3',
            parentId: '8971575a-0000-0000-0000-000000000000',
        };
        const r = replay(null, [
            { opId: 'f', op: 'createFolder', ts: TS, id: 'c', name: 'C', parentId: null },
            { opId: 'd', op: 'createFolder', ts: TS, id: '8971575a-0000-0000-0000-000000000000', name: 'Dest', parentId: null },
            // The file being moved has to exist, or the move is refused and never applied.
            { ...(fileOp('reb-34d1c7d3', 'x.mp3', null) as Extract<IndexOp, { op: 'addFile' }>), opId: 'af' },
            op,
            op,
        ]);
        expect(r.skipped).toBe(1);
        expect(r.problems).toEqual([]);
        expect(r.records.find((x) => x.id === 'reb-34d1c7d3')!.parentId).toBe(
            '8971575a-0000-0000-0000-000000000000'
        );
    });

    it('skips a duplicate that has no opId, using the composite key', () => {
        // Messages written before opId existed must still dedupe. The two real duplicates
        // carried the same inner ts, which is what makes this work.
        const op: IndexOp = { op: 'move', ts: TS, id: 'x', parentId: null };
        const r = replay(null, [
            { op: 'createFolder', ts: TS, id: 'x', name: 'X', parentId: null },
            op,
            { ...op },
        ]);
        expect(r.skipped).toBe(1);
    });

    it('does not skip two genuinely different ops of the same kind', () => {
        const r = replay(null, [
            { op: 'createFolder', ts: TS, id: 'a', name: 'A', parentId: null },
            { op: 'rename', ts: '2026-09-15T10:00:00.000Z', id: 'a', name: 'B' },
            { op: 'rename', ts: '2026-09-15T11:00:00.000Z', id: 'a', name: 'C' },
        ]);
        expect(r.skipped).toBe(0);
        expect(r.records[0].name).toBe('C');
    });

    it('tolerates a duplicate trash, which is the dangerous case when order is wrong', () => {
        // A stale duplicate of an OLD trash, replayed after a restore, would re-trash the
        // subtree and undo the user's restore. The dedupe runs before the switch, so it
        // never reaches that.
        const trashOp: IndexOp = { opId: 't1', op: 'trash', ts: TS, id: 'd1' };
        const restoreOp: IndexOp = { opId: 'r1', op: 'restore', ts: TS, id: 'd1' };
        const r = replay(null, [
            { opId: 'c1', op: 'createFolder', ts: TS, id: 'd1', name: 'D', parentId: null },
            trashOp,
            restoreOp,
            trashOp, // the stale duplicate, which must NOT re-trash
        ]);
        expect(r.records[0].trashedAt).toBeNull();
        expect(r.skipped).toBe(1);
    });

    it('treats a repeated createFolder as benign, not a problem', () => {
        // A seeded snapshot replays ops that created folders it already lists. Reporting
        // those as problems would put a false alarm on every rebuild.
        const op: IndexOp = { op: 'createFolder', ts: TS, id: 'd1', name: 'D', parentId: null };
        const snapshot = buildSnapshot(replay(null, [op]).records, 0, 'seed', TS);
        const r = replay(snapshot, [op]);
        expect(r.problems).toEqual([]);
        expect(r.records).toHaveLength(1);
    });
});
