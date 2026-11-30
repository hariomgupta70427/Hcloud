import { useEffect, useState } from 'react';
import { isTauriShell } from '@/lib/tauriShell';
import {
    getSeamStatus,
    probeSeam,
    subscribeSeamStatus,
    type SeamStatus as SeamStatusState,
} from '@/lib/seamProbe';

/**
 * The Range-seam status line (Track A, 29 Nov 2026).
 *
 * Standalone on purpose: the parent wires it into the Account page; this
 * file owns no page layout and touches no other component. It states the
 * seam verdict honestly instead of letting a dead seam surface as a bare
 * "transport failure" on the player:
 *
 *   - "Range seam: OK" — the startup probe got an HTTP answer from the seam.
 *   - "Range seam failed — using bridge fallback" — the probe got no
 *     response from either seam address, with the real fetch error, and
 *     playback/downloads go through the invoke bridge instead.
 *
 * Outside the desktop shell there is no seam to report on, so the
 * container renders nothing.
 */

export function SeamStatusView({
    status,
    onRecheck,
}: {
    status: SeamStatusState;
    onRecheck: () => void;
}) {
    if (status.state === 'ok') {
        return (
            <div role="status" className="rounded-md border px-3 py-2 text-xs">
                <p className="font-semibold">Range seam: OK</p>
                <p className="mt-0.5 break-all text-muted-foreground">{status.detail}</p>
            </div>
        );
    }
    if (status.state === 'failed') {
        return (
            <div role="status" className="rounded-md border px-3 py-2 text-xs">
                <p className="font-semibold">Range seam failed — using bridge fallback</p>
                <p className="mt-0.5 break-all text-muted-foreground">{status.detail}</p>
                {status.reason && (
                    <p className="mt-0.5 break-all text-muted-foreground">{status.reason}</p>
                )}
                <button type="button" onClick={onRecheck} className="btn-sm-ghost mt-2">
                    Re-check the seam
                </button>
            </div>
        );
    }
    return (
        <div role="status" className="rounded-md border px-3 py-2 text-xs">
            <p className="font-semibold">
                {status.state === 'probing' ? 'Checking the Range seam…' : 'Range seam: not checked yet'}
            </p>
        </div>
    );
}

export function SeamStatus() {
    const [status, setStatus] = useState<SeamStatusState>(() => getSeamStatus());
    useEffect(() => subscribeSeamStatus(setStatus), []);
    if (!isTauriShell()) return null;
    return <SeamStatusView status={status} onRecheck={() => void probeSeam({ force: true })} />;
}
