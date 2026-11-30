import { describe, expect, it } from 'vitest';
import { createElement, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { HeroPoster } from '../components/landing/HeroPoster';
import { ThemeProvider, useTheme } from '../components/ThemeProvider';
import {
    CAMERA_FOV_DEG,
    CAMERA_START_Z,
    ritualRuleFill,
    stripProgressFromSection,
    vaultLayerFade,
    vaultMoteFade,
    vaultRitualState,
} from '../components/landing/vaultRitual';
import {
    PORTRAIT_LABEL_ZONES,
    STACK_SLAB_INK_WIDTH,
    STACK_SLAB_STONE_WIDTH,
    stackLabelSpecs,
    vaultFrameOffsetX,
} from '../components/landing/VaultScene';

/**
 * Hero round 8 — implementation phase (29 Nov 2026).
 * Baseline: vitest 1741/1741 in 109 files (Windows round 2, parent-verified).
 * Each item gets its regression test BEFORE the fix (house rule).
 */

// ── (c) label-raycast helpers ────────────────────────────────────────────
// The diagnosis's label-occlusion.mjs, as a unit test: build the stack
// exactly as VaultScene.tsx does (same positions/rotations, real
// three.js — no mock), put the camera at the p=0.85 / p=0.92 pose from
// vaultRitualState, and raycast camera → sample grids on each label
// plane. A sample is visible iff nothing is hit before the label
// plane itself. The label rects come from VaultScene's exported
// stackLabelSpecs (one source of truth — a moved label cannot silently
// desync the test); the occluders are the stack boxes (VaultScene.tsx
// ~594–646). The text zones come from the exported
// PORTRAIT_LABEL_ZONES, which makeFileLabelTexture also draws from.
const W = 1919;
const H = 998;

interface LabelSpec {
    name: string;
    w: number;
    h: number;
    x: number;
    y: number;
    z: number;
    rotY: number;
}
// Geometry is theme-independent (only the ink flips), so either theme's
// specs give the same rects.
const LABELS: LabelSpec[] = stackLabelSpecs(false);
const OCCLUDERS: Array<{ w: number; h: number; d: number; x: number; y: number; z: number; rotY: number; rot?: [number, number, number] }> = [
    { w: STACK_SLAB_INK_WIDTH, h: 0.4, d: 0.9, x: 0, y: 0.7, z: -1.15, rotY: 0.06 },
    { w: STACK_SLAB_STONE_WIDTH, h: 0.4, d: 0.9, x: 0, y: 0.3, z: -1.15, rotY: -0.07 },
    { w: 0.9, h: 1.2, d: 0.12, x: 0.35, y: 0.75, z: -1.15, rotY: -0.12 },
    { w: 0.7, h: 1.5, d: 0.06, x: -0.45, y: 0.9, z: -1.15, rotY: 0.1 },
    { w: 0.6, h: 0.85, d: 0.05, x: -0.6, y: 0.55, z: -1.15, rotY: 0.25, rot: [0.08, 0.25, 0.14] },
    { w: 1.5, h: 0.06, d: 0.7, x: 0, y: 0.53, z: -1.15, rotY: -0.07 },
];

/** Fraction of a sample grid (8×4 = 32, as in the diagnosis) that is visible from the camera at progress p. */
function zoneVisibility(
    p: number,
    label: LabelSpec,
    vLo: number,
    vHi: number,
): number {
    const s = vaultRitualState(p);
    const aspect = W / H;
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, aspect, 0.1, 100);
    camera.position.set(0, s.cameraY, CAMERA_START_Z - s.dolly);
    camera.lookAt(0, s.lookY, 0);
    camera.updateMatrixWorld();

    const group = new THREE.Group();
    group.position.x = vaultFrameOffsetX(p, aspect);
    group.rotation.y = s.turn;
    group.scale.setScalar(s.scale);
    const stack = new THREE.Group();
    group.add(stack);
    const meshes: THREE.Mesh[] = [];
    const labelMeshes = new Map<string, THREE.Mesh>();
    for (const spec of LABELS) {
        const m = new THREE.Mesh(
            new THREE.PlaneGeometry(spec.w, spec.h),
            new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
        );
        m.name = spec.name;
        m.position.set(spec.x, spec.y, spec.z);
        m.rotation.y = spec.rotY;
        stack.add(m);
        meshes.push(m);
        labelMeshes.set(spec.name, m);
    }
    for (const o of OCCLUDERS) {
        const m = new THREE.Mesh(
            new THREE.BoxGeometry(o.w, o.h, o.d),
            new THREE.MeshBasicMaterial(),
        );
        m.position.set(o.x, o.y, o.z);
        if (o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
        else m.rotation.y = o.rotY;
        stack.add(m);
        meshes.push(m);
    }
    group.updateMatrixWorld(true);

    const target = labelMeshes.get(label.name)!;
    const ray = new THREE.Raycaster();
    let visible = 0;
    let total = 0;
    // 8 columns across the central 80% of the label, 4 rows across the zone.
    for (let ci = 0; ci < 8; ci++) {
        for (let ri = 0; ri < 4; ri++) {
            const lx = -label.w * 0.4 + (label.w * 0.8 * (ci + 0.5)) / 8;
            const v = vLo + ((vHi - vLo) * (ri + 0.5)) / 4;
            const ly = (v - 0.5) * label.h;
            const local = new THREE.Vector3(lx, ly, 0);
            const world = target.localToWorld(local.clone());
            const dir = world.clone().sub(camera.position);
            const dist = dir.length();
            ray.set(camera.position, dir.normalize());
            ray.far = dist + 0.05;
            const hits = ray.intersectObjects(meshes, false);
            total++;
            if (hits.length === 0 || hits[0].distance >= dist - 0.01) visible++;
        }
    }
    return visible / total;
}

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountTheme(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(ui);
    });
    return {
        container,
        unmount: () => {
            act(() => {
                root.unmount();
            });
            container.remove();
        },
    };
}

