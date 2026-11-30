import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatform, addListener, getLaunchUrl, exitApp, setStyle, setBackgroundColor } =
    vi.hoisted(() => ({
        isNativePlatform: vi.fn(() => true),
        addListener: vi.fn((_event: string, _cb: (e: unknown) => void) =>
            Promise.resolve({ remove: vi.fn() })
        ),
        getLaunchUrl: vi.fn(async () => ({ url: null as string | null })),
        exitApp: vi.fn(async () => {}),
        setStyle: vi.fn(async () => {}),
        setBackgroundColor: vi.fn(async () => {}),
    }));

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform },
}));
vi.mock('@capacitor/app', () => ({
    App: { addListener, getLaunchUrl, exitApp },
}));
vi.mock('@capacitor/status-bar', () => ({
    StatusBar: { setStyle, setBackgroundColor },
    Style: { Dark: 'DARK', Light: 'LIGHT' },
}));

import { initNativeShell } from '@/lib/nativeShell';

/**
 * Track D (Phase 2) — Android back button in the shell.
 *
 * Two holes in the handler as shipped:
 *   1. Fullscreen video: `surfaceOwnsBack()` is true while the video plays,
 *      so back dispatches a synthetic Escape — but a synthetic keydown does
 *      not exit fullscreen (only a real key does), and neither the viewer
 *      (which ignores Escape while fullscreen) nor the player handles it.
 *      Back is dead until the user taps the fullscreen button. The handler
 *      must exit fullscreen itself, first.
 *   2. The dialog-owns-back path only works for dialogs that listen for
 *      Escape. Settings, the PIN setup dialog and the FAB sheet do not (see
 *      dialogEscape.test.tsx) — so back is dead there too. The dispatch
 *      itself is covered here: a dialog in the DOM must receive the Escape.
 */
function backHandler(): (e: { canGoBack: boolean }) => void {
    const call = addListener.mock.calls.find((c) => c[0] === 'backButton');
    if (!call) throw new Error('no backButton listener registered');
    return call[1] as (e: { canGoBack: boolean }) => void;
}

describe('nativeShell back button', () => {
    let dispose: () => void;
    let historyBack: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(true);
        historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {});
        dispose = initNativeShell();
    });

    afterEach(() => {
        dispose();
        historyBack.mockRestore();
        document.body.innerHTML = '';
        Object.defineProperty(document, 'fullscreenElement', {
            value: null,
            configurable: true,
        });
    });

    it('exits fullscreen first instead of dispatching Escape into the void', () => {
        const fsEl = document.createElement('div');
        Object.defineProperty(document, 'fullscreenElement', { value: fsEl, configurable: true });
        const exitFullscreen = vi.fn(async () => {});
        document.exitFullscreen = exitFullscreen as unknown as typeof document.exitFullscreen;

        backHandler()({ canGoBack: false });

        expect(exitFullscreen).toHaveBeenCalledTimes(1);
        expect(exitApp).not.toHaveBeenCalled();
        expect(historyBack).not.toHaveBeenCalled();
    });

    it('a dialog in the DOM receives the synthetic Escape', () => {
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        document.body.appendChild(dialog);
        const seen: string[] = [];
        document.addEventListener('keydown', (e) => seen.push(e.key));

        backHandler()({ canGoBack: true });

        expect(seen).toContain('Escape');
        expect(historyBack).not.toHaveBeenCalled();
        expect(exitApp).not.toHaveBeenCalled();
    });

    it('with no surface and history, back pops the route', () => {
        backHandler()({ canGoBack: true });
        expect(historyBack).toHaveBeenCalledTimes(1);
        expect(exitApp).not.toHaveBeenCalled();
    });

    it('with no surface and no history, back exits the app', () => {
        backHandler()({ canGoBack: false });
        expect(exitApp).toHaveBeenCalledTimes(1);
        expect(historyBack).not.toHaveBeenCalled();
    });
});
