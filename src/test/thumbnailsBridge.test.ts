import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import {
    THUMBNAIL_BRIDGE_PREFIX_BYTES,
    captureVideoPoster,
    resolveCaptureUrl,
    type ThumbnailCapture,
} from '@/lib/thumbnails';
import type { SeamStatus } from '@/lib/seamProbe';

/**
 * Thumbnails on a dead seam (Track A, 29 Nov 2026).
 *
 * Video posters and PDF first pages are captured from the file's stream
 * URL — the seam URL in the shell. When the startup probe says the seam
 * produced no response, that URL is dead: the capture would time out after
 * 20 s and the row would keep its glyph. Instead the capture reads a small
 * prefix of the file through the invoke bridge (the path that works) into a
 * temporary blob URL, and the detached element / pdf.js reads from that.
 * The prefix is 8 MiB — enough for metadata plus the small seek target —
 * never the whole file, and the temporary URL is revoked once the capture
 * settles. When the seam works, or the capture has no bridge ref, the URL
 * passes through untouched.
 */

const TAURI_KEY = '__TAURI_INTERNALS__';

function setTauriShell(on: boolean): void {
    if (on) {
        (globalThis as Record<string, unknown>)[TAURI_KEY] = {};
    } else {
        delete (globalThis as Record<string, unknown>)[TAURI_KEY];
    }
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

const SEAM_URL = 'https://hcloud-range.localhost/stream/mf-clip/100000000/clip.mp4?d=inline&t=tok&mime=video%2Fmp4';

const videoReq: ThumbnailCapture = {
    entryId: 'e-video',
    kind: 'video',
    url: SEAM_URL,
    name: 'clip.mp4',
    ref: { id: 'mf-clip', name: 'clip.mp4', size: 100_000_000, mimeType: 'video/mp4' },
};

function patternBytes(n: number): Uint8Array {
    // A plain loop, not Array.from: 4 MiB through Array.from costs ~2 s
    // on this VM and blows the 5 s test timeout twice over.
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = i % 256;
    return out;
}

beforeEach(() => {
    setTauriShell(false);
    vi.clearAllMocks();
});

afterEach(() => {
    setTauriShell(false);
});

describe('resolveCaptureUrl — the capture reads from the path that works', () => {
    it('outside the shell the URL passes through and nothing is fetched', async () => {
        const fetchRange = vi.fn(async () => patternBytes(10));
        const url = await resolveCaptureUrl(videoReq, {
            probeStatus: () => seamFailed(),
            fetchRange,
        });
        expect(url).toBe(SEAM_URL);
        expect(fetchRange).not.toHaveBeenCalled();
    });

    it('in the shell with a working seam the URL passes through', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async () => patternBytes(10));
        const url = await resolveCaptureUrl(videoReq, {
            probeStatus: () => seamOk(),
            fetchRange,
        });
        expect(url).toBe(SEAM_URL);
        expect(fetchRange).not.toHaveBeenCalled();
    });

    it('dead seam: a bridge prefix blob, fetched in 4 MiB steps, never the whole file', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async (start: number, end: number) => patternBytes(end - start + 1));
        let seenBlob: Blob | null = null;
        const createObjectUrl = vi.fn((b: Blob) => {
            seenBlob = b;
            return 'blob:prefix';
        });
        const url = await resolveCaptureUrl(videoReq, {
            probeStatus: () => seamFailed(),
            fetchRange,
            createObjectUrl,
        });
        expect(url).toBe('blob:prefix');
        expect(THUMBNAIL_BRIDGE_PREFIX_BYTES).toBe(8 * 1024 * 1024);
        // 8 MiB prefix in 4 MiB bridge calls: exactly two ranges, in order.
        expect(fetchRange).toHaveBeenCalledTimes(2);
        expect(fetchRange).toHaveBeenNthCalledWith(1, 0, 4 * 1024 * 1024 - 1);
        expect(fetchRange).toHaveBeenNthCalledWith(2, 4 * 1024 * 1024, 8 * 1024 * 1024 - 1);
        expect(seenBlob?.size).toBe(8 * 1024 * 1024);
    });

    it('dead seam + file smaller than the prefix: the prefix is the whole file', async () => {
        setTauriShell(true);
        const small: ThumbnailCapture = {
            ...videoReq,
            ref: { id: 'mf-small', name: 'small.mp4', size: 1000, mimeType: 'video/mp4' },
        };
        const fetchRange = vi.fn(async (start: number, end: number) => patternBytes(end - start + 1));
        const url = await resolveCaptureUrl(small, {
            probeStatus: () => seamFailed(),
            fetchRange,
            createObjectUrl: () => 'blob:small-prefix',
        });
        expect(url).toBe('blob:small-prefix');
        expect(fetchRange).toHaveBeenCalledTimes(1);
        expect(fetchRange).toHaveBeenCalledWith(0, 999);
    });

    it('dead seam but no bridge ref: the URL passes through — a failed capture stays a glyph', async () => {
        setTauriShell(true);
        const noRef: ThumbnailCapture = {
            entryId: 'e-noref',
            kind: 'video',
            url: SEAM_URL,
            name: 'clip.mp4',
        };
        const fetchRange = vi.fn(async () => patternBytes(10));
        const url = await resolveCaptureUrl(noRef, {
            probeStatus: () => seamFailed(),
            fetchRange,
        });
        expect(url).toBe(SEAM_URL);
        expect(fetchRange).not.toHaveBeenCalled();
    });

    it('dead seam but a non-seam URL (web SW URL): never bridged', async () => {
        setTauriShell(true);
        const webReq: ThumbnailCapture = {
            ...videoReq,
            url: '/hcloud-stream/mf-clip/clip.mp4?d=inline&t=tok',
        };
        const fetchRange = vi.fn(async () => patternBytes(10));
        const url = await resolveCaptureUrl(webReq, {
            probeStatus: () => seamFailed(),
            fetchRange,
        });
        expect(url).toBe(webReq.url);
        expect(fetchRange).not.toHaveBeenCalled();
    });

    it('a bridge failure is a null capture source, never a throw', async () => {
        setTauriShell(true);
        const fetchRange = vi.fn(async () => {
            throw new Error('bridge down');
        });
        const url = await resolveCaptureUrl(videoReq, {
            probeStatus: () => seamFailed(),
            fetchRange,
        });
        expect(url).toBeNull();
    });
});

