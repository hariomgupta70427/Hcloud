import { resolveStreamUrl } from '@/lib/streamUrl';
import { isCapacitorShell } from '@/lib/capacitorShell';
import { fetchRangeViaReader, type ReaderRangeRef } from '@/lib/readerRange';
import {
    BRIDGE_BLOB_GROWTH_CAP_BYTES,
    downloadFullFileViaBridge,
    progressiveBridgeBlob,
    type ProgressiveBlobHandle,
} from '@/lib/desktopDownload';
import { MEMORY_PLAY_MAX_BYTES } from '@/lib/iosFallback';
import type { FailureKind } from '@/lib/mediaFailure';
import type { TelegramFileReader } from '@/services/fileReader';

/**
 * The single selection point for playback in the web / Capacitor shell
 * (v1.2.2, issue 1) — the mirror of desktopPlayback's selection for the
 * Tauri shell, with the MTProto reader (not the invoke bridge) as the range
 * fetch.
 *
 * WHY THIS EXISTS. In the Capacitor WebView the Service Worker bridge is
 * bypassed: `resolveServiceWorkerRequests: true` installs a
 * ServiceWorkerClient that hands same-origin requests to Capacitor's local
 * server, which answers 404 for `/hcloud-stream/...` (no such asset)
 * before the worker ever sees them. The mp3 probe failed in 58 ms with no
 * response at all while the click gate had already passed — the worker WAS
 * controlling and still never saw the request. The player therefore cannot
 * depend on the SW in the native shell. This module picks, per file, the
 * transport that actually works there:
 *
 *   - outside the shell → the SW URL, unchanged (real browsers serve it).
 *   - in the shell, media ≤ 256 MiB (`MEMORY_PLAY_MAX_BYTES`) → one
 *     whole-file blob through the reader;
 *   - in the shell, video/audio over the cap → a GROWING blob
 *     (`progressiveBridgeBlob`), capped at 1 GiB
 *     (`BRIDGE_BLOB_GROWTH_CAP_BYTES`) — a multi-GB file is never loaded
 *     fully into memory, and the UI must say so;
 *   - in the shell, image/PDF/other over the cap → download-only (a
 *     partial blob cannot be framed or painted, and holding the whole file
 *     is what the cap is for).
 *
 * Every branch carries a one-line `note` for the UI, so a reader-backed
 * play surfaces as "playing from a local copy" with the real reason, never
 * a bare "transport failure". Callers own the blob URL they receive
 * (revoke it when the viewer closes, as FilesPage already does for
 * `memorySrc`). The progressive handle's `onUrl` swaps the player's `src`;
 * `MediaPlayer` restores the playhead across those swaps when
 * `preserveTimeOnSrcChange` is set.
 */

export type PlaybackMediaKind = 'video' | 'audio' | 'image' | 'pdf' | 'other';

export type WebPlaybackSource =
    | { kind: 'web'; url: string }
    | {
          kind: 'blob';
          url: string;
          downloaded: number;
          total: number;
          capped: false;
          note: string;
      }
    | { kind: 'progressive'; handle: ProgressiveBlobHandle; note: string }
    | { kind: 'download-only'; reason: string };

export interface WebPlaybackDeps {
    /** Injectable whole-file reader download (tests). */
    downloadWhole?: (ref: ReaderRangeRef) => Promise<Blob>;
    /** Injectable progressive blob (tests). */
    startProgressive?: (
        ref: ReaderRangeRef,
        opts?: { onUrl?: (u: { url: string; downloaded: number; total: number; capped: boolean; done: boolean }) => void }
    ) => ProgressiveBlobHandle;
    /**
     * Called with a fresh blob URL after every progressive chunk (the
     * caller swaps the player's `src`; `MediaPlayer` restores the playhead
     * when `preserveTimeOnSrcChange` is set). Defaults to no-op.
     */
    onProgressiveUrl?: (u: {
        url: string;
        downloaded: number;
        total: number;
        capped: boolean;
        done: boolean;
    }) => void;
    /** Injectable object-URL pair (tests). Defaults to the global URL. */
    createObjectUrl?: (blob: Blob) => string;
    /** Injectable range fetch (tests). Defaults to the reader. */
    fetchRange?: (start: number, end: number) => Promise<Uint8Array>;
    /** Injectable reader factory (tests). Passed to fetchRangeViaReader. */
    getReader?: (manifestId: string, log: (l: string) => void) => Promise<TelegramFileReader>;
    /**
     * Bytes per progressive range. Defaults to the desktop 4 MiB chunk.
     * A test seam: jsdom's Blob growth is O(n²), so a test drives the real
     * progressive path with one chunk instead of seventy.
     */
    chunkBytes?: number;
    /**
     * Force the reader path even outside the native shell. The automatic
     * fallback (onMediaError) passes this: when the SW URL has just failed
     * on the plain web, the reader is the transport that can still serve
     * the file — the shell check alone would hand back the same dead URL.
     */
    forceReader?: boolean;
}

