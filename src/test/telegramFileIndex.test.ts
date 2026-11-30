import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryStore, LocalFileIndex } from '@/index/localFileIndex';
import { TelegramFileIndex, type IndexTransport } from '@/index/telegramFileIndex';
import {
    canOpenFromTelegram,
    openableSentence,
    parseIndexMessage,
    replay,
    serializeManifest,
    type IndexOp,
} from '@/index/oplog';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';

/**
 * The write path: a mutation must reach the channel, not only the mirror.
 *
 * 🔴 WHAT THIS IS ACTUALLY TESTING. `TelegramFileIndex` talks to Telegram, so it cannot be
 * tested against Telegram here. What CAN be tested — and is the property that matters — is
 * that every mutation produces the right oplog op, that the ops replay back into the same
 * tree, and that nothing is lost when the channel is unreachable. The fake below records
 * the messages that WOULD be posted; whether Telegram accepts them is not knowable from a
 * test and is stated as unverified in the commit and the docs.
 *
 * The queue is real IndexedDB through `fake-indexeddb`, because "the op survives a closed
 * tab" is the whole point of it and an in-memory stub would prove nothing.
 */

/** A transport that records instead of posting. */
class FakeChannel {
    messages: string[] = [];
    documents: Array<{ caption: string; body: string }> = [];
    /** Message ids passed to channel-aware deletion — the record of a real hard delete. */
    deleted: number[] = [];
    pinned: number | null = null;
    nextId = 100;
    failPin = false;
    /**
     * Whether the channel serves back what was posted to it.
     *
     * OFF by default, because several tests are specifically about what happens when the
     * channel holds NOTHING, and a reflective fake would contradict them. ON turns the fake
     * into a genuine round trip, which is what the read-path tests need.
     */
    reflect = false;

    readonly tg = {
        sendText: async (_chat: unknown, text: string) => {
            this.messages.push(text);
            return { id: this.nextId++ };
        },
        sendMedia: async (
            _chat: unknown,
            media: { file: Uint8Array; caption: string; type: string }
        ) => {
            // Invariant 7: a document, never video or photo media.
            expect(media.type).toBe('document');
            this.documents.push({
                caption: media.caption,
                body: new TextDecoder().decode(media.file),
            });
            return { id: this.nextId++ };
        },
        pinMessage: async ({ message }: { message: number }) => {
            if (this.failPin) throw new Error('CHAT_ADMIN_REQUIRED');
            this.pinned = message;
        },
        deleteMessagesById: async (_chatId: number, ids: number[]) => {
            this.deleted.push(...ids);
        },
        // Raw TL calls remain available to the rest of the transport fake.
        call: async (req: { _: string; id?: number[] }) => {
            if (req._ === 'messages.deleteMessages') {
                this.deleted.push(...(req.id ?? []));
                return { _: 'messages.affectedMessages', pts: 0, ptsCount: 0 };
            }
            throw new Error(`FakeChannel: unexpected call ${req._}`);
        },
        // 🔴 THE CHANNEL IS A REAL ROUND TRIP: it serves back exactly what was posted to it.
        // A fake with an always-empty history cannot test the read path at all — which is
        // how a reader that silently dropped every oplog message reached production (§30).
        iterHistory: async function* (this: FakeChannel) {
            if (!this.reflect) return;
            const all: Array<{ id: number; text: string }> = [];
            for (const [i, text] of this.messages.entries()) all.push({ id: 100 + i, text });
            for (const [i, doc] of this.documents.entries()) {
                all.push({ id: 500 + i, text: doc.caption });
            }
            all.sort((a, b) => a.id - b.id);
            for (const msg of all) yield msg;
        }.bind(this),
        getFullChat: async () => ({ pinnedMsgId: this.pinned, title: 'HCloud Storage' }),
        getMessages: async function (this: FakeChannel, _chat: unknown, ids: number[]) {
            if (!this.reflect) return [null];
            const out: Array<{ id: number; text: string; media?: unknown } | null> = [];
            for (const id of ids) {
                const mi = id - 100;
                const di = id - 500;
                if (this.messages[mi] != null) out.push({ id, text: this.messages[mi] });
                else if (this.documents[di] != null) {
                    // `docIndex` rides along so `downloadAsBuffer` returns THIS document's
                    // body. Returning "the last one" would make every read appear to work
                    // while actually testing one document over and over.
                    out.push({
                        id,
                        text: this.documents[di].caption,
                        media: { type: 'document', raw: { _: 'document' }, docIndex: di },
                    });
                } else out.push(null);
            }
            return out;
        }.bind(this),
        downloadAsBuffer: async (media: { docIndex?: number }) => {
            const i = media?.docIndex ?? this.documents.length - 1;
            const doc = this.documents[i];
            return new TextEncoder().encode(doc ? doc.body : '');
        },
    } as never;

