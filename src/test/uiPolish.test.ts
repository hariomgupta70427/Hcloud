import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Design-system guard (docs/DESIGN.md section 11): product surfaces carry no emoji
 * glyphs. Emoji are not themeable, not recolorable for dark/light, and render
 * differently per platform — icons come from lucide (or the custom logo) only.
 *
 * Comments are stripped before scanning: the codebase uses a red-dot marker
 * deliberately inside comments as a "read this" signal, and that is documentation,
 * not UI.
 */
const EMOJI = /\p{Extended_Pictographic}|\u{FE0F}/u;

const SURFACES = [
    'src/App.tsx',
    'src/pages/SignInPage.tsx',
    'src/pages/FilesPage.tsx',
    'src/pages/SharePage.tsx',
];

function stripComments(src: string): string {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[\s;})])\/\/[^\n]*/gm, '$1');
}

describe('product surfaces', () => {
    for (const file of SURFACES) {
        it(`${file} renders no emoji glyphs (comments excluded)`, () => {
            const src = stripComments(readFileSync(file, 'utf8'));
            const hit = src.match(EMOJI);
            expect(hit, hit ? `found ${JSON.stringify(hit[0])} in ${file}` : undefined).toBeNull();
        });
    }
});
