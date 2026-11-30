import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { IndexEntry, IndexTotals, TelegramIndexStatus } from '@/index/index';
import { routeFromLocation, routeFromState, stateFromRoute, urlForRoute } from '@/pages/driveRoutes';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
        const live = entry({ id: 'file-live', name: 'report.txt' });
        const trashed = entry({
            id: 'file-trashed',
            name: 'old-notes.txt',
            trashedAt: '2026-11-10T10:00:00.000Z',
        });
        store.set(live.id, live);
        store.set(trashed.id, trashed);
    };
    const all = () => [...store.values()];
    const index = {
        list: async (parentId: string | null) =>
            all().filter((e) => e.parentId === parentId && !e.trashedAt),
        listAll: async () => all().filter((e) => !e.trashedAt),
        listTrash: async () => all().filter((e) => !!e.trashedAt),
        path: async () => [],
        totals: async (): Promise<IndexTotals> => ({
            files: 1,
            folders: 0,
            bytes: 1024,
            trashedBytes: 1024,
            uploading: 0,
        }),
        trash: async (id: string) => {
            const e = store.get(id);
            if (e) store.set(id, { ...e, trashedAt: new Date().toISOString() });
            emit();
        },
        restore: async (id: string) => {
            const e = store.get(id);
            if (e) store.set(id, { ...e, trashedAt: null });
            emit();
        },
        purge: async (id: string) => {
            store.delete(id);
            emit();
        },
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        flushNow: async () => {},
        move: async () => {},
        rename: async () => {},
        createFolder: async () => entry({ id: 'folder-1', name: 'new' }),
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
        lastSyncAt: '2026-11-27T10:00:00.000Z',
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

// The session guard is the thing under test at the router level, not the
// MTProto connect: a signed-in session must reach the drive at the deep
// link it asked for.
vi.mock('@/lib/useSession', () => ({
    useSession: () => ({ session: { kind: 'signed-in', selfId: 123 }, refresh: () => {} }),
}));

import App from '@/App';

async function flush(container: HTMLDivElement) {
    // The lazy FilesPage import transforms a very large module graph on
    // first load (~2 s in vitest), so poll until the page title appears
    // rather than waiting a fixed handful of ticks.
    const started = Date.now();
    for (;;) {
        await act(async () => {
            await new Promise((r) => setTimeout(r, 25));
        });
        if (container.querySelector('.hc-page-title')) return;
        if (Date.now() - started > 15000) return;
    }
}

function mountApp(): { container: HTMLDivElement; root: Root; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(createElement(App) as ReactElement);
    });
    return {
        container,
        root,
        cleanup: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

/**
 * Batch 4I Track A — item 2 (reload loses the route).
 *
 * A reload from Trash landed on Home after the session check. The route
 * module itself was fine — FilesPage seeds its state from it — but two
 * things broke the round trip:
 *
 *   1. `routeFromState` dropped the open file when the view was Trash, so
 *      a viewer open in Trash lost its `?open=` on the next URL sync.
 *   2. (App.tsx, covered by the mount test below) the router only matched
 *      the exact `/app/files` path, so `/app/files/trash` fell through to
 *      the catch-all and bounced to Home before FilesPage ever mounted.
 */
describe('the trash route keeps its open file', () => {
    it('round-trips Trash + an open file through the URL', () => {
        const route = routeFromState({ navView: 'files', showTrash: true, parentId: null, openId: 'file-1' });
        expect(urlForRoute(route)).toBe('/app/files/trash?open=file-1');
        expect(routeFromLocation('/app/files/trash', '?open=file-1')).toEqual({
            view: 'trash',
            folderId: null,
            openId: 'file-1',
        });
        expect(stateFromRoute({ view: 'trash', folderId: null, openId: 'file-1' })).toEqual({
            navView: 'files',
            showTrash: true,
            parentId: null,
        });
    });

    it('a plain Trash URL still parses with no open file', () => {
        expect(routeFromLocation('/app/files/trash', '')).toEqual({
            view: 'trash',
            folderId: null,
            openId: null,
        });
        expect(urlForRoute({ view: 'trash', folderId: null, openId: null })).toBe('/app/files/trash');
    });
});

describe('a reload from Trash restores Trash (App router)', () => {
    beforeEach(() => {
        fake.seed();
    });

    afterEach(() => {
        window.history.pushState({}, '', '/');
    });

    // Timeout 20 s, not the 5 s default: flush() itself budgets 15 s for the
    // lazy FilesPage transform + render (its own comment: ~2 s in vitest),
    // and on this loaded VM the first mount takes longer than 5 s. The
    // assertions are unchanged — the 5 s budget contradicted the file's own
    // 15 s flush budget, so the test was killed before it could assert
    // anything. (Phase 3 recheck, 29 Nov 2026: the two mount tests timed
    // out in the full gate and standalone, and pass with a 30 s budget.)
    it('mounts the drive at /app/files/trash instead of bouncing to Home', async () => {
        window.history.pushState({}, '', '/app/files/trash');
        const { container, cleanup } = mountApp();
        try {
            await flush(container);
            expect(container.querySelector('.hc-page-title')?.textContent).toBe('Trash');
            expect(container.textContent).toContain('old-notes.txt');
        } finally {
            cleanup();
        }
    }, 20000);

    it('mounts the drive at /app/files/account', async () => {
        window.history.pushState({}, '', '/app/files/account');
        const { container, cleanup } = mountApp();
        try {
            await flush(container);
            expect(container.querySelector('.hc-page-title')?.textContent).toBe('Account');
        } finally {
            cleanup();
        }
    }, 20000);
});
