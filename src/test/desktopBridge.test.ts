import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { clearStreamTokens, validateStreamToken } from '@/lib/streamToken';
import {
    BRIDGE_CHUNK_BYTES,
    base64ToBytes,
    bytesToBase64,
    fetchRangeViaBridge,
} from '@/lib/desktopRange';
import {
    BRIDGE_BLOB_GROWTH_CAP_BYTES,
    downloadFullFileViaBridge,
    progressiveBridgeBlob,
} from '@/lib/desktopDownload';

const mockedInvoke = vi.mocked(invoke);
const TAURI_KEY = '__TAURI_INTERNALS__';

function setTauriShell(on: boolean): void {
    if (on) {
        (globalThis as Record<string, unknown>)[TAURI_KEY] = {};
    } else {
        delete (globalThis as Record<string, unknown>)[TAURI_KEY];
    }
}

const ref = { id: 'mf-clip', name: 'clip.mp4', size: 100, mimeType: 'video/mp4' };

function patternBytes(n: number): Uint8Array {
    return new Uint8Array(Array.from({ length: n }, (_, i) => i % 256));
}

beforeEach(() => {
    clearStreamTokens();
    setTauriShell(false);
    vi.clearAllMocks();
});

afterEach(() => {
    setTauriShell(false);
});

describe('fetchRangeViaBridge — one invoke call per range, byte-exact', () => {
    it('returns the exact bytes the Rust command served, base64-decoded', async () => {
        setTauriShell(true);
        const bytes = patternBytes(10);
        mockedInvoke.mockResolvedValue(bytesToBase64(bytes));
        const got = await fetchRangeViaBridge(ref, 0, 9);
        expect(got).toEqual(bytes);
        expect(mockedInvoke).toHaveBeenCalledTimes(1);
        const [cmd, args] = mockedInvoke.mock.calls[0] as unknown as [
            string,
            Record<string, unknown>,
        ];
        expect(cmd).toBe('hcloud_range_stream');
        expect(args['manifestId']).toBe('mf-clip');
        expect(args['size']).toBe(100);
        expect(args['start']).toBe(0);
        expect(args['end']).toBe(9);
        expect(args['mime']).toBe('video/mp4');
        // The minted token validates for this manifest (the Rust event path checks it).
        expect(validateStreamToken(args['token'] as string, 'mf-clip')).toBe(true);
    });

    it('refuses to invoke outside the shell — the command does not exist there', async () => {
        await expect(fetchRangeViaBridge(ref, 0, 9)).rejects.toThrow(/desktop shell/i);
        expect(mockedInvoke).not.toHaveBeenCalled();
    });

    it('refuses a range larger than one bridge chunk without invoking', async () => {
        setTauriShell(true);
        await expect(fetchRangeViaBridge(ref, 0, BRIDGE_CHUNK_BYTES)).rejects.toThrow(/too large/i);
        expect(mockedInvoke).not.toHaveBeenCalled();
    });

    it('refuses an out-of-bounds range without invoking', async () => {
        setTauriShell(true);
        await expect(fetchRangeViaBridge(ref, 90, 100)).rejects.toThrow(/out of range|bounds/i);
        await expect(fetchRangeViaBridge(ref, 50, 49)).rejects.toThrow(/out of range|bounds/i);
        expect(mockedInvoke).not.toHaveBeenCalled();
    });

    it('a short answer from Rust is a loud failure, never silent bytes', async () => {
        setTauriShell(true);
        mockedInvoke.mockResolvedValue(bytesToBase64(patternBytes(5)));
        await expect(fetchRangeViaBridge(ref, 0, 9)).rejects.toThrow(/short read/i);
    });

    it('base64ToBytes round-trips bytesToBase64', () => {
        const bytes = patternBytes(1000);
        expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
        expect(() => base64ToBytes('!!!')).toThrow();
    });
});

