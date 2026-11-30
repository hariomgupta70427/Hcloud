import { describe, expect, it } from 'vitest';
import { ritualRuleFill, vaultRitualState, SCROLL_DOOR_MAX } from '../components/landing/vaultRitual';
import { vaultLayerFade } from '../components/landing/vaultRitual';

/**
 * Hero round 7 (29 Nov 2026) — the round-6 browser verdict's five remaining items.
 *
 * (1) First paint still a small flat wheel in the immediate frames — diagnosed
 *     with the rig (probe10), fixed in VaultScene/Hero/CSS; the rig measurements
 *     are the acceptance, not a unit test.
 * (2) Exit dead band — the mechanism is a render/geometry question, diagnosed
 *     with the rig (probe10 canvas rect + pixel samples); the fix is pinned by
 *     the rig, not a unit test.
 * (3) Dial edge-on at 1.0 page — VERDICT, not a bug: the dial rides the door
 *     (see below).
 * (4) Strip lags ~0.2 page at transitions — the fill must sit under the BOLD
 *     chapter at every scroll position, not at its left edge.
 * (5) Stack is blank abstract blocks — file-like detail via canvas textures
 *     (component tests in vaultScene.test.tsx).
 * (6) Tiny dark-grey specks — the dust motes (item 6 below).
 */

describe('round 7 item 3 — the dial rides the door (verdict, not a bug)', () => {
    it('at 1.0 page (p=0.64) the door is past 90 degrees, so the dial face cannot face the camera', () => {
        // 1.0 page of scroll is scrollY 998 on a 998px viewport; Motion's
        // scroll range is ~1564px, so p ≈ 0.64. The swing eases over
        // p 0.4–0.7: at p=0.64 the swing is easeInOutCubic(0.8) ≈ 0.968,
        // so the door is at ~116° of its 120° fold — past edge-on.
        const state = vaultRitualState(0.64);
        expect(state.doorAngle).toBeGreaterThan(Math.PI / 2);
        expect(state.doorAngle).toBeCloseTo(0.968 * SCROLL_DOOR_MAX, 2);
    });

    it('at 1.0 page the dial normal points AWAY from the camera: the numbered face is geometrically hidden', () => {
        // The loop sets doorPivot.rotation.y = -doorAngle. The dial's
        // outward normal starts as +z; rotating it about Y by -doorAngle
        // gives (sin(-doorAngle), 0, cos(-doorAngle)). At doorAngle
        // ≈ 2.03 rad that is ≈ (-0.90, 0, -0.45): the z-component is
        // NEGATIVE, so the camera (at +z, looking -z) sees the door's
        // BACK face — the blank cream disc with the dark torus the
        // browser reported — while the dial ring sits on the FRONT face
        // (door-local z 0.26, behind the 0.34-thick disc from this side)
        // and is occluded by the disc itself. DoubleSide cannot help:
        // the ring is not culled, it is hidden behind solid geometry.
        // The dial is visible through the dial phase and the early swing
        // (0.9 pages, door ~79°) and rotates away visibly — it never
        // pops — so edge-on at 1.0 page is the design, not a cull bug.
        // The check criterion was wrong, not the scene.
        const { doorAngle } = vaultRitualState(0.64);
        const normalZ = Math.cos(-doorAngle);
        expect(normalZ).toBeLessThan(0);
    });

    it('by 1.2 pages (p=0.757) the door is fully folded at 120 degrees and out of the camera path', () => {
        const state = vaultRitualState(0.757);
        expect(state.doorAngle).toBeCloseTo(SCROLL_DOOR_MAX, 6);
        // Fully folded: the dial has swung to the far left with the door,
        // which is why the browser sees no dial at 1.2 pages either —
        // it is off-screen left, not vanished.
    });
});

describe('round 7 item 6 — the dust motes must fade out before the camera is inside', () => {
    it('vaultLayerFade is 1 through the dial/bolts/swing and 0 once inside', () => {
        // The 28 dust motes are atmosphere at rest: dark-grey square
        // Points (size 0.045, opacity 0.55) scattered through the vault
        // volume. At the end of the dolly the camera is 2.2 units from
        // the door plane and the near motes loom as dark squares on the
        // amber floor — the "tiny dark-grey specks" the browser saw at
        // 1.2–1.5 pages. They fade with the depth layers (p 0.55→0.75),
        // complete before the inside phase is sampled at 1.2 pages.
        expect(vaultLayerFade(0)).toBe(1);
        expect(vaultLayerFade(0.55)).toBe(1);
        expect(vaultLayerFade(0.65)).toBeCloseTo(0.5, 6);
        expect(vaultLayerFade(0.75)).toBe(0);
        expect(vaultLayerFade(1)).toBe(0);
    });

    it('vaultLayerFade is monotonic decreasing', () => {
        let prev = vaultLayerFade(0);
        for (let p = 0.05; p <= 1; p += 0.05) {
            const next = vaultLayerFade(p);
            expect(next).toBeLessThanOrEqual(prev);
            prev = next;
        }
    });
});

