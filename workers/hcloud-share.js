/**
 * hcloud-share — public, expiring share links for HCloud.
 *
 * A standalone Cloudflare Worker with an R2 bucket binding (`SHARES`). It is
 * the only server piece of HCloud: the app itself stays a static SPA, and
 * same-account Telegram sharing is untouched. A public link is a second,
 * additive option in the share flow.
 *
 * Design (free tier, no secrets):
 * - The bucket is NOT public. Only this Worker can read it, through the R2
 *   binding — there are no S3 keys anywhere in this flow.
 * - Every object lives under a 128-bit random key (22-char base64url). Keys
 *   are unguessable; there is deliberately no list endpoint.
 * - Every link expires after 30 days and is revocable. Expiry is enforced on
 *   every GET; an expired object is deleted the first time it is noticed.
 * - Files are capped at 100 MB, the Workers free-plan request body limit.
 *   The app refuses anything bigger before it uploads.
 * - CORS allows only the HCloud origins (production Pages + local dev).
 * - Responses carry `Cache-Control: no-store` so a revoked link stops
 *   working at once instead of lingering in a cache.
 *
 * A public link PREVIEWS, it does not force a download. Opening /f/:key in a
 * browser renders a small preview page (image shown, audio/video playable,
 * PDF readable, other files a card with a Download button); the raw bytes
 * are served inline with the correct Content-Type and Range support, so
 * media streams and seeks instead of downloading whole-file. The same page
 * is served explicitly at /p/:key. `?download=1` is the only way to get a
 * forced download (Content-Disposition: attachment).
 *
 * Content-Type rule (same as `resolveMimeType` in packages/core/fileTypes):
 * the filename extension decides when the stored type is generic
 * (`application/octet-stream` and friends — exactly what Telegram-stored
 * blobs and `res.blob()` usually carry); a specific stored type is trusted;
 * an unknown extension falls back to the stored type, then octet-stream.
 * The stored type is never trusted blindly: a .mp3 uploaded as
 * octet-stream used to come back as octet-stream, which made every browser
 * download it instead of playing it.
 *
 * Endpoints:
 *   POST /share   body = file bytes, headers X-Filename + Content-Type
 *                 -> 201 { url, key, revokeToken, expiresAt, filename, size }
 *   GET  /f/:key  -> the file, inline, correct content type, Range support
 *                 -> 206 on a satisfiable Range, 416 on an unsatisfiable one
 *                 -> a browser visit (Accept: text/html) gets the preview page
 *                 -> ?download=1 serves Content-Disposition: attachment
 *                 -> 404 unknown key, 410 expired
 *   GET  /p/:key  -> the preview page, always (same content as /f/:key for a
 *                    browser visit); the media on it still loads from /f/:key
 *   POST /revoke  JSON { key, revokeToken } -> { ok: true } (403 wrong token)
 */

const MAX_BYTES = 100 * 1024 * 1024; // 100 MB — Workers free-plan request limit
const EXPIRY_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const ALLOWED_ORIGINS = new Set([
    'https://hcloud.pages.dev',
    'http://127.0.0.1:5173',
    'http://localhost:5173',
    // Round 3 (29 Nov 2026): the native shells are first-class HCloud
    // origins too — without these, "Create public link" failed on
    // Windows (Tauri, https://tauri.localhost) and Android (Capacitor,
    // https://localhost; capacitor://localhost on iOS) because the
    // preflight carried no Access-Control-Allow-Origin and the WebView
    // refused the /share response. These are the app's own shells, not
    // arbitrary websites; the Worker still has no list endpoint and
    // every link is a 128-bit random key.
    'https://tauri.localhost',
    'https://localhost',
    'capacitor://localhost',
]);

/** 128 bits, base64url without padding = 22 chars. */
const KEY_RE = /^[A-Za-z0-9_-]{22}$/;

/**
 * Extension -> canonical MIME type. A mirror of EXT_TO_MIME in
 * packages/core/src/fileTypes.ts — the Worker is a standalone script with no
 * access to the app's packages, so the table is duplicated here on purpose.
 * Keep the two in step: a type missing here falls back to the stored type.
 */
