/**
 * @vitest-environment node
 */
import { describe, it, expect, beforeEach } from 'vitest';
// The Worker is plain JS (Cloudflare Workers runtime), imported directly so
// its Range / MIME / preview behaviour is pinned by the same gate as the app.
// noImplicitAny is off in tsconfig.app.json, so the untyped import is fine.
/* eslint-disable @typescript-eslint/no-explicit-any */
import worker from '../../workers/hcloud-share.js';

/**
 * Minimal in-memory R2 bucket: put/get/head/delete, with the ranged-get
 * shape the Worker relies on (`get(key, { range: { offset, length } })`).
 */
function fakeBucket() {
    const store = new Map<
        string,
        { body: Uint8Array; httpMetadata: Record<string, string>; customMetadata: Record<string, string> }
    >();
    return {
        async put(key: string, data: ArrayBuffer | Uint8Array, opts: any) {
            const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
            store.set(key, {
                body: bytes,
                httpMetadata: opts?.httpMetadata ?? {},
                customMetadata: opts?.customMetadata ?? {},
            });
        },
        async get(key: string, opts?: any) {
            const obj = store.get(key);
            if (!obj) return null;
            const range = opts?.range as { offset: number; length: number } | undefined;
            const body = range
                ? obj.body.slice(range.offset, range.offset + range.length)
                : obj.body;
            return {
                body,
                size: obj.body.length,
                httpMetadata: obj.httpMetadata,
                customMetadata: obj.customMetadata,
                arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
            };
        },
        async head(key: string) {
            const obj = store.get(key);
            if (!obj) return null;
            return { size: obj.body.length, httpMetadata: obj.httpMetadata, customMetadata: obj.customMetadata };
        },
        async delete(key: string) {
            store.delete(key);
        },
        _store: store,
    };
}

type Env = { SHARES: ReturnType<typeof fakeBucket> };

const ORIGIN = 'https://hcloud-share.guptahariom049.workers.dev';

async function call(env: Env, path: string, init?: RequestInit): Promise<Response> {
    return worker.fetch(new Request(`${ORIGIN}${path}`, init), env as any, {} as any);
}

