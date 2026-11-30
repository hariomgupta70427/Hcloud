import { describe, it, expect } from 'vitest';

import { pinchZoom, ZOOM_MAX } from '@/lib/zoomMath';

/**
 * Touch pinch-to-zoom (v1.2.2, issue 4).
 *
 * The viewer had wheel zoom only; on a phone there is no wheel, so an image
 * (and a PDF page) could not be zoomed at all. The gesture is two pointers:
 * the scale follows the distance ratio, and the point under the fingers'
 * midpoint stays under it — the same fixed-point rule wheelZoom uses for
 * the cursor. Clamped to [1, ZOOM_MAX]; pinching back to fit resets the pan.
 */

const CENTER = { x: 200, y: 300 };

describe('pinchZoom', () => {
    it('spreading the fingers apart zooms in by the distance ratio', () => {
        const result = pinchZoom({
            scale: 1,
            pan: { x: 0, y: 0 },
            start: [
                { x: 150, y: 300 },
                { x: 250, y: 300 },
            ],
            current: [
                { x: 100, y: 300 },
                { x: 300, y: 300 },
            ],
            imgCenter: CENTER,
        });
        expect(result.scale).toBe(2);
        expect(result.pan).toEqual({ x: 0, y: 0 });
    });

    it('pinching together zooms out, and reaching fit resets the pan', () => {
        const result = pinchZoom({
            scale: 2,
            pan: { x: 40, y: -20 },
            start: [
                { x: 100, y: 300 },
                { x: 300, y: 300 },
            ],
            current: [
                { x: 150, y: 300 },
                { x: 250, y: 300 },
            ],
            imgCenter: CENTER,
        });
        expect(result.scale).toBe(1);
        expect(result.pan).toEqual({ x: 0, y: 0 });
    });

    it('the point under the fingers midpoint stays under it while zooming', () => {
        // Fingers start 100px apart centred on (200, 300) and spread to
        // 200px apart while their midpoint slides 50px right. The image
        // point that was under the midpoint must stay under the new one.
        const result = pinchZoom({
            scale: 1,
            pan: { x: 0, y: 0 },
            start: [
                { x: 150, y: 300 },
                { x: 250, y: 300 },
            ],
            current: [
                { x: 200, y: 300 },
                { x: 400, y: 300 },
            ],
            imgCenter: CENTER,
        });
        expect(result.scale).toBe(2);
        // midpoint moved from (200,300) to (300,300): c0 = (0,0), c1 = (100,0),
        // q = (0,0)/1, pan' = c1 - q*2 = (100, 0).
        expect(result.pan).toEqual({ x: 100, y: 0 });
    });

    it('clamps at the zoom ceiling instead of following the fingers past it', () => {
        const result = pinchZoom({
            scale: 4,
            pan: { x: 0, y: 0 },
            start: [
                { x: 150, y: 300 },
                { x: 250, y: 300 },
            ],
            current: [
                { x: 0, y: 300 },
                { x: 400, y: 300 },
            ],
            imgCenter: CENTER,
        });
        expect(result.scale).toBe(ZOOM_MAX);
    });

    it('does nothing when the two start points coincide (zero distance)', () => {
        const result = pinchZoom({
            scale: 2,
            pan: { x: 10, y: 5 },
            start: [
                { x: 200, y: 300 },
                { x: 200, y: 300 },
            ],
            current: [
                { x: 150, y: 300 },
                { x: 250, y: 300 },
            ],
            imgCenter: CENTER,
        });
        expect(result).toEqual({ scale: 2, pan: { x: 10, y: 5 } });
    });

    it('a pure translation of both fingers together does not change the scale', () => {
        const result = pinchZoom({
            scale: 2,
            pan: { x: 0, y: 0 },
            start: [
                { x: 150, y: 300 },
                { x: 250, y: 300 },
            ],
            current: [
                { x: 170, y: 320 },
                { x: 270, y: 320 },
            ],
            imgCenter: CENTER,
        });
        expect(result.scale).toBe(2);
        // Both fingers moved (+20, +20): the midpoint moved the same, so
        // the pan follows it one-to-one at the same scale.
        expect(result.pan).toEqual({ x: 20, y: 20 });
    });
});
