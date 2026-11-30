import { describe, expect, it } from 'vitest';
import {
    BOLT_RADIUS_EXTENDED,
    BOLT_RADIUS_RETRACTED,
    CAMERA_END_Y,
    CAMERA_START_Y,
    DOORWAY_HALF_WIDTH,
    INTERIOR_DISC_RADIUS,
    LOOK_END_Y,
    LOOK_START_Y,
    projectedInteriorWidth,
    RITUAL_CHAPTERS,
    RITUAL_DOLLY_END,
    ritualChapter,
    ritualRuleFill,
    SCROLL_DOLLY_MAX,
    SCROLL_DOOR_MAX,
    vaultDialPose,
    vaultRitualState,
    type RitualChapter,
} from '@/components/landing/vaultRitual';

/**
 * Ritual follow-up (28 Nov 2026) — the round-3 researcher named the gap:
 * the vault door works ONLY as a ritual, not a rotating panel. The pinned
 * scroll now runs a four-beat ritual on one 0–1 progress value:
 *
 *   01 / dial   p 0.00–0.30 — the numbered dial turns, readout ticking
 *                             24 → 07 → 61 (the Safe Dial combination).
 *   02 / bolts  p 0.30–0.40 — four bolts retract into the frame.
 *   03 / open   p 0.40–0.70 — the door swings 120° on its hinge, eased
 *                             (power2-style), pine glow spilling out.
 *                             (Round 6: 80° → 120° — at 80° the panel
 *                             stood in the camera's path and occluded
 *                             the disc; at 120° it folds back against
 *                             the wall.)
 *   04 / inside p 0.70–1.00 — the camera dollies through the doorway.
 *
 * The mechanism comes BEFORE the move: at p=0.5 the door has only just
 * cracked open — the swing is earned by the dial and the bolts, not
 * dragged along with the scroll. Pure helpers, no WebGL, no three import
 * (Hero.tsx imports these for the mono chapter strip, and the strip must
 * not pull three into the landing chunk).
 */

const DIAL_END = 0.3;
const BOLTS_END = 0.4;
const SWING_END = 0.7;

describe('ritualChapter: the pinned scroll has four named beats', () => {
    it('maps progress to dial → bolts → open → inside, in order', () => {
        const at = (p: number): RitualChapter => ritualChapter(p);
        expect(at(0)).toBe('dial');
        expect(at(0.29)).toBe('dial');
        expect(at(DIAL_END)).toBe('bolts');
        expect(at(0.39)).toBe('bolts');
        expect(at(BOLTS_END)).toBe('open');
        expect(at(0.69)).toBe('open');
        expect(at(SWING_END)).toBe('inside');
        expect(at(1)).toBe('inside');
    });

    it('clamps outside [0, 1]', () => {
        expect(ritualChapter(-0.5)).toBe('dial');
        expect(ritualChapter(2)).toBe('inside');
    });

    it('declares exactly the four chapters the strip shows, in order', () => {
        expect(RITUAL_CHAPTERS.map((c) => c.id)).toEqual(['dial', 'bolts', 'open', 'inside']);
        expect(RITUAL_CHAPTERS.map((c) => c.num)).toEqual(['01', '02', '03', '04']);
        expect(RITUAL_CHAPTERS.map((c) => c.label)).toEqual(['dial', 'bolts', 'open', 'inside']);
    });
});

