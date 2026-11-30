import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    THUMBNAIL_CACHE_MAX,
    VIDEO_POSTER_TIMEOUT_MS,
    capturePdfPoster,
    captureVideoPoster,
    cachedThumbnail,
    clearThumbnailCache,
    requestThumbnail,
    thumbnailSeekTarget,
    type ThumbnailCapture,
} from '@/lib/thumbnails';

/**
 * Real thumbnails for video + PDF, under the old defence.
 *
 * The old rule (RowThumb.tsx) was: a video row never mounts its own <video>,
 * because N rows × one streaming video each meant N concurrent full-bridge
 * reads. That rule stays for the ROW — the row still renders only an <img> or
 * a glyph, never a media element. What changes is behind it: a thumbnail
 * SERVICE that captures one poster at a time, only for a row that is actually
 * visible, from a small seek target, and caches the result per file. One
 * capture in flight, ever — so a folder of fifty videos costs one stream,
 * not fifty, and a file that scrolls out of view never starts a capture.
 *
 * PDF first pages come from pdf.js, loaded lazily (dynamic import) so the
 * library is never in the initial bundle; the capture range-fetches through
 * the same stream URL the player uses, so no second Telegram path exists.
 */

const videoReq: ThumbnailCapture = {
    entryId: 'e-video',
    kind: 'video',
    url: '/hcloud-stream/mf-v/clip.mp4?d=inline&t=tok',
    name: 'clip.mp4',
};

const pdfReq: ThumbnailCapture = {
    entryId: 'e-pdf',
    kind: 'pdf',
    url: '/hcloud-stream/mf-p/doc.pdf?d=inline&t=tok',
    name: 'doc.pdf',
};

beforeEach(() => {
    clearThumbnailCache({ revokeObjectUrl: () => {} });
});

describe('thumbnailSeekTarget — a small seek, never the middle of the file', () => {
    it('takes 10% of the duration, clamped to [0.1s, 2s]', () => {
        expect(thumbnailSeekTarget(60)).toBe(2);
        expect(thumbnailSeekTarget(10)).toBe(1);
        expect(thumbnailSeekTarget(5)).toBe(0.5);
        expect(thumbnailSeekTarget(0.5)).toBe(0.1);
        expect(thumbnailSeekTarget(0)).toBe(0.1);
    });
});

