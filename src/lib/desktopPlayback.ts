import { isTauriShell } from '@/lib/tauriShell';
import { resolveStreamUrl } from '@/lib/streamUrl';
import { getSeamStatus, probeSeam, type SeamStatus } from '@/lib/seamProbe';
import { fetchRangeViaBridge, type BridgeRangeRef } from '@/lib/desktopRange';
import {
    BRIDGE_BLOB_GROWTH_CAP_BYTES,
    downloadFullFile,
    downloadFullFileViaBridge,
    progressiveBridgeBlob,
    type ProgressiveBlobHandle,
} from '@/lib/desktopDownload';
import { MEMORY_PLAY_MAX_BYTES } from '@/lib/iosFallback';

/**
 * The single selection point for playback/download in the desktop shell
 * (Track A, 29 Nov 2026).
 *
 * WHY THIS EXISTS. The Range seam is dead on real WebView2 until proven
 * otherwise — the raw scheme never reaches Rust (wry 0.57.4 only intercepts
 * the `https://hcloud-range.localhost` workaround URI), and the workaround
 * URI + CSP fix are unproven until the user tests them. So the player must
 * not depend on the seam alone: this module asks the startup probe once and
 * then picks, per file, the transport that actually works:
 *
 *   - seam ok        → the seam URL (`resolveStreamUrl`), unchanged.
 *   - seam dead      → the invoke bridge (`hcloud_range_stream`):
 *       * media ≤ 256 MiB (`MEMORY_PLAY_MAX_BYTES`) → one whole-file blob;
 *       * video/audio over the cap → a GROWING blob (`progressiveBridgeBlob`),
 *         capped at 1 GiB (`BRIDGE_BLOB_GROWTH_CAP_BYTES`) — a multi-GB file
 *         is never loaded fully into memory, and the UI must say so;
 *       * image/PDF/other over the cap → download-only (a partial blob cannot be
 *         framed or painted, and holding the whole file is what the cap is for).
 *
 * Outside the shell nothing changes: the Service Worker URL is still the
 * answer and no probe runs. Every branch carries a one-line `note` for the
 * UI, so a dead seam surfaces as "Range seam failed — playing from the
 * bridge" with the real reason, never a bare "transport failure".
 *
 * Callers own the blob URL they receive (revoke it when the viewer closes,
 * as FilesPage already does for `memorySrc`). The progressive handle's
 * `onUrl` swaps the player's `src`; `MediaPlayer` restores the playhead
 * across those swaps when `preserveTimeOnSrcChange` is set.
 */

export type PlaybackMediaKind = 'video' | 'audio' | 'image' | 'pdf' | 'other';

export type PlaybackSource =
    | { kind: 'seam'; url: string; note: string }
    | {
          kind: 'blob';
          url: string;
          downloaded: number;
          total: number;
          capped: false;
          note: string;
      }
    | { kind: 'progressive'; handle: ProgressiveBlobHandle; note: string }
    | { kind: 'download-only'; reason: string }
    | { kind: 'web'; url: string };