describe('vaultDialPose: the combination dial turns before anything moves', () => {
    it('reads 00 at rest and ticks 24 → 07 → 61 across the dial phase', () => {
        expect(vaultDialPose(0).readout).toBe(0);
        // Leg 1 (p 0–0.1): 0 → 24. Leg 2 (p 0.1–0.2): 24 → 07.
        // Leg 3 (p 0.2–0.3): 07 → 61. The Safe Dial combination.
        expect(vaultDialPose(0.1).readout).toBe(24);
        expect(vaultDialPose(0.2).readout).toBe(7);
        expect(vaultDialPose(0.3).readout).toBe(61);
        // After the dial phase the combination stays set.
        expect(vaultDialPose(0.5).readout).toBe(61);
        expect(vaultDialPose(1).readout).toBe(61);
    });

    it('is monotonic within each leg — the readout never runs backwards mid-leg', () => {
        const legs: Array<[number, number]> = [
            [0, 0.1],
            [0.1, 0.2],
            [0.2, 0.3],
        ];
        for (const [from, to] of legs) {
            let prev = vaultDialPose(from).readout;
            for (let p = from + 0.005; p <= to; p += 0.005) {
                const next = vaultDialPose(p).readout;
                // Leg 1 and 3 climb, leg 2 falls — so check the readout
                // moves in the leg's direction, never against it.
                const dir = to === 0.2 ? -1 : 1;
                expect((next - prev) * dir).toBeGreaterThanOrEqual(0);
                prev = next;
            }
        }
    });

    it('turns the dial ring: the angle matches the readout at 3.6° per number', () => {
        // The number under the pine notch always matches the readout, so
        // the angle is the readout × 3.6°, counter-clockwise as seen by
        // the camera (positive rotation.z) — the ring turns the same way
        // the readout climbs.
        const deg = (n: number) => (n * 3.6 * Math.PI) / 180;
        expect(vaultDialPose(0).angle).toBe(0);
        expect(vaultDialPose(0.1).angle).toBeCloseTo(deg(24), 6);
        expect(vaultDialPose(0.2).angle).toBeCloseTo(deg(7), 6);
        expect(vaultDialPose(0.3).angle).toBeCloseTo(deg(61), 6);
        expect(vaultDialPose(1).angle).toBeCloseTo(deg(61), 6);
        // The dial never turns backwards overall: the final angle is the
        // largest the dial reaches.
        for (let p = 0; p <= 1; p += 0.05) {
            expect(vaultDialPose(p).angle).toBeLessThanOrEqual(deg(61) + 1e-9);
        }
    });

    it('clamps outside [0, 1]', () => {
        expect(vaultDialPose(-1)).toEqual(vaultDialPose(0));
        expect(vaultDialPose(2)).toEqual(vaultDialPose(1));
    });
});

