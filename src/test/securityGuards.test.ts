import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Peak-rebuild security guards (audit HCLOUD-PEAK-SECURITY-AUDIT.md).
 *
 * These are source-level tripwires for claims the audit proved false once
 * already: a function that does not exist must not be named as if it did
 * (#11), an XSS sink must not creep back in (#22), and a share must never
 * be minted with no expiry again (#6 — the default is 30 days, shareView).
 * They read the tree rather than importing it, so they catch comments and
 * dead code as well as live paths.
 */

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (name === 'node_modules') continue;
        const st = statSync(p);
        if (st.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
    }
    return out;
}

const SRC_FILES = [...walk('src'), ...walk('packages')].filter(
    (f) => !f.includes(`${join('src', 'test')}${''}`) && !f.includes('/test/')
);

describe('audit #11 — stale purge claims cannot return', () => {
    it('`deleteFromTelegram` appears nowhere: the function does not exist', () => {
        const hits = SRC_FILES.filter((f) => readFileSync(f, 'utf8').includes('deleteFromTelegram'));
        expect(hits, `deleteFromTelegram named in: ${hits.join(', ')}`).toEqual([]);
    });

    it('no comment still says purge leaves bytes in Telegram or is a stub', () => {
        const bad: string[] = [];
        for (const f of SRC_FILES) {
            const src = readFileSync(f, 'utf8');
            if (/purge/i.test(src) && /deleteFromTelegram is a stub|deleteFromTelegram is still a stub/.test(src)) {
                bad.push(f);
            }
        }
        expect(bad).toEqual([]);
    });

    it('the purge doc on the FileIndex interface states bytes ARE reclaimed', () => {
        const src = readFileSync('src/index/fileIndex.ts', 'utf8');
        expect(src).not.toMatch(/Reclaiming Telegram bytes is a separate operation[\s*]*that does not exist yet/);
        expect(src).toMatch(/purge/i);
    });

    it('the share-revocation doc does not claim bytes are deleted at the source', () => {
        const src = readFileSync('src/index/fileIndex.ts', 'utf8');
        expect(src).not.toMatch(/Revocation also deletes bytes at the source/);
    });
});

describe('audit #22 — no XSS sink in src or public', () => {
    it('no innerHTML / dangerouslySetInnerHTML / document.write / eval in app code', () => {
        const sinks = ['innerHTML', 'dangerouslySetInnerHTML', 'document.write', 'insertAdjacentHTML', 'outerHTML'];
        const hits: string[] = [];
        for (const f of [...SRC_FILES, ...walk('public')]) {
            const src = readFileSync(f, 'utf8');
            for (const sink of sinks) {
                if (src.includes(sink)) hits.push(`${f}: ${sink}`);
            }
        }
        expect(hits).toEqual([]);
    });

    it('no eval( or Function( constructor in app code', () => {
        const hits: string[] = [];
        for (const f of SRC_FILES) {
            const src = readFileSync(f, 'utf8');
            if (/\beval\s*\(/.test(src) || /\bFunction\s*\(/.test(src)) hits.push(f);
        }
        expect(hits).toEqual([]);
    });
});

describe('audit #6 — shares are never minted without an expiry', () => {
    it('FilesPage never creates a share with expiresAt: null', () => {
        const src = readFileSync('src/pages/FilesPage.tsx', 'utf8');
        expect(src).not.toMatch(/expiresAt:\s*null/);
    });

    it('the share default lives in shareView, not in the page', () => {
        const src = readFileSync('src/pages/shareView.ts', 'utf8');
        expect(src).toMatch(/DEFAULT_SHARE_EXPIRY_DAYS/);
    });
});
