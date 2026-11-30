import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryStore, LocalFileIndex } from '@/index/localFileIndex';
import { TelegramFileIndex } from '@/index/telegramFileIndex';
import { parseIndexMessage, replay, type IndexOp } from '@/index/oplog';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';
import {
    createDestructiveFunnel,
    UNDO_WINDOW_MS,
    type FunnelClock,
} from '@/lib/destructiveOps';
import { clearPendingPurges } from '@/index/pendingPurges';

/**
 * REPRODUCTION (Batch 4E): "permanent delete is not happening".
 *
 * Move to Trash works and Restore works — what is broken is Delete forever.
 * The user confirms the purge, the toast says "deleted forever", and the file
 * is still in Trash afterwards.
 *
 * ROOT CAUSE (two defects in the same path):
 *
 * 1. The purge commit is deferred 10 s inside the funnel, and the funnel is
 *    in-memory only. The confirm handler toasts "deleted forever" immediately
 *    and never subscribes to the outcome — so a reload (or navigation) inside
 *    the 10 s window silently loses the purge, and a failed commit is never
 *    reported. Nothing durable records that a purge was confirmed.
 * 2. The purge never shows the undo bar (the handler never calls setPending),
 *    so the user cannot see — or cancel — the pending delete either.
 *
 * These tests drive the REAL path the app takes (TelegramFileIndex over a
 * reflective fake channel + the real funnel with a controllable clock) through
 * the journeys the live app takes after "Delete forever": confirm, reload
 * inside the window, reopen after the window, and a later sync.
 */

interface FileDoc {
    messageId: number;
    fileName: string;
    size: number;
    mimeType: string;
}

class FakeChannel {
    messages: string[] = [];
    documents: Array<{ caption: string; body: string }> = [];
    /** Posted part documents — the bytes a purge must delete from the channel. */
    fileDocs: FileDoc[] = [];
    /** Message ids passed to channel-aware deletion — the record of a real hard delete. */
    deleted: number[] = [];
    nextId = 100;
    reflect = true;
    /** Flip to make the Telegram deletion fail (FLOOD_WAIT, offline, …). */
    failDelete = false;

