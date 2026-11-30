/**
 * The vault-door ritual (Phase 1 rework round 3 follow-up, 28 Nov 2026).
 *
 * The round-3 researcher named the gap: the door works ONLY as a ritual,
 * not a rotating panel. The pinned scroll runs a four-beat ritual on one
 * 0–1 progress value — the mechanism comes BEFORE the move:
 *
 *   01 / dial   p 0.00–0.30 — the numbered dial turns, its readout
 *                             ticking 24 → 07 → 61 (the Safe Dial
 *                             combination from the research precedents).
 *   02 / bolts  p 0.30–0.40 — four bolts retract into the frame.
 *   03 / open   p 0.40–0.70 — the door swings ~100° on its hinge with
 *                             eased timing (power2-style), pine glow
 *                             spilling out as the gap widens.
 *   04 / inside p 0.70–1.00 — the camera dollies through the doorway.
 *
 * Pure functions only — no WebGL, no `three` import. Hero.tsx imports
 * these for the mono chapter strip, and the strip must NOT pull three
 * into the landing chunk (VaultScene.tsx stays the only three importer).
 * VaultScene.tsx applies the same state to the 3D scene, so the strip
 * and the scene can never disagree about which beat is playing.
 */

/** Phase boundaries of the pinned scroll (progress 0–1). */
export const RITUAL_PHASE_DIAL_END = 0.3;
export const RITUAL_PHASE_BOLTS_END = 0.4;
export const RITUAL_PHASE_SWING_END = 0.7;
/**
 * Visibility fix (28 Nov 2026) — the dolly completes BEFORE the pin
 * releases: the last 8% of the pin is the exit fade, and the inside
 * chapter must already be showing while the hero is still pinned.
 * Hero.tsx's visual fade starts at this same value.
 */
export const RITUAL_DOLLY_END = 0.92;

export type RitualChapter = 'dial' | 'bolts' | 'open' | 'inside';

export const RITUAL_CHAPTERS: Array<{ id: RitualChapter; num: string; label: string }> = [
    { id: 'dial', num: '01', label: 'dial' },
    { id: 'bolts', num: '02', label: 'bolts' },
    { id: 'open', num: '03', label: 'open' },
    { id: 'inside', num: '04', label: 'inside' },
];

export function ritualChapter(p: number): RitualChapter {
    const q = Math.min(1, Math.max(0, p));
    if (q < RITUAL_PHASE_DIAL_END) return 'dial';
    if (q < RITUAL_PHASE_BOLTS_END) return 'bolts';
    if (q < RITUAL_PHASE_SWING_END) return 'open';
    return 'inside';
}

/**
 * The combination dial: three legs across the dial phase — clockwise to
 * 24, back to 07, forward to 61 (Scroll Safe Dial Unlock, cited in
 * LANDING-REWORK-2-RESEARCH.md §1B). `readout` is the integer under the
 * pine notch; `angle` is the dial ring's rotation in radians, continuous
 * (not stepped) so the ring turns smoothly while the readout ticks.
 * The angle is the readout × 3.6° (100 numbers per turn), turning
 * counter-clockwise as seen by the camera (positive rotation.z) — the
 * number under the notch always matches the readout.
 */
export const DIAL_COMBINATION: [number, number, number] = [24, 7, 61];
export const DIAL_DEGREES_PER_NUMBER = 3.6;

export function vaultDialPose(p: number): { angle: number; readout: number } {
    const q = Math.min(1, Math.max(0, p));
    if (q <= 0) return { angle: 0, readout: 0 };
    if (q >= RITUAL_PHASE_DIAL_END) {
        const final = DIAL_COMBINATION[2];
        return { angle: (final * DIAL_DEGREES_PER_NUMBER * Math.PI) / 180, readout: final };
    }
    const leg = q / RITUAL_PHASE_DIAL_END; // 0..1 across the dial phase
    const [first, second, third] = DIAL_COMBINATION;
    let value: number;
    if (leg < 1 / 3) {
        value = first * leg * 3;
    } else if (leg < 2 / 3) {
        value = first - (first - second) * (leg - 1 / 3) * 3;
    } else {
        value = second + (third - second) * (leg - 2 / 3) * 3;
    }
    return {
        angle: (value * DIAL_DEGREES_PER_NUMBER * Math.PI) / 180,
        readout: Math.round(value),
    };
}

