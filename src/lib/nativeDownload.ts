import { Capacitor } from '@capacitor/core';

/**
 * Native download (Phase 2, Track D).
 *
 * WHY THIS EXISTS: the shell has no download path. Downloads are plain
 * `<a download>` anchor clicks (FilesPage `downloadOne`, the viewer's
 * "Download instead"), and an Android WebView without a DownloadListener
 * silently drops those — no file, no error, no toast. MainActivity is a
 * bare BridgeActivity, Capacitor 8.6.0 ships no DownloadListener, and the
 * stream URL cannot be handed to Android's DownloadManager anyway: the
 * bytes are served by the page's own Service Worker, which a native
 * downloader bypasses entirely.
 *
 * So the page fetches the bytes itself — `fetch` reaches the Service
 * Worker, so the token-gated stream URL works exactly as it does for
 * playback — and appends them to the public Documents folder in 1 MiB
 * base64 chunks (`Filesystem.writeFile` + `appendFile`). The whole file
 * is never held in memory, which is what makes a multi-hundred-MB file
 * possible on a phone. On Android 11+ Documents only exposes files the
 * app created, which is exactly this case, and the file shows up in the
 * Files app under Documents.
 *
 * Shell-only and best-effort, like nativeShare:
 *   - On the web the call reports 'unavailable' WITHOUT importing
 *     `@capacitor/filesystem`, so the caller keeps the anchor path and
 *     the web bundle never downloads the plugin chunk.
 *   - Any failure reports 'unavailable' with the reason, and a partial
 *     file is removed, so the caller can say so instead of the old
 *     silent nothing.
 */

export const NATIVE_DOWNLOAD_CHUNK_BYTES = 1024 * 1024;

export interface NativeDownloadInput {
    /** The file name as shown to the user — also the saved name. */
    fileName: string;
    /** The stream URL (inline or attachment disposition — both serve bytes). */
    url: string;
}

export type NativeDownloadResult =
    | { status: 'saved'; path: string; bytes: number }
    | { status: 'unavailable'; error: string };

export function isNativeDownloadAvailable(): boolean {
    return Capacitor.isNativePlatform();
}

/** A file name is a leaf, never a path: strip separators (and NULs). */
export function sanitizeDownloadName(fileName: string): string {
    // No \u0000 escape in a regex here: eslint's no-control-regex forbids it.
    const clean = fileName.replace(/[/\\]+/g, '').split('\x00').join('').trim();
    return clean.length > 0 ? clean : 'download';
}

/** Base64-encode bytes without blowing the argument-list limit. */
function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

export async function downloadFileToDevice(
    input: NativeDownloadInput,
    fetchImpl: typeof fetch = fetch
): Promise<NativeDownloadResult> {
    if (!Capacitor.isNativePlatform()) return { status: 'unavailable', error: 'not a native shell' };
    const path = sanitizeDownloadName(input.fileName);
    let fs: typeof import('@capacitor/filesystem').Filesystem;
    let Directory: typeof import('@capacitor/filesystem').Directory;
    try {
        ({ Filesystem: fs, Directory } = await import('@capacitor/filesystem'));
    } catch (err) {
        return {
            status: 'unavailable',
            error: `the file plugin could not load: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
    const directory = Directory.Documents;
    let res: Response;
    try {
        res = await fetchImpl(input.url);
    } catch (err) {
        return {
            status: 'unavailable',
            error: `the download could not start: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
    if (!res.ok || !res.body) {
        return { status: 'unavailable', error: `the server answered ${res.status}` };
    }
    // Overwrite, never append to a stale file of the same name: a previous
    // interrupted download must not silently prefix the new bytes.
    try {
        await fs.deleteFile({ path, directory });
    } catch {
        /* no previous file — the normal case */
    }
    const reader = res.body.getReader();
    // Pieces, not one growing buffer: concatenating on every small network
    // piece is quadratic (each piece re-copies everything buffered so far).
    // Chunks are taken out of the piece list only when a full 1 MiB is ready.
    const pieces: Uint8Array[] = [];
    let buffered = 0;
    const take = (n: number): Uint8Array => {
        const out = new Uint8Array(n);
        let off = 0;
        while (off < n) {
            const head = pieces[0];
            const need = n - off;
            if (head.length <= need) {
                out.set(head, off);
                off += head.length;
                pieces.shift();
            } else {
                out.set(head.subarray(0, need), off);
                pieces[0] = head.subarray(need);
                off = n;
            }
        }
        buffered -= n;
        return out;
    };
    const takeAll = (): Uint8Array => {
        const out = new Uint8Array(buffered);
        let off = 0;
        for (const p of pieces) {
            out.set(p, off);
            off += p.length;
        }
        pieces.length = 0;
        buffered = 0;
        return out;
    };
    let written = false;
    let bytes = 0;
    const fail = async (error: string): Promise<NativeDownloadResult> => {
        try {
            await reader.cancel();
        } catch {
            /* the stream is already gone */
        }
        if (written) {
            try {
                await fs.deleteFile({ path, directory });
            } catch {
                /* a partial file may survive — the error below says the save failed */
            }
        }
        return { status: 'unavailable', error };
    };
    const flushChunk = async (chunk: Uint8Array): Promise<void> => {
        const data = bytesToBase64(chunk);
        if (!written) {
            await fs.writeFile({ path, data, directory });
            written = true;
        } else {
            await fs.appendFile({ path, data, directory });
        }
    };
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (value && value.length > 0) {
                bytes += value.length;
                pieces.push(value);
                buffered += value.length;
            }
            // Flush whole 1 MiB chunks; the tail (possibly empty) flushes at the end.
            while (buffered >= NATIVE_DOWNLOAD_CHUNK_BYTES) {
                await flushChunk(take(NATIVE_DOWNLOAD_CHUNK_BYTES));
            }
            if (done) break;
        }
        if (buffered > 0 || !written) {
            await flushChunk(takeAll());
        }
    } catch (err) {
        return fail(`the download failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { status: 'saved', path, bytes };
}
