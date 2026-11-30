import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LOGICAL_PART_SIZE } from '@/lib/fileManifest';

/**
 * Copy rules for every product surface (docs/DESIGN.md section 9), now that the
 * landing page is gone (owner decision 2026-11-07: the site opens straight into
 * the app). The old landingView.test.ts guarded the landing copy; these guards cover
 * everything a user can still read: App.tsx and every page/view module, plus the
 * PWA manifest description.
 *
 * 1. NEVER claim "unlimited" storage — Telegram caps a single document, so the honest
 *    claim is "no per-file size limit — files stream in 1 GiB chunks".
 * 2. NEVER state a per-file size limit; the network's per-DOCUMENT cap may be named,
 *    but never as a per-file one.
 * 3. The chunking truth stays next to the code that enforces it: LOGICAL_PART_SIZE
 *    is exactly 1 GiB and an exact multiple of the 512 KiB protocol part.
 *
 * Comments are stripped before scanning UI copy (the codebase uses a red-dot marker
 * inside comments deliberately); the chunking assertions read the raw source because
 * the truth lives in code constants and their comments.
 */

const SURFACES = ['src/App.tsx', ...collect('src/pages')];

function collect(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) out.push(...collect(p));
        else if (/\.tsx?$/.test(name)) out.push(p);
    }
    return out;
}

function stripComments(src: string): string {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[\s;})])\/\/[^\n]*/gm, '$1');
}

const MANIFEST = 'public/manifest.json';

describe('copy rules on all product surfaces', () => {
    const copy = [...SURFACES.map((f) => [f, stripComments(readFileSync(f, 'utf8'))] as const),
        [MANIFEST, stripComments(readFileSync(MANIFEST, 'utf8'))] as const];

    it('never markets "unlimited" storage anywhere a user can read it', () => {
        for (const [file, text] of copy) {
            expect(text.toLowerCase(), file).not.toContain('unlimited');
        }
    });

    it('never states a per-file size limit', () => {
        for (const [file, text] of copy) {
            expect(text, file).not.toMatch(/2 GB per file|4 GB per file|up to 2 GB each/i);
        }
    });

    it('keeps the chunking truth in code: 1 GiB logical parts, whole protocol parts', () => {
        expect(LOGICAL_PART_SIZE).toBe(1024 * 1024 * 1024);
        // Every logical part is a whole number of 512 KiB protocol parts. The constant
        // lives in @hcloud/core (src/lib/fileManifest.ts is a re-export shim).
        const raw = readFileSync('packages/core/src/fileManifest.ts', 'utf8');
        expect(raw).toMatch(/PROTOCOL_PART_SIZE\s*=\s*512\s*\*\s*1024/);
        expect(LOGICAL_PART_SIZE % (512 * 1024)).toBe(0);
    });
});