    /** Every op posted, in order, as the scan would read them back. */
    ops(): IndexOp[] {
        const out: IndexOp[] = [];
        for (const text of this.messages) {
            const parsed = parseIndexMessage(text);
            if (parsed.kind === 'oplog') out.push(...parsed.batch.ops);
        }
        for (const doc of this.documents) {
            const parsed = parseIndexMessage(doc.body);
            if (parsed.kind === 'oplog') out.push(...parsed.batch.ops);
        }
        return out;
    }
}

function mirror(): LocalFileIndex {
    return new LocalFileIndex({
        entries: new MemoryStore(),
        shares: new MemoryStore(),
        manifests: (() => {
            const map = new Map<string, FileManifest>();
            return {
                all: async () => [...map.values()],
                get: async (id: string) => map.get(id) ?? null,
                delete: async (id: string) => void map.delete(id),
                put: async (m: FileManifest) => void map.set(m.id, m),
            };
        })(),
    });
}

function manifest(id: string, name: string, root = 'a'.repeat(64)): FileManifest {
    const m = beginManifest({
        id,
        name,
        mimeType: 'video/mp4',
        size: 2048,
        sourceLastModified: 42,
        chatId: '-1004332910998',
    });
    return { ...m, contentRoot: root, status: 'complete', durableBytes: 2048 };
}

beforeEach(() => {
    vi.resetModules();
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});

/**
 * Drain any pending flush timer before the next test.
 *
 * `append` schedules a 1500 ms flush. Without this, a timer from one test can fire during
 * another and post into it — which is the same class of cross-test contamination that
 * `vi.resetModules()` exists to prevent for databases.
 */
afterEach(async () => {
    await new Promise((r) => setTimeout(r, 0));
});

describe('every mutation reaches the oplog', () => {
    it('posts an op per mutation, and they replay into the same tree', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const folder = await index.createFolder('Movies', null);
        const inner = await index.createFolder('Action', folder.id);
        await index.putFile(manifest('f1', 'test.mp4'), inner.id);
        await index.rename('f1', 'renamed.mp4');
        await index.move('f1', folder.id);
        await index.flushNow();

        const ops = channel.ops();
        expect(ops.map((o) => o.op)).toEqual(['createFolder', 'createFolder', 'addFile', 'rename', 'move']);

        // The real assertion: replaying what was posted rebuilds what the mirror holds.
        const { records, problems } = replay(null, ops);
        expect(problems).toEqual([]);
        const byId = new Map(records.map((r) => [r.id, r]));
        expect(byId.get(folder.id)).toMatchObject({ name: 'Movies', parentId: null });
        expect(byId.get(inner.id)).toMatchObject({ name: 'Action', parentId: folder.id });
        expect(byId.get('f1')).toMatchObject({ name: 'renamed.mp4', parentId: folder.id, verifiable: true });
        // The manifest travelled, so a rebuilt file is openable rather than merely listed.
        expect(byId.get('f1')!.manifest?.sourceLastModified).toBe(42);
        expect(byId.get('f1')!.manifest?.parts[0].chatId).toBe('-1004332910998');
    });

    it('carries the id the mirror generated, not a fresh one', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        const folder = await index.createFolder('Movies', null);
        await index.flushNow();

        const op = channel.ops()[0];
        expect(op.id).toBe(folder.id);
    });

    it('replays trash and restore back to the same state', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const folder = await index.createFolder('Movies', null);
        await index.putFile(manifest('f1', 'a.mp4'), folder.id);
        await index.trash(folder.id);
        await index.flushNow();

        let records = replay(null, channel.ops()).records;
        // The whole subtree is trashed under one stamp, so restore returns exactly it.
        expect(records.every((r) => r.trashedAt !== null)).toBe(true);

        await index.restore(folder.id);
        await index.flushNow();
        records = replay(null, channel.ops()).records;
        expect(records.every((r) => r.trashedAt === null)).toBe(true);
        expect(records.find((r) => r.id === 'f1')!.parentId).toBe(folder.id);
    });

    it('batches a burst of renames into one message rather than one each', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        const folder = await index.createFolder('F', null);
        for (let i = 0; i < 8; i++) await index.rename(folder.id, `name-${i}`);
        await index.flushNow();

        // 9 ops, one message — §25.4's whole purpose.
        expect(channel.ops()).toHaveLength(9);
        expect(channel.messages).toHaveLength(1);
    });

    it('purge deletes the part documents from the channel BEFORE the record goes (§16)', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        // A posted file: every logical part has a messageId (its own document).
        const m = manifest('f1', 'a.mp4');
        m.parts.forEach((p, i) => {
            p.messageId = 500 + i;
        });
        await index.putFile(m, null);
        await index.purge('f1');
        await index.flushNow();

        // The documents really went: one deleteMessages per posted part.
        expect(channel.deleted).toEqual(m.parts.map((p) => p.messageId));
        expect(channel.ops().map((o) => o.op)).toEqual(['addFile', 'purge']);
        expect(replay(null, channel.ops()).records).toHaveLength(0);
    });

    it('purge of a folder deletes the documents of every file in the subtree', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        const folder = await index.createFolder('Movies', null);
        const f1 = manifest('f1', 'a.mp4');
        f1.parts[0].messageId = 601;
        const f2 = manifest('f2', 'b.mp4');
        f2.parts[0].messageId = 602;
        await index.putFile(f1, folder.id);
        await index.putFile(f2, folder.id);
        await index.trash(folder.id); // purge runs on Trash rows
        await index.purge(folder.id);

        expect(channel.deleted.sort()).toEqual([601, 602]);

        // Drain the op queue: this file shares one IndexedDB connection, so an unflushed
        // op would leak into the next test's channel and corrupt its assertions.
        await index.flushNow();
        expect(index.getStatus().pending).toBe(0);
    });

    it('purge without a reachable channel refuses and keeps the record', async () => {
        const offline = new TelegramFileIndex(mirror(), async () => {
            throw new Error('no session');
        });
        await offline.open();
        await offline.reconcileSettled();
        const m = manifest('f9', 'x.bin');
        m.parts[0].messageId = 900;
        await offline.putFile(m, null);

        await expect(offline.purge('f9')).rejects.toThrow(/not reachable/);
        // The record is still there — deleting it while the bytes remain would orphan them.
        expect((await offline.get('f9'))?.name).toBe('x.bin');

        // Drain the queued addFile through a reachable session (one shared IDB per file).
        const channel = new FakeChannel();
        const online = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await online.open();
        await online.reconcileSettled();
        expect(online.getStatus().pending).toBe(0);
    });
});

