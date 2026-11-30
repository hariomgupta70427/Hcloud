import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SignInPage from '@/pages/SignInPage';

/**
 * T5 — phone OTP is the default sign-in method on EVERY platform (30 Nov 2026).
 *
 * Before this round the default was split by shell: the installed Android app
 * (Capacitor) opened on the phone tab, but the web and the Windows app (Tauri)
 * opened on QR — the Tauri copy even told the desktop user to "sign in here
 * with the QR code". All three platforms render this one component
 * (`src/App.tsx` mounts a single `SignInPage`), so the default is one
 * decision in `signInView.ts` (`DEFAULT_SIGN_IN_METHOD`), not a per-shell
 * branch — and these tests render the real page in each shell condition to
 * pin the first paint, not the source.
 *
 * QR stays available: the last test switches to it. What changed is only
 * which tab is selected on first render.
 *
 * The sign-in page starts a QR login on mount, which dynamic-imports the
 * MTProto stack — the stack is stubbed out (same shape as
 * signInFooter.test.tsx). With phone as the default the mount itself never
 * touches it; the stub only matters for the QR-switch test.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/mtprotoPort', () => ({
    getMtprotoClient: () => {
        throw new Error('mtproto unavailable in tests');
    },
}));

type Shell = 'web' | 'capacitor' | 'tauri';

function setShell(shell: Shell): void {
    const g = globalThis as Record<string, unknown>;
    delete g.Capacitor;
    delete g.__TAURI_INTERNALS__;
    if (shell === 'capacitor') g.Capacitor = {};
    if (shell === 'tauri') g.__TAURI_INTERNALS__ = {};
}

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

function tabs(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll('[role="tab"]')] as HTMLElement[];
}

function tabNamed(container: HTMLElement, label: string): HTMLElement | undefined {
    return tabs(container).find((t) => t.textContent?.includes(label));
}

/** The first paint in every shell: phone selected, QR present but unselected. */
function expectPhoneDefault(container: HTMLElement, shell: Shell): void {
    const phoneTab = tabNamed(container, 'Phone number');
    const qrTab = tabNamed(container, 'Scan QR code');
    expect(phoneTab, `phone tab must exist (${shell})`).toBeDefined();
    expect(qrTab, `QR tab must still exist as the alternative (${shell})`).toBeDefined();
    expect(phoneTab!.getAttribute('aria-selected')).toBe('true');
    expect(qrTab!.getAttribute('aria-selected')).toBe('false');
    // Phone is the default, so it is also first in the tab list.
    expect(tabs(container)[0]).toBe(phoneTab);
    // The phone form is what is actually on screen: number field + send button.
    const phoneInput = container.querySelector('#phone') as HTMLInputElement | null;
    expect(phoneInput, `phone field must render on first paint (${shell})`).not.toBeNull();
    expect(phoneInput!.value.startsWith('+91')).toBe(true);
    const send = [...container.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Send me a code'),
    );
    expect(send, `phone form must offer sending a code (${shell})`).toBeDefined();
    // And no QR is shown: no code image, no scan instructions.
    expect(container.querySelector('img[alt="Telegram login QR code"]')).toBeNull();
    expect(container.textContent).not.toContain('Open Telegram on your phone');
}

describe('sign-in default method — phone OTP on every platform', () => {
    afterEach(() => {
        setShell('web');
    });

    it.each(['web', 'capacitor', 'tauri'] as const)(
        'opens on the phone tab in the %s shell',
        async (shell) => {
            setShell(shell);
            const { container, unmount } = mount(
                createElement(SignInPage, { onSignedIn: () => {}, supported: true }),
            );
            await act(async () => {});
            expectPhoneDefault(container, shell);
            unmount();
        },
    );

    it('QR stays one tap away — switching tabs selects QR and hides the phone form', async () => {
        setShell('web');
        const { container, unmount } = mount(
            createElement(SignInPage, { onSignedIn: () => {}, supported: true }),
        );
        await act(async () => {});
        const qrTab = tabNamed(container, 'Scan QR code')!;
        act(() => {
            qrTab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        // Let the (stubbed, failing) QR start settle so no setState fires after unmount.
        await act(async () => {});
        expect(qrTab.getAttribute('aria-selected')).toBe('true');
        expect(tabNamed(container, 'Phone number')!.getAttribute('aria-selected')).toBe('false');
        expect(container.querySelector('#phone')).toBeNull();
        unmount();
    });
});
