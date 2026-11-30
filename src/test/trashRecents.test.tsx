/**
 * Batch 4G — trash/delete that LOOKS dead (regression, 2026-11-28).
 *
 * The click path was never broken: the ⋯ menu opens, the confirm dialogs
 * open, the funnel runs, the mirror is updated and Trash really receives
 * the file. What was broken was the RENDER after the op: Home's Recents
 * grid (and Starred/Shared) draw from `allEntries`, which `load()` never
 * refreshed after a mutation — only a navView/showTrash/cmdkOpen change
 * re-read it — and `recentEntries` did not even exclude trashed entries.
 * So a trashed file stayed visible on Home with "Move to Trash" still
 * offered, and a purged file stayed visible there too: every click looked
 * like it did nothing, although the op had run.
 *
 * These tests mount the REAL FilesPage in jsdom behind a fake in-memory
 * index and click through the exact UI flow the user performs.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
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
        const a = entry({ id: 'file-a', name: 'report.txt' });
        const old = entry({
            id: 'file-old',
            name: 'old-notes.txt',
            trashedAt: '2026-11-10T10:00:00.000Z',
        });
        const folder = entry({
            id: 'folder-f',
            name: 'photos',
            kind: 'folder',
            size: 0,
            mimeType: 'inode/directory',
        });
        const child = entry({ id: 'file-c', name: 'pic.jpg', parentId: 'folder-f' });
        store.set(a.id, a);
        store.set(old.id, old);
        store.set(folder.id, folder);
        store.set(child.id, child);
    };
    const all = () => [...store.values()];
    const index = {
        list: async (parentId: string | null) => {
            calls.list += 1;
            return all().filter((e) => e.parentId === parentId && !e.trashedAt);
        },
        // Mirrors the real LocalFileIndex.listAll: trashed entries are NOT returned.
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
            // Mirrors the real LocalFileIndex.trash: recursive, one shared
            // trashedAt for the whole subtree, no-op when already trashed.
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

function recentsText(container: HTMLDivElement): string {
    const el = container.querySelector('.hc-recents-grid, .hc-recents');
    return el?.textContent ?? '';
}

function clickTrashTab(container: HTMLDivElement): void {
    const trashBtn = [...container.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Trash'),
    ) as HTMLButtonElement | undefined;
    expect(trashBtn, 'Trash button must render').toBeDefined();
    act(() => {
        trashBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
}

describe('trash/delete that looks dead — Batch 4G', () => {
    beforeEach(() => {
        fake.seed();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('mounts and lists the file, including in Recents', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expect(container.textContent).toContain('report.txt');
            expect(recentsText(container)).toContain('report.txt');
        } finally {
            cleanup();
        }
    });

    it('clicking Move to Trash in the ⋯ menu opens the confirm dialog', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            expect(trigger, '⋯ trigger must render').not.toBeNull();
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const menu = document.body.querySelector('[role="menu"]');
            expect(menu, 'menu must open').not.toBeNull();
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            expect(trashItem, 'Move to Trash item must render').not.toBeNull();
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            expect(dialog, 'confirm dialog must open after clicking Move to Trash').not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('trashing a file removes it from Recents AND puts it in Trash', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expect(recentsText(container)).toContain('report.txt');
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            expect(dialog).not.toBeNull();
            const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
            expect(confirm, 'dialog confirm button must render').not.toBeNull();
            await act(async () => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 50));
            });
            expect(fake.calls.trash).toContain('file-a');
            expect(container.textContent).toContain('moved to Trash');
            // The 7 s undo window must elapse, then the list reloads.
            await flush(7500);
            // The file is gone from Home — including Recents, the surface
            // the user actually clicked on. Before the fix it stayed there
            // forever (stale allEntries), so the click looked dead.
            expect(recentsText(container)).not.toContain('report.txt');
            expect(
                container.querySelector('button[aria-label="More actions for report.txt"]'),
            ).toBeNull();
            // ...and it really is in Trash.
            clickTrashTab(container);
            await flush(50);
            expect(container.querySelector('.hc-trash-list')?.textContent).toContain('report.txt');
        } finally {
            cleanup();
        }
    }, 20000);

    it('deleting forever removes the file from Trash and from Home Recents', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            clickTrashTab(container);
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
            const confirm = dialogRoot?.querySelector('.hc-btn-danger') as
                | HTMLButtonElement
                | null
                | undefined;
            expect(confirm, 'purge confirm button must render').toBeDefined();
            await act(async () => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 50));
            });
            expect(fake.calls.requestPurge).toEqual([['file-old']]);
            expect(container.textContent).toContain('Deleting');
            await flush(11000);
            expect(fake.calls.executePurge).toEqual([['file-old']]);
            expect(container.querySelector('.hc-trash-list')?.textContent ?? '').not.toContain(
                'old-notes.txt',
            );
            // Back Home: the purged file must not haunt Recents either.
            clickTrashTab(container);
            await flush(50);
            expect(recentsText(container)).not.toContain('old-notes.txt');
        } finally {
            cleanup();
        }
    }, 25000);

    it('real browser event order (mousedown then click) still opens the dialog', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                trigger!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const menu = document.body.querySelector('[role="menu"]');
            expect(menu, 'menu must open on real event order').not.toBeNull();
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                trashItem!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            expect(dialog, 'dialog must open on real event order').not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('confirming trash vanishes the file from every view IMMEDIATELY (Batch 4H — his spec)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            expect(dialog).not.toBeNull();
            const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
            act(() => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            // The vanish animation starts at once.
            expect(
                document.body.querySelector('.hc-vanishing'),
                'row must start its vanish animation on confirm',
            ).not.toBeNull();
            // And within the animation the file is gone from every view — no
            // waiting for the 7 s undo window to elapse.
            await flush(400);
            expect(recentsText(container)).not.toContain('report.txt');
            expect(
                container.querySelector('button[aria-label="More actions for report.txt"]'),
            ).toBeNull();
        } finally {
            cleanup();
        }
    });

    it('confirming delete forever vanishes the file from Trash IMMEDIATELY (Batch 4H)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            clickTrashTab(container);
            await flush(50);
            const purgeBtn = [...container.querySelectorAll('button')].find((b) =>
                b.textContent?.includes('Delete forever'),
            ) as HTMLButtonElement | undefined;
            act(() => {
                purgeBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const purgeDialog = [...document.body.querySelectorAll('h2')].find((h) =>
                h.textContent?.includes('Delete'),
            );
            expect(purgeDialog, 'purge confirm dialog must open').toBeDefined();
            const dialogRoot = purgeDialog!.closest('div') as HTMLElement | null;
            const confirm = dialogRoot?.querySelector('.hc-btn-danger') as
                | HTMLButtonElement
                | null
                | undefined;
            await act(async () => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 50));
            });
            expect(
                document.body.querySelector('.hc-vanishing'),
                'trash row must start its vanish animation on confirm',
            ).not.toBeNull();
            await flush(400);
            expect(container.querySelector('.hc-trash-list')?.textContent ?? '').not.toContain(
                'old-notes.txt',
            );
        } finally {
            cleanup();
        }
    }, 25000);

    it('trash confirm posts the op to Telegram immediately, no 1.5 s batching delay (Batch 4H)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
            await act(async () => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 50));
            });
            expect(
                fake.calls.flushNow.length,
                'flushNow must run on confirm, not on a later timer',
            ).toBeGreaterThan(0);
        } finally {
            cleanup();
        }
    });

    it('trashing a folder vanishes folder and children immediately; restore brings both back (Batch 4H)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expect(container.textContent).toContain('photos');
            const trigger = container.querySelector(
                'button[aria-label="More actions for photos"]',
            ) as HTMLButtonElement | null;
            expect(trigger, '⋯ trigger for the folder must render').not.toBeNull();
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const trashItem = document.body.querySelector(
                'button[aria-label="Move photos to Trash"]',
            ) as HTMLButtonElement | null;
            expect(trashItem, 'Move folder to Trash item must render').not.toBeNull();
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            expect(dialog, 'folder trash confirm dialog must open').not.toBeNull();
            const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
            act(() => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(400);
            // The folder row is gone (the undo bar legitimately still names
            // it — assert on the row, not on the whole page text).
            expect(
                container.querySelector('button[aria-label="More actions for photos"]'),
            ).toBeNull();
            expect(container.textContent).toContain('moved to Trash');
            clickTrashTab(container);
            await flush(50);
            const trashText = container.querySelector('.hc-trash-list')?.textContent ?? '';
            expect(trashText).toContain('photos');
            expect(trashText).toContain('pic.jpg');
            // Restore the folder: both the folder and the child come back.
            const row = [...container.querySelectorAll('.hc-trash-row')].find((li) =>
                li.textContent?.includes('photos'),
            ) as HTMLElement | undefined;
            expect(row, 'trashed folder row must render').toBeDefined();
            const restoreBtn = row!.querySelector('button') as HTMLButtonElement | null;
            await act(async () => {
                restoreBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 50));
            });
            await flush(7500);
            expect(fake.store.get('folder-f')?.trashedAt).toBeNull();
            expect(fake.store.get('file-c')?.trashedAt).toBeNull();
        } finally {
            cleanup();
        }
    }, 25000);

    it('after trash confirm, a reload keeps the file in Trash, never back in the list (Batch 4H)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const dialog = document.body.querySelector('[role="alertdialog"]');
            const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
            act(() => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(400);
        } finally {
            cleanup();
        }
        // Reload: same device, same mirror — remount the page.
        const second = mount();
        try {
            await flush(50);
            expect(recentsText(second.container)).not.toContain('report.txt');
            expect(
                second.container.querySelector(
                    'button[aria-label="More actions for report.txt"]',
                ),
            ).toBeNull();
            clickTrashTab(second.container);
            await flush(50);
            expect(second.container.querySelector('.hc-trash-list')?.textContent).toContain(
                'report.txt',
            );
        } finally {
            second.cleanup();
        }
    });

    it('a scroll event while the ⋯ menu is open does not close it (Batch 4H)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
            act(() => {
                document.dispatchEvent(new Event('scroll', { bubbles: true }));
            });
            expect(
                document.body.querySelector('[role="menu"]'),
                'menu must survive a scroll event (focus scroll must not kill it)',
            ).not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('the confirm dialog is portalled to document.body (Batch 4H)', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            const trigger = container.querySelector(
                'button[aria-label="More actions for report.txt"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const trashItem = document.body.querySelector(
                'button[aria-label="Move report.txt to Trash"]',
            ) as HTMLButtonElement | null;
            act(() => {
                trashItem!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const backdrop = document.body.querySelector('.modal-backdrop');
            expect(backdrop, 'dialog backdrop must render').not.toBeNull();
            expect(
                backdrop!.parentElement,
                'dialog must be a direct child of body, not of the app shell',
            ).toBe(document.body);
        } finally {
            cleanup();
        }
    });
});