/**
 * Scroll amplitudes — the same dramatic values round 3 used, except the
 * dolly and scale, which the 28 Nov 2026 visibility fix pass enlarged:
 * the old 4.5 dolly ended the camera at z=5.5 — a slight zoom, not a
 * fly-through. At 8.0 the camera ends ~2 units from the door plane and
 * the doorway fills the frame. The turn peaks higher (1.0) but eases
 * back as the camera flies in (see vaultRitualState), so the doorway
 * faces the camera at the end.
 *
 * ROUND 5 (29 Nov 2026) — two amplitude caps, NOT phase changes:
 * - SCROLL_DOLLY_MAX 8.0 → 7.5: the camera stopped at z=2.0, so close
 *   that the stack (slabs ~2.2 wide) became an unreadable giant brown
 *   mass (~1130px) at 1.5–1.7 pages, clipping the frame. At z=2.5 the
 *   stack stays readable; the interior disc (now 2.0) still fills the
 *   frame (see projectedInteriorWidth).
 * - SCROLL_DOOR_MAX 1.75 → 1.40 (80°): at 100° the door passed through
 *   exactly 90° (edge-on) at ~1.0 page and the view flipped abruptly
 *   to a thin line. 80° is still fully open — the interior is clear —
 *   and the door always reads as a substantial slab.
 * Phase boundaries (0.3/0.4/0.7/0.92) are untouched.
 *
 * ROUND 6 (29 Nov 2026) — two amplitude changes, still NOT phase changes:
 * - SCROLL_DOOR_MAX 1.40 → 2.10 (120°): at 80° the door panel stands
 *   almost parallel to the view direction, right in front of the
 *   camera, and its pine hub looms in the left foreground at 1.2
 *   pages (the green block) while the panel occludes most of the
 *   interior disc (the rig measured the disc at 115–414px at p=0.757
 *   against the helper's 1319px — the helper ignored the door). At
 *   120° the door folds back against the left wall, out of the
 *   camera's path: the doorway is clear and the hub is off-screen
 *   left. It passes through 90° transiently mid-swing (it does not
 *   END there, which was round 5's concern) and ends folded back,
 *   not edge-on.
 * - SCROLL_DOLLY_MAX 7.5 → 7.8: the camera ends at z=2.2 instead of
 *   2.5 — the stack grows ~8% (751px → 814px at p=0.92, still well
 *   under the 0.55 readability cap) while the doorway is ~60px wider
 *   at 1.2 pages. The round-5 cap's concern (an unreadable stack at
 *   z=2.0, ~1130px) is not approached.
 */
export const SCROLL_DOOR_MAX = 2.1;
export const SCROLL_TURN_MAX = 1.0;
export const SCROLL_SPREAD_MAX = 2.2;
export const SCROLL_SCALE_MAX = 1.12;
export const SCROLL_DOLLY_MAX = 7.8;
/**
 * The vault door's geometry, shared with the ray-trace helper so the
 * helper and the render agree about what the door occludes (round 6).
 * The pivot sits at DOOR_PIVOT in group space; every door part is
 * offset +1.7 in x from it (VaultScene doorPivot). The door's
 * silhouette is a disc of DOOR_DISC_RADIUS — the door ring is a torus
 * of centre radius 1.7 and tube 0.14, so its outer edge is 1.84, and
 * the inner disc (r 1.56) fills the middle; the union is a solid disc
 * of radius 1.84. The dial/hub sit on the door's face inside that
 * silhouette.
 */
export const DOOR_PIVOT: readonly [number, number, number] = [-1.7, 1.8, 0];
export const DOOR_CENTRE_OFFSET_X = 1.7;
export const DOOR_DISC_RADIUS = 1.84;

/**
 * Camera path (final fix, 28 Nov 2026) — the camera must FLY to the
 * doorway, not hover above it. It starts high (y 3.4, the establishing
 * shot, looking down at the vault) and descends to door-centre height
 * (y 2.0) as it dollies in, so the entry is level: the doorway fills
 * the frame instead of being seen from 43° above. The look target
 * drops with it (y 1.0 → 1.5), centring the lit stack inside.
 */