describe('captureVideoPoster — the temporary prefix URL is revoked after the capture', () => {
    /** A video element that never touches the network: the test drives its events. */
    class FakeVideo {
        preload = '';
        muted = false;
        playsInline = false;
        src = '';
        duration = 20;
        videoWidth = 640;
        videoHeight = 360;
        private handlers = new Map<string, Array<() => void>>();
        private _currentTime = 0;
        get currentTime() {
            return this._currentTime;
        }
        set currentTime(v: number) {
            this._currentTime = v;
            this.fire('seeked');
        }
        addEventListener(type: string, fn: () => void) {
            const list = this.handlers.get(type) ?? [];
            list.push(fn);
            this.handlers.set(type, list);
        }
        removeEventListener(type: string, fn: () => void) {
            const list = this.handlers.get(type) ?? [];
            this.handlers.set(
                type,
                list.filter((f) => f !== fn)
            );
        }
        fire(type: string) {
            for (const fn of this.handlers.get(type) ?? []) fn();
        }
        pause() {}
        load() {}
        removeAttribute() {}
    }

    function fakeCanvas() {
        return {
            width: 0,
            height: 0,
            getContext: () => ({ drawImage: () => {} }),
            toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['frame'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
    }

    it('captures from the resolved (bridge prefix) URL and revokes it afterwards', async () => {
        setTauriShell(true);
        const video = new FakeVideo();
        const revokeObjectUrl = vi.fn();
        const p = captureVideoPoster(videoReq, {
            createVideo: () => video as unknown as HTMLVideoElement,
            createCanvas: fakeCanvas,
            createObjectUrl: () => 'blob:poster',
            revokeObjectUrl,
            resolveCaptureUrl: async () => 'blob:prefix',
        });
        // The source URL resolves asynchronously; let the resolver settle.
        await Promise.resolve();
        await Promise.resolve();
        expect(video.src).toBe('blob:prefix');
        video.fire('loadedmetadata');
        await expect(p).resolves.toBe('blob:poster');
        expect(revokeObjectUrl).toHaveBeenCalledWith('blob:prefix');
    });

    it('a null resolved URL is a null capture, never a hang', async () => {
        setTauriShell(true);
        const video = new FakeVideo();
        const p = captureVideoPoster(videoReq, {
            createVideo: () => video as unknown as HTMLVideoElement,
            createCanvas: fakeCanvas,
            resolveCaptureUrl: async () => null,
            timeoutMs: 50,
        });
        await expect(p).resolves.toBeNull();
    });
});
