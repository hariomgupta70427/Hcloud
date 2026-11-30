#!/usr/bin/env node
/**
 * Serves dist/ with the EXACT Content-Security-Policy from vercel.json.
 *
 * WHY: `vite dev` and `vite preview` apply no CSP, so a feature can work locally
 * and be blocked in production by a policy nobody tested. Browser MTProto is
 * exactly that kind of feature — it needs 'wasm-unsafe-eval' for mtcute's WASM
 * crypto and wss://*.web.telegram.org in connect-src.
 *
 * Usage:
 *   npm run build
 *   npm run serve:csp        # http://localhost:4178
 *
 * The CSP is read live from vercel.json, so it cannot drift from what deploys.
 */
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const PORT = Number(process.env.PORT ?? 4178);
const ROOT = 'dist';

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const CSP = vercel.headers
    .flatMap((g) => g.headers)
    .find((h) => h.key === 'Content-Security-Policy').value;

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
    /*
     * 🔴 application/wasm IS REQUIRED, not cosmetic. `WebAssembly.instantiateStreaming`
     * rejects any other type outright. @mtcute/web then falls back to buffering the whole
     * module and calling `WebAssembly.instantiate` — which works, but silently drops the
     * streaming compile on the app's hot path. Vercel sets this type itself; this line is
     * what stops the local preview from being more forgiving than production.
     */
    '.wasm': 'application/wasm',
    '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2', '.woff': 'font/woff',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};

/**
 * A path that names a file gets a 404 — never index.html.
 *
 * 🔴 THE BUG THIS FIXES. The SPA fallback used to apply to EVERY miss, so a request for
 * `/assets/mtcute-simd-<hash>.wasm` whose hash was no longer on disk (a stale tab, a
 * half-finished rebuild) came back as `index.html` with status **200**. mtcute's loader
 * does a plain `fetch`, which does not throw on a miss, and hands the body to
 * `WebAssembly.instantiate` — reported as
 *
 *     expected magic word 00 61 73 6d, found 3c 21 64 6f @+0
 *
 * `3c 21 64 6f` is `<!do`. A missing file presented itself as a corrupt WASM module and
 * cost a full debugging round. Same reasoning as the STREAM_PREFIX exclusion below: an
 * asset miss must say it is a miss. Extensionless paths are real SPA routes (`/lab/account`)
 * and still fall through to index.html.
 */
const NAMES_A_FILE = /\.[a-z0-9]+$/i;

/** Marks our responses so an existing server can be recognised as this script. */
const SIGNATURE = 'hcloud-csp-preview';

/**
 * Bumped whenever the SERVING BEHAVIOUR of this script changes.
 *
 * The reuse path below exits 0 when it finds an instance of this script already on the
 * port, which is right when only dist/ changed -- it is read from disk per request. It
 * is WRONG when this script itself changed: a "restart" then silently keeps the old
 * behaviour, and the change appears not to work. That cost a debugging round on the
 * /hcloud-stream fallback fix, so the version is now advertised and compared.
 */
const SCRIPT_VERSION = '3';

/**
 * Stream URLs are served by the Service Worker, never by a server.
 *
 * Excluded from the SPA fallback deliberately: with the fallback applied, a request
 * made before the worker takes control returns index.html with status 200, and a
 * <video> element reports that as a decode failure. A 404 says what actually
 * happened. Mirrors the `vercel.json` rewrite exclusion.
 */
