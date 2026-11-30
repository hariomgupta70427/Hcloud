import { describe, it, expect } from 'vitest';
import type { TelegramClient } from '@mtcute/web';
import { HASH_BLOCK_SIZE, hashBlob } from '@/lib/contentHash';
import {
    PROTOCOL_PART_SIZE,
    beginManifest,
    bitmapCount,
    bitmapSet,
    type FileManifest,
} from '@/lib/fileManifest';
import {
    FLOOD_WAIT_MAX_RETRIES,
    FLOOD_WAIT_MAX_SLEEP_SEC,
    READ_STALL_TIMEOUT_MS,
    computeDurableBytes,
    deleteFileDocuments,
    floodWaitOptions,
    percentOf,
    resumePlan,
    resumeUpload,
    startUpload,
    readBackFromChannel,
    type PhaseProgress,
} from '@/services/accountStorage';

/**
 * Regression tests for the transfer readout and for 2.3b's resumable single pass.
 *
 * The readout tests exist because the first real run displayed this, in one frame,
 * during hashing:
 *
 *     hashing
 *     0 B / 323.4 MB · —
 *     100% · 0 of 339078874 bytes
 *
 * Two fields that had to agree were fed from different sources. These pin the
 * properties that make that impossible — every phase reports its OWN bytes, and the
 * percentage is derived from them rather than carried alongside them.
 *
 * The upload tests pin the property that actually matters for 2.3b: the root taken
 * during the single hash-and-send pass equals the root `hashBlob` computes over the
 * same bytes, including after an interruption and resume, and including when the
 * file is split across several logical parts.
 */

/** Test logical part: 2 MiB, so a 5 MiB file spans three parts without allocating 3 GiB. */
const TEST_LOGICAL_PART = 2 * HASH_BLOCK_SIZE;

/** A File-shaped stub carrying real bytes; jsdom's Blob.slice() has no arrayBuffer. */
function fakeFile(size: number, name = 'probe.bin'): File & { sliceCalls: number } {
    const bytes = new Uint8Array(size);
    // A varying pattern, so a mis-ordered or duplicated part changes the digest.
    for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 11)) & 0xff;
    const stub = {
        name,
        size,
        type: 'application/octet-stream',
        lastModified: 1_700_000_000_000,
        sliceCalls: 0,
        slice(start: number, end: number) {
            stub.sliceCalls++;
            return {
                // Uint8Array.slice copies, so .buffer is exactly the requested range.
                arrayBuffer: async () => bytes.slice(start, end).buffer,
            };
        },
        bytes,
    };
    return stub as unknown as File & { sliceCalls: number };
}

interface SentPart {
    fileId: string;
    filePart: number;
    totalParts: number;
    bytes: Uint8Array;
}

/**
 * Stands in for Telegram: accumulates big-file parts per file id, posts one message
 * per logical part, and serves the bytes back for read-back.
 */
