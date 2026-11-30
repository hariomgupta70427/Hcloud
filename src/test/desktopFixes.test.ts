import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { streamGate } from '@/pages/filesView';
import { classifyMediaFailure } from '@/lib/mediaFailure';
import { selfTestBridge, type BridgeSelfTest } from '@/lib/streamBridge';

/**
 * Regression tests for the Phase 3 Windows recheck (29 Nov 2026):
 * the Tauri shell build was not shippable — every file click was refused,
 * images/PDFs were CSP-blocked, and >32 MiB downloads/shares truncated
 * silently. Written failing first; each block names its finding.
 */

const TAURI_KEY = '__TAURI_INTERNALS__';
function setTauriShell(on: boolean): void {
    if (on) (globalThis as Record<string, unknown>)[TAURI_KEY] = {};
    else delete (globalThis as Record<string, unknown>)[TAURI_KEY];
}

/* ── BLOCKER 1 — streamGate has no Tauri arm ─────────────────────────────── */

describe('BLOCKER 1: streamGate — desktop seam arm', () => {
    const webBlocked = {
        workerSupported: true,
        serviceWorkerSupported: false,
        controllerScriptUrl: null as string | null,
    };
    it('is ready in the Tauri shell with no Service Worker controller, when the seam is ready', () => {
        expect(streamGate({ ...webBlocked, seamReady: true })).toEqual({ kind: 'ready' });
    });
    it('stays blocked without the seam arm, even with a worker', () => {
        const gate = streamGate(webBlocked);
        expect(gate.kind).toBe('blocked');
        expect(gate.kind === 'blocked' && gate.stage).toBe('sw-unsupported');
    });
    it('still requires the mtproto worker in the shell', () => {
        const gate = streamGate({ ...webBlocked, workerSupported: false, seamReady: true });
        expect(gate.kind).toBe('blocked');
        expect(gate.kind === 'blocked' && gate.stage).toBe('worker-unsupported');
    });
    it('still requires OUR service worker on the web (seamReady absent)', () => {
        const gate = streamGate({
            workerSupported: true,
            serviceWorkerSupported: true,
            controllerScriptUrl: 'http://localhost/sw.js',
        });
        expect(gate.kind).toBe('blocked');
        expect(gate.kind === 'blocked' && gate.stage).toBe('sw-foreign-worker');
    });
    it('FilesPage passes the seam arm at every gate call site', () => {
        const src = readFileSync('src/pages/FilesPage.tsx', 'utf8');
        // One shared construction: every gate goes through buildStreamGate(),
        // which carries seamReady — no call site builds a gate inline.
        const sites = (src.match(/buildStreamGate\(\)/g) ?? []).length;
        expect(sites).toBeGreaterThanOrEqual(5);
        expect(src).toContain('seamReady,');
        // Exactly one inline gate construction remains: inside
        // buildStreamGate() itself. Every other site calls it.
        expect(src.split('streamGate({').length - 1).toBe(1);
    });
});

/* ── BLOCKER 3 — chunked downloader: never trust blob.size ────────────────── */