const EXT_TO_MIME = {
    // video
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    wmv: 'video/x-ms-wmv',
    flv: 'video/x-flv',
    mpeg: 'video/mpeg',
    mpg: 'video/mpeg',
    '3gp': 'video/3gpp',
    ogv: 'video/ogg',
    ts: 'video/mp2t',
    // audio
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    flac: 'audio/flac',
    opus: 'audio/opus',
    oga: 'audio/ogg',
    ogg: 'audio/ogg',
    wma: 'audio/x-ms-wma',
    aiff: 'audio/aiff',
    mid: 'audio/midi',
    midi: 'audio/midi',
    // image
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif',
    heic: 'image/heic',
    heif: 'image/heif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    // documents
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    rtf: 'application/rtf',
    epub: 'application/epub+zip',
    // text / code
    txt: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
    json: 'application/json',
    xml: 'application/xml',
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    tsx: 'text/typescript',
    jsx: 'text/javascript',
    py: 'text/x-python',
    java: 'text/x-java',
    c: 'text/x-c',
    h: 'text/x-c',
    cpp: 'text/x-c++',
    cs: 'text/x-csharp',
    go: 'text/x-go',
    rs: 'text/x-rust',
    rb: 'text/x-ruby',
    php: 'text/x-php',
    sh: 'text/x-shellscript',
    sql: 'text/x-sql',
    yml: 'text/yaml',
    yaml: 'text/yaml',
    toml: 'text/plain',
    ini: 'text/plain',
    log: 'text/plain',
    // archives
    zip: 'application/zip',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar',
    gz: 'application/gzip',
};

function getExtension(fileName) {
    const clean = (fileName || '').split(/[?#]/)[0];
    const idx = clean.lastIndexOf('.');
    if (idx <= 0 || idx === clean.length - 1) return '';
    return clean.slice(idx + 1).toLowerCase();
}

/** True for MIME values that carry no useful information. */
function isGenericMime(mime) {
    if (!mime) return true;
    const m = String(mime).toLowerCase().trim();
    return (
        m === '' ||
        m === 'application/octet-stream' ||
        m === 'binary/octet-stream' ||
        m === 'application/unknown' ||
        m === 'unknown/unknown'
    );
}

/**
 * The content type to serve for a file: a specific stored type is trusted,
 * a generic one is replaced by the extension's type, and an unknown
 * extension falls back to the stored type, then octet-stream. `.ts` is
 * ambiguous (TypeScript vs MPEG transport stream); the Worker has no browser
 * hint, so it is source code here — a video .ts uploaded with a video/*
 * stored type still keeps that type through the trusted-stored-type rule.
 */
function resolveContentType(fileName, stored) {
    if (!isGenericMime(stored)) return String(stored).toLowerCase().trim();
    const ext = getExtension(fileName);
    if (ext === 'ts') return 'text/typescript';
    if (ext && EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
    return isGenericMime(stored) ? 'application/octet-stream' : String(stored).toLowerCase().trim();
}

/**
 * Parse a single-part Range header against a file of `size` bytes.
 * Returns { start, end } (both inclusive), { unsatisfiable: true } when the
 * start is past the end of the file, or null when there is no usable range
 * (absent, malformed, or multi-range — callers treat null as "serve whole").
 */
function parseRange(header, size) {
    if (!header) return null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!m) return null;
    const [, a, b] = m;
    if (a === '' && b === '') return null;
    let start;
    let end;
    if (a === '') {
        // Suffix range: bytes=-N means the last N bytes.
        const n = Number(b);
        if (!Number.isFinite(n) || n <= 0) return null;
        start = Math.max(0, size - n);
        end = size - 1;
    } else {
        start = Number(a);
        if (!Number.isFinite(start) || start < 0) return null;
        if (start >= size) return { unsatisfiable: true };
        end = b === '' ? size - 1 : Number(b);
        if (!Number.isFinite(end) || end < start) return null;
        end = Math.min(end, size - 1);
    }
    return { start, end };
}

function newToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function corsHeaders(origin) {
    const headers = { Vary: 'Origin' };
    if (ALLOWED_ORIGINS.has(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Methods'] = 'POST, GET, OPTIONS';
        headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Filename';
        headers['Access-Control-Max-Age'] = '86400';
    }
    return headers;
}

function json(body, status, origin) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
    });
}

