// ROUND 5 (29 Nov 2026) — the rendered-geometry pin for bug 1.
//
// The old projectedDoorwayWidth passed its unit test (≥0.8 at p=0.92)
// while the browser showed the amber interior at ~1180px (0.61). The
// helper projected doorway CORNERS that are off-screen vertically at
// close range, so its number was a projection of points the viewer
// never sees. This test measures the ACTUAL rendered geometry with
// three.js itself (real PerspectiveCamera + real group transform —
// no mock): the interior disc as seen through the doorway opening,
// the file stack's on-screen width, and agreement with the pure
// helper projectedInteriorWidth. If the helper and three.js disagree,
// the helper is wrong, not the render.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    CAMERA_FOV_DEG,
    CAMERA_START_Z,
    DOORWAY_HALF_WIDTH,
    DOORWAY_TOP,
    DOORWAY_Z,
    INTERIOR_DISC_RADIUS,
    projectedInteriorWidth,
    vaultRitualState,
} from '@/components/landing/vaultRitual';
import {
    STACK_SLAB_INK_WIDTH,
    STACK_SLAB_STONE_WIDTH,
    vaultFrameOffsetX,
} from '@/components/landing/VaultScene';

const W = 1919;
const H = 998;

interface Projector {
    /** Project a group-space point to screen px, or null if behind the camera. */
    toScreen(local: [number, number, number]): { x: number; y: number } | null;
    /** Camera position in group space (for the opening visibility check). */
    camLocal: THREE.Vector3;
}

function makeProjector(p: number, aspect: number): Projector {
    const s = vaultRitualState(p);
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, aspect, 0.1, 100);
    camera.position.set(0, s.cameraY, CAMERA_START_Z - s.dolly);
    camera.lookAt(0, s.lookY, 0);
    camera.updateMatrixWorld();
    const group = new THREE.Group();
    group.position.x = vaultFrameOffsetX(p, aspect);
    group.rotation.y = s.turn;
    group.scale.setScalar(s.scale);
    group.updateMatrixWorld();
    const view = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, group.matrixWorld);
    // Camera in group space: invert the group transform on the camera.
    const camWorld = new THREE.Vector3(0, s.cameraY, CAMERA_START_Z - s.dolly);
    const camLocal = camWorld
        .clone()
        .sub(new THREE.Vector3(group.position.x, 0, 0))
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), -s.turn)
        .divideScalar(s.scale);
    return {
        camLocal,
        toScreen(local) {
            const v = new THREE.Vector4(local[0], local[1], local[2], 1).applyMatrix4(view);
            if (v.w <= 0) return null;
            const proj = new THREE.Vector4(v.x, v.y, v.z, v.w).applyMatrix4(camera.projectionMatrix);
            if (proj.w <= 0) return null;
            return {
                x: ((proj.x / proj.w + 1) / 2) * W,
                y: ((1 - proj.y / proj.w) / 2) * H,
            };
        },
    };
}

/**
 * Is a disc point (group space) visible through the doorway opening?
 * The opening is the window at z = DOORWAY_Z spanning x ±1.9,
 * y 0..DOORWAY_TOP. A disc point is visible iff the ray from the
 * camera to it crosses the frame plane inside that window.
 */
function visibleThroughOpening(proj: Projector, point: [number, number, number]): boolean {
    const cam = proj.camLocal;
    const dz = point[2] - cam.z;
    if (Math.abs(dz) < 1e-9) return false;
    const t = (DOORWAY_Z - cam.z) / dz;
    if (t < 0 || t > 1) return false;
    const cx = cam.x + t * (point[0] - cam.x);
    const cy = cam.y + t * (point[1] - cam.y);
    return Math.abs(cx) <= DOORWAY_HALF_WIDTH && cy >= 0 && cy <= DOORWAY_TOP;
}

/** Visible interior (disc) width as a fraction of the viewport width, via three.js. */
function renderedInteriorWidth(p: number, aspect: number): number {
    const proj = makeProjector(p, aspect);
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        const local: [number, number, number] = [
            INTERIOR_DISC_RADIUS * Math.cos(a),
            1.8 + INTERIOR_DISC_RADIUS * Math.sin(a),
            -1.55,
        ];
        if (!visibleThroughOpening(proj, local)) continue;
        const s = proj.toScreen(local);
        if (!s || s.y < 0 || s.y > H) continue;
        // Clip x to the viewport: a rim point projecting off-screen
        // horizontally is not visible — counting it would report a
        // width wider than the screen (the probe returned 1.458 at
        // aspect 1.2, p=0.92 while the helper, correctly clipped,
        // returned 1.000). The visible width is at most the viewport.
        const x = Math.min(W, Math.max(0, s.x));
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
    }
    if (!Number.isFinite(minX)) return 0;
    return (maxX - minX) / W;
}

