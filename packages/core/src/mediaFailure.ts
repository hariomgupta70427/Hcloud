import type { FileManifest } from './fileManifest';

/**
 * The probe result shape this module needs. Structurally compatible with the web
 * bridge's BridgeSelfTest (a superset), so the web passes its selfTestBridge
 * straight in — this file itself must not import the bridge, or core would no
 * longer be pure.
 */
export interface BridgeProbeResult {
    ok: boolean;
    status: number;
    statusText: string;
    contentRange: string | null;
    contentType: string | null;
    bytes: number;
    expectedBytes: number;
    stage: string | null;
    error: string | null;
    swVersion?: string | null;
    bridgeMs?: string | null;
    elapsedMs: number;
    networkError?: string;
    /**
     * What served the probe, in the user's words — 'Service Worker bridge'
     * on the web, 'Rust Range seam' in the Tauri shell. The no-response
     * detail names it; without it the copy defaults to the web transport,
     * which misdiagnosed every shell playback failure as a worker fault
     * (Phase 3 recheck, 29 Nov 2026, finding 5).
     */
    transportName?: string;
}

/** A probe of the streaming bridge, injected by the caller. REQUIRED in core. */
export type BridgeProbe = (
    manifest: Pick<FileManifest, 'id' | 'name'>
) => Promise<BridgeProbeResult>;

/**
 * What actually went wrong when a media element failed.
 *
 * 🔴 THE BUG THIS MODULE EXISTS TO PREVENT.
 *
 * The first version handled `<video onError>` by telling the user "this browser could
 * not decode the file — download it and play it locally". On the first real run every
 * failure took 17-35 ms, which is far less than the ~280 ms a single Telegram chunk
 * needs, so **no bytes had been fetched at all**. `canPlayType` had said "probably"
 * for the MP3. The transport was broken and the product blamed the format — which
 * would have had the user accept a broken bridge as a codec limitation, and stop
 * reporting it.
 *
 * A media element is a terrible diagnostic instrument: `MediaError` code 4
 * (SRC_NOT_SUPPORTED) covers "the response was HTML", "the response was a 500", "the
 * body was empty" and "the bytes are a codec I don't have" with one number. So the
 * error is not interpreted, it is INVESTIGATED: ask the same URL for 16 bytes with
 * `fetch`, where status, headers and byte count are all visible, and classify from
 * what comes back.
 *
 * The rule: a failure may only be called a decode failure once bytes have provably
 * been delivered.
 */

export type FailureKind =
    /** The request produced no response at all — the worker never answered. */
    | 'no-response'
    /** A response arrived with an error status; the stage header says where it broke. */
    | 'error-status'
    /** A 2xx response with no bytes, or fewer than asked for. */
    | 'empty-body'
    /** The player cancelled it, usually a seek — not a failure. */
    | 'aborted'
    /** Bytes were delivered and the browser still refused them. The only honest
     *  "download it instead" case. */
    | 'decode';

export interface ClassifiedFailure {
    kind: FailureKind;
    /** One sentence for the user, naming what actually happened. */
    headline: string;
    /** The evidence, for the log and the transcript. */
    detail: string;
    /** Whether downloading the file is a genuine workaround, or would be a lie. */
    downloadHelps: boolean;
    probe: BridgeProbeResult;
}

const MEDIA_ERR: Record<number, string> = {
    1: 'MEDIA_ERR_ABORTED',
    2: 'MEDIA_ERR_NETWORK',
    3: 'MEDIA_ERR_DECODE',
    4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
};

/** Bytes the element managed to buffer before failing — zero is the tell. */
function bufferedBytesHint(el: HTMLMediaElement): string {
    try {
        if (el.buffered.length === 0) return 'nothing buffered';
        return `buffered ${el.buffered.length} range(s), first ends at ${el.buffered.end(0).toFixed(2)}s`;
    } catch {
        return 'buffered state unavailable';
    }
}

/**
 * Classify a media failure by asking the transport whether it works.
 *
 * Runs a 16-byte range request against the same URL. If that cannot be served, the
 * failure is transport and saying "codec" would be false. If it IS served, the
 * transport is proven and the browser's refusal is real.
 */
