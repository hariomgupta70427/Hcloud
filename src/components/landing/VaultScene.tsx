import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { isReducedMotion } from './reveal';
import {
    BOLT_RADIUS_EXTENDED,
    BOLT_RADIUS_RETRACTED,
    CAMERA_FOV_DEG,
    CAMERA_START_Y,
    CAMERA_START_Z,
    INTERIOR_DISC_RADIUS,
    vaultLayerFade,
    vaultMoteFade,
    vaultRitualState,
} from './vaultRitual';

/**
 * The stack slabs' widths (round 5, 29 Nov 2026) — the old 2.2 / 2.0
 * slabs became an unreadable giant brown mass (~1130px) at 1.5–1.7
 * pages. At 1.7 each, with the dolly capped at 7.5, the stack moved
 * deeper (z −1.15) and pulled into a tight cluster, the stack reads
 * as files, not a flat brown rectangle. Exported so the render-geometry
 * test projects the real sizes (the mock geometry records no parameters).
 */
export const STACK_SLAB_STONE_WIDTH = 1.7;
export const STACK_SLAB_INK_WIDTH = 1.7;

/**
 * The scroll-linked pose IS the ritual state (vaultRitual.ts) — re-exported
 * here under the round 3 name so existing imports keep working. The scene
 * and the Hero chapter strip both read the same pure function, so they can
 * never disagree about which beat is playing.
 */
export { vaultRitualState as vaultScrollPose } from './vaultRitual';
export {
    SCROLL_DOOR_MAX,
    SCROLL_TURN_MAX,
    SCROLL_SPREAD_MAX,
    SCROLL_SCALE_MAX,
    SCROLL_DOLLY_MAX,
} from './vaultRitual';

/**
 * Track B — the "vault door" hero scene (Phase 1 rework round 3, 28 Nov 2026).
 *
 * THE ONLY FILE that imports 'three' (LANDING-RESEARCH §1): plain
 * three@0.187.0, imperative, no react-three-fiber, no drei. It is loaded
 * lazily by Hero.tsx and only ever mounts on desktop without reduced
 * motion, so this module is never in the initial bundle.
 *
 * Round 3 rebuild — the round 2 scene read as abstract low-poly
 * grey/green slabs + spheres (verified by a signed-out browser check),
 * and its scroll exit (turn ≤0.45 rad, spread ≤0.9) did not read. The
 * scene is now built around ONE object with weight: a bank-vault door
 * standing upright — outer ring, inner disc, 6 spokes, central hub with
 * the ONE pine accent — hinged on its left side, with the file stack
 * and a warm amber glow visible behind/inside it. The old stack/
 * orbit-ring/particles are still there, but as supporting layers,
 * dimmer and pushed back. On scroll the door swings OPEN on its hinge
 * (up to ~100 deg, outward, the way a real vault door swings) and the
 * camera dollies toward/through the doorway (vaultRitualState). On load
 * the vault builds itself — door, ring, stack fly in from offset
 * positions and settle with expo-out over ~1.2 s (vaultAssemblePose).
 * (Round 5, 29 Nov 2026: the clouds were removed — they read as white
 * spheres sitting on the frame.)
 * Idle motion is bigger than the old ~12 px bob so a still-vs-still
 * comparison can see it (vaultIdlePose).
 *
 * Ritual follow-up (28 Nov 2026) — the round-3 researcher named the
 * gap: the door works ONLY as a ritual, not a rotating panel. So the
 * scroll is now phased (vaultRitual.ts, one 0–1 progress): the numbered
 * dial ring turns first (readout 24 → 07 → 61), four bolts retract into
 * the frame, THEN the door swings eased, and only then does the camera
 * dolly through. The door sits in a thick doorway (two jambs + lintel,
 * 0.6 deep) instead of a flat panel, with a pine notch at 12 o'clock
 * for the dial to turn under. The Hero chapter strip reads the same
 * pure state, so strip and scene never disagree.
 *
 * Scroll progress comes from the optional `scrollProgressRef` prop when
 * the scroll track passes it (a pinned/sticky hero's rect does not move
 * while pinned, so the rect cannot be trusted there); without the prop
 * the loop falls back to the host-rect computation, which is what the
 * existing tests and the unpinned hero rely on. The canvas renders only
 * while the hero is in view and the tab is visible; everything is
 * disposed on unmount.
 */

/**
 * The idle pose at elapsed time `t` (seconds): the slow, continuous
 * motion that keeps the scene alive when the visitor never moves the
 * mouse. Pure, so the motion itself is unit-testable without WebGL.
 *
 *  • sway — the whole scene rocks ±0.18 rad on a ~28 s cycle.
 *  • cloudBob — the cloud bobs ±0.28 units on a ~7 s cycle.
 *  • accentSpin — the vault wheel (spokes + pine hub) turns at
 *    0.2 rad/s (~31 s per turn).
 *  • ringTurn — the orbit ring drifts at 0.08 rad/s.
 *  • glowPulse — the pine glow inside the vault breathes 0..1.
 *
 * Amplitudes are deliberately bigger than round 2 (sway 0.1, bob 0.12):
 * a 6 s pixel sample of the old motion showed essentially zero change.
 * Still small enough not to be seasick — the scene rocks, it does not
 * roll.
 */
export const IDLE_SWAY_AMPLITUDE = 0.18;
export const IDLE_SWAY_SPEED = 0.22;
export const IDLE_BOB_AMPLITUDE = 0.28;
export const IDLE_BOB_SPEED = 0.9;
export const IDLE_ACCENT_SPIN_SPEED = 0.2;
export const IDLE_RING_TURN_SPEED = 0.08;
export const IDLE_GLOW_PULSE_SPEED = 1.1;

/**
 * The floor's size (round 6, 29 Nov 2026). The round-5 floor
 * (7.4 x 4.6, centre z=0) ended at z=2.3 — 0.2 in FRONT of the camera
 * at p=1.0 (camera z=2.5) — so its surface in the lower frame sat at
 * an extreme grazing angle and the rig's red-plane probe showed it
 * ending ~66–93px short of the canvas bottom even with the canvas
 * fully visible, and vanishing once the canvas scrolled up — the
 * exit dead band. A floor that extends well behind the camera
 * (front edge z = HERO_FLOOR_Z + HERO_FLOOR_DEPTH/2 = 6.5, ~4 units
 * behind the camera at p=1.0) fills the lower frame at a moderate
 * angle, and the wider deck (12 x 10) covers the bottom corners too.
 * The warm pool is enlarged to match (8 x 8, front edge z=4.6, ~2.1
 * behind the camera). Exported so the round-6 test projects the real
 * sizes. The warm light values are unchanged.
 */
export const HERO_FLOOR_WIDTH = 12;
export const HERO_FLOOR_DEPTH = 10;
export const HERO_FLOOR_Z = 1.5;
export const HERO_POOL_SIZE = 8;

/**
 * The idle-sway scale during the dolly (round 6, 29 Nov 2026). The
 * idle sway rocks the whole scene ±0.18 rad — at 1.2 pages it wobbled
 * the rendered doorway width by hundreds of px between captures at
 * the same scroll progress (115 vs 327 vs 414 vs 835px), making the
 * acceptance unmeasurable and the door's swing wobble mid-flight.
 * The sway now fades out as the dolly progresses: 1 at p≤0.7, 0 at
 * p≥0.92, and ≤0.3 at 1.2 pages (p=0.757). The fade is a quintic so
 * the rocking is still felt through the door-swing phase and only
 * dies as the camera commits to the doorway. Pure, so the shape is
 * unit-testable. The phase boundaries (0.7/0.92) are untouched.
 */
export function vaultSwayScale(p: number): number {
    const q = Math.min(1, Math.max(0, (p - 0.7) / 0.22));
    return Math.pow(1 - q, 5);
}

export function vaultIdlePose(t: number): {
    sway: number;
    cloudBob: number;
    accentSpin: number;
    ringTurn: number;
    glowPulse: number;
} {
    return {
        sway: Math.sin(t * IDLE_SWAY_SPEED) * IDLE_SWAY_AMPLITUDE,
        cloudBob: Math.sin(t * IDLE_BOB_SPEED) * IDLE_BOB_AMPLITUDE,
        accentSpin: t * IDLE_ACCENT_SPIN_SPEED,
        ringTurn: t * IDLE_RING_TURN_SPEED,
        glowPulse: 0.5 + 0.5 * Math.sin(t * IDLE_GLOW_PULSE_SPEED),
    };
}