describe('requestThumbnail — one capture at a time, cached per file', () => {
    it('runs captures strictly one at a time, in request order', async () => {
        const order: string[] = [];
        let releaseFirst!: () => void;
        const capture = (req: ThumbnailCapture) => {
            order.push(`start:${req.entryId}`);
            if (req.entryId === 'a') {
                return new Promise<string | null>((resolve) => {
                    releaseFirst = () => {
                        order.push('end:a');
                        resolve('blob:a');
                    };
                });
            }
            order.push(`end:${req.entryId}`);
            return Promise.resolve(`blob:${req.entryId}`);
        };
        const pA = requestThumbnail({ ...videoReq, entryId: 'a' }, { captureVideo: capture });
        const pB = requestThumbnail({ ...videoReq, entryId: 'b' }, { captureVideo: capture });
        const pC = requestThumbnail({ ...pdfReq, entryId: 'c' }, { capturePdf: capture });
        // b and c must not start while a is still capturing.
        await new Promise((r) => setTimeout(r, 10));
        expect(order).toEqual(['start:a']);
        releaseFirst();
        expect(await pA).toBe('blob:a');
        expect(await pB).toBe('blob:b');
        expect(await pC).toBe('blob:c');
        expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
    });

    it('caches per file: a second request for the same entry never re-captures', async () => {
        let calls = 0;
        const capture = async () => {
            calls++;
            return 'blob:once';
        };
        expect(await requestThumbnail(videoReq, { captureVideo: capture })).toBe('blob:once');
        expect(await requestThumbnail(videoReq, { captureVideo: capture })).toBe('blob:once');
        expect(calls).toBe(1);
        expect(cachedThumbnail('e-video')).toBe('blob:once');
    });

    it('coalesces concurrent duplicate requests into one capture', async () => {
        let calls = 0;
        const capture = async () => {
            calls++;
            await new Promise((r) => setTimeout(r, 5));
            return 'blob:shared';
        };
        const [a, b] = await Promise.all([
            requestThumbnail(videoReq, { captureVideo: capture }),
            requestThumbnail(videoReq, { captureVideo: capture }),
        ]);
        expect(a).toBe('blob:shared');
        expect(b).toBe('blob:shared');
        expect(calls).toBe(1);
    });

    it('a failed capture returns null, is not cached, and does not block the queue', async () => {
        let calls = 0;
        const capture = async (req: ThumbnailCapture) => {
            calls++;
            if (req.entryId === 'bad') throw new Error('no bytes');
            return 'blob:good';
        };
        expect(await requestThumbnail({ ...videoReq, entryId: 'bad' }, { captureVideo: capture })).toBeNull();
        expect(cachedThumbnail('bad')).toBeNull();
        // Retry is allowed, and the next file still captures.
        expect(await requestThumbnail({ ...videoReq, entryId: 'bad' }, { captureVideo: capture })).toBeNull();
        expect(await requestThumbnail({ ...videoReq, entryId: 'good' }, { captureVideo: capture })).toBe('blob:good');
        expect(calls).toBe(3);
    });

    it('a null capture (no frame, empty PDF) is not cached either', async () => {
        let calls = 0;
        const capture = async () => {
            calls++;
            return null;
        };
        expect(await requestThumbnail(pdfReq, { capturePdf: capture })).toBeNull();
        expect(await requestThumbnail(pdfReq, { capturePdf: capture })).toBeNull();
        expect(calls).toBe(2);
    });

    it('dispatches by kind: video requests never touch the PDF capturer and vice versa', async () => {
        let videoCalls = 0;
        let pdfCalls = 0;
        await requestThumbnail(videoReq, {
            captureVideo: async () => {
                videoCalls++;
                return 'blob:v';
            },
            capturePdf: async () => {
                pdfCalls++;
                return 'blob:p';
            },
        });
        await requestThumbnail(pdfReq, {
            captureVideo: async () => {
                videoCalls++;
                return 'blob:v';
            },
            capturePdf: async () => {
                pdfCalls++;
                return 'blob:p';
            },
        });
        expect(videoCalls).toBe(1);
        expect(pdfCalls).toBe(1);
    });

    it('caps the cache: the oldest entry is evicted (and its object URL revoked) past the cap', async () => {
        const revoked: string[] = [];
        const capture = async (req: ThumbnailCapture) => `blob:${req.entryId}`;
        for (let i = 0; i < THUMBNAIL_CACHE_MAX + 1; i++) {
            await requestThumbnail(
                { ...videoReq, entryId: `f${i}` },
                { captureVideo: capture, revokeObjectUrl: (u) => revoked.push(u) }
            );
        }
        expect(cachedThumbnail('f0')).toBeNull();
        expect(revoked).toEqual(['blob:f0']);
        expect(cachedThumbnail(`f${THUMBNAIL_CACHE_MAX}`)).toBe(`blob:f${THUMBNAIL_CACHE_MAX}`);
    });
});

