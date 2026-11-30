/**
 * Chunked full-file download for the Tauri desktop shell (Phase 3 recheck,
 * 29 Nov 2026, findings 3 + 4).
 *
 * WHY THIS EXISTS: a Tauri custom-scheme response is one `Vec<u8>` capped
 * at 32 MiB (`MAX_SEAM_WINDOW_BYTES` in `src-tauri/src/range_seam.rs`). A
 * no-Range `fetch()` of a larger file returns 206 with `Content-Length:
 * 33554432` — a silent truncation. Worse, the old public-share path blobbed
 * that truncated response, checked `blob.size` against the 100 MB cap, and
 * uploaded the 32 MiB prefix to R2 as if it were the whole file: the
 * recipient got a corrupt file behind a valid link.
 *
 * So a full-file fetch on desktop NEVER trusts one response:
 *   * the file is fetched in closed ranges of `DESKTOP_DOWNLOAD_CHUNK_BYTES`;
 *   * every chunk's `Content-Range` total must equal the entry's KNOWN size
 *     (from the index, not from any response) and its extent must match the
 *     range that was asked for;
 *   * every chunk body must be exactly the length asked for;
 *   * the assembled Blob's size must equal the known size.
 * Any mismatch throws LOUDLY — a partial file is never handed on as whole.
 * The 32 MiB window is NOT enlarged: the fix is ranges, not a bigger buffer.
 *
 * Downloads are saved through a same-origin `blob:` URL anchor click, which
 * Chromium's download manager handles. A synthetic anchor pointed at
 * `hcloud-range://…?d=attachment` does NOT download from a custom scheme
 * (finding 4) — no download hook, plugin, or fs/shell/dialog capability
 * grant is needed for the blob route, and none was added.
 *
 * This module is transport-agnostic (it takes any fetchable URL), but its
 * only callers are the desktop paths in `FilesPage.tsx` (download, public
 * share, play-from-memory). The web keeps its streaming anchor download:
 * the Service Worker streams to disk as bytes arrive, which is what makes a
 * 3.4 GB file possible without holding it in memory — this chunked Blob
 * necessarily holds the whole file in memory, so it is a desktop-only path
 * and play-from-memory already caps its size via `memoryPlayPlan`.
 */

import { BRIDGE_CHUNK_BYTES, fetchRangeViaBridge, type BridgeRangeRef } from '@/lib/desktopRange';

export const DESKTOP_DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * Cap for progressive in-memory playback over the invoke bridge
 * (`progressiveBridgeBlob` below): 1 GiB. The blob holds at most this
 * many bytes of the file — a multi-GB file is never loaded fully into
 * memory. Past the cap playback stops growing and the UI must say so
 * ("first 1 GiB buffered — download the full file for the rest") instead
 * of pretending the file ended. Files at or under the existing 256 MiB
 * whole-blob cap (`MEMORY_PLAY_MAX_BYTES`) never reach this path: they
 * play from one complete blob.
 */
export const BRIDGE_BLOB_GROWTH_CAP_BYTES = 1024 * 1024 * 1024;

export interface DownloadFullFileOptions {
    /** Bytes per closed-range request. Defaults to DESKTOP_DOWNLOAD_CHUNK_BYTES. */
    chunkBytes?: number;
    /** Called with bytes assembled so far and the known total, after each chunk. */
    onProgress?: (downloadedBytes: number, totalBytes: number) => void;
    /** Injectable fetch (tests). Defaults to the global fetch. */
    fetchFn?: typeof fetch;
}

function parseContentRange(
    value: string | null
): { start: number; end: number; total: number } | null {
    if (!value) return null;
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value.trim());
    if (!m) return null;
    return { start: Number(m[1]), end: Number(m[2]), total: Number(m[3]) };
}

/**
 * Fetch a whole file in closed ranges and assemble a Blob — refusing loudly
 * on any size disagreement. `expectedSize` is the entry's known size from
 * the index; a response that disagrees with it is a truncation, never a
 * "smaller file".
 */
