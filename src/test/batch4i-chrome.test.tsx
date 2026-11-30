/**
 * Batch 4I Track B — app chrome (audit #4, #6, #7, #8, #9, #16, #17, #19).
 *
 * Mounts the REAL FilesPage in jsdom behind a fake in-memory index (same
 * harness shape as trashRecents.test.tsx) and checks the chrome the signed-in
 * browser audit flagged:
 *
 *   #4  the amber "no index snapshot" banner — dismissible, and shown only
 *       when the tree really is local-only (route 'local-only' with entries
 *       on this device). An oplog-backed tree is durable through the channel
 *       even without a snapshot document, so the banner must not fire there.
 *   #7  the undo bar shows a LIVE countdown (7 s trash / 10 s purge),
 *       ticking down while the window is open.
 *   #8  the footer hints are separate items with visible separators.
 *   #9  the Kind column shows real kinds and a folder's Size cell is "—".
 *   #17 Starred/Shared empty states name the real way to star / share.
 *   #6/#16/#19 are CSS rules (menu width/wrap, grid word-break + bottom
 *       padding, compact tile size, sort-header hover) — jsdom does no
 *       layout, so those are asserted as source rules, the same way the
 *       codebase's structural tests assert on source.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { IndexEntry, IndexTotals, TelegramIndexStatus } from '@/index/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => {
    const store = new Map<string, IndexEntry>();
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const l of [...listeners]) l();
    };
    const calls = {
        trash: [] as string[],
        restore: [] as string[],
        purge: [] as string[],
        requestPurge: [] as string[][],
        executePurge: [] as string[][],
        flushNow: [] as number[],
        list: 0,
        listAll: 0,
    };
    const entry = (over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry => ({
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'text/plain',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        trashedAt: null,
        status: 'complete',
        durableBytes: 1024,
        contentRoot: 'a'.repeat(64),
        manifest: null,
        ...over,
    });
    const seed = () => {
        store.clear();
        listeners.clear();
        calls.trash.length = 0;
        calls.restore.length = 0;
        calls.purge.length = 0;
        calls.requestPurge.length = 0;
        calls.executePurge.length = 0;
        calls.flushNow.length = 0;
        calls.list = 0;
        calls.listAll = 0;
        const rows: IndexEntry[] = [
            entry({ id: 'file-txt', name: 'report.txt', mimeType: 'text/plain' }),
            entry({ id: 'file-jpg', name: 'photo.jpg', mimeType: 'image/jpeg', size: 2048 }),
            entry({ id: 'file-pdf', name: 'deck.pdf', mimeType: 'application/pdf', size: 4096 }),
            entry({ id: 'file-xlsx', name: 'sheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 8192 }),
            entry({ id: 'file-mp4', name: 'clip.mp4', mimeType: 'video/mp4', size: 16384 }),
            entry({ id: 'file-mp3', name: 'track.mp3', mimeType: 'audio/mpeg', size: 3072 }),
            entry({ id: 'file-zip', name: 'data.zip', mimeType: 'application/zip', size: 5120 }),
            entry({ id: 'file-py', name: 'app.py', mimeType: 'text/x-python', size: 512 }),
            entry({ id: 'file-xyz', name: 'mystery.xyz', mimeType: 'application/octet-stream', size: 256 }),
            entry({ id: 'folder-f', name: 'photos', kind: 'folder', size: 0, mimeType: 'inode/directory' }),
            entry({ id: 'file-old', name: 'old-notes.txt', trashedAt: '2026-11-10T10:00:00.000Z' }),
        ];
        for (const r of rows) store.set(r.id, r);
    };
    const all = () => [...store.values()];
    const index = {
        list: async (parentId: string | null) => {
            calls.list += 1;
            return all().filter((e) => e.parentId === parentId && !e.trashedAt);
        },
        listAll: async () => {
            calls.listAll += 1;
            return all().filter((e) => !e.trashedAt);
        },
        listTrash: async () => all().filter((e) => !!e.trashedAt),
        path: async () => [],
        totals: async (): Promise<IndexTotals> => ({
            files: all().filter((e) => e.kind === 'file' && !e.trashedAt).length,
            folders: 0,
            bytes: 2048,
            trashedBytes: 1024,
            uploading: 0,
        }),
        trash: async (id: string) => {
            calls.trash.push(id);
            const at = new Date().toISOString();
            const walk = (nid: string): void => {
                const e = store.get(nid);
                if (!e || e.trashedAt !== null) return;
                store.set(nid, { ...e, trashedAt: at });
                for (const c of all().filter((x) => x.parentId === nid)) walk(c.id);
            };
            walk(id);
            emit();
        },
        restore: async (id: string) => {
            calls.restore.push(id);
            const e = store.get(id);
            if (!e || e.trashedAt === null) return;
            const at = e.trashedAt;
            const walk = (nid: string): void => {
                const cur = store.get(nid);
                if (!cur || cur.trashedAt !== at) return;
                store.set(nid, { ...cur, trashedAt: null });
                for (const c of all().filter((x) => x.parentId === nid)) walk(c.id);
            };
            walk(id);
            emit();
        },
        purge: async (id: string) => {
            calls.purge.push(id);
            const walk = (nid: string): void => {
                for (const c of all().filter((x) => x.parentId === nid)) walk(c.id);
                store.delete(nid);
            };
            walk(id);
            emit();
        },
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        flushNow: async () => {
            calls.flushNow.push(Date.now());
        },
        move: async () => {},
        rename: async () => {},
        createFolder: async () => 'folder-1',
        listShares: async () => [],
        putShare: async () => {},
        requestPurge: async (ids: readonly string[]) => {
            calls.requestPurge.push([...ids]);
            return Date.now() + 10000;
        },
        listPendingPurges: async () => [],
        cancelPendingPurge: async () => {},
        executePurge: async (ids: readonly string[]) => {
            calls.executePurge.push([...ids]);
            for (const id of ids) {
                const e = store.get(id);
                if (e) await index.purge(id);
            }
        },
        resumePendingPurges: async () => {},
        open: async () => {},
    };
    const status: TelegramIndexStatus = {
        connected: true,
        pending: 0,
        route: 'oplog',
        unverifiable: 0,
        error: null,
        snapshotPresent: true,
        lastSyncAt: '2026-11-27T10:00:00.000Z',
        arrivedFromChannel: 0,
        syncing: false,
        lines: [],
    };
    return { store, calls, entry, seed, index, status };
});

vi.mock('@/index/index', () => ({
    getFileIndex: async () => fake.index,
    indexStatus: () => fake.status,
    resyncIndexFromChannel: async () => {},
}));

import FilesPage from '@/pages/FilesPage';
import { ThemeProvider } from '@/components/ThemeProvider';

function mount(): { container: HTMLDivElement; root: Root; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(
            createElement(ThemeProvider, {
                defaultTheme: 'light',
                storageKey: 'hcloud-theme-test',
                children: createElement(FilesPage),
            }),
        );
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

async function flush(ms = 0): Promise<void> {
    await act(async () => {
        await new Promise((r) => setTimeout(r, ms));
    });
}

function clickButton(container: HTMLDivElement, text: string): HTMLButtonElement {
    const btn = [...container.querySelectorAll('button')].find((b) =>
        b.textContent?.includes(text),
    ) as HTMLButtonElement | undefined;
    expect(btn, `button containing "${text}" must render`).toBeDefined();
    act(() => {
        btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    return btn!;
}

/** The undo bar (role=status) and the live countdown number inside it. */
function undoBar(container: HTMLDivElement): { bar: Element | null; seconds: string | null } {
    const bar = container.querySelector('[role="status"].notice');
    const seconds = bar?.querySelector('.hc-undo-count')?.textContent ?? null;
    return { bar, seconds };
}

