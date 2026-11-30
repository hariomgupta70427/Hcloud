import { BRIDGE_CHUNK_BYTES, fetchRangeViaBridge, type BridgeRangeRef } from '@/lib/desktopRange';
import { getSeamStatus, type SeamStatus } from '@/lib/seamProbe';
import { isSeamUrl } from '@/lib/streamUrl';
import { isTauriShell } from '@/lib/tauriShell';
// The pdf.js worker as a bundled asset URL — a `?url` import, so this is a
// string in the module, not library code in the bundle. The file itself is
// only fetched when a PDF capture creates the worker (see capturePdfPoster).
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/**
 * Real thumbnails for video + PDF, under the old defence.
 *
 * The old rule (RowThumb.tsx) was: a video row never mounts its own
 * `<video>`, because N rows × one streaming video each meant N concurrent
 * full-bridge reads, and opening a file queued behind the very thumbnails it
 * had asked for. That rule still holds for the ROW — the row renders only an
 * `<img>` of a captured frame, or its glyph, never a media element. What
 * changes is behind it: this service captures one poster at a time, only for
 * a row that is actually visible (the component gates on
 * IntersectionObserver), from a small seek target, and caches the result per
 * file. One capture in flight, ever — so a folder of fifty videos costs one
 * stream, not fifty — and a file that scrolls out of view never starts one.
 *
 * PDF first pages come from pdf.js, loaded lazily (dynamic import) so the
 * library is never in the initial bundle; the capture range-fetches through
 * the same stream URL the player uses, so no second Telegram path exists.
 * pdf.js v6 has no worker-less path — `disableWorker` is ignored and
 * getDocument always builds a real module Worker — so the capture points
 * pdf.js at its bundled worker file first (GlobalWorkerOptions.workerSrc).
 * The worker only parses the document; the first page still renders on the
 * main thread, at thumbnail scale. The worker is a same-origin dist asset,
 * allowed by the `worker-src 'self'` CSP on web and desktop.
 *
 * Audio keeps its glyph — no meaningful visual thumbnail exists for sound —
 * so this module deliberately has no audio path.
 *
 * Nothing here stores thumbnail bytes in Telegram, and no capture ever reads
 * a whole file: the video element asks for `metadata` only and seeks to
 * 10% of the duration (clamped to [0.1s, 2s]); pdf.js range-fetches the
 * pages it needs through the bridge.
 */

/** One capture request: which file, and the stream URL to capture from. */
export interface ThumbnailCapture {
    entryId: string;
    kind: 'video' | 'pdf';
    url: string;
    name: string;
    /**
     * The file's bridge ref (Track A, 29 Nov 2026). When the startup probe
     * says the Range seam is dead, the capture reads a prefix of the file
     * through the invoke bridge instead of the dead seam URL — and that
     * needs the manifest id, size and mime. Absent (older callers), the
     * capture falls back to the URL as given: a failed capture keeps the
     * glyph, never a broken image.
     */
    ref?: BridgeRangeRef;
}

/**
 * How much of a file a thumbnail capture reads through the bridge when the
 * seam is dead (Track A, 29 Nov 2026): 8 MiB. Enough for the container
 * metadata plus the small seek target (10% of the duration, clamped to
 * [0.1s, 2s]), never the whole file. A seek past the prefix fails the
 * capture — the row keeps its glyph — instead of stalling the queue.
 */
export const THUMBNAIL_BRIDGE_PREFIX_BYTES = 8 * 1024 * 1024;

/** Seams for `resolveCaptureUrl` (tests inject these; the component passes none). */
export interface CaptureUrlDeps {
    /** The probe verdict (tests). Defaults to the live startup-probe status. */
    probeStatus?: () => SeamStatus;
    /** Injectable bridge range fetch (tests). Defaults to the invoke bridge. */
    fetchRange?: (start: number, end: number) => Promise<Uint8Array>;
    /** Injectable object-URL pair (tests). Defaults to the global URL. */
    createObjectUrl?: (blob: Blob) => string;
}

/**
 * The URL a capture should read from: the seam URL when it works, a
 * temporary bridge-prefix blob URL when the startup probe says the seam
 * produced no response. Returns null only when the bridge prefix itself
 * could not be read — the caller turns that into a null capture (glyph),
 * never a throw, never a hang.
 *
 * Outside the shell, with a working seam, without a bridge ref, or for a
 * non-seam URL, the URL passes through untouched: the bridge is the
 * fallback for a dead seam, not a second transport for everything.
 */
