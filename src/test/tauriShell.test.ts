import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

/**
 * Tauri shell wiring (Phase 3, Track A): src-tauri/ must carry exactly the
 * shell the plan specifies — Tauri 2.12.7 (CVE-2026-42184 pin), window
 * 1200x800 with useHttpsScheme from the first release (changing it later
 * strands IndexedDB), dist/ as the frontend, nsis + deb bundles, and a
 * minimal capability set (core:default + Track B's core:event:default).
 * No fs/shell/dialog grant: Tracks B/C add exactly what they need, nothing more.
 *
 * These tests read the shell files as data — they do not launch the app.
 * The Linux build + headless launch is proven separately by the build run.
 */

function readJson<T>(path: string): T {
    if (!existsSync(path)) throw new Error(`missing file: ${path}`);
    return JSON.parse(readFileSync(path, 'utf8')) as T;
}

interface TauriConf {
    productName: string;
    version: string;
    identifier: string;
    build: { frontendDist: string; devUrl: string };
    bundle: { active: boolean; targets: string[] };
    app: {
        security: { csp: string | null; devCsp: string | null };
        windows: Array<{
            label?: string;
            title: string;
            width: number;
            height: number;
            minWidth?: number;
            minHeight?: number;
            useHttpsScheme: boolean;
            visible?: boolean;
            skipTaskbar?: boolean;
            url?: string;
            dragDropEnabled?: boolean;
        }>;
    };
}

function tauriConf(): TauriConf {
    return readJson<TauriConf>('src-tauri/tauri.conf.json');
}

function cargoToml(): string {
    return readFileSync('src-tauri/Cargo.toml', 'utf8');
}

describe('Tauri shell config (src-tauri/tauri.conf.json)', () => {
    it('names the app HCloud, version 1.2.4, identifier com.hcloud.app', () => {
        const conf = tauriConf();
        expect(conf.productName).toBe('HCloud');
        expect(conf.version).toBe('1.2.4');
        expect(conf.identifier).toBe('com.hcloud.app');
    });

    it('has a main window 1200x800 plus a hidden tray status window, both with useHttpsScheme', () => {
        const conf = tauriConf();
        expect(conf.app.windows).toHaveLength(2);
        const [main, tray] = conf.app.windows;
        expect(main.width).toBe(1200);
        expect(main.height).toBe(800);
        // PLAN §4: useHttpsScheme must be true from the first release —
        // changing it later moves IndexedDB and strands user data.
        expect(main.useHttpsScheme).toBe(true);
        // Track C (29 Nov 2026): the small status window. Hidden at
        // startup, shown from the tray menu; skipTaskbar so it never
        // appears as a second app window.
        expect(tray.label).toBe('tray');
        expect(tray.url).toBe('tray');
        expect(tray.width).toBe(380);
        expect(tray.height).toBe(520);
        expect(tray.visible).toBe(false);
        expect(tray.skipTaskbar).toBe(true);
        expect(tray.useHttpsScheme).toBe(true);
    });

    it('🔴 the main window disables Tauri drag-drop so HTML5 file drops reach the page (Windows round 2 item 4)', () => {
        // Tauri 2.12.7, tauri-utils config.rs: "Disabling it is required to
        // use HTML5 drag and drop on the frontend on Windows since we replace
        // the drag drop handler of WebView2." With the handler enabled (the
        // default), wry registers its own IDropTarget over the WebView2
        // windows and the DOM `drop` event never fires for OS files — the
        // drop only arrives as a `tauri://drag-drop` event with paths. The
        // app has no such listener and needs File objects for its upload
        // machinery, so the main window turns the handler off and the
        // browser's own drop path serves web and desktop alike.
        const conf = tauriConf();
        const [main] = conf.app.windows;
        expect(main.dragDropEnabled).toBe(false);
    });

    it('serves the real web build (../dist) and the Vite dev server on 1420', () => {
        const conf = tauriConf();
        expect(conf.build.frontendDist).toBe('../dist');
        expect(conf.build.devUrl).toBe('http://localhost:1420');
    });

    it('bundles NSIS (Windows v1 target) and deb (Linux build proof)', () => {
        const conf = tauriConf();
        expect(conf.bundle.active).toBe(true);
        expect(conf.bundle.targets).toContain('nsis');
        expect(conf.bundle.targets).toContain('deb');
    });

    it('mirrors the web CSP (minus upgrade-insecure-requests) and keeps the IPC channel open', () => {
        const conf = tauriConf();
        const csp = conf.app.security.csp;
        expect(typeof csp).toBe('string');
        // Mirrored from vercel.json: mtcute WASM + MTProto + share worker.
        expect(csp).toContain("'wasm-unsafe-eval'");
        expect(csp).toContain('wss://*.web.telegram.org');
        expect(csp).toContain('frame-ancestors \'none\'');
        expect(csp).toContain("object-src 'none'");
        // Meaningless on an https origin (web CSP has it; the shell must not).
        expect(csp).not.toContain('upgrade-insecure-requests');
        // Tauri IPC travels over ipc: / http://ipc.localhost — a CSP without
        // it would block every command Tracks B/C add.
        expect(csp).toContain('ipc:');
        expect(csp).toContain('http://ipc.localhost');
    });
});

describe('Tauri capabilities (src-tauri/capabilities/default.json)', () => {
    it('grants core:default + core:event:default only — no fs, shell, dialog or network', () => {
        const caps = readJson<{ identifier: string; permissions: string[]; windows: string[] }>(
            'src-tauri/capabilities/default.json',
        );
        expect(caps.identifier).toBe('default');
        // core:event:default is Track B's grant (Range seam listens for chunk
        // requests over Tauri events). Anything else needs a Track B/C request.
        expect(caps.permissions).toEqual(['core:default', 'core:event:default']);
        // Track C (29 Nov 2026): the tray status window needs the same
        // grants as main so its invoke calls work.
        expect(caps.windows).toEqual(['main', 'tray']);
    });
});

