/**
 * Which kind of worker can host HCloud's single MTProto client?
 *
 * The client must live in exactly ONE context per device, because it owns the auth
 * key, the connection pool and the session. On the web that is a SharedWorker, which
 * survives navigation and is shared by every tab.
 *
 * Three platform facts decide this, and all three are feature-detectable:
 *
 *   - SharedWorker: shipped on desktop browsers since forever, and on Android
 *     Chromium 148 / Android WebView 148 (July 2026). Older Android WebViews do not
 *     have it.
 *   - Worker (dedicated): universal in WebViews, but it dies with the page, so it is
 *     only safe where there is exactly one page to begin with.
 *   - Single window: a native shell (Capacitor/Tauri) hosts one WebView, so a
 *     dedicated worker IS the whole app. A web browser can open several tabs, and
 *     two tabs = two clients = two writers on one auth key, which is the failure this
 *     module exists to prevent.
 *
 * So: shared when available; dedicated only inside a single-window shell; otherwise
 * refuse and say why. Pure and dependency-free, so the native shells share it.
 */

export type WorkerMode = 'shared' | 'dedicated' | 'unsupported';

export interface WorkerEnv {
    hasSharedWorker: boolean;
    hasWorker: boolean;
    /** True only in a native single-WebView shell (Capacitor/Tauri). */
    singleWindow: boolean;
}

export function pickWorkerMode(env: WorkerEnv): WorkerMode {
    if (env.hasSharedWorker) return 'shared';
    if (env.hasWorker && env.singleWindow) return 'dedicated';
    return 'unsupported';
}

/**
 * Why a mode cannot run, or null when it can. The wording is honest about the one
 * thing an affected user can actually do: update the WebView, or use a desktop
 * browser.
 */
export function workerModeBlocker(mode: WorkerMode): string | null {
    if (mode !== 'unsupported') return null;
    return (
        'HCloud keeps one Telegram connection per device, which needs a SharedWorker. ' +
        'This browser does not have one, and opening a second tab would need a second ' +
        'connection, so account mode is refused here instead of risking the session. ' +
        'Updating Android System WebView (148 or newer) or using a desktop browser fixes it.'
    );
}