export async function resolveCaptureUrl(
    req: ThumbnailCapture,
    deps: CaptureUrlDeps = {}
): Promise<string | null> {
    if (!isTauriShell()) return req.url;
    const status = (deps.probeStatus ?? getSeamStatus)();
    if (status.state !== 'failed') return req.url;
    const ref = req.ref;
    if (!ref || !isSeamUrl(req.url)) return req.url;
    const limit = Math.min(ref.size, THUMBNAIL_BRIDGE_PREFIX_BYTES);
    if (limit <= 0) return req.url;
    const fetchRange =
        deps.fetchRange ?? ((start: number, end: number) => fetchRangeViaBridge(ref, start, end));
    const createObjectUrl = deps.createObjectUrl ?? defaultObjectUrl;
    try {
        const parts: BlobPart[] = [];
        let fetched = 0;
        while (fetched < limit) {
            const start = fetched;
            const end = Math.min(fetched + BRIDGE_CHUNK_BYTES, limit) - 1;
            const bytes = await fetchRange(start, end);
            if (bytes.byteLength !== end - start + 1) return null;
            parts.push(bytes);
            fetched += bytes.byteLength;
        }
        return createObjectUrl(new Blob(parts));
    } catch {
        return null;
    }
}

/** Minimal pdf.js surface this module uses — the real library is far bigger. */
export interface PdfJsLike {
    GlobalWorkerOptions: { workerSrc: string };
    getDocument(opts: { url: string }): { promise: Promise<PdfDocLike> };
}
export interface PdfDocLike {
    numPages: number;
    getPage(n: number): Promise<PdfPageLike>;
}
export interface PdfPageLike {
    getViewport(opts: { scale: number }): { width: number; height: number };
    render(opts: { canvasContext: unknown; viewport: unknown }): { promise: Promise<unknown> };
}

/** Seams for tests (and for the component, which passes none of these). */
export interface ThumbnailDeps {
    captureVideo?: (req: ThumbnailCapture, deps: ThumbnailDeps) => Promise<string | null>;
    capturePdf?: (req: ThumbnailCapture, deps: ThumbnailDeps) => Promise<string | null>;
    loadPdfjs?: () => Promise<PdfJsLike>;
    /**
     * The pdf.js worker asset URL, for tests. Defaults to the bundled
     * `pdf.worker.min.mjs` asset (the `?url` import at the top of this
     * file). pdf.js v6 always builds a real Worker; without this,
     * getDocument throws 'No "GlobalWorkerOptions.workerSrc" specified'.
     */
    pdfWorkerUrl?: string;
    createVideo?: () => HTMLVideoElement;
    createCanvas?: () => HTMLCanvasElement;
    createObjectUrl?: (blob: Blob) => string;
    revokeObjectUrl?: (url: string) => void;
    timeoutMs?: number;
    /**
     * The capture source URL (Track A, 29 Nov 2026). Defaults to
     * `resolveCaptureUrl` — the seam URL when it works, a bridge-prefix
     * blob when the probe says the seam is dead. The capturers revoke a
     * resolved URL that differs from `req.url` once the capture settles.
     */
    resolveCaptureUrl?: (req: ThumbnailCapture) => Promise<string | null>;
}

/** In-memory poster cache, capped so a long session cannot grow it forever. */
export const THUMBNAIL_CACHE_MAX = 64;

/** A capture that cannot finish in this long is a failure, not a hang. */
export const VIDEO_POSTER_TIMEOUT_MS = 20_000;

/** Longest a poster may be from the rendered page or frame. */
export const THUMBNAIL_MAX_WIDTH = 192;

function defaultObjectUrl(blob: Blob): string {
    return URL.createObjectURL(blob);
}

function defaultRevoke(url: string): void {
    URL.revokeObjectURL(url);
}

/**
 * Where in the video the poster comes from: 10% in, so a black leader or a
 * title card is not the whole story, but never far in — the bridge serves
 * ranges, and a distant seek is a distant read.
 */
export function thumbnailSeekTarget(durationSec: number): number {
    if (!Number.isFinite(durationSec) || durationSec <= 0) return 0.1;
    return Math.min(2, Math.max(0.1, durationSec * 0.1));
}

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();
/** The chain every capture queues behind: one at a time, in request order. */
let tail: Promise<void> = Promise.resolve();

export function cachedThumbnail(entryId: string): string | null {
    return cache.get(entryId) ?? null;
}

export function clearThumbnailCache(deps: Pick<ThumbnailDeps, 'revokeObjectUrl'> = {}): void {
    const revoke = deps.revokeObjectUrl ?? defaultRevoke;
    for (const url of cache.values()) {
        try {
            revoke(url);
        } catch {
            /* a revoked URL is already gone */
        }
    }
    cache.clear();
}

