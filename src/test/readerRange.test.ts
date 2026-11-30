import { describe, it, expect, vi } from 'vitest';

import { fetchRangeViaReader, loadFileViaReader, type ReaderRangeRef } from '@/lib/readerRange';
import type { TelegramFileReader } from '@/services/fileReader';

/**
 * The reader-backed range fetch (v1.2.2, issue 1).
 *
 * The Service Worker bridge is bypassed in the Capacitor WebView
 * (resolveServiceWorkerRequests hands same-origin requests to the local
 * server, which answers 404 for /hcloud-stream/... before the worker ever
 * sees them) — so playback cannot depend on the SW there. The reader is the
 * transport that cannot be bypassed: the MTProto client lives in this page,
 * `getStreamReader` hands back its TelegramFileReader, and a blob: URL makes
 * no network request at all. These tests pin the fetchRange contract the
 * desktop download helpers already speak (closed [start, end] ranges) and
 * the size-verified whole-file load.
 */

const REF: ReaderRangeRef = { id: 'm1', name: 'Kina Chir.mp3', size: 100, mimeType: 'audio/mpeg' };

type FakeReader = Pick<TelegramFileReader, 'readAll'>;

function fakeReader(bytes: Uint8Array): FakeReader {
    return {
        readAll: vi.fn(async (start: number, end: number, _signal: AbortSignal) => {
            if (start < 0 || end >= bytes.length) {
                throw new Error(`readAll out of range ${start}-${end} of ${bytes.length}`);
            }
            return bytes.slice(start, end + 1);
        }),
    };
}

function failingReader(message: string): FakeReader {
    return {
        readAll: vi.fn(async () => {
            throw new Error(message);
        }),
    };
}

describe('fetchRangeViaReader', () => {
    it('returns exactly the closed range asked for', async () => {
        const bytes = new Uint8Array(100).map((_, i) => i);
        const reader = fakeReader(bytes);
        const fetchRange = fetchRangeViaReader(REF, {
            getReader: async () => reader as TelegramFileReader,
        });
        await expect(fetchRange(0, 15)).resolves.toEqual(bytes.slice(0, 16));
        await expect(fetchRange(90, 99)).resolves.toEqual(bytes.slice(90, 100));
    });

    it('creates the reader lazily once and reuses it for later ranges', async () => {
        const bytes = new Uint8Array(100).map((_, i) => i);
        const reader = fakeReader(bytes);
        const getReader = vi.fn(async () => reader as TelegramFileReader);
        const fetchRange = fetchRangeViaReader(REF, { getReader });
        await fetchRange(0, 15);
        await fetchRange(16, 31);
        await fetchRange(32, 47);
        expect(getReader).toHaveBeenCalledTimes(1);
        expect(getReader).toHaveBeenCalledWith('m1', expect.any(Function));
    });

    it('propagates a reader failure instead of answering with a short buffer', async () => {
        const reader = failingReader('manifest-missing');
        const fetchRange = fetchRangeViaReader(REF, {
            getReader: async () => reader as TelegramFileReader,
        });
        await expect(fetchRange(0, 15)).rejects.toThrow('manifest-missing');
    });
});

describe('loadFileViaReader', () => {
    it('assembles the whole file into one blob of the exact size', async () => {
        const bytes = new Uint8Array(100).map((_, i) => (i * 7) % 256);
        const reader = fakeReader(bytes);
        const blob = await loadFileViaReader(REF, {
            getReader: async () => reader as TelegramFileReader,
        });
        expect(blob.size).toBe(100);
        expect(reader.readAll).toHaveBeenCalledWith(0, 99, expect.anything());
        // jsdom's Blob has no arrayBuffer(); FileReader is the way to read
        // the bytes back out.
        const back = await new Promise<ArrayBuffer>((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => resolve(fr.result as ArrayBuffer);
            fr.onerror = () => reject(fr.error);
            fr.readAsArrayBuffer(blob);
        });
        expect(new Uint8Array(back)).toEqual(bytes);
    });

    it('throws on a short read instead of handing the player a truncated blob', async () => {
        const reader = {
            readAll: vi.fn(async () => new Uint8Array(40)),
        } as FakeReader;
        await expect(
            loadFileViaReader(REF, { getReader: async () => reader as TelegramFileReader })
        ).rejects.toThrow(/short read/);
    });
});
