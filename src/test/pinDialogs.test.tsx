import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PinUnlockDialog } from '@/components/PinUnlockDialog';
import {
    PinSetupDialog,
    LOST_PIN_WARNING,
    SESSION_LOCK_STRENGTH_COPY,
    FILES_PLAINTEXT_NOTE,
} from '@/components/PinSetupDialog';
import { SettingsDialog } from '@/components/SettingsDialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * S0 session lock — Track C (UI).
 *
 * Test-first: the dialogs and the Settings lock section are written against
 * the frozen Track A/B contract, with the page API mocked here:
 *  - Track B (`src/lib/mtprotoPort.ts`): LockStatus, SESSION_LOCK_CHANGED_EVENT,
 *    getLockStatus / unlockSession / lockSession / setSessionPin /
 *    changeSessionPin / removeSessionPin / forgetLockedSession.
 *  - Track A (`src/lib/sessionLock.ts`): validatePin (human-readable reason
 *    or null). The mock mirrors the spike policy loosely (6-digit floor,
 *    8-char passphrase floor) — the policy itself is Track A's to prove;
 *    these tests prove the dialogs show validatePin's reason verbatim and
 *    never invent their own policy text.
 *
 * Copy rules (S0-REPORT §5.4): opt-in, off by default; lost-PIN warning
 * shown BEFORE enabling; strength copy never oversells; nothing claims
 * end-to-end encryption of file content; files/thumbnails/index stay
 * plaintext (one honest line); no PIN is ever synced, backed up or sent.
 */

const mtprotoMock = vi.hoisted(() => ({
    getLockStatus: vi.fn(),
    setSessionPin: vi.fn(),
    changeSessionPin: vi.fn(),
    removeSessionPin: vi.fn(),
    lockSession: vi.fn(),
    unlockSession: vi.fn(),
    forgetLockedSession: vi.fn(),
    hasLockEnvelope: vi.fn(),
}));

vi.mock('@/lib/mtprotoPort', () => ({
    SESSION_LOCK_CHANGED_EVENT: 'hcloud-session-lock-changed',
    ...mtprotoMock,
}));

const sessionLockMock = vi.hoisted(() => ({
    validatePin: vi.fn((pin: string): string | null => {
        if (/^\d+$/.test(pin)) {
            return pin.length >= 6 ? null : 'MOCK: PIN must be at least 6 digits.';
        }
        return pin.length >= 8 ? null : 'MOCK: Passphrase must be at least 8 characters.';
    }),
}));

vi.mock('@/lib/sessionLock', () => ({
    validatePin: sessionLockMock.validatePin,
    pinEntropyBits: (pin: string) => pin.length * 4,
}));

const refreshMock = vi.fn();

vi.mock('@/lib/useSession', () => ({
    useSession: () => ({ session: { kind: 'locked' }, refresh: refreshMock }),
}));

import App from '@/App';

const WRONG_PIN_MESSAGE = 'Wrong PIN or damaged lock data';

function mount(el: ReactElement): { container: HTMLDivElement; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(el);
    });
    return {
        container,
        cleanup: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

function setValue(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

function findButton(container: HTMLElement, text: RegExp): HTMLButtonElement {
    const btn = [...container.querySelectorAll('button')].find((b) =>
        text.test(b.textContent ?? '')
    ) as HTMLButtonElement | undefined;
    expect(btn).toBeDefined();
    return btn!;
}

async function clickAndFlush(button: HTMLButtonElement) {
    await act(async () => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
    });
}

async function flush() {
    await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
    });
}

function inputById(container: HTMLElement, id: string): HTMLInputElement {
    const el = container.querySelector(`#${id}`) as HTMLInputElement | null;
    expect(el).not.toBeNull();
    return el!;
}

beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mtprotoMock.getLockStatus.mockResolvedValue({ hasEnvelope: false, locked: false });
    mtprotoMock.setSessionPin.mockResolvedValue(undefined);
    mtprotoMock.changeSessionPin.mockResolvedValue(undefined);
    mtprotoMock.removeSessionPin.mockResolvedValue(undefined);
    mtprotoMock.lockSession.mockResolvedValue(undefined);
    mtprotoMock.unlockSession.mockResolvedValue(undefined);
    mtprotoMock.forgetLockedSession.mockResolvedValue(undefined);
    mtprotoMock.hasLockEnvelope.mockResolvedValue(false);
});

afterEach(() => {
    window.localStorage.clear();
    vi.useRealTimers();
});

describe('PinUnlockDialog', () => {
    it('shows one PIN field, an Unlock button and a Forget path — nothing else', () => {
        const { container, cleanup } = mount(
            createElement(PinUnlockDialog, { onUnlock: async () => {}, onForget: async () => {} })
        );
        try {
            expect(container.querySelectorAll('input[type="password"]').length).toBe(1);
            expect(container.textContent).toMatch(/Enter your PIN/);
            expect(findButton(container, /^Unlock$/)).toBeDefined();
            expect(findButton(container, /Forget this device/)).toBeDefined();
        } finally {
            cleanup();
        }
    });

    it('calls onUnlock with the typed PIN on success', async () => {
        const onUnlock = vi.fn().mockResolvedValue(undefined);
        const { container, cleanup } = mount(
            createElement(PinUnlockDialog, { onUnlock, onForget: async () => {} })
        );
        try {
            setValue(inputById(container, 'pin-unlock-pin'), '123456');
            await clickAndFlush(findButton(container, /^Unlock$/));
            expect(onUnlock).toHaveBeenCalledTimes(1);
            expect(onUnlock).toHaveBeenCalledWith('123456');
            expect(container.querySelector('[role="alert"]')).toBeNull();
        } finally {
            cleanup();
        }
    });

    it('shows a wrong-PIN error verbatim and delays the next attempt, growing per failure', async () => {
        vi.useFakeTimers();
        const onUnlock = vi.fn().mockRejectedValue(new Error(WRONG_PIN_MESSAGE));
        const { container, cleanup } = mount(
            createElement(PinUnlockDialog, { onUnlock, onForget: async () => {} })
        );
        try {
            setValue(inputById(container, 'pin-unlock-pin'), '000000');
            await act(async () => {
                findButton(container, /^Unlock$/).dispatchEvent(
                    new MouseEvent('click', { bubbles: true })
                );
                await Promise.resolve();
                await Promise.resolve();
            });
            // The API error is shown word for word.
            expect(container.querySelector('[role="alert"]')?.textContent).toContain(
                WRONG_PIN_MESSAGE
            );
            const unlock = findButton(container, /^Unlock$/);
            expect(unlock.disabled).toBe(true);
            // First failure: 1s delay. Still locked at 999ms, free at 1000ms.
            act(() => {
                vi.advanceTimersByTime(999);
            });
            expect(findButton(container, /^Unlock$/).disabled).toBe(true);
            expect(container.textContent).toMatch(/Try again in 1s/);
            act(() => {
                vi.advanceTimersByTime(1);
            });
            expect(findButton(container, /^Unlock$/).disabled).toBe(false);

            // Second failure: the delay doubles to 2s.
            setValue(inputById(container, 'pin-unlock-pin'), '111111');
            await act(async () => {
                findButton(container, /^Unlock$/).dispatchEvent(
                    new MouseEvent('click', { bubbles: true })
                );
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(findButton(container, /^Unlock$/).disabled).toBe(true);
            act(() => {
                vi.advanceTimersByTime(1999);
            });
            expect(findButton(container, /^Unlock$/).disabled).toBe(true);
            act(() => {
                vi.advanceTimersByTime(1);
            });
            expect(findButton(container, /^Unlock$/).disabled).toBe(false);
        } finally {
            cleanup();
        }
    });

    it('never auto-wipes: repeated wrong guesses do not call onForget', async () => {
        const onUnlock = vi.fn().mockRejectedValue(new Error(WRONG_PIN_MESSAGE));
        const onForget = vi.fn();
        const { container, cleanup } = mount(
            createElement(PinUnlockDialog, {
                onUnlock,
                onForget,
                delayForAttempt: () => 0,
            })
        );
        try {
            for (const guess of ['000000', '111111', '222222']) {
                setValue(inputById(container, 'pin-unlock-pin'), guess);
                await clickAndFlush(findButton(container, /^Unlock$/));
            }
            expect(onUnlock).toHaveBeenCalledTimes(3);
            expect(onForget).not.toHaveBeenCalled();
            // The dialog still offers an unlock, not a wipe.
            expect(findButton(container, /^Unlock$/)).toBeDefined();
            expect(container.textContent).toMatch(/Forget this device/);
        } finally {
            cleanup();
        }
    });

    it('Forget asks for an explicit confirm with the safe-account copy, then calls onForget', async () => {
        const onForget = vi.fn().mockResolvedValue(undefined);
        const { container, cleanup } = mount(
            createElement(PinUnlockDialog, { onUnlock: async () => {}, onForget })
        );
        try {
            await clickAndFlush(findButton(container, /Forget this device/));
            expect(container.textContent).toContain(
                'This deletes the locked session on this device. Your account is safe — sign in again with a QR code.'
            );
            expect(onForget).not.toHaveBeenCalled();
            // Cancel goes back to the PIN field without forgetting.
            await clickAndFlush(findButton(container, /^Cancel$/));
            expect(onForget).not.toHaveBeenCalled();
            expect(container.querySelector('#pin-unlock-pin')).not.toBeNull();

            await clickAndFlush(findButton(container, /Forget this device/));
            await clickAndFlush(findButton(container, /Delete the locked session/));
            expect(onForget).toHaveBeenCalledTimes(1);
        } finally {
            cleanup();
        }
    });

    it('shows a forget error verbatim and stays on the confirm step', async () => {
        const onForget = vi.fn().mockRejectedValue(new Error('Forget failed: try again.'));
        const { container, cleanup } = mount(
            createElement(PinUnlockDialog, { onUnlock: async () => {}, onForget })
        );
        try {
            await clickAndFlush(findButton(container, /Forget this device/));
            await clickAndFlush(findButton(container, /Delete the locked session/));
            expect(container.querySelector('[role="alert"]')?.textContent).toContain(
                'Forget failed: try again.'
            );
            expect(findButton(container, /Delete the locked session/)).toBeDefined();
        } finally {
            cleanup();
        }
    });
});

describe('PinSetupDialog', () => {
    const baseProps = {
        onClose: () => {},
        onConfirm: vi.fn(),
    };

    it('setup shows the lost-PIN warning FIRST, before any PIN field', () => {
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'setup' })
        );
        try {
            const html = container.innerHTML;
            expect(html).toContain(LOST_PIN_WARNING);
            expect(html.indexOf(LOST_PIN_WARNING)).toBeLessThan(html.indexOf('New PIN'));
            expect(container.textContent).toMatch(/6–12 digit PIN|passphrase of 8 or more/i);
        } finally {
            cleanup();
        }
    });

    it('setup refuses mismatched PINs without calling onConfirm', async () => {
        const onConfirm = vi.fn();
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'setup', onConfirm })
        );
        try {
            setValue(inputById(container, 'pin-setup-new'), '123456');
            setValue(inputById(container, 'pin-setup-confirm'), '654321');
            await clickAndFlush(findButton(container, /Enable PIN lock/));
            expect(container.querySelector('[role="alert"]')?.textContent).toContain(
                'PINs do not match.'
            );
            expect(onConfirm).not.toHaveBeenCalled();
        } finally {
            cleanup();
        }
    });

    it('setup shows validatePin rejections verbatim and does not enable', async () => {
        const onConfirm = vi.fn();
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'setup', onConfirm })
        );
        try {
            setValue(inputById(container, 'pin-setup-new'), '1234');
            setValue(inputById(container, 'pin-setup-confirm'), '1234');
            await clickAndFlush(findButton(container, /Enable PIN lock/));
            expect(container.querySelector('[role="alert"]')?.textContent).toContain(
                'MOCK: PIN must be at least 6 digits.'
            );
            expect(onConfirm).not.toHaveBeenCalled();
        } finally {
            cleanup();
        }
    });

    it('setup with matching valid PINs calls onConfirm once with the setup action', async () => {
        const onConfirm = vi.fn().mockResolvedValue(undefined);
        const onClose = vi.fn();
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'setup', onConfirm, onClose })
        );
        try {
            setValue(inputById(container, 'pin-setup-new'), '123456');
            setValue(inputById(container, 'pin-setup-confirm'), '123456');
            await clickAndFlush(findButton(container, /Enable PIN lock/));
            expect(onConfirm).toHaveBeenCalledTimes(1);
            expect(onConfirm).toHaveBeenCalledWith({ kind: 'setup', pin: '123456' });
            expect(onClose).toHaveBeenCalledTimes(1);
        } finally {
            cleanup();
        }
    });

    it('setup uses the real validatePin module when no prop is passed (dynamic import)', async () => {
        const onConfirm = vi.fn().mockResolvedValue(undefined);
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'setup', onConfirm })
        );
        try {
            // The mocked module is the production path: no validatePin prop.
            expect(sessionLockMock.validatePin).not.toHaveBeenCalled();
            setValue(inputById(container, 'pin-setup-new'), '123456');
            setValue(inputById(container, 'pin-setup-confirm'), '123456');
            await clickAndFlush(findButton(container, /Enable PIN lock/));
            expect(sessionLockMock.validatePin).toHaveBeenCalledWith('123456');
            expect(onConfirm).toHaveBeenCalledWith({ kind: 'setup', pin: '123456' });
        } finally {
            cleanup();
        }
    });

    it('change asks for the old PIN plus the new PIN twice and confirms the change', async () => {
        const onConfirm = vi.fn().mockResolvedValue(undefined);
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'change', onConfirm })
        );
        try {
            setValue(inputById(container, 'pin-change-current'), '123456');
            setValue(inputById(container, 'pin-change-new'), 'a strong passphrase');
            setValue(inputById(container, 'pin-change-confirm'), 'a strong passphrase');
            await clickAndFlush(findButton(container, /Change PIN/));
            expect(onConfirm).toHaveBeenCalledTimes(1);
            expect(onConfirm).toHaveBeenCalledWith({
                kind: 'change',
                oldPin: '123456',
                newPin: 'a strong passphrase',
            });
        } finally {
            cleanup();
        }
    });

    it('remove requires the PIN, warns the session goes back to unencrypted, and confirms', async () => {
        const onConfirm = vi.fn().mockResolvedValue(undefined);
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'remove', onConfirm })
        );
        try {
            expect(container.textContent).toMatch(/stores your session unencrypted on this device again/i);
            setValue(inputById(container, 'pin-remove-pin'), '123456');
            await clickAndFlush(findButton(container, /Remove PIN/));
            expect(onConfirm).toHaveBeenCalledTimes(1);
            expect(onConfirm).toHaveBeenCalledWith({ kind: 'remove', pin: '123456' });
        } finally {
            cleanup();
        }
    });

    it('shows an API error verbatim and stays open', async () => {
        const onConfirm = vi.fn().mockRejectedValue(new Error(WRONG_PIN_MESSAGE));
        const { container, cleanup } = mount(
            createElement(PinSetupDialog, { ...baseProps, mode: 'remove', onConfirm })
        );
        try {
            setValue(inputById(container, 'pin-remove-pin'), '000000');
            await clickAndFlush(findButton(container, /Remove PIN/));
            expect(container.querySelector('[role="alert"]')?.textContent).toContain(
                WRONG_PIN_MESSAGE
            );
            expect(findButton(container, /Remove PIN/)).toBeDefined();
        } finally {
            cleanup();
        }
    });
});

