import { Capacitor } from '@capacitor/core';

/**
 * Native share sheet (Phase 2, Track A).
 *
 * The same-account share link a file already mints (shareView.ts) can be
 * handed to Android's share sheet instead of the clipboard — the one
 * genuinely native answer to "why not just use Chrome?" for sharing. The
 * sheet is shell-only and best-effort:
 *
 *   - On the web, or when the plugin is missing, the call reports
 *     'unavailable' WITHOUT importing `@capacitor/share`, so the caller
 *     falls back to the existing copy-link behaviour and the web bundle
 *     never downloads the plugin chunk.
 *   - A sheet the user dismisses reports 'cancelled' — the caller must
 *     NOT fall back to copying the link after a deliberate dismissal.
 *   - Any other failure (no activity to handle the intent, a broken
 *     plugin) reports 'unavailable', so the link still reaches the
 *     clipboard instead of dying silently.
 *
 * The dynamic import keeps the plugin out of the web build entirely; the
 * module is only ever imported from a native-gated call site.
 */

export interface NativeShareInput {
    /** The file name — the sheet's title. */
    title: string;
    /** Short context line; the URL itself is the share. */
    text?: string;
    /** The full share link. */
    url: string;
}

export type NativeShareResult = 'shared' | 'cancelled' | 'unavailable';

export function isNativeShareAvailable(): boolean {
    return Capacitor.isNativePlatform();
}

function isCancelled(err: unknown): boolean {
    const message =
        err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    return /cancel/i.test(message);
}

export async function shareLinkViaNative(input: NativeShareInput): Promise<NativeShareResult> {
    if (!Capacitor.isNativePlatform()) return 'unavailable';
    try {
        const { Share } = await import('@capacitor/share');
        await Share.share({ title: input.title, text: input.text, url: input.url });
        return 'shared';
    } catch (err) {
        return isCancelled(err) ? 'cancelled' : 'unavailable';
    }
}
