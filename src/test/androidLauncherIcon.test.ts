/**
 * Android launcher icon — regression test (30 Nov 2026).
 *
 * The v1.2.2 APK shipped the OLD generic icon: a purple rounded square
 * with a white cloud + up arrow on a near-black background. The user's
 * logo is logo 14 (gradient cloud + white H, `logo-options/14-webp-vector/logo.svg`,
 * the same artwork as the Windows icon). This test pins the Android
 * launcher icons to that artwork, at every density, and pins the
 * adaptive-icon safe zone so the cloud is never clipped by a launcher mask.
 *
 * Sources of truth:
 * - Master: `resources/icon-only.png` (1024x1024, rsvg-convert from logo 14,
 *   transparent corners, opaque artwork ~96% of the canvas width).
 * - Legacy `ic_launcher.png`: the master scaled down, transparent background.
 * - `ic_launcher_round.png`: the logo fitted inside the inscribed circle.
 * - Adaptive foreground (108dp canvas): the logo at 60dp wide, centred —
 *   every opaque pixel inside the 66dp safe circle (max radius 33dp).
 * - Adaptive background: transparent, like the Windows icon.
 * - Adaptive XML: no `inset` — the safe-zone sizing is baked into the
 *   foreground PNG itself (the old XML inset both layers 16.7%).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const RES = 'android/app/src/main/res';
const OLD_ICON_SHA256 = {
    // 30 Nov 2026, mipmap-xxxhdpi, the old purple icon — must never come back.
    launcher: '50349711475452b6e5759d1d17857a1cd695346ca20d869236369310c176a991',
    foreground:
        'dfb7b49fe3cd54aee8ac50788ccd4756598caeba1e85d6a334027c481a3047e4',
    background:
        '30f77e7555536c7df224cd3eef0bbf42df69f9e457f3a90ff1d3b755a9f3c4fc',
};

/** Legacy launcher sizes (dp → px at each density). */
const LEGACY: Array<[string, number]> = [
    ['ldpi', 36],
    ['mdpi', 48],
    ['hdpi', 72],
    ['xhdpi', 96],
    ['xxhdpi', 144],
    ['xxxhdpi', 192],
];

/** Adaptive-icon canvas sizes (108dp at each density). */
const ADAPTIVE: Array<[string, number]> = [
    ['mdpi', 108],
    ['hdpi', 162],
    ['xhdpi', 216],
    ['xxhdpi', 324],
    ['xxxhdpi', 432],
];

/** A pixel of logo 14's blue gradient: strongly blue, green above red. */
function isLogoBlue(r: number, g: number, b: number): boolean {
    return b > 180 && g > r + 40 && r < 100;
}

/** A pixel of the OLD purple icon (#7B61FF-ish): red and green close, blue dominant. */
function isOldPurple(r: number, g: number, b: number): boolean {
    return b > 200 && r >= 90 && r <= 160 && g >= 60 && g <= 130 && Math.abs(g - r) < 40;
}

/** An opaque near-black pixel (the old icon's black background). */
function isOpaqueBlack(r: number, g: number, b: number, a: number): boolean {
    return a > 200 && r < 20 && g < 20 && b < 40;
}

interface Pixels {
    width: number;
    height: number;
    rgba: Buffer;
}

function pixel(p: Pixels, x: number, y: number): [number, number, number, number] {
    const i = (y * p.width + x) * 4;
    return [p.rgba[i], p.rgba[i + 1], p.rgba[i + 2], p.rgba[i + 3]];
}

/** Opaque bounding box + farthest opaque pixel from the centre, in px. */
function opaqueStats(p: Pixels): {
    box: { x0: number; y0: number; x1: number; y1: number };
    maxRadius: number;
    opaque: number;
    logoBlue: number;
    oldPurple: number;
    opaqueBlack: number;
} {
    const cx = (p.width - 1) / 2;
    const cy = (p.height - 1) / 2;
    let x0 = p.width;
    let y0 = p.height;
    let x1 = -1;
    let y1 = -1;
    let maxRadius = 0;
    let opaque = 0;
    let logoBlue = 0;
    let oldPurple = 0;
    let opaqueBlack = 0;
    for (let y = 0; y < p.height; y++) {
        for (let x = 0; x < p.width; x++) {
            const [r, g, b, a] = pixel(p, x, y);
            if (a === 0) continue;
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x);
            y1 = Math.max(y1, y);
            maxRadius = Math.max(maxRadius, Math.hypot(x - cx, y - cy));
            if (a > 200) {
                opaque++;
                if (isLogoBlue(r, g, b)) logoBlue++;
                if (isOldPurple(r, g, b)) oldPurple++;
                if (isOpaqueBlack(r, g, b, a)) opaqueBlack++;
            }
        }
    }
    return { box: { x0, y0, x1, y1 }, maxRadius, opaque, logoBlue, oldPurple, opaqueBlack };
}