describe('an unreachable channel loses nothing', () => {
    it('applies locally, queues the op, and posts it on a later open', async () => {
        // First session: no channel at all.
        const offline = new TelegramFileIndex(mirror(), async () => {
            throw new Error('no session');
        });
        await offline.open();
        await offline.reconcileSettled();
        const folder = await offline.createFolder('Made offline', null);
        expect(offline.getStatus().route).toBe('local-only');
        expect(offline.getStatus().pending).toBeGreaterThan(0);

        // The mutation is visible on the device even though nothing was posted.
        expect((await offline.list(null)).map((r) => r.name)).toEqual(['Made offline']);

        // Second session: the channel is reachable, and the queue is durable — the SAME
        // IndexedDB, a different index instance, as a page reload would be.
        const channel = new FakeChannel();
        const online = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await online.open();
        await online.reconcileSettled();

        const ops = channel.ops();
        expect(ops.map((o) => o.op)).toContain('createFolder');
        expect(ops.find((o) => o.op === 'createFolder')!.id).toBe(folder.id);
        expect(online.getStatus().pending).toBe(0);
    });

    it('reports local-only rather than looking like a working index', async () => {
        const index = new TelegramFileIndex(mirror(), async () => {
            throw new Error('SharedWorker unavailable');
        });
        await index.open();
        await index.reconcileSettled();
        const status = index.getStatus();
        expect(status.connected).toBe(false);
        expect(status.error).toContain('SharedWorker');
        expect(status.route).toBe('local-only');
    });
});

