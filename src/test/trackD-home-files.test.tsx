/**
 * Track D — Home / My Files fixes from the user's real Windows screenshots
 * (29 Nov 2026, portable sync build).
 *
 * The screenshots showed three disagreements with the live app:
 *
 *   1. FILE COUNTS DISAGREE. Home / My Files header: "3 folders · 16 files ·
 *      13.2 GB stored · 5 uploads unfinished". Sidebar Storage card: "24 files".
 *      Account header: "24 files · 13.2 GB stored". The header counted only the
 *      current folder's DIRECT children (selectView's summary); the sidebar and
 *      Account counted every untrashed file in the whole account
 *      (FileIndex.totals()). 16 was the root's files; 24 was all files
 *      including the 8 inside folders. Neither number was wrong — they counted
 *      different things and nothing said so.
 *   2. UNFINISHED UPLOADS WITH NO ACTION. The header said "5 uploads
 *      unfinished" and the interrupted cards said "interrupted — 0 of 1 pieces
 *      already stored (0 B)" with no way to act. Resume existed only inside
 *      the card's ⋯ menu; Discard (Move to Trash) likewise.
 *   3. TYPE TILES were flat loud red/grey blocks (covered by the pinned
 *      tokens in designTokens.test.ts, re-pinned there).
 *
 * Mounts the REAL FilesPage in jsdom behind a fake in-memory index (same
 * harness shape as batch4i-chrome.test.tsx) with a tree that reproduces the
 * screenshot's shape at small scale: 3 folders + 3 files at the root, 8 more
 * files inside the folders — so the root listing says "3 files" while the
 * account totals say "11 files".
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { IndexEntry, IndexTotals, TelegramIndexStatus } from '@/index/index';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';
import { folderScopedSummary } from '@/pages/filesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => {
    const store = new Map<string, IndexEntry>();
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const l of [...listeners]) l();
    };
    const calls = {
        trash: [] as string[],
        list: 0,
        listAll: 0,
    };
    const entry = (over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry => ({
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'text/plain',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-29T10:00:00.000Z',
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
        calls.list = 0;
        calls.listAll = 0;
        // The interrupted upload from the screenshot: 21.5 KB, 1 protocol
        // part, none of it acknowledged yet — "0 of 1 pieces already stored".
        const interruptedManifest: FileManifest = beginManifest({
            id: 'm-dankstory',
            name: 'dankstory-20250421-0001.jpg',
            mimeType: 'image/jpeg',
            size: 22016,
            sourceLastModified: 0,
            chatId: '-1001',
        });
        const rows: IndexEntry[] = [
            entry({ id: 'f-college', name: 'college', kind: 'folder', size: 0, mimeType: 'inode/directory', durableBytes: 0, contentRoot: '' }),
            entry({ id: 'f-idm', name: 'Internet Download Manager 6.42 Build 35 Multilingual', kind: 'folder', size: 0, mimeType: 'inode/directory', durableBytes: 0, contentRoot: '' }),
            entry({ id: 'f-intern', name: 'Internship', kind: 'folder', size: 0, mimeType: 'inode/directory', durableBytes: 0, contentRoot: '' }),
            entry({ id: 'root-a', name: 'Readme.txt', size: 1300 }),
            entry({ id: 'root-b', name: 'College ID Card.pdf', mimeType: 'application/pdf', size: 455000 }),
            entry({
                id: 'dankstory',
                name: 'dankstory-20250421-0001.jpg',
                mimeType: 'image/jpeg',
                size: 22016,
                status: 'uploading',
                durableBytes: 0,
                manifest: interruptedManifest,
            }),
            // 8 files inside the folders — invisible to the root listing,
            // counted by totals(). This is the 16-vs-24 gap at small scale.
            entry({ id: 'in-1', name: 'notes-1.txt', parentId: 'f-college' }),
            entry({ id: 'in-2', name: 'notes-2.txt', parentId: 'f-college' }),
            entry({ id: 'in-3', name: 'notes-3.txt', parentId: 'f-college' }),
            entry({ id: 'in-4', name: 'setup.exe', parentId: 'f-idm', mimeType: 'application/octet-stream', size: 2048 }),
            entry({ id: 'in-5', name: 'setup-2.exe', parentId: 'f-idm', mimeType: 'application/octet-stream', size: 2048 }),
            entry({ id: 'in-6', name: 'cert.pdf', parentId: 'f-intern', mimeType: 'application/pdf', size: 4096 }),
            entry({ id: 'in-7', name: 'cert-2.pdf', parentId: 'f-intern', mimeType: 'application/pdf', size: 4096 }),
            entry({ id: 'in-8', name: 'cert-3.pdf', parentId: 'f-intern', mimeType: 'application/pdf', size: 4096 }),
        ];
        for (const r of rows) store.set(r.id, r);
    };
    const all = () => [...store.values()];
    const untrashed = () => all().filter((e) => !e.trashedAt);
    const index = {
        list: async (parentId: string | null) => {
            calls.list += 1;
            return all().filter((e) => e.parentId === parentId && !e.trashedAt);
        },
        listAll: async () => {
            calls.listAll += 1;
            return untrashed();
        },
        listTrash: async () => all().filter((e) => !!e.trashedAt),
        path: async (id: string | null) => (id === null ? [] : all().filter((e) => e.id === id)),
        // Mirrors LocalFileIndex.totals(): every untrashed file in the whole
        // account, folders included recursively — NOT the current folder.
        totals: async (): Promise<IndexTotals> => ({
            files: untrashed().filter((e) => e.kind === 'file').length,
            folders: untrashed().filter((e) => e.kind === 'folder').length,
            bytes: 14123456789,
            trashedBytes: 0,
            uploading: untrashed().filter((e) => e.kind === 'file' && e.status !== 'complete').length,
            trashedFiles: 0,
            trashedFolders: 0,
        }),
        trash: async (id: string) => {
            calls.trash.push(id);
            const e = store.get(id);
            if (e) store.set(id, { ...e, trashedAt: new Date().toISOString() });
            emit();
        },
        restore: async () => {},
        purge: async () => {},
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        flushNow: async () => {},
        move: async () => {},
        rename: async () => {},
        createFolder: async () => 'folder-1',
        listShares: async () => [],
        putShare: async () => {},
        requestPurge: async () => Date.now() + 10000,
        listPendingPurges: async () => [],
        cancelPendingPurge: async () => {},
        executePurge: async () => {},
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
        lastSyncAt: '2026-11-29T10:00:00.000Z',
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

function pageMeta(container: HTMLDivElement): string {
    return container.querySelector('.hc-page-meta')?.textContent ?? '';
}

function clickButton(el: HTMLElement): void {
    act(() => {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
}

/**
 * v1.2.2 (issue 8): unfinished uploads live in a collapsible section above
 * the main list, collapsed by default — expand it to reach the cards.
 */
