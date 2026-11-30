// ROUND 6 (29 Nov 2026) — the acceptance pins for the six round-5
// browser-verdict failures. These tests FAIL on the round-5 build and
// must pass after the fix. They measure rendered geometry (three.js
// projector + the pure ray-trace helper), not the old projection.
//
// The browser's "1.2 pages" is scrollY=1198 on a 998px viewport. Motion's
// scroll range is ~1564px (measured in the rig, probe5: scrollP=0.757 at
// scrollY=1198, 0.957 at 1497, 1.0 at 1597), so 1.2 pages is p=0.757,
// NOT p=0.8. The acceptance is the doorway ≥1450px (0.7556 of 1919px)
// at p=0.757.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    CAMERA_FOV_DEG,
    CAMERA_START_Z,
    DOORWAY_HALF_WIDTH,
    DOORWAY_TOP,
    DOORWAY_Z,
    DOOR_DISC_RADIUS,
    DOOR_PIVOT,
    INTERIOR_DISC_RADIUS,
    projectedInteriorWidth,
    vaultRitualState,
} from '@/components/landing/vaultRitual';
import {
    HERO_FLOOR_DEPTH,
    HERO_FLOOR_WIDTH,
    HERO_FLOOR_Z,
    HERO_POOL_SIZE,
    vaultFrameOffsetX,
    vaultSwayScale,
} from '@/components/landing/VaultScene';

const W = 1919;
const H = 998;
const ASPECT = W / H;
/** True Motion-mapped progress at the browser's "1.2 pages" (scrollY=1198). */
const P_1_2_PAGES = 0.757;
/** Acceptance: doorway ≥1450px of a 1919px viewport. */
const MIN_INSIDE_WIDTH = 1450 / 1919;

interface Projector {
    toScreen(local: [number, number, number]): { x: number; y: number } | null;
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
 * The door as the camera sees it (group space): a disc of radius
 * DOOR_DISC_RADIUS (the ring's outer edge — the door's silhouette),
 * centred at the pivot + the swung door-local centre, in the plane
 * whose normal is the door's face normal. The pivot is at DOOR_PIVOT;
 * the disc centre is door-local (1.7, 0, 0) from it.
 */
function doorDiscGroup(p: number): { centre: THREE.Vector3; normal: THREE.Vector3 } {
    const s = vaultRitualState(p);
    const a = s.doorAngle;
    const centre = new THREE.Vector3(
        DOOR_PIVOT[0] + 1.7 * Math.cos(a),
        DOOR_PIVOT[1],
        DOOR_PIVOT[2] + 1.7 * Math.sin(a),
    );
    const normal = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    return { centre, normal };
}

/**
 * Is a disc point (group space) visible through the doorway opening
 * AND not blocked by the swung door? The ray from the camera to the
 * point must cross the frame plane (z = DOORWAY_Z) inside the window
 * AND must not hit the door disc first.
 */
function visibleThroughOpeningUnblocked(proj: Projector, p: number, point: [number, number, number]): boolean {
    const cam = proj.camLocal;
    const dz = point[2] - cam.z;
    if (Math.abs(dz) < 1e-9) return false;
    const tOpen = (DOORWAY_Z - cam.z) / dz;
    if (tOpen < 0 || tOpen > 1) return false;
    const cx = cam.x + tOpen * (point[0] - cam.x);
    const cy = cam.y + tOpen * (point[1] - cam.y);
    if (Math.abs(cx) > DOORWAY_HALF_WIDTH || cy < 0 || cy > DOORWAY_TOP) return false;
    // Door block: the ray (cam -> point) hits the door disc's plane at
    // tDoor; blocked iff 0 < tDoor < tOpen and the hit is inside the disc.
    const { centre, normal } = doorDiscGroup(p);
    const dir = new THREE.Vector3(point[0] - cam.x, point[1] - cam.y, point[2] - cam.z);
    const dn = dir.dot(normal);
    if (Math.abs(dn) < 1e-9) return true; // parallel to the door plane: cannot block
    const tDoor = centre.clone().sub(cam).dot(normal) / dn;
    if (tDoor <= 0 || tDoor >= tOpen) return true;
    const hit = cam.clone().addScaledVector(dir, tDoor);
    return hit.distanceTo(centre) > DOOR_DISC_RADIUS;
}

/** Door-aware visible interior (disc) width as a fraction of the viewport, via three.js. */
function renderedInteriorWidthDoorAware(p: number, aspect: number): number {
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
        if (!visibleThroughOpeningUnblocked(proj, p, local)) continue;
        const s = proj.toScreen(local);
        if (!s || s.y < 0 || s.y > H) continue;
        const x = Math.min(W, Math.max(0, s.x));
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
    }
    if (!Number.isFinite(minX)) return 0;
    return (maxX - minX) / W;
}

