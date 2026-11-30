import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import { isSeamUrl } from '@/lib/streamUrl';
import {
    resolvePlaybackSource,
    downloadViaWorkingPath,
    retryPlayback,
    readPrefixViaBridge,
} from '@/lib/desktopPlayback';
import { MEMORY_PLAY_MAX_BYTES } from '@/lib/iosFallback';
import { BRIDGE_BLOB_GROWTH_CAP_BYTES } from '@/lib/desktopDownload';
import type { SeamStatus } from '@/lib/seamProbe';

/**
 * The single selection point for playback/download in the desktop shell
 * (Track A, 29 Nov 2026).
 *
 * The seam is dead on real WebView2 until proven otherwise, and the
 * workaround URI + CSP fix are unproven until the user tests them — so the
 * player must not depend on the seam alone. This module asks the startup
 * probe once and then picks, per file: the seam URL when it works, a bridge
 * blob when it does not (whole file under the 256 MiB memory cap, a growing
 * blob capped at 1 GiB above it), and download-only for an image/PDF too
 * big to hold in memory. The web path is untouched: outside the shell the
 * Service Worker URL is still the answer and no probe runs.
 */

const TAURI_KEY = '__TAURI_INTERNALS__';

function setTauriShell(on: boolean): void {
    if (on) {
        (globalThis as Record<string, unknown>)[TAURI_KEY] = {};
    } else {
        delete (globalThis as Record<string, unknown>)[TAURI_KEY];
    }
}

const WINDOWS_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const LINUX_UA =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function setUserAgent(ua: string): void {
    Object.defineProperty(window.navigator, 'userAgent', {
        value: ua,
        configurable: true,
    });
}

function seamOk(): SeamStatus {
    return {
        state: 'ok',
        base: 'workaround',
        detail: 'Range seam answered (HTTP 401) via https://hcloud-range.localhost',
        reason: null,
        checkedAt: 1,
    };
}

function seamFailed(): SeamStatus {
    return {
        state: 'failed',
        base: 'workaround',
        detail: 'Range seam produced no response — using bridge fallback',
        reason: 'TypeError: Failed to fetch',
        checkedAt: 1,
    };
}

const smallVideo = { id: 'mf-clip', name: 'clip.mp4', size: 100, mimeType: 'video/mp4' };
const bigVideo = {
    id: 'mf-big',
    name: 'big.mp4',
    size: MEMORY_PLAY_MAX_BYTES + 1,
    mimeType: 'video/mp4',
};
const smallPdf = { id: 'mf-doc', name: 'doc.pdf', size: 100, mimeType: 'application/pdf' };
const bigPdf = {
    id: 'mf-bigpdf',
    name: 'big.pdf',
    size: MEMORY_PLAY_MAX_BYTES + 1,
    mimeType: 'application/pdf',
};
const bigAudio = {
    id: 'mf-bigaudio',
    name: 'big.mp3',
    size: MEMORY_PLAY_MAX_BYTES + 1,
    mimeType: 'audio/mpeg',
};

function patternBytes(n: number): Uint8Array {
    return new Uint8Array(Array.from({ length: n }, (_, i) => i % 256));
}

beforeEach(() => {
    setTauriShell(false);
    setUserAgent(LINUX_UA);
    vi.clearAllMocks();
});

afterEach(() => {
    setTauriShell(false);
});

describe('isSeamUrl — only seam URLs may be bridged', () => {
    it('the real scheme and the Windows workaround URI are seam URLs', () => {
        expect(isSeamUrl('hcloud-range://localhost/stream/mf/100/a.mp4?d=inline')).toBe(true);
        expect(isSeamUrl('https://hcloud-range.localhost/stream/mf/100/a.mp4?d=inline')).toBe(true);
    });

    it('the Service Worker URL and blob: URLs are not', () => {
        expect(isSeamUrl('/hcloud-stream/mf/a.mp4?d=inline&t=tok')).toBe(false);
        expect(isSeamUrl('blob:https://tauri.localhost/abc')).toBe(false);
        expect(isSeamUrl('https://example.com/a.mp4')).toBe(false);
    });
});