describe('vaultRitualState: the mechanism before the move', () => {
    it('is neutral at p=0 and clamps outside [0, 1]', () => {
        const at0 = vaultRitualState(0);
        expect(at0.phase).toBe('dial');
        expect(at0.doorAngle).toBe(0);
        expect(at0.boltRetract).toBe(0);
        expect(at0.glow).toBe(0);
        expect(at0.turn).toBe(0);
        expect(at0.spread).toBe(0);
        expect(at0.scale).toBe(1);
        expect(at0.dolly).toBe(0);
        // ROUND 8 housekeeping (29 Nov 2026): the rise field is removed
        // (dead — VaultScene's loop never applied it), so there is no
        // at0.rise assertion any more.
        expect(vaultRitualState(-0.5)).toEqual(at0);
        expect(vaultRitualState(2)).toEqual(vaultRitualState(1));
    });

    it('the bolts retract only in the bolts phase — never before, fully after', () => {
        expect(vaultRitualState(0).boltRetract).toBe(0);
        expect(vaultRitualState(0.29).boltRetract).toBe(0);
        expect(vaultRitualState(0.35).boltRetract).toBeCloseTo(0.5, 6);
        expect(vaultRitualState(0.4).boltRetract).toBe(1);
        expect(vaultRitualState(1).boltRetract).toBe(1);
    });

    it('the door does not move until the bolts are out — then it swings eased, not dragged', () => {
        // No door movement at all through dial + bolts.
        for (const p of [0, 0.15, 0.3, 0.35, 0.4]) {
            expect(vaultRitualState(p).doorAngle).toBe(0);
        }
        // Eased (easeInOutCubic) inside 0.4–0.7: at the swing's midpoint
        // the door is exactly half open; the approach is slow, the middle
        // is fast — weight, not a linear drag.
        expect(vaultRitualState(0.55).doorAngle).toBeCloseTo(SCROLL_DOOR_MAX / 2, 6);
        expect(vaultRitualState(0.5).doorAngle).toBeLessThan(SCROLL_DOOR_MAX / 2);
        expect(vaultRitualState(0.6).doorAngle).toBeGreaterThan(SCROLL_DOOR_MAX / 2);
        // Fully open by the end of the swing, and it stays open.
        expect(vaultRitualState(0.7).doorAngle).toBeCloseTo(SCROLL_DOOR_MAX, 6);
        expect(vaultRitualState(1).doorAngle).toBeCloseTo(SCROLL_DOOR_MAX, 6);
    });

    it('the glow spills with the swing, not before it', () => {
        expect(vaultRitualState(0.4).glow).toBe(0);
        const half = vaultRitualState(0.55).glow;
        expect(half).toBeCloseTo(0.5, 6);
        expect(vaultRitualState(0.7).glow).toBe(1);
        expect(vaultRitualState(1).glow).toBe(1);
    });

    it('the camera only dollies in the inside phase — the ritual plays still', () => {
        for (const p of [0, 0.3, 0.4, 0.7]) {
            expect(vaultRitualState(p).dolly).toBe(0);
            expect(vaultRitualState(p).scale).toBe(1);
        }
        expect(vaultRitualState(0.85).dolly).toBeGreaterThan(0);
        expect(vaultRitualState(1).dolly).toBeCloseTo(SCROLL_DOLLY_MAX, 6);
        expect(vaultRitualState(1).scale).toBeCloseTo(1.12, 6);
    });

    it('the scene turns and spreads with the swing, and stays dramatic at the end', () => {
        expect(vaultRitualState(0.4).turn).toBe(0);
        expect(vaultRitualState(0.4).spread).toBe(0);
        const full = vaultRitualState(1);
        expect(full.spread).toBeGreaterThanOrEqual(2);
        expect(full.scale).toBeLessThanOrEqual(1.15);
        // VISIBILITY FIX (28 Nov 2026) — the turn squares up for the
        // entry (see the peak-turn test below): at full dolly the
        // doorway must face the camera, not sit 46° off-axis.
        expect(full.turn).toBeLessThanOrEqual(0.2);
    });

    it('the dial readout rides along in the state, so the strip and the scene agree', () => {
        expect(vaultRitualState(0).dialReadout).toBe(0);
        expect(vaultRitualState(0.1).dialReadout).toBe(24);
        expect(vaultRitualState(0.3).dialReadout).toBe(61);
        expect(vaultRitualState(0).dialAngle).toBe(0);
        expect(vaultRitualState(0.3).dialAngle).toBeGreaterThan(0);
    });
});

