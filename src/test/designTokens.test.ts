import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Identity guardrails — "Ink & Pine" (user direction 27 Nov 2026 13:31 IST:
 * the app must read as handcrafted, not AI-generic; the frozen indigo spec
 * is released for this pass by the standing override + that direction).
 *
 * These pin the ONE token set and forbid the old identity:
 *  - indigo/purple values (#6366F1, #4F46E5, #818CF8, #8B5CF6), any
 *    `linear-gradient`, the `--hc-brand-gradient` token, lavender fills,
 *  - the old `--background`/`--background`/`--radius` duplicate block,
 *  - the `--hc-surface-1/-3`, `--hc-warn*` renames,
 *  - the aurora/glow tokens and `hc-row-in` / toast-progress animation,
 *  - the `Inter` webfont reference,
 *  - the `three` dependency.
 *
 * A redesign layered on top of these would fail the review: they must be gone.
 * Re-pinning these values is the identity change itself, authorised by the
 * user's explicit direction — not a weakening: every value is still pinned
 * exactly, only to the deliberate new palette.
 */

const CSS = 'src/index.css';
const TAILWIND = 'tailwind.config.ts';
const PKG = 'package.json';

const css = () => readFileSync(CSS, 'utf8');
const tailwind = () => readFileSync(TAILWIND, 'utf8');
const pkg = () => readFileSync(PKG, 'utf8');

/** "Ink & Pine" dark canonical values, exactly as written. */
const DARK_TOKENS: Record<string, string> = {
    '--hc-bg': '#121110',
    '--hc-surface': '#1B1815',
    '--hc-surface-2': '#221F1B',
    '--hc-border': '#2E2A24',
    '--hc-text': '#F2EFE9',
    '--hc-text-2': '#A8A094',
    '--hc-text-3': '#7A7268',
    '--hc-ink': '#F2EFE9',
    '--hc-on-ink': '#121110',
    '--hc-accent': '#4ADE80',
    '--hc-accent-strong': '#22C55E',
    '--hc-danger': '#F87171',
    '--hc-success': '#34D399',
    '--hc-warning': '#FBBF24',
    '--hc-tile-image-bg': '#3D4E5E',
    '--hc-tile-image-fg': '#FFFFFF',
    '--hc-tile-video-bg': '#7E3B2E',
    '--hc-tile-video-fg': '#FFFFFF',
    '--hc-tile-audio-bg': '#7D5E20',
    '--hc-tile-audio-fg': '#FFFFFF',
    '--hc-tile-pdf-bg': '#7E3238',
    '--hc-tile-pdf-fg': '#FFFFFF',
    '--hc-tile-doc-bg': '#6B645A',
    '--hc-tile-doc-fg': '#FFFFFF',
    '--hc-tile-folder-bg': '#2E2A24',
    '--hc-tile-folder-fg': '#FFFFFF',
    '--hc-tile-archive-bg': '#7A7268',
    '--hc-tile-archive-fg': '#FFFFFF',
    '--hc-tile-design-bg': '#14655B',
    '--hc-tile-design-fg': '#FFFFFF',
};

/** "Ink & Pine" light canonical values, exactly as written. */
const LIGHT_TOKENS: Record<string, string> = {
    '--hc-bg': '#FAF8F5',
    '--hc-surface': '#FFFFFF',
    '--hc-surface-2': '#F3F0EB',
    '--hc-border': '#E7E2DA',
    '--hc-text': '#191612',
    '--hc-text-2': '#6E675E',
    '--hc-text-3': '#9A9287',
    '--hc-ink': '#191612',
    '--hc-on-ink': '#FAF8F5',
    '--hc-accent': '#15803D',
    '--hc-accent-strong': '#166534',
    '--hc-danger': '#B3261E',
    '--hc-success': '#047857',
    '--hc-warning': '#B45309',
    '--hc-tile-image-bg': '#3C4C5D',
    '--hc-tile-image-fg': '#FFFFFF',
    '--hc-tile-video-bg': '#8A3527',
    '--hc-tile-video-fg': '#FFFFFF',
    '--hc-tile-audio-bg': '#7A5510',
    '--hc-tile-audio-fg': '#FFFFFF',
    '--hc-tile-pdf-bg': '#8A2E3A',
    '--hc-tile-pdf-fg': '#FFFFFF',
    '--hc-tile-doc-bg': '#57534E',
    '--hc-tile-doc-fg': '#FFFFFF',
    '--hc-tile-folder-bg': '#221E19',
    '--hc-tile-folder-fg': '#FFFFFF',
    '--hc-tile-archive-bg': '#6B6560',
    '--hc-tile-archive-fg': '#FFFFFF',
    '--hc-tile-design-bg': '#0F5E54',
    '--hc-tile-design-fg': '#FFFFFF',
};

/** Tokens and values from the pruned systems that must not exist anywhere. */
const FORBIDDEN = [
    '--hc-surface-1',
    '--hc-surface-3',
    '--hc-warn:',
    '--hc-warn-soft',
    '--hc-warn-border',
    '--hc-aurora-a',
    '--hc-aurora-b',
    '--hc-aurora-canvas',
    '--gradient-start',
    '--gradient-end',
    '--aurora-cyan',
    '--glass-bg',
    '--glass-border',
    '--hc-brand-gradient',
    'linear-gradient',
    '#6366F1',
    '#4F46E5',
    '#818CF8',
    '#8B5CF6',
    'lavender',
    'cubic-bezier(.2,.8,.2,1)',
    'hc-row-in',
    'hc-toast-progress',
];

function occurrences(haystack: string, needle: string): number {
    let n = 0;
    let i = haystack.indexOf(needle);
    while (i !== -1) {
        n += 1;
        i = haystack.indexOf(needle, i + needle.length);
    }
    return n;
}

describe('Phase 2 — one token set, Ink & Pine (HCLOUD-DESIGN-RESEARCH.md §3)', () => {
    it('dark tokens carry the exact Ink & Pine hex values', () => {
        const src = css();
        for (const [name, hex] of Object.entries(DARK_TOKENS)) {
            expect(src, `dark ${name} should be ${hex}`).toMatch(new RegExp(`${name}\\s*:\\s*${hex}\\b`, 'i'));
        }
    });

    it('light tokens carry the exact Ink & Pine hex values', () => {
        const src = css();
        for (const [name, hex] of Object.entries(LIGHT_TOKENS)) {
            expect(src, `light ${name} should be ${hex}`).toMatch(new RegExp(`${name}\\s*:\\s*${hex}\\b`, 'i'));
        }
    });

    it('pruned token names and the old indigo identity are gone from the stylesheet', () => {
        const src = css().toLowerCase();
        for (const token of FORBIDDEN) {
            expect(src, `forbidden token ${token}`).not.toContain(token.toLowerCase());
        }
    });

    it('--radius is 8px and only the shovel value exists', () => {
        const src = css();
        expect(src).toMatch(/--radius\s*:\s*8px\b/i);
        expect(src).not.toMatch(/--radius\s*:\s*0\.(625|75)rem\b/);
    });

    it('the top-of-file token block is gone (no --background before line 500)', () => {
        const lines = css().split(/\r?\n/);
        for (let i = 0; i < Math.min(500, lines.length); i += 1) {
            expect(lines[i], `line ${i + 1} still defines --background`).not.toMatch(/--background\s*:/);
        }
    });

    it('Inter is gone; the Tailwind stacks name Fraunces, Plex Sans and Plex Mono', () => {
        const src = tailwind();
        expect(src).not.toMatch(/['"]Inter['"]/);
        expect(src).toMatch(/sans\s*:\s*\[/);
        expect(src).toMatch(/sans:\s*\[\s*'IBM Plex Sans'/);
        expect(src).toMatch(/display:\s*\[\s*'Fraunces'/);
        expect(src).toMatch(/mono:\s*\[\s*'IBM Plex Mono'/);
    });
});

describe('Phase 2 — no gradient anywhere; primary actions are solid ink', () => {
    it('the brand gradient token and every linear gradient are gone', () => {
        const src = css();
        expect(occurrences(src, 'var(--hc-brand-gradient)')).toBe(0);
        expect(src).not.toContain('linear-gradient');
    });

    it('Upload and FAB use solid ink', () => {
        const src = css();
        const uploadRule = src.match(/\.hc-upload-btn\s*\{[\s\S]{0,220}?var\(--hc-ink\)/);
        expect(uploadRule).not.toBeNull();
        const fabRule = src.match(/\.hc-fab\s*\{[\s\S]{0,220}?var\(--hc-ink\)/);
        expect(fabRule).not.toBeNull();
    });

    it('the avatar is flat ink, never gradient', () => {
        const src = css();
        const avatarRule = src.match(/\.hc-avatar\s*\{([\s\S]{0,300}?)\}/);
        expect(avatarRule, 'avatar rule exists').not.toBeNull();
        expect(avatarRule![1]).not.toMatch(/gradient/);
        expect(avatarRule![1]).toMatch(/var\(--hc-ink\)/);
    });
});

describe('Motion uses two budgets (research D-2026-11-27-L, deviation from the frozen 150–200ms single budget)', () => {
    it('micro feedback stays 150–200ms: toast and backdrop', () => {
        const src = css();
        expect(src).toMatch(/animation:\s*hc-toast-in\s*\.(1[5-9]|20)s\s*ease-out\b/);
        expect(src).toMatch(/animation:\s*hc-backdrop-in\s*\.(1[5-9]|20)s\s*ease-out\b/);
    });

    it('spatial movement is 200–300ms: dialog, modal and details pane enter at 250ms', () => {
        const src = css();
        expect(src).toMatch(/animation:\s*hc-dialog-in\s*\.25s\s*ease-out\b/);
        expect(src).toMatch(/animation:\s*hc-details-in\s*\.25s\s*ease-out\b/);
    });

    it('no animation or transition in the app shell exceeds 300ms', () => {
        const src = css();
        const durations = [...src.matchAll(/(?:animation|transition)[^;{}]*?\.(\d+)s/g)].map((m) => Number(`0.${m[1]}`));
        expect(durations.length).toBeGreaterThan(0);
        for (const d of durations) expect(d).toBeLessThanOrEqual(0.3);
    });

    it('no long toast-progress animation or element remains', () => {
        const toastTsx = readFileSync('src/components/Toast.tsx', 'utf8');
        expect(toastTsx).not.toContain('hc-toast-progress');
        expect(toastTsx).not.toMatch(/animationDuration/);
        expect(css()).not.toMatch(/@keyframes\s+hc-toast-progress/);
    });

    it('no row-stagger keyframes or className remain', () => {
        expect(css()).not.toMatch(/@keyframes\s+hc-row-in/);
        const files = readFileSync('src/pages/FilesPage.tsx', 'utf8');
        expect(files).not.toContain('hc-row-in');
    });
});

describe('Phase 1 — three.js and the aurora are deleted from the app (D10 amendment, narrowed by the approved landing decision)', () => {
    it('three is the landing-hero dependency only; no app file imports it', () => {
        // Reversal approved 2026-11-27 (plan Q3: Three.js — free rebuild)
        // and 2026-11-28 (all plan recommendations approved): three.js
        // returns as the landing-page hero ONLY — lazy-loaded, desktop-only.
        // The D10 amendment still bans it from the app itself: no aurora,
        // no 3D in the dashboard, sign-in, or share pages. The old pin
        // ("three is absent from package.json") died with that decision.
        expect(pkg()).toContain('"three"');
        const sources = [
            'src/App.tsx',
            'src/components/Brand.tsx',
            'src/pages/SignInPage.tsx',
            'src/pages/SharePage.tsx',
            'src/pages/FilesPage.tsx',
        ];
        for (const file of sources) {
            const src = readFileSync(file, 'utf8');
            expect(src, `${file} must not import AuroraCanvas or three`).not.toMatch(/AuroraCanvas|from ['"]three['"]/);
        }
        // AuroraCanvas itself stays deleted.
        const exists = (() => {
            try {
                readFileSync(`src/components/AuroraCanvas.tsx`, 'utf8');
                return true;
            } catch {
                return false;
            }
        })();
        expect(exists, 'AuroraCanvas.tsx should be deleted').toBe(false);
        // The single permitted importer is the landing hero scene.
        const scene = readFileSync('src/components/landing/VaultScene.tsx', 'utf8');
        expect(scene).toMatch(/from ['"]three['"]/);
    });
});

describe('Windows round 2 item 1 — the viewer must contain its content', () => {
    it('the backdrop isolates the page: the underlying page showed through at the video viewer’s left edge', () => {
        const src = css();
        // Dark (default) was 0.55, light was 0.26 — both let the page read
        // through in the backdrop margin around the dialog.
        expect(src).toMatch(/--hc-backdrop:\s*hsl\(30 20% 3% \/ 0\.8\)/);
        expect(src).toMatch(/--hc-backdrop:\s*hsl\(30 15% 10% \/ 0\.72\)/);
    });

    it('the audio shell stacks in-flow: absolute controls covered the bottom ~57% of the vinyl disc', () => {
        const src = css();
        expect(src).toMatch(/\.hc-video-shell--audio\s*\{\s*display:\s*flex;\s*flex-direction:\s*column;\s*\}/);
        expect(src).toMatch(/\.hc-video-shell--audio\s+\.hc-video-controls\s*\{\s*position:\s*static;\s*flex:\s*none;\s*\}/);
    });
});
