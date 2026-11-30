/**
 * Regression tests for the Folder sync card layout on the Account page
 * (Windows sync track, 29 Nov 2026).
 *
 * What the user saw (screenshot `image-1adf6b62.png`, dark mode, 1517 px
 * viewport): the Folder sync card rendered as a ~60 px column with every
 * row wrapping one character per line — "Folder / C:\Users\Hariom\HCloud",
 * "Pending / 0 operations", "Last checked / 29 Nov 202…" all vertical.
 * The sidebar and the Storage card rendered fine; only this card was
 * crushed. The sync data itself was correct — purely a layout bug.
 *
 * Root cause (pinned here so it cannot regress silently):
 * `.hc-account` is a 12-track grid and Profile / Sync / Storage each
 * declare a `grid-column` span — but `.hc-account-desktop-sync` never
 * did, so it auto-placed into a single 1fr track (~86 px at the
 * screenshot viewport, ~54 px of content after the card's 16 px padding).
 * Inside that sliver, `.hc-account-rows dd { overflow-wrap: anywhere }`
 * plus `break-all` on the folder path broke the text character by
 * character. jsdom does no layout, so the width is pinned arithmetically:
 * the card must span all 12 tracks, which at any desktop viewport leaves
 * hundreds of pixels of content width — never a one-character column.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement, act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { IndexTotals, TelegramIndexStatus } from '@/index/index';
import { AccountView, type DesktopSyncCardProps, type ProfileState } from '@/pages/AccountPage';
import type { DesktopSyncState } from '@/lib/desktopSyncDriver';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CSS = 'src/index.css';
const css = () => readFileSync(CSS, 'utf8');

const TAURI_KEY = '__TAURI_INTERNALS__';
type GlobalWithTauri = typeof globalThis & { [TAURI_KEY]?: unknown };

/** Remove every `@media … { … }` block (brace-matched) — what is left is the base stylesheet. */
function stripMediaBlocks(source: string): string {
    let out = '';
    let i = 0;
    while (i < source.length) {
        const at = source.indexOf('@media', i);
        if (at === -1) {
            out += source.slice(i);
            break;
        }
        out += source.slice(i, at);
        const open = source.indexOf('{', at);
        if (open === -1) break;
        let depth = 1;
        let j = open + 1;
        while (j < source.length && depth > 0) {
            if (source[j] === '{') depth++;
            else if (source[j] === '}') depth--;
            j++;
        }
        i = j;
    }
    return out;
}

/** The declaration block of the first `@media (…)` block whose query contains `query`. */
function mediaBlock(source: string, query: string): string {
    let from = 0;
    while (true) {
        const at = source.indexOf('@media', from);
        if (at === -1) return '';
        const open = source.indexOf('{', at);
        if (open === -1) return '';
        let depth = 1;
        let j = open + 1;
        while (j < source.length && depth > 0) {
            if (source[j] === '{') depth++;
            else if (source[j] === '}') depth--;
            j++;
        }
        const header = source.slice(at, open);
        if (header.includes(query)) return source.slice(open + 1, j - 1);
        from = j;
    }
}

/** First `selector { … }` declaration block found in `source`, or ''. The
 * selector must start a rule (start of file, or right after `}` / a
 * newline) so `.hc-account-storage .hc-account-rows dd` does not match a
 * lookup for `.hc-account-rows dd`. */