export const CAMERA_FOV_DEG = 38;
export const CAMERA_START_Y = 3.4;
export const CAMERA_END_Y = 2.0;
export const CAMERA_START_Z = 10;
export const LOOK_START_Y = 1.0;
export const LOOK_END_Y = 1.5;
/** The doorway opening the camera flies through (VaultScene frame geometry). */
export const DOORWAY_HALF_WIDTH = 1.9;
export const DOORWAY_TOP = 4.05;
export const DOORWAY_Z = -0.3;
/**
 * The interior back wall: a disc in the vault's interior (VaultScene),
 * centred at group (0, 1.8, −1.55). ROUND 5 (29 Nov 2026) — 1.62 → 2.2:
 * the old 1.62 disc was narrower than the doorway opening (jamb inner
 * faces ±1.9), so the "doorway" the eye read was a small amber circle
 * inside a wider frame. At 2.2 the disc is wider than the opening, so
 * the interior fills the whole doorway (its edges hide behind the
 * jambs; its top at y=4.0 sits just under the lintel's bottom edge
 * (4.05), its bottom at y=−0.4 hides behind the floor). Measured by
 * the ray-trace helper: at p=0.92 the visible interior is 0.82 of the
 * viewport on aspect 1.92 (2.0 gave only 0.73 — below the 0.78 bar).
 * ROUND 6 (29 Nov 2026) — 2.2 → 2.5: at 1.2 pages (p=0.757) the disc,
 * not the doorway aperture, is the bottleneck — the camera is still
 * 3.16 away even with the seventh-power dolly, and a 2.2 disc spans
 * only 0.61 of the viewport there. At 2.5 it spans ~0.79, clearing the
 * 1450px bar. Its top (y=4.3) now pokes above the lintel's bottom
 * edge (4.05), but the lintel hides it — the visible crescent above
 * the closed door at rest is unchanged in practice (bounded by the
 * opening top, and dark: the interior glow is 0 at rest). Its bottom
 * (y=−0.7) hides behind the floor. The scene builds the disc from
 * this constant — the helper and the render must agree.
 */
export const INTERIOR_DISC_RADIUS = 2.5;
/** The interior disc's centre in group space (VaultScene geometry). */
export const INTERIOR_DISC_CENTRE: readonly [number, number, number] = [0, 1.8, -1.55];

/**
 * Bolt travel: extended centre radius → retracted centre radius.
 * Visibility fix (28 Nov 2026) — the old travel (2.02 → 1.58, 0.44
 * units) never read: the bolts were the same stone grey as the door
 * ring and barely moved. A bolt is a 0.7-long bar centred on its
 * radius: extended (r 2.0) its outer end sits inside the jamb (inner
 * face at r 1.9); retracted (r 1.45) its outer end sits inside the
 * door ring (outer edge at r 1.84). Travel 0.55 units, unmissable.
 */
export const BOLT_RADIUS_EXTENDED = 2.0;
export const BOLT_RADIUS_RETRACTED = 1.45;

function clamp01(v: number): number {
    return Math.min(1, Math.max(0, v));
}

/** easeInOutCubic — the swing's weight: slow approach, fast middle, soft seat. */
function easeInOutCubic(t: number): number {
    const q = clamp01(t);
    return q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2;
}

/**
 * The full ritual state at hero-scroll progress `p` (0 = hero fully in
 * view, 1 = hero scrolled away). The approach (dial + bolts) is scrubbed
 * 1:1 with the scroll; the swing has its own eased timing inside the
 * scrub, so it feels heavy, not dragged; the camera only dollies once
 * the door is open. Field meanings match round 3's vaultScrollPose —
 * this IS that pose, re-phased.
 */
