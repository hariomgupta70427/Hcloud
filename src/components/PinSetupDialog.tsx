import { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';

/**
 * S0 — set up, change or remove the session PIN.
 *
 * Modes: setup | change | remove. The dialog never touches the page API
 * itself: the parent passes one onConfirm that maps the action to
 * setSessionPin / changeSessionPin / removeSessionPin, so this component
 * stays testable without a worker.
 *
 * Copy rules (S0-REPORT §5.4), shared with SettingsDialog through the
 * exported constants below: the lost-PIN warning is shown FIRST in setup
 * mode, before any PIN field; the strength copy never oversells the PIN;
 * nothing claims end-to-end encryption of file content.
 *
 * Policy is validatePin's job (Track A, src/lib/sessionLock.ts), not this
 * dialog's: the dialog asks validatePin and shows its reason verbatim.
 * validatePin is loaded with a dynamic import at submit time — not a
 * static import — so SettingsDialog (which renders this dialog) stays
 * loadable in tests that do not mock the sessionLock module. Tests may
 * also inject a validatePin prop instead.
 */

export const LOST_PIN_WARNING =
    'If you forget this PIN, this device signs out and you sign in again with a QR code. There is no reset.';

export const SESSION_LOCK_STRENGTH_COPY =
    'Your session is locked with your PIN. It stops someone who copies this device\u2019s data from using your account. A short PIN won\u2019t stop a determined attacker — use a passphrase for stronger protection.';

export const FILES_PLAINTEXT_NOTE =
    'Your files, thumbnails and file list stay unencrypted on this device — this lock protects only your session key.';

export const PIN_NEVER_LEAVES_DEVICE =
    'Your PIN never leaves this device — it is not synced, backed up or sent anywhere.';

export type PinSetupAction =
    | { kind: 'setup'; pin: string }
    | { kind: 'change'; oldPin: string; newPin: string }
    | { kind: 'remove'; pin: string };

export type PinSetupMode = 'setup' | 'change' | 'remove';

const TITLES: Record<PinSetupMode, string> = {
    setup: 'Lock session with a PIN',
    change: 'Change PIN',
    remove: 'Remove PIN',
};

const CONFIRM_LABELS: Record<PinSetupMode, string> = {
    setup: 'Enable PIN lock',
    change: 'Change PIN',
    remove: 'Remove PIN',
};

function describeError(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

export function PinSetupDialog({
    mode,
    onClose,
    onConfirm,
    validatePin: validatePinProp,
}: {
    mode: PinSetupMode;
    onClose: () => void;
    onConfirm: (action: PinSetupAction) => Promise<void>;
    /** Injected in tests; otherwise loaded from Track A's sessionLock module. */
    validatePin?: (pin: string) => string | null;
}) {
    const [currentPin, setCurrentPin] = useState('');
    const [newPin, setNewPin] = useState('');
    const [confirmPin, setConfirmPin] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    // Track D: Escape closes the dialog (desktop key, and the Android back
    // button, which nativeShell.ts delivers as a synthetic Escape).
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    // Field ids are mode-specific so tests and labels can address each
    // mode's fields exactly (setup: pin-setup-*, change: pin-change-*).
    const newId = mode === 'change' ? 'pin-change-new' : 'pin-setup-new';
    const confirmId = mode === 'change' ? 'pin-change-confirm' : 'pin-setup-confirm';

    const resolveValidatePin = async (): Promise<(pin: string) => string | null> => {
        if (validatePinProp) return validatePinProp;
        const mod = await import('@/lib/sessionLock');
        return mod.validatePin;
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            if (mode === 'remove') {
                await onConfirm({ kind: 'remove', pin: currentPin });
            } else {
                if (newPin !== confirmPin) {
                    setError('PINs do not match.');
                    return;
                }
                const validatePin = await resolveValidatePin();
                const reason = validatePin(newPin);
                if (reason) {
                    setError(reason);
                    return;
                }
                if (mode === 'setup') {
                    await onConfirm({ kind: 'setup', pin: newPin });
                } else {
                    await onConfirm({ kind: 'change', oldPin: currentPin, newPin });
                }
            }
            onClose();
        } catch (err) {
            // API errors (wrong PIN, damaged lock data) are shown verbatim;
            // the dialog stays open so the user can retry.
            setError(describeError(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="modal-backdrop">
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="hc-pin-setup-title"
                className="hc-dialog card-premium w-full max-w-md p-6"
            >
                <div className="flex items-start justify-between gap-3">
                    <h2 id="hc-pin-setup-title" className="hc-dialog-title">
                        {TITLES[mode]}
                    </h2>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        className="icon-btn"
                        aria-label="Close PIN dialog"
                    >
                        <X size={15} />
                    </button>
                </div>

                {mode === 'setup' && (
                    <div className="notice notice-warn mt-4">
                        <ShieldAlert size={15} className="mt-px shrink-0 text-amber-600" aria-hidden />
                        <p className="text-xs">{LOST_PIN_WARNING}</p>
                    </div>
                )}

                <form onSubmit={(e) => void submit(e)} className="mt-4">
                    {mode === 'change' && (
                        <div>
                            <label
                                htmlFor="pin-change-current"
                                className="text-[11px] font-semibold text-muted-foreground"
                            >
                                Current PIN
                            </label>
                            <input
                                id="pin-change-current"
                                type="password"
                                autoComplete="current-password"
                                autoFocus
                                value={currentPin}
                                disabled={busy}
                                onChange={(e) => setCurrentPin(e.target.value)}
                                className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                            />
                        </div>
                    )}

                    {mode !== 'remove' && (
                        <>
                            <div className={mode === 'change' ? 'mt-3' : undefined}>
                                <label
                                    htmlFor={newId}
                                    className="text-[11px] font-semibold text-muted-foreground"
                                >
                                    New PIN
                                </label>
                                <input
                                    id={newId}
                                    type="password"
                                    autoComplete="new-password"
                                    autoFocus={mode !== 'change'}
                                    value={newPin}
                                    disabled={busy}
                                    onChange={(e) => setNewPin(e.target.value)}
                                    className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                                />
                            </div>
                            <div className="mt-3">
                                <label
                                    htmlFor={confirmId}
                                    className="text-[11px] font-semibold text-muted-foreground"
                                >
                                    Confirm new PIN
                                </label>
                                <input
                                    id={confirmId}
                                    type="password"
                                    autoComplete="new-password"
                                    value={confirmPin}
                                    disabled={busy}
                                    onChange={(e) => setConfirmPin(e.target.value)}
                                    className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                                />
                            </div>
                            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                                A 6–12 digit PIN, or a passphrase of 8 or more characters. A
                                passphrase protects better against a determined attacker.
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                                {PIN_NEVER_LEAVES_DEVICE}
                            </p>
                        </>
                    )}

                    {mode === 'remove' && (
                        <>
                            <div>
                                <label
                                    htmlFor="pin-remove-pin"
                                    className="text-[11px] font-semibold text-muted-foreground"
                                >
                                    PIN
                                </label>
                                <input
                                    id="pin-remove-pin"
                                    type="password"
                                    autoComplete="current-password"
                                    autoFocus
                                    value={currentPin}
                                    disabled={busy}
                                    onChange={(e) => setCurrentPin(e.target.value)}
                                    className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                                />
                            </div>
                            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                                Removing the PIN stores your session unencrypted on this device
                                again. Only do this on a device you fully control.
                            </p>
                        </>
                    )}

                    {error && (
                        <p role="alert" className="notice notice-danger mt-3 text-xs">
                            {error}
                        </p>
                    )}

                    <div className="mt-4 flex gap-2">
                        <button
                            type="submit"
                            disabled={busy}
                            className="btn-sm-ghost flex-1 justify-center"
                        >
                            {busy ? 'Saving…' : CONFIRM_LABELS[mode]}
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onClose}
                            className="btn-sm-ghost justify-center"
                        >
                            Cancel
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