/**
 * The entrance assembly at elapsed time `t` (seconds since mount): the
 * vault builds itself. Pure, so it is unit-testable without WebGL.
 *
 * `progress` is the overall 0..1 assembly over ASSEMBLE_DURATION; the
 * per-part values are the same progress staggered per part (door first,
 * cloud last), each eased expo-out so the parts fly in fast and settle
 * softly. The loop multiplies each part's (1 - eased) by a fixed offset
 * vector — this is a visible build, not a fade: at t=0 the door sits
 * 2.4 units left of its hinge and the cloud 2.2 units high.
 */
export const ASSEMBLE_DURATION = 1.2;

function expoOut(x: number): number {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return 1 - Math.pow(2, -10 * x);
}

export function vaultAssemblePose(elapsed: number): {
    progress: number;
    door: number;
    ring: number;
    stack: number;
    cloud: number;
} {
    const progress = Math.min(1, Math.max(0, elapsed / ASSEMBLE_DURATION));
    const part = (start: number, dur: number) =>
        expoOut(Math.min(1, Math.max(0, (elapsed - start) / dur)));
    return {
        progress,
        door: part(0, 0.7),
        ring: part(0.1, 0.7),
        stack: part(0.2, 0.75),
        cloud: part(0.35, 0.7),
    };
}

/**
 * The slow per-layer float for one depth layer at elapsed time `t`
 * (seconds) and a fixed `phase`. Layers share the speed but never the
 * phase, so the back layer, front layer and far cloud bob out of step
 * with each other — that out-of-phase drift is what makes the depth
 * read. Pure, so it is unit-testable without WebGL.
 */
export const FLOAT_BOB_AMPLITUDE = 0.09;
export const FLOAT_BOB_SPEED = 0.7;
export const FLOAT_TILT_AMPLITUDE = 0.04;
export const FLOAT_TILT_SPEED = 0.45;

export function vaultFloatPose(t: number, phase: number): { y: number; tilt: number } {
    return {
        y: Math.sin(t * FLOAT_BOB_SPEED + phase) * FLOAT_BOB_AMPLITUDE,
        tilt: Math.sin(t * FLOAT_TILT_SPEED + phase) * FLOAT_TILT_AMPLITUDE,
    };
}

/**
 * SCALE FIX (29 Nov 2026) — the doorway never filled the viewport
 * because the canvas lived in the right grid column (~27% of a 1919px
 * viewport). The canvas is full-bleed now (Hero.tsx/CSS), so the scene
 * must frame itself against the COPY: at rest the vault sits right of
 * the copy and drifts to the centre as the copy fades out (p 0→0.35).
 * Pure, so the framing is unit-testable without WebGL.
 *
 * The offset is in world units at the door plane: the vault centre
 * sits at FRAME_REST_CENTRE of the viewport width at rest, capped so
 * the door frame's right edge stays on screen on narrow desktops.
 */
export const FRAME_REST_CENTRE = 0.74;
/** The door frame's outer half-width (jamb outer faces at |x| = 2.4). */
export const FRAME_OUTER_HALF_WIDTH = 2.4;
/** The copy has fully faded by this progress (heroScrollState). */
export const FRAME_COPY_EXIT_END = 0.35;

export function vaultFrameOffsetX(p: number, aspect: number): number {
    const q = Math.min(1, Math.max(0, p));
    const fade = 1 - Math.min(1, q / FRAME_COPY_EXIT_END);
    if (fade <= 0) return 0;
    const tanHalf = Math.tan(((CAMERA_FOV_DEG / 2) * Math.PI) / 180);
    const halfView = CAMERA_START_Z * tanHalf * aspect;
    // Target centre in NDC, capped so the frame's right edge stays on
    // screen (and never left of centre on degenerate aspects).
    const ndc = Math.max(
        0,
        Math.min(2 * (FRAME_REST_CENTRE - 0.5), 1 - FRAME_OUTER_HALF_WIDTH / halfView - 0.02),
    );
    return ndc * halfView * fade;
}

/**
 * SCALE FIX (29 Nov 2026) — the bolts loomed huge in front of the
 * camera at 04/inside: retracted (r 1.45) they sit INSIDE the doorway
 * opening, right where the camera flies through. The retraction is now
 * two stages: the bolts pull in during the bolts phase (the visible
 * mechanism, unchanged), then — as the door swings — they stow into
 * the frame (slide back out, shrink, sink), so by the time the camera
 * flies in they are inside the jambs/lintel/floor and out of the way.
 * Pure, so the stow is unit-testable without WebGL.
 */
export const BOLT_RADIUS_STOWED = 2.15;
export const BOLT_SCALE_STOWED = 0.4;
export const BOLT_Z_STOWED = -0.05;

export function vaultBoltPose(
    boltRetract: number,
    swing: number,
): { radius: number; scale: number; z: number } {
    const retract = Math.min(1, Math.max(0, boltRetract));
    const stow = Math.min(1, Math.max(0, swing));
    const pulled = BOLT_RADIUS_EXTENDED - retract * (BOLT_RADIUS_EXTENDED - BOLT_RADIUS_RETRACTED);
    return {
        radius: pulled + stow * (BOLT_RADIUS_STOWED - pulled),
        scale: 1 - stow * (1 - BOLT_SCALE_STOWED),
        z: 0.25 + stow * (BOLT_Z_STOWED - 0.25),
    };
}

/**
 * The doorway light is WARM AMBER, not pine (final fix, 28 Nov 2026).
 *
 * Browser check (28 Nov ~01:40 IST): the doorway went solid bright
 * pine-green and the floor pool was a flat pale-mint rectangle — no
 * warm light anywhere. The pine accent stays for the UI (hub, notch,
 * bolts, chapter strip); the LIGHT itself is amber/gold, the way light
 * spilling out of a vault reads. Warm in both themes: amber tints a
 * bright floor warm and glows on a dark one, where pine washed out to
 * mint on the near-white light-theme floor.
 */
export const WARM_GLOW_HEX = 0xffb347;

/**
 * The falloff of the spill volumes: bright warm amber at the doorway,
 * fading to fully transparent at the edge — never a flat rectangle.
 * Pure (no canvas, no three), so the falloff itself is unit-testable.
 */
export function glowGradientStops(): Array<{ offset: number; color: string }> {
    // ROUND 5 follow-up (29 Nov 2026, bug 4) — the falloff was too
    // fast: 0.45 alpha at offset 0.45, transparent at the edge, so
    // the floor the camera actually sees at the end of the dolly
    // (offset 0.64–0.84 of the pool radius) got almost no warm tint
    // and read as a dead pale-cream band. The falloff is slower now:
    // 0.6 at 0.45, 0.3 at 0.75 — the warm tint persists far out, so
    // the visible floor carries warm light. The centre stays 0.95
    // amber and the edge stays fully transparent (pinned by test).
    return [
        { offset: 0, color: 'rgba(255, 179, 71, 0.95)' },
        { offset: 0.45, color: 'rgba(255, 179, 71, 0.6)' },
        { offset: 0.75, color: 'rgba(255, 179, 71, 0.3)' },
        { offset: 1, color: 'rgba(255, 179, 71, 0)' },
    ];
}

function makeRadialGlowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
        for (const { offset, color } of glowGradientStops()) g.addColorStop(offset, color);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 256);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * The dial face: 100 tick marks (3.6° each) with mono numerals every ten,
 * drawn once on a canvas and wrapped onto the dial ring. Numbers increase
 * clockwise from the top, the way a real combination dial reads — the ring
 * turns counter-clockwise as the readout climbs (vaultDialPose), so the
 * number under the pine notch always matches the readout. A missing 2d
 * context (jsdom) just leaves the texture blank; the ring still renders.
 */
function makeDialTexture(ink: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        const cx = 256;
        const cy = 256;
        ctx.strokeStyle = ink;
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let n = 0; n < 100; n++) {
            const a = (n * 3.6 * Math.PI) / 180;
            const sin = Math.sin(a);
            const cos = Math.cos(a);
            const long = n % 10 === 0;
            const medium = n % 5 === 0;
            const r1 = long ? 210 : medium ? 222 : 232;
            const r2 = 248;
            ctx.lineWidth = long ? 3 : medium ? 2 : 1.5;
            ctx.beginPath();
            ctx.moveTo(cx + r1 * sin, cy - r1 * cos);
            ctx.lineTo(cx + r2 * sin, cy - r2 * cos);
            ctx.stroke();
            if (long) {
                ctx.font = '600 30px "IBM Plex Mono", monospace';
                ctx.fillText(String(n).padStart(2, '0'), cx + 186 * sin, cy - 186 * cos);
            }
        }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
}

