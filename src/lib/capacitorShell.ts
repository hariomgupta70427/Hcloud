/**
 * Capacitor shell detection — the ONE place that answers "is this page
 * running inside the Capacitor shell (the installed Android app)?".
 *
 * Deliberately dependency-free (no imports at all), mirroring
 * `tauriShell.ts`: `App.tsx` and `SignInPage.tsx` need the answer at
 * render time, and a static `@capacitor/core` import would pull the
 * bridge into the web entry chunk. The dynamic `nativeShell.ts` import
 * (which owns the plugin wiring) still keys off its own
 * `Capacitor.isNativePlatform()`; this function is only the cheap
 * render-time check, and it must stay in sync with it — both are true
 * exactly when Capacitor injected its bridge.
 *
 * Capacitor sets `window.Capacitor` in every WebView it hosts. A plain
 * browser never has it; Tauri does not set it either, so the desktop app
 * keeps its own path (`isTauriShell`).
 */
export function isCapacitorShell(): boolean {
    return (globalThis as { Capacitor?: unknown }).Capacitor !== undefined;
}