function ruleBlock(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{`, 'm');
    const m = re.exec(source);
    if (!m) return '';
    const open = source.indexOf('{', m.index + m[0].length - 1);
    if (open === -1) return '';
    let depth = 1;
    let j = open + 1;
    while (j < source.length && depth > 0) {
        if (source[j] === '{') depth++;
        else if (source[j] === '}') depth--;
        j++;
    }
    return source.slice(open + 1, j - 1);
}

function totals(): IndexTotals {
    return {
        files: 15,
        folders: 2,
        bytes: 14_173_392_077,
        trashedBytes: 7800,
        uploading: 0,
        trashedFiles: 1,
        trashedFolders: 0,
    };
}

function status(): TelegramIndexStatus {
    return {
        connected: true,
        syncing: false,
        pending: 0,
        route: 'oplog',
        unverifiable: 0,
        error: null,
        snapshotPresent: true,
        lastSyncAt: '2026-11-27T10:00:00.000Z',
        arrivedFromChannel: 0,
        lines: [],
    };
}

function syncState(over: Partial<DesktopSyncState> = {}): DesktopSyncState {
    return {
        available: true,
        running: true,
        paused: false,
        // The exact path from the user's screenshot.
        root: 'C:\\Users\\Hariom\\HCloud',
        pendingOps: 0,
        openConflicts: 0,
        floodWaitRemainingSecs: 0,
        bridgeOnline: true,
        lastConvergedAt: '2026-11-29T09:00:00.000Z',
        lastError: null,
        openError: null,
        watchedFolders: [],
        ...over,
    };
}

function mountView(
    props: Partial<React.ComponentProps<typeof AccountView>> & { profile: ProfileState }
): { container: HTMLDivElement; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(
            createElement(AccountView, {
                sync: status(),
                syncing: false,
                onSyncNow: () => {},
                autoSync: true,
                onAutoSyncChange: () => {},
                totals: totals(),
                ...props,
            } as React.ComponentProps<typeof AccountView>)
        );
    });
    return {
        container,
        cleanup: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

function cardProps(over: Partial<DesktopSyncCardProps> = {}): DesktopSyncCardProps {
    return {
        state: syncState(),
        conflicts: [],
        onPause: vi.fn(),
        onResume: vi.fn(),
        onSyncNow: vi.fn(),
        onResolveConflict: vi.fn(),
        onUnregisterWatchedFolder: vi.fn(),
        ...over,
    };
}

/** The Folder row's value cell inside the mounted card. */
function folderCell(container: HTMLDivElement): HTMLElement {
    const card = container.querySelector('.hc-account-desktop-sync');
    expect(card, 'folder sync section').not.toBeNull();
    const rows = Array.from(card!.querySelectorAll('.hc-account-rows > div'));
    const folderRow = rows.find((r) => r.querySelector('dt')?.textContent === 'Folder');
    expect(folderRow, 'Folder row').toBeDefined();
    return folderRow!.querySelector('dd') as HTMLElement;
}

beforeEach(() => {
    (globalThis as GlobalWithTauri)[TAURI_KEY] = { invoke: vi.fn(), transformCallback: vi.fn() };
});

afterEach(() => {
    delete (globalThis as GlobalWithTauri)[TAURI_KEY];
});

describe('folder sync card layout — single-character column regression (29 Nov 2026)', () => {
    it('the card spans the full 12-track account grid (not a 1-track auto placement)', () => {
        const base = stripMediaBlocks(css());
        const block = ruleBlock(base, '.hc-account-desktop-sync');
        expect(block, '.hc-account-desktop-sync base rule').not.toBe('');
        const span = block.match(/grid-column\s*:\s*span\s+(\d+)/);
        expect(span, 'grid-column span on the card').not.toBeNull();
        expect(Number(span![1])).toBe(12);
    });

    it('the card stays full-width in the <=900px stacking rule with the other cards', () => {
        const block = mediaBlock(css(), 'max-width: 900px');
        expect(block, '@media (max-width: 900px) block').not.toBe('');
        expect(block).toContain('.hc-account-desktop-sync');
        expect(block).toMatch(/grid-column\s*:\s*span\s+12/);
    });

    it('at a modest 1280px desktop viewport the card leaves >= 300px of content width', () => {
        // Arithmetic pin, because jsdom does no layout. Grid: 12 tracks,
        // 16px gaps, 240px sidebar, 32px content padding each side, 16px
        // card padding each side. At the screenshot viewport (1517px) the
        // broken 1-track card was (1517-240-64-11*16)/12 - 32 ≈ 54px of
        // content — one character. Spanning 12 it is 1213px wide there.
        const base = stripMediaBlocks(css());
        const block = ruleBlock(base, '.hc-account-desktop-sync');
        const span = Number(block.match(/grid-column\s*:\s*span\s+(\d+)/)?.[1]);
        expect(span).toBe(12);
        const viewport = 1280;
        const sidebar = 240;
        const contentPadding = 64;
        const gapTotal = 11 * 16;
        const cardPadding = 32;
        const contentWidth =
            ((viewport - sidebar - contentPadding - gapTotal) / 12) * span - cardPadding;
        expect(contentWidth).toBeGreaterThanOrEqual(300);
    });

    it('the folder path truncates with an ellipsis instead of wrapping per character', () => {
        const base = stripMediaBlocks(css());
        const block = ruleBlock(base, '.hc-account-desktop-sync .hc-account-path');
        expect(block, '.hc-account-desktop-sync .hc-account-path rule').not.toBe('');
        expect(block).toMatch(/white-space\s*:\s*nowrap/);
        expect(block).toMatch(/overflow\s*:\s*hidden/);
        expect(block).toMatch(/text-overflow\s*:\s*ellipsis/);
        expect(block).toMatch(/min-width\s*:\s*0/);
        expect(block).not.toMatch(/break-all|overflow-wrap\s*:\s*anywhere/);
    });

    it('account rows let the value shrink and keep the label intact', () => {
        const base = stripMediaBlocks(css());
        expect(ruleBlock(base, '.hc-account-rows dd')).toMatch(/min-width\s*:\s*0/);
        expect(ruleBlock(base, '.hc-account-rows dt')).toMatch(/flex\s*:\s*none|flex-shrink\s*:\s*0/);
    });

    it('the mounted Folder row uses the truncating cell with the full path as its title', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps(),
        });
        const dd = folderCell(container);
        expect(dd.classList.contains('hc-account-path')).toBe(true);
        expect(dd.classList.contains('break-all')).toBe(false);
        expect(dd.getAttribute('title')).toBe('C:\\Users\\Hariom\\HCloud');
        expect(dd.textContent).toBe('C:\\Users\\Hariom\\HCloud');
        cleanup();
    });

    it('the card keeps the shared themed card class — no hard-coded colours in its own rules', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps(),
        });
        const card = container.querySelector('.hc-account-desktop-sync');
        expect(card!.classList.contains('hc-account-card')).toBe(true);
        cleanup();
        // Dark mode (the screenshot) and light mode both come from the
        // shared --hc-* tokens; the card's own rules must not pin a colour.
        const base = stripMediaBlocks(css());
        const block = ruleBlock(base, '.hc-account-desktop-sync');
        expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}|rgb\(|hsl\(/);
        expect(ruleBlock(base, '.hc-account-card')).toMatch(/var\(--hc-surface\)/);
    });
});

describe('folder sync pill — "Sync folder now" never overlaps card text at any width', () => {
    it('the account-scoped button rule caps the button at the card width and lets it grow when its label wraps', () => {
        // The scrolled 29 Nov shot: the pill rendered wider than its
        // ~90 px card and its label wrapped ("Sync folder" / "now") inside
        // the base button's fixed 36px height, so the second line spilled
        // out of the button box and over the note below it. The full-width
        // span gives the button room at desktop width, but the button
        // itself must be safe at ANY width: capped at the card, and
        // growing taller when its label wraps instead of spilling.
        const base = stripMediaBlocks(css());
        const block = ruleBlock(base, '.hc-account-card .hc-upload-btn');
        expect(block, '.hc-account-card .hc-upload-btn rule').not.toBe('');
        expect(block).toMatch(/max-width\s*:\s*100%/);
        expect(block).not.toMatch(/(?<![\w-])height\s*:\s*\d+px/);
        expect(block).toMatch(/min-height\s*:\s*36px/);
        expect(block).not.toMatch(/white-space\s*:\s*nowrap/);
    });

    it('the mounted button keeps its full label — the fix is CSS growth, not a shortened label', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps(),
        });
        const card = container.querySelector('.hc-account-desktop-sync')!;
        const button = Array.from(card.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Sync folder')
        );
        expect(button, '"Sync folder now" button').toBeDefined();
        expect(button!.textContent).toContain('Sync folder now');
        expect(button!.classList.contains('hc-upload-btn')).toBe(true);
        cleanup();
    });
});
