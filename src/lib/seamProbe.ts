import { isTauriShell } from '@/lib/tauriShell';
import {
    RANGE_STREAM_PREFIX,
    RANGE_STREAM_WORKAROUND_PREFIX,
    getSeamBase,
    seamBaseForNavigator,
    setSeamBase,
    type SeamBase,
} from '@/lib/streamUrl';

/**
 * The startup Range-seam probe (Track A, 29 Nov 2026).
 *
 * WHY A PROBE, NOT A GUESS. The seam died on real Windows with no response
 * at all — `fetch()` rejected in ~1 ms — while the same code worked on
 * Linux. The platform (Windows vs Linux) predicts the right seam address,
 * but a prediction is not a proof: this module asks the seam itself, with a
 * real `fetch()`, once at startup, and remembers the answer. Everything
 * that builds a stream URL (`resolveStreamUrl` via `getSeamBase`) and
 * everything that chooses the bridge fallback reads this one verdict, so
 * the player never spends a click discovering the seam is dead.
 *
 * THE PROBE NEEDS NO REAL FILE. It fetches 16 bytes of a dummy manifest
 * with NO token. If the request reaches Rust, Rust answers 401 ("this
 * stream link carries no token") — and a 401 IS the proof: the seam is
 * served, the scheme (or workaround URI) is interceptable, the CSP lets
 * the fetch through. Only a rejected fetch — no response at all — means
 * the seam is dead. No Telegram read is spent, no token is minted, and a
 * 401 here is a success, never an error to show the user.
 *
 * CANDIDATES, IN ORDER. The platform guess first (Windows → the
 * `https://hcloud-range.localhost` workaround URI, elsewhere the real
 * `hcloud-range://` scheme); if that produces no response, the other
 * address. A switch is recorded in the status detail, so a later bug
 * report can say which address actually worked.
 */

export const SEAM_PROBE_MANIFEST_ID = '__hcloud-seam-probe__';
export const SEAM_PROBE_SIZE = 16;

export type SeamState = 'unknown' | 'probing' | 'ok' | 'failed';

export interface SeamStatus {
    state: SeamState;
    /** The address that answered, or the preferred one when nothing did. */
    base: SeamBase;
    /** One line for the user / the log. */
    detail: string;
    /** The real fetch error when the seam failed, else null. */
    reason: string | null;
    /** When the probe last settled, else null. */
    checkedAt: number | null;
}

function baseLabel(base: SeamBase): string {
    return base === 'workaround' ? 'https://hcloud-range.localhost' : 'hcloud-range://';
}

/** The probe URL for one base: a token-less 16-byte range of a dummy file. */
export function seamProbeUrl(base: SeamBase): string {
    const prefix = base === 'workaround' ? RANGE_STREAM_WORKAROUND_PREFIX : RANGE_STREAM_PREFIX;
    return (
        `${prefix}${SEAM_PROBE_MANIFEST_ID}/${SEAM_PROBE_SIZE}/probe.bin` +
        `?d=inline&mime=application%2Foctet-stream`
    );
}

let status: SeamStatus = {
    state: 'unknown',
    base: getSeamBase(),
    detail: 'Range seam has not been checked yet.',
    reason: null,
    checkedAt: null,
};

let inflight: Promise<SeamStatus> | null = null;
const listeners = new Set<(s: SeamStatus) => void>();

export function getSeamStatus(): SeamStatus {
    return status;
}

export function subscribeSeamStatus(fn: (s: SeamStatus) => void): () => void {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

function setStatus(next: SeamStatus): void {
    status = next;
    for (const fn of listeners) fn(next);
}

/** Test hook: forget the probe result so a fresh probe can be observed. */
export function resetSeamProbeForTests(): void {
    status = {
        state: 'unknown',
        base: getSeamBase(),
        detail: 'Range seam has not been checked yet.',
        reason: null,
        checkedAt: null,
    };
    inflight = null;
    listeners.clear();
}

export interface ProbeSeamDeps {
    /** Injectable fetch (tests). Defaults to the global fetch. */
    fetchFn?: typeof fetch;
    /** The user agent the preferred base is guessed from (tests). Defaults to this page's. */
    navigatorLike?: { userAgent?: string };
    /** Re-run even when a verdict is already cached. */
    force?: boolean;
}

/**
 * Probe the seam and remember the verdict. Idempotent: a settled verdict
 * is returned without another fetch unless `force` is set, and concurrent
 * callers share one in-flight probe. Outside the shell there is no seam
 * to probe — the verdict stays `unknown` and no fetch is made.
 */
export async function probeSeam(deps: ProbeSeamDeps = {}): Promise<SeamStatus> {
    if (!isTauriShell()) return status;
    if (status.state === 'ok' && !deps.force) return status;
    if (inflight && !deps.force) return inflight;
    const run = (async (): Promise<SeamStatus> => {
        const fetchFn = deps.fetchFn ?? globalThis.fetch;
        const preferred = deps.navigatorLike
            ? seamBaseForNavigator(deps.navigatorLike)
            : getSeamBase();
        setStatus({
            state: 'probing',
            base: preferred,
            detail: 'Checking the Range seam…',
            reason: null,
            checkedAt: null,
        });
        const candidates: SeamBase[] = [
            preferred,
            preferred === 'workaround' ? 'scheme' : 'workaround',
        ];
        let lastError: string | null = null;
        for (const base of candidates) {
            try {
                const res = await fetchFn(seamProbeUrl(base), {
                    headers: { Range: 'bytes=0-15' },
                });
                setSeamBase(base);
                const switched = base !== preferred;
                const next: SeamStatus = {
                    state: 'ok',
                    base,
                    detail: switched
                        ? `Range seam answered (HTTP ${res.status}) via ${baseLabel(base)} — switched from ${baseLabel(preferred)} after it produced no response`
                        : `Range seam answered (HTTP ${res.status}) via ${baseLabel(base)}`,
                    reason: null,
                    checkedAt: Date.now(),
                };
                setStatus(next);
                return next;
            } catch (err) {
                lastError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
            }
        }
        const next: SeamStatus = {
            state: 'failed',
            base: preferred,
            detail: 'Range seam produced no response — using bridge fallback',
            reason: lastError,
            checkedAt: Date.now(),
        };
        setStatus(next);
        return next;
    })();
    inflight = run;
    try {
        return await run;
    } finally {
        if (inflight === run) inflight = null;
    }
}
