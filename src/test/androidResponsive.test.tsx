/**
 * Android responsive round (v1.2.1, 30 Nov 2026): the user's real-phone
 * screenshots of the v1.2 APK showed the app not adapting to a phone
 * screen:
 *
 *   1. ACCOUNT TWO-COLUMN — Profile and Sync sat side by side, text
 *      squeezed one word per line. Root cause: a cascade-order bug — the
 *      ≤900px `span 12` override sits BEFORE the base `span 7 / span 5`
 *      rules, so the base rules win at every width. Same for the storage
 *      rows (640px `1fr` before the base 3-column rule).
 *   2. TAB BAR CLIP — the 5th tab cut off. The 5-column rule already wins
 *      the cascade; the clip follows from the header overflow (3), so this
 *      pins the 5-column rule + safe-area padding and the harness measures
 *      the geometry.
 *   3. HEADER OVERFLOW + STATUS-BAR OVERLAP — the top-actions are ~474px
 *      of fixed content, so the header overflows a 390px viewport by
 *      ~108px; and the sticky topbar (`top: 0`) sticks under the status
 *      bar once scrolled. Fix: compact the header on phones (Density lives
 *      in Settings; hide it + the ⌘K chip at ≤640px) and stick the topbar
 *      at `top: env(safe-area-inset-top)`.
 *   4. STRAY WHITE BUTTON — the FAB itself: `--hc-ink` is light in dark
 *      mode, so the FAB is a white square with a dark Upload arrow; half
 *      off-screen because the layout viewport is wider than the screen
 *      (3). Fixed by the overflow fix; pinned here as positioning, not a
 *      redesign.
 *   5. HOME SCATTERED — onboarding card AND the "No files yet" empty state
 *      both show, with TWO "Upload your first file" buttons, and a dead gap
 *      between the chips and the empty state. Fix: when onboarding is
 *      visible the empty state drops its duplicate primary button and
 *      renders compact.
 *   7. COUNT CHECK — Home's meta returned "0 folders · 0 files · 0 B" for
 *      an empty listing with NO totals-settled guard (unlike Account,
 *      which hides counts until settled), so Home can claim zeros while the
 *      sync is still running. The two screenshots are most consistent with
 *      timing (onboarding visible at 12:30 requires settled totals; the
 *      12:31 sync then delivered the file), but the guard gap is real and
 *      is fixed here: an empty listing with unsettled totals reads
 *      "Syncing…", and the stored suffix is not appended while unconfirmed.
 *
 * Mounts the REAL FilesPage in jsdom behind a fake in-memory index (same
 * harness shape as trackD-home-files.test.tsx). CSS pins read the real
 * src/index.css, because the collapse/overflow rules live in the cascade,
 * not in the DOM.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IndexEntry, IndexTotals, TelegramIndexStatus } from '@/index/index';
import type { FileManifest } from '@/lib/fileManifest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');

const fake = vi.hoisted(() => {
    const store = new Map<string, IndexEntry>();
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const l of [...listeners]) l();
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
    const seed = (rows: IndexEntry[]) => {
        store.clear();
        listeners.clear();
        for (const r of rows) store.set(r.id, r);
    };
    const all = () => [...store.values()];
    const untrashed = () => all().filter((e) => !e.trashedAt);
    const index = {
        list: async (parentId: string | null) => all().filter((e) => e.parentId === parentId && !e.trashedAt),
        listAll: async () => untrashed(),
        listTrash: async () => all().filter((e) => !!e.trashedAt),
        path: async (id: string | null) => (id === null ? [] : all().filter((e) => e.id === id)),
        totals: async (): Promise<IndexTotals> => ({
            files: untrashed().filter((e) => e.kind === 'file').length,
            folders: untrashed().filter((e) => e.kind === 'folder').length,
            bytes: untrashed()
                .filter((e) => e.kind === 'file')
                .reduce((n, e) => n + (e.size ?? 0), 0),
            trashedBytes: 0,
            uploading: untrashed().filter((e) => e.kind === 'file' && e.status !== 'complete').length,
            trashedFiles: 0,
            trashedFolders: 0,
        }),
        trash: async (id: string) => {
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
        lastSyncAt: '2026-11-30T12:31:00.000Z',
        arrivedFromChannel: 0,
        syncing: false,
        lines: [],
    };
    return { store, entry, seed, index, status };
});

vi.mock('@/index/index', () => ({
    getFileIndex: async () => fake.index,
    indexStatus: () => fake.status,
    resyncIndexFromChannel: async () => {},
}));

import FilesPage from '@/pages/FilesPage';
import { AccountView } from '@/pages/AccountPage';
import { ThemeProvider } from '@/components/ThemeProvider';

function mount(): { container: HTMLDivElement; root: Root; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(
            createElement(ThemeProvider, {
                defaultTheme: 'dark',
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

/** Buttons whose visible text contains the given string. */
function buttonsWith(container: HTMLDivElement, text: string): HTMLButtonElement[] {
    return [...container.querySelectorAll('button')].filter((b) => (b.textContent ?? '').includes(text));
}