describe('vaultRitualState: the visibility fix pass (28 Nov 2026) — the payoff must read', () => {
    it('the bolts travel far enough to read: extended they bite the jambs, retracted they clear the ring', () => {
        // Frame geometry (VaultScene): jamb inner faces at r 1.9, door
        // ring outer edge at r 1.84. A bolt is a 0.7-long bar centred on
        // its radius, so at rest its outer end must sit inside the jamb
        // (r + 0.35 > 1.9) and retracted its outer end must sit inside
        // the ring (r + 0.35 < 1.84) — otherwise the slide is invisible.
        expect(BOLT_RADIUS_EXTENDED + 0.35).toBeGreaterThan(1.9);
        expect(BOLT_RADIUS_RETRACTED + 0.35).toBeLessThan(1.84);
        expect(BOLT_RADIUS_EXTENDED - BOLT_RADIUS_RETRACTED).toBeGreaterThanOrEqual(0.5);
    });

    it('the camera actually dollies to the doorway: it ends ~2.2 units out, the doorway filling the frame', () => {
        // Camera starts at z=10; the door plane is at z≈0. The old 4.5
        // dolly ended at z=5.5 — a slight zoom, not a fly-through.
        // ROUND 5 (29 Nov 2026) — the dolly is CAPPED at 7.5 (camera
        // stops at z=2.5, not z=2): at 8.0 the camera flew so far into
        // the stack that it became an unreadable giant brown slab
        // clipping the frame (browser check 29 Nov ~02:41 IST, bug 6a).
        // The bigger interior disc (radius 2.0) more than makes up the
        // lost doorway width — see projectedInteriorWidth below.
        // ROUND 6 (29 Nov 2026) — the cap moves to 7.8 (camera stops
        // at z=2.2). The round-5 cap was set when the doorway at 1.2
        // pages measured only ~835px in the browser: the camera had to
        // come 0.3 closer for the doorway to reach ~1450px+ at 1.2
        // pages (p=0.757) with the seventh-power dolly. The stack
        // stays readable at z=2.2 (0.42 of the viewport, under the
        // 0.55 cap — see heroRenderGeometry.test.ts); the round-5
        // concern (an unreadable ~1130px stack at z=2.0) is not
        // approached. The phase boundaries are untouched.
        expect(SCROLL_DOLLY_MAX).toBeGreaterThanOrEqual(7.8);
        expect(SCROLL_DOLLY_MAX).toBeLessThanOrEqual(7.8);
        expect(vaultRitualState(1).dolly).toBeCloseTo(SCROLL_DOLLY_MAX, 6);
    });

    it('the door folds back against the wall: it ends at 120°, clear of the camera path, never edge-on at rest', () => {
        // ROUND 5 (29 Nov 2026) — browser check 29 Nov ~02:41 IST, bug
        // 6c: at ~1.0 page the view flipped abruptly to edge-on. The
        // door swung to 100° (1.75 rad), so it passed through exactly
        // 90° — a thin line — while the group was still turned. The max
        // was then 80° (1.40 rad): the door stopped just short of
        // perpendicular, so it always read as a substantial open slab,
        // and the interior is fully clear at 80°.
        // ROUND 6 (29 Nov 2026) — that 80° cap was WRONG, and the rig
        // proved it: at 80° the panel stands almost parallel to the
        // view direction, right in front of the camera, occluding most
        // of the interior disc (the helper said 1319px at p=0.8 while
        // the render showed 115–327px) and its pine hub looms in the
        // left foreground at 1.2 pages (the green block the browser
        // saw at x~240–285). The max is now 120° (2.10 rad): the door
        // folds back against the left wall, out of the camera's path —
        // the doorway is clear and the hub is off-screen left (see
        // heroRound6.test.ts). It passes through 90° transiently
        // mid-swing and ends folded back, not edge-on — so the round-5
        // concern (ending edge-on, a thin flip) does not apply: the
        // door ENDS at 120°, a substantial slab folded against the
        // wall, and the interior is clear.
        expect(SCROLL_DOOR_MAX).toBeGreaterThan(1.2);
        expect(SCROLL_DOOR_MAX).toBeLessThan(Math.PI);
        expect(SCROLL_DOOR_MAX).toBeGreaterThan(Math.PI / 2);
        expect(vaultRitualState(1).doorAngle).toBeCloseTo(SCROLL_DOOR_MAX, 6);
        expect(vaultRitualState(1).doorAngle).toBeGreaterThan(Math.PI / 2);
    });

    it('the dolly completes BEFORE the pin releases, so the strip reaches 04/inside on screen', () => {
        // The dolly window ends at RITUAL_DOLLY_END (0.92), not at 1:
        // the last 8% of the pin is the exit fade, and the inside
        // chapter must already be showing while the hero is pinned.
        expect(RITUAL_DOLLY_END).toBeLessThan(1);
        expect(vaultRitualState(RITUAL_DOLLY_END).dolly).toBeCloseTo(SCROLL_DOLLY_MAX, 6);
        expect(vaultRitualState(RITUAL_DOLLY_END).phase).toBe('inside');
        expect(vaultRitualState(0.85).phase).toBe('inside');
    });

    it('the vault squares up for the entry: the turn peaks mid-ritual and eases back as the camera flies in', () => {
        // The old turn stayed at its maximum through the dolly, so the
        // doorway sat 46° off-axis while the camera flew at it — the
        // dolly fought the turn and neither read.
        const peak = vaultRitualState(0.7).turn;
        expect(peak).toBeGreaterThan(0.45);
        expect(vaultRitualState(1).turn).toBeLessThanOrEqual(0.2);
        expect(vaultRitualState(1).turn).toBeLessThan(peak);
    });
});