const STREAM_PREFIX = '/hcloud-stream/';

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith(STREAM_PREFIX)) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Served-By', SIGNATURE);
        res.setHeader('X-Preview-Script-Version', SCRIPT_VERSION);
        res.end(
            'HCloud stream URLs are served by the Service Worker. Getting this means the worker ' +
            'is not controlling the page yet — open /lab/files and reload once.\n'
        );
        return;
    }
    let p = join(ROOT, decodeURIComponent(url.pathname));
    const missing = !existsSync(p) || statSync(p).isDirectory();

    // A miss on a path that names a file is a 404. Only real SPA routes fall back.
    if (missing && NAMES_A_FILE.test(url.pathname)) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Served-By', SIGNATURE);
        res.setHeader('X-Preview-Script-Version', SCRIPT_VERSION);
        res.end(
            `Not found: ${url.pathname}\n\n` +
            `This path names a file, so it is NOT served index.html — a missing asset that ` +
            `answered 200 with an HTML body is what produced "expected magic word 00 61 73 6d, ` +
            `found 3c 21 64 6f" from WebAssembly.instantiate.\n` +
            `If this is a hashed asset, the tab is holding a bundle newer than dist/. Rebuild ` +
            `(npm run build) and hard-reload.\n`
        );
        return;
    }
    if (missing) p = join(ROOT, 'index.html'); // SPA route
    const body = readFileSync(p);
    res.setHeader('Content-Type', TYPES[extname(p)] ?? 'application/octet-stream');
    // Same policy Vercel applies to non-/api paths.
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-Served-By', SIGNATURE);
    res.setHeader('X-Preview-Script-Version', SCRIPT_VERSION);
    res.end(body);
});

/**
 * A bare `listen` failure surfaced as an unhandled 'error' event and a raw
 * EADDRINUSE stack trace, which says nothing actionable. Usually the port is held
 * by an earlier run of THIS script, in which case there is nothing to fix — it is
 * already serving the current dist/. Detect that and say so.
 */
server.on('error', async (err) => {
    if (err.code !== 'EADDRINUSE') {
        console.error(`[serve:csp] ${err.code ?? 'error'}: ${err.message}`);
        process.exit(1);
    }

    const existing = await probe(PORT);
    if (existing.signature === SIGNATURE) {
        if (existing.version !== SCRIPT_VERSION) {
            // Refuse rather than reuse: the running instance predates this script, so
            // reusing it would silently serve the old behaviour and make a fix look
            // ineffective. That cost a debugging round on the /hcloud-stream fallback.
            console.error(
                `[serve:csp] a STALE instance of this script holds http://localhost:${PORT}.\n` +
                `            running: v${existing.version ?? 'unknown (pre-versioning)'}    this script: v${SCRIPT_VERSION}\n` +
                `            dist/ is read from disk per request, so a REBUILD needs no restart — but a change\n` +
                `            to this script does. Kill it and start again:\n` +
                `              netstat -ano | findstr :${PORT}      then  taskkill /PID <pid> /F`
            );
            process.exit(1);
        }
        console.log(
            `[serve:csp] already running on http://localhost:${PORT} (this same script, v${SCRIPT_VERSION}) — reusing it.\n` +
            `            It serves dist/ from disk on every request, so a rebuild is picked up automatically.`
        );
        process.exit(0);
    }

    console.error(
        `[serve:csp] port ${PORT} is in use by something else.\n` +
        `            Use another port:  PORT=4179 npm run serve:csp\n` +
        `            Or free this one:  netstat -ano | findstr :${PORT}    then  taskkill /PID <pid> /F`
    );
    process.exit(1);
});

/** Identity of whatever holds the port: its signature and its script version. */
function probe(port) {
    return new Promise((resolve) => {
        const none = { signature: null, version: null };
        const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1500 }, (res) => {
            res.resume();
            resolve({
                signature: res.headers['x-served-by'] ?? null,
                version: res.headers['x-preview-script-version'] ?? null,
            });
        });
        req.on('error', () => resolve(none));
        req.on('timeout', () => {
            req.destroy();
            resolve(none);
        });
    });
}

server.listen(PORT, () => {
    console.log(`[serve:csp] serving dist/ with the production CSP on http://localhost:${PORT}`);
    console.log(`[serve:csp] gate page: http://localhost:${PORT}/lab/account`);
});
