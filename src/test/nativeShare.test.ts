import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatform, share } = vi.hoisted(() => ({
    isNativePlatform: vi.fn(() => false),
    share: vi.fn(async () => ({ activityType: undefined })),
}));

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform },
}));
vi.mock('@capacitor/share', () => ({
    Share: { share },
}));

import { isNativeShareAvailable, shareLinkViaNative } from '@/lib/nativeShare';

/**
 * Track A (Phase 2) — native share sheet.
 *
 * The sheet is a shell-only path: on the web the call must report
 * 'unavailable' without ever importing the plugin, so the caller falls
 * back to the copy-link behaviour. A cancelled sheet is its own outcome —
 * the caller must NOT fall back to copying the link after the user
 * deliberately dismissed the sheet.
 */
describe('nativeShare — availability', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(false);
    });

    it('is not available on the web', () => {
        expect(isNativeShareAvailable()).toBe(false);
    });

    it('is available in the native shell', () => {
        isNativePlatform.mockReturnValue(true);
        expect(isNativeShareAvailable()).toBe(true);
    });

    it('reports unavailable on the web without touching the plugin', async () => {
        await expect(
            shareLinkViaNative({ title: 'report.pdf', url: 'https://hcloud.pages.dev/app/share#s=abc' })
        ).resolves.toBe('unavailable');
        expect(share).not.toHaveBeenCalled();
    });
});

describe('nativeShare — in the shell', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(true);
    });

    const input = {
        title: 'report.pdf',
        text: 'Shared from HCloud',
        url: 'https://hcloud.pages.dev/app/share#s=AAAAAAAAAAAAAAAAAAAAAA',
    };

    it('opens the sheet with the file name and the link, and reports shared', async () => {
        await expect(shareLinkViaNative(input)).resolves.toBe('shared');
        expect(share).toHaveBeenCalledTimes(1);
        expect(share).toHaveBeenCalledWith({
            title: 'report.pdf',
            text: 'Shared from HCloud',
            url: 'https://hcloud.pages.dev/app/share#s=AAAAAAAAAAAAAAAAAAAAAA',
        });
    });

    it('a cancelled sheet reports cancelled, never unavailable', async () => {
        share.mockRejectedValueOnce(new Error('Share canceled'));
        await expect(shareLinkViaNative(input)).resolves.toBe('cancelled');
    });

    it('a plugin failure reports unavailable so the caller can fall back to copy-link', async () => {
        share.mockRejectedValueOnce(new Error('Activity not found'));
        await expect(shareLinkViaNative(input)).resolves.toBe('unavailable');
    });
});