export interface PlaybackDeps {
    /** Injectable probe (tests). Defaults to the startup probe. */
    probe?: (opts?: { force?: boolean }) => Promise<SeamStatus>;
    /** Injectable whole-file bridge download (tests). */
    downloadWhole?: (ref: BridgeRangeRef) => Promise<Blob>;
    /** Injectable progressive blob (tests). */
    startProgressive?: (
        ref: BridgeRangeRef,
        opts?: { onUrl?: (u: { url: string; downloaded: number; total: number; capped: boolean; done: boolean }) => void }
    ) => ProgressiveBlobHandle;
    /**
     * Called with a fresh blob URL after every progressive chunk (the
     * caller swaps the player's src; `MediaPlayer` restores the playhead
     * when `preserveTimeOnSrcChange` is set). Defaults to no-op: without a
     * subscriber the handle still grows, but nobody shows it.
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
}

function fmtBytes(n: number): string {
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(n % (1024 * 1024 * 1024) === 0 ? 0 : 1)} GiB`;
    if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MiB`;
    return `${n} bytes`;
}

/**
 * Pick the playback transport for one file. Awaits the startup probe when
 * it has not run yet, so a click never spends a request discovering the
 * seam is dead. Idempotent per verdict: a settled probe is reused unless
 * the caller forces a re-probe (see `retryPlayback`).
 */
export async function resolvePlaybackSource(
    ref: BridgeRangeRef,
    mediaKind: PlaybackMediaKind,
    deps: PlaybackDeps = {}
): Promise<PlaybackSource> {
    if (!isTauriShell()) {
        return { kind: 'web', url: resolveStreamUrl(ref) };
    }
    const probe = deps.probe ?? ((opts?: { force?: boolean }) => probeSeam(opts));
    const status = await probe();
    if (status.state === 'ok') {
        return {
            kind: 'seam',
            url: resolveStreamUrl(ref),
            note: 'Range seam: OK',
        };
    }
    const reason = status.reason ? ` (${status.reason})` : '';
    const overWholeBlobCap = ref.size > MEMORY_PLAY_MAX_BYTES;
    if ((mediaKind === 'video' || mediaKind === 'audio') && overWholeBlobCap) {
        const startProgressive =
            deps.startProgressive ??
            ((r: BridgeRangeRef, opts?: Parameters<typeof progressiveBridgeBlob>[1]) =>
                progressiveBridgeBlob(r, opts));
        const handle = startProgressive(ref, { onUrl: deps.onProgressiveUrl });
        return {
            kind: 'progressive',
            handle,
            note:
                `Range seam failed — playing from the bridge${reason}. ` +
                `Buffering the first ${fmtBytes(BRIDGE_BLOB_GROWTH_CAP_BYTES)} of ` +
                `${fmtBytes(ref.size)} — download the full file for the rest.`,
        };
    }
    if ((mediaKind === 'image' || mediaKind === 'pdf' || mediaKind === 'other') && overWholeBlobCap) {
        return {
            kind: 'download-only',
            reason:
                `Range seam failed${reason}, and this file is ${fmtBytes(ref.size)} — ` +
                `over the ${fmtBytes(MEMORY_PLAY_MAX_BYTES)} in-memory cap. ` +
                `Download the full file instead; a partial blob cannot be viewed.`,
        };
    }
    const downloadWhole =
        deps.downloadWhole ??
        ((r: BridgeRangeRef) => downloadFullFileViaBridge(r, r.size));
    const blob = await downloadWhole(ref);
    const createObjectUrl = deps.createObjectUrl ?? ((b: Blob) => URL.createObjectURL(b));
    return {
        kind: 'blob',
        url: createObjectUrl(blob),
        downloaded: blob.size,
        total: ref.size,
        capped: false,
        note:
            `Range seam failed — playing from memory via the bridge${reason}. ` +
            `The whole file (${fmtBytes(ref.size)}) was fetched through the bridge into a temporary blob.`,
    };
}

/**
 * Re-probe the seam (forced) and re-resolve the transport — the Retry
 * button on the media error screen. A seam that came back switches the
 * player back to the seam URL; a still-dead seam re-resolves the bridge
 * path instead of showing the same dead error.
 */
export async function retryPlayback(
    ref: BridgeRangeRef,
    mediaKind: PlaybackMediaKind,
    deps: PlaybackDeps = {}
): Promise<PlaybackSource> {
    const probe = deps.probe ?? ((opts?: { force?: boolean }) => probeSeam(opts));
    return resolvePlaybackSource(ref, mediaKind, {
        ...deps,
        probe: (opts?: { force?: boolean }) => probe({ ...opts, force: true }),
    });
}

export interface DownloadWorkingPathOptions {
    /** Injectable probe (tests). Defaults to the startup probe. */
    probe?: (opts?: { force?: boolean }) => Promise<SeamStatus>;
    /** Injectable bridge range fetch (tests). Defaults to the invoke bridge. */
    fetchRange?: (start: number, end: number) => Promise<Uint8Array>;
    /** Injectable fetch (tests). Defaults to the global fetch. */
    fetchFn?: typeof fetch;
    /** Called with bytes assembled so far and the known total, after each chunk. */
    onProgress?: (downloadedBytes: number, totalBytes: number) => void;
}

/**
 * Download one whole file through the transport that works. In the shell
 * with a dead seam the chunked fetch of the seam URL would fail on the
 * first chunk with no response at all — the bridge is the path that reaches
 * Rust. With a working seam the size-verified closed-range fetch stays.
 * Shell-only: the web downloads through an anchor, never through this.
 */
export async function downloadViaWorkingPath(
    ref: BridgeRangeRef,
    expectedSize: number,
    options: DownloadWorkingPathOptions = {}
): Promise<Blob> {
    if (!isTauriShell()) {
        throw new Error('downloadViaWorkingPath: downloads in the desktop shell only — the web uses an anchor');
    }
    const probe = options.probe ?? ((opts?: { force?: boolean }) => probeSeam(opts));
    const status = await probe();
    if (status.state === 'ok') {
        return downloadFullFile(resolveStreamUrl(ref, 'attachment'), expectedSize, {
            fetchFn: options.fetchFn,
            onProgress: options.onProgress,
        });
    }
    return downloadFullFileViaBridge(ref, expectedSize, {
        fetchRange: options.fetchRange,
        onProgress: options.onProgress,
    });
}

export interface ReadPrefixOptions {
    /** Injectable bridge range fetch (tests). Defaults to the invoke bridge. */
    fetchRange?: (start: number, end: number) => Promise<Uint8Array>;
}

/**
 * Read the first bytes of a file through the bridge — the text preview's
 * path when the seam is dead. Byte-exact: the answer is exactly the
 * requested prefix (clamped to the file size), never a short read passed
 * off as the prefix.
 */
export async function readPrefixViaBridge(
    ref: BridgeRangeRef,
    end: number,
    options: ReadPrefixOptions = {}
): Promise<Uint8Array> {
    if (!isTauriShell()) {
        throw new Error('readPrefixViaBridge: the invoke bridge only exists in the desktop shell');
    }
    const clampedEnd = Math.min(end, ref.size - 1);
    if (clampedEnd < 0) return new Uint8Array(0);
    const fetchRange =
        options.fetchRange ?? ((start: number, e: number) => fetchRangeViaBridge(ref, start, e));
    const bytes = await fetchRange(0, clampedEnd);
    if (bytes.byteLength !== clampedEnd + 1) {
        throw new Error(
            `readPrefixViaBridge: short read — asked for ${clampedEnd + 1} bytes ` +
                `(0-${clampedEnd}) but the bridge answered ${bytes.byteLength}`
        );
    }
    return bytes;
}

/** The probe verdict the UI shows next to the viewer, for the honest status line. */
export function seamStatusForUi(): SeamStatus {
    return getSeamStatus();
}
