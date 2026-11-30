import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Content-Security-Policy (audit #13): the vercel.json policy must not
 * overclaim. Two directives were wider than the app needs:
 *  - `img-src ... https:` — no external image is ever loaded (thumbnails are
 *    blob: stream URLs, icons are local SVG), so the whole web was allowed
 *    as an image source for nothing.
 *  - `style-src ... 'unsafe-inline'` — all styling comes from the built
 *    .css asset ('self'); React sets styles through the CSSOM, which CSP
 *    does not treat as inline style, and index.html carries no <style> tag
 *    or style= attribute.
 * What stays, and why: `script-src 'wasm-unsafe-eval'` (mtcute's WASM needs
 * it), `connect-src wss://*.web.telegram.org` (MTProto), `frame-ancestors
 * 'none'` / `object-src 'none'` (no embedding, no plugins).
 */
function csp(): string {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
        headers: Array<{ headers: Array<{ key: string; value: string }> }>;
    };
    const entry = vercel.headers
        .flatMap((h) => h.headers)
        .find((h) => h.key === 'Content-Security-Policy');
    if (!entry) throw new Error('no CSP header in vercel.json');
    return entry.value;
}

function directive(policy: string, name: string): string {
    const part = policy
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `));
    if (!part) throw new Error(`no ${name} directive in CSP`);
    return part;
}

describe('Content-Security-Policy in vercel.json', () => {
    it('does not allow the whole web as an image source', () => {
        const img = directive(csp(), 'img-src');
        expect(img).not.toContain('https:');
        expect(img).toContain("'self'");
        expect(img).toContain('blob:');
        expect(img).toContain('data:');
    });

    it('does not allow inline styles', () => {
        const style = directive(csp(), 'style-src');
        expect(style).not.toContain("'unsafe-inline'");
        expect(style).toContain("'self'");
    });

    it('keeps the directives the app actually needs', () => {
        const policy = csp();
        expect(directive(policy, 'default-src')).toContain("'self'");
        // mtcute's WASM is compiled from bytes; without this the bridge dies.
        expect(directive(policy, 'script-src')).toContain("'wasm-unsafe-eval'");
        expect(directive(policy, 'script-src')).toContain("'self'");
        expect(directive(policy, 'connect-src')).toContain('wss://*.web.telegram.org');
        expect(directive(policy, 'frame-ancestors')).toContain("'none'");
        expect(directive(policy, 'object-src')).toContain("'none'");
        expect(directive(policy, 'media-src')).toContain('blob:');
    });

    it('has no inline style in the HTML shell that the narrowed policy would break', () => {
        const html = readFileSync('index.html', 'utf8');
        expect(html).not.toMatch(/<style[\s>]/);
        expect(html).not.toMatch(/ style=/);
    });
});