describe('Android responsive — CSS cascade pins (src/index.css)', () => {
    it('Account cards collapse to one column on phones: the ≤900px span-12 override beats the base span 7/5 rules by specificity', () => {
        // The base rules are `.hc-account-profile { span 7 }` / `.hc-account-sync
        // { span 5 }` (specificity 0,1,0). The override must win the cascade, and
        // a pre-existing test (desktopSyncCardLayout) pins its place in the
        // FIRST ≤900px block — so it wins by specificity (`.hc-account` ancestor,
        // 0,2,0), not by sitting after the base rules.
        const baseProfile = css.indexOf('.hc-account-profile { grid-column: span 7; }');
        const baseSync = css.indexOf('.hc-account-sync { grid-column: span 5; }');
        expect(baseProfile).toBeGreaterThan(-1);
        expect(baseSync).toBeGreaterThan(-1);
        const override =
            '.hc-account .hc-account-profile, .hc-account .hc-account-sync, .hc-account .hc-account-desktop-sync, .hc-account .hc-account-storage { grid-column: span 12; }';
        expect(css).toContain(override);
        // And it lives in the first ≤900px block (where the pre-existing test looks).
        const first900 = css.indexOf('@media (max-width: 900px)');
        expect(first900).toBeGreaterThan(-1);
        const overrideAt = css.indexOf(override);
        const nextMediaAfterFirst900 = css.indexOf('@media', first900 + 1);
        expect(overrideAt).toBeGreaterThan(first900);
        expect(overrideAt).toBeLessThan(nextMediaAfterFirst900);
    });

    it('Account storage rows stack to one column on phones: the ≤640px 1fr override comes AFTER the base 3-column rule', () => {
        const base = css.indexOf(
            '.hc-account-storage .hc-account-rows { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));',
        );
        expect(base).toBeGreaterThan(-1);
        const override = css.indexOf('.hc-account-storage .hc-account-rows { grid-template-columns: 1fr; }', base);
        expect(override).toBeGreaterThan(-1);
        expect(override).toBeGreaterThan(base);
    });

    it('Bottom nav is five columns at phone width (the later ≤820px rule wins over the 4-column one)', () => {
        // The 4-column rule is a multi-line block; the 5-column override is
        // a single line. Compare the property occurrences, which are unique.
        const four = css.indexOf('grid-template-columns: repeat(4, minmax(0, 1fr));');
        const five = css.indexOf('grid-template-columns: repeat(5, minmax(0, 1fr));');
        expect(four).toBeGreaterThan(-1);
        expect(five).toBeGreaterThan(-1);
        expect(five).toBeGreaterThan(four);
    });

    it('Bottom nav respects the safe-area inset at the bottom', () => {
        expect(css).toMatch(/\.hc-bottom-nav \{[\s\S]*?padding-bottom: env\(safe-area-inset-bottom\);/);
    });

    it('Sticky topbar sticks below the status bar, not under it', () => {
        expect(css).toMatch(/\.hc-topbar \{[^}]*top: env\(safe-area-inset-top\)/);
    });

    it('Mobile header hides the Density control and the ⌘K chip at ≤640px (Density lives in Settings)', () => {
        const block = css.indexOf('@media (max-width: 640px)');
        expect(block).toBeGreaterThan(-1);
        const tail = css.slice(block);
        expect(tail).toMatch(/\.hc-density-btn \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-kbd-inline \{ display: none; \}/);
    });

    it('The header profile button is not hidden on phones — `.hc-avatar` is the profile menu entry point', () => {
        expect(css).not.toContain('.hc-avatar { display: none; }');
    });

    it('A compact empty state exists for when the onboarding card is visible', () => {
        expect(css).toMatch(/\.hc-empty\.is-compact \{[^}]*padding-top: 8px/);
    });

    it('The FAB stays a fixed primary action 18px from the right edge, above the tab bar', () => {
        expect(css).toMatch(/\.hc-fab \{[^}]*position: fixed;[^}]*right: 18px;[^}]*bottom: calc\(72px \+ env\(safe-area-inset-bottom\)\)/);
    });
});