/**
 * Round 7 (29 Nov 2026, item 5) — the file-label texture. The 1.5-page
 * rig frame showed the stack as blank abstract blocks: a tall cream
 * card, a wide cream folder, a brown slab — no file names, icons or
 * text. Each card now carries a canvas-texture label plane on its front
 * face: a file/folder glyph + the file name + a size line, in mono ink
 * on a TRANSPARENT background so the card's own colour shows through.
 * Unlit (MeshBasicMaterial) so it stays readable in the warm interior
 * light. A missing 2d context (jsdom) just leaves the texture blank,
 * like makeDialTexture.
 */
export type FileLabelGlyph = 'doc' | 'folder' | 'strip';

/**
 * Round 8 (29 Nov 2026, item c) — the portrait label's text zones as
 * fractions of the plane height from the BOTTOM (v=0 bottom, v=1 top).
 * The name + sub sit at the TOP of the texture so they clear the front
 * slab (top y≈0.9 in stack space) at close range; the glyph sits below
 * them and may be partly occluded. makeFileLabelTexture draws from
 * these; the round-8 raycast test reads them — one source of truth.
 * The old layout (glyph top, name/sub in the bottom third, v 0.20–
 * 0.375) put the text exactly where the slab occludes it (raycast:
 * name/sub 0/32 visible at p 0.85).
 */
export const PORTRAIT_LABEL_ZONES = {
    name: [0.83, 0.92],
    sub: [0.74, 0.81],
    glyph: [0.29, 0.66],
} as const;

export function makeFileLabelTexture(opts: {
    name: string;
    sub: string;
    ink: string;
    glyph: FileLabelGlyph;
}): THREE.CanvasTexture {
    const wide = opts.glyph === 'strip';
    const canvas = document.createElement('canvas');
    canvas.width = wide ? 512 : 256;
    canvas.height = wide ? 128 : 320;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        ctx.strokeStyle = opts.ink;
        ctx.fillStyle = opts.ink;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (wide) {
            // One-line strip: a small folded-corner glyph, then the
            // name and the size line, left-aligned.
            ctx.lineWidth = 4;
            ctx.strokeRect(24, 38, 40, 52);
            ctx.beginPath();
            ctx.moveTo(52, 38);
            ctx.lineTo(64, 50);
            ctx.lineTo(52, 50);
            ctx.closePath();
            ctx.stroke();
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = '600 32px "IBM Plex Mono", monospace';
            ctx.fillText(opts.name, 84, 52);
            ctx.font = '22px "IBM Plex Mono", monospace';
            ctx.fillText(opts.sub, 84, 94);
        } else {
            // Portrait card — ROUND 8 (29 Nov 2026, item c): the name
            // + sub sit at the TOP of the texture and the glyph below
            // them. The old layout (glyph top, text below) put the text
            // in the bottom third of the plane, which the front slab
            // (top y≈0.9 in stack space) occludes at close range — the
            // browser showed outline icons only, no file names. The
            // zones are PORTRAIT_LABEL_ZONES (fractions of the plane
            // height from the bottom); the drawing derives its y-values
            // from them so the layout and the raycast test share one
            // source of truth. Two text rules sit under the glyph.
            const cy = (v: number) => (1 - v) * 320;
            const [nameLo, nameHi] = PORTRAIT_LABEL_ZONES.name;
            const [subLo, subHi] = PORTRAIT_LABEL_ZONES.sub;
            const [glyphLo, glyphHi] = PORTRAIT_LABEL_ZONES.glyph;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '600 24px "IBM Plex Mono", monospace';
            ctx.fillText(opts.name, 128, cy((nameLo + nameHi) / 2));
            ctx.font = '19px "IBM Plex Mono", monospace';
            ctx.fillText(opts.sub, 128, cy((subLo + subHi) / 2));
            ctx.lineWidth = 5;
            const glyphTop = cy(glyphHi);
            const glyphBottom = cy(glyphLo);
            if (opts.glyph === 'folder') {
                // Tab (20 tall) + body, filling the glyph zone.
                const tabBottom = glyphTop + 20;
                ctx.beginPath();
                ctx.moveTo(78, tabBottom);
                ctx.lineTo(78, glyphTop);
                ctx.lineTo(112, glyphTop);
                ctx.lineTo(124, tabBottom);
                ctx.lineTo(178, tabBottom);
                ctx.lineTo(178, glyphBottom);
                ctx.lineTo(78, glyphBottom);
                ctx.closePath();
                ctx.stroke();
            } else {
                ctx.strokeRect(82, glyphTop, 92, glyphBottom - glyphTop);
                ctx.beginPath();
                ctx.moveTo(150, glyphTop);
                ctx.lineTo(174, glyphTop + 24);
                ctx.lineTo(150, glyphTop + 24);
                ctx.closePath();
                ctx.stroke();
            }
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(56, 282);
            ctx.lineTo(200, 282);
            ctx.moveTo(72, 300);
            ctx.lineTo(184, 300);
            ctx.stroke();
        }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
}

/**
 * Round 8 (29 Nov 2026, item c) — the file-label layout as data. The
 * three names are round-7 inventions; the fourth (label-stone) is a
 * consistent addition in the same style (a year-tagged media file).
 * The stone slab is the tan block below the front card — it had no
 * label by construction, so it read as a blank block. Its front face
 * (z=-0.69, y 0.1–0.5) sits BELOW the ink slab, so nothing occludes
 * it. The component loops over these; the round-8 raycast test reads
 * them — one source of truth, so a moved label cannot silently
 * desync the test. The ink flips by theme where the slab colour does.
 */
export interface StackLabelSpec {
    name: string;
    labelName: string;
    sub: string;
    glyph: FileLabelGlyph;
    ink: string;
    w: number;
    h: number;
    x: number;
    y: number;
    z: number;
    rotY: number;
}

export function stackLabelSpecs(light: boolean): StackLabelSpec[] {
    return [
        { name: 'label-tall', labelName: 'photos-2026.zip', sub: '1.2 GB · zip', glyph: 'doc', ink: '#57534e', w: 0.6, h: 0.75, x: -0.45, y: 0.9, z: -1.11, rotY: 0.1 },
        { name: 'label-folder', labelName: 'Invoices', sub: '12 files · pdf', glyph: 'folder', ink: '#57534e', w: 0.7, h: 0.875, x: 0.35, y: 0.75, z: -1.08, rotY: -0.12 },
        { name: 'label-slab', labelName: 'HCloud backup — 2026', sub: '3.4 GB', glyph: 'strip', ink: light ? '#f3f0eb' : '#57534e', w: 1.5, h: 0.375, x: 0, y: 0.7, z: -0.69, rotY: 0.06 },
        { name: 'label-stone', labelName: 'videos-2026.mp4', sub: '2.1 GB · mp4', glyph: 'strip', ink: light ? '#57534e' : '#f3f0eb', w: 1.5, h: 0.375, x: 0, y: 0.3, z: -0.69, rotY: -0.07 },
    ];
}

function isLightTheme(): boolean {
    return document.documentElement.classList.contains('light');
}

