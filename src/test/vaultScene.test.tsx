import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

/**
 * Phase 1 rework round 3 — the hero vault scene must read as a VAULT.
 *
 * The signed-out browser check (28 Nov ~21:30 IST) found the old scene
 * reads as abstract low-poly grey/green slabs + spheres; mid-scroll it
 * briefly looked like a detached flat grey slab, and the scroll exit
 * (layers spread + camera pull-back, ≤0.45 rad / ≤0.9 spread) did not
 * read. The scene is rebuilt around one object with weight: a bank-vault
 * door standing upright (outer ring, inner disc, 6 spokes, pine hub),
 * hinged on one side, with the file stack and a warm pine glow visible
 * behind/inside it. On scroll the door swings open (~80 deg) and the
 * camera dollies toward/through the doorway; on load the vault builds
 * itself (door, ring, stack, cloud fly in and settle with expo-out over
 * ~1.2 s); idle motion is bigger than the old ~12 px bob so a
 * still-vs-still comparison can see it.
 *
 * `three` is stubbed: the point here is the animation loop — that it
 * runs, advances with elapsed time, and applies the poses — not the
 * WebGL output, which jsdom cannot produce. Groups/meshes are found by
 * the `name` the scene gives them, not by creation index.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Vec3Like {
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): void;
}

const probe = vi.hoisted(() => ({
    now: 0,
    renders: 0,
    groups: [] as Array<{
        name: string;
        position: Vec3Like;
        rotation: { x: number; y: number; z: number };
        scale: Vec3Like;
        children: unknown[];
    }>,
    meshes: [] as Array<{
        name: string;
        position: Vec3Like;
        rotation: { x: number; y: number; z: number };
        scale: Vec3Like;
        material: { roughness?: number; opacity?: number; emissiveIntensity?: number } | unknown[];
    }>,
    points: [] as Array<{
        position: Vec3Like;
        rotation: { x: number; y: number; z: number };
        material: { opacity: number };
    }>,
    lights: [] as Array<{ position: Vec3Like; intensity: number; color?: number }>,
    // ROUND 8 (a) (29 Nov 2026) — the renderer's setSize calls, so the
    // exit-band test can assert the third (updateStyle) argument.
    setSizeCalls: [] as Array<unknown[]>,
}));

vi.mock('three', () => {
    class Vec3 implements Vec3Like {
        x = 0;
        y = 0;
        z = 0;
        set(x: number, y: number, z: number) {
            this.x = x;
            this.y = y;
            this.z = z;
            return this;
        }
        setScalar(s: number) {
            this.x = s;
            this.y = s;
            this.z = s;
            return this;
        }
    }
    // Real THREE.Euler has set(); the scene calls chip.rotation.set(...),
    // so the stub rotation needs it too.
    class Euler {
        x = 0;
        y = 0;
        z = 0;
        set(x: number, y: number, z: number) {
            this.x = x;
            this.y = y;
            this.z = z;
            return this;
        }
    }
    class Group {
        name = '';
        position = new Vec3();
        rotation = new Euler();
        scale = new Vec3();
        children: unknown[] = [];
        constructor() {
            // Vec3 starts at (0,0,0); a group scale must start at 1.
            this.scale.set(1, 1, 1);
            probe.groups.push(this as unknown as (typeof probe.groups)[number]);
        }
        add(child: unknown) {
            this.children.push(child);
            return this;
        }
    }
    class Mesh {
        name = '';
        position = new Vec3();
        rotation = new Euler();
        scale = new Vec3();
        material: unknown;
        constructor(_geometry: unknown, material: unknown) {
            this.material = material;
            this.scale.set(1, 1, 1);
            probe.meshes.push(this as unknown as (typeof probe.meshes)[number]);
        }
    }
    class Points {
        position = new Vec3();
        rotation = new Euler();
        material: unknown;
        constructor(_geometry: unknown, material: unknown) {
            this.material = material;
            probe.points.push(this as unknown as (typeof probe.points)[number]);
        }
    }
    class PointsMaterial {
        opacity: number;
        constructor(opts: { opacity?: number }) {
            this.opacity = opts.opacity ?? 1;
        }
        dispose() {}
    }
    class BufferGeometry {
        setAttribute() {}
        dispose() {}
    }
    class Float32BufferAttribute {
        constructor(..._args: unknown[]) {}
    }
    class TorusGeometry {
        dispose() {}
    }
    class RingGeometry {
        dispose() {}
    }
    class PlaneGeometry {
        dispose() {}
    }
    class CanvasTexture {
        colorSpace: unknown = undefined;
        anisotropy = 1;
        constructor(..._args: unknown[]) {}
        dispose() {}
    }
    class CylinderGeometry {
        dispose() {}
    }
    class Emissive {
        hex = -1;
        setHex(hex: number) {
            this.hex = hex;
        }
    }
    class MeshStandardMaterial {
        roughness: number;
        emissiveIntensity: number;
        emissive = new Emissive();
        constructor(opts: { roughness: number; emissiveIntensity?: number }) {
            this.roughness = opts.roughness;
            this.emissiveIntensity = opts.emissiveIntensity ?? 0;
        }
        dispose() {}
    }
    class MeshBasicMaterial {
        opacity: number;
        transparent: boolean;
        blending: unknown;
        map: unknown;
        constructor(opts: { opacity?: number; transparent?: boolean; blending?: unknown; depthWrite?: boolean; map?: unknown }) {
            this.opacity = opts.opacity ?? 1;
            this.transparent = opts.transparent ?? false;
            this.blending = opts.blending;
            this.map = opts.map;
        }
        dispose() {}
    }
    class SphereGeometry {
        dispose() {}
    }
    class Scene {
        add() {}
    }
    class PerspectiveCamera {
        aspect = 1;
        position = new Vec3();
        constructor(
            _fov: number,
            _aspect: number,
            _near: number,
            _far: number,
        ) {}
        lookAt() {}
        updateProjectionMatrix() {}
    }
    class Light {
        position = new Vec3();
        constructor(..._args: unknown[]) {}
    }
    class PointLight {
        position = new Vec3();
        intensity = 0;
        color: unknown;
        constructor(...args: unknown[]) {
            this.color = args[0];
            probe.lights.push(this as unknown as (typeof probe.lights)[number]);
        }
    }
    class Clock {
        getElapsedTime() {
            return probe.now;
        }
    }
    class WebGLRenderer {
        domElement = document.createElement('canvas');
        constructor(..._args: unknown[]) {}
        setPixelRatio() {}
        setSize(...args: unknown[]) {
            probe.setSizeCalls.push(args);
        }
        render() {
            probe.renders++;
        }
        dispose() {}
    }
    return {
        WebGLRenderer,
        Scene,
        PerspectiveCamera,
        AmbientLight: Light,
        DirectionalLight: Light,
        PointLight,
        Group,
        Mesh,
        Points,
        PointsMaterial,
        BufferGeometry,
        Float32BufferAttribute,
        TorusGeometry,
        RingGeometry,
        PlaneGeometry,
        CanvasTexture,
        CylinderGeometry,
        MeshStandardMaterial,
        SphereGeometry,
        Clock,
        SRGBColorSpace: 'srgb',
        AdditiveBlending: 2,
        NormalBlending: 1,
        // ROUND 6 (29 Nov 2026) — the dial ring is DoubleSide so it is
        // not culled when the camera sees its back face as the door
        // swings open. Real three.js value: 2.
        DoubleSide: 2,
        MeshBasicMaterial,
    };
});

vi.mock('three/addons/geometries/RoundedBoxGeometry.js', () => ({
    RoundedBoxGeometry: class {
        dispose() {}
    },
}));

import {
    VaultScene,
    glowGradientStops,
    vaultIdlePose,
    vaultScrollPose,
    vaultFloatPose,
    vaultAssemblePose,
    vaultFrameOffsetX,
    vaultBoltPose,
    FRAME_REST_CENTRE,
} from '@/components/landing/VaultScene';

const rafQueue: Array<() => void> = [];
let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;

class FakeIntersectionObserver {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        ioCallback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
}

function setMatchMedia(reduce: boolean) {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
            matches: query.includes('prefers-reduced-motion') ? reduce : query.includes('(pointer: fine)'),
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

function mount(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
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

/** Run n queued animation frames, each inside act. */
function stepFrames(n: number) {
    for (let i = 0; i < n; i++) {
        const cb = rafQueue.shift();
        if (!cb) break;
        act(() => {
            cb();
        });
    }
}