export function vaultRitualState(p: number): {
    phase: RitualChapter;
    dialAngle: number;
    dialReadout: number;
    boltRetract: number;
    doorAngle: number;
    glow: number;
    turn: number;
    spread: number;
    scale: number;
    dolly: number;
    /** Camera height: 3.4 (establishing shot) → 2.0 (door-centre height) over the dolly window. */
    cameraY: number;
    /** Look-target height: 1.0 → 1.5 over the dolly window, centring the lit stack. */
    lookY: number;
} {
    const q = Math.min(1, Math.max(0, p));
    const dial = vaultDialPose(q);
    const boltRetract = clamp01((q - RITUAL_PHASE_DIAL_END) / (RITUAL_PHASE_BOLTS_END - RITUAL_PHASE_DIAL_END));
    const swing = easeInOutCubic((q - RITUAL_PHASE_BOLTS_END) / (RITUAL_PHASE_SWING_END - RITUAL_PHASE_BOLTS_END));
    // Visibility fix (28 Nov 2026) — the dolly window ends at
    // RITUAL_DOLLY_END (0.92), not at 1: the camera must ARRIVE before
    // the exit fade starts, and the strip must already show 04/inside
    // while the hero is pinned.
    const dollyTLinear = clamp01((q - RITUAL_PHASE_SWING_END) / (RITUAL_DOLLY_END - RITUAL_PHASE_SWING_END));
    // ROUND 5 follow-up (29 Nov 2026, bug 1) — the dolly was LINEAR,
    // so the projected doorway width grew as ~1/distance and
    // back-loaded: 0.54 of the viewport at p=0.85, only 0.88 at
    // p=0.92 — the doorway filled the screen for the last ~8% of the
    // pin and the browser check (sampling every 0.1 page) caught it
    // at 0.38–0.64 through most of INSIDE. The phase boundaries
    // (0.7/0.92) are UNTOUCHED; only the interpolation inside the
    // window changes: an ease-out CUBIC front-loads the entry, so the
    // camera flies in fast at the start of the dolly window and
    // settles into the room — the doorway is already most of the
    // viewport by mid-inside (p=0.85). A quadratic was tried first
    // and only reached 0.758 at p=0.85 (42px short of the 0.78 bar);
    // the cubic reaches ~0.85 there. Endpoints are preserved
    // (0 at p≤0.7, 1 at p≥0.92), so the turn, scale, camera
    // height and look target all settle to the same final values;
    // they just get there sooner, in step with the camera.
    //
    // ROUND 6 (29 Nov 2026, bug 1) — the quintic was still not enough:
    // at 1.2 pages the TRUE progress is p=0.757 (Motion's scroll range
    // is ~1564px, not 1498px — measured in the rig), where the quintic
    // has only done 78% of the dolly (camera z=3.95) and the interior
    // disc (2.2) spans only 0.61 of the viewport — the disc, not the
    // doorway aperture, is the bottleneck there. The interpolation is
    // now a SEVENTH power (still only the interpolation — the 0.7/0.92
    // boundaries are untouched): at p=0.757 it has done 88% of the
    // dolly (camera z=3.16), and the disc is enlarged to 2.5 (see
    // INTERIOR_DISC_RADIUS), so the doorway is ~1450px+ there. The
    // seventh power rushes the entry more than the quintic — the
    // camera covers most of the dolly in the first quarter of the
    // window, then settles — which is the point: the doorway must
    // already be wide when 04/INSIDE first appears, not after the
    // camera is deep inside. The turn still finishes through
    // the window, so the scroll is not dead after the fly-in.
    const dollyT = 1 - Math.pow(1 - dollyTLinear, 7);
    const turnSpreadT = clamp01((q - RITUAL_PHASE_BOLTS_END) / (1 - RITUAL_PHASE_BOLTS_END));
    // Visibility fix (28 Nov 2026) — the turn squares up for the entry:
    // it peaks mid-ritual (0.5 rad at p=0.7, the door fully open) and
    // eases back to ~0.15 as the camera flies in, so the doorway faces
    // the camera instead of sitting off-axis through the whole dolly.
    const turn = turnSpreadT * SCROLL_TURN_MAX * (1 - 0.85 * dollyT);
    return {
        phase: ritualChapter(q),
        dialAngle: dial.angle,
        dialReadout: dial.readout,
        boltRetract,
        doorAngle: swing * SCROLL_DOOR_MAX,
        glow: swing,
        turn,
        spread: turnSpreadT * SCROLL_SPREAD_MAX,
        scale: 1 + dollyT * (SCROLL_SCALE_MAX - 1),
        dolly: dollyT * SCROLL_DOLLY_MAX,
        // Final fix (28 Nov 2026) — the camera descends with the dolly,
        // so the entry is level: a camera that stays at y 3.4 while
        // closing to z=2 looks down at ~43° and the doorway never reads
        // as an entry. Both terms move only in the inside phase.
        cameraY: CAMERA_START_Y - dollyT * (CAMERA_START_Y - CAMERA_END_Y),
        lookY: LOOK_START_Y + dollyT * (LOOK_END_Y - LOOK_START_Y),
    };
}