function fmtBytes(n: number): string {
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(n % (1024 * 1024 * 1024) === 0 ? 0 : 1)} GiB`;
    if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MiB`;
    return `${n} bytes`;
}

/**
 * Whether a classified media failure should switch the player to the
 * reader path automatically. Only transport failures qualify: the bridge
 * never answered, answered with an error, or answered empty. A decode
 * failure means bytes WERE delivered — the reader would deliver the same
 * bytes and fail the same way — and an abort is a seek cancel, not a
 * failure. Both stay on the failure card.
 */
export function shouldAutoFallback(kind: FailureKind): boolean {
    return kind === 'no-response' || kind === 'error-status' || kind === 'empty-body';
}

/**
 * Pick the playback transport for one file. Outside the native shell the
 * Service Worker URL is still the answer and no reader is touched, unless
 * the caller forces the reader (the automatic fallback after a failed SW
 * URL). Inside the shell the reader is the answer: the SW URL is never
 * handed to the player there, because the shell's local server answers it
 * before the worker sees it.
 */
export async function resolveWebPlaybackSource(
    ref: ReaderRangeRef,
    mediaKind: PlaybackMediaKind,
    deps: WebPlaybackDeps = {}
): Promise<WebPlaybackSource> {
    if (!isCapacitorShell() && !deps.forceReader) {
        return { kind: 'web', url: resolveStreamUrl(ref) };
    }
    const fetchRange = deps.fetchRange ?? fetchRangeViaReader(ref, { getReader: deps.getReader });
    const overWholeBlobCap = ref.size > MEMORY_PLAY_MAX_BYTES;
    if ((mediaKind === 'video' || mediaKind === 'audio') && overWholeBlobCap) {
        const startProgressive =
            deps.startProgressive ??
            ((r: ReaderRangeRef, opts?: Parameters<typeof progressiveBridgeBlob>[1]) =>
                progressiveBridgeBlob(r, {
                    ...opts,
                    fetchRange,
                    createObjectUrl: deps.createObjectUrl,
                    chunkBytes: deps.chunkBytes,
                }));
        const handle = startProgressive(ref, { onUrl: deps.onProgressiveUrl });
        return {
            kind: 'progressive',
            handle,
            note:
                `Playing from a local copy — buffering the first ${fmtBytes(BRIDGE_BLOB_GROWTH_CAP_BYTES)} of ` +
                `${fmtBytes(ref.size)} through the reader, because the Service Worker bridge does not answer ` +
                `reliably in the app. Download the full file for the rest.`,
        };
    }
    if ((mediaKind === 'image' || mediaKind === 'pdf' || mediaKind === 'other') && overWholeBlobCap) {
        return {
            kind: 'download-only',
            reason:
                `This file is ${fmtBytes(ref.size)} — over the ${fmtBytes(MEMORY_PLAY_MAX_BYTES)} in-memory cap, ` +
                `and the Service Worker bridge does not answer reliably in the app. ` +
                `Download the full file instead; a partial blob cannot be viewed.`,
        };
    }
    const downloadWhole =
        deps.downloadWhole ?? ((r: ReaderRangeRef) => downloadFullFileViaBridge(r, r.size, { fetchRange }));
    const blob = await downloadWhole(ref);
    const createObjectUrl = deps.createObjectUrl ?? ((b: Blob) => URL.createObjectURL(b));
    return {
        kind: 'blob',
        url: createObjectUrl(blob),
        downloaded: blob.size,
        total: ref.size,
        capped: false,
        note:
            `Playing from a local copy — the whole file (${fmtBytes(ref.size)}) was fetched through the reader ` +
            `into a temporary blob, because the Service Worker bridge does not answer reliably in the app.`,
    };
}
