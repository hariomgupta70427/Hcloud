import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Hero round 9 — implementation phase (29 Nov 2026).
 * Baseline: vitest 1770/1770 in 111 files (round-8 implementation, parent brief).
 * Each item gets its regression test BEFORE the fix (house rule).
 *
 * The diagnosis (hero-round9-progress.md): in the live browser only,
 * the canvas layer is displaced upward from its DOM box by
 * (scrollY − ~1529) px — a browser-compositor behaviour of the
 * sticky-inner → TRANSFORMED-visual → WebGL-canvas layer chain. The
 * rig's SwiftShader compositor never reproduces it, so no unit test
 * can prove the band is gone; what the test CAN pin is the structural
 * change itself: the pinned .landing-hero-visual must carry NO
 * transform (removing the nested composited-layer boundary), and must
 * centre its full-viewport breakout with margins instead — same box,
 * same canvas/poster sizing. The live settled-band measurement is the
 * verdict, not this test.
 */

/** The pinned .landing-hero-visual rule — the one that positions the
 *  visual absolutely in the sticky inner (index.css ~2603). The shell
 *  override (.landing-shell ... .landing-hero-visual) only sets
 *  justify-items and starts with .landing-shell, so the ^ anchor
 *  selects exactly this rule. */
function pinnedVisualRule(): string {
    const css = readFileSync('src/index.css', 'utf8');
    const m = css.match(
        /^\.landing-hero\[data-pinned="true"\] \.landing-hero-visual \{([^}]*)\}/m,
    );
    expect(m, 'the pinned .landing-hero-visual rule must exist in src/index.css').not.toBeNull();
    return m![1];
}

/** CSS used-value computation for the margin breakout:
 *  left:50%; right:50%; margin-left:-50vw; margin-right:-50vw
 *  on an absolutely positioned box inside a centred container.
 *  Returns the visual's [left edge, width] in viewport coords. */
function marginBreakoutBox(
    containerLeft: number,
    containerWidth: number,
    viewportWidth: number,
): [number, number] {
    const left = containerWidth * 0.5;
    const right = containerWidth * 0.5;
    const marginLeft = -viewportWidth * 0.5;
    const marginRight = -viewportWidth * 0.5;
    const width = containerWidth - left - right - marginLeft - marginRight;
    return [containerLeft + left + marginLeft, width];
}

describe('round 9 — the pinned visual must carry NO transform', () => {
    it('the pinned .landing-hero-visual rule has no transform declaration', () => {
        const rule = pinnedVisualRule();
        // This was `transform: translateX(-50%)` — the ONLY transform on
        // the visual chain, and the nested composited-layer boundary the
        // live compositor mishandles. Removing it is the whole fix.
        expect(rule).not.toMatch(/transform\s*:/);
    });

    it('the pinned visual still centres its full-viewport breakout — via margins, not a transform', () => {
        const rule = pinnedVisualRule();
        expect(rule).toMatch(/left\s*:\s*50%/);
        expect(rule).toMatch(/right\s*:\s*50%/);
        expect(rule).toMatch(/margin-left\s*:\s*-50vw/);
        expect(rule).toMatch(/margin-right\s*:\s*-50vw/);
        // Width is no longer set: it is derived from left/right + the
        // negative margins (100vw), so a stale `width: 100vw` must go.
        expect(rule).not.toMatch(/width\s*:/);
    });

    it('the pinned visual keeps its vertical geometry (absolute, inset 0, full inner height)', () => {
        const rule = pinnedVisualRule();
        expect(rule).toMatch(/position\s*:\s*absolute/);
        expect(rule).toMatch(/inset\s*:\s*0/);
        expect(rule).toMatch(/min-height\s*:\s*0/);
        expect(rule).toMatch(/z-index\s*:\s*0/);
    });

    it('the margin breakout spans exactly the viewport (same box as the old transform breakout)', () => {
        // 1919px viewport, 1152px container centred: container left 383.5.
        const [left1919, width1919] = marginBreakoutBox(383.5, 1152, 1919);
        expect(left1919).toBeCloseTo(0, 6);
        expect(width1919).toBeCloseTo(1919, 6);
        // A second viewport, so the identity is not a coincidence of one width.
        const [left1440, width1440] = marginBreakoutBox(144, 1152, 1440);
        expect(left1440).toBeCloseTo(0, 6);
        expect(width1440).toBeCloseTo(1440, 6);
    });

    it('no other .landing-hero-visual rule in the CSS carries a transform either', () => {
        const css = readFileSync('src/index.css', 'utf8');
        const blocks = [...css.matchAll(/\.landing-hero-visual[^{]*\{([^}]*)\}/g)];
        expect(blocks.length).toBeGreaterThan(0);
        for (const [, body] of blocks) {
            expect(body).not.toMatch(/transform\s*:/);
        }
    });
});
