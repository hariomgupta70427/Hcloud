import { describe, expect, it } from 'vitest';
import { pickWorkerMode, workerModeBlocker } from '@/lib/workerSupport';

/**
 * The transport choice is a safety decision, not a preference: two live clients on
 * one auth key mean two writers on one session. These cases pin the rule.
 */
describe('pickWorkerMode', () => {
    it('prefers a SharedWorker whenever the platform has one', () => {
        expect(pickWorkerMode({ hasSharedWorker: true, hasWorker: true, singleWindow: false })).toBe('shared');
        expect(pickWorkerMode({ hasSharedWorker: true, hasWorker: true, singleWindow: true })).toBe('shared');
    });

    it('uses a dedicated worker only in a single-window native shell', () => {
        expect(pickWorkerMode({ hasSharedWorker: false, hasWorker: true, singleWindow: true })).toBe('dedicated');
    });

    it('refuses a tabbed browser without SharedWorker, where a second tab would be a second client', () => {
        expect(pickWorkerMode({ hasSharedWorker: false, hasWorker: true, singleWindow: false })).toBe('unsupported');
    });

    it('refuses when there is no worker of any kind', () => {
        expect(pickWorkerMode({ hasSharedWorker: false, hasWorker: false, singleWindow: true })).toBe('unsupported');
        expect(pickWorkerMode({ hasSharedWorker: false, hasWorker: false, singleWindow: false })).toBe('unsupported');
    });
});

describe('workerModeBlocker', () => {
    it('explains only the unsupported case', () => {
        expect(workerModeBlocker('shared')).toBeNull();
        expect(workerModeBlocker('dedicated')).toBeNull();
        const text = workerModeBlocker('unsupported');
        expect(text).toBeTruthy();
        // Honest and actionable: names the real cause and the real fix, and never
        // promises a fallback that does not exist for tabbed browsers.
        expect(text).toContain('SharedWorker');
        expect(text).toContain('WebView');
    });
});
