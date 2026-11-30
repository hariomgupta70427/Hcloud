/**
 * Image-viewer zoom math — pure, unit-tested, shared by ZoomableImage
 * (ViewerOverlay.tsx). Kept out of the component file so the component file
 * only exports components (react-refresh) and the math stays testable
 * without rendering anything.
 */

/** Zoom step: each press multiplies (or divides) the scale by this much. */
export const ZOOM_STEP = 1.25;
/** Hard ceiling, so a runaway + key cannot blow the image up forever. */
export const ZOOM_MAX = 8;

export function roundScale(s: number): number {
    return Math.round(s * 100) / 100;
}

/** Wheel step: one mouse notch (deltaY ≈ -100px) scales ~1.22x; a trackpad's
 * small deltas scale smoothly instead of jumping a fixed step per event. */
const WHEEL_ZOOM_RATE = 0.002;
/** A line-mode wheel delta (Firefox, deltaMode 1) is ~33px of pixels. */
const WHEEL_LINE_PX = 33;

export interface WheelZoomInput {
    scale: number;
    pan: { x: number; y: number };
    /** Cursor position, client coords. */
    cursor: { x: number; y: number };
    /** Image element centre, client coords (its bounding-rect centre). */
    imgCenter: { x: number; y: number };
    /** Wheel deltaY: negative = up/away = zoom in. */
    deltaY: number;
    /** Wheel deltaMode: 0 = pixels, 1 = lines. */
    deltaMode?: number;
}

export interface PinchZoomInput {
    scale: number;
    pan: { x: number; y: number };
    /** The two pointers' positions when the gesture started. */
    start: [{ x: number; y: number }, { x: number; y: number }];
    /** The two pointers' positions now. */
    current: [{ x: number; y: number }, { x: number; y: number }];
    /** Image element centre, client coords (its bounding-rect centre). */
    imgCenter: { x: number; y: number };
}

export interface PinchZoomResult {
    scale: number;
    pan: { x: number; y: number };
}

/** The wheel step returns the same shape as the pinch step (scale + pan). */
export type WheelZoomResult = PinchZoomResult;

/**
 * The touch-pinch step (v1.2.2, issue 4): the viewer had wheel zoom only,
 * and a phone has no wheel. The scale follows the fingers' distance ratio;
 * the image point under the fingers' midpoint stays under it — the same
 * fixed-point rule wheelZoom uses for the cursor, with the midpoint as the
 * cursor. A pure translation (both fingers moving together, distance
 * unchanged) pans one-to-one at the same scale. Clamped to [1, ZOOM_MAX];
 * pinching back to fit resets the pan. Pan clamping to the stage is the
 * component's job (it needs layout sizes), as with the wheel.
 */
export function pinchZoom(input: PinchZoomInput): PinchZoomResult {
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
        Math.hypot(b.x - a.x, b.y - a.y);
    const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
    });
    const d0 = dist(input.start[0], input.start[1]);
    const d1 = dist(input.current[0], input.current[1]);
    // Both fingers on the same point: no distance to ratio against.
    if (d0 <= 0 || d1 <= 0) return { scale: input.scale, pan: input.pan };
    const next = roundScale(Math.min(ZOOM_MAX, Math.max(1, input.scale * (d1 / d0))));
    if (next <= 1) return { scale: 1, pan: { x: 0, y: 0 } };
    const m0 = mid(input.start[0], input.start[1]);
    const m1 = mid(input.current[0], input.current[1]);
    const c0x = m0.x - input.imgCenter.x;
    const c0y = m0.y - input.imgCenter.y;
    const c1x = m1.x - input.imgCenter.x;
    const c1y = m1.y - input.imgCenter.y;
    const ratio = next / input.scale;
    const round2 = (n: number) => Math.round(n * 100) / 100;
    return {
        scale: next,
        pan: { x: round2(c1x - (c0x - input.pan.x) * ratio), y: round2(c1y - (c0y - input.pan.y) * ratio) },
    };
}

/**
 * The wheel-zoom step: exponential in deltaY (one notch ≈ 1.22x, trackpad
 * deltas smooth), zooming toward the cursor — the image point under the
 * cursor stays under it — clamped to [1, ZOOM_MAX], and zooming back to fit
 * resets the pan (the same reset the - key gives). Pan clamping to the stage
 * is the component's job (it needs layout sizes).
 */
export function wheelZoom(input: WheelZoomInput): WheelZoomResult {
    const deltaPx = input.deltaY * (input.deltaMode === 1 ? WHEEL_LINE_PX : 1);
    const factor = Math.exp(-deltaPx * WHEEL_ZOOM_RATE);
    const next = roundScale(Math.min(ZOOM_MAX, Math.max(1, input.scale * factor)));
    if (next <= 1) return { scale: 1, pan: { x: 0, y: 0 } };
    // c = cursor relative to the image centre; the image point under the
    // cursor is q = (c - pan) / scale; holding it fixed at the new scale
    // gives pan' = c - q * next.
    const cx = input.cursor.x - input.imgCenter.x;
    const cy = input.cursor.y - input.imgCenter.y;
    const ratio = next / input.scale;
    const round2 = (n: number) => Math.round(n * 100) / 100;
    return {
        scale: next,
        pan: { x: round2(cx - (cx - input.pan.x) * ratio), y: round2(cy - (cy - input.pan.y) * ratio) },
    };
}