type Vec3 = [number, number, number];

function norm3(v: Vec3): Vec3 {
    const len = Math.hypot(v[0], v[1], v[2]);
    return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 1];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

/**
 * The visible interior's width as a fraction of the viewport width, at
 * hero-scroll progress `p` and canvas aspect ratio `aspect`
 * (width / height). Pure trig — no WebGL, no three import — but unlike
 * the old projectedDoorwayWidth it measures what the eye actually sees:
 *
 * ROUND 5 (29 Nov 2026) — the old helper LIED, and the scale-fix pass
 * shipped on it. It projected the doorway's four corners (±1.9, y 0 and
 * y 4.05, z −0.3) and returned (max−min)/2 — but at close range those
 * corners are OFF-SCREEN vertically: from a camera at (0, 2.0, 2.0)
 * looking slightly down, the bottom corner (y=0) is ~27° below the look
 * direction and the top corner (y=3.8) ~52° above it, while the
 * vertical half-FOV is only 19°. The helper's 3664px span was a
 * projection of points the viewer never sees (three.js probe, 29 Nov
 * ~10:00 IST: helper 1.992 vs the visible interior disc 1463px = 0.76
 * of a 1919px viewport). The test's ≥0.8 assertion passed vacuously.
 *
 * This helper instead traces rays through the viewport and asks, for
 * each ray, whether it passes through the doorway opening (the
 * rectangle ±1.9 × 0..4.05 at z −0.3, transformed by the ritual turn +
 * scale + frame offset) AND lands on the interior disc (radius
 * INTERIOR_DISC_RADIUS at group (0, 1.8, −1.55), same transform). The
 * width is the widest horizontal span of rays that satisfy both,
 * clipped to the viewport. It is the interior the eye reads — not a
 * projection of invisible corners. `frameOffsetX` is the group's x
 * translation (vaultFrameOffsetX in VaultScene); it is 0 through the
 * whole inside window (p≥0.35), so the default is exact where the
 * acceptance test lives. The rays are sampled over the full viewport
 * (a 2D grid), not just the vertical centre line: the disc is a
 * circle, so its widest visible part is at its own centre height,
 * not at the camera's look-target height — a centre-line-only sample
 * understates the width by up to ~0.07 mid-dolly (measured 29 Nov
 * 2026: helper 0.535 vs three.js 0.601 at aspect 1.2, p=0.8).
 *
 * The acceptance test: this must grow monotonically through the inside
 * phase (p 0.7–0.92) and reach ≥0.78 at p=0.92 — the interior genuinely
 * spans most of the viewport while the hero is still pinned.
 *
 * ROUND 6 (29 Nov 2026) — the door IS modelled now (see blockedByDoor
 * below). Round 5's "the door is fully open at p≥0.7, so it cannot
 * occlude" was wrong: at 80° the panel stands almost parallel to the
 * view direction, in front of the camera, and occludes most of the
 * disc — the helper said 1319px at p=0.8 while the render showed
 * 115–327px. A ray now counts only if it is not blocked by the door
 * disc first. The door's swing (doorAngle) and the camera's dolly
 * both come from vaultRitualState, so the helper tracks the render.
 */
