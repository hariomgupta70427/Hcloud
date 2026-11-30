import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TraySetting, type TraySettingApi } from '@/components/TraySetting';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Track C — tray setting (29 Nov 2026): "Run in background / minimise to
 * tray", default ON in the desktop shell.
 *
 * The setting is owned by Rust (`src-tauri/src/tray.rs`): the close handler
 * reads it from managed state, and the value is persisted to a `tray.json`
 * in the app config dir — the web app never owns the close decision, so
 * the toggle cannot drift from what closing actually does. This component
 * is only the control; the parent wires it into Settings/Account.
 */

function fakeApi(enabled: boolean, opts: { failOnSet?: boolean } = {}): {
    api: TraySettingApi;
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
} {
    const get = vi.fn().mockResolvedValue(enabled);
    const set = opts.failOnSet
        ? vi.fn().mockRejectedValue(new Error('could not write tray.json'))
        : vi.fn().mockResolvedValue(undefined);
    return { api: { get, set }, get, set };
}

async function mountSetting(api?: TraySettingApi): Promise<{
    container: HTMLDivElement;
    cleanup: () => void;
}> {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    await act(async () => {
        root.render(createElement(TraySetting, { api }));
    });
    return {
        container,
        cleanup: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

function switchButton(container: HTMLDivElement): HTMLButtonElement {
    const btn = container.querySelector('button[role="switch"]');
    if (!btn) throw new Error('no role="switch" button rendered');
    return btn as HTMLButtonElement;
}

describe('TraySetting', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('renders nothing outside the Tauri shell when no api is injected', async () => {
        const { container, cleanup } = await mountSetting(undefined);
        try {
            expect(container.innerHTML).toBe('');
        } finally {
            cleanup();
        }
    });

    it('reads the current value on mount and renders it checked when ON', async () => {
        const { api, get } = fakeApi(true);
        const { container, cleanup } = await mountSetting(api);
        try {
            expect(get).toHaveBeenCalledTimes(1);
            const btn = switchButton(container);
            expect(btn.getAttribute('aria-checked')).toBe('true');
            expect(container.textContent).toContain('Run in background');
            expect(container.textContent).toContain('system tray');
        } finally {
            cleanup();
        }
    });

    it('renders unchecked when the shell reports the setting OFF', async () => {
        const { api } = fakeApi(false);
        const { container, cleanup } = await mountSetting(api);
        try {
            expect(switchButton(container).getAttribute('aria-checked')).toBe('false');
        } finally {
            cleanup();
        }
    });

    it('toggling calls set() with the flipped value and flips the switch', async () => {
        const { api, set } = fakeApi(true);
        const { container, cleanup } = await mountSetting(api);
        try {
            await act(async () => {
                switchButton(container).click();
            });
            expect(set).toHaveBeenCalledTimes(1);
            expect(set).toHaveBeenCalledWith(false);
            expect(switchButton(container).getAttribute('aria-checked')).toBe('false');
            await act(async () => {
                switchButton(container).click();
            });
            expect(set).toHaveBeenCalledWith(true);
        } finally {
            cleanup();
        }
    });

    it('explains what the setting does — closing keeps sync running, off quits', async () => {
        const { api } = fakeApi(true);
        const { container, cleanup } = await mountSetting(api);
        try {
            const text = container.textContent ?? '';
            expect(text).toContain('Closing the HCloud window keeps it running');
            expect(text).toContain('Turn it off to quit the app when the window closes');
        } finally {
            cleanup();
        }
    });

    it('a failed save reverts the switch and says the setting will not stick', async () => {
        const { api, set } = fakeApi(true, { failOnSet: true });
        const { container, cleanup } = await mountSetting(api);
        try {
            await act(async () => {
                switchButton(container).click();
            });
            expect(set).toHaveBeenCalledTimes(1);
            expect(switchButton(container).getAttribute('aria-checked')).toBe('true');
            expect(container.textContent).toContain('Could not save this setting');
        } finally {
            cleanup();
        }
    });
});