describe('BLOCKER 3: downloadFullFile — chunked, size-verified', () => {
    const TOTAL = 20 * 1024 * 1024 + 123;
    const CHUNK = 8 * 1024 * 1024;

    /** A fake seam that serves exact closed ranges from a deterministic buffer. */
    function fakeSeam(total: number, lieTotal?: number) {
        const calls: string[] = [];
        const fetchFn = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
            const range = init?.headers?.Range ?? '';
            calls.push(range);
            const m = /bytes=(\d+)-(\d+)/.exec(range);
            if (!m) throw new Error('downloader must request closed ranges');
            const start = Number(m[1]);
            const end = Math.min(Number(m[2]), total - 1);
            const len = end - start + 1;
            const buf = new Uint8Array(len);
            for (let i = 0; i < len; i++) buf[i] = (start + i) % 256;
            const reportedTotal = lieTotal ?? total;
            return {
                ok: true,
                status: 206,
                headers: {
                    get: (name: string) =>
                        name.toLowerCase() === 'content-range'
                            ? `bytes ${start}-${end}/${reportedTotal}`
                            : null,
                },
                arrayBuffer: async () => buf.buffer,
            } as unknown as Response;
        });
        return { fetchFn, calls };
    }

    it('assembles a >32 MiB file from closed ranges and returns the exact bytes', async () => {
        const { downloadFullFile } = await import('@/lib/desktopDownload');
        const { fetchFn, calls } = fakeSeam(TOTAL);
        const blob = await downloadFullFile('hcloud-range://localhost/stream/x', TOTAL, {
            fetchFn: fetchFn as unknown as typeof fetch,
        });
        expect(blob.size).toBe(TOTAL);
        expect(calls.length).toBe(Math.ceil(TOTAL / CHUNK));
        expect(calls[0]).toBe(`bytes=0-${CHUNK - 1}`);
        // jsdom's Blob has no arrayBuffer() and undici's Response
        // stringifies it; FileReader reads the real bytes.
        const buf = new Uint8Array(
            await new Promise<ArrayBuffer>((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => resolve(fr.result as ArrayBuffer);
                fr.onerror = () => reject(fr.error);
                fr.readAsArrayBuffer(blob);
            })
        );
        expect(buf[0]).toBe(0);
        expect(buf[TOTAL - 1]).toBe((TOTAL - 1) % 256);
    });

    it('REFUSES LOUDLY when Content-Range total disagrees with the known size', async () => {
        const { downloadFullFile } = await import('@/lib/desktopDownload');
        // The seam truncated to its 32 MiB window and says so in Content-Range.
        const { fetchFn } = fakeSeam(TOTAL, 32 * 1024 * 1024);
        await expect(
            downloadFullFile('hcloud-range://localhost/stream/x', TOTAL, {
                fetchFn: fetchFn as unknown as typeof fetch,
            })
        ).rejects.toThrow(/does not match|truncated/i);
    });

    it('REFUSES LOUDLY on a short chunk body', async () => {
        const { downloadFullFile } = await import('@/lib/desktopDownload');
        const fetchFn = vi.fn(async () => ({
            ok: true,
            status: 206,
            headers: { get: () => `bytes 0-999/1000` },
            arrayBuffer: async () => new Uint8Array(50).buffer,
        })) as unknown as typeof fetch;
        await expect(
            downloadFullFile('hcloud-range://localhost/stream/x', 1000, { fetchFn })
        ).rejects.toThrow(/short|truncated|expected/i);
    });

    it('refuses a non-206 / error status instead of blobbing an error page', async () => {
        const { downloadFullFile } = await import('@/lib/desktopDownload');
        const fetchFn = vi.fn(async () => ({
            ok: false,
            status: 503,
            statusText: 'Service Unavailable',
            headers: { get: () => null },
            arrayBuffer: async () => new Uint8Array(0).buffer,
        })) as unknown as typeof fetch;
        await expect(
            downloadFullFile('hcloud-range://localhost/stream/x', 1000, { fetchFn })
        ).rejects.toThrow(/503/);
    });
});

/* ── SHOULD-FIX 5 — selfTestBridge must probe the seam in the shell ───────── */

describe('SHOULD-FIX 5: selfTestBridge probes resolveStreamUrl()', () => {
    const realFetch = globalThis.fetch;
    let seenUrl = '';
    beforeEach(() => {
        seenUrl = '';
        globalThis.fetch = vi.fn(async (url: string) => {
            seenUrl = String(url);
            return {
                ok: true,
                status: 206,
                statusText: 'Partial Content',
                headers: { get: () => null },
                arrayBuffer: async () => new Uint8Array(16).buffer,
            } as unknown as Response;
        }) as unknown as typeof fetch;
    });
    afterEach(() => {
        globalThis.fetch = realFetch;
        setTauriShell(false);
    });

    it('in the Tauri shell fetches the hcloud-range:// seam URL, not /hcloud-stream/', async () => {
        setTauriShell(true);
        const res = await selfTestBridge({ id: 'mf-clip', name: 'clip.mp4', size: 123456, mimeType: 'video/mp4' });
        expect(res.ok).toBe(true);
        expect(seenUrl.startsWith('hcloud-range://localhost/stream/mf-clip/123456/')).toBe(true);
        expect(seenUrl).not.toContain('/hcloud-stream/');
    });

    it('on the web still fetches the Service Worker URL', async () => {
        const res = await selfTestBridge({ id: 'mf-clip', name: 'clip.mp4', size: 123456, mimeType: 'video/mp4' });
        expect(res.ok).toBe(true);
        expect(seenUrl.startsWith('/hcloud-stream/mf-clip/')).toBe(true);
    });

    it('names the seam, not the Service Worker, when the shell probe gets no response', async () => {
        const probe: BridgeSelfTest = {
            ok: false,
            status: 0,
            statusText: 'no response',
            contentRange: null,
            contentType: null,
            bytes: 0,
            expectedBytes: 16,
            stage: null,
            error: null,
            swVersion: null,
            bridgeMs: null,
            elapsedMs: 12,
            networkError: 'TypeError: Failed to fetch',
            transportName: 'Rust Range seam',
        };
        const el = {
            error: { code: 4, message: '' },
            networkState: 3,
            readyState: 0,
            buffered: { length: 0, start: () => 0, end: () => 0 },
        } as unknown as HTMLMediaElement;
        const c = await classifyMediaFailure(el, { id: 'abc', name: 'test.mp4' }, async () => probe);
        expect(c.kind).toBe('no-response');
        expect(c.detail).toContain('Rust Range seam');
        expect(c.detail).not.toContain('Service Worker bridge');
    });
});