    readonly tg = {
        sendText: async (_chat: unknown, text: string) => {
            this.messages.push(text);
            return { id: this.nextId++ };
        },
        sendMedia: async (_chat: unknown, media: { file: Uint8Array; caption: string; type: string }) => {
            this.documents.push({ caption: media.caption, body: new TextDecoder().decode(media.file) });
            return { id: this.nextId++ };
        },
        pinMessage: async () => {},
        deleteMessagesById: async (_chatId: number, ids: number[]) => {
            if (this.failDelete) throw new Error('FLOOD_WAIT_60');
            this.deleted.push(...ids);
            // The documents really leave the channel.
            this.fileDocs = this.fileDocs.filter((d) => !ids.includes(d.messageId));
        },
        call: async () => {
            throw new Error('FakeChannel: unexpected call');
        },
        iterHistory: async function* (this: FakeChannel) {
            if (!this.reflect) return;
            const all: Array<{ id: number; text: string; media?: unknown }> = [];
            for (const [i, text] of this.messages.entries()) all.push({ id: 100 + i, text });
            for (const [i, doc] of this.documents.entries()) all.push({ id: 500 + i, text: doc.caption });
            for (const d of this.fileDocs) {
                all.push({
                    id: d.messageId,
                    text: '',
                    media: {
                        type: 'document',
                        fileName: d.fileName,
                        mimeType: d.mimeType,
                        raw: {
                            _: 'document',
                            id: d.messageId,
                            dcId: 1,
                            size: d.size,
                            date: 1_700_000_000,
                            mimeType: d.mimeType,
                            attributes: [{ _: 'documentAttributeFilename', fileName: d.fileName }],
                        },
                    },
                });
            }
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
                const fd = this.fileDocs.find((d) => d.messageId === id);
                if (this.messages[mi] != null) out.push({ id, text: this.messages[mi] });
                else if (this.documents[di] != null) {
                    out.push({
                        id,
                        text: this.documents[di].caption,
                        media: { type: 'document', raw: { _: 'document' }, docIndex: di },
                    });
                } else if (fd) {
                    out.push({ id, text: '', media: { type: 'document', raw: { _: 'document' } } });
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

/** A posted file: its one logical part is a document in the channel (message 700). */
function manifest(id: string, name: string): FileManifest {
    const m = beginManifest({
        id,
        name,
        mimeType: 'video/mp4',
        size: 2048,
        sourceLastModified: 42,
        chatId: '-1004332910998',
    });
    m.parts[0].messageId = 700;
    return { ...m, contentRoot: 'a'.repeat(64), status: 'complete', durableBytes: 2048 };
}

/** The funnel's clock, controllable so the 10 s window is asserted, not slept through. */
function manualClock() {
    let queue: Array<{ fn: () => void; at: number; handle: number }> = [];
    let now = 0;
    let h = 0;
    const clock: FunnelClock = {
        setTimer: (fn, ms) => {
            const handle = ++h;
            queue.push({ fn, at: now + ms, handle });
            return handle;
        },
        clearTimer: (handle) => {
            queue = queue.filter((t) => t.handle !== handle);
        },
    };
    return {
        clock,
        advance(ms: number) {
            now += ms;
            const due = queue.filter((t) => t.at <= now);
            queue = queue.filter((t) => t.at > now);
            due.forEach((t) => t.fn());
        },
    };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** Wall clock, controllable: the durable purge intent stores a wall-clock deadline. */
let wallNow = 1_000_000;

beforeEach(async () => {
    vi.resetModules();
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    // Batch 4I integration: the cached IDB connection defeats this file's
    // `new IDBFactory()` swap, so a confirmed purge intent leaks across
    // tests and later tests re-run an earlier test's purge. Clear the
    // durable intents up front so each test starts with none.
    await clearPendingPurges();
    wallNow = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => wallNow);
});

afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise((r) => setTimeout(r, 0));
});

/** A trashed file with posted bytes, as the live app has when the user opens Trash. */
async function trashed(channel: FakeChannel, m: LocalFileIndex) {
    const index = new TelegramFileIndex(m, async () => ({ tg: channel.tg, channelId: -1 }));
    await index.open();
    await index.reconcileSettled();
    channel.fileDocs.push({ messageId: 700, fileName: 'a.mp4', size: 2048, mimeType: 'video/mp4' });
    await index.putFile(manifest('f1', 'a.mp4'), null);
    await index.flushNow();
    await index.trash('f1');
    await index.flushNow();
    expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
    return index;
}

/**
 * The confirm handler's flow, as FilesPage wires it: persist the intent first
 * (so a reload inside the window cannot lose it), then the funnel defers the
 * irreversible step for its undo window.
 */
async function confirmPurge(index: TelegramFileIndex) {
    await index.requestPurge(['f1']);
    const { clock, advance } = manualClock();
    const funnel = createDestructiveFunnel(clock);
    const op = funnel.request({
        kind: 'purge',
        itemIds: ['f1'],
        commit: async () => {
            await index.executePurge(['f1']);
        },
    });
    return { op, advance };
}

describe('delete forever survives a reload inside the undo window', () => {
    it('the confirmed purge runs on the next open, and the file stays gone', async () => {
        const channel = new FakeChannel();
        const m = mirror();
        const index = await trashed(channel, m);

        // The user confirms "Delete forever" at wallNow.
        const { advance } = await confirmPurge(index);
        expect((await index.listPendingPurges()).map((p) => p.ids)).toEqual([['f1']]);

        // Reload BEFORE the 10 s window elapses: the funnel (in-memory) is gone
        // with the old tab, and its timer with it. A new index opens on the
        // same mirror and the same channel.
        const again = new TelegramFileIndex(m, async () => ({ tg: channel.tg, channelId: -1 }));
        // Seconds pass; the window elapses while the user is on the fresh tab.
        wallNow += UNDO_WINDOW_MS.purge + 1000;
        await again.open();
        await again.reconcileSettled();

        // The purge the user confirmed has now run — the file is gone from Trash…
        expect(await again.get('f1')).toBeNull();
        expect(await again.listTrash()).toHaveLength(0);
        // …its bytes are deleted from the channel…
        expect(channel.deleted).toContain(700);
        expect(channel.fileDocs).toHaveLength(0);
        // …the purge op reached the channel, so replay agrees the file is gone…
        // (flush first: the op is queued with the 1.5 s delayed flush.)
        await again.flushNow();
        expect(channel.ops().map((o) => o.op)).toContain('purge');
        expect(replay(null, channel.ops()).records).toHaveLength(0);
        // …and a later sync does NOT resurrect it from the surviving documents
        // (there are none left to adopt as orphans).
        await again.resyncFromChannel();
        expect(await again.get('f1')).toBeNull();
        expect((await again.list(null)).map((e) => e.name)).not.toContain('a.mp4');
        // The intent is consumed, not left to re-run.
        expect(await again.listPendingPurges()).toHaveLength(0);
        await again.flushNow();
        // Advancing the dead funnel's clock must not re-run anything.
        advance(UNDO_WINDOW_MS.purge + 1);
        await flush();
        expect(channel.ops().filter((o) => o.op === 'purge')).toHaveLength(1);
    });

    it('reopening inside the window re-arms the timer and the purge still runs', async () => {
        const channel = new FakeChannel();
        const m = mirror();
        const index = await trashed(channel, m);
        await confirmPurge(index);

        // Reload 9.5 s into the 10 s window: the purge must NOT run yet (the
        // user could still undo in this session), but it must run when the
        // window ends.
        wallNow += 9500;
        const again = new TelegramFileIndex(m, async () => ({ tg: channel.tg, channelId: -1 }));
        await again.open();
        await again.reconcileSettled();
        expect(await again.get('f1')).not.toBeNull();
        // Batch 4I integration (Track A item 1): mid-window the listing
        // reads as if the confirmed delete is gone — listTrash now excludes
        // a live pending purge — while the record itself is still there
        // (get('f1') above) until the window elapses and the commit runs.
        expect((await again.listTrash()).map((e) => e.id)).toEqual([]);

        // The rest of the window passes on the fresh tab (500 ms of it).
        await new Promise((r) => setTimeout(r, 2000));
        expect(await again.get('f1')).toBeNull();
        expect(channel.deleted).toContain(700);
        await again.flushNow();
    });

    it('undo inside the window cancels the durable intent — a later open does not purge', async () => {
        const channel = new FakeChannel();
        const m = mirror();
        const index = await trashed(channel, m);
        const { op } = await confirmPurge(index);

        expect(await op.undo()).toBe(true);
        await expect(op.settled).resolves.toEqual({ status: 'undone', kind: 'purge' });
        // The app clears the intent when the undo lands (undoPending).
        await index.cancelPendingPurge(['f1']);
        expect(await index.listPendingPurges()).toHaveLength(0);

        // A reload long after the window must NOT resurrect the purge.
        wallNow += UNDO_WINDOW_MS.purge + 60_000;
        const again = new TelegramFileIndex(m, async () => ({ tg: channel.tg, channelId: -1 }));
        await again.open();
        await again.reconcileSettled();
        expect((await again.listTrash()).map((e) => e.id)).toEqual(['f1']);
        expect(channel.deleted).toHaveLength(0);
        await again.flushNow();
    });
});

describe('delete forever in the same session (control)', () => {
    it('the deferred commit deletes documents, record and op once the window elapses', async () => {
        const channel = new FakeChannel();
        const m = mirror();
        const index = await trashed(channel, m);
        const { op, advance } = await confirmPurge(index);

        // Inside the window nothing has happened yet — that is the safety property.
        expect(await index.get('f1')).not.toBeNull();
        expect(channel.deleted).toHaveLength(0);

        advance(UNDO_WINDOW_MS.purge + 1);
        await expect(op.settled).resolves.toEqual({ status: 'committed', kind: 'purge' });
        expect(await index.get('f1')).toBeNull();
        expect(await index.listTrash()).toHaveLength(0);
        expect(channel.deleted).toEqual([700]);
        await index.flushNow();
        expect(channel.ops().map((o) => o.op)).toEqual(['addFile', 'trash', 'purge']);
        await index.resyncFromChannel();
        expect(await index.get('f1')).toBeNull();
        await index.flushNow();
    });

    it('a failed Telegram deletion keeps the record and reports failure — never a lying success', async () => {
        const channel = new FakeChannel();
        channel.failDelete = true;
        const m = mirror();
        const index = await trashed(channel, m);
        const { op, advance } = await confirmPurge(index);

        advance(UNDO_WINDOW_MS.purge + 1);
        const outcome = await op.settled;
        expect(outcome.status).toBe('failed');
        expect(outcome.kind).toBe('purge');
        // The record stays: deleting it while the bytes remain would orphan them,
        // and the file must still be in Trash for the user to retry.
        // Batch 4I integration (Track A item 1): in real time the commit runs
        // after the window elapsed, so the intent is no longer live — advance
        // past the window before reading the listing, or listTrash still
        // excludes the file for its live pending purge.
        wallNow += UNDO_WINDOW_MS.purge + 1;
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        expect(channel.ops().map((o) => o.op)).not.toContain('purge');
        // The intent stays queued for a later open, so the confirmed delete is
        // retried rather than silently dropped.
        expect(await index.listPendingPurges()).toHaveLength(1);
        await index.flushNow();
    });
});

describe('Track D — a re-armed resume timer must not purge after an undo', () => {
    it('telegram index: reconcile re-arms the timer, undo cancels, the armed timer must not fire', async () => {
        const channel = new FakeChannel();
        const m = mirror();
        const index = await trashed(channel, m);
        const { op } = await confirmPurge(index);

        // 9.5 s into the window a background reconcile re-arms the purge timer
        // (resumePendingPurges runs at the end of every reconcile, and the
        // reconcile started at open() can still be in flight when the user
        // confirms — the funnel timer and the resume timer then both exist).
        wallNow += 9500;
        await index.resumePendingPurges();

        // The user undoes inside the window: the funnel op is cancelled and
        // the durable intent is cleared — the file must survive.
        expect(await op.undo()).toBe(true);
        await index.cancelPendingPurge(['f1']);
        expect(await index.listPendingPurges()).toHaveLength(0);

        // The re-armed timer fires now (500 ms of window remained).
        await new Promise((r) => setTimeout(r, 1500));
        expect((await index.listTrash()).map((e) => e.id)).toEqual(['f1']);
        expect(await index.get('f1')).not.toBeNull();
        expect(channel.deleted).toHaveLength(0);
        await index.flushNow();
    });

    it('local index: the same re-armed timer must not purge after an undo', async () => {
        const m = mirror();
        await m.open();
        await m.putFile(manifest('f1', 'a.mp4'), null);
        await m.trash('f1');
        expect((await m.listTrash()).map((e) => e.id)).toEqual(['f1']);

        await m.requestPurge(['f1']);
        wallNow += 9500;
        await m.resumePendingPurges();
        await m.cancelPendingPurge(['f1']);
        expect(await m.listPendingPurges()).toHaveLength(0);

        await new Promise((r) => setTimeout(r, 1500));
        expect((await m.listTrash()).map((e) => e.id)).toEqual(['f1']);
        expect(await m.get('f1')).not.toBeNull();
    });
});