const findGroup = (name: string) => probe.groups.find((g) => g.name === name);
const findMesh = (name: string) => probe.meshes.find((m) => m.name === name);
const findMeshes = (name: string) => probe.meshes.filter((m) => m.name === name);

beforeEach(() => {
    probe.now = 0;
    probe.renders = 0;
    probe.groups.length = 0;
    probe.meshes.length = 0;
    probe.points.length = 0;
    probe.lights.length = 0;
    probe.setSizeCalls.length = 0;
    rafQueue.length = 0;
    ioCallback = null;
    setMatchMedia(false);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('vaultAssemblePose: the vault builds itself on load', () => {
    it('is 0 at t=0 and fully assembled by ~1.2 s', () => {
        const at0 = vaultAssemblePose(0);
        expect(at0.progress).toBe(0);
        expect(at0.door).toBe(0);
        expect(at0.ring).toBe(0);
        expect(at0.stack).toBe(0);
        expect(at0.cloud).toBe(0);
        const done = vaultAssemblePose(1.2);
        expect(done.progress).toBe(1);
        expect(done.door).toBe(1);
        expect(done.ring).toBe(1);
        expect(done.stack).toBe(1);
        expect(done.cloud).toBe(1);
        expect(vaultAssemblePose(5)).toEqual(done);
    });

    it('is monotonic per part and staggers: the door leads, the cloud trails', () => {
        let prev = vaultAssemblePose(0);
        for (let t = 0.1; t <= 1.2; t += 0.1) {
            const pose = vaultAssemblePose(t);
            expect(pose.progress).toBeGreaterThanOrEqual(prev.progress);
            expect(pose.door).toBeGreaterThanOrEqual(prev.door);
            expect(pose.ring).toBeGreaterThanOrEqual(prev.ring);
            expect(pose.stack).toBeGreaterThanOrEqual(prev.stack);
            expect(pose.cloud).toBeGreaterThanOrEqual(prev.cloud);
            prev = pose;
        }
        const mid = vaultAssemblePose(0.3);
        expect(mid.door).toBeGreaterThan(mid.stack);
        expect(mid.stack).toBeGreaterThan(mid.cloud);
    });

    it('expo-out: parts are mostly settled well before the end', () => {
        // Expo-out front-loads: at half time the door is already past 90%.
        expect(vaultAssemblePose(0.6).door).toBeGreaterThan(0.9);
    });
});

describe('vaultIdlePose: the idle motion itself', () => {
    it('is still at t=0 and moves by t=6', () => {
        const at0 = vaultIdlePose(0);
        const at6 = vaultIdlePose(6);
        expect(at0.sway).toBe(0);
        expect(at0.cloudBob).toBe(0);
        expect(at0.accentSpin).toBe(0);
        expect(at0.ringTurn).toBe(0);
        expect(at6.sway).not.toBe(0);
        expect(at6.cloudBob).not.toBe(0);
        expect(at6.accentSpin).toBeGreaterThan(0);
        expect(at6.ringTurn).toBeGreaterThan(0);
    });

    it('stays perceptible but not seasick: sway and bob never exceed their amplitudes', () => {
        for (let t = 0; t <= 60; t += 0.25) {
            const pose = vaultIdlePose(t);
            expect(Math.abs(pose.sway)).toBeLessThanOrEqual(0.18);
            expect(Math.abs(pose.cloudBob)).toBeLessThanOrEqual(0.28);
            expect(pose.glowPulse).toBeGreaterThanOrEqual(0);
            expect(pose.glowPulse).toBeLessThanOrEqual(1);
        }
        // Bigger than the old motion (sway 0.1, bob 0.12) that a 6 s
        // pixel sample could not see: the amplitudes must actually grow.
        expect(Math.max(...Array.from({ length: 25 }, (_, i) => Math.abs(vaultIdlePose(i * 0.25).sway)))).toBeGreaterThan(0.1);
        expect(Math.max(...Array.from({ length: 25 }, (_, i) => Math.abs(vaultIdlePose(i * 0.25).cloudBob)))).toBeGreaterThan(0.12);
    });

    it('the accent keeps turning, slowly, the longer the scene runs', () => {
        expect(vaultIdlePose(10).accentSpin).toBeGreaterThan(vaultIdlePose(5).accentSpin);
        expect(vaultIdlePose(5).accentSpin).toBeGreaterThan(vaultIdlePose(0).accentSpin);
    });
});

describe('VaultScene: the loop applies the idle pose', () => {
    it('sways the scene with no mouse input', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        // One frame at t=0 to settle the base pose: the scene itself is
        // still.
        stepFrames(1);
        const group = findGroup('scene');
        expect(group, 'the scene group must exist').toBeDefined();
        expect(group!.rotation.y).toBe(0);

        // Six idle seconds, no pointer events at all.
        probe.now = 6;
        stepFrames(20);
        expect(probe.renders).toBeGreaterThan(0);
        // The sway lerps toward sin(6 * 0.22) * 0.18 ≈ 0.174 — after 20
        // frames it is well past 0.03. Before the fix the group never
        // moved without a mouse (rotation stayed 0).
        expect(group!.rotation.y).toBeGreaterThan(0.03);
        unmount();
    });

    it('spins the vault wheel (spokes + pine hub) slowly while the scene idles', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        const wheel = findGroup('door-wheel');
        expect(wheel, 'the door wheel group must exist').toBeDefined();
        expect(wheel!.rotation.z).toBe(0);
        probe.now = 6;
        stepFrames(5);
        expect(wheel!.rotation.z).toBeGreaterThan(0.5);
        unmount();
    });

    it('stays static under prefers-reduced-motion: no canvas, no frames', () => {
        setMatchMedia(true);
        const { container, unmount } = mount(createElement(VaultScene));
        expect(container.querySelector('canvas')).toBeNull();
        expect(rafQueue.length).toBe(0);
        expect(probe.renders).toBe(0);
        unmount();
    });
});