function sha256(path: string): string {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('Android launcher icon — logo 14', () => {
    it('legacy ic_launcher.png is the logo at every density, on a transparent background', () => {
        for (const [density, size] of LEGACY) {
            const path = `${RES}/mipmap-${density}/ic_launcher.png`;
            expect(existsSync(path), `${path} must exist`).toBe(true);
            const p = readPngPixels(path);
            expect(p.width, `${path} width`).toBe(size);
            expect(p.height, `${path} height`).toBe(size);
            const s = opaqueStats(p);
            // The master artwork spans ~96% of the canvas (Windows icon).
            const boxW = s.box.x1 - s.box.x0 + 1;
            expect(boxW, `${path} artwork must span the frame`).toBeGreaterThan(size * 0.9);
            expect(boxW, `${path} artwork must not touch the edges`).toBeLessThan(size * 0.99);
            // Corners transparent, no opaque black background (the old icon's
            // black square), logo blue present, old purple gone.
            for (const [x, y] of [
                [0, 0],
                [size - 1, 0],
                [0, size - 1],
                [size - 1, size - 1],
            ] as const) {
                expect(pixel(p, x, y)[3], `${path} corner (${x},${y}) transparent`).toBe(0);
            }
            expect(s.opaqueBlack, `${path} must have no black background`).toBe(0);
            expect(s.logoBlue, `${path} must contain the logo blue`).toBeGreaterThan(0);
            // Logo 14's own violet (#5A2DFC) anti-aliases into a few pixels in
            // this range (0.6–1.7% of opaque pixels, measured); the old icon
            // was ~40%+ flat purple. Under 5% is the logo, not the old icon.
            expect(
                s.oldPurple,
                `${path} must not be dominated by the old purple`,
            ).toBeLessThan(s.opaque * 0.05);
        }
        expect(sha256(`${RES}/mipmap-xxxhdpi/ic_launcher.png`)).not.toBe(
            OLD_ICON_SHA256.launcher,
        );
    });

    it('ic_launcher_round.png fits the logo inside the circle at every density', () => {
        for (const [density, size] of LEGACY) {
            const path = `${RES}/mipmap-${density}/ic_launcher_round.png`;
            expect(existsSync(path), `${path} must exist`).toBe(true);
            const p = readPngPixels(path);
            expect(p.width, `${path} width`).toBe(size);
            expect(p.height, `${path} height`).toBe(size);
            const s = opaqueStats(p);
            // No opaque pixel outside the inscribed circle (1px tolerance).
            expect(s.maxRadius, `${path} artwork must fit inside the circle`).toBeLessThanOrEqual(
                size / 2 + 1,
            );
            expect(s.logoBlue, `${path} must contain the logo blue`).toBeGreaterThan(0);
            // See the legacy test: logo 14's violet anti-aliases into a few
            // pixels in this range; under 5% of opaque pixels is the logo.
            expect(
                s.oldPurple,
                `${path} must not be dominated by the old purple`,
            ).toBeLessThan(s.opaque * 0.05);
        }
    });

    it('adaptive foreground fits the logo inside the 66dp safe circle, at every density', () => {
        for (const [density, size] of ADAPTIVE) {
            const path = `${RES}/mipmap-${density}/ic_launcher_foreground.png`;
            expect(existsSync(path), `${path} must exist`).toBe(true);
            const p = readPngPixels(path);
            expect(p.width, `${path} width`).toBe(size);
            expect(p.height, `${path} height`).toBe(size);
            const s = opaqueStats(p);
            // 66dp safe circle on a 108dp canvas → radius 33/108 of the size.
            expect(
                s.maxRadius,
                `${path} no opaque pixel may leave the 66dp safe circle`,
            ).toBeLessThanOrEqual((33 / 108) * size + 1);
            // The logo is 60dp wide on the 108dp canvas: its opaque box is
            // ~53% of the canvas — neither edge-to-edge (would clip) nor tiny.
            const boxW = s.box.x1 - s.box.x0 + 1;
            expect(boxW, `${path} logo must be sized to the safe zone`).toBeGreaterThan(
                size * 0.48,
            );
            expect(boxW, `${path} logo must be sized to the safe zone`).toBeLessThan(
                size * 0.6,
            );
            expect(s.logoBlue, `${path} must contain the logo blue`).toBeGreaterThan(0);
            // See the legacy test: logo 14's violet anti-aliases into a few
            // pixels in this range; under 5% of opaque pixels is the logo.
            expect(
                s.oldPurple,
                `${path} must not be dominated by the old purple`,
            ).toBeLessThan(s.opaque * 0.05);
        }
        expect(sha256(`${RES}/mipmap-xxxhdpi/ic_launcher_foreground.png`)).not.toBe(
            OLD_ICON_SHA256.foreground,
        );
    });

    it('adaptive background is fully transparent, like the Windows icon', () => {
        for (const [density, size] of ADAPTIVE) {
            const path = `${RES}/mipmap-${density}/ic_launcher_background.png`;
            expect(existsSync(path), `${path} must exist`).toBe(true);
            const p = readPngPixels(path);
            expect(p.width, `${path} width`).toBe(size);
            expect(p.height, `${path} height`).toBe(size);
            let maxAlpha = 0;
            for (let i = 3; i < p.rgba.length; i += 4) maxAlpha = Math.max(maxAlpha, p.rgba[i]);
            expect(maxAlpha, `${path} must be fully transparent`).toBe(0);
        }
        expect(sha256(`${RES}/mipmap-xxxhdpi/ic_launcher_background.png`)).not.toBe(
            OLD_ICON_SHA256.background,
        );
    });

    it('adaptive XML references the layers with no inset (sizing is baked into the PNGs)', () => {
        for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
            const path = `${RES}/mipmap-anydpi-v26/${name}`;
            expect(existsSync(path), `${path} must exist`).toBe(true);
            const xml = readFileSync(path, 'utf8');
            expect(xml).toContain('@mipmap/ic_launcher_foreground');
            expect(xml).toContain('@mipmap/ic_launcher_background');
            expect(xml, `${name} must not inset the layers`).not.toContain('inset');
        }
    });

    it('the manifest points at the mipmap launcher icons', () => {
        const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
        expect(manifest).toContain('android:icon="@mipmap/ic_launcher"');
        expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"');
    });
});