class FakeTelegram {
    readonly sends: SentPart[] = [];
    /** Options passed to every `upload.saveBigFilePart` call (audit #2). */
    readonly saveOptions: unknown[] = [];
    /** Options passed to every `downloadAsIterable` call (audit #3). */
    readonly downloadOptions: unknown[] = [];
    readonly stored = new Map<string, Map<number, Uint8Array>>();
    readonly messages = new Map<number, { fileId: string; size: number }>();
    /** Every delete batch, as the ids it carried. */
    readonly deleteBatches: number[][] = [];
    readonly deleteByIdCalls: Array<{ chatId: number; ids: number[] }> = [];
    private nextMessageId = 100;
    /** Throw on the Nth saveBigFilePart (1-based). 0 disables. */
    failAtSend = 0;
    private sendCount = 0;
    /** Throw on the Nth document-deletion batch (1-based). 0 disables. */
    failAtDelete = 0;
    private deleteCount = 0;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    call = async (req: any, opts?: unknown): Promise<any> => {
        if (req._ === 'messages.deleteMessages') {
            this.deleteCount++;
            if (this.failAtDelete !== 0 && this.deleteCount === this.failAtDelete) {
                throw new Error('injected delete failure');
            }
            this.deleteBatches.push([...req.id]);
            return { _: 'messages.affectedMessages', pts: 0, ptsCount: 0 };
        }
        if (req._ !== 'upload.saveBigFilePart') throw new Error(`unexpected request ${req._}`);
        this.saveOptions.push(opts);
        this.sendCount++;
        if (this.failAtSend !== 0 && this.sendCount === this.failAtSend) {
            throw new Error('injected network failure');
        }
        const fileId = String(req.fileId);
        this.sends.push({
            fileId,
            filePart: req.filePart,
            totalParts: req.fileTotalParts,
            bytes: req.bytes.slice(),
        });
        let byPart = this.stored.get(fileId);
        if (!byPart) {
            byPart = new Map();
            this.stored.set(fileId, byPart);
        }
        byPart.set(req.filePart, req.bytes.slice());
        return true;
    };