describe('vaultScrollPose: the scroll-linked pose (pure, no WebGL)', () => {
    it('is neutral at p=0 and clamps outside [0, 1]', () => {
        const at0 = vaultScrollPose(0);
        expect(at0.doorAngle).toBe(0);
        expect(at0.glow).toBe(0);
        expect(at0.turn).toBe(0);
        expect(at0.spread).toBe(0);
        expect(at0.scale).toBe(1);
        expect(at0.dolly).toBe(0);
        // ROUND 8 housekeeping (29 Nov 2026): the rise field is removed
        // (dead — VaultScene's loop never applied it).
        expect(vaultScrollPose(-0.5)).toEqual(at0);
        expect(vaultScrollPose(2)).toEqual(vaultScrollPose(1));
    });

    it('opens the door, spills the glow and dollies in as the hero scrolls away', () => {
        const half = vaultScrollPose(0.5);
        const full = vaultScrollPose(1);
        expect(half.doorAngle).toBeGreaterThan(0);
        expect(full.doorAngle).toBeGreaterThan(half.doorAngle);
        // ROUND 5 (29 Nov 2026) — the door stopped at 80° (1.40 rad),
        // not ~100°: at 100° it passed through exactly 90° (edge-on)
        // at ~1.0 page and the view flipped abruptly to a thin line
        // (browser check 29 Nov ~02:41 IST, bug 6c). 80° is still
        // fully open — the interior is clear — and the door always
        // reads as a substantial slab, never a thin edge.
        // ROUND 6 (29 Nov 2026) — that 80° cap was WRONG, and the rig
        // proved it: at 80° the panel stands almost parallel to the
        // view direction, right in front of the camera, occluding most
        // of the interior disc (the helper said 1319px at p=0.8 while
        // the render showed 115–327px) and its pine hub looms in the
        // left foreground at 1.2 pages (the green block). The door now
        // ends at 120° (2.10 rad), folded back against the left wall,
        // out of the camera's path. It passes through 90° transiently
        // mid-swing and ends folded back, not edge-on — so the round-5
        // concern (ending edge-on, a thin flip) does not apply.
        expect(full.doorAngle).toBeGreaterThanOrEqual(2.05);
        expect(full.doorAngle).toBeLessThanOrEqual(2.15);
        expect(full.doorAngle).toBeGreaterThan(Math.PI / 2);
        expect(full.glow).toBe(1);
        expect(half.glow).toBeGreaterThan(0);
        expect(half.glow).toBeLessThan(1);
        expect(full.spread).toBeGreaterThan(half.spread);
        expect(full.dolly).toBeGreaterThan(half.dolly);
        // ROUND 8 housekeeping (29 Nov 2026): the rise field is removed
        // (dead — VaultScene's loop never applied it).
        // DRAMATIC, not the old ≤0.45 rad / ≤0.9 spread that did not read.
        expect(full.spread).toBeGreaterThanOrEqual(2);
        expect(full.dolly).toBeGreaterThanOrEqual(4);
        // VISIBILITY FIX (28 Nov 2026) — the turn squares up for the
        // entry: it peaks mid-ritual (p=0.7) and eases back as the camera
        // flies in, so the doorway faces the camera at the end instead
        // of sitting 46° off-axis while the camera dollies at it.
        expect(vaultScrollPose(0.7).turn).toBeGreaterThan(0.45);
        expect(full.turn).toBeLessThanOrEqual(0.2);
        // Bounded: the scene never grows past 1.15x.
        expect(full.scale).toBeLessThanOrEqual(1.15);
        expect(full.scale).toBeGreaterThanOrEqual(1);
    });
});

describe('vaultFloatPose: per-layer drift so depth reads', () => {
    it('is bounded and phase-shifted: two layers never bob in lockstep', () => {
        for (let t = 0; t <= 30; t += 0.25) {
            const pose = vaultFloatPose(t, 0);
            expect(Math.abs(pose.y)).toBeLessThanOrEqual(0.1);
            expect(Math.abs(pose.tilt)).toBeLessThanOrEqual(0.05);
        }
        expect(vaultFloatPose(2, 0).y).not.toBeCloseTo(vaultFloatPose(2, 2.1).y, 2);
    });
});