export function VaultScene({ scrollProgressRef }: { scrollProgressRef?: { current: number } }) {
    const hostRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        // Defence in depth: Hero never mounts this under reduced motion,
        // but the component itself must not animate if it ever mounts
        // there — no canvas, no frames, the poster stays the visual.
        if (isReducedMotion()) return;

        const light = isLightTheme();
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        // ROUND 8 (a) (29 Nov 2026) — exit dead band. setSize's third
        // argument is updateStyle, and it DEFAULTS to true: three.js
        // writes an inline px width/height onto the canvas, which
        // overrides the stylesheet's width/height: 100%. A stale
        // inline height — captured at mount or on a resize while the
        // host was short — locks the canvas short even though the
        // host is 100vh tall, and the ResizeObserver only heals it
        // when the host's size changes again. Live, that left a
        // growing gap between the canvas bottom and the proof bar
        // past pin release (80px @ 1.6 / 205px @ 1.7 / 435px @ 1.9)
        // while the section + proof sat exactly on the layout model
        // — and the rig cannot reproduce it (probe19: full chain
        // 998 tall, DOM band 1px), so the fix is structural, not
        // tuned to a rig measurement. Pass false: setSize still
        // sizes the DRAWING BUFFER from the host, but the DISPLAYED
        // size comes from CSS (100% of the host) and can never be
        // locked short by a JS-measured value. The onResize path
        // below does the same. Pinned by the round-8 (a) tests in
        // vaultScene.test.tsx — do not drop the false.
        renderer.setSize(host.clientWidth || 640, host.clientHeight || 420, false);
        renderer.domElement.setAttribute('aria-hidden', 'true');
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, (host.clientWidth || 640) / (host.clientHeight || 420), 0.1, 100);
        camera.position.set(0, CAMERA_START_Y, CAMERA_START_Z);
        camera.lookAt(0, 1.0, 0);

        scene.add(new THREE.AmbientLight(0xffffff, 0.9));
        const sun = new THREE.DirectionalLight(0xffffff, 1.2);
        sun.position.set(4, 6, 3);
        scene.add(sun);

        const group = new THREE.Group();
        group.name = 'scene';
        scene.add(group);

        const disposables: Array<{ dispose(): void }> = [];
        const mat = (color: number | string, opts?: { opacity?: number }) => {
            const m = new THREE.MeshStandardMaterial({
                color,
                roughness: 0.85,
                metalness: 0,
                transparent: opts?.opacity !== undefined,
                opacity: opts?.opacity ?? 1,
            });
            disposables.push(m);
            return m;
        };
        const box = (w: number, h: number, d: number, radius = 0.08) => {
            const g = new RoundedBoxGeometry(w, h, d, 2, radius);
            disposables.push(g);
            return g;
        };
        const cyl = (rTop: number, rBottom: number, h: number, segments = 48) => {
            const g = new THREE.CylinderGeometry(rTop, rBottom, h, segments);
            disposables.push(g);
            return g;
        };

        // ROUND 6 (29 Nov 2026) — the floor is enlarged (see
        // HERO_FLOOR_WIDTH/DEPTH/Z). The round-5 plane (7.4 x 4.6,
        // centre z=0) ended at z=2.3, 0.2 in front of the camera at
        // p=1.0, so its surface in the lower frame sat at an extreme
        // grazing angle and the rig's red-plane probe showed it ending
        // ~66–93px short of the canvas bottom even with the canvas
        // fully visible, and vanishing once the canvas scrolled up —
        // the exit dead band. The cream colour is restored here (the
        // red was a temporary diagnostic, not the fix).
        const plane = new THREE.Mesh(
            box(HERO_FLOOR_WIDTH, 0.18, HERO_FLOOR_DEPTH, 0.09),
            mat(light ? 0xefeae2 : 0x221f1b, {}),
        );
        plane.name = 'plane';
        plane.material.roughness = 1;
        plane.position.y = -0.09;
        plane.position.z = HERO_FLOOR_Z;
        group.add(plane);

        // ── The vault interior (behind the door) ─────────────────────────
        // A dark recessed disc + the file stack that lives inside the
        // vault. Closed door hides all of it; the door swinging open
        // reveals the stack lit by the warm amber glow. Grouped so the whole
        // interior flies in as one assembly part.
        //
        // VISIBILITY FIX (28 Nov 2026) — the old room was 0.28 deep
        // (door back at z −0.44, back wall at −0.55) while the stack
        // slabs were 1.5–1.6 deep, so the stack poked THROUGH the closed
        // door. The room is now real: back wall at z −1.55, slabs 0.9
        // deep at z −1.0 (fronts at −0.55, clearing the door back by
        // 0.11). The back wall carries a warm amber emissive that ramps
        // with the swing (final fix: pine read as flat mint — the light
        // is amber now), so the interior glows warm instead of reading
        // as a black hole with a green dot.
        const stackGroup = new THREE.Group();
        stackGroup.name = 'stack';
        group.add(stackGroup);

        const interiorMat = mat(light ? 0x201c18 : 0x121110, {});
        interiorMat.emissive.setHex(WARM_GLOW_HEX);
        interiorMat.emissiveIntensity = 0;
        // ROUND 5 (29 Nov 2026) — the disc is built from
        // INTERIOR_DISC_RADIUS (2.2 then, 2.5 from round 6), the shared
        // constant the ray-trace helper measures. The old literal 1.62
        // was narrower than the doorway opening (±1.9), so the interior
        // read as a small amber circle inside a wider frame; at 2.2 it
        // fills the whole doorway (edges hide behind the jambs/lintel/
        // floor). Round 6 enlarged it to 2.5: at 1.2 pages the disc,
        // not the doorway, is the bottleneck, and 2.5 spans ~0.79 of
        // the viewport there.
        const interior = new THREE.Mesh(
            cyl(INTERIOR_DISC_RADIUS, INTERIOR_DISC_RADIUS, 0.1),
            interiorMat,
        );
        interior.name = 'interior';
        interior.rotation.x = Math.PI / 2;
        interior.position.set(0, 1.8, -1.55);
        stackGroup.add(interior);

        // Two rounded file slabs, stacked slightly rotated, inside the vault.
        // ROUND 5 (29 Nov 2026) — smaller (1.7 each, from the exported
        // constants) and deeper (z −1.15), so the stack stays readable
        // and inside the frame at the end of the dolly instead of
        // becoming an unreadable giant brown slab.
        const slabStone = new THREE.Mesh(
            box(STACK_SLAB_STONE_WIDTH, 0.4, 0.9),
            mat(light ? 0x8a8378 : 0x3a352f),
        );
        slabStone.name = 'slab-stone';
        slabStone.position.set(0, 0.3, -1.15);
        slabStone.rotation.y = -0.07;
        stackGroup.add(slabStone);

        // A cream page strip on the stone slab, so the slab reads as a
        // file (a page) instead of a flat brown rectangle at close range.
        const slabPage = new THREE.Mesh(box(1.5, 0.06, 0.7), mat(0xf3f0eb));
        slabPage.name = 'slab-page';
        slabPage.position.set(0, 0.53, -1.15);
        slabPage.rotation.y = -0.07;
        stackGroup.add(slabPage);

        const slabInk = new THREE.Mesh(
            box(STACK_SLAB_INK_WIDTH, 0.4, 0.9),
            mat(light ? 0x2e2a24 : 0xf2efe9),
        );
        slabInk.name = 'slab-ink';
        slabInk.position.set(0, 0.7, -1.15);
        slabInk.rotation.y = 0.06;
        stackGroup.add(slabInk);

        // Upright folder: a rounded box + a smaller tab box on top, cream.
        const folder = new THREE.Mesh(box(0.9, 1.2, 0.12, 0.06), mat(0xf3f0eb));
        folder.name = 'folder';
        folder.position.set(0.35, 0.75, -1.15);
        folder.rotation.y = -0.12;
        stackGroup.add(folder);
        const tab = new THREE.Mesh(box(0.4, 0.15, 0.12, 0.05), mat(0xf3f0eb));
        tab.name = 'folder-tab';
        tab.position.set(0.15, 1.4, -1.15);
        tab.rotation.y = -0.12;
        stackGroup.add(tab);

        // A second, taller upright document in the middle of the stack,
        // so the payoff fills the doorway instead of hugging the floor.
        const fileTall = new THREE.Mesh(box(0.7, 1.5, 0.06, 0.04), mat(0xffffff));
        fileTall.name = 'file-tall';
        fileTall.position.set(-0.45, 0.9, -1.15);
        fileTall.rotation.y = 0.1;
        stackGroup.add(fileTall);

        // Document chip leaning against the stack, white.
        const chip = new THREE.Mesh(box(0.6, 0.85, 0.05, 0.04), mat(0xffffff));
        chip.name = 'chip';
        chip.position.set(-0.6, 0.55, -1.15);
        chip.rotation.set(0.08, 0.25, 0.14);
        stackGroup.add(chip);

        // ROUND 7 (29 Nov 2026, item 5) — file labels. The 1.5-page
        // frame showed the stack as blank abstract blocks, so each
        // card carries a canvas-texture label plane 0.01 in front of
        // its front face, with the same position/rotation as the card:
        // a tall document, a folder, and a strip on the ink slab. The
        // ink contrasts with the card in both themes (the tall card and
        // the folder are white/cream in both; the ink slab is dark in
        // light mode and cream in dark mode, so its ink flips). Unlit
        // MeshBasicMaterial, transparent so the card shows through.
        const addLabel = (
            name: string,
            tex: THREE.CanvasTexture,
            w: number,
            h: number,
            x: number,
            y: number,
            z: number,
            rotY: number,
        ) => {
            const labelMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
            disposables.push(tex, labelMat);
            const labelGeo = new THREE.PlaneGeometry(w, h);
            disposables.push(labelGeo);
            const label = new THREE.Mesh(labelGeo, labelMat);
            label.name = name;
            label.position.set(x, y, z);
            label.rotation.y = rotY;
            stackGroup.add(label);
        };
        for (const spec of stackLabelSpecs(light)) {
            addLabel(
                spec.name,
                makeFileLabelTexture({ name: spec.labelName, sub: spec.sub, ink: spec.ink, glyph: spec.glyph }),
                spec.w,
                spec.h,
                spec.x,
                spec.y,
                spec.z,
                spec.rotY,
            );
        }

        // ── The thick doorway (ritual follow-up) ───────────────────────
        // A real vault door sits in a wall, not on a flat panel: two
        // jambs + a lintel, 0.6 deep, so the door is recessed inside the
        // frame and swings OUT of it. The door centre is (0, 1.8) with
        // outer radius 1.84; the opening clears it by ~0.06 on every
        // side. The frame flies in with the ring part on assembly.
        const frameGroup = new THREE.Group();
        frameGroup.name = 'door-frame';
        group.add(frameGroup);
        const frameMat = mat(light ? 0x8a8378 : 0x3a352f);
        const jambLeft = new THREE.Mesh(box(0.5, 4.4, 0.6), frameMat);
        jambLeft.name = 'frame-jamb-left';
        jambLeft.position.set(-2.15, 1.8, -0.3);
        frameGroup.add(jambLeft);
        const jambRight = new THREE.Mesh(box(0.5, 4.4, 0.6), frameMat);
        jambRight.name = 'frame-jamb-right';
        jambRight.position.set(2.15, 1.8, -0.3);
        frameGroup.add(jambRight);
        const lintel = new THREE.Mesh(box(4.8, 0.5, 0.6), frameMat);
        lintel.name = 'frame-lintel';
        lintel.position.set(0, 4.05, -0.3);
        frameGroup.add(lintel);

        // ── The four bolts (ritual follow-up) ──────────────────────────
        // They live in the FRAME, not on the door: extended, their centres
        // sit out at the frame (r ≈ 2.0) and their ends bite into the
        // jambs/lintel; retracted (r ≈ 1.45) they tuck behind the door
        // ring. The loop slides them radially as boltRetract goes 0→1
        // in the bolts phase — the mechanism before the move.
        //
        // VISIBILITY FIX (28 Nov 2026) — the old bolts were invisible:
        // same stone grey as the door ring (0x57534E light / 0xd8d2c6
        // dark), 0.3 × 0.55, buried in the ring/frame z-range so most
        // of each bar was occluded. They are now PINE with a slight
        // emissive (the mechanism accent — nothing else in the scene
        // is pine except the hub and the notch), 0.42 × 0.7 × 0.45, and
        // seated PROUD of the frame face (local z 0.25 → absolute z 0,
        // the frame face itself) so the whole bar reads as a locking
        // bar on the surface, crossing the ring and the jamb.
        const boltsGroup = new THREE.Group();
        boltsGroup.name = 'door-bolts';
        boltsGroup.position.set(0, 1.8, -0.25);
        group.add(boltsGroup);
        const boltDirs: Array<[number, number]> = [
            [0, 1], // top
            [1, 0], // right
            [0, -1], // bottom
            [-1, 0], // left
        ];
        const boltMat = new THREE.MeshStandardMaterial({
            color: light ? 0x15803d : 0x4ade80,
            roughness: 0.5,
            metalness: 0.3,
            emissive: light ? 0x15803d : 0x4ade80,
            emissiveIntensity: 0.35,
        });
        disposables.push(boltMat);
        const bolts: Array<{ mesh: THREE.Mesh; dirX: number; dirY: number }> = [];
        for (const [dirX, dirY] of boltDirs) {
            const bolt = new THREE.Mesh(box(0.42, 0.7, 0.45, 0.05), boltMat);
            bolt.name = 'door-bolt';
            // Long axis radial: the vertical bolts stand as-is, the
            // horizontal ones rotate 90°.
            if (dirX !== 0) bolt.rotation.z = Math.PI / 2;
            bolt.position.set(dirX * BOLT_RADIUS_EXTENDED, dirY * BOLT_RADIUS_EXTENDED, 0.25);
            boltsGroup.add(bolt);
            bolts.push({ mesh: bolt, dirX, dirY });
        }

        // The dial face (ritual follow-up): 100 tick marks + mono numerals
        // every ten, drawn on a canvas and wrapped onto the dial ring.
        // Ink matches the door metal so the dial reads in both themes.
        const dialTexture = makeDialTexture(light ? '#57534e' : '#d8d2c6');
        disposables.push(dialTexture);

        // ── The vault door (the hero) ────────────────────────────────────
        // A circular door standing upright, hinged on its left side. The
        // pivot group sits at the hinge; every door part is offset +1.7
        // in x from it, so rotating the pivot swings the door open on
        // the hinge — outward, toward the viewer, the way a real bank
        // vault door swings, so it never clips the stack inside. The
        // door is recessed 0.25 into the thick frame (z -0.25), not
        // pasted on its face.
        const doorPivot = new THREE.Group();
        doorPivot.name = 'door-pivot';
        doorPivot.position.set(-1.7, 1.8, 0);
        group.add(doorPivot);

        // Outer ring: a torus facing the camera, stone in light, pale in dark.
        const ringGeo = new THREE.TorusGeometry(1.7, 0.14, 12, 64);
        disposables.push(ringGeo);
        const doorRing = new THREE.Mesh(ringGeo, mat(light ? 0x57534e : 0xd8d2c6));
        doorRing.name = 'door-ring';
        doorRing.position.set(1.7, 0, 0);
        doorPivot.add(doorRing);

        // Inner disc: the door face itself — a HEAVY slab, 0.34 thick,
        // not a flat panel.
        //
        // VISIBILITY FIX (28 Nov 2026) — the door read as "the circular
        // dial disc swinging edge-on": the old disc was 0.14 thick with
        // one material all over. The disc is now 0.34 thick and carries
        // a material array [edge, face, face]: the edge band is a
        // different, darker steel from the face, so the swing reads as
        // a thick vault door turning on its hinge. Eight rivet studs on
        // the ring (below) complete the reading.
        const doorFaceMat = mat(light ? 0xd8d2c6 : 0x3a352f);
        const doorEdgeMat = mat(light ? 0x3a352f : 0x8a8378);
        const doorDisc = new THREE.Mesh(cyl(1.56, 1.56, 0.34), [doorEdgeMat, doorFaceMat, doorFaceMat]);
        doorDisc.name = 'door-disc';
        doorDisc.rotation.x = Math.PI / 2;
        doorDisc.position.set(1.7, 0, -0.02);
        doorPivot.add(doorDisc);

        // The numbered dial ring (ritual follow-up): a canvas-textured
        // annulus on the door face, in its OWN group — NOT in the wheel.
        //
        // VISIBILITY FIX finding 5 (28 Nov 2026) — the wheel's idle
        // spin rotated the numbered ring under the notch while the strip
        // readout stayed put, so the dial visibly disagreed with its own
        // readout. The ring turns ONLY with scroll.dialAngle now; the
        // handle (spokes + hub) keeps the idle spin. The ring sits just
        // proud of the thick disc's face (door-local z 0.20 vs the face
        // at 0.15).
        const dialGroup = new THREE.Group();
        dialGroup.name = 'dial-ring-group';
        dialGroup.position.set(1.7, 0, 0.26);
        doorPivot.add(dialGroup);
        const dialRingGeo = new THREE.RingGeometry(0.95, 1.5, 64);
        disposables.push(dialRingGeo);
        const dialRingMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: dialTexture,
            transparent: true,
            roughness: 0.9,
            metalness: 0,
            // ROUND 6 (29 Nov 2026) — DoubleSide. This flat annulus
            // faces the camera at rest, but as the door swings open
            // the camera ends up looking at its BACK face (dot product
            // of the dial normal with the view direction is −0.434 at
            // p=0.8) — with the default single-sided material the ring
            // is culled and the wheel/dial vanishes 1.0–1.2 pages as
            // the doorway opens, while the spokes/hub (closed
            // geometry) stay. The other materials stay single-sided:
            // the spill-door card and the pool face the camera
            // throughout the ritual.
            side: THREE.DoubleSide,
        });
        disposables.push(dialRingMat);
        const dialRing = new THREE.Mesh(dialRingGeo, dialRingMat);
        dialRing.name = 'dial-ring';
        dialRing.position.set(0, 0, -0.06);
        dialGroup.add(dialRing);

        // The wheel: 6 spokes (3 bars through the hub) + hub + the ONE
        // pine accent as the hub cap. The wheel turns slowly on idle —
        // a vault dial that never quite sits still — and the scroll
        // turns it further as the dial phase advances (dialAngle).
        // It sits in front of the thick disc (door-local z 0.26, face
        // at 0.15) so the spokes clear the dial ring at 0.20.
        const wheel = new THREE.Group();
        wheel.name = 'door-wheel';
        wheel.position.set(1.7, 0, 0.26);
        doorPivot.add(wheel);
        const spokeMat = mat(light ? 0x57534e : 0xd8d2c6);
        for (let i = 0; i < 3; i++) {
            const spoke = new THREE.Mesh(box(0.16, 2.9, 0.07, 0.05), spokeMat);
            spoke.name = 'door-spoke';
            spoke.rotation.z = (i * Math.PI) / 3;
            wheel.add(spoke);
        }
        const hub = new THREE.Mesh(cyl(0.34, 0.34, 0.16, 32), mat(light ? 0x57534e : 0xd8d2c6));
        hub.name = 'door-hub';
        hub.rotation.x = Math.PI / 2;
        hub.position.set(0, 0, 0.06);
        wheel.add(hub);
        const pineHub = new THREE.Mesh(cyl(0.2, 0.2, 0.2, 32), mat(light ? 0x15803d : 0x4ade80));
        pineHub.name = 'pine-hub';
        pineHub.rotation.x = Math.PI / 2;
        pineHub.position.set(0, 0, 0.12);
        wheel.add(pineHub);

        // The pine notch (ritual follow-up): fixed to the DOOR, not the
        // wheel, at 12 o'clock just above the dial ring. The dial turns
        // under it; the number at the notch is the readout. It sits in
        // front of the dial ring (door-local z 0.26 vs the ring at 0.20).
        const dialNotch = new THREE.Mesh(box(0.1, 0.18, 0.08, 0.03), mat(light ? 0x15803d : 0x4ade80));
        dialNotch.name = 'dial-notch';
        dialNotch.position.set(1.7, 1.58, 0.26);
        doorPivot.add(dialNotch);

        // Eight rivet studs on the door ring (visibility fix, 28 Nov
        // 2026): small steel studs at r 1.70, proud of the ring's front
        // face, offset 22.5° so they sit between the bolts (0/90/180/
        // 270°) and the spokes (0/60/120°). They swing with the door
        // (children of the pivot, not the wheel) and make the swing read
        // as a heavy riveted door, not a flat disc.
        for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4 + Math.PI / 8;
            const rivet = new THREE.Mesh(cyl(0.055, 0.055, 0.08, 16), spokeMat);
            rivet.name = 'door-rivet';
            rivet.rotation.x = Math.PI / 2;
            rivet.position.set(1.7 + 1.7 * Math.cos(a), 1.7 * Math.sin(a), 0.2);
            doorPivot.add(rivet);
        }

        // The warm amber glow: a point light inside the vault, dark while
        // the door is closed, flooding out as the door opens.
        //
        // VISIBILITY FIX finding 2 (28 Nov 2026) — the old light sat
        // fixed inside the vault (z −0.45) at intensity ≤2.65, on top of
        // ambient 0.9 + sun 1.2, so no spill ever read. The light now
        // TRAVELS out of the doorway as the door opens (z −1.0 → +0.65,
        // set in the loop) and floods to intensity 9, and two gradient
        // volumes make the spill visible on the floor and in the doorway.
        //
        // FINAL FIX (28 Nov 2026) — the light is WARM AMBER, not pine:
        // the browser check saw a solid bright pine-green doorway and a
        // flat pale-mint pool. The pine accent stays for the UI; the
        // light itself is amber/gold.
        const glowLight = new THREE.PointLight(WARM_GLOW_HEX, 0, 9, 1.2);
        glowLight.position.set(0, 2.6, -1.0);
        scene.add(glowLight);

        // The spill volumes (visibility fix, 28 Nov 2026): warm radial-
        // gradient cards whose opacity tracks the swing — a pool of light
        // on the floor in front of the door, and a glow card filling the
        // doorway. They live in the scene (world space, not the turning
        // group), so the pool stays on the floor while the vault turns.
        // Opacity 0 until the door starts opening.
        //
        // FINAL FIX (28 Nov 2026) — the old volumes were FLAT additive
        // pine cards: additive blending on a near-white floor can only
        // wash toward white (pale mint), and a uniform opacity has no
        // falloff at all. They are now radial-gradient textures (bright
        // warm amber at the doorway, fading outward) with NORMAL
        // blending, so the pool reads as warm light on a bright floor
        // too — and the falloff is real.
        const glowTexture = makeRadialGlowTexture();
        disposables.push(glowTexture);
        const spillPoolMat = new THREE.MeshBasicMaterial({
            map: glowTexture,
            transparent: true,
            opacity: 0,
            blending: THREE.NormalBlending,
            depthWrite: false,
        });
        disposables.push(spillPoolMat);
        // ROUND 5 (29 Nov 2026, bug 4) — the pool is 5.0 wide now, not
        // 3.2: at the end of the dolly the pool's bright centre sat
        // below the camera's view (its centre ~46° down, the view
        // reaching only ~33°), so the lower view was bare cream floor
        // reading as a dead band. At 5.0 the gradient's falloff reaches
        // into the visible lower view — warm light with falloff, not
        // empty cream. (The warm light VALUES are untouched: same amber
        // colour, same intensity, same opacities.)
        //
        // ROUND 6 (29 Nov 2026) — 5.0 → HERO_POOL_SIZE (8.0). The
        // round-5 pool's front edge was z=3.1, only 0.6 behind the
        // camera at p=1.0, so the warm tint still ran out before the
        // lower frame was filled; at 8.0 the front edge is z=4.6,
        // ~2.1 behind the camera, and the pool covers the bottom of
        // the frame with the warm gradient. Same values, same
        // opacities — only the size.
        const spillPoolGeo = new THREE.PlaneGeometry(HERO_POOL_SIZE, HERO_POOL_SIZE);
        disposables.push(spillPoolGeo);
        const spillPool = new THREE.Mesh(spillPoolGeo, spillPoolMat);
        spillPool.name = 'spill-pool';
        spillPool.rotation.x = -Math.PI / 2;
        spillPool.position.set(0, 0.02, 0.6);
        scene.add(spillPool);
        const spillDoorMat = new THREE.MeshBasicMaterial({
            map: glowTexture,
            transparent: true,
            opacity: 0,
            blending: THREE.NormalBlending,
            depthWrite: false,
        });
        disposables.push(spillDoorMat);
        const spillDoorGeo = new THREE.PlaneGeometry(3.4, 3.4);
        disposables.push(spillDoorGeo);
        const spillDoor = new THREE.Mesh(spillDoorGeo, spillDoorMat);
        spillDoor.name = 'spill-door';
        spillDoor.position.set(0, 1.8, -0.5);
        scene.add(spillDoor);

        // ROUND 5 (29 Nov 2026, bug 6b) — the clouds are GONE. The
        // main cloud (three white puffs bobbing above the lintel) read
        // as three odd white spheres sitting on the vault frame at
        // 0.6–0.8 pages, and the far cloud did the same higher up.
        // The vault door needs no cloud motif; the orbit ring and the
        // dust carry the atmosphere. vaultIdlePose / vaultAssemblePose
        // keep their cloud fields (their tests pass untouched) — only
        // the meshes are removed.
        // (No cloud, no far cloud: this space intentionally left empty.)

        // ── Supporting layers (dimmer, pushed back) ──────────────────────
        // The round 2 depth layers stay, but the door is the hero now:
        // the orbit ring circles the door, the back cards float further
        // out to the sides, the foreground card overlaps the door's
        // lower edge, and the dust sits behind it all.
        // Layers are created after the door on purpose: the door is
        // named, so tests find parts by name, not creation order.

        // Orbit ring around the door, tilted like a Saturn ring. It sits
        // BEHIND the frame (z -0.9) so it never pierces the jambs — the
        // frame reads as a wall in front of it, which is the depth.
        const orbitGeo = new THREE.TorusGeometry(2.6, 0.02, 8, 96);
        disposables.push(orbitGeo);
        const ring = new THREE.Mesh(orbitGeo, mat(light ? 0x8a8378 : 0x4a443c));
        ring.name = 'orbit-ring';
        ring.position.set(0, 1.8, -0.9);
        ring.rotation.x = Math.PI / 2 - 0.35;
        group.add(ring);

        // Back layer: two dim file cards, far behind the door (z -1.3).
        const backLayer = new THREE.Group();
        backLayer.name = 'back-layer';
        backLayer.position.z = -1.3;
        group.add(backLayer);
        const backCardA = new THREE.Mesh(box(1.5, 1.9, 0.08, 0.05), mat(light ? 0x8a8378 : 0x3a352f, { opacity: 0.85 }));
        backCardA.name = 'back-card';
        backCardA.position.set(-2.6, 1.3, 0);
        backCardA.rotation.set(0, 0.3, -0.06);
        backLayer.add(backCardA);
        const backCardB = new THREE.Mesh(box(1.2, 1.5, 0.08, 0.05), mat(light ? 0xd8d2c6 : 0x2a2620, { opacity: 0.85 }));
        backCardB.name = 'back-card';
        backCardB.position.set(2.7, 1.6, 0);
        backCardB.rotation.set(0, -0.35, 0.05);
        backLayer.add(backCardB);

        // Front layer: one large foreground card overlapping the door's
        // lower edge, with a small pine tab that carries the accent
        // into the foreground. ROUND 5 (29 Nov 2026, bug 3) — the tab's
        // material is created with { opacity: 1 } so it is transparent
        // and the loop can fade it out during the dolly; without an
        // opacity option the mat helper leaves transparent:false and
        // the opacity drive is a no-op (that is how the green tab
        // lingered at the right canvas edge at 04/inside).
        const frontLayer = new THREE.Group();
        frontLayer.name = 'front-layer';
        frontLayer.position.z = 1.1;
        group.add(frontLayer);
        const frontCard = new THREE.Mesh(box(2.0, 1.3, 0.07, 0.05), mat(light ? 0xfaf8f5 : 0x2e2a24, { opacity: 0.95 }));
        frontCard.name = 'front-card';
        frontCard.position.set(2.1, 0.55, 0);
        frontCard.rotation.set(0, -0.18, 0.05);
        frontLayer.add(frontCard);
        const frontTab = new THREE.Mesh(box(0.5, 0.16, 0.09, 0.04), mat(light ? 0x15803d : 0x4ade80, { opacity: 1 }));
        frontTab.name = 'front-tab';
        frontTab.position.set(1.55, 1.26, 0.03);
        frontTab.rotation.set(0, -0.18, 0.05);
        frontLayer.add(frontTab);

        // (No far cloud: removed with the main cloud in round 5 — see above.)

        // Particle field: 28 deterministic dust motes in a volume around
        // the vault. Positions come from a fixed hash, not Math.random,
        // so the field is identical on every load.
        const particleCount = 28;
        const particlePositions = new Float32Array(particleCount * 3);
        for (let i = 0; i < particleCount; i++) {
            const h = (n: number) => {
                const s = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
                return s - Math.floor(s);
            };
            particlePositions[i * 3] = -4 + h(1) * 8;
            particlePositions[i * 3 + 1] = 0.2 + h(2) * 4.3;
            particlePositions[i * 3 + 2] = -2 + h(3) * 3.5;
        }
        const particleGeo = new THREE.BufferGeometry();
        particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(particlePositions, 3));
        disposables.push(particleGeo);
        const particleMat = new THREE.PointsMaterial({
            color: 0x57534e,
            size: 0.045,
            transparent: true,
            opacity: 0.55,
            sizeAttenuation: true,
        });
        disposables.push(particleMat);
        const particles = new THREE.Points(particleGeo, particleMat);
        group.add(particles);

        // Pointer parallax targets. The idle drift in the loop covers
        // touch devices too — there is no separate near-still path.
        const target = { x: 0, y: 0 };
        const hasPointer = window.matchMedia('(pointer: fine)').matches;
        const onPointerMove = (e: PointerEvent) => {
            target.y = (e.clientX / window.innerWidth - 0.5) * 0.24;
            target.x = (e.clientY / window.innerHeight - 0.5) * 0.12;
        };
        if (hasPointer) window.addEventListener('pointermove', onPointerMove);

        // Render on demand: only while the hero is in view and the tab is visible.
        let inView = true;
        let raf = 0;
        let running = false;
        let disposed = false;
        const startLoop = () => {
            if (disposed || running) return;
            running = true;
            raf = requestAnimationFrame(loop);
        };
        const io = new IntersectionObserver(([entry]) => {
            inView = entry.isIntersecting;
            if (inView) startLoop();
        });
        io.observe(host);

        const clock = new THREE.Clock();
        const loop = () => {
            if (disposed) {
                running = false;
                return;
            }
            if (!inView || document.visibilityState !== 'visible') {
                // Paused off-screen / hidden: stop the chain; the observer
                // / visibility listener restarts it.
                running = false;
                return;
            }
            const t = clock.getElapsedTime();
            // Idle drift runs on its own; mouse parallax rides on top of
            // it. The touch-only drift it replaces was invisible for the
            // same reason the old bob was — one slow sway for every device.
            const pose = vaultIdlePose(t);
            const assemble = vaultAssemblePose(t);
            // Scroll-linked pose: how far the hero has scrolled away.
            // When the scroll track passes its progress ref, read it —
            // a pinned/sticky hero's rect does not move while pinned,
            // so the rect would report 0 for the whole pin. Otherwise
            // compute from the host's own bounding rect (works under
            // Lenis too — Lenis scrolls the window, so the rect moves
            // with it). Guard the zero-height case (jsdom / not yet laid
            // out) to progress 0.
            const scrollP = scrollProgressRef
                ? Math.min(1, Math.max(0, scrollProgressRef.current))
                : (() => {
                      const rect = host.getBoundingClientRect();
                      return rect.height > 0 ? Math.min(1, Math.max(0, -rect.top / rect.height)) : 0;
                  })();
            // The ritual state: dial → bolts → swing → dolly, one 0–1
            // progress. The Hero chapter strip reads the same pure
            // function, so strip and scene never disagree.
            const scroll = vaultRitualState(scrollP);
            const backFloat = vaultFloatPose(t, 0);
            const frontFloat = vaultFloatPose(t, 2.1);
            // (No farFloat: the far cloud was removed in round 5.)
            // SCALE FIX (29 Nov 2026) — the canvas is full-bleed now, so
            // the scene frames itself against the copy: the vault sits
            // right of the copy at rest and drifts to the centre as the
            // copy fades. The camera stays at x=0 looking at x=0; the
            // group carries the offset, so the vault rotates around its
            // own centre.
            group.position.x = vaultFrameOffsetX(scrollP, camera.aspect);
            // ROUND 5 (29 Nov 2026) — the turn lerp is 0.12, not 0.05:
            // the scene read the spring-smoothed progress AND lerped
            // its rotation at 0.05/frame, so during continuous scrolling
            // it trailed the strip (which reads RAW progress) by up to
            // ~0.1 in p — the strip could say "inside" while the scene
            // was still mid-dolly. The ref now reads RAW progress (Hero)
            // and the turn tracks it tightly; the pointer sway is still
            // smoothed by the lerp, so the motion stays soft.
            //
            // ROUND 6 (29 Nov 2026) — the lerps tighten again
            // (turn 0.12 → 0.25, pitch 0.05 → 0.12) and the idle sway
            // fades with the dolly (vaultSwayScale). The lag test
            // (jump p=0.6→0.8) showed the disc still widening
            // 178→250→492→662px over 100–1200ms after the scroll had
            // settled — partly the door looming in the way (now fixed
            // by the 120° swing), partly these two lerps (at 0.12 a
            // 0.25-rad turn step still takes ~14 frames to converge;
            // at 0.25 it takes ~6). The pose itself is now smooth —
            // the lerps were double-smoothing a progress value that is
            // already raw. And the sway: at ±0.18 rad it wobbled the
            // rendered doorway width by hundreds of px between
            // captures at the same p, so it fades out as the camera
            // commits to the doorway (1 at p≤0.7, 0 at p≥0.92).
            const sway = pose.sway * vaultSwayScale(scrollP);
            group.rotation.y += (target.y + sway + scroll.turn - group.rotation.y) * 0.25;
            group.rotation.x += (target.x - group.rotation.x) * 0.12;
            group.scale.setScalar(scroll.scale);
            // FINAL FIX (28 Nov 2026) — the camera FLIES to the doorway:
            // it descends to door-centre height (cameraY 3.4 → 2.0) as it
            // dollies in, so the entry is level instead of a 43° top-down
            // view, and the look target drops with it to centre the lit
            // stack. The pose comes from vaultRitualState — one pure
            // source of truth, pinned by projectedInteriorWidth.
            camera.position.set(0, scroll.cameraY, CAMERA_START_Z - scroll.dolly);
            camera.lookAt(0, scroll.lookY, 0);
            // Entrance assembly: every part flies in from its offset and
            // settles; the (1 - eased) factor is 0 once assembled, so the
            // steady state is exactly the base pose.
            doorPivot.position.set(
                -1.7 + (1 - assemble.door) * -2.4,
                1.8 + (1 - assemble.door) * 1.8,
                -0.25 + (1 - assemble.door) * -1.0,
            );
            // Negative: the door swings OUTWARD on its hinge, toward the
            // viewer — the way a real vault door opens — and starts the
            // assembly swung partway out, closing into place.
            doorPivot.rotation.y = -scroll.doorAngle - (1 - assemble.door) * 0.8;
            // The dial: the numbered ring turns ONLY with the scroll —
            // the idle spin never moves the number under the notch
            // (visibility fix finding 5, 28 Nov 2026). The handle
            // (spokes + hub) keeps the idle spin on top of the dial turn.
            dialGroup.rotation.z = scroll.dialAngle;
            wheel.rotation.z = pose.accentSpin + scroll.dialAngle;
            // The thick frame and the bolts arrive with the ring part.
            frameGroup.position.set(0, (1 - assemble.ring) * 2.2, (1 - assemble.ring) * -1.2);
            boltsGroup.position.set(
                0,
                1.8 + (1 - assemble.ring) * 2.2,
                -0.25 + (1 - assemble.ring) * -1.2,
            );
            // The bolts slide radially: extended into the frame at
            // rest, retracted behind the door ring once the bolts phase
            // has run — and then, as the door swings, they STOW into
            // the frame (slide back out, shrink, sink), so they are out
            // of the doorway before the camera flies in. They sit proud
            // of the frame face (local z 0.25) at rest, so the whole bar
            // reads as a locking bar on the surface.
            //
            // SCALE FIX (29 Nov 2026) — the old code stopped at the
            // retraction (r 1.45), which left the bolts INSIDE the
            // doorway opening: at 04/inside they loomed huge in front
            // of the camera, framing/obscuring the file stack. The
            // stow (vaultBoltPose, driven by the eased swing) clears
            // them before the dolly starts.
            const boltPose = vaultBoltPose(scroll.boltRetract, scroll.glow);
            for (const { mesh, dirX, dirY } of bolts) {
                mesh.position.set(dirX * boltPose.radius, dirY * boltPose.radius, boltPose.z);
                mesh.scale.setScalar(boltPose.scale);
            }
            ring.position.set(0, 1.8 + (1 - assemble.ring) * 2.2, -0.9 + (1 - assemble.ring) * -1.2);
            ring.rotation.x = Math.PI / 2 - 0.35 + (1 - assemble.ring) * 0.6;
            ring.rotation.z = pose.ringTurn;
            stackGroup.position.set(0, (1 - assemble.stack) * -1.4, (1 - assemble.stack) * -1.0);
            // (No cloud: removed in round 5 — the puffs read as white
            // spheres on the frame.)
            // Warm amber light spilling out of the vault as the door
            // opens. The light TRAVELS out of the doorway (z −1.0 inside
            // the room → +0.65 in front of the door) and floods to
            // intensity 9 — the spill must read on the frame and the
            // floor, not just change a value inside a black hole
            // (visibility fix finding 2, 28 Nov 2026). The gradient
            // spill volumes and the interior back wall's warm emissive
            // ramp with the same glow, so the interior lights up warm
            // instead of staying black (finding 3).
            //
            // FINAL FIX (28 Nov 2026) — the idle pulse is GATED by the
            // glow: the old `+ glowPulse × 0.2` leaked light through the
            // closed door (no shadow maps) onto the floor, so a faint
            // pool was already visible BEFORE the door opened. The pulse
            // now only breathes on top of the open light — exactly zero
            // while the door is closed.
            glowLight.position.set(0, 2.6 - scroll.glow * 0.4, -1.0 + scroll.glow * 1.65);
            glowLight.intensity = scroll.glow * (9 + pose.glowPulse * 0.5);
            // ROUND 5 follow-up (29 Nov 2026, bug 4) — the pool was
            // too faint where the camera actually looks (0.5 peak, and
            // the old fast falloff left almost nothing at the visible
            // floor): the lower view read as flat cream. The pool now
            // peaks at 0.65 with the slower falloff, so the visible
            // floor carries a warm tint. The door card stays 0.35 —
            // it fills the doorway, already bright.
            spillPoolMat.opacity = scroll.glow * 0.65;
            spillDoorMat.opacity = scroll.glow * 0.35;
            interiorMat.emissiveIntensity = scroll.glow * 0.7;
            // Depth layers: spread apart on scroll, bob out of phase idle.
            // They also start spread wide and close in during assembly.
            backLayer.position.x = -scroll.spread - (1 - assemble.stack) * 1.4;
            backLayer.position.y = backFloat.y;
            backLayer.rotation.z = backFloat.tilt;
            frontLayer.position.x = scroll.spread + (1 - assemble.stack) * 1.4;
            frontLayer.position.y = frontFloat.y;
            frontLayer.rotation.z = frontFloat.tilt;
            // ROUND 5 (29 Nov 2026, bug 3) — the depth layers FADE OUT
            // during the dolly (p 0.7–0.85) and hide at the end. The
            // front layer's pine tab was the green block at the right
            // canvas edge at 04/inside (the stowed bolts were inside the
            // jambs — the tab on the foreground card was the green), and
            // the back cards lingered at the left edge. Fading them (not
            // just moving them) guarantees no green at any canvas edge
            // once the camera is inside; visible=false at the end so
            // nothing transparent lingers in the depth buffer either.
            // ROUND 5 follow-up (29 Nov 2026, bug 3) — the layers faded
            // over p 0.70→0.85, i.e. DURING the inside phase: at 1.2
            // pages (true p≈0.757) they were still 62% visible and at
            // 1.3 pages (true p≈0.823) 18% visible, so the browser
            // check saw the front layer's pine tab as a green block at
            // the right canvas edge on top of the swung-open door, plus
            // a back card at the left edge — through the whole start of
            // INSIDE. The fade now runs over p 0.55→0.75: it starts
            // during the late swing (the door is ~75% open, the layers
            // are no longer the focus) and is COMPLETE before the
            // inside phase is sampled at 1.2 pages, so at 04/INSIDE
            // there is no green block at any canvas edge. The phase
            // boundaries are untouched — only the fade window moves.
            const layerFade = vaultLayerFade(scrollP);
            (frontCard.material as THREE.MeshStandardMaterial).opacity = 0.95 * layerFade;
            (frontTab.material as THREE.MeshStandardMaterial).opacity = layerFade;
            (backCardA.material as THREE.MeshStandardMaterial).opacity = 0.85 * layerFade;
            (backCardB.material as THREE.MeshStandardMaterial).opacity = 0.85 * layerFade;
            frontLayer.visible = layerFade > 0;
            backLayer.visible = layerFade > 0;
            // ROUND 8 (29 Nov 2026, item f) — the dust motes fade on
            // their own, earlier window (0.30→0.50), not with the
            // layers (0.55→0.75): at full opacity they read as
            // dark-grey dirt on the amber floor once the camera is
            // inside. The layers keep their round-7 timing.
            particleMat.opacity = 0.55 * vaultMoteFade(scrollP);
            // (No far cloud: removed in round 5.)
            particles.rotation.y = t * 0.02;
            particles.position.y = Math.sin(t * 0.3) * 0.06;
            renderer.render(scene, camera);
            raf = requestAnimationFrame(loop);
        };
        startLoop();

        const onResize = () => {
            const w = host.clientWidth || 640;
            const h = host.clientHeight || 420;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            // ROUND 8 (a) — see the mount call above: updateStyle
            // false, so a resize never writes an inline px size
            // onto the canvas either. The buffer follows the host;
            // the displayed size is always the CSS 100%.
            renderer.setSize(w, h, false);
        };
        window.addEventListener('resize', onResize);
        // ROUND 6 (29 Nov 2026) — a ResizeObserver on the host, so the
        // renderer size + camera aspect always match the host even when
        // the host's size changes WITHOUT a window resize (layout
        // settling after mount, the pin releasing, the facts bar
        // arriving). The exit dead band was partly a render-size
        // question: if the canvas buffer were ever set while the host
        // was short (or the aspect stale), the floor would render
        // short of the canvas bottom. This makes the size self-healing
        // instead of trusting mount-time + window-resize alone.
        // Guarded: jsdom (and very old browsers) have no
        // ResizeObserver — there the window-resize handler above is
        // the only sizer, which is what the component tests exercise.
        const resizeObserver =
            typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => onResize()) : null;
        if (resizeObserver) resizeObserver.observe(host);
        const onVisibility = () => {
            if (document.visibilityState === 'visible' && inView) {
                cancelAnimationFrame(raf);
                running = false;
                startLoop();
            }
        };
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            disposed = true;
            cancelAnimationFrame(raf);
            io.disconnect();
            if (resizeObserver) resizeObserver.disconnect();
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('resize', onResize);
            document.removeEventListener('visibilitychange', onVisibility);
            for (const d of disposables) d.dispose();
            renderer.dispose();
            if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
        };
    }, [scrollProgressRef]);

    return <div ref={hostRef} className="hero-scene" aria-hidden="true" />;
}