/** matchMedia mock with a controllable prefers-color-scheme answer. */
function setMatchMedia(darkSystem: boolean) {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
            matches: query.includes('prefers-color-scheme: dark') ? darkSystem : false,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
        }),
    });
}

/** Captures the resolvedTheme the FIRST render sees (before the effect corrects it). */
function FirstResolvedProbe() {
    const { resolvedTheme } = useTheme();
    const first = useRef<string | null>(null);
    if (first.current === null) first.current = resolvedTheme;
    return createElement('span', { 'data-first-resolved': first.current });
}

describe('round 8 item (e) — dark default must hold from the first render, not after the effect', () => {
    // Diagnosis (29 Nov 2026): FRESH = DARK is correct in code, but
    // resolvedTheme initialises to a hardcoded 'light' — so a fresh
    // visitor (default dark) mounts the Hero keyed 'light', then the
    // effect flips resolvedTheme to 'dark' and the Hero REMOUNTS keyed
    // 'dark' (a flash + a wasted remount). The fix initialises
    // resolvedTheme from the stored/default choice, and an inline boot
    // script in index.html sets the class before first paint. Stored
    // choices still win (unchanged behaviour).
    const KEY = 'hcloud-theme-r8-test';
    it('a fresh visitor (default dark, nothing stored) resolves dark on the FIRST render', () => {
        setMatchMedia(false);
        window.localStorage.clear();
        document.documentElement.classList.remove('light', 'dark');
        const { container, unmount } = mountTheme(
            createElement(ThemeProvider, {
                defaultTheme: 'dark',
                storageKey: KEY,
                children: createElement(FirstResolvedProbe),
            }),
        );
        expect(container.querySelector('[data-first-resolved]')?.getAttribute('data-first-resolved')).toBe('dark');
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        unmount();
        window.localStorage.clear();
        document.documentElement.classList.remove('light', 'dark');
    });
    it('a stored system choice resolves from the OS on the FIRST render', () => {
        setMatchMedia(true);
        window.localStorage.setItem(KEY, 'system');
        document.documentElement.classList.remove('light', 'dark');
        const { container, unmount } = mountTheme(
            createElement(ThemeProvider, {
                defaultTheme: 'dark',
                storageKey: KEY,
                children: createElement(FirstResolvedProbe),
            }),
        );
        expect(container.querySelector('[data-first-resolved]')?.getAttribute('data-first-resolved')).toBe('dark');
        unmount();
        window.localStorage.clear();
        document.documentElement.classList.remove('light', 'dark');
    });
    it('index.html carries an inline theme boot script (class before first paint)', () => {
        const html = readFileSync('index.html', 'utf8');
        // It must read the stored choice, default to dark, resolve
        // system via matchMedia, and set the class on <html> — all in
        // an inline <script> in <head>, before the app mounts.
        const head = html.slice(0, html.indexOf('</head>'));
        expect(head).toMatch(/<script>/);
        expect(head).toMatch(/localStorage\.getItem\(['"]hcloud-theme['"]\)/);
        expect(head).toMatch(/['"]dark['"]/);
        expect(head).toMatch(/prefers-color-scheme: dark/);
        expect(head).toMatch(/document\.documentElement\.classList\.add/);
    });
});

describe('round 8 housekeeping — scroll.rise is dead and must stay gone', () => {
    // vaultRitualState computed rise (dollyT * 1.2) but VaultScene's
    // loop never applied it — no group.position.y assignment exists.
    // Wiring it would lift the whole scene up to 1.2 units during the
    // dolly and break the tuned level-entry framing (doorway width,
    // dial, entry level were all verified WITHOUT it), so it is
    // removed, not wired. This pins the removal.
    it('vaultRitualState no longer carries a rise field', () => {
        expect('rise' in vaultRitualState(0)).toBe(false);
        expect('rise' in vaultRitualState(0.85)).toBe(false);
        expect('rise' in vaultRitualState(1)).toBe(false);
    });
});

describe('round 8 item (f) — the dust motes must fade before they read as dirt on the floor', () => {
    // Diagnosis (29 Nov 2026): 4–5 of 28 motes project into the
    // lower-half floor region at p≈0.45 at full opacity 0.55, reading
    // as dark-grey dirt on the grey floor. They must fade earlier than
    // the layers — but the layers' fade (0.55→0.75) is pinned by the
    // round-7 test AND must not move (the layers are the establishing
    // shot during the dial phase), so the motes get their own fade
    // rather than a moved vaultLayerFade. vaultLayerFade must stay
    // exactly as the round-7 test pins it.
    it('vaultMoteFade is 1 at rest, faint at the dots\' position (p=0.45), and 0 by p=0.50', () => {
        expect(vaultMoteFade(0)).toBe(1);
        expect(vaultMoteFade(0.3)).toBe(1);
        expect(vaultMoteFade(0.45)).toBeLessThanOrEqual(0.3);
        expect(vaultMoteFade(0.5)).toBe(0);
        expect(vaultMoteFade(0.75)).toBe(0);
        expect(vaultMoteFade(1)).toBe(0);
    });
    it('vaultMoteFade is monotonic decreasing', () => {
        let prev = vaultMoteFade(0);
        for (let p = 0.05; p <= 1; p += 0.05) {
            const next = vaultMoteFade(p);
            expect(next).toBeLessThanOrEqual(prev);
            prev = next;
        }
    });
    it('vaultLayerFade is untouched by the mote fix (round-7 pin)', () => {
        expect(vaultLayerFade(0)).toBe(1);
        expect(vaultLayerFade(0.55)).toBe(1);
        expect(vaultLayerFade(0.65)).toBeCloseTo(0.5, 6);
        expect(vaultLayerFade(0.75)).toBe(0);
    });
});

describe('round 8 item (c) — the back cards\' file names must read at p 0.85/0.92', () => {
    // Diagnosis (29 Nov 2026, label-occlusion.mjs): the front slab-ink
    // (front face z=-0.70, y 0.5–0.9) occluded the LOWER (text) part of
    // the back cards' label planes at close range — label-tall name/sub
    // 0/32 visible, label-folder name/sub 0/32, glyphs peeked above it.
    // The old portrait texture put the name at v 0.30–0.375 and the sub
    // at v 0.20–0.26 (bottom third). The fix moves the text to the TOP
    // of the texture (PORTRAIT_LABEL_ZONES: name v 0.83–0.92, sub v
    // 0.74–0.81) and adds a label to slab-stone, the blank tan block
    // below the front card. Before the fix this test failed with 0%
    // visibility on the old zones; it now reads the exported zones.
    const ZONES = {
        name: PORTRAIT_LABEL_ZONES.name,
        sub: PORTRAIT_LABEL_ZONES.sub,
    };
    const tall = LABELS[0];
    const folder = LABELS[1];
    for (const p of [0.85, 0.92]) {
        it(`the name + sub zones are visible at p=${p} (not occluded by the front slab)`, () => {
            for (const label of [tall, folder]) {
                for (const [zone, [vLo, vHi]] of Object.entries(ZONES)) {
                    const vis = zoneVisibility(p, label, vLo, vHi);
                    expect(
                        vis,
                        `${label.name} ${zone} at p=${p} must be at least 90% visible (was ${vis})`,
                    ).toBeGreaterThanOrEqual(0.9);
                }
            }
        });
    }
    it('the front slab label and the stone slab label stay visible at p=0.85/0.92', () => {
        for (const p of [0.85, 0.92]) {
            for (const label of [LABELS[2], LABELS[3]]) {
                const vis = zoneVisibility(p, label, 0.1, 0.9);
                expect(vis, `${label.name} at p=${p} must be visible`).toBeGreaterThanOrEqual(0.9);
            }
        }
    });
});


/**
 * Hero round 8 — implementation phase (29 Nov 2026).
 * Baseline: vitest 1741/1741 in 109 files (Windows round 2, parent-verified).
 * Each item gets its regression test BEFORE the fix (house rule).
 */

// ── (b) poster geometry helpers ──────────────────────────────────────────
// The poster is a flat SVG: its on-screen door is the authored circle
// run through the nested transform chain (rotate about the hinge,
// translate, scale about the authored centre) and then the display
// transform (poster 760px wide at x=1005.5, vertically centred in a
// 998px viewport — probe15 + the pinned CSS). A 2D affine matrix
// [a b c d e f]: x' = a*x + c*y + e, y' = b*x + d*y + f.
type Mat = [number, number, number, number, number, number];
const matMul = (m1: Mat, m2: Mat): Mat => {
    const [a1, b1, c1, d1, e1, f1] = m1;
    const [a2, b2, c2, d2, e2, f2] = m2;
    return [
        a1 * a2 + c1 * b2,
        b1 * a2 + d1 * b2,
        a1 * c2 + c1 * d2,
        b1 * c2 + d1 * d2,
        a1 * e2 + c1 * f2 + e1,
        b1 * e2 + d1 * f2 + f1,
    ];
};
const matTranslate = (tx: number, ty: number): Mat => [1, 0, 0, 1, tx, ty];
const matScale = (s: number): Mat => [s, 0, 0, s, 0, 0];
const matRotate = (deg: number, cx: number, cy: number): Mat => {
    const r = (deg * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    // SVG rotate is clockwise in y-down coords: [cos sin -sin cos].
    return matMul(
        matMul(matTranslate(cx, cy), [cos, sin, -sin, cos, 0, 0]),
        matTranslate(-cx, -cy),
    );
};
const parseTransform = (s: string): Mat => {
    // A transform list "A B C" is the matrix product A·B·C.
    let m: Mat = [1, 0, 0, 1, 0, 0];
    const re = /(translate|scale|rotate)\(([^)]*)\)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(s)) !== null) {
        const nums = match[2].split(/[\s,]+/).filter(Boolean).map(Number);
        const f =
            match[1] === 'translate'
                ? matTranslate(nums[0], nums[1] ?? 0)
                : match[1] === 'scale'
                  ? matScale(nums[0])
                  : matRotate(nums[0], nums[1] ?? 0, nums[2] ?? 0);
        m = matMul(m, f);
    }
    return m;
};
const applyPoint = (m: Mat, x: number, y: number): [number, number] => [
    m[0] * x + m[2] * y + m[4],
    m[1] * x + m[3] * y + m[5],
];
const scaleOf = (m: Mat): number => Math.hypot(m[0], m[1]);

function posterDoorGeometry() {
    const html = renderToStaticMarkup(createElement(HeroPoster));
    const doc = new DOMParser().parseFromString(html, 'image/svg+xml');
    const svg = doc.querySelector('svg')!;
    const [vbW, vbH] = svg
        .getAttribute('viewBox')!
        .split(/\s+/)
        .map(Number)
        .slice(2);
    // The door group is the <g> rotated -14° about its hinge; inside it
    // a translate group, inside that the scale-about-centre group.
    const rotateG = [...doc.querySelectorAll('g')].find((g) =>
        (g.getAttribute('transform') ?? '').startsWith('rotate(-14'),
    )!;
    const translateG = rotateG.querySelector(':scope > g')!;
    const scaleG = translateG.querySelector(':scope > g')!;
    const total = matMul(
        matMul(parseTransform(rotateG.getAttribute('transform')!),
        parseTransform(translateG.getAttribute('transform')!)),
        parseTransform(scaleG.getAttribute('transform')!),
    );
    // The outer ring is the largest circle in the scale group.
    const ring = [...scaleG.querySelectorAll('circle')].reduce((a, b) =>
        Number(b.getAttribute('r')) > Number(a.getAttribute('r')) ? b : a,
    );
    const authoredR = Number(ring.getAttribute('r'));
    const [cx, cy] = applyPoint(
        total,
        Number(ring.getAttribute('cx')),
        Number(ring.getAttribute('cy')),
    );
    const radius = authoredR * scaleOf(total);
    // The top bolt is the first rect in the pine bolts group.
    const boltsG = scaleG.querySelector('g[fill="var(--hc-accent-strong)"]')!;
    const bolt = boltsG.querySelector('rect')!;
    const bx = Number(bolt.getAttribute('x'));
    const by = Number(bolt.getAttribute('y'));
    const bw = Number(bolt.getAttribute('width'));
    const boltTopY = Math.min(
        applyPoint(total, bx, by)[1],
        applyPoint(total, bx + bw, by)[1],
    );
    return { vbW, vbH, cx, cy, radius, boltTopY };
}

// Pinned-desktop display model (1919×998, Env 2, measured probe15):
// poster x=1005.5, width 760, vertically centred in 998.
const POSTER_X = 1005.5;
const POSTER_W = 760;
const VIEWPORT_H = 998;
const screenOf = (vbW: number, vbH: number, x: number, y: number) => {
    const s = POSTER_W / vbW;
    const top = (VIEWPORT_H - vbH * s) / 2;
    return { x: POSTER_X + x * s, y: top + y * s, s };
};

describe('round 8 item (b) — the poster door must read as the large 3D vault at first paint', () => {
    // Diagnosis (29 Nov 2026): the poster door is 374px, centre
    // (1378,523); the 3D door at rest is 529px wide, centre
    // (1416,376) (door-project.mjs: FOV 38°, camera (0,3.4,10),
    // lookAt (0,1.0,0), frameOffsetX 3.178). Handover jump: +155px
    // size, ~147px up. The poster door must be ~446 units in the
    // 640 viewBox (70% of poster width, vs 49% now), raised toward
    // the 3D door's screen position.
    it('the door is ~446 viewBox units across and ~530px on screen', () => {
        const g = posterDoorGeometry();
        expect(g.vbW).toBe(640);
        expect(2 * g.radius).toBeCloseTo(446, 0);
        const screen = screenOf(g.vbW, g.vbH, g.cx, g.cy);
        expect(2 * g.radius * screen.s).toBeCloseTo(529, -1);
    });

    it('the door centre lands within ~25px of the 3D door centre (1416,376)', () => {
        const g = posterDoorGeometry();
        const screen = screenOf(g.vbW, g.vbH, g.cx, g.cy);
        expect(screen.x).toBeGreaterThan(1416 - 15);
        expect(screen.x).toBeLessThan(1416 + 15);
        expect(screen.y).toBeGreaterThan(376 - 25);
        expect(screen.y).toBeLessThan(376 + 25);
    });

    it('the door and its top bolt fit inside the viewBox (nothing clipped)', () => {
        const g = posterDoorGeometry();
        expect(g.cx - g.radius).toBeGreaterThanOrEqual(0);
        expect(g.cx + g.radius).toBeLessThanOrEqual(g.vbW);
        expect(g.cy - g.radius).toBeGreaterThanOrEqual(0);
        expect(g.boltTopY).toBeGreaterThanOrEqual(0);
    });
});


describe('round 8 item (d) — the strip fill at a settled 03 flip must use the TRUE scroll position', () => {
    // Probe16 sweep (29 Nov 2026, frozen dist, wheel-driven, settled):
    // at settled scrollY 669 the TRUE progress is 0.403 (section top
    // -604, height 2495, viewport 998) but the fill read 218.8px — the
    // value for p=0.438. The fill is ~3px accurate at every other
    // settled position, so the pure ritualRuleFill is correct; the
    // wiring fed it a stale Motion value at the flip. The flip-time
    // re-set must derive p from the section rect (ground truth), not
    // from scrollYProgress.get().
    //
    // The stops do NOT change on flip (verified 29 Nov 2026): the
    // active chapter is opacity + colour only — there is NO bold
    // weight in the CSS (.landing-ritual-chapters li.is-active sets
    // opacity/color, no font-weight) — and the rig's measured stops
    // are identical to ±0.001 whichever chapter is active. So the
    // "re-measure stops" path cannot explain the 21px transient, and
    // no non-bold-stops change is needed. The progress source is the
    // fix.
    const stops: [number, number, number] = [0.246, 0.497, 0.728];

    it('stripProgressFromSection returns the true p from the section rect', () => {
        // scrollY 669: section top = 65 (nav) - 669 = -604.
        expect(stripProgressFromSection(-604, 2495, 998)).toBeCloseTo(0.403, 3);
        // scrollY 720: section top = 65 - 720 = -655.
        expect(stripProgressFromSection(-655, 2495, 998)).toBeCloseTo(0.438, 3);
        // At rest the section top is the nav height below the fold top.
        expect(stripProgressFromSection(65, 2495, 998)).toBe(0);
        // Pin released (scrollY 1562): section top = 65 - 1562 = -1497.
        expect(stripProgressFromSection(-1497, 2495, 998)).toBeCloseTo(1, 3);
        // Past release it clamps at 1.
        expect(stripProgressFromSection(-2000, 2495, 998)).toBe(1);
    });

    it('the fill at the settled 03 flip is the 0.403 value, not the 0.438 value', () => {
        const p = stripProgressFromSection(-604, 2495, 998)!;
        const fill = ritualRuleFill(p, stops);
        // ~197px of a 378px strip. The buggy fill was 218.8px (0.579).
        expect(fill).toBeCloseTo(0.52, 2);
        expect(fill).toBeLessThan(0.55);
    });

    it('returns null when the section rect is degenerate (no layout to read)', () => {
        // jsdom: getBoundingClientRect is all 0s — the caller must fall
        // back to the Motion value instead of trusting a 0 rect.
        expect(stripProgressFromSection(0, 0, 998)).toBeNull();
        // A section shorter than the viewport has no pin range.
        expect(stripProgressFromSection(0, 500, 998)).toBeNull();
    });
});