describe('VaultScene: the vault-door composition', () => {
    it('builds the door (ring, disc, 6 spokes, pine hub), the stack inside, depth layers and a particle field', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        expect(findGroup('scene')).toBeDefined();
        expect(findGroup('door-pivot')).toBeDefined();
        expect(findGroup('door-wheel')).toBeDefined();
        expect(findGroup('stack')).toBeDefined();
        // ROUND 5 (29 Nov 2026) — the clouds are GONE (bug 6b): the
        // three white puffs bobbed above the lintel at 0.6–0.8 pages
        // and read as three odd white spheres sitting on the vault
        // frame. The vault door needs no cloud; the orbit ring and
        // dust carry the atmosphere.
        expect(findGroup('cloud'), 'the cloud must be removed — it read as white spheres on the frame').toBeUndefined();
        expect(findGroup('far-cloud'), 'the far cloud must be removed with it').toBeUndefined();
        expect(findGroup('back-layer')).toBeDefined();
        expect(findGroup('front-layer')).toBeDefined();
        expect(findMesh('door-ring')).toBeDefined();
        expect(findMesh('door-disc')).toBeDefined();
        // 6 spokes as 3 bars through the hub.
        expect(findMeshes('door-spoke').length).toBe(3);
        expect(findMesh('pine-hub')).toBeDefined();
        // RITUAL (28 Nov 2026 follow-up): the numbered dial ring on the
        // door face, the fixed pine notch it turns under, four bolts in
        // the frame, and the thick doorway the door sits in.
        expect(findMesh('dial-ring')).toBeDefined();
        expect(findMesh('dial-notch')).toBeDefined();
        expect(findMeshes('door-bolt').length).toBe(4);
        expect(findGroup('door-frame')).toBeDefined();
        expect(findMesh('frame-jamb-left')).toBeDefined();
        expect(findMesh('frame-jamb-right')).toBeDefined();
        expect(findMesh('frame-lintel')).toBeDefined();
        expect(probe.meshes.length).toBeGreaterThan(15);
        expect(probe.points.length).toBe(1);
        unmount();
    });

    it('assembles visibly: the door flies in from an offset position and settles', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        const pivot = findGroup('door-pivot')!;
        // t=0: door still offset left/up/back.
        expect(pivot.position.x).toBeLessThan(-3);
        probe.now = 2;
        stepFrames(5);
        // Settled: door hinge at its base.
        expect(pivot.position.x).toBeCloseTo(-1.7, 6);
        unmount();
    });

    it('spreads the depth layers apart and opens the door as the hero scrolls away (rect path)', () => {
        const { container, unmount } = mount(createElement(VaultScene));
        const host = container.querySelector('.hero-scene') as HTMLElement;
        // Hero half scrolled away: top -200 of a 400-tall hero.
        host.getBoundingClientRect = () =>
            ({ top: -200, height: 400, bottom: 200, left: 0, right: 640, width: 640, x: 0, y: -200, toJSON: () => ({}) }) as DOMRect;
        // Assembly done before the scroll is read, so the door angle is
        // the scroll pose alone.
        probe.now = 2;
        const baseScale = findGroup('scene')!.scale.x;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        const group = findGroup('scene')!;
        const back = findGroup('back-layer')!;
        const front = findGroup('front-layer')!;
        const pivot = findGroup('door-pivot')!;
        stepFrames(30);
        // Halfway scrolled: layers have spread in opposite directions,
        // the group has turned past the idle sway alone, and the scene
        // grows as the camera dollies in.
        //
        // RITUAL (28 Nov 2026 follow-up) — the door is NOT half open at
        // p=0.5 any more: the dial (0–0.3) and the bolts (0.3–0.4) come
        // first, and the swing (0.4–0.7, eased) has only just begun, so
        // at p=0.5 the door is ~0.31 rad open — cracked, not swung. The
        // scale is still 1 too: the camera only dollies in the inside
        // phase (p≥0.7), so the scene holds its size through the ritual.
        // (Round 6: 0.207 → 0.311 — the door max went 80° → 120°, so
        // the eased angle at p=0.5 scales by 2.1/1.4 = 1.5×.)
        expect(back.position.x).toBeLessThan(0);
        expect(front.position.x).toBeGreaterThan(0);
        expect(front.position.x).toBeCloseTo(-back.position.x, 6);
        expect(group.rotation.y).toBeGreaterThan(0.1);
        expect(pivot.rotation.y).toBeCloseTo(-0.311, 2);
        expect(group.scale.x).toBe(baseScale);
        // Further down (p=0.9, inside phase): the door is fully open and
        // the scene has grown as the camera dollies through the doorway.
        host.getBoundingClientRect = () =>
            ({ top: -360, height: 400, bottom: 40, left: 0, right: 640, width: 640, x: 0, y: -360, toJSON: () => ({}) }) as DOMRect;
        stepFrames(5);
        expect(pivot.rotation.y).toBeCloseTo(-2.10, 6);
        expect(group.scale.x).toBeGreaterThan(baseScale);
        expect(group.scale.x).toBeLessThanOrEqual(1.15);
        unmount();
    });

    it('reads scroll progress from the scrollProgressRef prop when provided, not the host rect', () => {
        const ref = { current: 0.5 };
        const { container, unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        const host = container.querySelector('.hero-scene') as HTMLElement;
        // The rect says p=0 (hero fully in view) — the ref must win.
        host.getBoundingClientRect = () =>
            ({ top: 0, height: 400, bottom: 400, left: 0, right: 640, width: 640, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(3);
        const pivot = findGroup('door-pivot')!;
        // RITUAL (28 Nov 2026 follow-up): at p=0.5 the dial (0–0.3) and
        // bolts (0.3–0.4) are done and the eased swing (0.4–0.7) is
        // ~26% through — the door is ~0.31 rad open, not half open.
        // (Round 6: 0.207 → 0.311 — the door max went 80° → 120°.)
        expect(pivot.rotation.y).toBeCloseTo(-0.311, 2);
        // Live: the ref is read every frame, so a later scroll moves it.
        ref.current = 1;
        stepFrames(3);
        expect(pivot.rotation.y).toBeCloseTo(-2.10, 6);
        unmount();
    });

    it('spills warm light from inside the vault as the door opens', () => {
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        expect(probe.lights.length).toBe(1);
        const glow = probe.lights[0];
        // Door closed: only the faint idle pulse, never a flood.
        expect(glow.intensity).toBeLessThan(0.3);
        ref.current = 1;
        stepFrames(2);
        expect(glow.intensity).toBeGreaterThan(2);
        unmount();
    });

    it('bobs the back and front layers out of phase while idling', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        probe.now = 3;
        stepFrames(10);
        const back = findGroup('back-layer')!;
        const front = findGroup('front-layer')!;
        expect(back.position.y).not.toBeCloseTo(front.position.y, 2);
        unmount();
    });
});