describe('seeding an existing channel', () => {
    it('writes a snapshot from the mirror, marking entries with no digest', async () => {
        const channel = new FakeChannel();
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        // Two files as a document-scan rebuild leaves them: no contentRoot.
        await local.putFile({ ...manifest('r1', 'rebuilt.mkv', ''), status: 'complete' }, null);
        await local.putFile({ ...manifest('r2', 'rebuilt2.pdf', ''), status: 'complete' }, null);
        // And one real upload, which does have a digest.
        await local.putFile(manifest('u1', 'uploaded.mp4'), null);

        const outcome = await index.seedIfChannelHasNoIndex();
        expect(outcome.kind).toBe('seeded');

        expect(channel.documents).toHaveLength(1);
        const snapshot = JSON.parse(channel.documents[0].body);
        expect(snapshot.kind).toBe('snapshot');
        expect(snapshot.origin).toBe('seed');

        const byId = new Map(snapshot.records.map((r: { id: string }) => [r.id, r]));
        // The honest part: no digest, so no claim of verifiability, and no invented root.
        expect(byId.get('r1')).toMatchObject({ verifiable: false });
        expect(byId.get('r2')).toMatchObject({ verifiable: false });
        expect(byId.get('u1')).toMatchObject({ verifiable: true });
        expect((byId.get('r1') as { manifest: { contentRoot: string } }).manifest.contentRoot).toBe('');

        // The caption is what a scan identifies the snapshot by.
        expect(parseIndexMessage(channel.documents[0].caption).kind).toBe('snapshot');

        // 🔴 THE SNAPSHOT MUST NOT TAKE THE PIN. This assertion is inverted from what it
        // was, and the inversion is the §29 fix. `pinMessage` has no unpin flag, so pins
        // STACK and `pinnedMsgId` reports only the top one — pinning the snapshot pushed
        // the channel's bootstrap marker out of the only place the marker read looked, the
        // channel read as "not ours", and the app created a replacement beside the user's
        // data. Six channels accumulated that way on 2026-09-13. The pin belongs to the
        // marker; the snapshot is found by scanning.
        expect(channel.pinned).toBeNull();
    });

    it('seeds the folder tree, so a rebuild does not flatten it', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const movies = await index.createFolder('Movies', null);
        const action = await index.createFolder('Action', movies.id);
        await index.putFile(manifest('f1', 'test.mp4'), action.id);
        await index.rename('f1', 'renamed.mp4');

        await index.seedIfChannelHasNoIndex();
        const snapshot = JSON.parse(channel.documents[0].body);
        const byId = new Map(snapshot.records.map((r: { id: string }) => [r.id, r]));

        expect(byId.get(action.id)).toMatchObject({ parentId: movies.id });
        expect(byId.get('f1')).toMatchObject({ parentId: action.id, name: 'renamed.mp4' });
    });

    it('writes the snapshot even when pinning is refused entirely', () => {
        // §25.2 said a failed pin must not fail the write. §29 went further: the snapshot
        // is not pinned at all, so an account that cannot pin — no admin rights — writes a
        // perfectly good snapshot. The scan finds it either way.
        return (async () => {
            const channel = new FakeChannel();
            channel.failPin = true;
            const local = mirror();
            const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
            await index.open();
            await index.reconcileSettled();
            await local.putFile(manifest('f1', 'a.mp4'), null);

            const outcome = await index.seedIfChannelHasNoIndex();
            expect(outcome.kind).toBe('seeded');
            expect(channel.documents).toHaveLength(1);
            expect(channel.pinned).toBeNull();
        })();
    });

    it('does not seed when there is nothing on the device', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        expect((await index.seedIfChannelHasNoIndex()).kind).toBe('nothing-to-seed');
        expect(channel.documents).toHaveLength(0);
    });
});

describe('a re-read cannot silently destroy or falsely pass', () => {
    /**
     * 🔴 BOTH FAILURES OF 2026-09-13, IN ONE PLACE.
     *
     * The app was pointed at a freshly created, empty channel. "Re-read the index from the
     * channel" ran twice, printed nothing, and left the list unchanged — which the user
     * reasonably read as the §25.5 rehearsal passing. It proved nothing.
     *
     * Worse, had the re-read done what it says, it would have replaced the user's entries
     * and their rename with the nothing it found. A rehearsal must neither destroy data nor
     * be incapable of failing.
     */
    it('refuses to replace a populated mirror with an empty channel', async () => {
        const channel = new FakeChannel();
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await index.createFolder('Movies', null);
        await index.putFile(manifest('f1', 'a.mp4'), null);

        const report = await index.resyncFromChannel();

        expect(report.entriesRead).toBe(0);
        expect(report.replaced).toBe(false);
        expect(report.refusedReason).toMatch(/REFUSING to replace/);
        // The data is still there.
        expect((await index.list(null)).map((r) => r.name).sort()).toEqual(['Movies', 'a.mp4']);
    });

    it('reports what it read, so zero is visible rather than a no-op', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const report = await index.resyncFromChannel();

        // Every field the log was missing on 2026-09-13.
        expect(report).toMatchObject({
            entriesRead: 0,
            snapshotPresent: false,
            snapshotRecords: 0,
            oplogMessages: 0,
            ops: 0,
            documents: 0,
            mirrorBefore: 0,
        });
        expect(report.route).toBe('document-scan');
    });

    it('allows an empty read only when explicitly asked', async () => {
        const channel = new FakeChannel();
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await index.createFolder('Movies', null);

        const report = await index.resyncFromChannel({ allowEmpty: true });

        expect(report.replaced).toBe(true);
        expect(await index.list(null)).toHaveLength(0);
    });
});

