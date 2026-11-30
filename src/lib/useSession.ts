import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Is there a signed-in Telegram session on this device?
 *
 * 🔴 A PERSISTED AUTH KEY IS NOT A SIGNED-IN USER, AND CONFLATING THEM IS THE TRAP HERE.
 * mtcute persists an auth key as soon as the MTProto handshake completes — before any
 * login. `/lab/account` was built around exactly this distinction after an earlier
 * version of it reported "handshake completed in 88 ms" for a run that performed no
 * handshake, having silently reused a key from a previous login.
 *
 * So a guard built on `hasPersistedAuthKey()` alone would let anyone who ever OPENED the
 * login page straight into `/files`: loading the page connects, the connect persists a
 * key, and the key then looks like a session forever. The only honest test of
 * authorisation is whether the worker's storage holds the signed-in user.
 *
 * Two steps, in this order, because the fast one is free — plus a step 0
 * that runs before both when the session is PIN-locked (S0):
 *
 *   0. A lock record exists and the worker holds no key → `locked`. Answered
 *      from IndexedDB plus one worker question, without connecting, so the
 *      PIN screen shows instead of a connect attempt that cannot succeed.
 *   1. No persisted key at all → definitely signed out. Answered from IndexedDB without
 *      opening a connection, so a first-time visitor reaches the login screen without
 *      touching Telegram's servers.
 *   2. A key exists → connect and ask. `getMtprotoClient()` awaits `becomeReady`, which
 *      runs `storage.self.fetch()`, so `cachedSelfId()` is populated by the time this
 *      resolves. Null means the key is unauthorised — a handshake that never became a
 *      login — and that is signed out.
 *
 * 🔴 `mtprotoPort` IS IMPORTED DYNAMICALLY, AND THAT IS NOT A STYLE CHOICE. `App.tsx`
 * imports this hook statically, so a static import here would pull mtcute (~1.2 MB) into
 * the entry chunk that renders the login screen. Measured: it took `index` from 348 kB to
 * 1,251 kB — worse than the 556 kB Firebase problem this rewrite exists to fix, and for
 * the same reason, a static edge from an eagerly-loaded module. The session check is
 * already async, so deferring the import costs nothing.
 */

export type SessionState =
    /** Step 1 or 2 is still running. Render neither the app nor the login. */
    | { kind: 'checking' }
    | { kind: 'signed-in'; selfId: number }
    | { kind: 'signed-out' }
    /** A session-lock record exists and the worker holds no key: show the PIN screen. */
    | { kind: 'locked' }
    /** This browser cannot run MTProto at all (R3: one client per browser). */
    | { kind: 'unsupported' }
    /** The check itself failed. Distinct from signed-out: retrying may work. */
    | { kind: 'error'; message: string };

function describe(err: unknown): string {
    return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/**
 * Resolve the session once, and expose a way to re-resolve it.
 *
 * `refresh` exists because signing in does not change any state this hook observes —
 * the sign-in page calls it after `signInQr`/`checkPassword` returns, which is what
 * turns a successful login into a navigation.
 */
export function useSession(): { session: SessionState; refresh: () => void } {
    const [session, setSession] = useState<SessionState>({ kind: 'checking' });
    const [nonce, setNonce] = useState(0);
    /** Guards against a resolve landing after unmount, or after a newer one. */
    const latest = useRef(0);

    // A revocation can be discovered by channel discovery, an upload, or a stream —
    // not only by this guard's own check. Those paths all announce it, so every
    // mounted guard re-reads storage and sends the user back to sign-in.
    useEffect(() => {
        const onRevoked = () => setNonce((n) => n + 1);
        window.addEventListener('hcloud-session-revoked', onRevoked);
        return () => window.removeEventListener('hcloud-session-revoked', onRevoked);
    }, []);

    // A lock change can happen in another tab (unlock, lock, PIN removed) or
    // from this tab's unlock screen — both announce it, so every mounted
    // guard re-resolves instead of sitting on a stale 'locked' / 'signed-in'.
    // The event name is a literal on purpose, like 'hcloud-session-revoked'
    // above: a static import of mtprotoPort here would pull mtcute (~1.2 MB)
    // into the entry chunk — see the module header. It must match
    // SESSION_LOCK_CHANGED_EVENT in src/lib/mtprotoPort.ts.
    useEffect(() => {
        const onLockChanged = () => setNonce((n) => n + 1);
        window.addEventListener('hcloud-session-lock-changed', onLockChanged);
        let bc: BroadcastChannel | null = null;
        try {
            bc = new BroadcastChannel('hcloud-session-lock');
            bc.addEventListener('message', onLockChanged);
        } catch {
            // BroadcastChannel is absent in some browsers; the window event
            // still covers same-tab changes.
            bc = null;
        }
        return () => {
            window.removeEventListener('hcloud-session-lock-changed', onLockChanged);
            try {
                bc?.close();
            } catch {
                // Closing a channel that is already gone is not an error worth surfacing.
            }
        };
    }, []);

    useEffect(() => {
        const run = ++latest.current;
        const settle = (next: SessionState) => {
            if (latest.current === run) setSession(next);
        };

        settle({ kind: 'checking' });
        void (async () => {
            // Dynamic on purpose — see the note above. Keeps mtcute out of the entry chunk.
            const mt = await import('@/lib/mtprotoPort');
            try {
                if (!mt.supportsMtprotoWorker()) {
                    settle({ kind: 'unsupported' });
                    return;
                }
                // Step 0 — the lock gates everything else. A lock record means
                // a session exists, but the worker may not hold the key: ask it
                // before touching Telegram. Locked settles here and never
                // connects; unlocked continues to the normal steps below.
                if (await mt.hasLockEnvelope()) {
                    const status = await mt.getLockStatus();
                    if (status.locked) {
                        settle({ kind: 'locked' });
                        return;
                    }
                }
                if (!(await mt.hasPersistedAuthKey())) {
                    settle({ kind: 'signed-out' });
                    return;
                }
                await mt.getMtprotoClient();
                const selfId = mt.cachedSelfId();
                settle(selfId === null ? { kind: 'signed-out' } : { kind: 'signed-in', selfId });
            } catch (err) {
                // `getMtprotoClient()` owns the one idempotent reset and announces it.
                // A revoked session is signed out, not broken: Telegram has disowned the
                // key, and the local storage is already being cleared.
                if (mt.isSessionRevoked(err)) {
                    settle({ kind: 'signed-out' });
                    return;
                }
                settle({ kind: 'error', message: describe(err) });
            }
        })();
    }, [nonce]);

    const refresh = useCallback(() => setNonce((n) => n + 1), []);
    return { session, refresh };
}
