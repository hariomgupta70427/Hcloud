/**
 * Pure decisions for the HCloud media player (MediaPlayer.tsx).
 *
 * Everything that can be decided without a DOM element lives here, so the player's
 * behaviour is pinned by unit tests exactly like filesView.ts pins the drive's.
 * The component is a thin shell over these functions.
 */

/** Controls fade out after this much idle while playing. */
export const CONTROLS_IDLE_MS = 2600;

/** The skip buttons jump this far. */
export const SKIP_SECONDS = 10;

/** Arrow keys seek this far. */
export const ARROW_SEEK_SECONDS = 5;

/** Playback-rate button cycles through these, wrapping. */
export const RATE_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, v));
}

/**
 * Format a media time. NaN, Infinity and negatives all read as 0:00 -- a player showing
 * "NaN:NaN" is the kind of thing that makes users distrust the whole app.
 * Hours appear only when they exist: 3661 -> "1:01:01", 65 -> "1:05".
 */
export function fmtTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const ss = String(s).padStart(2, '0');
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
    return `${m}:${ss}`;
}

/**
 * Where a skip lands: clamped into [0, duration]. A not-yet-loaded duration (NaN)
 * means "no ceiling known", so only the floor applies -- skipping past the end is
 * impossible once metadata arrives, and before that the element clamps anyway.
 */
export function skipTarget(current: number, delta: number, duration: number): number {
    const base = Number.isFinite(current) ? current : 0;
    const top = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
    return clamp(base + delta, 0, top);
}

/** part/whole as 0..100. A zero or invalid whole is 0, never NaN. */
export function pctOf(part: number, whole: number): number {
    if (!Number.isFinite(whole) || whole <= 0 || !Number.isFinite(part) || part <= 0) return 0;
    return clamp((part / whole) * 100, 0, 100);
}

/** Minimal structural type of TimeRanges, so tests need no DOM. */
export interface TimeRangesLike {
    length: number;
    end(index: number): number;
}

/**
 * The buffered end that matters: the end of the range containing currentTime (what
 * playback can reach without stalling), falling back to the last buffered end, else 0.
 */
export function bufferedEnd(buffered: TimeRangesLike | null, currentTime: number, duration: number): number {
    if (!buffered || buffered.length === 0) return 0;
    for (let i = 0; i < buffered.length; i++) {
        // start(i) is not in the structural type; the range containing currentTime is
        // found by: end(i) >= currentTime and (i === 0 or end(i-1) < currentTime).
        if (buffered.end(i) >= currentTime && (i === 0 || buffered.end(i - 1) < currentTime)) {
            return buffered.end(i);
        }
    }
    return buffered.end(buffered.length - 1);
}

/** Next rate in the cycle; a rate off the ladder snaps to the nearest step above it. */
export function nextRate(current: number): number {
    const cur = Number.isFinite(current) && current > 0 ? current : 1;
    const idx = RATE_STEPS.findIndex((r) => Math.abs(r - cur) < 1e-9);
    if (idx === -1) {
        const above = RATE_STEPS.find((r) => r > cur);
        return above ?? RATE_STEPS[0];
    }
    return RATE_STEPS[(idx + 1) % RATE_STEPS.length];
}

/** Click/drag position on the seek bar as 0..1 from pixel coordinates. */
export function hitPct(clientX: number, rectLeft: number, rectWidth: number): number {
    if (!Number.isFinite(rectWidth) || rectWidth <= 0) return 0;
    return clamp((clientX - rectLeft) / rectWidth, 0, 1);
}

/**
 * Whether the control overlay should be hidden right now. Hidden only while playing
 * and not hovered and idle long enough -- a paused video always keeps its controls,
 * because a paused frame with no visible way to resume is a trap.
 */
export function shouldHideControls(idleMs: number, hovering: boolean, paused: boolean): boolean {
    if (paused || hovering) return false;
    return idleMs >= CONTROLS_IDLE_MS;
}

/** Volume icon bucket, so the mute button shows state at a glance. */
export function volumeIcon(volume: number, muted: boolean): 'muted' | 'low' | 'high' {
    if (muted || volume <= 0) return 'muted';
    return volume < 0.5 ? 'low' : 'high';
}

/** Label for the rate button, e.g. 1 -> "1x", 1.25 -> "1.25x". */
export function rateLabel(rate: number): string {
    return `${Number.isFinite(rate) ? rate : 1}x`;
}