/** Mint a live object through POST /share, then return its key. */
async function share(env: Env, filename: string, bytes: Uint8Array, contentType: string): Promise<string> {
    const res = await call(env, '/share', {
        method: 'POST',
        headers: { 'Content-Type': contentType, 'X-Filename': encodeURIComponent(filename) },
        body: bytes as unknown as BodyInit,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { key: string };
    return body.key;
}

describe('hcloud-share Worker — public links preview, not download (Track D item 7)', () => {
    let env: Env;
    beforeEach(() => {
        env = { SHARES: fakeBucket() };
    });

    it('serves an image inline with its correct Content-Type', async () => {
        const key = await share(env, 'photo.png', new Uint8Array([137, 80, 78, 71]), 'image/png');
        const res = await call(env, `/f/${key}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toBe('image/png');
        expect(res.headers.get('Content-Disposition')).toContain('inline');
        expect(res.headers.get('Content-Disposition')).not.toContain('attachment');
        expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    });

    it('does NOT trust a wrong stored type: the extension decides (mp3 stored as octet-stream)', async () => {
        const key = await share(env, 'song.mp3', new Uint8Array([73, 68, 51]), 'application/octet-stream');
        const res = await call(env, `/f/${key}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toBe('audio/mpeg');
    });

    it('falls back to the stored type for an unknown extension, then octet-stream', async () => {
        const key = await share(env, 'data.unknownext', new Uint8Array([1, 2, 3]), 'application/x-custom');
        const res = await call(env, `/f/${key}`);
        expect(res.headers.get('Content-Type')).toBe('application/x-custom');
        const key2 = await share(env, 'data2.unknownext', new Uint8Array([1, 2, 3]), 'application/octet-stream');
        const res2 = await call(env, `/f/${key2}`);
        expect(res2.headers.get('Content-Type')).toBe('application/octet-stream');
    });

    it('answers a Range request with 206 Partial Content and the right bytes', async () => {
        const bytes = new Uint8Array(1000);
        for (let i = 0; i < 1000; i++) bytes[i] = i % 256;
        const key = await share(env, 'clip.mp4', bytes, 'video/mp4');
        const res = await call(env, `/f/${key}`, { headers: { Range: 'bytes=100-199' } });
        expect(res.status).toBe(206);
        expect(res.headers.get('Content-Range')).toBe('bytes 100-199/1000');
        expect(res.headers.get('Accept-Ranges')).toBe('bytes');
        expect(res.headers.get('Content-Length')).toBe('100');
        expect(res.headers.get('Content-Type')).toBe('video/mp4');
        const got = new Uint8Array(await res.arrayBuffer());
        expect(got.length).toBe(100);
        expect(got[0]).toBe(100 % 256);
        expect(got[99]).toBe(199 % 256);
    });

    it('supports open-ended and suffix ranges', async () => {
        const bytes = new Uint8Array([10, 20, 30, 40, 50]);
        const key = await share(env, 'a.mp3', bytes, 'audio/mpeg');
        const open = await call(env, `/f/${key}`, { headers: { Range: 'bytes=3-' } });
        expect(open.status).toBe(206);
        expect(open.headers.get('Content-Range')).toBe('bytes 3-4/5');
        expect([...new Uint8Array(await open.arrayBuffer())]).toEqual([40, 50]);
        const suffix = await call(env, `/f/${key}`, { headers: { Range: 'bytes=-2' } });
        expect(suffix.status).toBe(206);
        expect(suffix.headers.get('Content-Range')).toBe('bytes 3-4/5');
        expect([...new Uint8Array(await suffix.arrayBuffer())]).toEqual([40, 50]);
    });

    it('answers an unsatisfiable range with 416 and bytes */total', async () => {
        const key = await share(env, 'a.mp3', new Uint8Array([1, 2, 3]), 'audio/mpeg');
        const res = await call(env, `/f/${key}`, { headers: { Range: 'bytes=10-20' } });
        expect(res.status).toBe(416);
        expect(res.headers.get('Content-Range')).toBe('bytes */3');
    });

    it('?download=1 serves Content-Disposition attachment', async () => {
        const key = await share(env, 'photo.png', new Uint8Array([137, 80, 78, 71]), 'image/png');
        const res = await call(env, `/f/${key}?download=1`);
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Disposition')).toContain('attachment');
        expect(res.headers.get('Content-Type')).toBe('image/png');
    });

    it('a browser visit (Accept: text/html) gets a preview page, not the raw bytes', async () => {
        const key = await share(env, 'photo.png', new Uint8Array([137, 80, 78, 71]), 'image/png');
        const res = await call(env, `/f/${key}`, { headers: { Accept: 'text/html' } });
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('text/html');
        const html = await res.text();
        expect(html).toContain(`<img`);
        expect(html).toContain(`/f/${key}`);
        expect(html).toContain('?download=1');
        expect(html).toContain('photo.png');
    });

    it('the preview page renders audio/video/pdf with the right in-browser element', async () => {
        const audio = await share(env, 'song.mp3', new Uint8Array([73, 68, 51]), 'audio/mpeg');
        const audioHtml = await (await call(env, `/f/${audio}`, { headers: { Accept: 'text/html' } })).text();
        expect(audioHtml).toContain('<audio');
        expect(audioHtml).toContain('controls');

        const video = await share(env, 'clip.mp4', new Uint8Array([0, 0, 0, 24]), 'video/mp4');
        const videoHtml = await (await call(env, `/f/${video}`, { headers: { Accept: 'text/html' } })).text();
        expect(videoHtml).toContain('<video');
        expect(videoHtml).toContain('controls');

        const pdf = await share(env, 'doc.pdf', new Uint8Array([37, 80, 68, 70]), 'application/pdf');
        const pdfHtml = await (await call(env, `/f/${pdf}`, { headers: { Accept: 'text/html' } })).text();
        expect(pdfHtml).toContain('<iframe');
        expect(pdfHtml).toContain('Download');
    });

    it('/p/:key serves the same preview page explicitly', async () => {
        const key = await share(env, 'photo.png', new Uint8Array([137, 80, 78, 71]), 'image/png');
        const res = await call(env, `/p/${key}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('text/html');
        expect(await res.text()).toContain(`<img`);
    });

    it('keeps the JSON API: share -> 201, unknown key -> 404, revoke -> 404 after revoke', async () => {
        const key = await share(env, 'note.txt', new TextEncoder().encode('hello'), 'text/plain');
        expect((await call(env, '/f/AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
        const wrong = await call(env, '/revoke', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key, revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB' }),
        });
        expect(wrong.status).toBe(403);
        // Revoke properly: fetch the real token via a second share is not
        // possible, so revoke through the stored metadata path — mint via
        // /share and read the token back from the response.
        const res = await call(env, '/share', {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain', 'X-Filename': 'note2.txt' },
            body: new TextEncoder().encode('hello2') as unknown as BodyInit,
        });
        const created = (await res.json()) as { key: string; revokeToken: string };
        const ok = await call(env, '/revoke', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: created.key, revokeToken: created.revokeToken }),
        });
        expect(ok.status).toBe(200);
        expect((await call(env, `/f/${created.key}`)).status).toBe(404);
    });

    it('a preview request for an unknown key still 404s (no preview of nothing)', async () => {
        const res = await call(env, '/f/AAAAAAAAAAAAAAAAAAAAAA', { headers: { Accept: 'text/html' } });
        expect(res.status).toBe(404);
    });

    it('allows the native shells to create public links: CORS for Tauri + Capacitor origins (Round 3)', async () => {
        // Round 3 root cause: the Worker only allowed the web + dev
        // origins, so "Create public link" failed on Windows (Tauri) and
        // Android (Capacitor) — the preflight carried no ACAO header and
        // the WebView refused the /share response. These three origins
        // are the app's own shells, nothing else.
        for (const origin of ['https://tauri.localhost', 'https://localhost', 'capacitor://localhost']) {
            const pre = await call(env, '/share', {
                method: 'OPTIONS',
                headers: {
                    Origin: origin,
                    'Access-Control-Request-Method': 'POST',
                    'Access-Control-Request-Headers': 'Content-Type, X-Filename',
                },
            });
            expect(pre.status).toBe(204);
            expect(pre.headers.get('Access-Control-Allow-Origin')).toBe(origin);
            const res = await call(env, '/share', {
                method: 'POST',
                headers: {
                    Origin: origin,
                    'Content-Type': 'image/png',
                    'X-Filename': encodeURIComponent('photo.png'),
                },
                body: new Uint8Array([137, 80, 78, 71]) as unknown as BodyInit,
            });
            expect(res.status).toBe(201);
            expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
        }
    });

    it('does NOT allow an arbitrary origin to use the share API (Round 3)', async () => {
        const pre = await call(env, '/share', {
            method: 'OPTIONS',
            headers: {
                Origin: 'https://evil.example',
                'Access-Control-Request-Method': 'POST',
                'Access-Control-Request-Headers': 'Content-Type, X-Filename',
            },
        });
        expect(pre.headers.get('Access-Control-Allow-Origin')).toBeNull();
        // The Worker still answers (no auth on the endpoint by design) but
        // a browser will not expose the response cross-origin.
        const res = await call(env, '/share', {
            method: 'POST',
            headers: { Origin: 'https://evil.example', 'Content-Type': 'image/png', 'X-Filename': 'x.png' },
            body: new Uint8Array([1]) as unknown as BodyInit,
        });
        expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('a malformed X-Filename (bad percent-encoding) does not 500: falls back to "file" (T7 audit)', async () => {
        // decodeURIComponent('%') throws URIError; an uncaught throw in the
        // Worker turned a one-byte bad header into a 500 for the whole
        // request. The share must still mint, with a safe fallback name.
        const res = await call(env, '/share', {
            method: 'POST',
            headers: { 'Content-Type': 'image/png', 'X-Filename': '%' },
            body: new Uint8Array([137, 80, 78, 71]) as unknown as BodyInit,
        });
        expect(res.status).toBe(201);
        const body = (await res.json()) as { filename: string; key: string };
        expect(body.filename).toBe('file');
        expect((await call(env, `/f/${body.key}`)).status).toBe(200);
    });
});