/* ── SHOULD-FIX 7/8/9/10 — structural honesty pins ────────────────────────── */

// SHOULD-FIX 7 INVERTED by the Windows sync track (29 Nov 2026): sync is
// real now — the executor exists, the engine opens at startup, and the UI
// shows a real status card. These tests pin the NEW state: a build that
// silently reverts to viewer/player-only must fail here, not ship.
describe('SHOULD-FIX 7 (sync track): folder sync is in — engine opens at startup, ~/HCloud syncs', () => {
    it('the bundle description promises folder sync', () => {
        const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as {
            bundle: { longDescription: string };
        };
        expect(conf.bundle.longDescription).toMatch(/folder sync/i);
        expect(conf.bundle.longDescription).toMatch(/~\/HCloud.*syncs both ways|syncs both ways/i);
        expect(conf.bundle.longDescription).not.toMatch(/not in this build yet|no folder sync/i);
    });
    it('main.rs opens the sync engine at startup — fallibly, never fatal', () => {
        const src = readFileSync('src-tauri/src/main.rs', 'utf8');
        expect(src).toContain('.setup(');
        expect(src).toMatch(/open_sync_engine\(app\.handle\(\)\)/);
        // Fallible: a failed open is stored, never a fatal `?` or exit.
        expect(src).toMatch(/SyncEngineState::failed/);
        expect(src).toContain('app.manage(state)');
        expect(src).not.toContain('app.manage(engine)');
    });
    it('the build doc says folder sync is in this build', () => {
        const doc = readFileSync('docs/WINDOWS-BUILD.md', 'utf8');
        expect(doc).toMatch(/folder sync is in/i);
        expect(doc).not.toMatch(/folder sync is not in this build/i);
        expect(doc).not.toMatch(/do not expect a\s+`running: true`/i);
    });
    it('the desktop UI shows a real folder-sync card, not the not-in-this-build note', () => {
        const src = readFileSync('src/pages/AccountPage.tsx', 'utf8');
        expect(src).toMatch(/Folder sync/i);
        expect(src).not.toMatch(/not in this build/i);
        expect(src).toMatch(/Sync folder now|Syncing|Synced/);
    });
});

describe('SHOULD-FIX 8: local-disk byte source (a) is not presented as wired', () => {
    it('no app code calls the local-file registration (only desktopRange.ts itself and tests)', () => {
        const out = execSync(
            'grep -rn "registerLocalFile\\|setRangeCacheRoot" src --include="*.ts" --include="*.tsx" | grep -v "src/test/" | grep -v "src/lib/desktopRange.ts" || true',
            { encoding: 'utf8' }
        ) as string;
        expect(out.trim()).toBe('');
    });
    it('desktopRange.ts says plainly that source (a) is unwired until a cache/sync root exists', () => {
        const src = readFileSync('src/lib/desktopRange.ts', 'utf8');
        expect(src).toMatch(/not wired|not called|no .* cache/i);
    });
});

describe('SHOULD-FIX 9: first-run in the shell opens the app, not the landing page', () => {
    it('App.tsx redirects / to /app inside the Tauri shell', () => {
        const src = readFileSync('src/App.tsx', 'utf8');
        expect(src).toContain('isTauriShell');
        expect(src).toMatch(/Navigate[^>]*to="\/app"/);
    });
    it('the sign-in surface says "Signed in as a separate device" in the shell', () => {
        const src = readFileSync('src/pages/SignInPage.tsx', 'utf8');
        expect(src).toContain('Signed in as a separate device');
        expect(src).toContain('isTauriShell');
    });
    it('the sign-in copy is desktop-aware (no "lives in this browser" in the shell)', () => {
        const src = readFileSync('src/pages/SignInPage.tsx', 'utf8');
        expect(src).toMatch(/on this device, in the app's own storage/);
    });
    it('the build doc says the app opens at /app in the shell', () => {
        const doc = readFileSync('docs/WINDOWS-BUILD.md', 'utf8');
        expect(doc).toMatch(/directly on the app \(`\/app`/i);
    });
});

describe('SHOULD-FIX 4: downloads in the shell go through a blob: URL, no new capability grants', () => {
    it('FilesPage downloads via the chunked downloader + blob URL in the shell', () => {
        const src = readFileSync('src/pages/FilesPage.tsx', 'utf8');
        expect(src).toContain('downloadFullFile');
        expect(src).toContain('saveBlobToDownloads');
    });
    it('capabilities still grant only core:default + core:event:default', () => {
        const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8')) as {
            permissions: string[];
        };
        expect(caps.permissions).toEqual(['core:default', 'core:event:default']);
    });
});
