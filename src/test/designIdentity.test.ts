import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

/**
 * Phase 2 — "Ink & Pine" identity + the nine live-observation defects
 * (HCLOUD-DESIGN-RESEARCH.md §3–§5, user direction 27 Nov 2026 13:31 IST).
 *
 * The old frozen spec (indigo accent, system sans, pastel icon tiles, purple
 * gradient logo) is released for this pass by the user's standing override +
 * his explicit direction: the app must read as handcrafted, not AI-generic.
 * These tests pin the NEW identity and the defect fixes with the same rigour
 * the old token tests pinned the old one — re-pinning, not weakening.
 */

const CSS = 'src/index.css';
const FILES = 'src/pages/FilesPage.tsx';
const BRAND = 'src/components/Brand.tsx';
const SETTINGS = 'src/components/SettingsDialog.tsx';
const TAILWIND = 'tailwind.config.ts';
const FAVICON = 'public/favicon.svg';

const css = () => readFileSync(CSS, 'utf8');
const files = () => readFileSync(FILES, 'utf8');

function rule(src: string, selector: string): string {
    const match = src.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\}`));
    if (!match) throw new Error(`rule not found: ${selector}`);
    return match[1];
}

describe('Ink & Pine — bundled fonts, no CDN, no generic system sans', () => {
    it('the three font files are bundled in public/fonts', () => {
        for (const file of [
            'public/fonts/fraunces.woff2',
            'public/fonts/plex-sans.woff2',
            'public/fonts/plex-mono-400.woff2',
            'public/fonts/plex-mono-500.woff2',
        ]) {
            expect(existsSync(file), `${file} must exist`).toBe(true);
        }
    });

    it('index.css declares @font-face for all three families with font-display: swap', () => {
        const src = css();
        expect(src).toMatch(/@font-face\s*\{[^}]*font-family:\s*'Fraunces'[^}]*font-weight:\s*100 900/s);
        expect(src).toMatch(/@font-face\s*\{[^}]*font-family:\s*'IBM Plex Sans'[^}]*font-weight:\s*100 700/s);
        expect(src).toMatch(/@font-face\s*\{[^}]*font-family:\s*'IBM Plex Mono'[^}]*font-weight:\s*400/s);
        expect(src).toMatch(/@font-face\s*\{[^}]*font-family:\s*'IBM Plex Mono'[^}]*font-weight:\s*500/s);
        expect(src.match(/font-display:\s*swap/g)?.length).toBeGreaterThanOrEqual(3);
    });

    it('body is IBM Plex Sans, wordmark + page titles are Fraunces, metadata is IBM Plex Mono', () => {
        const src = css();
        expect(rule(src, 'body')).toMatch(/font-family:\s*'IBM Plex Sans'/);
        expect(rule(src, '.hc-wordmark')).toMatch(/font-family:\s*'Fraunces'/);
        expect(rule(src, '.hc-page-title')).toMatch(/font-family:\s*'Fraunces'/);
        expect(src).toMatch(/\.hc-row-size,\s*\.hc-row-date\s*\{[^}]*font-family:\s*'IBM Plex Mono'/);
        expect(rule(src, '.hc-page-meta')).toMatch(/font-family:\s*'IBM Plex Mono'/);
    });

    it('the Tailwind font stacks name the same three families', () => {
        const src = readFileSync(TAILWIND, 'utf8');
        expect(src).toMatch(/sans:\s*\[\s*'IBM Plex Sans'/);
        expect(src).toMatch(/display:\s*\[\s*'Fraunces'/);
        expect(src).toMatch(/mono:\s*\[\s*'IBM Plex Mono'/);
    });
});

describe('Ink & Pine — no indigo, purple, lavender or gradient in the UI (the logo is the one exception)', () => {
    const FORBIDDEN = ['#6366F1', '#4F46E5', '#818CF8', '#8B5CF6', 'linear-gradient', '--hc-brand-gradient', 'lavender'];

    it('the stylesheet carries none of the old identity values', () => {
        const src = css().toLowerCase();
        for (const value of FORBIDDEN) {
            expect(src, `forbidden value ${value}`).not.toContain(value.toLowerCase());
        }
    });

    it('the Tailwind config carries none of them either', () => {
        // The logo and favicon are exempt from the gradient part of this
        // ban by Hariom's direct instruction of 27 Nov 2026 ("convert
        // that file into svg and use that as logo" — the webp vector IS a
        // blue -> purple gradient). They still must not carry the old
        // indigo hexes; the UI ban is otherwise unchanged.
        const src = readFileSync(TAILWIND, 'utf8').toLowerCase();
        for (const value of FORBIDDEN) {
            expect(src, `tailwind still has ${value}`).not.toContain(value.toLowerCase());
        }
        for (const file of [BRAND, FAVICON]) {
            const logo = readFileSync(file, 'utf8');
            for (const hex of ['#6366F1', '#4F46E5', '#818CF8', '#8B5CF6']) {
                expect(logo, `${file} still has old indigo ${hex}`).not.toContain(hex);
            }
            expect(logo.toLowerCase()).not.toContain('lavender');
        }
    });

    it('the logo mark is the webp vector: gradient cloud, white H, purple bolt, transparent bg', () => {
        // Supersedes the Chat Cloud pin (27 Nov 2026): Hariom supplied the
        // webp himself and ordered it converted to SVG and used as the
        // logo. Gradients in the LOGO are his file, not the old identity.
        const src = readFileSync(BRAND, 'utf8');
        expect(src).toContain('linearGradient');
        expect(src).toContain('id="hc-cloud"');
        expect(src).toContain('id="hc-bolt"');
        expect(src).toContain('id="hc-violet"');
        expect(src).toContain('viewBox="0 0 120 100"');
        expect(src).toContain('M 57 24.4');
        expect(src).toContain('fill="#FFFFFF"');
        expect(src).toContain('22.7 95.6');
        // Not the Chat Cloud any more: no ink cloud, no pine tail.
        expect(src).not.toContain('var(--hc-ink)');
        expect(src).not.toContain('var(--hc-accent-strong)');
        expect(src).not.toContain('12,34 7,44 20,35');
    });

    it('Upload and FAB are solid ink, and the avatar is solid ink', () => {
        const src = css();
        expect(rule(src, '.hc-upload-btn')).toMatch(/background:\s*var\(--hc-ink\)/);
        expect(src).toMatch(/\.hc-fab\s*\{[^}]*background:\s*var\(--hc-ink\)/);
        expect(rule(src, '.hc-avatar')).toMatch(/background:\s*var\(--hc-ink\)/);
        expect(rule(src, '.hc-avatar')).toMatch(/color:\s*var\(--hc-on-ink\)/);
    });

    it('file-type tiles are solid deep blocks with white glyphs, not pastel washes', () => {
        const src = css();
        for (const kind of ['image', 'video', 'audio', 'pdf', 'doc', 'folder', 'archive', 'design']) {
            const bg = src.match(new RegExp(`--hc-tile-${kind}-bg:\\s*([^;]+);`));
            expect(bg, `tile-${kind} bg exists`).not.toBeNull();
            // A solid hex fill, never an alpha wash (the pastel tell).
            expect(bg![1].trim()).toMatch(/^#[0-9a-fA-F]{6}$/);
            const fg = src.match(new RegExp(`--hc-tile-${kind}-fg:\\s*([^;]+);`));
            expect(fg![1].trim(), `tile-${kind} fg is white`).toMatch(/^#(?:fff|FFFFFF)$/);
        }
    });
});

describe('Live defects — layout fixes', () => {
    it('(a) the Modified column is 200px wide so dates never truncate', () => {
        // 132px truncated every date; 168px still truncated the longest ones
        // ("Sep 15, 2026, 03:21 …" lost its AM/PM in the live check) because
        // the dates render in Plex Mono at 12px — 22 chars need ~166px before
        // any breathing room. 200px is the value the live check forced.
        expect(css()).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*96px\s*200px\s*84px\s*auto/);
        expect(files()).toMatch(/className="hc-row-date"[^>]*>/);
        // The full date is on the title so a truncated cell still answers.
        expect(files()).toMatch(/hc-row-date[^>]*title=\{fmtDate\(entry\.updatedAt \|\| entry\.createdAt\)\}/);
    });

    it('(a2) Recents cards use the short date — the full timestamp clipped in the live check', () => {
        // The card is 168px wide with 142px of inner width; "My Files · Nov 24,
        // 2026" is 22 mono characters (~145px) so even the short date clipped
        // when the parent prefix was kept ("My Files · Nov 24, 2…"). The
        // second line is now the short date alone; the folder stays on the
        // card's title tooltip. The full timestamp is one click away in the
        // Details pane.
        // Round 3: the card markup moved from FilesPage into RecentsGrid
        // (the Recents grid) — same date rule, new home. The assertions read
        // the component that renders the card.
        const grid = readFileSync('src/components/RecentsGrid.tsx', 'utf8');
        expect(grid).toMatch(/hc-recent-date[\s\S]*?fmtDateShort\(recent\.entry\.updatedAt \|\| recent\.entry\.createdAt\)/);
        expect(grid).not.toMatch(/hc-recent-date[\s\S]*?parentName/);
        expect(grid).not.toMatch(/hc-recent-parent/);
        expect(grid).toContain('— in ${recent.parentName}');
    });

    it('(b) the page meta is scoped to the current view — no account total inside a folder or an empty view', () => {
        const src = files();
        // The old fallback appended the whole account's totals to every view.
        // Track D (29 Nov 2026): the account line (storageLine.counts) is now
        // allowed in exactly one place — behind the atAccountRoot gate (Home /
        // My Files root, no live search), where the header IS the account
        // overview and must agree with the sidebar's "24 files" (the
        // screenshots showed "3 folders · 16 files" against "24 files").
        // Inside a folder the counts are the folder's, labelled "in this
        // folder" by folderScopedSummary; a live search keeps its own summary.
        expect(src).toMatch(/atAccountRoot && storageLine && !totalsUnconfirmed/);
        expect(src).toContain('storageLine.counts} · ${storageLine.stored}');
        expect(src).toContain('folderScopedSummary(displayView.summary, query)');
        // List views carry their own bytes; Home alone keeps the account line.
        expect(src).toMatch(/displayView\.summary\} · \$\{fmtBytes\(displayView\.bytes\)\}/);
        expect(src).toMatch(/0 starred files/);
        expect(src).toMatch(/0 shared files/);
    });

    it('(c) the storage bar is gone — the sidebar shows a composition breakdown, not a bar that looks full', () => {
        expect(files()).not.toContain('hc-storage-bar');
        expect(files()).toContain('hc-storage-breakdown');
        expect(css()).not.toContain('hc-storage-bar');
    });

    it('(d) grid-tile actions live behind one ⋯ menu, never a wrapped row of buttons', () => {
        // Feedback round 3, item 8: the inline actions (Open/Share/Download/
        // Rename/Details/Star/Move/Trash) moved behind a single FileMenu
        // trigger, so the old "never wrap: 216px cards, 24px buttons, one
        // line" pin is superseded — there is no button row left to wrap.
        // The new pin: the grid still lays files out at 216px, and the
        // tile's actions area holds exactly one menu trigger, with no
        // .hc-row-open button and no .icon-btn row anywhere in the sheet.
        // Track D (29 Nov 2026) is the one exception: an INTERRUPTED row
        // carries Resume / Discard buttons beside the trigger, because a
        // broken upload must be actionable on the card, not only in the
        // menu — they render only on interrupted rows, never on every card.
        const src = css();
        expect(src).toMatch(/\.hc-app\[data-view="grid"\] \.hc-files\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(216px,\s*1fr\)\)/);
        expect(src).not.toContain('.hc-app[data-view="grid"] .hc-file-actions .icon-btn');
        expect(src).not.toContain('.hc-row-open');
        expect(files()).toContain('<FileMenu');
        expect(files()).not.toContain('className="hc-row-open"');
    });

    it('(e) the ⌘K chip inside the Search button is a static inline chip, not an absolutely-positioned one', () => {
        const src = css();
        expect(rule(src, '.hc-kbd-inline')).toMatch(/position:\s*static/);
        expect(files()).toMatch(/<kbd className="hc-kbd-inline"[^>]*>⌘K<\/kbd>/);
        // The "/" chip stays absolute — but only inside the positioned search field.
        expect(rule(src, '.hc-search-kbd')).toMatch(/position:\s*absolute/);
    });

    it('(f) the Details pane reflows the page instead of overlaying the table', () => {
        expect(css()).toMatch(/\.hc-app\.has-details \.hc-main\s*\{[^}]*margin-right:\s*360px/);
        expect(files()).toMatch(/detailsEntry \? ' has-details' : ''/);
    });

    it('the file list is one tonal container darker than the page, with rows that lift on hover', () => {
        const src = css();
        expect(rule(src, '.hc-files')).toMatch(/background:\s*var\(--hc-surface-2\)/);
        expect(rule(src, '.hc-file-row:hover')).toMatch(/background:\s*var\(--hc-surface\)/);
    });

    it('(h) the build stamp is off the page footer and lives in Settings instead', () => {
        expect(files()).not.toContain('__BUILD_SHA__');
        expect(files()).not.toContain('hc-build');
        expect(readFileSync(SETTINGS, 'utf8')).toContain('__BUILD_SHA__');
        expect(readFileSync(SETTINGS, 'utf8')).toContain('__BUILD_TIME__');
    });

    it('(i) Starred/Shared empty states offer Browse My Files, never "Upload into this folder"', () => {
        const src = files();
        expect(src).toContain('Browse My Files');
        expect(src).toMatch(/navView === 'starred' \|\| navView === 'shared'[\s\S]{0,800}?Browse My Files/);
    });
});