/** Projected width of the file stack (slabs + tall file + folder) as a viewport fraction. */
function renderedStackWidth(p: number, aspect: number): number {
    const proj = makeProjector(p, aspect);
    // Boxes from VaultScene (centre, size, rotY): stone slab, ink slab,
    // tall file, folder. Corners sampled; rotation.y applied.
    // ROUND 5 (29 Nov 2026) — the stack moved deeper (z −1.0 → −1.15)
    // in the scene so it stays readable at the end of the capped dolly;
    // the probe must use the same depth, or it projects a stack closer
    // to the camera (bigger) than the real one.
    const boxes: Array<{ c: [number, number, number]; s: [number, number, number]; rotY: number }> = [
        { c: [0, 0.3, -1.15], s: [STACK_SLAB_STONE_WIDTH, 0.4, 0.9], rotY: -0.07 },
        { c: [0, 0.7, -1.15], s: [STACK_SLAB_INK_WIDTH, 0.4, 0.9], rotY: 0.06 },
        { c: [-0.45, 0.9, -1.15], s: [0.7, 1.5, 0.06], rotY: 0.1 },
        { c: [0.35, 0.75, -1.15], s: [0.9, 1.2, 0.12], rotY: -0.12 },
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    for (const b of boxes) {
        const cos = Math.cos(b.rotY);
        const sin = Math.sin(b.rotY);
        for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    const lx = (sx * b.s[0]) / 2;
                    const ly = (sy * b.s[1]) / 2;
                    const lz = (sz * b.s[2]) / 2;
                    const local: [number, number, number] = [
                        b.c[0] + lx * cos + lz * sin,
                        b.c[1] + ly,
                        b.c[2] - lx * sin + lz * cos,
                    ];
                    const scr = proj.toScreen(local);
                    if (!scr || scr.y < 0 || scr.y > H) continue;
                    minX = Math.min(minX, scr.x);
                    maxX = Math.max(maxX, scr.x);
                }
            }
        }
    }
    if (!Number.isFinite(minX)) return 0;
    return (maxX - minX) / W;
}

describe('hero rendered geometry (three.js): the doorway must genuinely fill the viewport', () => {
    it('the visible interior spans ≥0.78 of the viewport at 04/inside (p=0.92), on desktop aspects', () => {
        for (const aspect of [1.2, 1.6, 1.92]) {
            const w = renderedInteriorWidth(0.92, aspect);
            expect(w, `aspect ${aspect}: rendered interior width ${w.toFixed(3)}`).toBeGreaterThanOrEqual(0.78);
        }
    });

    it('the visible interior grows monotonically through the inside phase', () => {
        for (const aspect of [1.6, 1.92]) {
            let prev = renderedInteriorWidth(0.7, aspect);
            expect(prev).toBeLessThan(1);
            for (let p = 0.74; p <= 0.92; p += 0.02) {
                const next = renderedInteriorWidth(p, aspect);
                expect(next, `aspect ${aspect} p=${p.toFixed(2)}`).toBeGreaterThanOrEqual(prev - 0.02);
                prev = next;
            }
        }
    });

    it('the pure helper agrees with the three.js render (within 0.05) — the helper must not lie again', () => {
        for (const aspect of [1.2, 1.6, 1.92]) {
            for (const p of [0.7, 0.8, 0.92]) {
                const helper = projectedInteriorWidth(p, aspect);
                const rendered = renderedInteriorWidth(p, aspect);
                expect(
                    Math.abs(helper - rendered),
                    `aspect ${aspect} p=${p}: helper ${helper.toFixed(3)} vs rendered ${rendered.toFixed(3)}`,
                ).toBeLessThanOrEqual(0.05);
            }
        }
    });

    it('the stack stays readable at 04/inside: ≤0.55 of the viewport, not a giant brown slab', () => {
        // Browser check 29 Nov ~02:41 IST, bug 6a: at 1.5–1.7 pages the
        // stack became an unreadable giant brown slab (~1130px, 0.59)
        // clipping the frame. Capped dolly + smaller slabs keep it
        // inside the doorway at a readable size.
        for (const aspect of [1.6, 1.92]) {
            const w = renderedStackWidth(0.92, aspect);
            expect(w, `aspect ${aspect}: rendered stack width ${w.toFixed(3)}`).toBeLessThanOrEqual(0.55);
        }
    });
});