describe('resolvePlaybackSource — one verdict, one transport', () => {
    it('outside the shell it returns the web URL and never probes', async () => {
        const probe = vi.fn(async () => seamOk());
        const src = await resolvePlaybackSource(smallVideo, 'video', { probe });
        expect(src.kind).toBe('web');
        if (src.kind === 'web') {
            expect(src.url).toMatch(/^\/hcloud-stream\/mf-clip\//);
        }
        expect(probe).not.toHaveBeenCalled();
    });

    it('in the shell with a working seam it returns the seam URL', async () => {
        setTauriShell(true);
        setUserAgent(WINDOWS_UA);
        const probe = vi.fn(async () => seamOk());
        const src = await resolvePlaybackSource(smallVideo, 'video', { probe });
        expect(probe).toHaveBeenCalledTimes(1);
        expect(src.kind).toBe('seam');
        if (src.kind === 'seam') {
            expect(src.url).toMatch(/^https:\/\/hcloud-range\.localhost\/stream\/mf-clip\//);
            expect(src.note).toMatch(/Range seam: OK/i);
        }
    });

    it('dead seam + small video: a whole-file bridge blob, never the dead URL', async () => {
        setTauriShell(true);
        const downloadWhole = vi.fn(async () => new Blob([patternBytes(100)]));
        const createObjectUrl = vi.fn(() => 'blob:bridge-clip');
        const src = await resolvePlaybackSource(smallVideo, 'video', {
            probe: async () => seamFailed(),
            downloadWhole,
            createObjectUrl,
        });
        expect(src.kind).toBe('blob');
        if (src.kind === 'blob') {
            expect(src.url).toBe('blob:bridge-clip');
            expect(src.downloaded).toBe(100);
            expect(src.total).toBe(100);
            expect(src.capped).toBe(false);
            expect(src.note).toMatch(/bridge/i);
        }
        expect(downloadWhole).toHaveBeenCalledTimes(1);
        expect(createObjectUrl).toHaveBeenCalledTimes(1);
    });

    it('dead seam + video over the 256 MiB cap: a growing blob, capped at 1 GiB', async () => {
        setTauriShell(true);
        const handle = {
            done: Promise.resolve({
                url: 'blob:grown',
                downloaded: 0,
                total: bigVideo.size,
                capped: true,
                done: true,
            }),
            cancel: vi.fn(),
        };
        const startProgressive = vi.fn(() => handle);
        const src = await resolvePlaybackSource(bigVideo, 'video', {
            probe: async () => seamFailed(),
            startProgressive,
        });
        expect(src.kind).toBe('progressive');
        if (src.kind === 'progressive') {
            expect(src.handle).toBe(handle);
            expect(src.note).toMatch(/1 GiB/);
            expect(src.note).toMatch(/download/i);
        }
        expect(startProgressive).toHaveBeenCalledTimes(1);
        expect(BRIDGE_BLOB_GROWTH_CAP_BYTES).toBe(1024 * 1024 * 1024);
    });

    it('dead seam + audio over the cap: progressive too, not a whole-file blob', async () => {
        setTauriShell(true);
        const startProgressive = vi.fn(() => ({
            done: Promise.resolve({
                url: 'blob:grown',
                downloaded: 0,
                total: bigAudio.size,
                capped: true,
                done: true,
            }),
            cancel: vi.fn(),
        }));
        const downloadWhole = vi.fn(async () => new Blob([]));
        const src = await resolvePlaybackSource(bigAudio, 'audio', {
            probe: async () => seamFailed(),
            downloadWhole,
            startProgressive,
        });
        expect(src.kind).toBe('progressive');
        expect(downloadWhole).not.toHaveBeenCalled();
    });

    it('dead seam + small image/PDF: a whole-file bridge blob', async () => {
        setTauriShell(true);
        const downloadWhole = vi.fn(async () => new Blob([patternBytes(100)]));
        const src = await resolvePlaybackSource(smallPdf, 'pdf', {
            probe: async () => seamFailed(),
            downloadWhole,
            createObjectUrl: () => 'blob:bridge-doc',
        });
        expect(src.kind).toBe('blob');
        expect(downloadWhole).toHaveBeenCalledTimes(1);
    });

    it('dead seam + image/PDF over the cap: download-only, never a multi-hundred-MB blob', async () => {
        setTauriShell(true);
        const downloadWhole = vi.fn(async () => new Blob([]));
        const src = await resolvePlaybackSource(bigPdf, 'pdf', {
            probe: async () => seamFailed(),
            downloadWhole,
        });
        expect(src.kind).toBe('download-only');
        if (src.kind === 'download-only') {
            expect(src.reason).toMatch(/256 MiB/);
            expect(src.reason).toMatch(/Download/i);
        }
        expect(downloadWhole).not.toHaveBeenCalled();
    });

    it('dead seam + other kind over the cap: download-only too', async () => {
        setTauriShell(true);
        const downloadWhole = vi.fn(async () => new Blob([]));
        const src = await resolvePlaybackSource(bigPdf, 'other', {
            probe: async () => seamFailed(),
            downloadWhole,
        });
        expect(src.kind).toBe('download-only');
        expect(downloadWhole).not.toHaveBeenCalled();
    });

    it('dead seam + big video: the progressive onUrl hook is wired through', async () => {
        setTauriShell(true);
        const seen: string[] = [];
        const startProgressive = vi.fn(
            (
                _ref: typeof bigVideo,
                opts?: {
                    onUrl?: (u: {
                        url: string;
                        downloaded: number;
                        total: number;
                        capped: boolean;
                        done: boolean;
                    }) => void;
                }
            ) => {
                opts?.onUrl?.({
                    url: 'blob:grown-1',
                    downloaded: 1,
                    total: bigVideo.size,
                    capped: true,
                    done: false,
                });
                return {
                    done: Promise.resolve({
                        url: 'blob:grown-1',
                        downloaded: 1,
                        total: bigVideo.size,
                        capped: true,
                        done: true,
                    }),
                    cancel: vi.fn(),
                };
            }
        );
        const src = await resolvePlaybackSource(bigVideo, 'video', {
            probe: async () => seamFailed(),
            startProgressive,
            onProgressiveUrl: (u) => seen.push(u.url),
        });
        expect(src.kind).toBe('progressive');
        expect(seen).toEqual(['blob:grown-1']);
    });
});

describe('downloadViaWorkingPath — downloads use the path that works', () => {
    it('outside the shell it refuses — the web downloads through an anchor', async () => {
        await expect(
            downloadViaWorkingPath(smallVideo, 100, { probe: async () => seamOk() })
        ).rejects.toThrow(/shell/);
    });

    it('dead seam: the whole file comes through the bridge, chunk-verified', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async (start: number, end: number) => patternBytes(end - start + 1));
        const blob = await downloadViaWorkingPath(smallVideo, 100, {
            probe: async () => seamFailed(),
            fetchRange,
        });
        expect(blob.size).toBe(100);
        expect(fetchRange).toHaveBeenCalled();
    });

    it('working seam: the chunked seam fetch is used, not the bridge', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async (start: number, end: number) => patternBytes(end - start + 1));
        const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
            expect(url).toMatch(/^hcloud-range:\/\//);
            expect(init?.headers).toBeDefined();
            const range = (init?.headers as Record<string, string>)['Range'];
            const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
            expect(m).not.toBeNull();
            const start = Number(m?.[1]);
            const end = Number(m?.[2]);
            const buf = patternBytes(end - start + 1);
            return {
                ok: true,
                status: 206,
                statusText: 'Partial Content',
                headers: {
                    get: (name: string) =>
                        name.toLowerCase() === 'content-range'
                            ? `bytes ${start}-${end}/100`
                            : null,
                },
                arrayBuffer: async () => buf.buffer,
            } as unknown as Response;
        });
        const blob = await downloadViaWorkingPath(smallVideo, 100, {
            probe: async () => seamOk(),
            fetchRange,
            fetchFn: fetchFn as unknown as typeof fetch,
        });
        expect(blob.size).toBe(100);
        expect(fetchRange).not.toHaveBeenCalled();
        expect(fetchFn).toHaveBeenCalled();
    });
});