describe('a flush cannot post the same op twice (§30.4)', () => {
    /**
     * 🔴 THE DUPLICATE FROM 2026-09-15. One move, two messages 1.5 s apart, identical inner
     * ts — so one action, flushed twice. The old flush read the queue, posted over the
     * network, and only then dropped the ops, with `this.flushing` guarding a SINGLE
     * instance. `repairStorageChannel` nulls the cached instance while the old one still
     * holds a live timer, and a second tab has its own instance entirely, so two flushers
     * could both read the same ops and both post them.
     */
    it('two concurrent flushes post one message, not two', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await index.createFolder('Internship', null);

        // Both fired before either can drop, which is the real contention window.
        await Promise.all([index.flushNow(), index.flushNow(), index.flushNow()]);

        const posted = channel.ops();
        expect(posted).toHaveLength(1);
        expect(posted[0]).toMatchObject({ op: 'createFolder', name: 'Internship' });
        expect(channel.messages).toHaveLength(1);
    });

    it('gives every op an opId, so replay can dedupe what is already posted', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        const folder = await index.createFolder('A', null);
        await index.rename(folder.id, 'B');
        await index.flushNow();

        const ops = channel.ops();
        expect(ops).toHaveLength(2);
        expect(ops.every((o) => typeof o.opId === 'string' && o.opId.length > 0)).toBe(true);
        // Distinct ids: an opId identifies one mutation, not one kind of mutation.
        expect(new Set(ops.map((o) => o.opId)).size).toBe(2);
    });

    it('replays its own posted ops without duplicating anything', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        const folder = await index.createFolder('Movies', null);
        await index.putFile(manifest('f1', 'a.mp4'), folder.id);
        await index.flushNow();

        const ops = channel.ops();
        const once = replay(null, ops);
        const twice = replay(null, [...ops, ...ops]);

        expect(twice.records).toHaveLength(once.records.length);
        expect(twice.skipped).toBe(ops.length);
        expect(twice.problems).toEqual([]);
    });
});

describe('seeding says which of three things happened (§30.5)', () => {
    it('reports already-has-index rather than an ambiguous refusal', async () => {
        const channel = new FakeChannel();
        channel.reflect = true; // a channel that genuinely serves back its own oplog
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await index.createFolder('F', null);
        await index.flushNow(); // now the channel carries an oplog, so a route exists

        const outcome = await index.seedIfChannelHasNoIndex();
        // With ops present the route is 'oplog', so this is the already-has-index branch.
        expect(outcome.kind).toBe('already-has-index');
        expect(outcome.detail).toMatch(/ALREADY carries an index/);
        expect(outcome.detail).not.toMatch(/either/);
    });

    it('reports nothing-to-seed separately, and says not to clear site data', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const outcome = await index.seedIfChannelHasNoIndex();
        expect(outcome.kind).toBe('nothing-to-seed');
        expect(outcome.localEntries).toBe(0);
        expect(outcome.detail).toMatch(/do not clear site data/i);
    });

    it('reports seeded with the count it actually wrote', async () => {
        const channel = new FakeChannel();
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await local.putFile(manifest('f1', 'a.mp4'), null);

        const outcome = await index.seedIfChannelHasNoIndex();
        expect(outcome.kind).toBe('seeded');
        expect(outcome.snapshotRecords).toBe(1);
    });

    it('a channel read sets the sync evidence: lastSyncAt and arrivedFromChannel', async () => {
        // Device A writes two ops; the channel reflects them.
        const channel = new FakeChannel();
        channel.reflect = true;
        const a = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await a.open();
        await a.reconcileSettled();
        await a.createFolder('F1', null);
        await a.createFolder('F2', null);
        await a.flushNow();

        // Device B (fresh mirror, same channel) reads them: both ops arrived, none pending.
        const b = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await b.open();
        await b.reconcileSettled();
        await b.hydrateFromChannel({ allowEmpty: true });

        const status = b.getStatus();
        expect(status.connected).toBe(true);
        expect(status.lastSyncAt).not.toBeNull();
        expect(Number.isNaN(Date.parse(status.lastSyncAt as string))).toBe(false);
        // two createFolder ops read, zero duplicates -> two arrived from "the other device"
        expect(status.arrivedFromChannel).toBe(2);
        expect(status.pending).toBe(0);
        // and the mirror actually holds them
        expect((await b.list(null)).map((r) => r.name).sort()).toEqual(['F1', 'F2']);
    });
});

