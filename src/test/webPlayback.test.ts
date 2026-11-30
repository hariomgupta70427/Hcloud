import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import {
    resolveWebPlaybackSource,
    shouldAutoFallback,
    type PlaybackMediaKind,
} from '@/lib/webPlayback';
import { MEMORY_PLAY_MAX_BYTES } from '@/lib/iosFallback';
import type { ReaderRangeRef } from '@/lib/readerRange';
import type { ProgressiveBlobUpdate } from '@/lib/desktopDownload';
import type { TelegramFileReader } from '@/services/fileReader';

/**
 * The web / Capacitor playback selection (v1.2.2, issue 1).
 *
 * The Service Worker bridge is bypassed in the Capacitor WebView
 * (resolveServiceWorkerRequests hands same-origin requests to the local
 * server, which answers 404 for /hcloud-stream/... before the worker ever
 * sees them) — the mp3 probe failed in 58 ms with no response at all while
 * the click gate had already passed, so the worker WAS controlling and
 * still never saw the request. The player therefore cannot depend on the SW
 * in the native shell: this module mirrors desktopPlayback's selection, but
 * with the MTProto reader (not the Tauri invoke bridge) as the range fetch.
 * Outside the shell nothing changes — the SW URL is still the answer.
 *
 * The auto-fallback rule is pinned too: only transport failures (the bridge
 * never answered, answered wrong, or answered empty) fall back. A decode
 * failure means bytes WERE delivered, so the reader would deliver the same
 * bytes and fail the same way; an abort is a seek cancel, not a failure.
 */

const MP3 = { id: 'm1', name: 'Kina Chir.mp3', size: 8_290_000, mimeType: 'audio/mpeg' };
const MKV = { id: 'm2', name: 'Dhindora.mkv', size: 3_830_000_000, mimeType: 'video/x-matroska' };
const PDF = { id: 'm3', name: 'College ID Card.pdf', size: 443_800, mimeType: 'application/pdf' };
const BIG_PDF = { id: 'm4', name: 'Big.pdf', size: 300_000_000, mimeType: 'application/pdf' };

function setNativeApp(on: boolean): void {
    if (on) {
        (window as unknown as Record<string, unknown>).Capacitor = {};
    } else {
        delete (window as unknown as Record<string, unknown>).Capacitor;
    }
}

function fakeReader(bytes: Uint8Array): Pick<TelegramFileReader, 'readAll'> {
    return {
        readAll: vi.fn(async (start: number, end: number, _signal: AbortSignal) => {
            if (start < 0 || end >= bytes.length) {
                throw new Error(`readAll out of range ${start}-${end} of ${bytes.length}`);
            }
            return bytes.slice(start, end + 1);
        }),
    };
}

describe('shouldAutoFallback', () => {
    it('falls back on transport failures only', () => {
        expect(shouldAutoFallback('no-response')).toBe(true);
        expect(shouldAutoFallback('error-status')).toBe(true);
        expect(shouldAutoFallback('empty-body')).toBe(true);
        expect(shouldAutoFallback('decode')).toBe(false);
        expect(shouldAutoFallback('aborted')).toBe(false);
    });
});