function store(entryId: string, url: string, revoke: (url: string) => void): void {
    cache.set(entryId, url);
    while (cache.size > THUMBNAIL_CACHE_MAX) {
        const oldest = cache.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        const oldUrl = cache.get(oldest);
        cache.delete(oldest);
        if (oldUrl !== undefined) {
            try {
                revoke(oldUrl);
            } catch {
                /* already gone */
            }
        }
    }
}

/**
 * Capture (or reuse) one file's poster. Concurrent requests for the same
 * file coalesce into one capture; different files queue strictly behind
 * each other. A null or a thrown capture is never cached, so a retry is
 * always possible and a failure never poisons the queue behind it.
 */
export function requestThumbnail(req: ThumbnailCapture, deps: ThumbnailDeps = {}): Promise<string | null> {
    const hit = cache.get(req.entryId);
    if (hit) return Promise.resolve(hit);
    const inflight = pending.get(req.entryId);
    if (inflight) return inflight;

    const run = tail.then(async (): Promise<string | null> => {
        try {
            const capturer = req.kind === 'video' ? (deps.captureVideo ?? captureVideoPoster) : (deps.capturePdf ?? capturePdfPoster);
            const url = await capturer(req, deps);
            if (url) store(req.entryId, url, deps.revokeObjectUrl ?? defaultRevoke);
            return url;
        } catch {
            return null;
        } finally {
            pending.delete(req.entryId);
        }
    });
    // The tail must never reject: a failed capture still lets the next one run.
    tail = run.then(
        () => {},
        () => {}
    );
    pending.set(req.entryId, run);
    return run;
}

/**
 * One video poster frame, from a DETACHED element — never mounted in a row.
 *
 * `preload="metadata"` so the element asks for the header only, then one
 * seek to the small target and one drawn frame. The element is unloaded
 * afterwards (src removed, load() called) so the bridge read stops instead
 * of lingering behind the list.
 */
export function captureVideoPoster(req: ThumbnailCapture, deps: ThumbnailDeps = {}): Promise<string | null> {
    const createVideo = deps.createVideo ?? (() => document.createElement('video'));
    const createCanvas = deps.createCanvas ?? (() => document.createElement('canvas'));
    const createObjectUrl = deps.createObjectUrl ?? defaultObjectUrl;
    const revokeObjectUrl = deps.revokeObjectUrl ?? defaultRevoke;
    const timeoutMs = deps.timeoutMs ?? VIDEO_POSTER_TIMEOUT_MS;
    return new Promise<string | null>((resolve) => {
        const video = createVideo();
        let settled = false;
        // The source URL the element reads from: the seam URL when it works,
        // a temporary bridge-prefix blob when the probe says the seam is dead
        // (Track A). Resolved after the listeners are registered, so the
        // element's own events can never arrive before anyone is listening;
        // a capture that settles first still revokes a late-resolved URL.
        let sourceUrl: string | null = null;
        const timer = setTimeout(() => finish(null), timeoutMs);

        function cleanup(): void {
            clearTimeout(timer);
            video.removeEventListener('loadedmetadata', onMetadata);
            video.removeEventListener('seeked', onSeeked);
            video.removeEventListener('error', onError);
            try {
                video.pause();
            } catch {
                /* already stopped */
            }
            try {
                video.removeAttribute('src');
            } catch {
                /* already unloaded */
            }
            try {
                video.src = '';
            } catch {
                /* already unloaded */
            }
            try {
                video.load();
            } catch {
                /* already unloaded */
            }
        }

        function finish(url: string | null): void {
            if (settled) return;
            settled = true;
            cleanup();
            if (sourceUrl !== null && sourceUrl !== req.url) {
                try {
                    revokeObjectUrl(sourceUrl);
                } catch {
                    /* a revoked URL is already gone */
                }
            }
            resolve(url);
        }

        function onMetadata(): void {
            try {
                video.currentTime = thumbnailSeekTarget(video.duration);
            } catch {
                finish(null);
            }
        }

        function onSeeked(): void {
            try {
                const width = video.videoWidth > 0 ? video.videoWidth : THUMBNAIL_MAX_WIDTH;
                const height = video.videoHeight > 0 ? video.videoHeight : Math.round((THUMBNAIL_MAX_WIDTH * 9) / 16);
                const scale = Math.min(1, THUMBNAIL_MAX_WIDTH / width);
                const canvas = createCanvas();
                canvas.width = Math.max(1, Math.round(width * scale));
                canvas.height = Math.max(1, Math.round(height * scale));
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    finish(null);
                    return;
                }
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                if (typeof canvas.toBlob !== 'function') {
                    finish(null);
                    return;
                }
                canvas.toBlob((blob) => {
                    if (!blob) {
                        finish(null);
                        return;
                    }
                    try {
                        finish(createObjectUrl(blob));
                    } catch {
                        finish(null);
                    }
                }, 'image/png');
            } catch {
                finish(null);
            }
        }

        function onError(): void {
            finish(null);
        }

        video.addEventListener('loadedmetadata', onMetadata);
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('error', onError);
        video.preload = 'metadata';
        video.muted = true;
        video.playsInline = true;
        // Windows round 2 item 3: the capture reads a CROSS-ORIGIN seam URL
        // (https://hcloud-range.localhost vs the app origin). Without
        // crossOrigin the drawn frame taints the canvas and toBlob throws,
        // so every video tile kept its glyph while playback — which never
        // touches a canvas — worked fine. The seam answers every response
        // with Access-Control-Allow-Origin: * (range_seam.rs), so an
        // anonymous CORS fetch keeps the canvas clean. It must be set
        // BEFORE src is assigned below: the fetch mode is fixed at
        // assignment time. Harmless for same-origin sources (the web's
        // Service Worker URL, a bridge-prefix blob URL) — CORS mode with a
        // same-origin URL just works.
        video.crossOrigin = 'anonymous';
        void (deps.resolveCaptureUrl ?? ((r: ThumbnailCapture) => resolveCaptureUrl(r)))(req).then(
            (resolved) => {
                if (settled) {
                    // The capture already finished (error/timeout) — a
                    // temporary URL must still be revoked, never leaked.
                    if (resolved !== null && resolved !== req.url) {
                        try {
                            revokeObjectUrl(resolved);
                        } catch {
                            /* a revoked URL is already gone */
                        }
                    }
                    return;
                }
                if (resolved === null) {
                    finish(null);
                    return;
                }
                sourceUrl = resolved;
                video.src = resolved;
            }
        );
    });
}