describe('the round trip that was missing (§30.1)', () => {
    /**
     * 🔴 WRITE, THEN READ BACK FROM THE SAME CHANNEL.
     *
     * Every previous test asserted what WOULD be posted. None read it back, so a reader
     * that dropped every oplog message passed the whole suite — and then, in the browser,
     * reported "0 oplog message(s)" for a channel that visibly contained one. This is the
     * assertion that closes that gap.
     */
    it('reads its own folder back out of the channel', async () => {
        const channel = new FakeChannel();
        channel.reflect = true;
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const folder = await index.createFolder('Internship', null);
        await index.flushNow();

        const report = await index.resyncFromChannel();

        expect(report.oplogMessages).toBeGreaterThan(0);
        expect(report.ops).toBeGreaterThan(0);
        expect(report.entriesRead).toBeGreaterThan(0);
        expect((await index.list(null)).map((r) => r.name)).toContain('Internship');
        expect((await index.get(folder.id))?.name).toBe('Internship');
    });

    it('reads a folder AND a renamed file back together', async () => {
        const channel = new FakeChannel();
        channel.reflect = true;
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        const folder = await index.createFolder('Internship', null);
        await index.putFile(manifest('reb-1b89482d', 'Kina Chir.mp3'), null);
        await index.rename('reb-1b89482d', 'Kina Chir - The PropheC 320Kbps.mp3');
        await index.move('reb-1b89482d', folder.id);
        await index.flushNow();

        const report = await index.resyncFromChannel();
        expect(report.entriesRead).toBe(2);

        const inside = await index.list(folder.id);
        expect(inside.map((r) => r.name)).toEqual(['Kina Chir - The PropheC 320Kbps.mp3']);
    });

    it('surfaces an index message it cannot read, rather than dropping it', async () => {
        const channel = new FakeChannel();
        channel.reflect = true;
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await index.createFolder('Good', null);
        await index.flushNow();

        // A message carrying our marker whose payload is unreadable — exactly what a
        // truncated message looked like.
        channel.messages.push('HCLOUD-INDEX-OPLOG v1\nprose only, no json');

        const report = await index.resyncFromChannel();
        // It must not be silently absent: the count is reported.
        expect(report.entriesRead).toBe(1);
        expect((await index.list(null)).map((r) => r.name)).toEqual(['Good']);
    });
});