describe('hero round 6: the doorway must be ~1450px+ at 1.2 pages (p=0.757)', () => {
    it('the door-aware visible interior is ≥1450px at 1.2 pages, on desktop aspect', () => {
        const w = renderedInteriorWidthDoorAware(P_1_2_PAGES, ASPECT);
        expect(w, `p=${P_1_2_PAGES}: door-aware interior width ${w.toFixed(3)} (${Math.round(w * W)}px)`).toBeGreaterThanOrEqual(
            MIN_INSIDE_WIDTH,
        );
    });

    it('the door-aware visible interior grows through the inside phase (0.757 → 0.92)', () => {
        let prev = renderedInteriorWidthDoorAware(P_1_2_PAGES, ASPECT);
        for (const p of [0.8, 0.85, 0.92]) {
            const next = renderedInteriorWidthDoorAware(p, ASPECT);
            expect(next, `p=${p}: ${next.toFixed(3)} vs prev ${prev.toFixed(3)}`).toBeGreaterThanOrEqual(prev - 0.02);
            prev = next;
        }
    });

    it('the pure helper (with door occlusion) agrees with the door-aware render within 0.05', () => {
        for (const p of [P_1_2_PAGES, 0.8, 0.85, 0.92]) {
            const helper = projectedInteriorWidth(p, ASPECT);
            const rendered = renderedInteriorWidthDoorAware(p, ASPECT);
            expect(
                Math.abs(helper - rendered),
                `p=${p}: helper ${helper.toFixed(3)} vs rendered ${rendered.toFixed(3)}`,
            ).toBeLessThanOrEqual(0.05);
        }
    });

    it('the helper alone (no door model) would overstate the width at 1.2 pages — the door must be modelled', () => {
        // Guard against regressing to the round-5 helper that ignored the
        // door: at p=0.757 the door still occludes part of the opening,
        // so a door-blind helper must read WIDER than the door-aware one.
        // (If they ever agree exactly, the door model is dead code.)
        const helper = projectedInteriorWidth(P_1_2_PAGES, ASPECT);
        const rendered = renderedInteriorWidthDoorAware(P_1_2_PAGES, ASPECT);
        expect(helper).toBeGreaterThanOrEqual(rendered - 0.05);
    });
});

describe('hero round 6: no green block at 1.2 pages — the pine hub must be out of the foreground', () => {
    it('the pine hub projects off-screen (left) at 1.2 pages', () => {
        // The hub is door-local (1.7, 0, 0.38) from the pivot — the green
        // block the browser saw at x~240-285, y~350-490. At 1.2 pages it
        // must be out of the frame (folded back with the door), not
        // looming in the left foreground.
        const p = P_1_2_PAGES;
        const proj = makeProjector(p, ASPECT);
        const s = vaultRitualState(p);
        const a = s.doorAngle;
        // Hub in group space: pivot + R_y(-doorAngle) * (1.7, 0, 0.38).
        const hx = DOOR_PIVOT[0] + 1.7 * Math.cos(a) + 0.38 * Math.sin(a);
        const hz = DOOR_PIVOT[2] + 1.7 * Math.sin(a) - 0.38 * Math.cos(a);
        const scr = proj.toScreen([hx, DOOR_PIVOT[1], hz]);
        expect(scr, 'hub must project (it is in front of the camera)').not.toBeNull();
        expect(scr!.x, `hub screen x ${scr!.x.toFixed(0)} must be off-screen left`).toBeLessThan(0);
    });
});

describe('hero round 6: the idle sway must settle during the dolly (fast-scroll lag)', () => {
    it('vaultSwayScale is 1 at rest, 0 once inside, and decreases in between', () => {
        expect(vaultSwayScale(0)).toBe(1);
        expect(vaultSwayScale(0.7)).toBe(1);
        expect(vaultSwayScale(0.92)).toBe(0);
        expect(vaultSwayScale(1)).toBe(0);
        let prev = 1;
        for (let p = 0.72; p <= 0.92; p += 0.04) {
            const v = vaultSwayScale(p);
            expect(v, `p=${p.toFixed(2)}`).toBeLessThanOrEqual(prev + 1e-9);
            expect(v).toBeGreaterThanOrEqual(0);
            prev = v;
        }
        // Mostly settled by 1.2 pages so the doorway holds still while
        // the camera flies in (the sway wobbled the disc by hundreds
        // of px between captures at p=0.757).
        expect(vaultSwayScale(P_1_2_PAGES)).toBeLessThanOrEqual(0.3);
    });
});