describe('retryPlayback — the Retry button re-probes and switches paths', () => {
    it('forces a fresh probe instead of reusing the cached verdict', async () => {
        setTauriShell(true);
        const calls: Array<{ force?: boolean } | undefined> = [];
        const probe = vi.fn(async (opts?: { force?: boolean }) => {
            calls.push(opts);
            return calls.length === 1 ? seamFailed() : seamOk();
        });
        // First resolve: dead seam -> blob.
        const first = await resolvePlaybackSource(smallVideo, 'video', {
            probe,
            downloadWhole: async () => new Blob([patternBytes(100)]),
            createObjectUrl: () => 'blob:first',
        });
        expect(first.kind).toBe('blob');
        // Retry: forced re-probe, seam now answers -> seam URL.
        const second = await retryPlayback(smallVideo, 'video', { probe });
        expect(second.kind).toBe('seam');
        expect(calls[1]).toEqual({ force: true });
    });
});

describe('readPrefixViaBridge — text previews on a dead seam', () => {
    it('reads the first bytes through the bridge, byte-exact', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async (start: number, end: number) => patternBytes(end - start + 1));
        const bytes = await readPrefixViaBridge(smallVideo, 15, { fetchRange });
        expect(bytes).toEqual(patternBytes(16));
        expect(fetchRange).toHaveBeenCalledWith(0, 15);
    });

    it('clamps the prefix to the file size', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async (start: number, end: number) => patternBytes(end - start + 1));
        const bytes = await readPrefixViaBridge(smallVideo, 9999, { fetchRange });
        expect(bytes.byteLength).toBe(100);
        expect(fetchRange).toHaveBeenCalledWith(0, 99);
    });
});