/**
 * One PDF first page, rendered by pdf.js — loaded lazily, on the main
 * thread, from the file's own stream URL (so pdf.js range-fetches only the
 * bytes the first page needs). The library is never imported statically:
 * `await import('pdfjs-dist')` below is the only reference, and the bundle
 * splits it into its own chunk. The WORKER, though, is real in pdf.js v6:
 * `disableWorker` is ignored and getDocument always builds a module Worker,
 * so the capture points pdf.js at its bundled worker asset first — without
 * it, getDocument throws 'No "GlobalWorkerOptions.workerSrc" specified'
 * and every PDF tile keeps its glyph.
 */
export async function capturePdfPoster(req: ThumbnailCapture, deps: ThumbnailDeps = {}): Promise<string | null> {
    const createCanvas = deps.createCanvas ?? (() => document.createElement('canvas'));
    const createObjectUrl = deps.createObjectUrl ?? defaultObjectUrl;
    const revokeObjectUrl = deps.revokeObjectUrl ?? defaultRevoke;
    // The source URL pdf.js reads from: the seam URL when it works, a
    // temporary bridge-prefix blob when the probe says the seam is dead
    // (Track A). A null resolution is a null capture, never a throw.
    const sourceUrl = await (deps.resolveCaptureUrl ?? ((r: ThumbnailCapture) => resolveCaptureUrl(r)))(req);
    if (sourceUrl === null) return null;
    try {
        const loadPdfjs = deps.loadPdfjs ?? (async () => (await import('pdfjs-dist')) as unknown as PdfJsLike);
        const pdfjs = await loadPdfjs();
        // BEFORE getDocument: the worker source is read when the Worker is
        // constructed, and a late assignment would not save the capture.
        pdfjs.GlobalWorkerOptions.workerSrc = deps.pdfWorkerUrl ?? pdfWorkerUrl;
        const doc = await pdfjs.getDocument({ url: sourceUrl }).promise;
        if (doc.numPages < 1) return null;
        const page = await doc.getPage(1);
        const atOne = page.getViewport({ scale: 1 });
        const scale = Math.min(1, THUMBNAIL_MAX_WIDTH / Math.max(1, atOne.width));
        const viewport = page.getViewport({ scale });
        const canvas = createCanvas();
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        await page.render({ canvasContext: ctx, viewport }).promise;
        if (typeof canvas.toBlob !== 'function') return null;
        const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) return null;
        return createObjectUrl(blob);
    } catch {
        return null;
    } finally {
        if (sourceUrl !== req.url) {
            try {
                revokeObjectUrl(sourceUrl);
            } catch {
                /* a revoked URL is already gone */
            }
        }
    }
}