describe('VaultScene: the door ritual (dial → bolts → swing)', () => {
    /** The top bolt: the one on the vertical axis above the door centre. */
    const topBolt = () =>
        findMeshes('door-bolt').find((m) => Math.abs(m.position.x) < 0.01 && m.position.y > 0);

    it('retracts the four bolts into the frame before the door swings', () => {
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        // Assembly done first, so the bolt positions are the scroll pose alone.
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        // Extended: the bolt's centre sits out at the frame (r ≈ 2.0),
        // its outer end biting into the jamb — and it sits PROUD of the
        // frame face (local z 0.25 → absolute z 0), so it reads as a
        // locking bar on the surface instead of vanishing between the
        // ring and the jamb.
        expect(topBolt(), 'four bolts must exist, one at the top').toBeDefined();
        expect(topBolt()!.position.y).toBeCloseTo(2.0, 6);
        expect(topBolt()!.position.z).toBeCloseTo(0.25, 6);
        // Mid-retract (p=0.35, halfway through the bolts phase): the bolt
        // has slid halfway in (r ≈ 1.725) — and the door has NOT moved.
        ref.current = 0.35;
        stepFrames(2);
        expect(topBolt()!.position.y).toBeCloseTo(1.725, 6);
        expect(findGroup('door-pivot')!.rotation.y).toBeCloseTo(0, 6);
        // Bolts fully in (p=0.4): the bolt centre is at r ≈ 1.45, its
        // outer end inside the door ring — the mechanism is done before
        // the move.
        ref.current = 0.4;
        stepFrames(2);
        expect(topBolt()!.position.y).toBeCloseTo(1.45, 6);
        expect(findGroup('door-pivot')!.rotation.y).toBeCloseTo(0, 6);
        unmount();
    });

    it('turns the numbered dial as the scroll advances through the dial phase', () => {
        const ref = { current: 0.15 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(3);
        const wheel = findGroup('door-wheel')!;
        // Idle spin alone at t=2 is 0.4 rad; the dial (readout 15.5 at
        // p=0.15, × 3.6° ≈ 0.97 rad) turns it well past that — the wheel
        // is a dial that moves with the scroll, not just idling.
        expect(wheel.rotation.z).toBeGreaterThan(1);
        expect(wheel.rotation.z).toBeLessThan(1.6);
        unmount();
    });

    it('holds the dial still once the combination is set', () => {
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(3);
        // No scroll: the wheel turns only with the idle spin (0.4 rad).
        expect(findGroup('door-wheel')!.rotation.z).toBeCloseTo(0.4, 6);
        unmount();
    });
});

describe('VaultScene: the visibility fix pass (28 Nov 2026) — the payoff must read', () => {
    it('the numbered dial ring is scroll-only: idle time never moves the number under the notch', () => {
        // VISIBILITY FIX finding 5 — the readout ticked 45 → 47 at the
        // SAME scroll position. One cause was the wheel's idle spin
        // rotating the numbered ring under the notch while the strip
        // readout stayed put. The ring now lives in its own group and
        // turns ONLY with scroll.dialAngle; the handle (spokes + hub)
        // keeps the idle spin.
        const ref = { current: 0.15 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(3);
        const dialGroup = findGroup('dial-ring-group');
        expect(dialGroup, 'the dial ring group must exist').toBeDefined();
        // Readout 15.5 at p=0.15 × 3.6° ≈ 0.97 rad — the ring's angle
        // is the dial angle alone, no idle spin on top.
        expect(dialGroup!.rotation.z).toBeCloseTo(0.97, 2);
        unmount();

        // No scroll, six idle seconds: the ring does not move at all,
        // while the handle still idles. (Clear the probe first: the
        // stub records every group ever constructed, so the first
        // mount's dial group would otherwise shadow the second's.)
        probe.groups.length = 0;
        probe.meshes.length = 0;
        probe.lights.length = 0;
        probe.points.length = 0;
        const still = { current: 0 };
        const second = mount(createElement(VaultScene, { scrollProgressRef: still }));
        probe.now = 6;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(3);
        expect(findGroup('dial-ring-group')!.rotation.z).toBe(0);
        expect(findGroup('door-wheel')!.rotation.z).toBeGreaterThan(0.5);
        second.unmount();
    });

    it('the warm glow physically spills out of the doorway as the door opens', () => {
        // VISIBILITY FIX finding 2 — no warm light spill: the old light
        // sat inside the vault at a fixed z with intensity ≤2.65, on top
        // of ambient 0.9 + sun 1.2, so the spill never read. The light
        // now travels out of the doorway (z −1.0 → +0.65) and floods to
        // intensity 9 as the door opens.
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        const glow = probe.lights[0];
        expect(glow.position.z).toBeCloseTo(-1.0, 6);
        ref.current = 1;
        stepFrames(2);
        expect(glow.position.z).toBeCloseTo(0.65, 6);
        expect(glow.intensity).toBeGreaterThan(8);
        unmount();
    });

    it('the spill is a visible volume, not just a light value: a floor pool and a doorway glow', () => {
        // VISIBILITY FIX finding 2 — light must show ON the frame, on
        // the floor, and as a glow volume. Two warm gradient volumes do
        // that even in a bright scene: a pool on the floor in front of
        // the door and a glow card filling the doorway.
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        const pool = findMesh('spill-pool');
        const door = findMesh('spill-door');
        expect(pool, 'the floor light pool must exist').toBeDefined();
        expect(door, 'the doorway glow card must exist').toBeDefined();
        const poolMat = pool!.material as { opacity?: number };
        const doorMat = door!.material as { opacity?: number };
        expect(poolMat.opacity).toBe(0);
        expect(doorMat.opacity).toBe(0);
        ref.current = 1;
        stepFrames(2);
        expect(poolMat.opacity).toBeGreaterThan(0.3);
        expect(doorMat.opacity).toBeGreaterThan(0.2);
        unmount();
    });

    it('the interior is lit, not a black hole: the back wall glows warm amber and the stack is lit', () => {
        // VISIBILITY FIX finding 3 — opening revealed a black circular
        // interior with a small green dot. The back wall now carries a
        // warm amber emissive that ramps with the swing, and the spill light
        // (above) washes the stack from the front.
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        const interior = findMesh('interior');
        expect(interior, 'the interior back wall must exist').toBeDefined();
        const interiorMat = interior!.material as { emissiveIntensity?: number };
        expect(interiorMat.emissiveIntensity).toBe(0);
        ref.current = 1;
        stepFrames(2);
        expect(interiorMat.emissiveIntensity).toBeGreaterThan(0.5);
        unmount();
    });

    it('the door reads as a heavy door: thick disc with a distinct darker edge band and rivets', () => {
        // VISIBILITY FIX — the door read as "the circular dial disc
        // swinging edge-on". The disc is now a 0.34-thick slab whose
        // edge band is a different, darker steel from its face (a
        // material array: [edge, face, face]), with eight rivet studs
        // on the ring so the swing reads as a heavy door, not a flat disc.
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        const disc = findMesh('door-disc');
        expect(disc, 'the door disc must exist').toBeDefined();
        expect(Array.isArray(disc!.material)).toBe(true);
        expect((disc!.material as unknown[]).length).toBe(3);
        expect(findMeshes('door-rivet').length).toBe(8);
        unmount();
    });

    it('the bolts are pine and self-lit, so they cannot blend into the ring', () => {
        // VISIBILITY FIX finding 1 — the old bolts were the same stone
        // grey as the door ring (0x57534E in light, 0xd8d2c6 in dark),
        // so they vanished. They are now pine with a slight emissive.
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        const bolts = findMeshes('door-bolt');
        expect(bolts.length).toBe(4);
        for (const bolt of bolts) {
            const boltMat = bolt.material as { emissiveIntensity?: number };
            expect(boltMat.emissiveIntensity).toBeGreaterThan(0);
        }
        unmount();
    });
});

describe('VaultScene: the final fix (28 Nov 2026) — the light must be WARM, with falloff', () => {
    it('the doorway light is warm amber, not pine: point light, interior wall and spill volumes', () => {
        // Browser check (28 Nov ~01:40 IST): the doorway went solid
        // bright pine-green and the floor pool was a flat pale mint
        // rectangle — no warm light anywhere. The pine accent stays for
        // the UI (hub, notch, bolts); the LIGHT itself is amber/gold.
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        const glow = probe.lights[0];
        expect(glow.color, 'the point light must be warm amber, not pine').toBe(0xffb347);
        const interior = findMesh('interior')!;
        const interiorMat = interior.material as { emissive?: { hex?: number } };
        expect(interiorMat.emissive?.hex, 'the back wall emissive must be warm amber').toBe(0xffb347);
        unmount();
    });

    it('the spill volumes have a real falloff: radial gradient maps, normal blending — never flat additive mint', () => {
        // Browser check: the pool was a FLAT pale-mint rectangle. Two
        // causes: additive blending on a near-white floor can only wash
        // toward white (mint), and the cards had a uniform opacity, so
        // there was no falloff at all. The volumes are now warm radial
        // gradients (bright at the doorway, fading outward) with normal
        // blending, so they read as warm light on a bright floor too.
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        for (const name of ['spill-pool', 'spill-door']) {
            const mesh = findMesh(name);
            expect(mesh, `${name} must exist`).toBeDefined();
            const mat = mesh!.material as { blending?: unknown; map?: unknown };
            expect(mat.blending, `${name} must use normal blending, not additive`).toBe(1);
            expect(mat.map, `${name} must carry a gradient map for the falloff`).toBeDefined();
        }
        unmount();
    });

    it('the gradient falls off: opaque warm amber at the doorway, transparent at the edge', () => {
        // The falloff itself is a pure function of the stops, so it is
        // pinned without WebGL: bright warm amber at the centre, fading
        // to fully transparent at the edge — never a flat rectangle.
        const stops = glowGradientStops();
        expect(stops.length).toBeGreaterThanOrEqual(2);
        expect(stops[0].offset).toBe(0);
        expect(stops[stops.length - 1].offset).toBe(1);
        expect(stops[0].color).toMatch(/255,\s*179,\s*71/);
        expect(stops[0].color).toMatch(/0\.9[0-9]?\)$/);
        expect(stops[stops.length - 1].color).toMatch(/,\s*0\)$/);
        // Alpha decreases monotonically outward — the falloff.
        const alphas = stops.map((s) => Number(s.color.match(/,\s*([0-9.]+)\)$/)?.[1] ?? NaN));
        for (let i = 1; i < alphas.length; i++) {
            expect(alphas[i]).toBeLessThanOrEqual(alphas[i - 1]);
        }
    });

    it('the warm tint persists far out: the pool still reads on the floor the camera sees at the end of the dolly', () => {
        // ROUND 5 follow-up (29 Nov 2026, bug 4) — the exit leaves a
        // dead pale-cream band: the lower canvas is bare floor. The
        // pool's bright centre sits below the camera's view at the end
        // of the dolly (its centre ~46° down, the view reaching only
        // ~33°), so only the gradient's far falloff reaches the floor
        // the camera actually sees (z≈−1 to −1.5, offset 0.64–0.84 of
        // the pool radius) — and the old falloff (0.45 at 0.45, 0 at
        // the edge) was nearly transparent there. The falloff is
        // slower now: the warm tint must still be ≥0.25 alpha at
        // offset 0.75, so the floor the camera sees carries warm light
        // instead of flat cream. The edge stays fully transparent
        // (pinned by the test above) and the centre stays 0.95 amber.
        const stops = glowGradientStops();
        const alphaAt = (offset: number) => {
            for (let i = 0; i < stops.length - 1; i++) {
                const a = stops[i];
                const b = stops[i + 1];
                if (offset >= a.offset && offset <= b.offset) {
                    const t = (offset - a.offset) / (b.offset - a.offset || 1);
                    const aa = Number(a.color.match(/,\s*([0-9.]+)\)$/)?.[1] ?? 0);
                    const ab = Number(b.color.match(/,\s*([0-9.]+)\)$/)?.[1] ?? 0);
                    return aa + t * (ab - aa);
                }
            }
            return 0;
        };
        expect(alphaAt(0.75)).toBeGreaterThanOrEqual(0.25);
        expect(alphaAt(0.64)).toBeGreaterThanOrEqual(0.35);
    });

    it('no light leaks before the door opens: the glow is exactly zero while closed, even at the idle-pulse peak', () => {
        // Browser check: a faint pool was already visible BEFORE the door
        // opened. Cause: the point light carried an un-gated idle pulse
        // (+ glowPulse × 0.2), and with no shadow maps that light leaks
        // through the closed door onto the floor. The pulse now only
        // breathes on top of the open light — zero while closed.
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        // t ≈ 1.43 s: sin(1.43 × 1.1) ≈ 1, so glowPulse ≈ 1 (its peak).
        probe.now = 1.43;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        expect(probe.lights[0].intensity).toBe(0);
        // And the volumes are invisible too (opacity 0 until the swing).
        const poolMat = findMesh('spill-pool')!.material as { opacity?: number };
        const doorMat = findMesh('spill-door')!.material as { opacity?: number };
        expect(poolMat.opacity).toBe(0);
        expect(doorMat.opacity).toBe(0);
        unmount();
    });
});