    deleteMessagesById = async (chatId: number, ids: number[]): Promise<void> => {
        this.deleteCount++;
        if (this.failAtDelete !== 0 && this.deleteCount === this.failAtDelete) {
            throw new Error('injected delete failure');
        }
        this.deleteByIdCalls.push({ chatId, ids: [...ids] });
        this.deleteBatches.push([...ids]);
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sendMedia = async (_chatId: unknown, media: any): Promise<{ id: number }> => {
        const fileId = String(media.file.id);
        const byPart = this.stored.get(fileId);
        if (!byPart) throw new Error(`sendMedia for unknown file id ${fileId}`);
        if (byPart.size !== media.file.parts) {
            throw new Error(`sendMedia says ${media.file.parts} parts but ${byPart.size} were saved`);
        }
        let size = 0;
        for (const b of byPart.values()) size += b.length;
        const id = this.nextMessageId++;
        this.messages.set(id, { fileId, size });
        return { id };
    };

    getMessages = async (_chatId: unknown, ids: number[]) => {
        const rec = this.messages.get(ids[0]);
        if (!rec) return [undefined];
        return [{ media: { type: 'document', fileId: `fid-${ids[0]}`, __src: rec } }];
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    downloadAsIterable = (media: any, opts?: unknown): AsyncIterable<Uint8Array> => {
        this.downloadOptions.push(opts);
        const rec = media.__src as { fileId: string; size: number };
        const byPart = this.stored.get(rec.fileId);
        if (!byPart) throw new Error('download of unknown file');
        return {
            async *[Symbol.asyncIterator]() {
                for (const idx of [...byPart.keys()].sort((a, b) => a - b)) {
                    yield byPart.get(idx)!;
                }
            },
        };
    };

    asClient(): TelegramClient {
        return this as unknown as TelegramClient;
    }
}

function collector(): { samples: PhaseProgress[]; onPhase: (p: PhaseProgress) => void } {
    const samples: PhaseProgress[] = [];
    return { samples, onPhase: (p) => samples.push({ ...p }) };
}

const noSave = async () => {};

describe('percentOf', () => {
    it('floors, so 100% only ever means finished', () => {
        expect(percentOf(999, 1000)).toBe(99);
        expect(percentOf(9996, 10000)).toBe(99);
        expect(percentOf(1000, 1000)).toBe(100);
    });

    it('reports 0 rather than NaN for a phase with no byte measure', () => {
        expect(percentOf(0, 0)).toBe(0);
    });

    it('never exceeds 100 even if a source over-reports', () => {
        expect(percentOf(1200, 1000)).toBe(100);
    });
});

describe('single-pass upload', () => {
    const size = 5 * HASH_BLOCK_SIZE + 12345;

    it('produces the same root as hashing the file separately', async () => {
        const file = fakeFile(size);
        const tg = new FakeTelegram();
        const { onPhase } = collector();

        const { manifest } = await startUpload(
            tg.asClient(), -1001, file, onPhase, () => {}, TEST_LOGICAL_PART, noSave
        );
        const reference = await hashBlob(fakeFile(size));

        expect(manifest.contentRoot).toBe(reference.root);
        expect(manifest.contentBlocks).toEqual(reference.blocks);
        expect(manifest.status).toBe('complete');
        expect(manifest.durableBytes).toBe(size);
    });

    it('reads the file exactly once', async () => {
        const file = fakeFile(size);
        const tg = new FakeTelegram();
        await startUpload(tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave);
        // One slice per hash block and no more: hashing and sending share the pass.
        expect(file.sliceCalls).toBe(Math.ceil(size / HASH_BLOCK_SIZE));
    });

    it('sends every byte exactly once, in 512 KiB protocol parts', async () => {
        const file = fakeFile(size);
        const tg = new FakeTelegram();
        const { manifest } = await startUpload(
            tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave
        );

        const totalSent = tg.sends.reduce((n, s) => n + s.bytes.length, 0);
        expect(totalSent).toBe(size);
        const keys = tg.sends.map((s) => `${s.fileId}#${s.filePart}`);
        expect(new Set(keys).size).toBe(keys.length);
        for (const s of tg.sends) expect(s.bytes.length).toBeLessThanOrEqual(PROTOCOL_PART_SIZE);
        expect(manifest.parts.every((p) => bitmapCount(p.sentBitmap, p.protocolParts) === p.protocolParts)).toBe(true);
    });

    it('splits at the logical part size and posts one message per part, in order', async () => {
        const file = fakeFile(size);
        const tg = new FakeTelegram();
        const { manifest } = await startUpload(
            tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave
        );

        expect(manifest.parts).toHaveLength(3);
        expect(manifest.parts.map((p) => p.size)).toEqual([
            TEST_LOGICAL_PART, TEST_LOGICAL_PART, size - 2 * TEST_LOGICAL_PART,
        ]);
        const ids = manifest.parts.map((p) => p.messageId);
        expect(ids.every((id) => id !== null)).toBe(true);
        expect(ids).toEqual([...ids].sort((a, b) => (a as number) - (b as number)));
        // Each logical part is its own Telegram file, so each has its own file id.
        expect(new Set(manifest.parts.map((p) => p.fileId)).size).toBe(3);
    });

    it('gives the same root whatever the logical part size, so the layout is not in the digest', async () => {
        const one = await startUpload(
            new FakeTelegram().asClient(), -1001, fakeFile(size), () => {}, () => {},
            64 * HASH_BLOCK_SIZE, noSave
        );
        const many = await startUpload(
            new FakeTelegram().asClient(), -1001, fakeFile(size), () => {}, () => {},
            TEST_LOGICAL_PART, noSave
        );
        expect(one.manifest.parts).toHaveLength(1);
        expect(many.manifest.parts).toHaveLength(3);
        expect(one.manifest.contentRoot).toBe(many.manifest.contentRoot);
    });

    it('refuses a zero-byte file instead of hanging on a part that cannot be posted', async () => {
        await expect(
            startUpload(new FakeTelegram().asClient(), -1001, fakeFile(0), () => {}, () => {},
                TEST_LOGICAL_PART, noSave)
        ).rejects.toThrow(/zero-byte/);
    });

    it('reports hashing and uploading separately, both against their own bytes', async () => {
        const { samples, onPhase } = collector();
        await startUpload(
            new FakeTelegram().asClient(), -1001, fakeFile(size), onPhase, () => {},
            TEST_LOGICAL_PART, noSave
        );
        for (const phase of ['hashing', 'uploading'] as const) {
            const rows = samples.filter((s) => s.phase === phase);
            expect(rows.length, `${phase} never reported`).toBeGreaterThan(0);
            expect(rows[rows.length - 1].bytes).toBe(size);
            expect(rows[rows.length - 1].total).toBe(size);
        }
        for (const s of samples) {
            if (percentOf(s.bytes, s.total) === 100) {
                expect(s.bytes, `${s.phase} claimed 100%`).toBe(s.total);
            }
        }
    });
});

describe('resume', () => {
    const size = 5 * HASH_BLOCK_SIZE + 12345;

    /** Run an upload that dies partway, and hand back what survived. */
    async function interrupted(failAtSend: number): Promise<{
        tg: FakeTelegram;
        manifest: FileManifest;
        saved: FileManifest[];
    }> {
        const tg = new FakeTelegram();
        tg.failAtSend = failAtSend;
        const saved: FileManifest[] = [];
        const save = async (m: FileManifest) => {
            // Snapshot, because the loop keeps mutating the live object.
            saved.push(structuredClone(m));
        };
        let manifest: FileManifest | null = null;
        try {
            await startUpload(
                tg.asClient(), -1001, fakeFile(size), () => {}, () => {},
                TEST_LOGICAL_PART, save
            );
        } catch {
            manifest = saved[saved.length - 1];
        }
        if (!manifest) throw new Error('expected the injected failure to abort the upload');
        return { tg, manifest, saved };
    }

    it('completes an interrupted upload with the same root', async () => {
        const { tg, manifest } = await interrupted(5);
        expect(manifest.status).toBe('uploading');
        expect(manifest.durableBytes).toBeLessThan(size);

        tg.failAtSend = 0;
        const { manifest: done } = await resumeUpload(
            tg.asClient(), fakeFile(size), structuredClone(manifest), () => {}, () => {}, noSave
        );

        const reference = await hashBlob(fakeFile(size));
        expect(done.contentRoot).toBe(reference.root);
        expect(done.contentBlocks).toEqual(reference.blocks);
        expect(done.status).toBe('complete');
    });

    it('never re-sends a part Telegram already acknowledged', async () => {
        const { tg, manifest } = await interrupted(5);
        const before = new Set(
            tg.sends.map((s) => `${s.fileId}#${s.filePart}`)
        );
        const sendsBefore = tg.sends.length;

        tg.failAtSend = 0;
        await resumeUpload(
            tg.asClient(), fakeFile(size), structuredClone(manifest), () => {}, () => {}, noSave
        );

        const after = tg.sends.slice(sendsBefore).map((s) => `${s.fileId}#${s.filePart}`);
        const resent = after.filter((k) => before.has(k));
        expect(resent, `re-sent already-acknowledged parts: ${resent.join(', ')}`).toEqual([]);
    });

    it('re-reads only from the frontier, not from the start of the file', async () => {
        const { tg, manifest } = await interrupted(9);
        const frontier = computeDurableBytes(manifest);
        expect(frontier).toBeGreaterThan(0);

        tg.failAtSend = 0;
        const file = fakeFile(size);
        await resumeUpload(tg.asClient(), file, structuredClone(manifest), () => {}, () => {}, noSave);

        // Reads cover the frontier..EOF range and nothing below it.
        expect(file.sliceCalls).toBe(Math.ceil((size - frontier) / HASH_BLOCK_SIZE));
    });

    it('reports what it will skip before doing it', async () => {
        const { manifest } = await interrupted(9);
        const plan = resumePlan(manifest);
        expect(plan.totalParts).toBe(
            manifest.parts.reduce((n, p) => n + p.protocolParts, 0)
        );
        expect(plan.ackedParts).toBeGreaterThan(0);
        expect(plan.ackedParts).toBeLessThan(plan.totalParts);
        expect(plan.durableBytes).toBe(computeDurableBytes(manifest));
    });

    it('refuses a different file rather than splicing two together', async () => {
        const { tg, manifest } = await interrupted(5);
        tg.failAtSend = 0;
        const other = fakeFile(size, 'other.bin');
        (other as unknown as { lastModified: number }).lastModified = 1;
        await expect(
            resumeUpload(tg.asClient(), other, structuredClone(manifest), () => {}, () => {}, noSave)
        ).rejects.toThrow(/does not match the interrupted upload/);
    });

    it('refuses a torn record whose digests and bitmaps disagree', async () => {
        const m = beginManifest({
            id: 'torn', name: 'probe.bin', mimeType: '', size,
            sourceLastModified: 1_700_000_000_000, chatId: '-1001',
            logicalPartSize: TEST_LOGICAL_PART,
        });
        // Acknowledge a whole hash block's worth of parts but record no digests.
        bitmapSet(m.parts[0].sentBitmap, 0);
        bitmapSet(m.parts[0].sentBitmap, 1);
        await expect(
            resumeUpload(new FakeTelegram().asClient(), fakeFile(size), m, () => {}, () => {}, noSave)
        ).rejects.toThrow(/torn record/);
    });
});

describe('read-back', () => {
    const size = 5 * HASH_BLOCK_SIZE + 12345;

    it('reassembles logical parts in order and matches the source root', async () => {
        const tg = new FakeTelegram();
        const { manifest } = await startUpload(
            tg.asClient(), -1001, fakeFile(size), () => {}, () => {}, TEST_LOGICAL_PART, noSave
        );

        const { hash, provenance } = await readBackFromChannel(
            tg.asClient(), manifest, () => {}, () => {}
        );
        expect(hash.byteLength).toBe(size);
        expect(hash.root).toBe(manifest.contentRoot);
        expect(hash.blocks).toEqual(manifest.contentBlocks);
        // Provenance names every message the bytes came from.
        for (const p of manifest.parts) expect(provenance).toContain(`messageId=${p.messageId}`);
    });

    it('refuses a manifest with an unposted part instead of hashing a hole', async () => {
        const tg = new FakeTelegram();
        const { manifest } = await startUpload(
            tg.asClient(), -1001, fakeFile(size), () => {}, () => {}, TEST_LOGICAL_PART, noSave
        );
        manifest.parts[1].messageId = null;
        await expect(
            readBackFromChannel(tg.asClient(), manifest, () => {}, () => {})
        ).rejects.toThrow(/never posted/);
    });
});

describe('deleteFileDocuments (§16 hard delete)', () => {
    /**
     * A manifest whose every logical part was posted as its own document, each with a
     * message id. 250 parts exercises the 100-per-call batching: 100 + 100 + 50.
     */
    function postedManifest(partCount: number): FileManifest {
        const m = beginManifest({
            id: 'big',
            name: 'big.bin',
            mimeType: 'application/octet-stream',
            size: partCount * TEST_LOGICAL_PART,
            sourceLastModified: 1,
            chatId: '-1004332910998',
            logicalPartSize: TEST_LOGICAL_PART,
        });
        expect(m.parts).toHaveLength(partCount);
        m.parts.forEach((p, i) => {
            p.messageId = 1000 + i;
        });
        return m;
    }

    it('uses mtcute channel-aware deletion for storage channel documents', async () => {
        const tg = new FakeTelegram();
        const m = postedManifest(2);

        await deleteFileDocuments(tg.asClient(), m, () => {});

        expect(tg.deleteByIdCalls).toEqual([
            { chatId: -1004332910998, ids: [1000, 1001] },
        ]);
    });

    it('deletes every posted part document, batched at 100 per call', async () => {
        const tg = new FakeTelegram();
        const m = postedManifest(250);
        const deleted = await deleteFileDocuments(tg.asClient(), m, () => {});
        expect(deleted).toBe(250);
        expect(tg.deleteBatches.map((b) => b.length)).toEqual([100, 100, 50]);
        expect(tg.deleteBatches.flat().sort((a, b) => a - b)).toEqual(
            m.parts.map((p) => p.messageId as number).sort((a, b) => a - b)
        );
    });

    it('skips parts that were never posted (interrupted upload) — they have no document', async () => {
        const tg = new FakeTelegram();
        const m = postedManifest(3);
        m.parts[1].messageId = null;
        const deleted = await deleteFileDocuments(tg.asClient(), m, () => {});
        expect(deleted).toBe(2);
        expect(tg.deleteBatches).toEqual([[1000, 1002]]);
    });

    it('refuses a manifest whose parts disagree about the chat — no wrong-chat delete', async () => {
        const tg = new FakeTelegram();
        const m = postedManifest(2);
        m.parts[1].chatId = '-1009999999999';
        await expect(deleteFileDocuments(tg.asClient(), m, () => {})).rejects.toThrow(/chat/);
        expect(tg.deleteBatches).toEqual([]);
    });

    it('propagates a failed delete batch, so the caller keeps the record instead of orphaning bytes', async () => {
        const tg = new FakeTelegram();
        tg.failAtDelete = 2; // first batch (100) goes, second fails
        const m = postedManifest(150);
        await expect(deleteFileDocuments(tg.asClient(), m, () => {})).rejects.toThrow(/injected delete failure/);
        expect(tg.deleteBatches).toEqual([m.parts.slice(0, 100).map((p) => p.messageId as number)]);
    });

    it('a manifest with no posted parts deletes nothing and needs no channel calls', async () => {
        const tg = new FakeTelegram();
        const m = beginManifest({
            id: 'x',
            name: 'x.bin',
            mimeType: 'application/octet-stream',
            size: TEST_LOGICAL_PART,
            sourceLastModified: 1,
            chatId: '-1004332910998',
            logicalPartSize: TEST_LOGICAL_PART,
        });
        expect(await deleteFileDocuments(tg.asClient(), m, () => {})).toBe(0);
        expect(tg.deleteBatches).toEqual([]);
    });
});

describe('bounded flood-wait retries (audit #2 upload, #3 read-back)', () => {
    const size = 5 * HASH_BLOCK_SIZE + 12345;

    it('floodWaitOptions is bounded: 5 retries, 300 s sleep cap — never Infinity', () => {
        expect(FLOOD_WAIT_MAX_RETRIES).toBe(5);
        expect(FLOOD_WAIT_MAX_SLEEP_SEC).toBe(300);
        expect(floodWaitOptions()).toEqual({ maxRetryCount: 5, floodSleepThreshold: 300 });
        expect(floodWaitOptions().maxRetryCount).not.toBe(Infinity);
        expect(floodWaitOptions().floodSleepThreshold).not.toBe(Infinity);
    });

    it('every saveBigFilePart call carries the bounded options, so a rate-limited upload fails loudly instead of stalling forever', async () => {
        const tg = new FakeTelegram();
        await startUpload(tg.asClient(), -1001, fakeFile(size), () => {}, () => {}, TEST_LOGICAL_PART, noSave);
        expect(tg.saveOptions.length).toBeGreaterThan(0);
        for (const opts of tg.saveOptions) {
            expect(opts).toEqual({ kind: 'upload', maxRetryCount: 5, floodSleepThreshold: 300 });
        }
    });

    it('read-back passes a stall timeout to downloadAsIterable, so a throttled read aborts instead of sleeping forever', async () => {
        expect(READ_STALL_TIMEOUT_MS).toBe(120_000);
        const tg = new FakeTelegram();
        const { manifest } = await startUpload(
            tg.asClient(), -1001, fakeFile(size), () => {}, () => {}, TEST_LOGICAL_PART, noSave
        );
        await readBackFromChannel(tg.asClient(), manifest, () => {}, () => {});
        expect(tg.downloadOptions.length).toBeGreaterThan(0);
        for (const opts of tg.downloadOptions) {
            expect(opts).toMatchObject({ partSize: 1024, stallTimeout: 120_000 });
        }
    });
});

/**
 * Track D, item 10a — cancel and pause must reach the transport.
 *
 * Audit #4's remainder: a "cancel" that only hid the row while the bytes
 * kept flowing would be a lie, and the queue Pause button only ever held the
 * NEXT file. The fix threads an AbortSignal through startUpload/resumeUpload/
 * runUpload into mtcute's own `abortSignal` call option (RpcCallOptions
 * carries one — verified in @mtcute/core's network-manager.d.ts), and a
 * PauseGate the read loop awaits before every block. These tests pin both
 * halves against fakes: no live Telegram is involved.
 */
describe('cancel — an AbortSignal stops bytes flowing, not just the row', () => {
    const size = 5 * HASH_BLOCK_SIZE + 12345;

    /**
     * A Telegram that never answers a part on its own: each save hangs until
     * its AbortSignal fires. If the signal never reaches the call, the test
     * times out instead of passing — that is the point.
     */
    class AbortableTelegram {
        readonly sends: Array<{ signal: AbortSignal | undefined }> = [];
        readonly saveOptions: unknown[] = [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        call = async (req: any, opts?: any): Promise<any> => {
            if (req._ !== 'upload.saveBigFilePart') throw new Error(`unexpected request ${req._}`);
            this.saveOptions.push(opts);
            this.sends.push({ signal: opts?.abortSignal as AbortSignal | undefined });
            await new Promise<void>((_, reject) => {
                opts?.abortSignal?.addEventListener(
                    'abort',
                    () => reject(new DOMException('call aborted', 'AbortError')),
                    { once: true }
                );
            });
            return true;
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sendMedia = async (_chatId: unknown, _media: any): Promise<{ id: number }> => ({ id: 1 });
        asClient(): TelegramClient {
            return this as unknown as TelegramClient;
        }
    }

    it('passes the signal to every saveBigFilePart call', async () => {
        const file = fakeFile(size);
        const tg = new AbortableTelegram();
        const ctrl = new AbortController();
        const uploading = startUpload(
            tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave,
            { signal: ctrl.signal }
        );
        // Wait until the senders are all in flight, then abort.
        for (let i = 0; i < 100 && tg.sends.length < 4; i++) await new Promise((r) => setTimeout(r, 5));
        expect(tg.sends.length).toBeGreaterThan(0);
        for (const opts of tg.saveOptions) {
            expect(opts).toMatchObject({ abortSignal: ctrl.signal });
        }
        ctrl.abort();
        await expect(uploading).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('aborting mid-upload rejects with AbortError and starts no further part', async () => {
        const file = fakeFile(size);
        const tg = new AbortableTelegram();
        const ctrl = new AbortController();
        const uploading = startUpload(
            tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave,
            { signal: ctrl.signal }
        );
        // The semaphore holds 4 senders; the loop cannot schedule a 5th part
        // until one lands, and none lands until the abort.
        for (let i = 0; i < 100 && tg.sends.length < 4; i++) await new Promise((r) => setTimeout(r, 5));
        expect(tg.sends.length).toBe(4);
        ctrl.abort();
        await expect(uploading).rejects.toMatchObject({ name: 'AbortError' });
        // Nothing started after the abort: the count is frozen at the window.
        await new Promise((r) => setTimeout(r, 30));
        expect(tg.sends.length).toBe(4);
    });

    it('an already-aborted signal refuses before reading a single byte', async () => {
        const file = fakeFile(size);
        const tg = new FakeTelegram();
        const ctrl = new AbortController();
        ctrl.abort();
        await expect(
            startUpload(tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave, {
                signal: ctrl.signal,
            })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(tg.sends.length).toBe(0);
        expect(file.sliceCalls).toBe(0);
    });
});

describe('pause — the gate really holds the read loop, and resume continues it', () => {
    const size = 5 * HASH_BLOCK_SIZE + 12345;

    it('pausing mid-upload freezes sends; resuming finishes with the same root', async () => {
        const { createPauseGate } = await import('@/pages/uploadView');
        const gate = createPauseGate();
        const file = fakeFile(size);
        // Pause the gate on the second block read: the loop has read two
        // blocks (4 protocol parts) and must not read a third while held.
        const origSlice = file.slice.bind(file);
        let slices = 0;
        file.slice = ((start: number, end: number) => {
            slices++;
            if (slices === 2) gate.pause();
            return origSlice(start, end);
        }) as typeof file.slice;
        const tg = new FakeTelegram();
        const done = startUpload(
            tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, noSave,
            { pauseGate: gate }
        );
        // Wait for the freeze, then prove nothing moves while paused.
        for (let i = 0; i < 100 && tg.sends.length < 4; i++) await new Promise((r) => setTimeout(r, 5));
        expect(tg.sends.length).toBe(4);
        const frozen = tg.sends.length;
        await new Promise((r) => setTimeout(r, 40));
        expect(tg.sends.length).toBe(frozen);
        expect(slices).toBe(2);
        gate.resume();
        const { manifest } = await done;
        const reference = await hashBlob(fakeFile(size));
        expect(manifest.contentRoot).toBe(reference.root);
        expect(manifest.status).toBe('complete');
        expect(tg.sends.length).toBe(Math.ceil(size / PROTOCOL_PART_SIZE));
    });

    it('aborting while paused rejects promptly instead of waiting for a resume', async () => {
        const { createPauseGate } = await import('@/pages/uploadView');
        const gate = createPauseGate();
        gate.pause();
        const ctrl = new AbortController();
        const uploading = startUpload(
            new FakeTelegram().asClient(), -1001, fakeFile(size), () => {}, () => {}, TEST_LOGICAL_PART, noSave,
            { signal: ctrl.signal, pauseGate: gate }
        );
        await new Promise((r) => setTimeout(r, 20));
        ctrl.abort();
        await expect(
            Promise.race([
                uploading,
                new Promise((_, reject) => setTimeout(() => reject(new Error('still waiting after abort')), 500)),
            ])
        ).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('resumeUpload honours the same signal and gate as a fresh upload', async () => {
        const { createPauseGate } = await import('@/pages/uploadView');
        const gate = createPauseGate();
        const file = fakeFile(size);
        const tg = new FakeTelegram();
        // Interrupt a first attempt after two parts, capturing the manifest
        // through the save callback — the same record resumeUpload reads.
        let captured: FileManifest | null = null;
        const save = async (m: FileManifest) => {
            captured = m;
        };
        tg.failAtSend = 1;
        await expect(
            startUpload(tg.asClient(), -1001, file, () => {}, () => {}, TEST_LOGICAL_PART, save)
        ).rejects.toThrow('injected network failure');
        expect(captured).not.toBeNull();
        const interrupted = captured as unknown as FileManifest;
        // The failure propagates one `await` level per microtask tick, so the
        // loop schedules the second part of the block before the catch runs:
        // exactly one failed send, one acknowledged part — but the frontier
        // is the missing part 0, so nothing is durable yet.
        expect(tg.sends.length).toBe(1);
        expect(bitmapCount(interrupted.parts[0].sentBitmap, interrupted.parts[0].protocolParts)).toBe(1);
        expect(interrupted.durableBytes).toBe(0);
        tg.failAtSend = 0;
        const ctrl = new AbortController();
        gate.pause();
        const resumed = resumeUpload(tg.asClient(), file, interrupted, () => {}, () => {}, save, {
            signal: ctrl.signal,
            pauseGate: gate,
        });
        await new Promise((r) => setTimeout(r, 30));
        // Held before any further send: still only the first attempt's part.
        expect(tg.sends.length).toBe(1);
        gate.resume();
        const { manifest: done } = await resumed;
        expect(done.status).toBe('complete');
        const reference = await hashBlob(fakeFile(size));
        expect(done.contentRoot).toBe(reference.root);
    });
});