/** Keep a filename printable and safe for a header value. */
function safeFilename(name) {
    const clean = (name || 'file').replace(/[\r\n"]/g, '_').slice(0, 200);
    return clean.length > 0 ? clean : 'file';
}

/**
 * Decode the URL-encoded X-Filename header. A malformed value (a bare `%`,
 * a bad `%xx` escape) makes decodeURIComponent throw — that must never
 * 500 the whole share, so it falls back to the default name instead.
 */
function decodeFilename(raw) {
    try {
        return decodeURIComponent(raw || 'file');
    } catch {
        return 'file';
    }
}

/** Escape a string for interpolation into the preview page's HTML. */
function escHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function fmtBytes(n) {
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB'];
    let v = n / 1024;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) {
        v /= 1024;
        u++;
    }
    return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

/**
 * The preview page for a shared file: the same /f/:key URL is the media
 * source, so an image shows, audio/video play in-browser (with Range
 * seeking behind them), a PDF reads in a frame, and every other type gets a
 * card with a clear Download button. No external resources, no scripts —
 * the page works from the Worker origin alone.
 */
function previewPage({ key, filename, size, contentType, expiresAt }) {
    const safeName = escHtml(filename);
    const fileUrl = `/f/${encodeURIComponent(key)}`;
    const downloadUrl = `${fileUrl}?download=1`;
    const expiry = expiresAt
        ? new Date(expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        : '';
    let media = '';
    if (contentType.startsWith('image/')) {
        media = `<img class="pv-media" src="${fileUrl}" alt="${safeName}">`;
    } else if (contentType.startsWith('audio/')) {
        media = `<audio class="pv-media" controls preload="metadata" src="${fileUrl}"></audio>`;
    } else if (contentType.startsWith('video/')) {
        media = `<video class="pv-media" controls preload="metadata" playsinline src="${fileUrl}"></video>`;
    } else if (contentType === 'application/pdf') {
        media = `<iframe class="pv-media pv-pdf" src="${fileUrl}" title="${safeName}"></iframe>`;
    } else if (contentType.startsWith('text/')) {
        media = `<iframe class="pv-media pv-pdf" src="${fileUrl}" title="${safeName}"></iframe>`;
    } else {
        media = `<div class="pv-generic"><div class="pv-filemark">${escHtml(safeName.slice(0, 1).toUpperCase() || 'F')}</div><p class="pv-note">Preview isn&rsquo;t available for this file type — download it to open it.</p></div>`;
    }
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeName} — shared with HCloud</title>
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px 16px; background: #FAF8F5; color: #1C1917; font: 14px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; }
.pv-card { width: 100%; max-width: 720px; border: 1px solid #E7E2DB; border-radius: 14px; background: #FFFDFB; box-shadow: 0 12px 40px rgba(28, 25, 23, .10); overflow: hidden; }
.pv-head { display: flex; align-items: center; gap: 10px; padding: 14px 18px; border-bottom: 1px solid #E7E2DB; }
.pv-mark { width: 26px; height: 26px; flex: none; border-radius: 7px; background: #1C1917; color: #FAF8F5; display: grid; place-items: center; font: 700 13px Georgia, serif; }
.pv-brand { font: 600 15px Georgia, serif; letter-spacing: -.01em; }
.pv-shared { margin-left: auto; color: #78716C; font-size: 12px; }
.pv-body { padding: 18px; }
.pv-media { display: block; width: 100%; max-height: 62vh; border: 1px solid #E7E2DB; border-radius: 10px; background: #0C0A09; object-fit: contain; }
audio.pv-media { background: #F5F2EE; }
.pv-pdf { height: 62vh; background: #fff; }
.pv-generic { display: grid; justify-items: center; gap: 12px; padding: 28px 12px; text-align: center; }
.pv-filemark { width: 64px; height: 64px; border-radius: 14px; background: #1C1917; color: #FAF8F5; display: grid; place-items: center; font: 700 26px Georgia, serif; }
.pv-note { margin: 0; color: #78716C; font-size: 13px; }
.pv-name { margin: 16px 0 2px; overflow-wrap: anywhere; font: 600 16px Georgia, serif; }
.pv-meta { margin: 0; color: #78716C; font-size: 12px; font-variant-numeric: tabular-nums; }
.pv-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.pv-btn { display: inline-block; padding: 10px 18px; border-radius: 8px; background: #1C1917; color: #FAF8F5; font-weight: 600; font-size: 13px; text-decoration: none; }
.pv-btn-ghost { background: transparent; color: #1C1917; border: 1px solid #D6D0C8; }
.pv-foot { padding: 12px 18px; border-top: 1px solid #E7E2DB; color: #78716C; font-size: 12px; }
</style>
</head>
<body>
<main class="pv-card">
  <header class="pv-head"><span class="pv-mark">H</span><span class="pv-brand">HCloud</span><span class="pv-shared">Shared file — no account needed</span></header>
  <div class="pv-body">
    ${media}
    <p class="pv-name">${safeName}</p>
    <p class="pv-meta">${escHtml(fmtBytes(size))}${expiry ? ` &middot; link expires ${escHtml(expiry)}` : ''}</p>
    <div class="pv-actions">
      <a class="pv-btn" href="${downloadUrl}">Download</a>
      <a class="pv-btn pv-btn-ghost" href="${fileUrl}">Open file</a>
    </div>
  </div>
  <footer class="pv-foot">Shared with HCloud. The link stops working when it expires or the owner revokes it.</footer>
</main>
</body>
</html>`;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') || '';

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(origin) });
        }

        if (url.pathname === '/share' && request.method === 'POST') {
            const declared = Number(request.headers.get('Content-Length') || '0');
            if (declared > MAX_BYTES) {
                return json({ error: 'File is larger than the 100 MB public-share limit.' }, 413, origin);
            }
            const filename = safeFilename(
                decodeFilename(request.headers.get('X-Filename') || 'file')
            );
            const contentType = request.headers.get('Content-Type') || 'application/octet-stream';
            const data = await request.arrayBuffer();
            if (data.byteLength === 0) {
                return json({ error: 'Empty file.' }, 400, origin);
            }
            if (data.byteLength > MAX_BYTES) {
                return json({ error: 'File is larger than the 100 MB public-share limit.' }, 413, origin);
            }
            const key = newToken();
            const revokeToken = newToken();
            const expiresAt = new Date(Date.now() + EXPIRY_MS).toISOString();
            await env.SHARES.put(key, data, {
                httpMetadata: { contentType },
                customMetadata: { filename, expiresAt, revoke: revokeToken },
            });
            const base = `${url.protocol}//${url.host}`;
            return json(
                {
                    url: `${base}/f/${key}`,
                    key,
                    revokeToken,
                    expiresAt,
                    filename,
                    size: data.byteLength,
                },
                201,
                origin
            );
        }

        if (
            request.method === 'GET' &&
            (url.pathname.startsWith('/f/') || url.pathname.startsWith('/p/'))
        ) {
            const isPreviewRoute = url.pathname.startsWith('/p/');
            const key = url.pathname.slice(3);
            if (!KEY_RE.test(key)) {
                return new Response('Not found', { status: 404 });
            }
            // head() gives size + metadata without reading the bytes — the
            // range math and the expiry check both need it first.
            const head = await env.SHARES.head(key);
            if (!head) {
                return new Response('Not found', { status: 404 });
            }
            const meta = head.customMetadata || {};
            if (meta.expiresAt && Date.parse(meta.expiresAt) <= Date.now()) {
                // Lazy cleanup: an expired object is deleted the first time it
                // is noticed, so it never serves again.
                await env.SHARES.delete(key).catch(() => {});
                return new Response('This link has expired.', { status: 410 });
            }
            const filename = safeFilename(meta.filename || 'file');
            const contentType = resolveContentType(filename, head.httpMetadata?.contentType);
            const download = url.searchParams.get('download') === '1';
            const disposition = download
                ? `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
                : `inline; filename*=UTF-8''${encodeURIComponent(filename)}`;
            const baseHeaders = {
                'Content-Type': contentType,
                'Content-Disposition': disposition,
                'Cache-Control': 'no-store',
                'Accept-Ranges': 'bytes',
                'X-HCloud-Expires': meta.expiresAt || '',
            };

            // A browser visit gets the preview page, not the raw bytes — the
            // media on it still streams from /f/:key. /p/:key is the same
            // page explicitly. An explicit ?download=1 always wins: that
            // click means "save this file".
            const wantsHtml =
                !download &&
                (isPreviewRoute || (request.headers.get('Accept') || '').includes('text/html'));
            if (wantsHtml) {
                return new Response(
                    previewPage({
                        key,
                        filename,
                        size: head.size,
                        contentType,
                        expiresAt: meta.expiresAt || '',
                    }),
                    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
                );
            }

            const range = parseRange(request.headers.get('Range'), head.size);
            if (range && range.unsatisfiable) {
                return new Response('Requested range not satisfiable', {
                    status: 416,
                    headers: { ...baseHeaders, 'Content-Range': `bytes */${head.size}` },
                });
            }
            if (range) {
                const length = range.end - range.start + 1;
                const obj = await env.SHARES.get(key, {
                    range: { offset: range.start, length },
                });
                if (!obj) {
                    return new Response('Not found', { status: 404 });
                }
                return new Response(obj.body, {
                    status: 206,
                    headers: {
                        ...baseHeaders,
                        'Content-Range': `bytes ${range.start}-${range.end}/${head.size}`,
                        'Content-Length': String(length),
                    },
                });
            }

            const obj = await env.SHARES.get(key);
            if (!obj) {
                return new Response('Not found', { status: 404 });
            }
            return new Response(obj.body, {
                headers: { ...baseHeaders, 'Content-Length': String(head.size) },
            });
        }

        if (url.pathname === '/revoke' && request.method === 'POST') {
            let body;
            try {
                body = await request.json();
            } catch {
                return json({ error: 'Expected a JSON body.' }, 400, origin);
            }
            const key = typeof body?.key === 'string' ? body.key : '';
            const revokeToken = typeof body?.revokeToken === 'string' ? body.revokeToken : '';
            if (!KEY_RE.test(key) || !KEY_RE.test(revokeToken)) {
                return json({ error: 'Invalid key or revoke token.' }, 400, origin);
            }
            const obj = await env.SHARES.get(key);
            if (!obj) {
                return json({ error: 'Not found.' }, 404, origin);
            }
            if ((obj.customMetadata || {}).revoke !== revokeToken) {
                return json({ error: 'Wrong revoke token.' }, 403, origin);
            }
            await env.SHARES.delete(key);
            return json({ ok: true }, 200, origin);
        }

        return new Response('Not found', { status: 404 });
    },
};