export async function downloadFullFile(
    url: string,
    expectedSize: number,
    options: DownloadFullFileOptions = {}
): Promise<Blob> {
    const chunkBytes = options.chunkBytes ?? DESKTOP_DOWNLOAD_CHUNK_BYTES;
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    if (!Number.isFinite(expectedSize) || expectedSize < 0) {
        throw new Error(`downloadFullFile: refusing to fetch a file of unknown size (${url})`);
    }
    if (expectedSize === 0) return new Blob([]);
    const parts: BlobPart[] = [];
    let downloaded = 0;
    while (downloaded < expectedSize) {
        const start = downloaded;
        const end = Math.min(downloaded + chunkBytes, expectedSize) - 1;
        const want = end - start + 1;
        const res = await fetchFn(url, { headers: { Range: `bytes=${start}-${end}` } });
        if (!res.ok) {
            throw new Error(
                `Download failed: the file could not be read (HTTP ${res.status} ${res.statusText}). ` +
                    `Got ${downloaded} of ${expectedSize} bytes before the failure — nothing was saved.`
            );
        }
        const contentRange = parseContentRange(res.headers.get('content-range'));
        if (!contentRange) {
            throw new Error(
                `Download refused: the server answered without a Content-Range for bytes ${start}-${end}. ` +
                    `Without it a truncated response cannot be told from a whole one, so nothing was saved.`
            );
        }
        if (contentRange.total !== expectedSize) {
            throw new Error(
                `Download refused: the server says this file is ${contentRange.total} bytes, ` +
                    `but the file is ${expectedSize} bytes — the response was truncated. ` +
                    `Nothing was saved; the file on the server is untouched.`
            );
        }
        if (contentRange.start !== start || contentRange.end !== end) {
            throw new Error(
                `Download refused: asked for bytes ${start}-${end} but the server answered ` +
                    `${contentRange.start}-${contentRange.end}. Nothing was saved.`
            );
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength !== want) {
            throw new Error(
                `Download refused: asked for ${want} bytes (${start}-${end}) but received ` +
                    `${buf.byteLength} — a short read. Nothing was saved.`
            );
        }
        parts.push(buf.buffer);
        downloaded += buf.byteLength;
        options.onProgress?.(downloaded, expectedSize);
    }
    const blob = new Blob(parts);
    if (blob.size !== expectedSize) {
        throw new Error(
            `Download refused: assembled ${blob.size} bytes but the file is ${expectedSize} bytes. ` +
                `Nothing was saved.`
        );
    }
    return blob;
}

/**
 * Save a Blob through a same-origin blob: URL anchor click — the download
 * route Chromium handles in the Tauri shell. The object URL is revoked
 * after the click; the browser owns the file from there.
 */
export function saveBlobToDownloads(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    try {
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    } finally {
        // Revoke on the next tick, not synchronously: the click must have
        // been dispatched before the URL dies.
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
    }
}

/* ── invoke bridge fallback ───────────────────────────────────────────────
 *
 * The same chunked download as `downloadFullFile`, but every range comes
 * through the invoke bridge (`hcloud_range_stream`) instead of a `fetch()`
 * of the seam URL. Downloads must use the working path: when the seam
 * probe says the seam is dead, the fetch-based downloader would fail on
 * the first chunk with no response at all — the bridge is the path that
 * reaches Rust. The verification is identical (per-chunk exact length,
 * total match), so a partial file is never handed on as whole here either.
 */

export interface BridgeDownloadOptions {
    /** Bytes per bridge range. Defaults to BRIDGE_CHUNK_BYTES (4 MiB). */
    chunkBytes?: number;
    /** Called with bytes assembled so far and the known total, after each chunk. */
    onProgress?: (downloadedBytes: number, totalBytes: number) => void;
    /** Injectable range fetch (tests). Defaults to the invoke bridge. */
    fetchRange?: (start: number, end: number) => Promise<Uint8Array>;
}

export async function downloadFullFileViaBridge(
    ref: BridgeRangeRef,
    expectedSize: number,
    options: BridgeDownloadOptions = {}
): Promise<Blob> {
    const chunkBytes = options.chunkBytes ?? BRIDGE_CHUNK_BYTES;
    const fetchRange =
        options.fetchRange ?? ((start: number, end: number) => fetchRangeViaBridge(ref, start, end));
    if (!Number.isFinite(expectedSize) || expectedSize < 0) {
        throw new Error(
            `downloadFullFileViaBridge: refusing to fetch a file of unknown size (${ref.id})`
        );
    }
    if (expectedSize === 0) return new Blob([]);
    const parts: BlobPart[] = [];
    let downloaded = 0;
    while (downloaded < expectedSize) {
        const start = downloaded;
        const end = Math.min(downloaded + chunkBytes, expectedSize) - 1;
        const want = end - start + 1;
        const bytes = await fetchRange(start, end);
        if (bytes.byteLength !== want) {
            throw new Error(
                `Download refused: asked for ${want} bytes (${start}-${end}) but received ` +
                    `${bytes.byteLength} — a short read. Nothing was saved.`
            );
        }
        parts.push(bytes);
        downloaded += bytes.byteLength;
        options.onProgress?.(downloaded, expectedSize);
    }
    const blob = new Blob(parts);
    if (blob.size !== expectedSize) {
        throw new Error(
            `Download refused: assembled ${blob.size} bytes but the file is ${expectedSize} bytes. ` +
                `Nothing was saved.`
        );
    }
    return blob;
}

