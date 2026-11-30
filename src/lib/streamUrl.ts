import type { FileManifest } from '@/lib/fileManifest';
import { mintStreamToken } from '@/lib/streamToken';
import { isTauriShell } from '@/lib/tauriShell';

/**
 * Stream URLs and the identity of the worker allowed to serve them.
 *
 * 🔴 SPLIT OUT OF `streamBridge.ts` FOR A REASON. `streamBridge` imports the MTProto
 * port, so anything importing it drags mtcute into the module graph. The page's
 * decision layer (`filesView.ts`) has to build these URLs — that is what stops the
 * component building one itself and bypassing the gate below — and it must stay
 * unit-testable without a browser or a SharedWorker.
 */

export const STREAM_PREFIX = '/hcloud-stream/';

/** The ONE Service Worker allowed to own our scope. See `isStreamWorker`. */
export const STREAM_WORKER_URL = '/hcloud-sw.js';

/**
 * The desktop Range seam's scheme (PLAN D4, Phase 3 Track B).
 *
 * `hcloud-range://localhost/stream/<manifestId>/<size>/<name>?d=…&t=…&mime=…`
 * is served by Rust in `src-tauri/src/range_seam.rs`, never by a Service
 * Worker: the SW path is unproven inside a Tauri WebView (S2 FAIL on Linux,
 * UNPROVEN on Windows) and the native seam is the design default.
 *
 * The size rides in the path and the mime in the query because Rust needs
 * both BEFORE it can answer a Range request, and the only round trip Rust
 * can make to JS is an event + a wait — asking JS for metadata first would
 * add one round trip to every first range of every file. The values are not
 * trusted for anything else: the token is still validated by JS before any
 * byte is read, and a lying size only ever produces a 416 or a short read,
 * never bytes from another file.
 */
export const RANGE_STREAM_PREFIX = 'hcloud-range://localhost/stream/';

/**
 * The Windows form of the seam URL (Track A fix, 29 Nov 2026).
 *
 * 🔴 WHY THIS EXISTS. On Windows, wry 0.57.4 does NOT register
 * `hcloud-range://` as a real WebView2 scheme. It only adds a
 * `WebResourceRequested` filter for `{https}://hcloud-range.localhost/*`
 * and rewrites the initial navigation URL — a subresource request for the
 * raw scheme (`<video src>`, `<img>`, `fetch()`) goes straight to
 * WebView2's network stack, which knows no such scheme, and fails in
 * ~1 ms with `TypeError: Failed to fetch` before Rust ever sees it. That
 * is exactly the dead seam on real Windows: no 504, no 401, no stage
 * header — nothing ever reached `handle_seam_request`. Linux WebKitGTK
 * registers the scheme natively, which is why the same URL worked there.
 *
 * So on Windows the page must request the workaround URI
 * `https://hcloud-range.localhost/stream/…` (https because the window sets
 * `useHttpsScheme: true`); wry reverts it to `hcloud-range://localhost/…`
 * before calling our handler, so Rust parsing is unchanged. The Tauri CSP
 * must list `https://hcloud-range.localhost` in connect/img/media/frame-src
 * for the same reason (it is a different origin from `https://tauri.localhost`).
 */
export const RANGE_STREAM_WORKAROUND_PREFIX = 'https://hcloud-range.localhost/stream/';

/** Which seam address the page requests: the real scheme, or the Windows workaround URI. */
export type SeamBase = 'scheme' | 'workaround';

/**
 * Is this URL served by the Rust Range seam (either address)? The bridge
 * fallback must only ever replace a seam URL — a Service Worker URL or a
 * blob: URL is a different transport and must pass through untouched.
 */
export function isSeamUrl(url: string): boolean {
    return (
        url.startsWith(RANGE_STREAM_PREFIX) ||
        url.startsWith(RANGE_STREAM_WORKAROUND_PREFIX)
    );
}

/**
 * Which base this platform needs. WebView2 on Windows is the only engine
 * that cannot serve the raw scheme, so a Windows user agent selects the
 * workaround; every other platform keeps the real scheme.
 */
export function seamBaseForNavigator(nav?: { userAgent?: string }): SeamBase {
    const ua = nav?.userAgent ?? '';
    return /Windows NT/.test(ua) ? 'workaround' : 'scheme';
}

/** The probe-selected base, when the probe has run; null until then. */
let seamBaseOverride: SeamBase | null = null;

/** The base `desktopStreamUrl` builds with: the probe's choice, else the UA guess. */
export function getSeamBase(): SeamBase {
    if (seamBaseOverride) return seamBaseOverride;
    const nav =
        typeof navigator !== 'undefined' ? (navigator as { userAgent?: string }) : undefined;
    return seamBaseForNavigator(nav);
}