describe('resolveWebPlaybackSource', () => {
    beforeEach(() => setNativeApp(false));
    afterEach(() => setNativeApp(false));

    it('outside the shell returns the Service Worker URL and touches no reader', async () => {
        const downloadWhole = vi.fn(async () => new Blob([]));
        const startProgressive = vi.fn(
            (_ref: ReaderRangeRef, _opts?: { onUrl?: (u: ProgressiveBlobUpdate) => void }) => ({
                done: Promise.resolve({ url: '', downloaded: 0, total: 0, capped: false, done: true }),
                cancel: () => {},
            })
        );
        const source = await resolveWebPlaybackSource(MP3, 'audio', { downloadWhole, startProgressive });
        expect(source.kind).toBe('web');
        if (source.kind === 'web') {
            expect(source.url).toContain('/hcloud-stream/');
        }
        expect(downloadWhole).not.toHaveBeenCalled();
        expect(startProgressive).not.toHaveBeenCalled();
    });

    it('outside the shell with forceReader returns the reader blob, not the dead SW URL', async () => {
        // The automatic fallback after a failed SW URL on the plain web:
        // without forceReader the selection would hand back the same URL
        // that just failed.
        const bytes = new Uint8Array(MP3.size).map((_, i) => i % 251);
        const reader = fakeReader(bytes);
        const source = await resolveWebPlaybackSource(MP3, 'audio', {
            forceReader: true,
            createObjectUrl: () => 'blob:forced',
            getReader: async () => reader as TelegramFileReader,
        });
        expect(source.kind).toBe('blob');
        if (source.kind === 'blob') expect(source.url).toBe('blob:forced');
    });

    it('in the shell a small audio file plays from one reader-backed blob', async () => {
        setNativeApp(true);
        const bytes = new Uint8Array(MP3.size).map((_, i) => i % 251);
        const reader = fakeReader(bytes);
        const createObjectUrl = vi.fn(() => 'blob:mp3');
        const source = await resolveWebPlaybackSource(MP3, 'audio', {
            createObjectUrl,
            getReader: async () => reader as TelegramFileReader,
        });
        expect(source.kind).toBe('blob');
        if (source.kind === 'blob') {
            expect(source.url).toBe('blob:mp3');
            expect(source.downloaded).toBe(MP3.size);
            expect(source.total).toBe(MP3.size);
            expect(source.capped).toBe(false);
            expect(source.note).toMatch(/local copy|reader/i);
        }
        expect(createObjectUrl).toHaveBeenCalledTimes(1);
    });

    it('in the shell a small PDF plays from one reader-backed blob', async () => {
        setNativeApp(true);
        const bytes = new Uint8Array(PDF.size).map((_, i) => i % 251);
        const reader = fakeReader(bytes);
        const source = await resolveWebPlaybackSource(PDF, 'pdf', {
            createObjectUrl: () => 'blob:pdf',
            getReader: async () => reader as TelegramFileReader,
        });
        expect(source.kind).toBe('blob');
        if (source.kind === 'blob') expect(source.url).toBe('blob:pdf');
    });

    it('in the shell a multi-GB video plays from a growing reader-backed blob', async () => {
        setNativeApp(true);
        const startProgressive = vi.fn(
            (_ref: ReaderRangeRef, _opts?: { onUrl?: (u: ProgressiveBlobUpdate) => void }) => ({
                done: Promise.resolve({ url: '', downloaded: 0, total: MKV.size, capped: true, done: true }),
                cancel: () => {},
            })
        );
        const source = await resolveWebPlaybackSource(MKV, 'video', { startProgressive });
        expect(source.kind).toBe('progressive');
        if (source.kind === 'progressive') {
            expect(source.note).toMatch(/1 GiB|buffering/i);
        }
        expect(startProgressive).toHaveBeenCalledTimes(1);
        const ref = startProgressive.mock.calls[0][0];
        expect(ref.id).toBe(MKV.id);
        expect(ref.size).toBe(MKV.size);
    });

    it('in the shell a PDF over the in-memory cap is download-only', async () => {
        setNativeApp(true);
        const source = await resolveWebPlaybackSource(BIG_PDF, 'pdf', {});
        expect(source.kind).toBe('download-only');
        if (source.kind === 'download-only') {
            expect(source.reason).toMatch(/256 MiB|cap/i);
            expect(source.reason).toMatch(/Download/i);
        }
    });

    it('in the shell a video over the cap but under the growth cap is progressive, not download-only', async () => {
        setNativeApp(true);
        const overCap = {
            id: 'm5',
            name: 'Clip.mp4',
            size: MEMORY_PLAY_MAX_BYTES + 1,
            mimeType: 'video/mp4',
        };
        const startProgressive = vi.fn(() => ({
            done: Promise.resolve({ url: '', downloaded: 0, total: overCap.size, capped: false, done: true }),
            cancel: () => {},
        }));
        const source = await resolveWebPlaybackSource(overCap, 'video', { startProgressive });
        expect(source.kind).toBe('progressive');
    });

    it('the progressive path actually reads through the reader when no fetchRange is injected', async () => {
        setNativeApp(true);
        // A video just over the in-memory cap: every chunk comes from the
        // reader, proving the default fetchRange is reader-backed (not the
        // invoke bridge). One chunk (chunkBytes = the file size) because
        // jsdom's Blob growth is O(n²) — the real path still runs.
        const size = MEMORY_PLAY_MAX_BYTES + 1;
        const video = { id: 'm6', name: 'Clip.mp4', size, mimeType: 'video/mp4' };
        const anyRangeReader = {
            readAll: vi.fn(async (start: number, end: number, _signal: AbortSignal) => {
                const out = new Uint8Array(end - start + 1);
                for (let i = 0; i < out.length; i++) out[i] = (start + i) % 251;
                return out;
            }),
        } as Pick<TelegramFileReader, 'readAll'>;
        const seen: string[] = [];
        const source = await resolveWebPlaybackSource(video, 'video', {
            createObjectUrl: () => 'blob:prog',
            getReader: async () => anyRangeReader as TelegramFileReader,
            onProgressiveUrl: (u) => seen.push(u.url),
            chunkBytes: size,
        });
        expect(source.kind).toBe('progressive');
        if (source.kind !== 'progressive') return;
        const final = await source.handle.done;
        expect(final.downloaded).toBe(size);
        expect(final.total).toBe(size);
        expect(final.capped).toBe(false);
        expect(final.done).toBe(true);
        expect(seen.length).toBeGreaterThan(0);
        expect(anyRangeReader.readAll).toHaveBeenCalledWith(0, size - 1, expect.anything());
    });
});

describe('playback media kinds', () => {
    it('accepts the five kinds the viewer uses', () => {
        const kinds: PlaybackMediaKind[] = ['video', 'audio', 'image', 'pdf', 'other'];
        expect(kinds).toHaveLength(5);
    });
});