/**
 * Minimal PNG reader for 8-bit RGBA, non-interlaced images: parses IHDR +
 * IDAT, inflates, and reverses the per-scanline filters. (Same approach as
 * the round-2 icon test in tauriShell.test.ts.)
 */
function readPngPixels(path: string): Pixels {
    const buf = readFileSync(path);
    expect(buf.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    const idat: Buffer[] = [];
    while (offset < buf.length) {
        const length = buf.readUInt32BE(offset);
        const type = buf.toString('latin1', offset + 4, offset + 8);
        const data = buf.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            bitDepth = data[8];
            colorType = data[9];
        } else if (type === 'IDAT') {
            idat.push(Buffer.from(data));
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    expect(bitDepth, `${path} must be 8-bit`).toBe(8);
    expect(colorType, `${path} must be RGBA (color type 6)`).toBe(6);
    const raw = inflateSync(Buffer.concat(idat));
    const stride = width * 4;
    const rgba = Buffer.alloc(width * height * 4);
    let p = 0;
    for (let y = 0; y < height; y++) {
        const filter = raw[p++];
        const row = raw.subarray(p, p + stride);
        p += stride;
        const prev = y === 0 ? null : rgba.subarray((y - 1) * stride, y * stride);
        const out = rgba.subarray(y * stride, (y + 1) * stride);
        for (let x = 0; x < stride; x++) {
            const a = x >= 4 ? out[x - 4] : 0;
            const b = prev ? prev[x] : 0;
            const c = prev && x >= 4 ? prev[x - 4] : 0;
            const v = row[x];
            let val: number;
            switch (filter) {
                case 0:
                    val = v;
                    break;
                case 1:
                    val = v + a;
                    break;
                case 2:
                    val = v + b;
                    break;
                case 3:
                    val = v + ((a + b) >> 1);
                    break;
                case 4: {
                    const pa = Math.abs(b - c);
                    const pb = Math.abs(a - c);
                    const pc = Math.abs(a + b - 2 * c);
                    const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
                    val = v + pr;
                    break;
                }
                default:
                    throw new Error(`unknown PNG filter ${filter} in ${path}`);
            }
            out[x] = val & 0xff;
        }
    }
    return { width, height, rgba };
}