/** Let the startup probe switch the base (e.g. scheme → workaround after a dead fetch). */
export function setSeamBase(base: SeamBase): void {
    seamBaseOverride = base;
}

/** Test hook: forget a probe-selected base so the UA guess applies again. */
export function resetSeamBaseForTests(): void {
    seamBaseOverride = null;
}

/** Build the URL a media element, <img>, iframe or download link points at. */
export function streamUrl(
    manifest: Pick<FileManifest, 'id' | 'name'>,
    disposition: 'inline' | 'attachment' = 'inline'
): string {
    // The name is in the path so the browser has something sensible to call a
    // download and so a player can sniff the extension if it wants to.
    // `t` is a per-request token (streamToken.ts): bound to this manifest, 60
    // minutes sliding, in-memory only. serveRange rejects a request without a
    // live token for the manifest in the path — a copied or stale URL stops
    // working. Minting happens here, at URL construction, so every consumer
    // (player, thumbnail, download) gets a fresh token automatically.
    return `${STREAM_PREFIX}${manifest.id}/${encodeURIComponent(manifest.name)}?d=${disposition}&t=${mintStreamToken(manifest.id)}`;
}

/**
 * The same URL for the desktop shell: the Rust Range seam instead of the
 * Service Worker. The token is minted from the same registry, so the JS
 * chunk provider (`desktopRange.ts`) validates it with the same
 * `validateStreamToken` the SW path uses — one capability scheme, two
 * transports.
 */
export function desktopStreamUrl(
    manifest: Pick<FileManifest, 'id' | 'name'> & { size: number; mimeType?: string },
    disposition: 'inline' | 'attachment' = 'inline'
): string {
    const mime = manifest.mimeType ?? 'application/octet-stream';
    // On Windows the workaround URI is what WebView2 can intercept (see
    // RANGE_STREAM_WORKAROUND_PREFIX above); elsewhere the real scheme.
    const prefix =
        getSeamBase() === 'workaround' ? RANGE_STREAM_WORKAROUND_PREFIX : RANGE_STREAM_PREFIX;
    return (
        `${prefix}${manifest.id}/${manifest.size}/${encodeURIComponent(manifest.name)}` +
        `?d=${disposition}&t=${mintStreamToken(manifest.id)}&mime=${encodeURIComponent(mime)}`
    );
}

/**
 * THE single selection point for stream URLs (Phase 3 Track B).
 *
 * Inside the Tauri shell the URL points at the native Rust Range seam;
 * everywhere else it is the existing Service Worker URL, unchanged.
 * Detection reuses `isTauriShell()` — the same `__TAURI_INTERNALS__`
 * check `mtprotoPort.ts` keys its single-window mode on — not a new
 * heuristic. Callers that build a stream URL for playback or download go
 * through here; `streamUrl()` itself stays the web path so the lab page
 * keeps probing the worker. `selfTestBridge` routes through here too
 * (Phase 3 recheck, 29 Nov 2026, finding 5): in the shell it must probe
 * the seam, not the SW URL, or every playback failure is misdiagnosed.
 */
export function resolveStreamUrl(
    manifest: Pick<FileManifest, 'id' | 'name'> & { size: number; mimeType?: string },
    disposition: 'inline' | 'attachment' = 'inline'
): string {
    if (isTauriShell()) return desktopStreamUrl(manifest, disposition);
    return streamUrl(manifest, disposition);
}

/**
 * Is this the script that actually serves byte ranges?
 *
 * 🔴 THE BUG THIS EXISTS FOR — build d3a32ea, /files, every click a 404 in 7 ms.
 *
 * `navigator.serviceWorker.controller` answers "is SOME worker controlling this page",
 * not "is OUR worker controlling it". This repo shipped a second worker — `public/sw.js`,
 * a generic offline cache registered from `main.tsx` with no scope, so also at `/` — and
 * a registration is keyed by scope, so the two replaced each other. `main.tsx` registered
 * on `window.load`, which fires AFTER React mounts, so on a cold `/files` load it always
 * ran last and won. The page then saw a non-null `controller`, decided the bridge was
 * ready, and issued a stream request that `sw.js` passed straight to the network.
 *
 * The 404 was then reported as "The file never loaded — HCloud answered 404... This is
 * not a problem with the file or its format", which is true and useless: the cause was
 * that our own worker was not running. Checking the script URL is what makes the state
 * knowable BEFORE a request is spent.
 *
 * Compared by pathname so a scope, an origin or a query cannot change the answer.
 */
export function isStreamWorker(scriptUrl: string | null | undefined): boolean {
    if (!scriptUrl) return false;
    try {
        return new URL(scriptUrl, 'http://localhost').pathname === STREAM_WORKER_URL;
    } catch {
        return false;
    }
}
