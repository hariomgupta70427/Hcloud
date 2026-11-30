import { getStreamReader } from '@/lib/streamBridge';
import type { TelegramFileReader } from '@/services/fileReader';

/**
 * Reader-backed range fetching (v1.2.2, issue 1).
 *
 * WHY. In the Capacitor WebView the Service Worker bridge is bypassed:
 * `resolveServiceWorkerRequests: true` installs a ServiceWorkerClient that
 * hands same-origin requests to Capacitor's local server, which answers 404
 * for `/hcloud-stream/...` (no such asset) before the worker ever sees
 * them. The mp3 probe failed in 58 ms with no response at all while the
 * click gate had already passed — the worker WAS controlling and still
 * never saw the request. Playback in the shell therefore cannot depend on
 * the SW. The reader is the transport that cannot be bypassed: the MTProto
 * client lives in this page, `getStreamReader` hands back its
 * TelegramFileReader, and a blob: URL makes no network request at all.
 *
 * This module is the web/Capacitor mirror of the desktop invoke bridge:
 * it speaks the same closed [start, end] fetchRange contract the desktop
 * download helpers already take (`downloadFullFileViaBridge`,
 * `progressiveBridgeBlob`), so `webPlayback.ts` reuses those helpers with
 * this fetchRange injected instead of the Tauri one.
 */

export interface ReaderRangeRef {
    id: string;
    name: string;
    size: number;
    mimeType?: string;
}

export interface ReaderRangeDeps {
    /** Injectable reader factory (tests). Defaults to the real getStreamReader. */
    getReader?: (manifestId: string, log: (l: string) => void) => Promise<TelegramFileReader>;
    /** Injectable log sink. Defaults to a no-op. */
    log?: (l: string) => void;
}

/**
 * A (start, end) → bytes fetcher backed by the MTProto reader. The reader
 * is created lazily on the first range and reused for later ranges
 * (getStreamReader itself caches per manifest, so a second factory call
 * for the same id is cheap — but one reader per closure is cheaper still).
 * The signal is a never-aborted controller owned by this closure: the
 * caller stops fetching by dropping the fetcher, exactly as the bridge
 * helpers do (they cancel the progressive handle, not the range).
 */
export function fetchRangeViaReader(
    ref: ReaderRangeRef,
    deps: ReaderRangeDeps = {}
): (start: number, end: number) => Promise<Uint8Array> {
    const getReader = deps.getReader ?? ((id: string, log: (l: string) => void) => getStreamReader(id, log));
    const log = deps.log ?? (() => {});
    const signal = new AbortController().signal;
    let readerPromise: Promise<TelegramFileReader> | null = null;
    return async (start: number, end: number) => {
        if (!readerPromise) readerPromise = getReader(ref.id, log);
        const reader = await readerPromise;
        return reader.readAll(start, end, signal);
    };
}

/**
 * The whole file as bytes, through the reader — size-verified: a short
 * read throws instead of handing the caller a truncated buffer (the same
 * guarantee `downloadFullFileViaBridge` makes, minus the chunking). The
 * PDF viewer reads bytes; `loadFileViaReader` wraps this in a Blob.
 */
export async function loadFileBytesViaReader(
    ref: ReaderRangeRef,
    deps: ReaderRangeDeps = {}
): Promise<Uint8Array> {
    if (ref.size === 0) return new Uint8Array(0);
    const fetchRange = fetchRangeViaReader(ref, deps);
    const bytes = await fetchRange(0, ref.size - 1);
    if (bytes.byteLength !== ref.size) {
        throw new Error(
            `loadFileBytesViaReader: short read — asked for ${ref.size} bytes of ${ref.name} ` +
                `but the reader answered ${bytes.byteLength}`
        );
    }
    return bytes;
}

/**
 * The whole file as one Blob, through the reader — size-verified: a short
 * read throws instead of handing the player a truncated blob (the same
 * guarantee `downloadFullFileViaBridge` makes, minus the chunking).
 */
export async function loadFileViaReader(ref: ReaderRangeRef, deps: ReaderRangeDeps = {}): Promise<Blob> {
    return new Blob([await loadFileBytesViaReader(ref, deps)]);
}