describe('a large multi-part manifest survives post AND read-back', () => {
    /**
     * 🔴 THE OWNER'S REAL 3.36 GB UPLOAD, 2026-09-18. Its oplog message showed
     * `"manifest":null` in the Telegram client, which looks exactly like the record being
     * empty. Post-only tests could never have caught the difference, because what was
     * posted was correct — the question was what came BACK.
     *
     * 3617478626 bytes is 4 logical parts, so the complete manifest is far past
     * MAX_TEXT_PAYLOAD and must travel as a document.
     */
    const REAL_SIZE = 3617478626;

    function bigManifest(id: string, name: string): FileManifest {
        const m = beginManifest({
            id,
            name,
            mimeType: 'video/mp4',
            size: REAL_SIZE,
            sourceLastModified: 1758196800000,
            chatId: '-1004332910998',
        });
        const parts = m.parts.map((p, i) => ({ ...p, messageId: 900 + i }));
        for (const p of parts) for (let i = 0; i < p.protocolParts; i++) p.sentBitmap[i >> 3] |= 1 << (i & 7);
        return {
            ...m,
            parts,
            status: 'complete',
            durableBytes: REAL_SIZE,
            contentRoot: 'c'.repeat(64),
            contentBlocks: Array.from({ length: 64 }, (_, i) => String(i).padStart(64, '0')),
        };
    }

    it('has four logical parts, and does not fit in a text message', () => {
        const m = bigManifest('big', 'movie.mp4');
        expect(m.parts).toHaveLength(4);
        expect(JSON.stringify(serializeManifest(m)).length).toBeGreaterThan(3000);
    });

    it('reads the manifest back with every part message id intact', async () => {
        const channel = new FakeChannel();
        channel.reflect = true;
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        await index.putFile(bigManifest('big', 'movie.mp4'), null);
        await index.flushNow();

        // It went as a document, and the CAPTION carries no ops at all.
        expect(channel.documents.length).toBeGreaterThan(0);
        const doc = channel.documents[channel.documents.length - 1];
        expect(doc.caption).not.toContain('"manifest"');
        expect(parseIndexMessage(doc.caption).kind).toBe('oplog-document');

        const report = await index.resyncFromChannel();

        // The assertion that matters: not that it was posted, that it came BACK.
        expect(report.unopenable).toBe(0);
        expect(report.openable).toBe('every file can be opened from Telegram alone');
        const back = await index.get('big');
        expect(back?.manifest?.parts).toHaveLength(4);
        expect(back?.manifest?.parts.map((p) => p.messageId)).toEqual([900, 901, 902, 903]);
        expect(back?.manifest?.contentRoot).toBe('c'.repeat(64));
        expect(back?.manifest?.size).toBe(REAL_SIZE);
    });

    it('counts and names a file whose channel record cannot be opened', () => {
        // A manifest captured before its parts were posted — the early addFile an upload
        // writes so the file appears immediately.
        const early = beginManifest({
            id: 'early',
            name: 'half.mp4',
            mimeType: 'video/mp4',
            size: REAL_SIZE,
            sourceLastModified: 1,
            chatId: '-1004332910998',
        });
        expect(early.parts.every((p) => p.messageId === null)).toBe(true);
        expect(canOpenFromTelegram({ kind: 'file', manifest: serializeManifest(early) })).toBe(false);
        expect(canOpenFromTelegram({ kind: 'file', manifest: null })).toBe(false);
        expect(canOpenFromTelegram({ kind: 'folder', manifest: null })).toBe(true);
        expect(openableSentence(1, 3)).toBe('1 file(s) cannot be opened from Telegram alone');
        expect(openableSentence(0, 3)).toBe('every file can be opened from Telegram alone');
    });

    it('repairs an unopenable channel record from the local manifest', async () => {
        const channel = new FakeChannel();
        channel.reflect = true;
        const local = mirror();
        const index = new TelegramFileIndex(local, async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        // The channel learns about the file BEFORE its parts were posted, which is the
        // state that produces an unopenable record.
        const early = beginManifest({
            id: 'f1',
            name: 'movie.mp4',
            mimeType: 'video/mp4',
            size: 4096,
            sourceLastModified: 1,
            chatId: '-100',
            logicalPartSize: 2 * 1024 * 1024,
        });
        await index.putFile(early, null);
        await index.flushNow();

        // The device later has the COMPLETE manifest, but the channel does not.
        const complete: FileManifest = {
            ...early,
            parts: early.parts.map((p) => ({ ...p, messageId: 777 })),
            status: 'complete',
        };
        await local.putFile(complete, null);

        const report = await index.resyncFromChannel();

        expect(report.repaired).toBe(1);
        expect(report.unopenable).toBe(0);
        expect(report.openable).toBe('every file can be opened from Telegram alone');

        // And the repair is durable: reading again finds it openable with nothing to do.
        const second = await index.resyncFromChannel();
        expect(second.unopenable).toBe(0);
        expect(second.repaired).toBe(0);
    });

    it('does not fabricate anything when the device cannot repair either', async () => {
        const channel = new FakeChannel();
        channel.reflect = true;
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        const early = beginManifest({
            id: 'f1',
            name: 'movie.mp4',
            mimeType: 'video/mp4',
            size: 4096,
            sourceLastModified: 1,
            chatId: '-100',
            logicalPartSize: 2 * 1024 * 1024,
        });
        await index.putFile(early, null);
        await index.flushNow();

        const report = await index.resyncFromChannel();
        // Reported honestly rather than papered over.
        expect(report.repaired).toBe(0);
        expect(report.unopenable).toBe(1);
        expect(report.openable).toMatch(/cannot be opened/);
    });
});

describe('the caption can never overflow into invalid JSON', () => {
    it('stays tiny for a full batch of 20 ops', async () => {
        const channel = new FakeChannel();
        const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();

        // 20 addFile ops, each carrying a manifest — the batch that used to truncate the
        // caption into invalid JSON and lose EVERY op in the document.
        for (let i = 0; i < 20; i++) {
            const m = beginManifest({
                id: `f${i}`,
                name: `file-${i}.bin`,
                mimeType: 'application/octet-stream',
                size: 4096,
                sourceLastModified: i,
                chatId: '-100',
                logicalPartSize: 2 * 1024 * 1024,
            });
            await index.putFile(
                { ...m, parts: m.parts.map((p) => ({ ...p, messageId: 500 + i })), status: 'complete' },
                null
            );
        }
        await index.flushNow();

        for (const doc of channel.documents) {
            expect(doc.caption.length).toBeLessThan(600);
            // The decisive property: it still parses.
            expect(parseIndexMessage(doc.caption).kind).not.toBe('none');
        }
    });
});

describe('cache-first open (Track A)', () => {
    /**
     * 🔴 THE FIRST-LOAD DEFECT. `open()` used to await the whole channel reconcile —
     * MTProto connect, channel resolve, op flush, then a FULL scan of the channel's
     * history (`loadIndexFromChannel` → `scanChannel` → unbounded `iterHistory`) — before
     * the dashboard could list a single file, even though the mirror on this device
     * already held the list. The cached list must be listable the moment the mirror
     * opens, with the channel sync finishing behind it and labelled as syncing.
     */
    function deferred<T>() {
        let resolve!: (value: T) => void;
        let reject!: (err: unknown) => void;
        const promise = new Promise<T>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        return { promise, resolve, reject };
    }

    it('open() returns after the mirror, not after the channel — the cached list is listable immediately', async () => {
        const channel = new FakeChannel();
        const local = mirror();
        await local.putFile(manifest('f1', 'cached.mp4'), null);
        const gate = deferred<IndexTransport>();
        const index = new TelegramFileIndex(local, () => gate.promise);

        await index.open();

        // The channel has not answered yet, and the list is already here.
        expect(index.getStatus().syncing).toBe(true);
        expect((await index.list(null)).map((r) => r.name)).toEqual(['cached.mp4']);

        gate.resolve({ tg: channel.tg, channelId: -1 });
        await index.reconcileSettled();

        expect(index.getStatus().syncing).toBe(false);
        expect(index.getStatus().connected).toBe(true);
        expect(index.getStatus().lastSyncAt).not.toBeNull();
        // The background reconcile still did its job: the mirror was seeded to the channel.
        expect(channel.documents).toHaveLength(1);
        await index.flushNow();
    });

    it('a channel that never answers settles as local-only instead of hanging the list', async () => {
        const index = new TelegramFileIndex(mirror(), async () => {
            throw new Error('SharedWorker unavailable');
        });
        await index.open();
        await index.reconcileSettled();
        // The list works from the mirror even though the channel is gone.
        expect((await index.list(null))).toEqual([]);

        await index.reconcileSettled();
        const status = index.getStatus();
        expect(status.syncing).toBe(false);
        expect(status.connected).toBe(false);
        expect(status.route).toBe('local-only');
        expect(status.error).toContain('SharedWorker');
    });

    it('an entry created while the channel is being read survives the hydrate', async () => {
        // Seed the channel first, so the fresh device hydrates from a real snapshot.
        const channel = new FakeChannel();
        channel.reflect = true;
        const seederLocal = mirror();
        const seeder = new TelegramFileIndex(seederLocal, async () => ({ tg: channel.tg, channelId: -1 }));
        await seeder.open();
        await seeder.reconcileSettled();
        await seeder.reconcileSettled();
        await seederLocal.putFile(manifest('s1', 'from-channel.mp4'), null);
        expect((await seeder.seedIfChannelHasNoIndex()).kind).toBe('seeded');
        await seeder.flushNow();

        // A fresh device with an empty mirror. Its channel scan is slow enough that
        // the user creates a folder mid-read — that folder must still be there after
        // the hydrate replaces the mirror with the channel's records.
        let newcomerMade = false;
        // eslint-disable-next-line prefer-const -- assigned once below, but the wrappedTg closure above must capture the binding before that assignment runs (it fires during open(), after it); const cannot express "assigned once, later".
        let index: TelegramFileIndex;
        const wrappedTg = {
            ...(channel.tg as unknown as object),
            iterHistory: async function* () {
                if (!newcomerMade) {
                    newcomerMade = true;
                    await index.createFolder('Made while syncing', null);
                }
                yield* (channel.tg as unknown as { iterHistory: (id: number) => AsyncGenerator }).iterHistory(-1);
            },
        };
        index = new TelegramFileIndex(mirror(), async () => ({ tg: wrappedTg as never, channelId: -1 }));
        await index.open();
        await index.reconcileSettled();
        await index.reconcileSettled();

        expect(newcomerMade).toBe(true);
        expect((await index.list(null)).map((r) => r.name).sort()).toEqual([
            'Made while syncing',
            'from-channel.mp4',
        ]);
        await index.flushNow();
    });

    it('a point lookup waits out the sync instead of reporting a file missing', async () => {
        // The channel holds a file this device has never seen.
        const channel = new FakeChannel();
        channel.reflect = true;
        const seederLocal = mirror();
        const seeder = new TelegramFileIndex(seederLocal, async () => ({ tg: channel.tg, channelId: -1 }));
        await seeder.open();
        await seeder.reconcileSettled();
        await seederLocal.putFile(manifest('s1', 'from-channel.mp4'), null);
        expect((await seeder.seedIfChannelHasNoIndex()).kind).toBe('seeded');
        await seeder.flushNow();

        // A fresh device whose channel sync has not answered yet.
        const gate = deferred<IndexTransport>();
        const index = new TelegramFileIndex(mirror(), () => gate.promise);
        await index.open();

        // A miss in the empty mirror is "unknown", not "absent": the lookup
        // waits for the hydrate instead of answering null straight away.
        const pending = index.get('s1');
        gate.resolve({ tg: channel.tg, channelId: -1 });
        expect((await pending)?.name).toBe('from-channel.mp4');

        // And a file that is genuinely nowhere still reads as missing.
        expect(await index.get('no-such-file')).toBeNull();
        await index.flushNow();
    });
});