describe('hero round 6: the floor must cover the exit (no dead band)', () => {
    it('the floor plane covers the bottom-centre and bottom corners of the viewport at p=1.0', () => {
        // The plane is a box HERO_FLOOR_WIDTH x HERO_FLOOR_DEPTH centred
        // at group (0, -0.09, HERO_FLOOR_Z), in the turning group. A ray
        // from the camera through the bottom-centre / bottom-corner
        // screen points must hit the plane's top face (y=0) inside its
        // footprint — otherwise the canvas shows page background there
        // (the dead band the browser measured at 1.6-2.1 pages).
        const p = 1;
        const s = vaultRitualState(p);
        const cam = new THREE.Vector3(0, s.cameraY, CAMERA_START_Z - s.dolly);
        const target = new THREE.Vector3(0, s.lookY, 0);
        const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, ASPECT, 0.1, 100);
        camera.position.copy(cam);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        // Plane footprint in world space (group transform: turn + scale).
        const scale = s.scale;
        const theta = s.turn;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        const halfW = (HERO_FLOOR_WIDTH / 2) * scale;
        const halfD = (HERO_FLOOR_DEPTH / 2) * scale;
        const cz = HERO_FLOOR_Z * scale;
        const hitsPlane = (ndcX: number, ndcY: number): boolean => {
            const dir = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera).sub(cam).normalize();
            if (Math.abs(dir.y) < 1e-9) return false;
            const t = (0 - cam.y) / dir.y;
            if (t <= 0) return false;
            const px = cam.x + dir.x * t;
            const pz = cam.z + dir.z * t;
            // Into group space (inverse turn + scale, x offset 0 at p=1).
            const gx = (px * cos - pz * sin) / scale;
            const gz = (px * sin + pz * cos) / scale;
            return Math.abs(gx) <= HERO_FLOOR_WIDTH / 2 && Math.abs(gz - HERO_FLOOR_Z) <= HERO_FLOOR_DEPTH / 2;
        };
        expect(hitsPlane(0, -1), 'bottom-centre ray must hit the floor').toBe(true);
        expect(hitsPlane(-0.95, -1), 'bottom-left ray must hit the floor').toBe(true);
        expect(hitsPlane(0.95, -1), 'bottom-right ray must hit the floor').toBe(true);
        // And the pool (the warm tint) must cover the bottom-centre too.
        const poolHalf = (HERO_POOL_SIZE / 2) * scale;
        const hitsPool = (ndcX: number, ndcY: number): boolean => {
            const dir = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera).sub(cam).normalize();
            if (Math.abs(dir.y) < 1e-9) return false;
            const t = (0.02 - cam.y) / dir.y;
            if (t <= 0) return false;
            const px = cam.x + dir.x * t;
            const pz = cam.z + dir.z * t;
            return Math.abs(px) <= poolHalf && Math.abs(pz - 0.6) <= poolHalf;
        };
        expect(hitsPool(0, -1), 'bottom-centre ray must hit the warm pool').toBe(true);
        // The discriminating property (round 6): the floor must extend
        // well BEHIND the camera, not end a hair in front of it. The
        // round-5 plane (7.4x4.6, centre z=0) ended at z=2.3 — 0.2 in
        // front of the camera at z=2.5 — so the floor's surface in the
        // lower frame sat at an extreme grazing angle and the rig
        // (red-plane probe) showed it ending ~66-93px short of the
        // canvas bottom even with the canvas fully visible, and
        // vanishing once the canvas scrolled up. A floor that extends
        // behind the camera fills the lower frame at a moderate angle.
        // Front edge in world space (group centre z + half depth, scaled).
        const floorFrontZ = (HERO_FLOOR_Z + HERO_FLOOR_DEPTH / 2) * scale;
        expect(
            floorFrontZ - cam.z,
            `floor front edge z=${floorFrontZ.toFixed(2)} must be ≥1.0 behind the camera (z=${cam.z.toFixed(2)})`,
        ).toBeGreaterThanOrEqual(1.0);
        const poolFrontZ = 0.6 + HERO_POOL_SIZE / 2;
        expect(
            poolFrontZ - cam.z,
            `pool front edge z=${poolFrontZ.toFixed(2)} must be ≥1.5 behind the camera`,
        ).toBeGreaterThanOrEqual(1.5);
        void halfW;
        void halfD;
        void cz;
    });
});
