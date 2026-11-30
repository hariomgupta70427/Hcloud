import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryStore, LocalFileIndex } from '@/index/localFileIndex';
import { TelegramFileIndex } from '@/index/telegramFileIndex';
import { pendingOps } from '@/index/pendingOps';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';

/**
 * REPRODUCTION (Track A, feedback round 3, item 1): "Move to Trash is broken —
 * tried multiple times and nothing lands in Trash."
 *
 * Drives the REAL write path (TelegramFileIndex over a reflective fake channel,
 * the same harness as telegramFileIndex.test.ts) through the journeys the live
 * app actually takes after a trash: the 1.5 s delayed flush, the auto-sync
 * re-read (resyncFromChannel) and a channel re-read that starts while the
 * trash op has not posted yet.
 */

class FakeChannel {
    messages: string[] = [];
    documents: Array<{ caption: string; body: string }> = [];
    nextId = 100;
    reflect = true;
    /** Flip to make the next channel post fail (flush-failure tests). */
    failSend = false;

    readonly tg = {
        sendText: async (_chat: unknown, text: string) => {
            if (this.failSend) throw new Error('boom');
            this.messages.push(text);
            return { id: this.nextId++ };
        },
        sendMedia: async (_chat: unknown, media: { file: Uint8Array; caption: string; type: string }) => {
            this.documents.push({ caption: media.caption, body: new TextDecoder().decode(media.file) });
            return { id: this.nextId++ };
        },
        pinMessage: async () => {},
        deleteMessagesById: async () => {},
        call: async () => {
            throw new Error('FakeChannel: unexpected call');
        },
        iterHistory: async function* (this: FakeChannel) {
            if (!this.reflect) return;
            const all: Array<{ id: number; text: string }> = [];
            for (const [i, text] of this.messages.entries()) all.push({ id: 100 + i, text });
            for (const [i, doc] of this.documents.entries()) all.push({ id: 500 + i, text: doc.caption });
            all.sort((a, b) => a.id - b.id);
            for (const msg of all) yield msg;
        }.bind(this),
        getFullChat: async () => ({ pinnedMsgId: null, title: 'HCloud Storage' }),
        getMessages: async function (this: FakeChannel, _chat: unknown, ids: number[]) {
            if (!this.reflect) return [null];
            const out: Array<{ id: number; text: string; media?: unknown } | null> = [];
            for (const id of ids) {
                const mi = id - 100;
                const di = id - 500;
                if (this.messages[mi] != null) out.push({ id, text: this.messages[mi] });
                else if (this.documents[di] != null) {
                    out.push({ id, text: this.documents[di].caption, media: { type: 'document', raw: { _: 'document' }, docIndex: di } });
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

function manifest(id: string, name: string): FileManifest {
    const m = beginManifest({ id, name, mimeType: 'video/mp4', size: 2048, sourceLastModified: 42, chatId: '-1004332910998' });
    return { ...m, contentRoot: 'a'.repeat(64), status: 'complete', durableBytes: 2048 };
}

beforeEach(() => {
    vi.resetModules();
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});

afterEach(async () => {
    await new Promise((r) => setTimeout(r, 0));
});

/** A populated mirror + channel, as the live app has after first load. */
async function seeded(channel: FakeChannel) {
    const index = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
    await index.open();
    await index.reconcileSettled();
    await index.putFile(manifest('f1', 'a.mp4'), null);
    await index.flushNow();
    expect(await index.listTrash()).toHaveLength(0);
    return index;
}

describe('trash reproduction', () => {
    it('baseline: trash lands in listTrash', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.trash('f1');
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        expect((await index.list(null)).map((e) => e.id)).toEqual([]);
    });

    it('trash survives the auto-sync re-read after the flush', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.trash('f1');
        await index.flushNow();
        await index.resyncFromChannel();
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
    });

    it('trash survives a reopen on the populated mirror', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.trash('f1');
        await index.flushNow();
        // A second open on the same mirror (new tab / reload): reconcile must not resurrect it.
        const again = new TelegramFileIndex(mirror(), async () => ({ tg: channel.tg, channelId: -1 }));
        // NOTE: a fresh in-memory mirror is empty, so this models hydrate-from-channel.
        await again.open();
        await again.reconcileSettled();
        expect((await again.listTrash()).map((e) => e.id)).toEqual(['f1']);
    });

    it('trash survives a channel re-read that runs while the trash op is still queued', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        // The user trashes; the op is queued and the flush is 1500 ms away.
        await index.trash('f1');
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        // A channel re-read (auto-sync / Sync button / a hydrate already in flight)
        // runs BEFORE the delayed flush posts the op: the channel still says untrashed.
        await index.hydrateFromChannel();
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        // Drain the queue so the next test starts clean (fake-indexeddb is shared).
        await index.flushNow();
    });

    it('a rename made mid-scan survives the hydrate too (not just trash)', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.rename('f1', 'renamed.mp4');
        await index.hydrateFromChannel();
        expect((await index.list(null)).map((e) => e.name)).toEqual(['renamed.mp4']);
        // Drain the queue so the next test starts clean (fake-indexeddb is shared).
        await index.flushNow();
    });

    it('queued trash converges: hydrate, then the delayed flush, then a resync', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.trash('f1');
        await index.hydrateFromChannel();
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        // The delayed flush now posts the op; a later re-read must agree.
        await index.flushNow();
        await index.resyncFromChannel();
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        expect((await index.list(null)).map((e) => e.id)).toEqual([]);
    });
});

describe('auto-save is immediate and silent (round 3, item 9)', () => {
    it('a rename is saved on this device before any flush — mirror first, channel second', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.rename('f1', 'renamed.mp4');
        // No flush has run: the new name is already what the mirror holds…
        expect((await index.list(null)).map((e) => e.name)).toEqual(['renamed.mp4']);
        // …and the op is durably queued, so a closed tab loses nothing.
        expect((await pendingOps()).map((p) => p.op.op)).toEqual(['rename']);
        // The channel only learns about it on the flush — that is the batching
        // window, not an unsaved state.
        expect(channel.messages).toHaveLength(1);
        // Drain the queue so the next test starts clean (fake-indexeddb is shared).
        await index.flushNow();
    });

    it('an upload completing is saved on this device before any flush', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        await index.putFile(manifest('f2', 'b.mp4'), null);
        expect((await index.list(null)).map((e) => e.id).sort()).toEqual(['f1', 'f2']);
        expect((await pendingOps()).map((p) => p.op.op)).toEqual(['addFile']);
        // Drain the queue so the next test starts clean (fake-indexeddb is shared).
        await index.flushNow();
    });

    it('a failed flush is the only failure state: it records why and keeps the op queued; recovery clears it', async () => {
        const channel = new FakeChannel();
        const index = await seeded(channel);
        channel.failSend = true;
        await index.rename('f1', 'renamed.mp4');
        await expect(index.flushNow()).rejects.toThrow('boom');
        expect(index.getStatus().flushError).toBe('boom');
        // The save itself stands: the mirror has the new name and the op is queued.
        expect((await index.list(null)).map((e) => e.name)).toEqual(['renamed.mp4']);
        expect((await pendingOps()).map((p) => p.op.op)).toEqual(['rename']);
        // The channel heals: the op posts, the queue drains, the failure clears.
        channel.failSend = false;
        await index.flushNow();
        expect(index.getStatus().flushError).toBeNull();
        expect(await pendingOps()).toHaveLength(0);
    });
});
