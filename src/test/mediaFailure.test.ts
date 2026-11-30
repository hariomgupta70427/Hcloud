import { describe, it, expect } from 'vitest';
import { classifyMediaFailure, type BridgeProbe } from '@/lib/mediaFailure';
import type { BridgeSelfTest } from '@/lib/streamBridge';

/**
 * 🔴 THE REGRESSION THESE EXIST FOR.
 *
 * The first version of the viewer answered every `<video onError>` with "this browser
 * could not decode the file — download it and play it locally". On the first real run
 * all three failures took 17-35 ms, far less than the ~280 ms one Telegram chunk needs,
 * so no bytes had been fetched at all. `canPlayType` had said "probably" for the MP3.
 * One broken bridge presented as five codec problems, and the advice told the user to
 * accept a broken product as a format limitation.
 *
 * The rule these lock down: **a failure may only be called a decode failure once bytes
 * have provably been delivered**, and `downloadHelps` may only be true in that case —
 * offering a download for a transport failure is offering the same broken path.
 */

const OK_PROBE: BridgeSelfTest = {
    ok: true,
    status: 206,
    statusText: 'Partial Content',
    contentRange: 'bytes 0-15/1000',
    contentType: 'video/mp4',
    bytes: 16,
    expectedBytes: 16,
    stage: 'served',
    error: null,
    swVersion: '2',
    bridgeMs: '31',
    elapsedMs: 42,
};

const probeReturning = (over: Partial<BridgeSelfTest>): BridgeProbe => async () => ({
    ...OK_PROBE,
    ...over,
});

/** A media element stub. jsdom cannot produce a real MediaError. */
function element(code: number, message = ''): HTMLMediaElement {
    return {
        error: { code, message },
        networkState: 3,
        readyState: 0,
        buffered: { length: 0, start: () => 0, end: () => 0 },
    } as unknown as HTMLMediaElement;
}

const FILE = { id: 'abc', name: 'test.mp4' };

describe('a transport failure is never reported as a codec failure', () => {
    it('classifies a rejected fetch as no-response and refuses to suggest a download', async () => {
        const c = await classifyMediaFailure(
            element(4),
            FILE,
            probeReturning({ networkError: 'TypeError: Failed to fetch', ok: false })
        );
        expect(c.kind).toBe('no-response');
        expect(c.downloadHelps).toBe(false);
        expect(c.headline).toMatch(/not a problem with the file or its format/);
        expect(c.headline).not.toMatch(/decode/i);
    });

    it('classifies an error status as error-status and names the stage', async () => {
        const c = await classifyMediaFailure(
            element(4),
            FILE,
            probeReturning({ ok: false, status: 404, statusText: 'Not Found', stage: 'manifest-missing', error: 'no manifest abc on this device' })
        );
        expect(c.kind).toBe('error-status');
        expect(c.downloadHelps).toBe(false);
        expect(c.headline).toMatch(/manifest-missing/);
        expect(c.detail).toMatch(/404/);
    });

    it('classifies a 2xx with no bytes as empty-body', async () => {
        const c = await classifyMediaFailure(element(4), FILE, probeReturning({ ok: false, bytes: 0 }));
        expect(c.kind).toBe('empty-body');
        expect(c.downloadHelps).toBe(false);
    });

    it('classifies a short body as empty-body rather than a decode problem', async () => {
        const c = await classifyMediaFailure(element(4), FILE, probeReturning({ ok: false, bytes: 4 }));
        expect(c.kind).toBe('empty-body');
        expect(c.downloadHelps).toBe(false);
        expect(c.headline).toMatch(/4 bytes where 16 were requested/);
    });

    it('never offers a download for any transport failure', async () => {
        const transportProbes: Array<Partial<BridgeSelfTest>> = [
            { networkError: 'TypeError: Failed to fetch' },
            { status: 503, stage: 'no-client' },
            { status: 504, stage: 'page-timeout' },
            { status: 500, stage: 'worker-exception' },
            { status: 409, stage: 'manifest-incomplete' },
            { bytes: 0 },
            { bytes: 1 },
        ];
        for (const over of transportProbes) {
            const c = await classifyMediaFailure(element(4), FILE, probeReturning({ ok: false, ...over }));
            expect(c.downloadHelps, JSON.stringify(over)).toBe(false);
            expect(c.kind, JSON.stringify(over)).not.toBe('decode');
        }
    });
});

describe('a genuine decode failure is reported as one', () => {
    it('calls it a decode failure only when the exact bytes came back', async () => {
        const c = await classifyMediaFailure(element(4, 'DEMUXER_ERROR_COULD_NOT_OPEN'), FILE, probeReturning({}));
        expect(c.kind).toBe('decode');
        expect(c.downloadHelps).toBe(true);
        expect(c.headline).toMatch(/cannot decode/);
        // The evidence must state that the transport was verified, not assumed.
        expect(c.detail).toMatch(/Transport verified/);
        expect(c.detail).toMatch(/16 bytes/);
    });

    it('reports MEDIA_ERR_DECODE as a decode failure when bytes arrive', async () => {
        const c = await classifyMediaFailure(element(3), FILE, probeReturning({}));
        expect(c.kind).toBe('decode');
        expect(c.downloadHelps).toBe(true);
    });

    it('treats a player abort as an abort, not a failure', async () => {
        const c = await classifyMediaFailure(element(1), FILE, probeReturning({}));
        expect(c.kind).toBe('aborted');
        expect(c.downloadHelps).toBe(false);
        expect(c.headline).toMatch(/cancelled/);
    });
});

describe('the evidence is always in the detail', () => {
    it('records the element state and the probe timing', async () => {
        const c = await classifyMediaFailure(element(4), FILE, probeReturning({}));
        expect(c.detail).toMatch(/MEDIA_ERR_SRC_NOT_SUPPORTED/);
        expect(c.detail).toMatch(/networkState 3/);
        expect(c.detail).toMatch(/nothing buffered/);
        expect(c.detail).toMatch(/ms/);
    });

    it('always returns the probe, so a transcript can show what was asked', async () => {
        const c = await classifyMediaFailure(element(4), FILE, probeReturning({}));
        expect(c.probe.expectedBytes).toBe(16);
        expect(c.probe.contentRange).toBe('bytes 0-15/1000');
    });
});
