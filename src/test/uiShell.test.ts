import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Visible shell guardrails — the first redesign phase that a user can SEE.
 *
 * Sources: `Muse/03-DESIGN-SYSTEM.md` §1, §3, §5 and §7, the `Muse/09-DECISIONS.md`
 * D10 amendment, and the "Ink & Pine" identity (HCLOUD-DESIGN-RESEARCH.md §3,
 * user direction 27 Nov 2026 13:31 IST — the frozen indigo spec is released
 * for this pass). These pin the measurable shell facts (244 px sidebar,
 * 56 px rows, 40 px tiles, 14 px names, the radius scale, one solid-ink
 * Upload CTA) and the honesty guards that a later visual pass must not
 * quietly undo:
 *  - no hover-hidden row actions (the defect the owner already reported),
 *  - no leftover stagger delay,
 *  - a real metadata line on phones where the columns collapse,
 *  - skeletons with `aria-busy`, not a full-screen logo loader,
 *  - a no-results state with a real "Clear search" action.
 */

const CSS = 'src/index.css';
const FILES = 'src/pages/FilesPage.tsx';

const css = () => readFileSync(CSS, 'utf8');
const files = () => readFileSync(FILES, 'utf8');

function rule(src: string, selector: string): string {
    // Anchored at the start of a line: the first rule that opens with this
    // exact selector. An unanchored search matches a longer selector that
    // merely ENDS in this one — Batch 4I's compact-density override
    // `.hc-app[data-density="compact"] .hc-file-tile` (32 px) sits above the
    // base `.hc-file-tile` rule (40 px) in the file, so the old search
    // returned the compact rule and the comfortable-tile pin read 32 px.
    // The comfortable tile itself was never shrunk: the base rule is still
    // 40 px, and compact is 32 px on purpose.
    const match = src.match(
        new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\}`, 'm')
    );
    if (!match) throw new Error(`rule not found: ${selector}`);
    return match[1];
}

describe('Visible shell — 03-DESIGN-SYSTEM.md §5', () => {
    it('the web shell is a 244 px sidebar and a 64 px topbar', () => {
        expect(rule(css(), '.hc-app')).toMatch(/grid-template-columns:\s*244px\s+minmax\(0,\s*1fr\)/);
        expect(rule(css(), '.hc-topbar')).toMatch(/height:\s*64px/);
    });

    it('the toasts clear the 244 px sidebar', () => {
        expect(rule(css(), '.hc-toasts')).toMatch(/left:\s*calc\(244px\s*\+\s*20px\)/);
    });

    it('the page title follows the 20 px screen-title step', () => {
        const title = rule(css(), '.hc-page-title');
        expect(title).toMatch(/font-size:\s*20px/);
        expect(title).toMatch(/font-weight:\s*6[0-9]0/);
    });

    it('list rows are 56 px with 40 px tiles and 14 px file names', () => {
        expect(rule(css(), '.hc-file-row')).toMatch(/min-height:\s*56px/);
        expect(rule(css(), '.hc-file-tile')).toMatch(/width:\s*40px/);
        expect(rule(css(), '.hc-file-tile')).toMatch(/height:\s*40px/);
        expect(rule(css(), '.hc-file-name')).toMatch(/font-size:\s*14px/);
        // Batch 4I density: compact deliberately shrinks the tile to 32 px
        // (that is what makes a compact row really 44 px); comfortable
        // stays 40 px, pinned above.
        expect(rule(css(), '.hc-app[data-density="compact"] .hc-file-tile')).toMatch(/width:\s*32px/);
        expect(rule(css(), '.hc-app[data-density="compact"] .hc-file-tile')).toMatch(/height:\s*32px/);
    });

    it('cards use the radius scale: 8 px for list containers, 12 px for grid cards', () => {
        for (const selector of ['.hc-files', '.hc-storage', '.hc-inline-panel', '.hc-selection-bar']) {
            expect(rule(css(), selector), `${selector} radius`).toMatch(/border-radius:\s*8px/);
        }
        expect(rule(css(), '.hc-app[data-view="grid"] .hc-file-row'), 'grid card radius').toMatch(/border-radius:\s*12px/);
    });

    it('the list header is a compact 36 px header, not a second toolbar', () => {
        expect(rule(css(), '.hc-list-head')).toMatch(/min-height:\s*36px/);
    });
});

describe('Visible shell — one primary action (§1)', () => {
    it('the solid-ink Upload button has two on-page entry points sharing one trigger (Track C, feedback 27 Nov 2026 — supersedes the old "not in the sidebar" rule)', () => {
        const src = files();
        // Sidebar + page head (My Files and Home share the one button). The FAB
        // sheet is the third entry point and uses the same picker, not this class.
        expect(src.match(/hc-upload-btn/g)?.length ?? 0).toBe(2);
        const aside = src.slice(src.indexOf('className="hc-sidebar"'), src.indexOf('</aside>'));
        expect(aside).toContain('hc-upload-btn');
        const pageHead = src.slice(src.indexOf('className="hc-page-head"'), src.indexOf('className="hc-inline-panel"'));
        expect(pageHead).toContain('hc-upload-btn');
    });

    it('the sidebar no longer duplicates the sync line', () => {
        const src = files();
        const aside = src.slice(src.indexOf('className="hc-sidebar"'), src.indexOf('</aside>'));
        expect(aside).not.toContain('This device');
        expect(aside).not.toContain('hc-sync');
    });

    it('the duplicate list summary under the page header is gone', () => {
        // pageMeta already carries view.summary; rendering it twice was clutter.
        expect(files()).not.toMatch(/<p className="hc-page-meta mt-4">\{view\.summary\}<\/p>/);
    });
});

describe('Visible shell — row behaviour guards', () => {
    it('no stagger delay is left in the row map', () => {
        expect(files()).not.toContain('animationDelay');
    });

    it('row actions are never hover-hidden (the owner-reported defect)', () => {
        const actions = rule(css(), '.hc-file-actions');
        expect(actions).not.toMatch(/opacity:\s*0(?:[;\s}]|$)/);
        expect(css()).not.toMatch(/\.hc-file-actions\s*\{[^}]*opacity:\s*0\s*;/);
    });

    it('phone rows carry a metadata line when the columns collapse', () => {
        expect(files()).toContain('hc-row-meta');
        const mobile = css().slice(css().indexOf('@media (max-width: 640px)'));
        expect(mobile).toMatch(/\.hc-row-meta[^{]*\{[^}]*display:\s*block/);
    });

    it('loading is a skeleton list with aria-busy, not a logo loader', () => {
        const src = files();
        expect(src).toContain('hc-skeleton-row');
        expect(src).toMatch(/aria-busy="true"/);
        expect(src).not.toMatch(/loading your files…[\s\S]{0,400}skeleton h-8 w-8/);
    });

    it('the no-results state offers a real Clear search action', () => {
        expect(files()).toContain('Clear search');
    });

    it('the sortable Name / Size / Modified / Kind headers survive', () => {
        const src = files();
        for (const label of ['Name', 'Size', 'Modified', 'Kind']) {
            expect(src).toContain(`label="${label}"`);
        }
    });
});

describe('Visible shell — docs tell the same truth', () => {
    it('docs/DESIGN.md names the 244 px sidebar, 56 px rows, 40 px tiles and 14 px names', () => {
        const docs = readFileSync('docs/DESIGN.md', 'utf8');
        expect(docs).toMatch(/244 px sidebar/);
        expect(docs).toMatch(/56 px rows/);
        expect(docs).toMatch(/40 px tile/);
        expect(docs).toMatch(/14 px medium/);
    });
});