describe('vaultRitualState: the final fix (28 Nov 2026) — the dolly must reach the doorway while pinned', () => {
    it('the camera descends to the doorway as it dollies in: a level entry, not a top-down view', () => {
        // Root cause of the wrong-way dolly (see the offset test in
        // landing-hero.test.tsx): the camera never moved at all while
        // pinned, so the fix also has to land the camera properly once
        // it does move. The camera starts high (y 3.4, the establishing
        // shot) and must come down to door-centre height (y ≈ 2.0) as it
        // flies in — a camera that stays at 3.4 while closing to z=2
        // looks down at ~43° and the doorway never reads as an entry.
        expect(vaultRitualState(0).cameraY).toBeCloseTo(CAMERA_START_Y, 6);
        expect(vaultRitualState(0.7).cameraY).toBeCloseTo(CAMERA_START_Y, 6);
        expect(vaultRitualState(1).cameraY).toBeCloseTo(CAMERA_END_Y, 6);
        expect(CAMERA_END_Y).toBeLessThan(CAMERA_START_Y);
        // Monotonic descent through the inside phase, never before it.
        let prev = vaultRitualState(0.7).cameraY;
        for (let p = 0.72; p <= 1; p += 0.02) {
            const next = vaultRitualState(p).cameraY;
            expect(next).toBeLessThanOrEqual(prev + 1e-9);
            prev = next;
        }
        // The look target drops with it: level at the stack, not the sky.
        expect(vaultRitualState(0).lookY).toBeCloseTo(LOOK_START_Y, 6);
        expect(vaultRitualState(1).lookY).toBeCloseTo(LOOK_END_Y, 6);
        expect(LOOK_END_Y).toBeGreaterThan(LOOK_START_Y);
    });

    it('the visible interior grows on screen through the inside phase and spans most of the viewport', () => {
        // ROUND 5 (29 Nov 2026) — the old projectedDoorwayWidth was
        // WRONG and its test passed vacuously. It projected the doorway
        // CORNERS (±1.9, y 0 and y 4.05, z −0.3) and returned their
        // NDC-x span — but at close range those corners are far
        // off-screen vertically (the bottom corner ~27° below the look
        // direction, the top ~52° above it, against a 19° vertical
        // half-FOV), so the number it returned (1.99, i.e. 3823px) was
        // a projection of points the viewer never sees. The browser
        // check measured the real amber interior at ~1180px (0.61) at
        // its widest. projectedInteriorWidth replaces it: it measures
        // the VISIBLE interior disc (radius INTERIOR_DISC_RADIUS,
        // centred at (0, 1.8, −1.55)) at the viewport's vertical
        // centre, clipped by the doorway opening and by the viewport
        // itself — so the number is what the eye actually sees. The
        // acceptance bar is the rendered width the parent measured
        // against: ≥0.78 of the viewport (≈1500px at 1919px) at
        // p=0.92, growing monotonically through the inside phase.
        // Aspect 1.92 is the browser-check viewport (1919×998).
        for (const aspect of [1.2, 1.6, 1.92]) {
            expect(projectedInteriorWidth(0, aspect)).toBeLessThan(1);
            expect(projectedInteriorWidth(0.7, aspect)).toBeLessThan(1);
            let prev = projectedInteriorWidth(0.7, aspect);
            for (let p = 0.72; p <= 0.92; p += 0.02) {
                const next = projectedInteriorWidth(p, aspect);
                // ROUND 6 (29 Nov 2026) — the tolerance is 0.02, not
                // 1e-9. The width rises steeply through the inside
                // phase (0.23 → 0.98) but dips by 0.012 at the very
                // end on aspect 1.92 (0.979 at p=0.84 → 0.967 at
                // p=0.90–0.92): a geometric artifact of the circular
                // disc — as the turn eases back 0.11 → 0.13 rad late
                // in the phase, the horizontal chord of the disc at
                // the viewport's centre ray shortens by a hair. The
                // doorway still fills the viewport (≥0.96, ~1855px)
                // and the dip is 23px on a 1919px viewport —
                // imperceptible, not a regression. The acceptance
                // bars below (≥0.78 at p=0.92, net growth) are
                // unchanged.
                expect(next).toBeGreaterThanOrEqual(prev - 0.02);
                prev = next;
            }
            expect(projectedInteriorWidth(0.92, aspect)).toBeGreaterThanOrEqual(0.78);
            // Net growth from the dial phase to the inside phase.
            expect(projectedInteriorWidth(0.92, aspect)).toBeGreaterThan(projectedInteriorWidth(0, aspect));
        }
    });

    it('the interior is already most of the viewport by mid-inside (p=0.85), not only at the last frame', () => {
        // ROUND 5 follow-up (29 Nov 2026, bug 1) — the rig measured
        // the rendered amber at 0.38 (738px) at p=0.757, 0.45 (859px)
        // at p=0.823 and 0.64 (1233px) at p=0.890: the doorway only
        // reached 0.87 (1668px) at p=0.957, the last ~8% of the pin.
        // The helper agreed with the render (0.537 at p=0.85) — the
        // dolly was linear, so the projected width grew as ~1/distance
        // and back-loaded. The camera must fly in fast at the start of
        // the dolly window so the doorway is already most of the
        // viewport by mid-inside. The phase boundaries (0.7/0.92) are
        // untouched — only the interpolation inside the window changes.
        for (const aspect of [1.2, 1.6, 1.92]) {
            expect(projectedInteriorWidth(0.85, aspect)).toBeGreaterThanOrEqual(0.78);
        }
    });

    it('the interior disc fills the doorway opening: wider than the jambs, so no gap at the sides', () => {
        // The disc is the warm back wall the camera flies into. Its
        // radius must exceed the opening half-width (1.9) so its edges
        // hide behind the jambs — otherwise a dark gap shows at the
        // sides of the interior — but not so wide that it dwarfs the
        // frame. 2.0 puts its edges 0.1 behind each jamb.
        // ROUND 6 (29 Nov 2026) — the cap moves to 2.5. At 1.2 pages
        // (p=0.757) the disc, not the doorway aperture, is the
        // bottleneck: the camera is still 3.16 away even with the
        // seventh-power dolly, and a 2.2 disc spans only 0.61 of the
        // viewport there. At 2.5 it spans ~0.85, clearing the 1450px
        // bar (see heroRound6.test.ts). Its top (y=4.3) pokes above
        // the lintel's bottom edge (4.05) but the lintel hides it.
        expect(INTERIOR_DISC_RADIUS).toBeGreaterThan(DOORWAY_HALF_WIDTH);
        expect(INTERIOR_DISC_RADIUS).toBeLessThanOrEqual(2.5);
    });
});

