import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatform, notification, impact } = vi.hoisted(() => ({
    isNativePlatform: vi.fn(() => false),
    notification: vi.fn(async () => {}),
    impact: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform },
}));
vi.mock('@capacitor/haptics', () => ({
    Haptics: { notification, impact },
    NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
    ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
}));

import { hapticConfirm, hapticSelection, hapticSuccess, isNativeHapticsAvailable } from '@/lib/nativeHaptics';

/**
 * Track A (Phase 2) — haptics on key actions.
 *
 * Haptics is decoration, never load-bearing: on the web both calls are
 * no-ops that never import the plugin, and a plugin failure never rejects
 * into the action that triggered it (upload complete, trash confirm).
 */
describe('nativeHaptics — availability', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(false);
    });

    it('is not available on the web', () => {
        expect(isNativeHapticsAvailable()).toBe(false);
    });

    it('is available in the native shell', () => {
        isNativePlatform.mockReturnValue(true);
        expect(isNativeHapticsAvailable()).toBe(true);
    });
});

describe('nativeHaptics — on the web', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(false);
    });

    it('upload-complete is a no-op that never touches the plugin', async () => {
        await expect(hapticSuccess()).resolves.toBeUndefined();
        expect(notification).not.toHaveBeenCalled();
        expect(impact).not.toHaveBeenCalled();
    });

    it('trash-confirm is a no-op that never touches the plugin', async () => {
        await expect(hapticConfirm()).resolves.toBeUndefined();
        expect(notification).not.toHaveBeenCalled();
        expect(impact).not.toHaveBeenCalled();
    });
});

describe('nativeHaptics — tab selection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(false);
    });

    it('tab selection is a no-op on the web that never touches the plugin', async () => {
        await expect(hapticSelection()).resolves.toBeUndefined();
        expect(notification).not.toHaveBeenCalled();
        expect(impact).not.toHaveBeenCalled();
    });
});

describe('nativeHaptics — in the shell', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(true);
    });

    it('tab selection fires a light impact, not a notification', async () => {
        await hapticSelection();
        expect(impact).toHaveBeenCalledTimes(1);
        expect(impact).toHaveBeenCalledWith({ style: 'LIGHT' });
        expect(notification).not.toHaveBeenCalled();
    });

    it('upload complete fires a success notification, not an impact', async () => {
        await hapticSuccess();
        expect(notification).toHaveBeenCalledTimes(1);
        expect(notification).toHaveBeenCalledWith({ type: 'SUCCESS' });
        expect(impact).not.toHaveBeenCalled();
    });

    it('trash confirm fires a medium impact, not a notification', async () => {
        await hapticConfirm();
        expect(impact).toHaveBeenCalledTimes(1);
        expect(impact).toHaveBeenCalledWith({ style: 'MEDIUM' });
        expect(notification).not.toHaveBeenCalled();
    });

    it('a plugin failure never rejects into the caller', async () => {
        notification.mockRejectedValueOnce(new Error('no vibrator'));
        impact.mockRejectedValueOnce(new Error('no vibrator'));
        await expect(hapticSuccess()).resolves.toBeUndefined();
        await expect(hapticConfirm()).resolves.toBeUndefined();
    });
});