describe('captureVideoPoster — a detached element, metadata only, one small seek', () => {
    /** A video element that never touches the network: the test drives its events. */
    class FakeVideo {
        preload = '';
        muted = false;
        playsInline = false;
        src = '';
        duration = 20;
        videoWidth = 640;
        videoHeight = 360;
        readyState = 0;
        private handlers = new Map<string, Array<() => void>>();
        private _currentTime = 0;
        get currentTime() {
            return this._currentTime;
        }
        set currentTime(v: number) {
            this._currentTime = v;
            this.fire('seeked');
        }
        paused = true;
        loadCalled = 0;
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
        pause() {
            this.paused = true;
        }
        load() {
            this.loadCalled++;
        }
    }

    function fakeCanvas() {
        return {
            width: 0,
            height: 0,
            getContext: () => ({ drawImage: () => {} }),
            toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['frame'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
    }

    it('asks for metadata only, seeks to the small target, draws one frame, then unloads', async () => {
        const video = new FakeVideo();
        const p = captureVideoPoster(videoReq, {
            createVideo: () => video as unknown as HTMLVideoElement,
            createCanvas: fakeCanvas,
            createObjectUrl: () => 'blob:poster',
        });
        // metadata arrives: the capturer must seek to 10% of 20s = 2s.
        video.fire('loadedmetadata');
        expect(video.preload).toBe('metadata');
        expect(video.muted).toBe(true);
        expect(video.currentTime).toBe(2);
        await expect(p).resolves.toBe('blob:poster');
        // The element is unloaded so the bridge read stops.
        expect(video.src).toBe('');
        expect(video.loadCalled).toBeGreaterThan(0);
    });

    it('🔴 sets crossOrigin=anonymous BEFORE assigning src — otherwise the canvas is tainted and toBlob throws', async () => {
        // Windows round 2 item 3: the capture <video> reads a CROSS-ORIGIN
        // seam URL (https://hcloud-range.localhost vs the app origin), and
        // without crossOrigin the drawn frame taints the canvas, so
        // canvas.toBlob throws SecurityError and every video tile keeps its
        // glyph — while playback (which never touches a canvas) works fine.
        // The fetch mode is fixed when src is assigned, so a late
        // crossOrigin would not un-taint the frame: the order is the test.
        const video = new FakeVideo();
        let crossOriginAtSrcAssign: string | null = 'unset';
        let srcValue = '';
        Object.defineProperty(video, 'src', {
            configurable: true,
            get: () => srcValue,
            set: (v: string) => {
                if (srcValue === '' && v !== '') {
                    crossOriginAtSrcAssign =
                        (video as unknown as { crossOrigin?: string }).crossOrigin ?? 'unset';
                }
                srcValue = v;
            },
        });
        const p = captureVideoPoster(videoReq, {
            createVideo: () => video as unknown as HTMLVideoElement,
            createCanvas: fakeCanvas,
            createObjectUrl: () => 'blob:poster',
        });
        // The source URL resolves asynchronously; wait for the assignment
        // before driving the metadata event, as a real browser would — the
        // fetch (and its CORS mode) starts at assignment time, and the
        // capture completes on the metadata/seeked events that follow it.
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(srcValue).toBe(videoReq.url);
        video.fire('loadedmetadata');
        await expect(p).resolves.toBe('blob:poster');
        expect((video as unknown as { crossOrigin?: string }).crossOrigin).toBe('anonymous');
        expect(crossOriginAtSrcAssign).toBe('anonymous');
    });

    it('a tainted canvas (toBlob throws) resolves null — the tile keeps its glyph, never a hang', async () => {
        const video = new FakeVideo();
        const taintedCanvas = {
            width: 0,
            height: 0,
            getContext: () => ({ drawImage: () => {} }),
            toBlob: () => {
                throw new Error('SecurityError: The operation is insecure.');
            },
        } as unknown as HTMLCanvasElement;
        const p = captureVideoPoster(videoReq, {
            createVideo: () => video as unknown as HTMLVideoElement,
            createCanvas: () => taintedCanvas,
        });
        video.fire('loadedmetadata');
        await expect(p).resolves.toBeNull();
    });

    it('a video that errors (or never loads) resolves null — never a hang, never a throw', async () => {
        const video = new FakeVideo();
        const p = captureVideoPoster(videoReq, {
            createVideo: () => video as unknown as HTMLVideoElement,
            createCanvas: fakeCanvas,
            timeoutMs: 50,
        });
        video.fire('error');
        await expect(p).resolves.toBeNull();
        const slow = new FakeVideo();
        const p2 = captureVideoPoster(videoReq, {
            createVideo: () => slow as unknown as HTMLVideoElement,
            createCanvas: fakeCanvas,
            timeoutMs: 20,
        });
        await expect(p2).resolves.toBeNull();
    });

    it('never waits longer than VIDEO_POSTER_TIMEOUT_MS by default', () => {
        expect(VIDEO_POSTER_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    });
});

describe('capturePdfPoster — pdf.js is lazy, never in the initial bundle', () => {
    it('the service loads pdf.js through a dynamic import, not a static one', () => {
        const src = readFileSync('src/lib/thumbnails.ts', 'utf8');
        expect(src).toContain("await import('pdfjs-dist')");
        expect(src).not.toMatch(/^import .* from 'pdfjs-dist'/m);
        expect(src).not.toMatch(/from "pdfjs-dist"/);
        // The worker is a bundled asset URL (?url), not library code in the
        // bundle — the file itself is only fetched when a PDF is captured.
        expect(src).toContain('pdf.worker.min.mjs?url');
    });

    it('🔴 sets GlobalWorkerOptions.workerSrc before getDocument — pdf.js v6 has no disableWorker path', async () => {
        // Windows round 2 item 3: pdf.js is v6.5.438, and in v6 the
        // getDocument option `disableWorker: true` is dead (the string does
        // not occur in pdf.mjs) — getDocument ALWAYS builds a real Worker
        // and throws 'No "GlobalWorkerOptions.workerSrc" specified' when
        // none is configured. The app never set one and never bundled the
        // worker, so every PDF capture threw at getDocument and every PDF
        // tile kept its glyph. The capture must point pdf.js at its bundled
        // worker BEFORE getDocument runs.
        let workerSrcAtCall: string | null = null;
        const fakePdfjs = {
            GlobalWorkerOptions: { workerSrc: '' },
            getDocument: (opts: { url: string; disableWorker?: boolean }) => {
                workerSrcAtCall = fakePdfjs.GlobalWorkerOptions.workerSrc;
                expect(opts.url).toBe(pdfReq.url);
                expect(opts.disableWorker).toBeUndefined();
                return {
                    promise: Promise.resolve({
                        numPages: 1,
                        getPage: async () => ({
                            getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
                            render: () => ({ promise: Promise.resolve() }),
                        }),
                    }),
                };
            },
        };
        const url = await capturePdfPoster(pdfReq, {
            loadPdfjs: async () => fakePdfjs as never,
            pdfWorkerUrl: '/assets/pdf.worker-test.mjs',
            createCanvas: () =>
                ({
                    width: 0,
                    height: 0,
                    getContext: () => ({}),
                    toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['page'], { type: 'image/png' })),
                }) as unknown as HTMLCanvasElement,
            createObjectUrl: () => 'blob:pdf-poster',
        });
        expect(url).toBe('blob:pdf-poster');
        expect(workerSrcAtCall).toBe('/assets/pdf.worker-test.mjs');
    });

    it('renders the first page only, at thumbnail scale, and returns its blob URL', async () => {
        const rendered: Array<{ scale: number }> = [];
        let renders = 0;
        const fakePdfjs = {
            GlobalWorkerOptions: { workerSrc: '' },
            getDocument: (opts: { url: string; disableWorker?: boolean }) => {
                expect(opts.url).toBe(pdfReq.url);
                // pdf.js v6 ignores `disableWorker` — the worker is real, so
                // its source must already be set when getDocument runs.
                expect(opts.disableWorker).toBeUndefined();
                expect(fakePdfjs.GlobalWorkerOptions.workerSrc).toMatch(/\.mjs$/);
                return {
                    promise: Promise.resolve({
                        numPages: 12,
                        getPage: async (n: number) => {
                            expect(n).toBe(1);
                            return {
                                getViewport: ({ scale }: { scale: number }) => {
                                    rendered.push({ scale });
                                    return { width: 612 * scale, height: 792 * scale };
                                },
                                render: () => {
                                    renders++;
                                    return { promise: Promise.resolve() };
                                },
                            };
                        },
                    }),
                };
            },
        };
        const url = await capturePdfPoster(pdfReq, {
            loadPdfjs: async () => fakePdfjs as never,
            createCanvas: () =>
                ({
                    width: 0,
                    height: 0,
                    getContext: () => ({}),
                    toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['page'], { type: 'image/png' })),
                }) as unknown as HTMLCanvasElement,
            createObjectUrl: () => 'blob:pdf-page',
        });
        expect(url).toBe('blob:pdf-page');
        expect(renders).toBe(1);
        // Thumbnail scale: the viewport actually rendered is no wider than
        // ~192px (a 612pt-wide page at scale ≤ 192/612). Measuring the page
        // at scale 1 first is what finds that scale.
        expect(rendered.length).toBeGreaterThanOrEqual(1);
        expect(rendered[rendered.length - 1].scale).toBeLessThanOrEqual(192 / 612 + 0.01);
    });

    it('a PDF that fails to load resolves null', async () => {
        const url = await capturePdfPoster(pdfReq, {
            loadPdfjs: async () => ({
                getDocument: () => ({ promise: Promise.reject(new Error('corrupt')) }),
            }) as never,
        });
        expect(url).toBeNull();
    });
});