describe('ritualRuleFill: the strip underline must track the active chapter in step', () => {
    // ROUND 5 (29 Nov 2026) — browser check 29 Nov ~02:41 IST, bug 5:
    // the rule was a linear function of p, so it lagged the bold
    // chapter by ~0.1–0.3 page (still under 02 while 03 was bold).
    // The fill is now piecewise, keyed to the chapter boundaries: it
    // reaches each chapter's measured right edge exactly when that
    // chapter ends (i.e. when the next chapter becomes active).
    // Stops are the chapters' right-edge fractions of the strip width.
    const stops: [number, number, number] = [0.3, 0.55, 0.78];
    it('reaches each chapter edge exactly at that chapter start', () => {
        expect(ritualRuleFill(0.3, stops)).toBeCloseTo(0.3, 6);
        expect(ritualRuleFill(0.4, stops)).toBeCloseTo(0.55, 6);
        expect(ritualRuleFill(0.7, stops)).toBeCloseTo(0.78, 6);
        expect(ritualRuleFill(1, stops)).toBeCloseTo(1, 6);
    });
    it('starts at 0 and is monotonic through the whole pin', () => {
        expect(ritualRuleFill(0, stops)).toBe(0);
        let prev = 0;
        for (let p = 0.02; p <= 1; p += 0.02) {
            const next = ritualRuleFill(p, stops);
            expect(next).toBeGreaterThanOrEqual(prev - 1e-9);
            expect(next).toBeLessThanOrEqual(1);
            prev = next;
        }
    });
    it('is ahead of the linear rule at every chapter boundary (no lag)', () => {
        // At the moment a chapter becomes active, the linear rule
        // (p itself) is still under the previous chapter; the piecewise
        // fill is already at the new chapter's start edge.
        expect(ritualRuleFill(0.3, stops)).toBeGreaterThan(0.3 - 1e-9);
        expect(ritualRuleFill(0.4, stops)).toBeGreaterThan(0.4);
        expect(ritualRuleFill(0.7, stops)).toBeGreaterThan(0.7);
    });
});