describe('round 7 item 5 — the stack must read as files, not blank slabs', () => {
    // The 1.5-page rig frame (r7-exit-1597) shows the stack as blank
    // abstract blocks: a tall cream card, a wide cream folder, a brown
    // slab — no file names, icons or text. The fix is canvas-texture
    // label planes on the cards' front faces (cheap: textures, no new
    // dependency, no new geometry system). The rendered-frame acceptance
    // is the rig's 1.5-page shot; these tests pin the helper contract
    // and that the label meshes exist as children of the stack group.
    it('makeFileLabelTexture returns an sRGB canvas texture of the requested size', async () => {
        const { makeFileLabelTexture } = await import('../components/landing/VaultScene');
        const tex = makeFileLabelTexture({ name: 'photos-2026.zip', sub: '1.2 GB · zip', ink: '#57534e', glyph: 'doc' });
        expect(tex).toBeDefined();
        // jsdom has no 2d canvas context, so the drawing is a no-op
        // there (the helper guards the null context like makeDialTexture
        // does) — the texture contract is what the test pins.
        expect((tex.image as HTMLCanvasElement).width).toBe(256);
        expect((tex.image as HTMLCanvasElement).height).toBe(320);
        expect(tex.colorSpace).toBe('srgb');
        expect(tex.anisotropy).toBe(4);
    });

    it('makeFileLabelTexture draws a wide strip for the slab label', async () => {
        const { makeFileLabelTexture } = await import('../components/landing/VaultScene');
        const tex = makeFileLabelTexture({ name: 'HCloud backup — 2026', sub: '3.4 GB', ink: '#f3f0eb', glyph: 'strip' });
        expect((tex.image as HTMLCanvasElement).width).toBe(512);
        expect((tex.image as HTMLCanvasElement).height).toBe(128);
    });
});

describe('round 7 item 4 — the strip fill must sit under the BOLD chapter', () => {
    // ROUND 7 (29 Nov 2026) — the browser still saw the lag round 5
    // claimed to fix: 03 bold at 0.7–0.8 pages while the line still
    // ended under 02, 04 bold at 1.2 while the line still ended under
    // 03. Both the chapter and the fill already read the SAME raw
    // progress (round 5 unified that) and the fill matches the
    // keyframe math exactly in the rig (272px at 1095, 295px at
    // 1198) — so the mismatch is the MAPPING, not a smoothing lag:
    // the linear crawl puts the fill at the new chapter's LEFT edge
    // at activation, so for most of the phase it reads as "still
    // under the previous chapter" (at 0.7 pages it is only 13% into
    // 03's span). The fill must be well inside the active chapter
    // just after activation — at least a quarter of the way into its
    // span at boundary + 0.02/0.03. Stops are the rig-measured real
    // ones (ol 378px: right01 93px, right02 188px, right03 275px).
    const stops: [number, number, number] = [0.246, 0.497, 0.728];
    const spanOf = (chapter: number): [number, number] => {
        const edges = [0, stops[0], stops[1], stops[2], 1];
        return [edges[chapter], edges[chapter + 1]];
    };
    it('the fill is at least a quarter into the newly-active chapter just after each activation', () => {
        for (const [p, chapter] of [
            [0.32, 1],
            [0.43, 2],
            [0.73, 3],
        ] as const) {
            const [lo, hi] = spanOf(chapter);
            const fill = ritualRuleFill(p, stops);
            expect(fill, `p=${p} must be inside chapter ${chapter + 1} (${lo}–${hi})`).toBeGreaterThan(lo);
            expect(fill, `p=${p} must be at least 25% into chapter ${chapter + 1}`).toBeGreaterThanOrEqual(lo + 0.25 * (hi - lo));
            expect(fill, `p=${p} must not overshoot chapter ${chapter + 1}`).toBeLessThanOrEqual(hi);
        }
    });
});
