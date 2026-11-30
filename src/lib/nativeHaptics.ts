import { Capacitor } from '@capacitor/core';

/**
 * Haptics (Phase 2, Track A) — the one haptics system. There is no second
 * one: every buzz in the app goes through these three functions.
 *
 *   - `hapticSuccess` — an upload finished (notification SUCCESS).
 *   - `hapticConfirm` — the user confirmed a destructive action, move to
 *     Trash (impact MEDIUM).
 *   - `hapticSelection` — the user switched a bottom-tab (impact LIGHT).
 *     A tab switch is a small, light UI element; a MEDIUM buzz on every
 *     tap would feel like a confirmation, not a selection.
 *
 * All three are decoration, never load-bearing: on the web they are no-ops
 * that never import `@capacitor/haptics`, and a plugin failure never
 * rejects into the action that triggered it. The dynamic import keeps the
 * plugin out of the web build entirely; the module is only ever imported
 * from a call site that already knows it is running an action.
 */

export function isNativeHapticsAvailable(): boolean {
    return Capacitor.isNativePlatform();
}

export async function hapticSuccess(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const { Haptics, NotificationType } = await import('@capacitor/haptics');
        await Haptics.notification({ type: NotificationType.Success });
    } catch {
        /* a missing vibrator must never fail the upload that just finished */
    }
}

export async function hapticConfirm(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
        await Haptics.impact({ style: ImpactStyle.Medium });
    } catch {
        /* a missing vibrator must never block the trash the user confirmed */
    }
}

export async function hapticSelection(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
        await Haptics.impact({ style: ImpactStyle.Light });
    } catch {
        /* a missing vibrator must never block a tab switch */
    }
}
