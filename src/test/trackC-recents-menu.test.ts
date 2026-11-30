import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement, act, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { FileMenu, type FileMenuItem } from '@/components/FileMenu';
import { RecentsGrid, type RecentCardData } from '@/components/RecentsGrid';
import type { IndexEntry } from '@/index/index';

/**
 * Track C, feedback round 3 (27 Nov 2026) — item 4 (Recents grid) + item 8
 * (three-dot menu per file).
 *
 * Item 4: the horizontal-scrolling Recents strip is gone. Recents is a grid
 * that fits the page width with no horizontal scroll at any width, shows the
 * 8 most recent files (the RECENTS_GRID_LIMIT decision is unchanged — only
 * the presentation changed), keeps the real thumbnail + short-date line, and
 * shows "View all" only when more recents exist than the grid shows.
 *
 * Item 8: each file row/tile carries ONE ⋯ button. Every per-file action
 * that used to sit inline under the row (Open, Share, Resume upload,
 * Download, Star, Rename, Move to…, Details, Move to Trash) lives in that
 * menu and nowhere else. The menu closes on outside click / Esc / selection,
 * never fires the row open, is keyboard reachable, and flips up near the
 * bottom of the viewport instead of clipping.
 *
 * Interactive behaviour is exercised with a real DOM (jsdom + createRoot),
 * because renderToString cannot click, focus, or measure a viewport.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FILES = 'src/pages/FilesPage.tsx';
const CSS = 'src/index.css';
const files = () => readFileSync(FILES, 'utf8');
const css = () => readFileSync(CSS, 'utf8');

function entry(over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry {
    return {
        parentId: null,
        kind: 'file',
        size: 245760,
        mimeType: 'application/pdf',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        trashedAt: null,
        status: 'complete',
        durableBytes: 245760,
        contentRoot: 'b'.repeat(64),
        manifest: null,
        ...over,
    };
}

function menuItems(): { items: FileMenuItem[]; selected: Record<string, ReturnType<typeof vi.fn>> } {
    const selected: Record<string, ReturnType<typeof vi.fn>> = {};
    const items: FileMenuItem[] = ['Open report.pdf', 'Share report.pdf', 'Download report.pdf'].map(
        (label) => {
            const fn = vi.fn();
            selected[label] = fn;
            return { id: label, label, onSelect: fn };
        },
    );
    return { items, selected };
}

function mount(ui: ReactElement): { container: HTMLDivElement; root: Root; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(ui);
    });
    return {
        container,
        root,
        cleanup: () => {
            act(() => {
                root.unmount();
            });
            container.remove();
        },
    };
}

function triggerIn(container: HTMLDivElement): HTMLButtonElement {
    const trigger = container.querySelector('button[aria-haspopup="menu"]');
    expect(trigger, 'the ⋯ trigger must render').not.toBeNull();
    return trigger as HTMLButtonElement;
}

function openMenu(container: HTMLDivElement): void {
    act(() => {
        triggerIn(container).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
}

function menuInBody(): HTMLElement | null {
    return document.body.querySelector('[role="menu"]');
}

describe('FileMenu — closed state', () => {
    it('renders one ⋯ trigger with a menu affordance, and no menu until opened', () => {
        const { items } = menuItems();
        const html = renderToString(
            createElement(FileMenu, { label: 'More actions for report.pdf', items }),
        );
        expect(html).toContain('More actions for report.pdf');
        expect(html).toContain('aria-haspopup="menu"');
        expect(html).toContain('aria-expanded="false"');
        expect(html).not.toContain('role="menu"');
        expect(html).not.toContain('Download report.pdf');
    });
});

describe('FileMenu — open, select, close', () => {
    it('opens on trigger click with every item, and selecting one calls it once then closes', () => {
        const { items, selected } = menuItems();
        const { container, cleanup } = mount(
            createElement(FileMenu, { label: 'More actions for report.pdf', items }),
        );
        try {
            expect(menuInBody()).toBeNull();
            openMenu(container);
            const menu = menuInBody();
            expect(menu).not.toBeNull();
            expect(triggerIn(container).getAttribute('aria-expanded')).toBe('true');
            for (const item of items) expect(menu?.textContent).toContain(item.label);
            const download = menu?.querySelector('button[aria-label="Download report.pdf"]');
            expect(download).not.toBeNull();
            act(() => {
                download?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            expect(selected['Download report.pdf']).toHaveBeenCalledTimes(1);
            expect(selected['Open report.pdf']).not.toHaveBeenCalled();
            expect(menuInBody()).toBeNull();
            expect(triggerIn(container).getAttribute('aria-expanded')).toBe('false');
        } finally {
            cleanup();
        }
    });

    it('closes on Escape and returns focus to the trigger', () => {
        const { items } = menuItems();
        const { container, cleanup } = mount(
            createElement(FileMenu, { label: 'More actions for report.pdf', items }),
        );
        try {
            openMenu(container);
            expect(menuInBody()).not.toBeNull();
            act(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            });
            expect(menuInBody()).toBeNull();
            expect(document.activeElement).toBe(triggerIn(container));
        } finally {
            cleanup();
        }
    });

    it('closes on an outside click, and a click inside the menu does not close it', () => {
        const { items } = menuItems();
        const { container, cleanup } = mount(
            createElement(FileMenu, { label: 'More actions for report.pdf', items }),
        );
        try {
            openMenu(container);
            const menu = menuInBody();
            expect(menu).not.toBeNull();
            act(() => {
                menu?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            });
            expect(menuInBody()).not.toBeNull();
            act(() => {
                document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            });
            expect(menuInBody()).toBeNull();
        } finally {
            cleanup();
        }
    });

    it('is keyboard reachable: ArrowDown on the trigger opens and focuses the first item, arrows move focus', () => {
        const { items } = menuItems();
        const { container, cleanup } = mount(
            createElement(FileMenu, { label: 'More actions for report.pdf', items }),
        );
        try {
            const trigger = triggerIn(container);
            act(() => {
                trigger.focus();
            });
            expect(document.activeElement).toBe(trigger);
            act(() => {
                trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            });
            const menu = menuInBody();
            expect(menu).not.toBeNull();
            const buttons = Array.from(menu?.querySelectorAll('button') ?? []);
            expect(buttons).toHaveLength(3);
            expect(document.activeElement).toBe(buttons[0]);
            act(() => {
                document.activeElement?.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
                );
            });
            expect(document.activeElement).toBe(buttons[1]);
            act(() => {
                document.activeElement?.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
                );
            });
            expect(document.activeElement).toBe(buttons[0]);
        } finally {
            cleanup();
        }
    });

    it('does not clip at the viewport edge: it opens below the trigger with room, and flips up near the bottom', () => {
        const { items } = menuItems();
        const { container, cleanup } = mount(
            createElement(FileMenu, { label: 'More actions for report.pdf', items }),
        );
        try {
            const trigger = triggerIn(container);
            // Room below: trigger near the top, menu must sit below it.
            Object.defineProperty(trigger, 'getBoundingClientRect', {
                configurable: true,
                value: () => ({
                    top: 100, bottom: 140, left: 100, right: 300,
                    width: 200, height: 40, x: 100, y: 100, toJSON: () => ({}),
                }),
            });
            openMenu(container);
            const below = menuInBody() as HTMLElement;
            expect(below).not.toBeNull();
            expect(Number.parseFloat(below.style.top)).toBeGreaterThan(140);
            act(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            });
            // No room below: trigger near the bottom (jsdom viewport is 768
            // tall), the menu must flip above it instead of running off-screen.
            Object.defineProperty(trigger, 'getBoundingClientRect', {
                configurable: true,
                value: () => ({
                    top: 700, bottom: 740, left: 100, right: 300,
                    width: 200, height: 40, x: 100, y: 700, toJSON: () => ({}),
                }),
            });
            openMenu(container);
            const above = menuInBody() as HTMLElement;
            expect(above).not.toBeNull();
            const top = Number.parseFloat(above.style.top);
            expect(top).toBeLessThan(700);
            expect(top + Number.parseFloat(above.style.height || '0')).toBeLessThanOrEqual(768);
        } finally {
            cleanup();
        }
    });

    it('a checked item renders as a menuitemcheckbox with its state, not a plain item', () => {
        const { container, cleanup } = mount(
            createElement(FileMenu, {
                label: 'More actions for report.pdf',
                items: [{ id: 'star', label: 'Remove star from report.pdf', checked: true, onSelect: () => {} }],
            }),
        );
        try {
            openMenu(container);
            const box = menuInBody()?.querySelector('[role="menuitemcheckbox"]');
            expect(box).not.toBeNull();
            expect(box?.getAttribute('aria-checked')).toBe('true');
            expect(box?.getAttribute('aria-label')).toBe('Remove star from report.pdf');
        } finally {
            cleanup();
        }
    });

    it('a danger item is marked, so Move to Trash never reads as a neutral action', () => {
        const { container, cleanup } = mount(
            createElement(FileMenu, {
                label: 'More actions for report.pdf',
                items: [{ id: 'trash', label: 'Move report.pdf to Trash', danger: true, onSelect: () => {} }],
            }),
        );
        try {
            openMenu(container);
            const item = menuInBody()?.querySelector('button[aria-label="Move report.pdf to Trash"]');
            expect(item?.className).toContain('is-danger');
        } finally {
            cleanup();
        }
    });
});

describe('RecentsGrid — a grid, not a scroller', () => {
    const card = (id: string, name: string, updatedAt: string, kind: 'image' | 'file' = 'file'): RecentCardData => ({
        entry: entry({ id, name, updatedAt }),
        parentName: 'My Files',
        kind,
        thumbUrl: kind === 'image' ? '/hcloud-stream/mf-x/x.png?d=inline' : null,
    });

    it('renders the 8 recents as grid cards with real thumbnails and the short date only', () => {
        const recents = [
            card('a', 'report.pdf', '2026-11-22T10:00:00.000Z'),
            card('b', 'photo.png', '2026-11-21T10:00:00.000Z', 'image'),
        ];
        const html = renderToString(
            createElement(RecentsGrid, {
                recents,
                hasMore: false,
                onViewAll: () => {},
                onOpen: () => {},
                menuItemsFor: () => [],
            }),
        );
        expect(html).toContain('hc-recents-grid');
        expect(html).not.toContain('hc-recents-row');
        expect(html).toContain('report.pdf');
        expect(html).toContain('photo.png');
        // Short date, fully readable — the round-2 fix: "Nov 22, 2026", never
        // the full timestamp that clipped on a 168px card.
        expect(html).toContain('Nov 22, 2026');
        expect(html).not.toContain('10:00');
        // The image card carries its real thumbnail.
        expect(html).toContain('src="/hcloud-stream/mf-x/x.png?d=inline"');
        // The parent folder stays on the card tooltip, not in the date line.
        expect(html).toContain('report.pdf — in My Files');
    });

    it('shows "View all" only when more recents exist than the grid shows', () => {
        const recents = [card('a', 'report.pdf', '2026-11-22T10:00:00.000Z')];
        const base = {
            recents,
            onViewAll: () => {},
            onOpen: () => {},
            menuItemsFor: () => [],
        };
        expect(renderToString(createElement(RecentsGrid, { ...base, hasMore: true }))).toContain('View all');
        expect(renderToString(createElement(RecentsGrid, { ...base, hasMore: false }))).not.toContain('View all');
    });

    it('every card carries its own ⋯ menu trigger, and clicking the card still opens the file', () => {
        const opened: string[] = [];
        const recents = [card('a', 'report.pdf', '2026-11-22T10:00:00.000Z')];
        const { container, cleanup } = mount(
            createElement(RecentsGrid, {
                recents,
                hasMore: false,
                onViewAll: () => {},
                onOpen: (e) => {
                    opened.push(e.id);
                },
                menuItemsFor: () => [{ id: 'open', label: 'Open report.pdf', onSelect: () => {} }],
            }),
        );
        try {
            const trigger = container.querySelector('button[aria-label="More actions for report.pdf"]');
            expect(trigger).not.toBeNull();
            const openButton = container.querySelector('.hc-recent-open');
            expect(openButton).not.toBeNull();
            act(() => {
                openButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            expect(opened).toEqual(['a']);
            // The ⋯ trigger is a sibling of the open button, not a child of
            // it — clicking it must not open the file.
            act(() => {
                trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            expect(opened).toEqual(['a']);
            expect(menuInBody()).not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('renders nothing when there are no recents', () => {
        expect(
            renderToString(
                createElement(RecentsGrid, {
                    recents: [],
                    hasMore: false,
                    onViewAll: () => {},
                    onOpen: () => {},
                    menuItemsFor: () => [],
                }),
            ),
        ).toBe('');
    });
});

describe('Recents grid — CSS never scrolls sideways', () => {
    it('the grid lays out in columns at every width, and the old scroller is gone', () => {
        const src = css();
        expect(src).not.toContain('.hc-recents-row');
        expect(src).not.toMatch(/\.hc-recents-grid\s*\{[^}]*overflow-x:\s*auto/);
        const grid = src.match(/\.hc-recents-grid\s*\{([\s\S]*?)\}/);
        expect(grid, '.hc-recents-grid must exist').not.toBeNull();
        expect(grid?.[1]).toMatch(/display:\s*grid/);
        // Deliberate breakpoints, not one auto-fill guess: 2 columns on a
        // phone, 3 on a small tablet, 4 on a laptop, 5 on a wide desktop —
        // 8 cards land on two rows at laptop/desktop widths.
        for (const cols of [2, 3, 4, 5]) {
            expect(src).toMatch(new RegExp(`grid-template-columns:\\s*repeat\\(${cols},\\s*minmax\\(0,\\s*1fr\\)\\)`));
        }
        expect(src).not.toMatch(/\.hc-recents-grid\s*\{[^}]*scroll-snap-type/);
    });

    it('the menu panel is fixed to the viewport, never clipped by the list container', () => {
        const src = css();
        const panel = src.match(/\.hc-file-menu-panel\s*\{([\s\S]*?)\}/);
        expect(panel, '.hc-file-menu-panel must exist').not.toBeNull();
        expect(panel?.[1]).toMatch(/position:\s*fixed/);
        // The ⋯ trigger is always visible — the old hover-hidden defect must
        // not come back wearing a menu.
        expect(src).not.toMatch(/\.hc-file-menu-trigger\s*\{[^}]*opacity:\s*0/);
        expect(src).not.toMatch(/\.hc-file-menu-trigger\s*\{[^}]*display:\s*none/);
    });
});

describe('FilesPage — every inline row action now lives behind the ⋯ menu', () => {
    it('the row renders one FileMenu and no inline action buttons', () => {
        const src = files();
        expect(src).toContain('<FileMenu');
        expect(src).toContain('<RecentsGrid');
        expect(src).not.toContain('className="hc-row-open"');
        // The old inline buttons are gone as buttons: their aria-labels must
        // not appear as button props any more (they survive as menu labels).
        // Resume is NOT in this list any more: Track D (29 Nov 2026) made it
        // the one exception — an interrupted upload carries Resume / Discard
        // on the card itself, because a broken upload must be actionable
        // without hunting through the ⋯ menu. Both buttons live only inside
        // the `{progress.interrupted && (...)}` block, never on a healthy row.
        for (const label of [
            'aria-label={`Share ${entry.name}`}',
            'aria-label={`Download ${entry.name}`}',
            'aria-label={`Rename ${entry.name}`}',
            'aria-label={`Details for ${entry.name}`}',
            'aria-label={`Move ${entry.name} to another folder`}',
            'aria-label={`Move ${entry.name} to Trash`}',
        ]) {
            expect(src, `${label} must not survive as an inline button`).not.toContain(label);
        }
        const gate = src.indexOf('Track D (screenshots 29 Nov 2026): an interrupted');
        expect(gate, 'Track D interrupted-card comment must exist').toBeGreaterThan(-1);
        const block = src.slice(gate, src.indexOf('<FileMenu', gate));
        expect(block).toContain('aria-label={`Resume upload of ${entry.name}`}');
        expect(block).toContain('aria-label={`Discard interrupted upload of ${entry.name}`}');
        expect(src.split('aria-label={`Resume upload of ${entry.name}`}').length - 1).toBe(1);
        expect(src.split('aria-label={`Discard interrupted upload of ${entry.name}`}').length - 1).toBe(1);
    });

    it('the menu carries every per-file action — the audit, nothing silently dropped', () => {
        const src = files();
        // One label per old inline action, all built in menuItemsFor.
        for (const label of [
            'Open folder ${entry.name}',
            'Open ${entry.name}',
            'Share ${entry.name}',
            'Resume upload of ${entry.name}',
            'Download ${entry.name}',
            'Star ${entry.name}',
            'Remove star from ${entry.name}',
            'Rename ${entry.name}',
            'Move ${entry.name} to another folder',
            'Details for ${entry.name}',
            'Move ${entry.name} to Trash',
        ]) {
            expect(src, `menu must carry: ${label}`).toContain(label);
        }
        // And every one still calls the handler the inline button called —
        // the wiring moved, the operations did not change.
        for (const handler of [
            'void activate(entry)',
            'void downloadOne(entry)',
            'askToResume(entry)',
            'setRenaming({ entry, value: entry.name })',
            'setDetailsEntry(entry)',
            'toggleStarred(prev, entry.id)',
            'moveTargetsForMany(rows, folders)',
            'trashPlanMany(rows, UNDO_WINDOW_MS.trash)',
        ]) {
            expect(src, `handler must survive: ${handler}`).toContain(handler);
        }
        // Trash still goes through the existing confirm flow (Track A owns
        // the trash operation itself — this track only wires the menu entry).
        expect(src).toContain('setConfirming({');
    });

    it('Home shows the Recents grid with the 8-file limit and a View-all that lands in Files', () => {
        const src = files();
        expect(src).toContain('RECENTS_GRID_LIMIT');
        expect(src).not.toContain('RECENTS_CAROUSEL_LIMIT');
        expect(src).not.toContain('hc-recents-row');
        expect(src).toContain('hasMore=');
        expect(src).toContain("setSort({ key: 'modified', dir: 'desc' })");
        expect(src).toContain('navigate(null)');
    });
});