describe('downloadFullFileViaBridge — chunked whole-file download without the seam', () => {
    const big = { id: 'mf-big', name: 'big.mp4', size: 10, mimeType: 'video/mp4' };

    it('assembles the whole file from exact bridge ranges and reports progress', async () => {
        const seen: Array<[number, number]> = [];
        const blob = await downloadFullFileViaBridge(big, 10, {
            chunkBytes: 4,
            fetchRange: async (start, end) =>
                patternBytes(10).slice(start, end + 1),
            onProgress: (done, total) => seen.push([done, total]),
        });
        expect(blob.size).toBe(10);
        // jsdom's Blob has no arrayBuffer(); FileReader reads the real bytes.
        const buf = new Uint8Array(
            await new Promise<ArrayBuffer>((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => resolve(fr.result as ArrayBuffer);
                fr.onerror = () => reject(fr.error);
                fr.readAsArrayBuffer(blob);
            })
        );
        expect(buf).toEqual(patternBytes(10));
        expect(seen[seen.length - 1]).toEqual([10, 10]);
    });

    it('a short chunk is refused loudly — a partial file is never handed on as whole', async () => {
        await expect(
            downloadFullFileViaBridge(big, 10, {
                chunkBytes: 4,
                fetchRange: async (start, end) =>
                    start === 0 ? patternBytes(4) : patternBytes(2),
            })
        ).rejects.toThrow(/short read/i);
    });

    it('a zero-byte file returns an empty blob without fetching', async () => {
        const fetchRange = vi.fn();
        const blob = await downloadFullFileViaBridge(big, 0, { fetchRange });
        expect(blob.size).toBe(0);
        expect(fetchRange).not.toHaveBeenCalled();
    });
});

describe('progressiveBridgeBlob — video over the cap grows a blob without holding multi-GB', () => {
    it('emits a growing blob URL per chunk and a done update at the end', async () => {
        const urls: string[] = [];
        const revoked: string[] = [];
        const updates: Array<{ downloaded: number; total: number; capped: boolean; done: boolean }> = [];
        let n = 0;
        const handle = progressiveBridgeBlob(
            { id: 'mf-v', name: 'v.mp4', size: 10, mimeType: 'video/mp4' },
            {
                chunkBytes: 4,
                fetchRange: async (start, end) => patternBytes(10).slice(start, end + 1),
                createObjectUrl: () => `blob:fake-${++n}`,
                revokeObjectUrl: (u) => revoked.push(u),
                onUrl: (u) => {
                    urls.push(u.url);
                    updates.push({
                        downloaded: u.downloaded,
                        total: u.total,
                        capped: u.capped,
                        done: u.done,
                    });
                },
            }
        );
        const final = await handle.done;
        expect(final.done).toBe(true);
        expect(final.capped).toBe(false);
        expect(final.downloaded).toBe(10);
        expect(urls).toEqual(['blob:fake-1', 'blob:fake-2', 'blob:fake-3']);
        // Each growth revokes the previous URL — only the latest stays live.
        expect(revoked).toEqual(['blob:fake-1', 'blob:fake-2']);
        expect(updates.map((u) => u.downloaded)).toEqual([4, 8, 10]);
    });

    it('stops growing at the 1 GiB cap and says so, instead of loading the whole file', async () => {
        expect(BRIDGE_BLOB_GROWTH_CAP_BYTES).toBe(1024 * 1024 * 1024);
        const updates: Array<{ downloaded: number; capped: boolean; done: boolean }> = [];
        const fetched: Array<[number, number]> = [];
        const handle = progressiveBridgeBlob(
            { id: 'mf-huge', name: 'huge.mp4', size: 3 * 1024 * 1024 * 1024, mimeType: 'video/mp4' },
            {
                chunkBytes: 4,
                // The test cap stands in for the real 1 GiB cap so the test
                // never allocates a gigabyte; the constant above pins the
                // production number.
                growthCapBytes: 8,
                fetchRange: async (start, end) => {
                    fetched.push([start, end]);
                    return new Uint8Array(end - start + 1);
                },
                createObjectUrl: () => 'blob:fake',
                revokeObjectUrl: () => {},
                onUrl: (u) => updates.push({ downloaded: u.downloaded, capped: u.capped, done: u.done }),
            }
        );
        const final = await handle.done;
        expect(final.capped).toBe(true);
        expect(final.downloaded).toBe(8);
        // Never asked for a byte past the cap.
        expect(fetched.every(([_, end]) => end < 8)).toBe(true);
    });

    it('cancel() stops further fetches', async () => {
        let calls = 0;
        const handle = progressiveBridgeBlob(
            { id: 'mf-v', name: 'v.mp4', size: 100, mimeType: 'video/mp4' },
            {
                chunkBytes: 4,
                fetchRange: async (start, end) => {
                    calls++;
                    return new Uint8Array(end - start + 1);
                },
                createObjectUrl: () => 'blob:fake',
                revokeObjectUrl: () => {},
            }
        );
        handle.cancel();
        await handle.done;
        expect(calls).toBeLessThanOrEqual(1);
    });
});
