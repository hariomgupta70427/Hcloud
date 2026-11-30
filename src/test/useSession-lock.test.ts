import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSession } from '@/lib/useSession';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * S0 session lock — the `locked` session state.
 *
 * The dynamic mtprotoPort import is mocked wholesale (same pattern as
 * batch4i-account.test.ts): the hook under test never touches a real worker,
 * IndexedDB, or Telegram here. What is under test is the boot ORDER —
 * envelope first, then persisted key, then connect — and that lock/unlock
 * signals re-resolve the session.
 */
const mt = vi.hoisted(() => ({
    supportsMtprotoWorker: vi.fn(() => true),
    hasPersistedAuthKey: vi.fn(async () => false),
    hasLockEnvelope: vi.fn(async () => false),
    getLockStatus: vi.fn(async () => ({ hasEnvelope: false, locked: false })),
    getMtprotoClient: vi.fn(async () => ({})),
    cachedSelfId: vi.fn((): number | null => null),
    isSessionRevoked: vi.fn(() => false),
}));

vi.mock('@/lib/mtprotoPort', () => mt);

function Probe() {
    const { session } = useSession();
    return createElement('div', { 'data-kind': session.kind }, session.kind);
}

function mountProbe(): { container: HTMLDivElement; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(createElement(Probe) as ReactElement);
    });
    return {
        container,
        cleanup: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

async function flushUntil(container: HTMLDivElement, predicate: () => boolean) {
    const started = Date.now();
    for (;;) {
        await act(async () => {
            await new Promise((r) => setTimeout(r, 25));
        });
        if (predicate()) return;
        if (Date.now() - started > 5000) {
            throw new Error(`timed out waiting; container now: ${container.textContent}`);
        }
    }
}

const kindOf = (container: HTMLDivElement) =>
    container.querySelector('[data-kind]')?.getAttribute('data-kind');

describe('useSession settles locked when the session lock is on', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // clearAllMocks wipes implementations on these hoisted fns, so restore them.
        mt.supportsMtprotoWorker.mockImplementation(() => true);
        mt.hasPersistedAuthKey.mockImplementation(async () => false);
        mt.hasLockEnvelope.mockImplementation(async () => false);
        mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: false, locked: false }));
        mt.getMtprotoClient.mockImplementation(async () => ({}));
        mt.cachedSelfId.mockImplementation((): number | null => null);
        mt.isSessionRevoked.mockImplementation(() => false);
    });

    it('settles locked and never connects while the worker reports locked', async () => {
        mt.hasLockEnvelope.mockImplementation(async () => true);
        mt.hasPersistedAuthKey.mockImplementation(async () => true);
        mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: true, locked: true }));

        const { container, cleanup } = mountProbe();
        try {
            await flushUntil(container, () => kindOf(container) === 'locked');
            expect(kindOf(container)).toBe('locked');
            expect(mt.getMtprotoClient).not.toHaveBeenCalled();
        } finally {
            cleanup();
        }
    });

    it('continues to signed-in when the envelope exists but the worker holds the key', async () => {
        mt.hasLockEnvelope.mockImplementation(async () => true);
        mt.hasPersistedAuthKey.mockImplementation(async () => true);
        mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: true, locked: false }));
        mt.cachedSelfId.mockImplementation(() => 123);

        const { container, cleanup } = mountProbe();
        try {
            await flushUntil(container, () => kindOf(container) === 'signed-in');
            expect(kindOf(container)).toBe('signed-in');
            expect(mt.getMtprotoClient).toHaveBeenCalledTimes(1);
        } finally {
            cleanup();
        }
    });

    it('stays signed-out with no envelope and no persisted key, without asking lock status', async () => {
        const { container, cleanup } = mountProbe();
        try {
            await flushUntil(container, () => kindOf(container) === 'signed-out');
            expect(kindOf(container)).toBe('signed-out');
            expect(mt.getLockStatus).not.toHaveBeenCalled();
            expect(mt.getMtprotoClient).not.toHaveBeenCalled();
        } finally {
            cleanup();
        }
    });

    it('re-resolves to signed-in when the lock-changed window event fires', async () => {
        mt.hasLockEnvelope.mockImplementation(async () => true);
        mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: true, locked: true }));

        const { container, cleanup } = mountProbe();
        try {
            await flushUntil(container, () => kindOf(container) === 'locked');

            // The unlock happened in another tab / the unlock screen.
            mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: true, locked: false }));
            mt.hasPersistedAuthKey.mockImplementation(async () => true);
            mt.cachedSelfId.mockImplementation(() => 123);
            window.dispatchEvent(new Event('hcloud-session-lock-changed'));

            await flushUntil(container, () => kindOf(container) === 'signed-in');
            expect(kindOf(container)).toBe('signed-in');
        } finally {
            cleanup();
        }
    });

    it('re-resolves to signed-in on a session-lock BroadcastChannel message', async () => {
        mt.hasLockEnvelope.mockImplementation(async () => true);
        mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: true, locked: true }));

        const { container, cleanup } = mountProbe();
        try {
            await flushUntil(container, () => kindOf(container) === 'locked');

            mt.getLockStatus.mockImplementation(async () => ({ hasEnvelope: true, locked: false }));
            mt.hasPersistedAuthKey.mockImplementation(async () => true);
            mt.cachedSelfId.mockImplementation(() => 123);
            const bc = new BroadcastChannel('hcloud-session-lock');
            try {
                bc.postMessage({ type: 'unlocked' });
            } finally {
                bc.close();
            }

            await flushUntil(container, () => kindOf(container) === 'signed-in');
            expect(kindOf(container)).toBe('signed-in');
        } finally {
            cleanup();
        }
    });
});