describe('Tauri crate pins (src-tauri/Cargo.toml)', () => {
    it('pins tauri =2.12.7 (CVE-2026-42184) and tauri-build =2.7.6', () => {
        const toml = cargoToml();
        // tauri-build versions independently of tauri: there is no 2.12.x.
        expect(toml).toMatch(/tauri\s*=\s*\{\s*version\s*=\s*"=2\.12\.7"/);
        expect(toml).toMatch(/tauri-build\s*=\s*\{\s*version\s*=\s*"=2\.7\.6"/);
    });

    it('keeps dependencies to the shell set plus the Track C engine set — nothing else', () => {
        const toml = cargoToml();
        // Section ends at the next "\n[" header (a bare split('[') would cut
        // at the first `features = []` instead).
        const depsSection = toml.split('[dependencies]')[1]?.split('\n[')[0] ?? '';
        const names = depsSection
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith('#'))
            .map((l) => l.split('=')[0].trim());
        // Shell (Track A): tauri + serde + serde_json.
        // Engine (Track C, added 2026-11-28 via Cargo.toml comment):
        // notify watcher + SQLite state DB + hashing/limits.
        // Local IO (Windows sync track, 29 Nov 2026): base64 is the wire
        // form for range bytes in sync_read_local_range — a JSON array of
        // numbers would be ~4x the size for a 1 MiB chunk.
        // Folder picker (Windows round 2 item 5, 29 Nov 2026): rfd is the
        // native folder picker for "sync this folder" — no Tauri plugin
        // or capability entry needed for a plain command.
        expect(names.sort()).toEqual(
            ['base64', 'hex', 'notify', 'notify-debouncer-full', 'rfd', 'rusqlite', 'serde', 'serde_json', 'sha2', 'tauri', 'thiserror', 'walkdir'].sort(),
        );
    });
});

describe('Tauri icons (src-tauri/icons/)', () => {
    it('has the Windows .ico plus the required PNG sizes, generated from resources/icon-only.png', () => {
        for (const name of ['icon.ico', '32x32.png', '128x128.png', '128x128@2x.png', 'icon.png']) {
            expect(existsSync(`src-tauri/icons/${name}`), `missing src-tauri/icons/${name}`).toBe(true);
        }
        // ICO magic: 00 00 01 00.
        const ico = readFileSync('src-tauri/icons/icon.ico');
        expect(ico[0]).toBe(0x00);
        expect(ico[1]).toBe(0x00);
        expect(ico[2]).toBe(0x01);
        expect(ico[3]).toBe(0x00);
        // 6 entries: 16/24/32/48/64/256 (0 in the directory means 256).
        const count = ico.readUInt16LE(4);
        expect(count).toBe(6);
        const sizes = Array.from({ length: count }, (_, i) => {
            const w = ico[6 + i * 16];
            return w === 0 ? 256 : w;
        });
        expect(sizes.sort((a, b) => a - b)).toEqual([16, 24, 32, 48, 64, 256]);
    });

    it('icon.png is 512px RGBA with a transparent background and the cloud filling the frame', () => {
        // 29 Nov 2026: the taskbar showed a small cloud on a black square —
        // icon.png was 512x512 RGBA but its corners were (7,11,22,255),
        // fully opaque dark navy. The corners must be transparent, and the
        // opaque artwork must span the frame.
        const { width, height, rgba } = readPngPixels('src-tauri/icons/icon.png');
        expect(width).toBe(512);
        expect(height).toBe(512);
        const alphaAt = (x: number, y: number): number => rgba[(y * width + x) * 4 + 3];
        for (const [x, y] of [
            [0, 0],
            [511, 0],
            [0, 511],
            [511, 511],
        ]) {
            expect(alphaAt(x, y), `corner (${x},${y}) must be transparent`).toBe(0);
        }
        const box = opaqueBox(width, height, alphaAt);
        expect(box.width).toBeGreaterThan(width * 0.9);
        expect(box.height).toBeGreaterThan(height * 0.7);
    });

    it('the icon source resources/icon-only.png is RGBA with transparent corners', () => {
        const { rgba } = readPngPixels('resources/icon-only.png');
        // The source is 1024x1024; corners transparent, centre opaque.
        expect(rgba[3]).toBe(0);
        expect(rgba[(1023 * 1024 + 1023) * 4 + 3]).toBe(0);
        expect(rgba[(512 * 1024 + 512) * 4 + 3]).toBeGreaterThan(0);
    });
});

/** Opaque bounding box of an image, from an alpha reader. */
function opaqueBox(
    width: number,
    height: number,
    alphaAt: (x: number, y: number) => number,
): { width: number; height: number } {
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (alphaAt(x, y) > 0) {
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            }
        }
    }
    return { width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Minimal PNG reader for 8-bit RGBA, non-interlaced images: parses IHDR +
 * IDAT, inflates, and reverses the per-scanline filters. Enough to assert
 * transparency and coverage of the generated icons without an image
 * dependency in the test run.
 */
function readPngPixels(path: string): { width: number; height: number; rgba: Buffer } {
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
                    val = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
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

describe('@tauri-apps/api pin (package.json)', () => {
    it('is pinned ~2.12.0 and the installed copy is 2.12.x (2.13.x is refused by the CLI)', () => {
        const pkg = readJson<{ dependencies: Record<string, string> }>('package.json');
        expect(pkg.dependencies['@tauri-apps/api']).toBe('~2.12.0');
        const installed = readJson<{ version: string }>('node_modules/@tauri-apps/api/package.json');
        expect(installed.version).toMatch(/^2\.12\./);
    });
});