/* ── progressive in-memory playback over the bridge ───────────────────────
 *
 * For a video too big for one whole blob (over the 256 MiB
 * `MEMORY_PLAY_MAX_BYTES` cap), the player cannot wait for the full file
 * and cannot hold it either. So the blob GROWS: ranges arrive sequentially
 * over the bridge, and after each one a new blob URL is minted from all
 * parts so far while the previous URL is revoked — the player swaps to the
 * longer blob and keeps playing from where it was. Growth stops at
 * `BRIDGE_BLOB_GROWTH_CAP_BYTES` (1 GiB): past that the file keeps its
 * remaining bytes undownloaded, the update says `capped: true`, and the
 * UI must offer Download for the rest instead of pretending the file
 * ended. Seeking works inside the downloaded prefix; the seam (once
 * fixed) is what restores full seeking for large files.
 */

export interface ProgressiveBlobUpdate {
    /** The current blob URL — the player points its `src` here. */
    url: string;
    downloaded: number;
    total: number;
    /** True when the file is larger than the growth cap and growth stopped there. */
    capped: boolean;
    /** True when no more growth will happen (file complete, capped, or cancelled). */
    done: boolean;
}

export interface ProgressiveBlobOptions {
    /** Bytes per bridge range. Defaults to BRIDGE_CHUNK_BYTES (4 MiB). */
    chunkBytes?: number;
    /** Growth cap override (tests). Defaults to BRIDGE_BLOB_GROWTH_CAP_BYTES. */
    growthCapBytes?: number;
    /** Injectable range fetch (tests). Defaults to the invoke bridge. */
    fetchRange?: (start: number, end: number) => Promise<Uint8Array>;
    /** Injectable object-URL pair (tests). Defaults to the global URL. */
    createObjectUrl?: (blob: Blob) => string;
    revokeObjectUrl?: (url: string) => void;
    /** Called with a fresh update after every chunk. */
    onUrl?: (update: ProgressiveBlobUpdate) => void;
}

export interface ProgressiveBlobHandle {
    /** Resolves with the final update when growth stops. Never rejects on cancel. */
    done: Promise<ProgressiveBlobUpdate>;
    /** Stop fetching after the chunk in flight; the latest URL stays usable. */
    cancel(): void;
}

export function progressiveBridgeBlob(
    ref: BridgeRangeRef,
    options: ProgressiveBlobOptions = {}
): ProgressiveBlobHandle {
    const chunkBytes = options.chunkBytes ?? BRIDGE_CHUNK_BYTES;
    const growthCap = options.growthCapBytes ?? BRIDGE_BLOB_GROWTH_CAP_BYTES;
    const fetchRange =
        options.fetchRange ?? ((start: number, end: number) => fetchRangeViaBridge(ref, start, end));
    const createObjectUrl = options.createObjectUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
    const revokeObjectUrl = options.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));
    const limit = Math.min(ref.size, growthCap);
    const capped = ref.size > growthCap;
    let cancelled = false;
    let currentUrl: string | null = null;

    const done = (async (): Promise<ProgressiveBlobUpdate> => {
        const parts: BlobPart[] = [];
        let downloaded = 0;
        let last: ProgressiveBlobUpdate = {
            url: '',
            downloaded: 0,
            total: ref.size,
            capped,
            done: false,
        };
        while (!cancelled && downloaded < limit) {
            const start = downloaded;
            const end = Math.min(downloaded + chunkBytes, limit) - 1;
            const want = end - start + 1;
            const bytes = await fetchRange(start, end);
            if (bytes.byteLength !== want) {
                throw new Error(
                    `progressiveBridgeBlob: short read — asked for ${want} bytes ` +
                        `(${start}-${end}) but received ${bytes.byteLength}`
                );
            }
            parts.push(bytes);
            downloaded += bytes.byteLength;
            const url = createObjectUrl(new Blob(parts));
            if (currentUrl) {
                try {
                    revokeObjectUrl(currentUrl);
                } catch {
                    /* a revoked URL is already gone */
                }
            }
            currentUrl = url;
            last = { url, downloaded, total: ref.size, capped, done: downloaded >= limit };
            options.onUrl?.(last);
        }
        return { ...last, done: true };
    })();

    return {
        done,
        cancel: () => {
            cancelled = true;
        },
    };
}
