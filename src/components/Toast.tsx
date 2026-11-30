import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * Transient confirmations.
 *
 * The drive already has an undo bar for reversible work, and that bar is the right home
 * for "this can be taken back". These toasts are for the other kind of message: a move
 * that has already landed, a name that has already changed, a link that is already on
 * the clipboard. They stay out of the way, announce themselves once, and leave.
 *
 * `role="status"` rather than a custom live region per toast: a success and an
 * explanation are both status updates. An error tone is rendered as an alert by the
 * caller only when the failure is not already on screen — the page owns that decision.
 */
export type ToastTone = 'success' | 'error' | 'info';

export interface ToastItem {
    id: number;
    message: string;
    tone: ToastTone;
}

const TONE_ICON = {
    success: CheckCircle2,
    error: AlertTriangle,
    info: Info,
} as const;

export function ToastStack({
    toasts,
    onDismiss,
    durationMs = 4200,
}: {
    toasts: readonly ToastItem[];
    onDismiss: (id: number) => void;
    durationMs?: number;
}) {
    return (
        <div className="hc-toasts" aria-live="polite" aria-atomic="false">
            {toasts.map((toast) => (
                <Toast key={toast.id} toast={toast} onDismiss={onDismiss} durationMs={durationMs} />
            ))}
        </div>
    );
}

function Toast({
    toast,
    onDismiss,
    durationMs,
}: {
    toast: ToastItem;
    onDismiss: (id: number) => void;
    durationMs: number;
}) {
    const Icon = TONE_ICON[toast.tone];

    useEffect(() => {
        const timer = setTimeout(() => onDismiss(toast.id), durationMs);
        return () => clearTimeout(timer);
    }, [toast.id, onDismiss, durationMs]);

    return (
        <div
            role="status"
            className={`hc-toast hc-toast-${toast.tone}`}
        >
            <Icon className="hc-toast-icon" aria-hidden />
            <p>{toast.message}</p>
            <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss message"
                title="Dismiss"
                className="hc-toast-close"
            >
                <X size={12} aria-hidden />
            </button>
        </div>
    );
}