export function projectedInteriorWidth(p: number, aspect: number, frameOffsetX = 0): number {
    const s = vaultRitualState(p);
    const cam: Vec3 = [0, s.cameraY, CAMERA_START_Z - s.dolly];
    const target: Vec3 = [0, s.lookY, 0];
    const fwd = norm3([target[0] - cam[0], target[1] - cam[1], target[2] - cam[2]]);
    const right = norm3(cross3(fwd, [0, 1, 0]));
    const tanHalf = Math.tan(((CAMERA_FOV_DEG / 2) * Math.PI) / 180);
    const theta = s.turn;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const scale = s.scale;
    // Group-space → world: rotate about Y by the turn (three.js
    // group.rotation.y), scale, translate x by the frame offset.
    const toWorld = (gx: number, gy: number, gz: number): Vec3 => [
        frameOffsetX + (gx * cos + gz * sin) * scale,
        gy * scale,
        (-gx * sin + gz * cos) * scale,
    ];
    // The doorway opening: centre + local axes in world space.
    const openingCentre = toWorld(0, DOORWAY_TOP / 2, DOORWAY_Z);
    const u: Vec3 = [cos, 0, -sin]; // the group's local X axis in world
    const v: Vec3 = [0, 1, 0];
    const n: Vec3 = [sin, 0, cos]; // the group's local Z (plane normal) in world
    const halfW = DOORWAY_HALF_WIDTH * scale;
    const halfH = (DOORWAY_TOP / 2) * scale;
    // The interior disc: centre + radius in world space.
    const discCentre = toWorld(
        INTERIOR_DISC_CENTRE[0],
        INTERIOR_DISC_CENTRE[1],
        INTERIOR_DISC_CENTRE[2],
    );
    const discRadius = INTERIOR_DISC_RADIUS * scale;
    // A ray from the camera in direction d hits the plane (point O,
    // normal n) at t = ((O − C)·n) / (d·n).
    const hitsOpening = (d: Vec3): boolean => {
        const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
        if (Math.abs(dn) < 1e-9) return false; // parallel to the plane
        const t =
            ((openingCentre[0] - cam[0]) * n[0] +
                (openingCentre[1] - cam[1]) * n[1] +
                (openingCentre[2] - cam[2]) * n[2]) /
            dn;
        if (t <= 0) return false;
        const px = cam[0] + d[0] * t - openingCentre[0];
        const py = cam[1] + d[1] * t - openingCentre[1];
        const pz = cam[2] + d[2] * t - openingCentre[2];
        const alongU = px * u[0] + py * u[1] + pz * u[2];
        const alongV = px * v[0] + py * v[1] + pz * v[2];
        return Math.abs(alongU) <= halfW && Math.abs(alongV) <= halfH;
    };
    const hitsDisc = (d: Vec3): boolean => {
        const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
        if (Math.abs(dn) < 1e-9) return false; // parallel to the plane
        const t =
            ((discCentre[0] - cam[0]) * n[0] +
                (discCentre[1] - cam[1]) * n[1] +
                (discCentre[2] - cam[2]) * n[2]) /
            dn;
        if (t <= 0) return false;
        const dx = cam[0] + d[0] * t - discCentre[0];
        const dy = cam[1] + d[1] * t - discCentre[1];
        const dz = cam[2] + d[2] * t - discCentre[2];
        return dx * dx + dy * dy + dz * dz <= discRadius * discRadius;
    };
    // ROUND 6 (29 Nov 2026) — the door itself, which round 5 did not
    // model. At 80° the swung door panel stands almost parallel to the
    // view direction, right in front of the camera, and occludes most
    // of the disc: the helper predicted 1319px at p=0.8 while the rig's
    // strict mask measured 115–327px on the render. The door is a disc
    // of DOOR_DISC_RADIUS (the ring's outer edge — the door's
    // silhouette) centred at the pivot + the swung door-local centre,
    // in the plane whose normal is the door's face normal. A ray is
    // blocked iff it hits that disc before it reaches the doorway
    // plane. The door's world centre comes through toWorld (turn +
    // scale + frame offset, like the opening and the disc); its world
    // normal is the group-space normal rotated by the turn, i.e.
    // (-sin(doorAngle - turn), 0, cos(doorAngle - turn)). The radius
    // scales with the group like everything else.
    const doorAngle = s.doorAngle;
    const doorCentreGroup: Vec3 = [
        DOOR_PIVOT[0] + DOOR_CENTRE_OFFSET_X * Math.cos(doorAngle),
        DOOR_PIVOT[1],
        DOOR_PIVOT[2] + DOOR_CENTRE_OFFSET_X * Math.sin(doorAngle),
    ];
    const doorCentre = toWorld(doorCentreGroup[0], doorCentreGroup[1], doorCentreGroup[2]);
    const doorNormal: Vec3 = [-Math.sin(doorAngle - theta), 0, Math.cos(doorAngle - theta)];
    const doorRadius = DOOR_DISC_RADIUS * scale;
    const blockedByDoor = (d: Vec3): boolean => {
        // t to the doorway plane (same intersection as hitsOpening).
        const dnOpen = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
        if (Math.abs(dnOpen) < 1e-9) return false;
        const tOpen =
            ((openingCentre[0] - cam[0]) * n[0] +
                (openingCentre[1] - cam[1]) * n[1] +
                (openingCentre[2] - cam[2]) * n[2]) /
            dnOpen;
        if (tOpen <= 0) return false;
        // t to the door disc's plane.
        const dnDoor = d[0] * doorNormal[0] + d[1] * doorNormal[1] + d[2] * doorNormal[2];
        if (Math.abs(dnDoor) < 1e-9) return false; // parallel: cannot block
        const tDoor =
            ((doorCentre[0] - cam[0]) * doorNormal[0] +
                (doorCentre[1] - cam[1]) * doorNormal[1] +
                (doorCentre[2] - cam[2]) * doorNormal[2]) /
            dnDoor;
        if (tDoor <= 0 || tDoor >= tOpen) return false;
        const hx = cam[0] + d[0] * tDoor - doorCentre[0];
        const hy = cam[1] + d[1] * tDoor - doorCentre[1];
        const hz = cam[2] + d[2] * tDoor - doorCentre[2];
        return hx * hx + hy * hy + hz * hz <= doorRadius * doorRadius;
    };
    // Sample the viewport on a 2D grid: a ray for each NDC (x, y).
    // Direction = fwd + x·tanHalf·aspect·right + y·tanHalf·up. The
    // visible width is the widest horizontal span of rays that pass
    // through the opening AND land on the disc AND are not blocked by
    // the swung door, clipped to the viewport.
    const up = norm3(cross3(right, fwd));
    const xSteps = 240;
    const ySteps = 120;
    let minNx = Infinity;
    let maxNx = -Infinity;
    for (let iy = 0; iy <= ySteps; iy++) {
        const ny = -1 + (2 * iy) / ySteps;
        for (let ix = 0; ix <= xSteps; ix++) {
            const nx = -1 + (2 * ix) / xSteps;
            const d = norm3([
                fwd[0] + right[0] * nx * tanHalf * aspect + up[0] * ny * tanHalf,
                fwd[1] + right[1] * nx * tanHalf * aspect + up[1] * ny * tanHalf,
                fwd[2] + right[2] * nx * tanHalf * aspect + up[2] * ny * tanHalf,
            ]);
            if (hitsOpening(d) && hitsDisc(d) && !blockedByDoor(d)) {
                if (nx < minNx) minNx = nx;
                if (nx > maxNx) maxNx = nx;
            }
        }
    }
    if (!isFinite(minNx) || !isFinite(maxNx)) return 0;
    return (maxNx - minNx) / 2;
}