async function trashFileViaMenu(container: HTMLDivElement, fileName: string): Promise<void> {
    const trigger = container.querySelector(
        `button[aria-label="More actions for ${fileName}"]`,
    ) as HTMLButtonElement | null;
    expect(trigger, `⋯ trigger for ${fileName} must render`).not.toBeNull();
    act(() => {
        trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const trashItem = document.body.querySelector(
        `button[aria-label="Move ${fileName} to Trash"]`,
    ) as HTMLButtonElement | null;
    expect(trashItem, 'Move to Trash item must render').not.toBeNull();
    act(() => {
        trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog, 'confirm dialog must open').not.toBeNull();
    const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
    expect(confirm, 'dialog confirm button must render').not.toBeNull();
    await act(async () => {
        confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
    });
}

describe('Batch 4I Track B — app chrome', () => {
    beforeEach(() => {
        fake.seed();
        fake.status.snapshotPresent = true;
        fake.status.route = 'oplog';
        window.history.replaceState(null, '', '/app/files');
        window.localStorage.clear();
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    describe('amber "no snapshot" banner (#4)', () => {
        it('does not show when a snapshot is present', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                expect(container.textContent).not.toContain('on this device only');
            } finally {
                cleanup();
            }
        });

        it('does not show when the tree is oplog-backed even without a snapshot', async () => {
            // The audited session had 36 changes synced from the channel and
            // still saw this banner: the oplog makes the tree durable, so a
            // missing snapshot DOCUMENT is not a data-loss risk.
            fake.status.snapshotPresent = false;
            fake.status.route = 'oplog';
            const { container, cleanup } = mount();
            try {
                await flush(50);
                expect(container.textContent).not.toContain('on this device only');
            } finally {
                cleanup();
            }
        });

        it('shows only when the tree really is local-only, and dismisses for good', async () => {
            fake.status.snapshotPresent = false;
            fake.status.route = 'local-only';
            const { container, cleanup } = mount();
            try {
                await flush(50);
                expect(container.textContent).toContain('on this device only');
                const dismiss = container.querySelector(
                    'button[aria-label="Dismiss this warning"]',
                ) as HTMLButtonElement | null;
                expect(dismiss, 'banner must have a dismiss button').not.toBeNull();
                act(() => {
                    dismiss!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                });
                expect(container.textContent).not.toContain('on this device only');
                expect(window.localStorage.getItem('hcloud-dismissed-no-snapshot-v1')).toBe('1');
            } finally {
                cleanup();
            }
            // A reload honours the dismiss.
            const second = mount();
            try {
                await flush(50);
                expect(second.container.textContent).not.toContain('on this device only');
            } finally {
                second.cleanup();
            }
        });
    });

    describe('undo countdown (#7)', () => {
        it('the trash undo bar shows a live 7-second countdown that ticks down', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                await trashFileViaMenu(container, 'report.txt');
                await flush(300);
                const first = undoBar(container);
                expect(first.bar?.textContent).toContain('moved to Trash');
                expect(first.seconds, 'countdown must render').toMatch(/^[0-9]+s$/);
                expect(Number.parseInt(first.seconds!, 10)).toBeLessThanOrEqual(7);
                await flush(2000);
                const later = undoBar(container);
                expect(later.seconds, 'countdown must tick down').not.toBeNull();
                expect(Number.parseInt(later.seconds!, 10)).toBeLessThan(
                    Number.parseInt(first.seconds!, 10),
                );
                // Clean up the op so its timer cannot leak into other tests.
                clickButton(container, 'Undo');
                await flush(100);
                expect(undoBar(container).bar).toBeNull();
            } finally {
                cleanup();
            }
        }, 20000);

        it('the purge undo bar counts down from 10 seconds', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                clickButton(container, 'Trash');
                await flush(50);
                expect(container.textContent).toContain('old-notes.txt');
                const purgeBtn = [...container.querySelectorAll('button')].find((b) =>
                    b.textContent?.includes('Delete forever'),
                ) as HTMLButtonElement | undefined;
                expect(purgeBtn, 'Delete forever button must render').toBeDefined();
                act(() => {
                    purgeBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                });
                const purgeDialog = [...document.body.querySelectorAll('h2')].find((h) =>
                    h.textContent?.includes('Delete'),
                );
                expect(purgeDialog, 'purge confirm dialog must open').toBeDefined();
                const dialogRoot = purgeDialog!.closest('div') as HTMLElement | null;
                const confirm = dialogRoot?.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
                expect(confirm, 'purge confirm button must render').toBeDefined();
                await act(async () => {
                    confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    await new Promise((r) => setTimeout(r, 50));
                });
                await flush(300);
                const { bar, seconds } = undoBar(container);
                expect(bar?.textContent).toContain('Deleting');
                expect(seconds, 'purge countdown must render').toMatch(/^[0-9]+s$/);
                expect(Number.parseInt(seconds!, 10)).toBeLessThanOrEqual(10);
                clickButton(container, 'Undo');
                await flush(100);
                expect(undoBar(container).bar).toBeNull();
            } finally {
                cleanup();
            }
        }, 20000);
    });

    describe('footer hints (#8)', () => {
        it('renders each hint as its own item with a separator between hints', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                const help = container.querySelector('.hc-help');
                expect(help, 'footer hint line must render').not.toBeNull();
                expect(help!.querySelectorAll('.hc-help-item').length).toBe(6);
                expect(help!.querySelectorAll('.hc-help-sep').length).toBe(5);
                expect(help!.textContent).toContain('Click to select');
                expect(help!.textContent).toContain('double-click to open');
            } finally {
                cleanup();
            }
        });
    });

    describe('Kind column and folder Size (#9)', () => {
        it('shows real kinds and "—" for a folder size', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                const rows = [...container.querySelectorAll('.hc-file-row')];
                const kinds = new Set(
                    rows.map((r) => r.querySelector('.hc-row-kind')?.textContent ?? ''),
                );
                for (const label of ['Text', 'Image', 'PDF', 'Spreadsheet', 'Video', 'Audio', 'Archive', 'Code', 'File', 'Folder']) {
                    expect(kinds, `Kind column must contain ${label}`).toContain(label);
                }
                expect(kinds).not.toContain('Folder'.repeat(2));
                const folderRow = rows.find((r) => r.textContent?.includes('photos'));
                expect(folderRow, 'folder row must render').toBeDefined();
                expect(folderRow!.querySelector('.hc-row-size')?.textContent).toBe('—');
                expect(folderRow!.querySelector('.hc-row-kind')?.textContent).toBe('Folder');
                const pdfRow = rows.find((r) => r.textContent?.includes('deck.pdf'));
                expect(pdfRow!.querySelector('.hc-row-kind')?.textContent).toBe('PDF');
                expect(pdfRow!.querySelector('.hc-row-size')?.textContent).toContain('KB');
            } finally {
                cleanup();
            }
        });
    });

    describe('Starred / Shared empty states (#17)', () => {
        it('Starred explains that starring lives in the ⋯ menu', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                const starredBtn = [...container.querySelectorAll('.hc-nav-btn')].find((b) =>
                    b.textContent?.includes('Starred'),
                ) as HTMLButtonElement | undefined;
                expect(starredBtn, 'Starred nav must render').toBeDefined();
                act(() => {
                    starredBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                });
                await flush(50);
                const detail = container.querySelector('.hc-empty-detail')?.textContent ?? '';
                expect(detail).toContain('⋯ menu');
                expect(detail).toContain('Star');
            } finally {
                cleanup();
            }
        });

        it('Shared explains how to share and does not promise sharing from others', async () => {
            const { container, cleanup } = mount();
            try {
                await flush(50);
                const sharedBtn = [...container.querySelectorAll('.hc-nav-btn')].find((b) =>
                    b.textContent?.includes('Shared'),
                ) as HTMLButtonElement | undefined;
                expect(sharedBtn, 'Shared nav must render').toBeDefined();
                act(() => {
                    sharedBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                });
                await flush(50);
                const detail = container.querySelector('.hc-empty-detail')?.textContent ?? '';
                expect(detail).toContain('⋯ menu');
                expect(detail).toContain('Share');
                expect(detail).toContain('expires or is revoked');
                expect(detail).not.toMatch(/shared with you/i);
            } finally {
                cleanup();
            }
        });
    });

    describe('CSS rules jsdom cannot lay out (#6, #16, #19)', () => {
        const css = readFileSync('src/index.css', 'utf8');
        const fileMenu = readFileSync('src/components/FileMenu.tsx', 'utf8');

        it('the ⋯ menu is wide enough to read a long file name (#6)', () => {
            expect(fileMenu).toContain('MENU_WIDTH_PX = 320');
            expect(css).toMatch(/\.hc-file-menu-panel \{[^}]*width: min\(320px/s);
        });

        it('menu labels wrap to a second line instead of one truncated line (#6)', () => {
            expect(css).toMatch(/\.hc-file-menu-label \{[^}]*white-space: normal/s);
            expect(css).toMatch(/\.hc-file-menu-label \{[^}]*overflow-wrap: break-word/s);
        });

        it('grid names break on word boundaries, not mid-word (#16)', () => {
            const gridName = css.match(/\.hc-app\[data-view="grid"\] \.hc-file-name \{[^}]*\}/s);
            expect(gridName, 'grid file-name rule must exist').not.toBeNull();
            expect(gridName![0]).toContain('overflow-wrap: break-word');
            expect(gridName![0]).not.toContain('overflow-wrap: anywhere');
        });

        it('grid content has bottom room so the last row scrolls clear of fixed chrome (#16)', () => {
            expect(css).toMatch(/\.hc-app\[data-view="grid"\] \.hc-content \{[^}]*padding-bottom: 96px/s);
        });

        it('the active sort header is plain text on the header row, not a white pill (#16)', () => {
            const hover = css.match(/\.hc-sort:hover \{[^}]*\}/s);
            expect(hover, 'sort hover rule must exist').not.toBeNull();
            expect(hover![0]).not.toContain('var(--hc-surface)');
        });

        it('compact rows really reach 44px: the tile shrinks with the row (#19)', () => {
            expect(css).toMatch(
                /\.hc-app\[data-density="compact"\] \.hc-file-tile \{[^}]*width: 32px; height: 32px/s,
            );
        });
    });
});