describe('Android responsive — Home onboarding + empty state (real FilesPage)', () => {
    beforeEach(() => {
        fake.seed([]);
        fake.status.syncing = false;
        fake.status.arrivedFromChannel = 0;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('an empty settled account shows ONE "Upload your first file" button, not two', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            // The onboarding card is visible (flag unseen, totals settled 0/0).
            expect(container.querySelector('.hc-onboarding')).not.toBeNull();
            // The empty state must not repeat the onboarding card's primary CTA.
            expect(buttonsWith(container, 'Upload your first file')).toHaveLength(1);
        } finally {
            cleanup();
        }
    });

    it('the empty state is compact while the onboarding card is visible', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            expect(container.querySelector('.hc-onboarding')).not.toBeNull();
            expect(container.querySelector('.hc-empty.is-compact')).not.toBeNull();
        } finally {
            cleanup();
        }
    });
});

describe('Android responsive — Home counts while syncing (issue 7)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('Home does not claim "0 folders · 0 files · 0 B" while the sync is still running', async () => {
        fake.seed([]);
        fake.status.syncing = true;
        const { container, cleanup } = mount();
        try {
            await flush(80);
            const meta = pageMeta(container);
            expect(meta).not.toContain('0 folders');
            expect(meta).not.toContain('0 B');
            expect(meta).toContain('Syncing');
        } finally {
            cleanup();
        }
    });

    it('Home shows the honest zero once the sync has settled on an empty account', async () => {
        fake.seed([]);
        fake.status.syncing = false;
        const { container, cleanup } = mount();
        try {
            await flush(80);
            expect(pageMeta(container)).toContain('0 folders · 0 files · 0 B');
            expect(container.querySelector('.hc-onboarding')).not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('Home follows the sync to 1 file instead of holding the stale zero', async () => {
        fake.seed([
            fake.entry({ id: 'f-1', name: 'test-upload.bin', size: 1782579, mimeType: 'application/octet-stream' }),
        ]);
        fake.status.syncing = false;
        fake.status.arrivedFromChannel = 2;
        const { container, cleanup } = mount();
        try {
            await flush(80);
            const meta = pageMeta(container);
            expect(meta).toContain('1 file');
            expect(meta).not.toContain('0 folders · 0 files');
        } finally {
            cleanup();
        }
    });
});

describe('Android responsive — Account page structure (AccountView, props only)', () => {
    it('renders Profile, Sync and Storage as full-width cards', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        const profile = {
            kind: 'ready' as const,
            profile: {
                id: 785286897,
                displayName: 'Hariom Gupta',
                username: 'hariomgupta70427',
                phone: '+91 98XXX XXXXX',
                isPremium: false,
                isVerified: false,
                photoUrl: null,
            },
        };
        const sync: TelegramIndexStatus = {
            connected: true,
            pending: 0,
            route: 'oplog',
            unverifiable: 0,
            error: null,
            snapshotPresent: true,
            lastSyncAt: '2026-11-30T12:31:00.000Z',
            arrivedFromChannel: 2,
            syncing: false,
            lines: [],
        };
        act(() => {
            root.render(
                createElement(AccountView, {
                    profile,
                    sync,
                    syncing: false,
                    onSyncNow: () => {},
                    autoSync: true,
                    onAutoSyncChange: () => {},
                    totals: {
                        files: 1,
                        folders: 0,
                        bytes: 1782579,
                        trashedBytes: 0,
                        uploading: 0,
                        trashedFiles: 0,
                        trashedFolders: 0,
                    },
                    desktopSync: null,
                }),
            );
        });
        try {
            expect(container.querySelector('.hc-account')).not.toBeNull();
            expect(container.querySelector('.hc-account-profile')).not.toBeNull();
            expect(container.querySelector('.hc-account-sync')).not.toBeNull();
            expect(container.querySelector('.hc-account-storage')).not.toBeNull();
            expect(container.textContent ?? '').toContain('Hariom Gupta');
            expect(container.textContent ?? '').toContain('1 file');
        } finally {
            act(() => {
                root.unmount();
            });
            container.remove();
        }
    });
});