describe('SettingsDialog — session lock section', () => {
    const props = {
        onClose: () => {},
        onSignOut: () => {},
        signingOut: false,
    };

    it('no lock (controlled): enable CTA, honest unencrypted line, plaintext line, PIN never leaves', () => {
        const { container, cleanup } = mount(
            createElement(SettingsDialog, {
                ...props,
                lockStatus: { hasEnvelope: false, locked: false },
            })
        );
        try {
            expect(container.textContent).toMatch(/Session lock/);
            expect(container.textContent).toMatch(/stored unencrypted on this device/i);
            expect(container.textContent).toContain(FILES_PLAINTEXT_NOTE);
            expect(container.textContent).toMatch(
                /Your PIN never leaves this device — it is not synced, backed up or sent anywhere\./
            );
            expect(findButton(container, /Lock session with a PIN/)).toBeDefined();
            expect(container.textContent).not.toMatch(/encrypted at rest|fully encrypted/i);
        } finally {
            cleanup();
        }
    });

    it('locked (controlled): strength copy, Change / Remove / Lock now, no overclaim', () => {
        const { container, cleanup } = mount(
            createElement(SettingsDialog, {
                ...props,
                lockStatus: { hasEnvelope: true, locked: false },
            })
        );
        try {
            expect(container.textContent).toMatch(/Session locked with a PIN/);
            expect(container.textContent).toContain(SESSION_LOCK_STRENGTH_COPY);
            expect(container.textContent).toContain(FILES_PLAINTEXT_NOTE);
            expect(findButton(container, /Change PIN/)).toBeDefined();
            expect(findButton(container, /Remove PIN/)).toBeDefined();
            expect(findButton(container, /Lock now/)).toBeDefined();
            expect(container.textContent).not.toMatch(/encrypted at rest|fully encrypted/i);
        } finally {
            cleanup();
        }
    });

    it('controlled buttons call the parent callbacks, never the page API', async () => {
        const onEnable = vi.fn();
        const onChangePin = vi.fn();
        const onRemovePin = vi.fn();
        const onLock = vi.fn();
        const { container, cleanup } = mount(
            createElement(SettingsDialog, {
                ...props,
                lockStatus: { hasEnvelope: true, locked: false },
                onEnable,
                onChangePin,
                onRemovePin,
                onLock,
            })
        );
        try {
            await clickAndFlush(findButton(container, /Change PIN/));
            expect(onChangePin).toHaveBeenCalledTimes(1);
            await clickAndFlush(findButton(container, /Remove PIN/));
            expect(onRemovePin).toHaveBeenCalledTimes(1);
            await clickAndFlush(findButton(container, /Lock now/));
            expect(onLock).toHaveBeenCalledTimes(1);
            expect(mtprotoMock.getLockStatus).not.toHaveBeenCalled();
            expect(mtprotoMock.lockSession).not.toHaveBeenCalled();
            expect(onEnable).not.toHaveBeenCalled();
        } finally {
            cleanup();
        }
    });

    it('uncontrolled: reads the lock status itself, enables via the page API, then re-reads', async () => {
        mtprotoMock.getLockStatus
            .mockResolvedValueOnce({ hasEnvelope: false, locked: false })
            .mockResolvedValueOnce({ hasEnvelope: true, locked: false });
        const { container, cleanup } = mount(createElement(SettingsDialog, props));
        try {
            // Before the effect resolves it claims nothing about the lock.
            expect(container.textContent).toMatch(/Checking session lock/);
            await flush();
            expect(mtprotoMock.getLockStatus).toHaveBeenCalledTimes(1);
            expect(findButton(container, /Lock session with a PIN/)).toBeDefined();

            await clickAndFlush(findButton(container, /Lock session with a PIN/));
            // The setup dialog opens in place, warning first.
            expect(container.textContent).toContain(LOST_PIN_WARNING);
            setValue(inputById(container, 'pin-setup-new'), '123456');
            setValue(inputById(container, 'pin-setup-confirm'), '123456');
            await clickAndFlush(findButton(container, /Enable PIN lock/));
            expect(mtprotoMock.setSessionPin).toHaveBeenCalledTimes(1);
            expect(mtprotoMock.setSessionPin).toHaveBeenCalledWith('123456');
            expect(mtprotoMock.getLockStatus).toHaveBeenCalledTimes(2);
            await flush();
            // The section now shows the locked state, not the enable CTA.
            expect(container.textContent).toMatch(/Session locked with a PIN/);
            expect(container.textContent).toContain(SESSION_LOCK_STRENGTH_COPY);
        } finally {
            cleanup();
        }
    });

    it('uncontrolled: Lock now calls lockSession and re-reads the status', async () => {
        mtprotoMock.getLockStatus
            .mockResolvedValueOnce({ hasEnvelope: true, locked: false })
            .mockResolvedValueOnce({ hasEnvelope: true, locked: true });
        const { container, cleanup } = mount(createElement(SettingsDialog, props));
        try {
            await flush();
            await clickAndFlush(findButton(container, /Lock now/));
            expect(mtprotoMock.lockSession).toHaveBeenCalledTimes(1);
            expect(mtprotoMock.getLockStatus).toHaveBeenCalledTimes(2);
        } finally {
            cleanup();
        }
    });

    it('uncontrolled: a failed status read says so honestly instead of claiming a state', async () => {
        mtprotoMock.getLockStatus.mockRejectedValueOnce(new Error('Lock check failed.'));
        const { container, cleanup } = mount(createElement(SettingsDialog, props));
        try {
            await flush();
            expect(container.textContent).toMatch(/Could not check the session lock/);
            expect(container.textContent).not.toMatch(/Lock session with a PIN/);
            expect(container.textContent).not.toMatch(/Session locked with a PIN/);
        } finally {
            cleanup();
        }
    });

    it('keeps both sign-out choices and the preferences when the lock section is present', () => {
        const { container, cleanup } = mount(
            createElement(SettingsDialog, {
                ...props,
                lockStatus: { hasEnvelope: false, locked: false },
            })
        );
        try {
            expect(container).not.toBeNull();
            expect(container.querySelector('[data-signout="keep"]')).not.toBeNull();
            expect(container.querySelector('[data-signout="wipe"]')).not.toBeNull();
            expect(container.textContent).toMatch(/Preferences/);
            expect(container.textContent).toMatch(/Auto-sync/);
        } finally {
            cleanup();
        }
    });
});

describe('App — locked session renders the PIN gate', () => {
    it('at /app a locked session shows the unlock screen, and unlocking refreshes', async () => {
        window.history.pushState({}, '', '/app');
        const { container, cleanup } = mount(createElement(App));
        try {
            await flush();
            expect(container.querySelector('#pin-unlock-pin')).not.toBeNull();
            expect(container.textContent).toMatch(/Enter your PIN/);
            // No sign-in page behind the gate.
            expect(container.textContent).not.toMatch(/Sign in to HCloud/);

            setValue(inputById(container, 'pin-unlock-pin'), '123456');
            await clickAndFlush(findButton(container, /^Unlock$/));
            expect(mtprotoMock.unlockSession).toHaveBeenCalledTimes(1);
            expect(mtprotoMock.unlockSession).toHaveBeenCalledWith('123456');
            expect(refreshMock).toHaveBeenCalled();
        } finally {
            cleanup();
            window.history.pushState({}, '', '/');
        }
    });
});
