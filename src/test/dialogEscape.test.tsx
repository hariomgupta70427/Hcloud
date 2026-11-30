import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SettingsDialog } from '@/components/SettingsDialog';
import { PinSetupDialog } from '@/components/PinSetupDialog';

// jsdom + React 18: act() needs the environment flag, else it warns and
// state updates are not flushed synchronously.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(ui);
    });
    return {
        container,
        unmount: () => {
            act(() => {
                root.unmount();
            });
            container.remove();
        },
    };
}

function pressEscape(): void {
    act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
}

/**
 * Track D (Phase 2) — Android back button in the shell.
 *
 * `nativeShell.ts` hands back to a dialog by dispatching a synthetic
 * Escape keydown — which only works for dialogs that actually listen for
 * Escape. The viewer and the trash/settings confirm dialogs do; these did
 * not, so Android back was dead while they were open: Settings, the PIN
 * setup/change/remove dialog. (The FAB "Add" sheet has the same hole and is
 * fixed in FilesPage alongside — it is covered by the same dispatch, and
 * its handler lives in the page, not in a component under test here.)
 */
describe('dialogs close on Escape (Android back)', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('Settings closes on Escape', () => {
        const onClose = vi.fn();
        const { unmount } = mount(
            createElement(SettingsDialog, {
                onClose,
                onSignOut: () => {},
                signingOut: false,
                lockStatus: { hasEnvelope: false, locked: false },
            })
        );
        pressEscape();
        expect(onClose).toHaveBeenCalledTimes(1);
        unmount();
    });

    it('PIN setup closes on Escape', () => {
        const onClose = vi.fn();
        const { unmount } = mount(
            createElement(PinSetupDialog, {
                mode: 'setup',
                onClose,
                onConfirm: async () => {},
            })
        );
        pressEscape();
        expect(onClose).toHaveBeenCalledTimes(1);
        unmount();
    });

    it('PIN change closes on Escape', () => {
        const onClose = vi.fn();
        const { unmount } = mount(
            createElement(PinSetupDialog, {
                mode: 'change',
                onClose,
                onConfirm: async () => {},
            })
        );
        pressEscape();
        expect(onClose).toHaveBeenCalledTimes(1);
        unmount();
    });
});