describe('VaultScene: round 5 (29 Nov 2026) — no green at the edges, no white spheres, a bigger doorway', () => {
    it('the depth layers fade out during the dolly: no green tab or grey card at any canvas edge at 04/inside', () => {
        // Browser check 29 Nov ~02:41 IST, bug 3: at 1.2–1.3 pages a
        // green block (~120px) sat at the right canvas edge on top of
        // the swung-open door, plus a thin green sliver at the left.
        // It was NOT a bolt (the bolts stow into the frame by p=0.7)
        // — it was the front layer's pine tab on the foreground card,
        // which spreads right and lingers at the edge while the camera
        // flies in (the back cards linger at the left edge the same
        // way). ROUND 5 follow-up (29 Nov 2026, bug 3) — the layers
        // used to fade over the dolly (p 0.7–0.85), i.e. DURING the
        // inside phase, so at 1.2 pages (true p≈0.757) they were still
        // 62% visible and the tab read as a green block at the edge.
        // The fade now runs over p 0.55–0.75 (late swing into early
        // dolly) and is COMPLETE before the inside phase is sampled,
        // so at 04/inside there is no green at any edge.
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        const opacityOf = (name: string) =>
            (findMesh(name)!.material as { opacity?: number }).opacity ?? 1;
        // At rest the layers are fully there (the composition needs them).
        expect(opacityOf('front-card')).toBeGreaterThan(0.9);
        expect(opacityOf('front-tab')).toBeGreaterThan(0.9);
        for (const card of findMeshes('back-card')) {
            expect((card.material as { opacity?: number }).opacity).toBeGreaterThan(0.8);
        }
        // Mid-fade (p=0.65): fading, not gone — the exit is gradual.
        ref.current = 0.65;
        stepFrames(2);
        expect(opacityOf('front-card')).toBeGreaterThan(0);
        expect(opacityOf('front-card')).toBeLessThan(0.9);
        expect(opacityOf('front-tab')).toBeLessThan(0.9);
        // Inside (p≥0.75): gone — opacity 0 and hidden, so nothing
        // (not even a transparent depth-writing card) lingers at an edge.
        ref.current = 0.9;
        stepFrames(2);
        expect(opacityOf('front-card')).toBe(0);
        expect(opacityOf('front-tab')).toBe(0);
        for (const card of findMeshes('back-card')) {
            expect((card.material as { opacity?: number }).opacity).toBe(0);
        }
        const frontLayer = findGroup('front-layer') as unknown as { visible?: boolean } | undefined;
        const backLayer = findGroup('back-layer') as unknown as { visible?: boolean } | undefined;
        expect(frontLayer?.visible).toBe(false);
        expect(backLayer?.visible).toBe(false);
        unmount();
    });

    it('the interior disc is the bigger back wall: the scene builds it from INTERIOR_DISC_RADIUS', () => {
        // The disc radius is the shared constant (vaultRitual.ts) —
        // the scene must use it, not a stale literal, or the helper
        // and the render disagree again (bug 1). Source pin: the
        // interior cylinder is constructed from the constant.
        const src = readFileSync('src/components/landing/VaultScene.tsx', 'utf8');
        expect(src).toMatch(/cyl\(\s*INTERIOR_DISC_RADIUS\s*,\s*INTERIOR_DISC_RADIUS\s*,/);
        expect(src).toMatch(/INTERIOR_DISC_RADIUS/);
    });

    it('the stack slabs are the smaller readable sizes, not the old giant brown slabs', () => {
        // Browser check 29 Nov ~02:41 IST, bug 6a: the 2.2-wide stone
        // slab + 2.0-wide ink slab became an unreadable giant brown
        // mass (~1130px) at 1.5–1.7 pages. The slabs are now 1.9 and
        // 1.7 wide, from the exported constants the render-geometry
        // test projects.
        const src = readFileSync('src/components/landing/VaultScene.tsx', 'utf8');
        expect(src).toMatch(/STACK_SLAB_STONE_WIDTH/);
        expect(src).toMatch(/STACK_SLAB_INK_WIDTH/);
    });
});

describe('VaultScene: scale/composition pass (29 Nov 2026) — the doorway must fill the viewport', () => {
    it('vaultFrameOffsetX frames the vault right of the copy at rest and centres it once the copy is gone', () => {
        // SCALE FIX — the doorway never filled the viewport because the
        // canvas lived in the right grid column (~27% of a 1919px
        // viewport). The canvas is full-bleed now, so the scene must
        // frame itself against the copy: at rest the vault sits right
        // of the copy (centre at FRAME_REST_CENTRE of the viewport
        // width) and drifts to the centre as the copy fades (p 0→0.35).
        const tanHalf = Math.tan(((38 / 2) * Math.PI) / 180);
        const centreFrac = (aspect: number) =>
            0.5 + vaultFrameOffsetX(0, aspect) / (2 * tanHalf * 10 * aspect);
        for (const aspect of [1.6, 1.92]) {
            expect(centreFrac(aspect)).toBeCloseTo(FRAME_REST_CENTRE, 2);
            expect(vaultFrameOffsetX(0.35, aspect)).toBe(0);
            expect(vaultFrameOffsetX(0.7, aspect)).toBe(0);
            expect(vaultFrameOffsetX(1, aspect)).toBe(0);
        }
        // Monotonic drift to centre over the copy exit.
        let prev = vaultFrameOffsetX(0, 1.92);
        for (let p = 0.05; p <= 0.35; p += 0.05) {
            const next = vaultFrameOffsetX(p, 1.92);
            expect(next).toBeLessThanOrEqual(prev + 1e-9);
            prev = next;
        }
        // Narrow desktop: the door frame's right edge stays on screen.
        const halfView12 = tanHalf * 10 * 1.2;
        expect((vaultFrameOffsetX(0, 1.2) + 2.4) / halfView12).toBeLessThanOrEqual(1);
    });

    it('vaultBoltPose: the bolts pull in during the bolts phase, then stow into the frame as the door swings', () => {
        // Stage 1 (unchanged): extended r 2.0 at rest, retracted r 1.45
        // at the end of the bolts phase, proud of the frame face.
        expect(vaultBoltPose(0, 0)).toEqual({ radius: 2.0, scale: 1, z: 0.25 });
        expect(vaultBoltPose(1, 0)).toEqual({ radius: 1.45, scale: 1, z: 0.25 });
        expect(vaultBoltPose(0.5, 0)).toEqual({ radius: 1.725, scale: 1, z: 0.25 });
        // Stage 2 (new): as the door swings the bolts slide back out
        // into the frame, shrink and sink — so they cannot loom in front
        // of the camera when it flies in at 04/inside.
        const stowed = vaultBoltPose(1, 1);
        expect(stowed.radius).toBeCloseTo(2.15, 6);
        expect(stowed.scale).toBeCloseTo(0.4, 6);
        expect(stowed.z).toBeCloseTo(-0.05, 6);
        // Stowed, the top bolt fits inside the lintel (y 3.8–4.3), the
        // side bolts inside the jambs (x 1.9–2.4), the bottom bolt below
        // the floor (y < 0). Bolt half-length at scale 0.4 is 0.14.
        expect(1.8 + stowed.radius - 0.14).toBeGreaterThanOrEqual(3.8);
        expect(1.8 + stowed.radius + 0.14).toBeLessThanOrEqual(4.3);
        expect(stowed.radius - 0.14).toBeGreaterThanOrEqual(1.9);
        expect(stowed.radius + 0.14).toBeLessThanOrEqual(2.4);
        expect(1.8 - stowed.radius + 0.14).toBeLessThanOrEqual(0);
    });

    it('the loop frames the vault right of the copy at rest and stows the bolts before the camera flies in', () => {
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        // The stub camera's aspect is 1 (jsdom host falls back to
        // 640×420, but the stub camera never takes the constructor
        // aspect) — the expected offset is computed at that aspect.
        expect(findGroup('scene')!.position.x).toBeCloseTo(vaultFrameOffsetX(0, 1), 6);
        // Bolts stowed by the end of the swing (p=0.7): the top bolt is
        // out at r 2.15, shrunk and sunk — out of the camera's way.
        ref.current = 0.7;
        stepFrames(2);
        const top = findMeshes('door-bolt').find((m) => Math.abs(m.position.x) < 0.01 && m.position.y > 0)!;
        expect(top.position.y).toBeCloseTo(2.15, 6);
        expect(top.scale.x).toBeCloseTo(0.4, 6);
        expect(top.position.z).toBeCloseTo(-0.05, 6);
        // And the frame is centred once the copy is gone.
        expect(findGroup('scene')!.position.x).toBeCloseTo(0, 6);
        unmount();
    });
});

describe('VaultScene: round 7 (29 Nov 2026) — the dust motes fade out inside', () => {
    it('the motes are full opacity at rest and gone once the camera is inside', () => {
        const ref = { current: 0 };
        const { unmount } = mount(createElement(VaultScene, { scrollProgressRef: ref }));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        expect(probe.points.length).toBe(1);
        const mat = probe.points[0].material as { opacity: number };
        // At rest the motes are atmosphere: 0.55, as built.
        expect(mat.opacity).toBeCloseTo(0.55, 6);
        // ROUND 8 (29 Nov 2026, item f) — the motes fade on their own,
        // earlier window (0.30→0.50), not with the layers (0.55→0.75):
        // at p=0.4 they are half gone, and by p=0.65 — where this test
        // used to expect them half-gone — they are already gone. The
        // intent is unchanged (gone once the camera is inside); only
        // the fade window moved earlier, because at full opacity the
        // motes read as dirt on the floor at p≈0.45.
        // Mid-fade (p=0.4): half gone.
        ref.current = 0.4;
        stepFrames(2);
        expect(mat.opacity).toBeCloseTo(0.275, 6);
        // Past the mote fade (p=0.65): gone.
        ref.current = 0.65;
        stepFrames(2);
        expect(mat.opacity).toBe(0);
        // Inside (p=0.8): gone — no dark squares on the amber floor.
        ref.current = 0.8;
        stepFrames(2);
        expect(mat.opacity).toBe(0);
        unmount();
    });
});

describe('VaultScene: round 7 (29 Nov 2026) — the stack reads as files', () => {
    it('the stack carries three file-label planes with canvas textures on the card faces', () => {
        const { unmount } = mount(createElement(VaultScene));
        probe.now = 2;
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(2);
        const stack = findGroup('stack')!;
        expect(stack, 'the stack group must exist').toBeDefined();
        const labels = stack.children.filter(
            (c) => typeof c === 'object' && c !== null && 'name' in c && typeof (c as { name: unknown }).name === 'string' && (c as { name: string }).name.startsWith('label-'),
        ) as Array<{ name: string; material: { map?: unknown; transparent?: boolean } }>;
        expect(labels.map((l) => l.name).sort()).toEqual(['label-folder', 'label-slab', 'label-stone', 'label-tall']);
        // Each label is an unlit textured plane: a map (the canvas
        // texture with the file name + glyph) and transparent so the
        // card's own colour shows through around the ink.
        for (const label of labels) {
            expect(label.material.map, `${label.name} must have a texture map`).toBeDefined();
            expect(label.material.transparent, `${label.name} must be transparent`).toBe(true);
        }
        unmount();
    });
});

describe('ROUND 8 (a) exit band — the canvas must not carry a JS inline size', () => {
    /**
     * Root cause (29 Nov 2026, from the live coordinates — the rig
     * cannot reproduce the band, probe19: full chain 998 tall, DOM
     * band 1px at settled scrollY 1680/1800, while live shows
     * 80px @ 1.6 / 205px @ 1.7 / 435px @ 1.9 with the facts bar
     * exactly on the layout model). The section + proof layout is
     * correct; the only link in the visual chain that JavaScript
     * can override is the canvas's INLINE px height, written by
     * renderer.setSize (which overrides the CSS height: 100%).
     * A stale inline height — captured at mount or on a resize
     * while the host was short — locks the canvas short even
     * though the host is 998 tall, and the ResizeObserver only
     * heals it when the host's size changes again. The fix is
     * structural: size the DRAWING BUFFER from JS
     * (setSize(w, h, false)) and let the DISPLAYED size come
     * from CSS (width/height: 100% of the host), so the canvas
     * can never be locked short by a JS-measured value. Real
     * three.js writes the inline style only when the third
     * argument is not false, so the assertion is on that
     * argument. jsdom has no layout (clientWidth/Height are 0),
     * so the component falls back to 640x420 here — the size
     * values are not the point, the updateStyle flag is.
     */
    it('sizes the renderer buffer without writing an inline canvas style (mount)', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        expect(probe.setSizeCalls.length, 'setSize must be called at mount').toBeGreaterThan(0);
        for (const args of probe.setSizeCalls) {
            expect(
                args[2],
                `setSize must pass updateStyle=false so CSS (height: 100%) governs the displayed size, got ${JSON.stringify(args)}`,
            ).toBe(false);
        }
        // The canvas itself carries no inline size either — the
        // displayed size is the stylesheet's 100%, never a px value.
        const canvas = document.querySelector('.hero-scene canvas') as HTMLCanvasElement | null;
        expect(canvas, 'the scene canvas must exist after mount').not.toBeNull();
        expect(canvas!.style.height).toBe('');
        expect(canvas!.style.width).toBe('');
        unmount();
    });

    it('sizes the renderer buffer without writing an inline canvas style (window resize)', () => {
        const { unmount } = mount(createElement(VaultScene));
        ioCallback?.([{ isIntersecting: true }]);
        stepFrames(1);
        probe.setSizeCalls.length = 0;
        act(() => {
            window.dispatchEvent(new Event('resize'));
        });
        expect(probe.setSizeCalls.length, 'setSize must be called on window resize').toBeGreaterThan(0);
        for (const args of probe.setSizeCalls) {
            expect(args[2], `resize-time setSize must pass updateStyle=false, got ${JSON.stringify(args)}`).toBe(false);
        }
        unmount();
    });
});