/**
 * Round 8 (29 Nov 2026, item d) — the TRUE pin progress from the
 * section rect, the same formula the rig uses for pTrue:
 * p = -sectionTop / (sectionHeight - viewportHeight).
 *
 * The probe16 sweep proved the strip's fill is ~3px accurate at
 * every settled position EXCEPT just past the 03 flip, where it read
 * 218.8px (the p=0.438 value) at a true p of 0.403 (settled scrollY
 * 669) and stayed there for 3s. The pure ritualRuleFill is correct;
 * the wiring fed it a stale Motion value at the flip. Motion's
 * scrollYProgress is the right source DURING scrolling, but the
 * flip-time re-set in Hero.tsx must use the ground truth — the
 * section's own rect — so it can never be ahead of the real scroll
 * position. Returns null when the rect is degenerate (no layout to
 * read: jsdom's all-0 rects, or a section shorter than the viewport
 * with no pin range); the caller falls back to the Motion value.
 */
export function stripProgressFromSection(
    sectionTop: number,
    sectionHeight: number,
    viewportHeight: number,
): number | null {
    const range = sectionHeight - viewportHeight;
    if (!(range > 0)) return null;
    return clamp01(-sectionTop / range);
}

/**
 * The chapter strip's rule fill as a fraction of the strip width, at
 * hero-scroll progress `p`, given the chapters' measured right-edge
 * fractions `stops` = [right01, right02, right03] (each the right edge
 * of that chapter's <li> divided by the <ol> width). Piecewise-linear
 * through the keyframes [0, 0.3, 0.4, 0.7, 1] → [0, right01, right02,
 * right03, 1], so the fill reaches each chapter's right edge exactly
 * when that chapter activates — the underline tracks the bold label
 * in step, never a tenth of a page behind it.
 *
 * ROUND 5 (29 Nov 2026, bug 5) — the old rule was a linear function
 * of p (useTransform [0,1] → ['0%','100%']) while the chapters switch
 * at uneven p-boundaries (0.3/0.4/0.7), so the fill sat under 02 while
 * 03 was already bold (lag ~0.1–0.3 page). Keying the fill to the
 * chapters' own right edges removes the lag by construction.
 */
