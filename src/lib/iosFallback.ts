import type { IndexEntry } from '@/index/index';
import type { FailureKind } from '@/lib/mediaFailure';

/**
 * The iOS Safari fallback (R7).
 *
 * WHY: on iOS every browser is WebKit, and WebKit routes media-ELEMENT requests
 * around the Service Worker in several versions. The <video>/<audio> element asks
 * for /hcloud-stream/..., the request never reaches our SW, it hits the static
 * host, gets a 404, and the element reports SRC_NOT_SUPPORTED — which looks exactly
 * like "this video won't play" even though the bridge is fine. A plain fetch() of
 * the same URL DOES go through the SW, so the bytes are reachable; only the media
 * element's own request is not.
 *
 * THE FALLBACK, shipped explicitly rather than left silent (R7's rule):
 *   1. "Play from memory" — fetch() the whole file through the SW into a Blob and
 *      hand the element a blob: URL. A blob: URL is same-origin and makes no network
 *      request, so it plays everywhere, iOS included. Size-capped, because the
 *      whole point is that the file must fit in memory.
 *   2. "Download instead" — a navigation/fetch, which the SW DOES intercept on iOS,
 *      so it works. Already offered by the failure card when downloadHelps.
 *
 * This module is the decision layer and is unit-tested; the page only renders it.
 */

/**
 * Cap for the in-memory play fallback. 256 MiB is comfortably inside what a phone
 * tab can hold without being killed, and covers the files people actually try to
 * preview (clips, songs, photos-as-video). Bigger files get download only —
 * offering "play from memory" on a 3 GB file would trade a silent failure for an
 * out-of-memory crash.
 */
export const MEMORY_PLAY_MAX_BYTES = 256 * 1024 * 1024;

/**
 * Is this browser an iOS WebKit browser? On iOS ALL browsers (Safari, Chrome,
 * Firefox, Edge) are WebKit under the hood and share the media-bypass behaviour,
 * so the platform check is the honest one — sniffing for "Safari" alone would miss
 * CriOS/FxiOS and lie to those users.
 */
export function isIOSWebKit(navigatorLike: Navigator = navigator): boolean {
    const ua = navigatorLike.userAgent;
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    // iPadOS 13+ reports as "Macintosh" with touch points; catch that too.
    return (
        navigatorLike.platform === 'MacIntel' &&
        (navigatorLike as Navigator & { maxTouchPoints: number }).maxTouchPoints > 1
    );
}

export type MemoryPlayPlan =
    | { kind: 'memory'; reason: string }
    | { kind: 'download-only'; reason: string }
    | { kind: 'none'; reason: string };

/**
 * Should the failure card offer "play from memory" for this entry?
 *
 * Offered when a media file within the memory cap failed to play AND the failure
 * is plausibly the element's own request, not the codec:
 *   • any transport failure (no-response / error-status / empty-body) — the
 *     element never got bytes, a blob URL makes no request at all;
 *   • a DECODE failure on iOS WebKit — there the probe (a fetch, which DOES reach
 *     the bridge) succeeded while the element's request bypassed it, so "decode"
 *     is a misclassification of the media bypass, and a blob: URL sidesteps it.
 *     On other browsers a real decode failure means the bytes were delivered and
 *     refused; a blob of the same bytes would be refused too, so it is NOT offered.
 */
export function memoryPlayPlan(
    entry: Pick<IndexEntry, 'kind' | 'size' | 'name'>,
    failureKind: FailureKind,
    mediaKind: 'video' | 'audio' | null,
    onIOS: boolean
): MemoryPlayPlan {
    if (mediaKind === null) {
        return { kind: 'none', reason: 'not a media file' };
    }
    if (failureKind === 'aborted') {
        return { kind: 'none', reason: 'the player cancelled the request (a seek), not a failure' };
    }
    if (failureKind === 'decode' && !onIOS) {
        return {
            kind: 'none',
            reason: 'bytes were delivered and refused; a blob of the same bytes would be refused too',
        };
    }
    if (entry.size > MEMORY_PLAY_MAX_BYTES) {
        return {
            kind: 'download-only',
            reason: `file is ${entry.size} bytes, over the ${MEMORY_PLAY_MAX_BYTES}-byte in-memory cap; download works because a download request does reach the bridge on iOS`,
        };
    }
    return {
        kind: 'memory',
        reason: 'fetch through the bridge into a Blob, then play the blob: URL — no media-element request, so iOS WebKit cannot bypass the bridge',
    };
}
