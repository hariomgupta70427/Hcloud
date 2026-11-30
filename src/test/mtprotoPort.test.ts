import { describe, expect, it, vi } from 'vitest';
import * as portModule from '@/lib/mtprotoPort';

/**
 * Session-authority regressions.
 *
 * A persisted auth key and a cached `self` row are NOT proof that Telegram still
 * accepts the session. A live log showed the drive rendering from that cache while
 * every channel call failed with `AUTH_KEY_UNREGISTERED`; the right outcome is a
 * signed-out app after one reset, not a local-only drive that cannot upload.
 */

interface PortModule {
    ensureAuthorized?: (tg: { getMe: () => Promise<unknown> }) => Promise<void>;
    handleSessionRevocation?: (
        err: unknown,
        deps?: {
            reset: (opts: { reload?: boolean }) => Promise<void>;
            dispatch: (event: Event) => void;
        }
    ) => Promise<boolean>;
    isSessionRevoked: (err: unknown) => boolean;
}

/**
 * The module is imported statically, above. The heavy Telegram import used to sit
 * inside the first test body, where it ran against the 5 s per-test timeout and
 * timed out under full-suite CPU contention even though every assertion passed in
 * isolation. Collection-time import keeps the test about behaviour, not load time.
 */
async function loadPort(): Promise<PortModule> {
    return portModule as unknown as PortModule;
}

function rpc(text: string): Error & { text: string } {
    return Object.assign(new Error(`Telegram API error 401: ${text}`), { text });
}

describe('Telegram session authority', () => {
    it('proves a cached self row is still authorised with a live getMe call', async () => {
        const { ensureAuthorized } = await loadPort();
        expect(ensureAuthorized).toBeTypeOf('function');
        if (!ensureAuthorized) return;

        const getMe = vi.fn().mockResolvedValue({ id: 1 });
        await expect(ensureAuthorized({ getMe })).resolves.toBeUndefined();
        expect(getMe).toHaveBeenCalledTimes(1);
    });

    it('resets once and announces revocation so the session guard refreshes', async () => {
        const { handleSessionRevocation } = await loadPort();
        expect(handleSessionRevocation).toBeTypeOf('function');
        if (!handleSessionRevocation) return;

        const reset = vi.fn().mockResolvedValue(undefined);
        const dispatch = vi.fn();
        const revoked = rpc('AUTH_KEY_UNREGISTERED');
        await expect(handleSessionRevocation(revoked, { reset, dispatch })).resolves.toBe(true);
        expect(reset).toHaveBeenCalledTimes(1);
        expect(reset).toHaveBeenCalledWith({ reload: false });
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch.mock.calls[0]?.[0]).toBeInstanceOf(Event);
        expect((dispatch.mock.calls[0]?.[0] as Event).type).toBe('hcloud-session-revoked');
    });

    it('does not reset for an error that is not a revocation', async () => {
        const { handleSessionRevocation } = await loadPort();
        expect(handleSessionRevocation).toBeTypeOf('function');
        if (!handleSessionRevocation) return;

        const reset = vi.fn().mockResolvedValue(undefined);
        const dispatch = vi.fn();
        await expect(handleSessionRevocation(rpc('FLOOD_WAIT_30'), { reset, dispatch })).resolves.toBe(false);
        expect(reset).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
    });
});