function expandUnfinished(container: HTMLDivElement): void {
    const head = container.querySelector('.hc-unfinished-head') as HTMLButtonElement | null;
    expect(head, 'the Unfinished uploads section must render above the list').not.toBeNull();
    clickButton(head!);
}

describe('Track D — header counts agree with the sidebar (screenshot #1)', () => {
    beforeEach(() => {
        fake.seed();
        window.localStorage.clear();
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('Home header counts the whole account, like the sidebar Storage card', async () => {
        window.history.replaceState(null, '', '/app/files');
        const { container, cleanup } = mount();
        try {
            await flush(50);
            // The root listing holds 3 folders + 3 files; the account holds
            // 3 folders + 11 files. Before the fix the header read the
            // listing ("3 folders · 3 files") while the sidebar read the
            // account ("11 files").
            expect(pageMeta(container)).toContain('11 files');
            expect(pageMeta(container)).toContain('3 folders');
            expect(pageMeta(container)).not.toContain('3 files');
            expect(pageMeta(container)).toContain('1 upload unfinished');
            const sidebarCount = container.querySelector('.hc-storage-count')?.textContent ?? '';
            expect(sidebarCount).toContain('11 files');
        } finally {
            cleanup();
        }
    });

    it('My Files at the root counts the whole account too', async () => {
        window.history.replaceState(null, '', '/app/files/files');
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expect(pageMeta(container)).toContain('11 files');
            expect(pageMeta(container)).toContain('3 folders');
            expect(pageMeta(container)).not.toContain('3 files');
        } finally {
            cleanup();
        }
    });

    it('inside a folder the header says the counts are that folder’s', async () => {
        window.history.replaceState(null, '', '/app/files/files/f-college');
        const { container, cleanup } = mount();
        try {
            await flush(50);
            // f-college holds 3 files, no folders — and the header must not
            // let that read as the account total.
            expect(pageMeta(container)).toContain('0 folders · 3 files in this folder');
            expect(pageMeta(container)).not.toContain('11 files');
        } finally {
            cleanup();
        }
    });
});

describe('folderScopedSummary: a folder’s counts are labelled as the folder’s', () => {
    it('appends "in this folder" to a plain folder summary', () => {
        expect(folderScopedSummary('0 folders · 3 files', '')).toBe('0 folders · 3 files in this folder');
    });

    it('leaves a search summary alone — the query already scopes it', () => {
        expect(folderScopedSummary('2 of 11 match "cert"', 'cert')).toBe('2 of 11 match "cert"');
    });
});

describe('Track D — an interrupted upload has a visible action (screenshot #2)', () => {
    beforeEach(() => {
        fake.seed();
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('the interrupted card shows Resume and Discard next to the interrupted note', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            // v1.2.2 (issue 8): the interrupted card lives in the
            // collapsible Unfinished uploads section above the main list,
            // not in the list itself — expand it first.
            expandUnfinished(container);
            expect(container.textContent).toContain('interrupted');
            const resume = container.querySelector(
                'button[aria-label="Resume upload of dankstory-20250421-0001.jpg"]',
            ) as HTMLButtonElement | null;
            expect(resume, 'a visible Resume button must sit on the interrupted card').not.toBeNull();
            const discard = container.querySelector(
                'button[aria-label="Discard interrupted upload of dankstory-20250421-0001.jpg"]',
            ) as HTMLButtonElement | null;
            expect(discard, 'a visible Discard button must sit on the interrupted card').not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('Resume opens the file picker that the existing resume flow uses', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expandUnfinished(container);
            const clicked: HTMLInputElement[] = [];
            const origClick = HTMLInputElement.prototype.click;
            HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
                clicked.push(this);
            };
            try {
                const resume = container.querySelector(
                    'button[aria-label="Resume upload of dankstory-20250421-0001.jpg"]',
                ) as HTMLButtonElement;
                clickButton(resume);
            } finally {
                HTMLInputElement.prototype.click = origClick;
            }
            // askToResume clicks the hidden resume picker — the same input
            // the ⋯ menu's Resume item already used.
            expect(clicked.length).toBe(1);
            expect(clicked[0]!.type).toBe('file');
        } finally {
            cleanup();
        }
    });

    it('Discard opens the existing trash confirm, and confirming trashes the entry', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expandUnfinished(container);
            const discard = container.querySelector(
                'button[aria-label="Discard interrupted upload of dankstory-20250421-0001.jpg"]',
            ) as HTMLButtonElement;
            clickButton(discard);
            const dialog = document.body.querySelector('[role="alertdialog"]');
            expect(dialog, 'Discard must open the trash confirm dialog').not.toBeNull();
            const confirm = dialog!.querySelector('.hc-btn-danger') as HTMLButtonElement | null;
            expect(confirm, 'dialog confirm button must render').not.toBeNull();
            await act(async () => {
                confirm!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 50));
            });
            expect(fake.calls.trash).toContain('dankstory');
            // The row plays its 300 ms vanish animation first, then hides.
            await flush(400);
            // The row is hidden at once (optimistic hide); the name still
            // appears in the undo bar — "dankstory-… moved to Trash" — so the
            // assertion is on the row, not on raw text.
            expect(
                container.querySelector(
                    'button[aria-label="More actions for dankstory-20250421-0001.jpg"]',
                ),
            ).toBeNull();
            expect(
                container.querySelector(
                    'button[aria-label="Resume upload of dankstory-20250421-0001.jpg"]',
                ),
            ).toBeNull();
            expect(container.textContent).toContain('moved to Trash');
            // Clean up the pending op so its timer cannot leak into other tests.
            const undo = [...container.querySelectorAll('button')].find((b) =>
                b.textContent?.includes('Undo'),
            ) as HTMLButtonElement | undefined;
            if (undo) {
                clickButton(undo);
                await flush(50);
            }
        } finally {
            cleanup();
        }
    });

    it('a complete file has no Resume or Discard button', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(50);
            expect(
                container.querySelector('button[aria-label="Resume upload of Readme.txt"]'),
            ).toBeNull();
            expect(
                container.querySelector('button[aria-label="Discard interrupted upload of Readme.txt"]'),
            ).toBeNull();
        } finally {
            cleanup();
        }
    });
});