export function ritualRuleFill(p: number, stops: readonly [number, number, number]): number {
    const q = clamp01(p);
    const keys: readonly [number, number][] = [
        [0, 0],
        [RITUAL_PHASE_DIAL_END, stops[0]],
        [RITUAL_PHASE_BOLTS_END, stops[1]],
        [RITUAL_PHASE_SWING_END, stops[2]],
        [1, 1],
    ];
    for (let i = 1; i < keys.length; i++) {
        const [p0, v0] = keys[i - 1];
        const [p1, v1] = keys[i];
        if (q <= p1) {
            const t = p1 === p0 ? 1 : (q - p0) / (p1 - p0);
            // ROUND 7 (29 Nov 2026, bug: strip lag ~0.2 page) — the
            // within-phase interpolation was LINEAR, so at activation
            // the fill sat at the new chapter's LEFT edge and crawled
            // across the whole phase: at 0.7 pages it was only 13%
            // into 03's span while 03 was already bold, reading as
            // "still under 02" (and the same for 04 at 1.2 pages).
            // Both the chapter and the fill already read the same RAW
            // progress, and the rig confirmed the fill matches the
            // keyframe math exactly (272px at 1095, 295px at 1198) —
            // so the mismatch was the mapping, not a smoothing lag.
            // The interpolation is now a square-root ease-out: the
            // fill moves quickly into the newly-active chapter just
            // after activation (≥25% in at boundary + 0.02/0.03) and
            // then slows toward the next chapter's edge. The keyframe
            // endpoints are untouched — the fill still reaches each
            // chapter's right edge exactly when that chapter ends
            // (round-5 property, pinned by test).
            return v0 + (v1 - v0) * Math.sqrt(t);
        }
    }
    return 1;
}

/**
 * Round 7 (29 Nov 2026) — the depth-layer fade, shared by the back/front
 * depth layers AND the dust motes. Full through the dial, bolts and swing
 * (p <= 0.55), gone by the time the camera is inside (p >= 0.75). The
 * motes are dark-grey Points (0x57534e, size 0.045, opacity 0.55)
 * scattered through the vault volume; at the end of the dolly the camera
 * is 2.2 units from the door plane and the near motes loom as dark
 * squares on the amber floor — the "tiny dark-grey specks" the browser
 * saw at 1.2–1.5 pages. Fading them with the layers keeps the atmosphere
 * at rest and removes the dirt inside.
 */
export const vaultLayerFade = (p: number): number =>
    p <= 0.55 ? 1 : p >= 0.75 ? 0 : 1 - (p - 0.55) / 0.2;

/**
 * Round 8 (29 Nov 2026, item f) — the DUST MOTES' fade, separate from
 * the layers'. The diagnosis found 4–5 of 28 motes projecting into the
 * lower-half floor region at p≈0.45 at full opacity 0.55, reading as
 * dark-grey dirt on the grey floor. The motes must fade EARLIER than
 * the layers — but vaultLayerFade (0.55→0.75) is pinned by the round-7
 * test and must not move: the layers are the establishing shot during
 * the dial phase, and fading them at p 0.30 would strip the scene
 * while the dial is still turning. So the motes fade on their own
 * window, 0.30→0.50: full atmosphere at rest, faint (≤0.25) where the
 * dots were seen (p=0.45), gone well before the camera is inside.
 */
export const vaultMoteFade = (p: number): number =>
    p <= 0.3 ? 1 : p >= 0.5 ? 0 : 1 - (p - 0.3) / 0.2;
