/**
 * Tauri shell detection — the ONE place that answers "is this page running
 * inside the Tauri desktop shell?".
 *
 * Deliberately dependency-free (no imports at all): `streamUrl.ts` must stay
 * unit-testable without dragging mtcute into its module graph (see its header
 * comment), and `mtprotoPort.ts` keys its single-window mode on the same
 * check. Both import this function instead of restating the expression, so
 * the detection cannot drift between the streaming path and the worker mode.
 *
 * Tauri v2 sets `window.__TAURI_INTERNALS__` in every WebView it hosts
 * (independent of `withGlobalTauri`, which only controls the public
 * `window.__TAURI__` namespace). A plain browser never has it; Capacitor
 * does not set it either, so Android keeps its own path.
 */
export function isTauriShell(): boolean {
    return (
        (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !==
        undefined
    );
}
