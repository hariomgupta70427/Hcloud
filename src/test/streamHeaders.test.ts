import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildStreamHeaders, toHeaderValue } from '@/lib/streamBridge';

/**
 * 🔴 THE REGRESSION THESE EXIST FOR.
 *
 * Every single stream response failed with
 *
 *     500 worker-exception
 *     Failed to construct 'Headers': String contains non ISO-8859-1 code point.
 *
 * because `X-HCloud-Provenance` ended in a `…` (U+2026). Header values are limited to
 * ISO-8859-1 and `new Headers()` throws on anything outside it, so one decorative
 * character turned a working bridge into a 500 for every file — after the bytes had
 * already been fetched from Telegram.
 *
 * The property under test is not "the ellipsis is gone". It is that **no header value
 * this code produces can ever be outside ISO-8859-1**, whatever the file is called.
 */

const LATIN1_ONLY = /^[ -~\u00A0-\u00FF]*$/;

const base = {
    contentType: 'video/mp4',
    contentLength: 1234,
    disposition: 'inline' as const,
    fileName: 'clip.mp4',
    partCount: 3,
    contentRoot: 'e8e039276d82abcdef0123456789abcdef',
    contentRange: 'bytes 0-1233/9999',
};

describe('toHeaderValue', () => {
    it('passes plain ASCII through unchanged', () => {
        expect(toHeaderValue('upload.getFile; 3 parts')).toBe('upload.getFile; 3 parts');
    });

    it('keeps characters that ARE in ISO-8859-1', () => {
        // The middle dot and e-acute are legal; they must not be mangled.
        expect(toHeaderValue('a · b é')).toBe('a · b é');
    });

    it('replaces the character that actually broke the bridge', () => {
        expect(toHeaderValue('root abc…')).toBe('root abc?');
    });

    it('replaces astral code points such as emoji', () => {
        // An emoji is a surrogate pair; iterating by code point must not emit two '?'
        // for one character, and must not throw.
        expect(toHeaderValue('a\u{1F600}b')).toBe('a?b');
    });

    it('replaces control characters, which are also illegal in a header value', () => {
        expect(toHeaderValue('a\nb\rc\u0000d')).toBe('a b c d');
    });

    it('produces a value new Headers() accepts, for every input tried', () => {
        const nasty = [
            'root abc…',
            'फ़ाइल.mp4',
            'clip \u{1F3AC} final.mp4',
            'a—b',
            'line\nbreak',
            '\u0000',
        ];
        for (const input of nasty) {
            const value = toHeaderValue(input);
            expect(value, input).toMatch(LATIN1_ONLY);
            expect(() => new Headers({ 'X-Test': value }), input).not.toThrow();
        }
    });
});

describe('buildStreamHeaders', () => {
    it('emits only ISO-8859-1 values', () => {
        const headers = buildStreamHeaders(base);
        for (const [key, value] of Object.entries(headers)) {
            expect(value, key).toMatch(LATIN1_ONLY);
        }
    });

    it('survives a filename that is not representable in ISO-8859-1', () => {
        const headers = buildStreamHeaders({ ...base, fileName: 'गीत \u{1F3B5} — final.mp4' });
        for (const [key, value] of Object.entries(headers)) {
            expect(value, key).toMatch(LATIN1_ONLY);
        }
        expect(() => new Headers(headers)).not.toThrow();
        // The filename survives intact, because RFC 6266's percent-encoded form is ASCII.
        expect(headers['Content-Disposition']).toContain(encodeURIComponent('गीत \u{1F3B5} — final.mp4'));
    });

    it('can always be handed to new Headers() — the call that used to throw', () => {
        for (const fileName of ['clip.mp4', 'a…b.mp4', 'ölfile.txt', '\u{1F4C1}.pdf']) {
            expect(() => new Headers(buildStreamHeaders({ ...base, fileName })), fileName).not.toThrow();
        }
    });

    it('carries the headers the range path depends on', () => {
        const headers = buildStreamHeaders(base);
        expect(headers['Content-Type']).toBe('video/mp4');
        expect(headers['Content-Length']).toBe('1234');
        expect(headers['Accept-Ranges']).toBe('bytes');
        expect(headers['X-Content-Type-Options']).toBe('nosniff');
        expect(headers['Content-Range']).toBe('bytes 0-1233/9999');
    });

    it('omits Content-Range for a whole-entity response', () => {
        const headers = buildStreamHeaders({ ...base, contentRange: undefined });
        expect(headers['Content-Range']).toBeUndefined();
    });

    it('marks an attachment as such, so a download is never interpreted', () => {
        const headers = buildStreamHeaders({ ...base, disposition: 'attachment' });
        expect(headers['Content-Disposition']).toMatch(/^attachment;/);
    });
});

describe('the authoring rule, enforced rather than trusted', () => {
    it('throws on a non-ASCII value instead of quietly mangling it', () => {
        // The sanitiser is a backstop. If an authored template ever contains a
        // non-ASCII byte, this must FAIL rather than silently ship a mangled header.
        expect(() =>
            buildStreamHeaders({ ...base, contentType: 'video/mp4…' })
        ).toThrow(/non-ASCII/);
    });

    it('names the header and the character, so the fix is obvious', () => {
        expect(() => buildStreamHeaders({ ...base, contentType: 'a—b' })).toThrow(/Content-Type/);
        expect(() => buildStreamHeaders({ ...base, contentType: 'a—b' })).toThrow(/RFC 5987/);
    });

    it('fails the suite if a non-ASCII byte is authored into buildStreamHeaders itself', () => {
        // Catches a template on a branch these tests do not exercise, which a runtime
        // assertion alone would miss.
        const source = readFileSync('src/lib/streamBridge.ts', 'utf8');
        const start = source.indexOf('export function buildStreamHeaders');
        expect(start, 'buildStreamHeaders not found — update this test').toBeGreaterThan(-1);
        const end = source.indexOf('\n}', start);
        const body = source.slice(start, end);
        const offenders = [...body].filter((ch) => (ch.codePointAt(0) ?? 0) > 0x7f);
        expect(offenders, `non-ASCII authored into buildStreamHeaders: ${offenders.join('')}`).toEqual([]);
    });
});