export async function classifyMediaFailure(
    el: HTMLMediaElement,
    manifest: Pick<FileManifest, 'id' | 'name'>,
    /**
     * The bridge probe, injected by the caller. REQUIRED in core — a default here
     * would import the web bridge and make the package impure; the web passes its
     * own selfTestBridge at the call site.
     */
    probeBridge: BridgeProbe
): Promise<ClassifiedFailure> {
    const code = el.error?.code ?? 0;
    const codeName = MEDIA_ERR[code] ?? `code ${code}`;
    const elementMessage = el.error?.message ? ` "${el.error.message}"` : '';
    const context =
        `${codeName}${elementMessage}, networkState ${el.networkState}, ` +
        `readyState ${el.readyState}, ${bufferedBytesHint(el)}`;

    const probe = await probeBridge(manifest);

    if (probe.networkError !== undefined) {
        const transport = probe.transportName ?? 'Service Worker bridge';
        return {
            kind: 'no-response',
            headline:
                'The file never loaded — HCloud could not serve its bytes to the player. ' +
                'This is not a problem with the file or its format.',
            detail:
                `${context}. A 16-byte probe of the same URL produced no response at all ` +
                `(${probe.networkError}) after ${probe.elapsedMs} ms, so the ${transport} is ` +
                `the fault. Nothing was ever fetched from Telegram.`,
            downloadHelps: false,
            probe,
        };
    }

    if (probe.status >= 400 || probe.status === 0) {
        return {
            kind: 'error-status',
            headline:
                `The file never loaded — HCloud answered ${probe.status} while trying to serve it` +
                (probe.stage ? ` (failed at "${probe.stage}")` : '') +
                '. This is not a problem with the file or its format.',
            detail:
                `${context}. A 16-byte probe returned HTTP ${probe.status} ${probe.statusText}` +
                (probe.stage ? `, stage "${probe.stage}"` : '') +
                (probe.error ? `, error "${probe.error}"` : '') +
                ` after ${probe.elapsedMs} ms.`,
            downloadHelps: false,
            probe,
        };
    }

    if (probe.bytes === 0) {
        return {
            kind: 'empty-body',
            headline:
                'The file never loaded — HCloud returned a successful status but no bytes. ' +
                'This is not a problem with the file or its format.',
            detail:
                `${context}. A 16-byte probe returned HTTP ${probe.status} with an empty body ` +
                `(Content-Range ${probe.contentRange ?? 'absent'}) after ${probe.elapsedMs} ms.`,
            downloadHelps: false,
            probe,
        };
    }

    if (probe.bytes !== probe.expectedBytes) {
        return {
            kind: 'empty-body',
            headline:
                `The file never loaded — HCloud returned ${probe.bytes} bytes where ` +
                `${probe.expectedBytes} were requested. This is not a problem with the file or its format.`,
            detail:
                `${context}. A ${probe.expectedBytes}-byte probe returned ${probe.bytes} bytes, ` +
                `Content-Range ${probe.contentRange ?? 'absent'}, after ${probe.elapsedMs} ms.`,
            downloadHelps: false,
            probe,
        };
    }

    if (code === 1) {
        return {
            kind: 'aborted',
            headline: 'Playback was cancelled.',
            detail: `${context}. The transport is healthy: a probe returned ${probe.bytes} bytes, ${probe.contentRange}.`,
            downloadHelps: false,
            probe,
        };
    }

    // Only now is "the browser cannot decode this" an honest statement: the same URL
    // just served the exact bytes that were asked for.
    return {
        kind: 'decode',
        headline:
            `This browser cannot decode ${manifest.name}. The bytes are intact in Telegram — ` +
            'download it and open it in a player such as VLC.',
        detail:
            `${context}. Transport verified: a ${probe.expectedBytes}-byte probe returned ` +
            `${probe.bytes} bytes, Content-Range ${probe.contentRange}, Content-Type ` +
            `${probe.contentType}, in ${probe.elapsedMs} ms. So the failure is decoding, not delivery.`,
        downloadHelps: true,
        probe,
    };
}
