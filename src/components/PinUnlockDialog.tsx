import { useEffect, useState } from 'react';
import { KeyRound, Lock } from 'lucide-react';
import { LogoMark } from './Brand';

/**
 * S0 — the PIN gate shown at app start when the session is locked.
 *
 * One PIN field, nothing else. A wrong PIN shows the page API's error
 * verbatim (the API deliberately returns one error for "wrong PIN" and
 * "damaged lock data" — S0-REPORT §2.5 — and this dialog does not try to
 * tell them apart).
 *
 * Brute-force brake: after each failure the Unlock button is disabled for
 * a delay that doubles per failure (1s, 2s, 4s … capped at 30s). The delay
 * lives only in memory and only blocks this screen.
 *
 * NO auto-wipe, deliberately: wiping the session after N wrong guesses
 * would let anyone destroy the session by guessing. The only way out of
 * a forgotten PIN is the explicit "Forget this device" path, which asks
 * for a confirm and deletes only the locked session on this device — the
 * Telegram account itself is never at risk, the user signs in again with
 * a QR code.
 *
 * The dialog never touches the page API itself: the parent passes
 * onUnlock/onForget (App.tsx wires them to unlockSession /
 * forgetLockedSession), so this component stays testable without a worker.
 */

const MAX_DELAY_MS = 30000;

/** Default growing delay: 1s, 2s, 4s, 8s … capped at 30s. */
function defaultDelayForAttempt(attempt: number): number {
    return Math.min(1000 * 2 ** (attempt - 1), MAX_DELAY_MS);
}

function describeError(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

export function PinUnlockDialog({
    onUnlock,
    onForget,
    delayForAttempt = defaultDelayForAttempt,
}: {
    onUnlock: (pin: string) => Promise<void>;
    onForget: () => Promise<void>;
    /** Injected in tests to skip the real wait; production uses the default. */
    delayForAttempt?: (attempt: number) => number;
}) {
    const [pin, setPin] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [failures, setFailures] = useState(0);
    const [delayUntil, setDelayUntil] = useState<number | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const [confirmingForget, setConfirmingForget] = useState(false);
    const [forgetBusy, setForgetBusy] = useState(false);

    // Tick the countdown while a delay is running; clear it when it ends.
    useEffect(() => {
        if (delayUntil === null) return;
        const timer = window.setInterval(() => setNow(Date.now()), 250);
        return () => window.clearInterval(timer);
    }, [delayUntil]);

    useEffect(() => {
        if (delayUntil !== null && now >= delayUntil) setDelayUntil(null);
    }, [delayUntil, now]);

    const delayMs = delayUntil === null ? 0 : Math.max(0, delayUntil - now);
    const delayed = delayMs > 0;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy || delayed) return;
        setBusy(true);
        setError(null);
        try {
            await onUnlock(pin);
        } catch (err) {
            const next = failures + 1;
            setFailures(next);
            setError(describeError(err));
            const delayMs = delayForAttempt(next);
            if (delayMs > 0) setDelayUntil(Date.now() + delayMs);
        } finally {
            setBusy(false);
        }
    };

    const forget = async () => {
        if (forgetBusy) return;
        setForgetBusy(true);
        setError(null);
        try {
            await onForget();
        } catch (err) {
            setError(describeError(err));
        } finally {
            setForgetBusy(false);
        }
    };

    return (
        <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
            <div className="w-full max-w-sm text-center">
                <div className="flex justify-center">
                    <LogoMark size={44} />
                </div>
                {confirmingForget ? (
                    <div role="dialog" aria-modal="true" aria-labelledby="hc-forget-title">
                        <h1 id="hc-forget-title" className="hc-page-title mt-4">
                            Forget this device?
                        </h1>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            This deletes the locked session on this device. Your account is safe — sign in again with a QR code.
                        </p>
                        {error && (
                            <p role="alert" className="notice notice-danger mt-4 text-left text-xs">
                                {error}
                            </p>
                        )}
                        <div className="mt-5 flex flex-col gap-2">
                            <button
                                type="button"
                                disabled={forgetBusy}
                                onClick={() => void forget()}
                                className="btn-sm-ghost justify-center !text-destructive"
                            >
                                {forgetBusy ? 'Forgetting…' : 'Delete the locked session'}
                            </button>
                            <button
                                type="button"
                                disabled={forgetBusy}
                                onClick={() => {
                                    setConfirmingForget(false);
                                    setError(null);
                                }}
                                className="btn-sm-ghost justify-center"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                ) : (
                    <div role="dialog" aria-modal="true" aria-labelledby="hc-unlock-title">
                        <h1 id="hc-unlock-title" className="hc-page-title mt-4">
                            Enter your PIN
                        </h1>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            Your session on this device is locked. Enter your PIN to continue.
                        </p>
                        <form onSubmit={(e) => void submit(e)} className="mt-5 text-left">
                            <label
                                htmlFor="pin-unlock-pin"
                                className="text-[11px] font-semibold text-muted-foreground"
                            >
                                PIN
                            </label>
                            <input
                                id="pin-unlock-pin"
                                type="password"
                                autoComplete="current-password"
                                autoFocus
                                value={pin}
                                disabled={busy}
                                onChange={(e) => setPin(e.target.value)}
                                className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                            />
                            {error && (
                                <p role="alert" className="notice notice-danger mt-3 text-xs">
                                    {error}
                                </p>
                            )}
                            <button
                                type="submit"
                                disabled={busy || delayed || pin.length === 0}
                                className="btn-sm-ghost mt-4 w-full justify-center"
                            >
                                <KeyRound size={13} aria-hidden />
                                {busy ? 'Unlocking…' : 'Unlock'}
                            </button>
                            {delayed && (
                                <p className="mt-2 text-center text-[11px] text-muted-foreground">
                                    Try again in {Math.ceil(delayMs / 1000)}s.
                                </p>
                            )}
                        </form>
                        <button
                            type="button"
                            onClick={() => {
                                setConfirmingForget(true);
                                setError(null);
                            }}
                            className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground underline"
                        >
                            <Lock size={11} aria-hidden />
                            Forget this device
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
