import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { EngineFileRow, SyncEngineClient, SyncStatus } from '@/lib/desktopSync';
import TrayStatusPage, {
    TRAY_STATUS_POLL_MS,
    formatCheckedAgo,
    recentFilesFromRows,
    trayStatusLine,
    TrayStatusView,
    type TrayStatusSnapshot,
} from '@/pages/TrayStatusPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Track C — tray status window (29 Nov 2026): the small Mega/Drive-style
 * window that shows what folder sync is doing while the main window is
 * hidden in the tray.
 *
 * The page reuses the existing sync-status invoke commands (`sync_status`,
 * `sync_list_files`, `sync_stop`/`sync_start` for pause/resume) through
 * the existing `DesktopSyncClient` — it never calls `client.start()`, so
 * it cannot double-drive the loop the main window's driver owns, and it
 * never invents a second sync-status source.
 *
 * "Last checked" is the last time THIS window successfully read the
 * engine status (its own poll), labelled as such — the engine keeps no
 * last-checked timestamp of its own.
 */

const ROOT = 'C:\\Users\\Hariom\\HCloud';

function status(over: Partial<SyncStatus> = {}): SyncStatus {
    return {
        running: true,
        root: ROOT,
        pending_ops: 0,
        open_conflicts: 0,
        flood_wait_remaining_secs: 0,
        js_bridge_online: true,
        device_name: 'desktop',
        watched_folders: [],
        ...over,
    };
}

function row(over: Partial<EngineFileRow> = {}): EngineFileRow {
    return {
        file_id: '1:1',
        path: `${ROOT}\\notes.txt`,
        parent_id: null,
        size: 1200,
        mtime_ns: 0,
        hash: null,
        remote_rev: 1,
        state: 'synced',
        updated_at_ms: 1000,
        ...over,
    };
}

function snapshot(over: Partial<TrayStatusSnapshot> = {}): TrayStatusSnapshot {
    return {
        status: status(),
        openError: null,
        recentFiles: [],
        lastCheckedAt: '2026-11-29T06:00:00.000Z',
        ...over,
    };
}

function mountView(
    props: Partial<React.ComponentProps<typeof TrayStatusView>>,
): { container: HTMLDivElement; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(
            createElement(TrayStatusView, {
                snapshot: snapshot(),
                paused: false,
                busy: false,
                onPause: () => {},
                onResume: () => {},
                onSyncNow: () => {},
                onOpenMain: () => {},
                onOpenFolder: () => {},
                onQuit: () => {},
                ...props,
            }),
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

function buttonCalled(container: HTMLDivElement, label: string): HTMLButtonElement {
    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes(label),
    );
    if (!btn) throw new Error(`no button labelled ${label}`);
    return btn as HTMLButtonElement;
}

describe('trayStatusLine — the one status line, same words as the Account card', () => {
    it('reports the open failure first, never a fake "synced"', () => {
        expect(
            trayStatusLine({ status: status(), openError: 'state error: sqlite error', paused: false }),
        ).toBe('Folder sync is off — the engine could not start.');
    });

    it('says paused while paused, even when the engine still reports running', () => {
        expect(trayStatusLine({ status: status(), openError: null, paused: true })).toBe(
            'Paused — nothing uploads or downloads while paused.',
        );
    });

    it('says checking while the first status read has not landed', () => {
        expect(trayStatusLine({ status: null, openError: null, paused: false })).toBe(
            'Checking folder sync…',
        );
    });

    it('names the rate-limit wait in seconds', () => {
        expect(
            trayStatusLine({
                status: status({ flood_wait_remaining_secs: 42 }),
                openError: null,
                paused: false,
            }),
        ).toBe('Waiting out a rate limit — resumes in about 42 seconds.');
    });

    it('says stopped when the engine is not running and nothing else explains it', () => {
        expect(
            trayStatusLine({ status: status({ running: false }), openError: null, paused: false }),
        ).toBe('Folder sync is stopped.');
    });

    it('counts pending operations while syncing, singular included', () => {
        expect(
            trayStatusLine({ status: status({ pending_ops: 3 }), openError: null, paused: false }),
        ).toBe('Syncing — 3 operations left.');
        expect(
            trayStatusLine({ status: status({ pending_ops: 1 }), openError: null, paused: false }),
        ).toBe('Syncing — 1 operation left.');
    });

    it('says synced only when the engine runs with an empty queue', () => {
        expect(trayStatusLine({ status: status(), openError: null, paused: false })).toBe(
            'Synced — this folder matches your storage.',
        );
    });
});

describe('recentFilesFromRows — last few synced files from sync_list_files', () => {
    it('takes the newest five by updated_at_ms, newest first', () => {
        const rows = [1, 2, 3, 4, 5, 6, 7].map((n) =>
            row({ path: `${ROOT}\\file${n}.txt`, updated_at_ms: n * 1000 }),
        );
        const recent = recentFilesFromRows(rows);
        expect(recent).toHaveLength(5);
        expect(recent.map((f) => f.name)).toEqual([
            'file7.txt',
            'file6.txt',
            'file5.txt',
            'file4.txt',
            'file3.txt',
        ]);
    });

    it('takes the file name off a Windows path, keeps size and state', () => {
        const recent = recentFilesFromRows([
            row({ path: `${ROOT}\\sub\\report.pdf`, size: 2048, state: 'pending', updated_at_ms: 9 }),
        ]);
        expect(recent[0]).toEqual({
            path: `${ROOT}\\sub\\report.pdf`,
            name: 'report.pdf',
            size: 2048,
            updatedAtMs: 9,
            state: 'pending',
        });
    });

    it('returns an empty list for no rows, never invents files', () => {
        expect(recentFilesFromRows([])).toEqual([]);
    });
});

describe('formatCheckedAgo — when this window last verified the engine', () => {
    const now = Date.parse('2026-11-29T06:10:00.000Z');

    it('says "Not checked yet" before the first successful poll', () => {
        expect(formatCheckedAgo(null, now)).toBe('Not checked yet');
    });

    it('says "just now" inside five seconds', () => {
        expect(formatCheckedAgo('2026-11-29T06:09:57.000Z', now)).toBe('just now');
    });

    it('counts seconds, then minutes', () => {
        expect(formatCheckedAgo('2026-11-29T06:09:30.000Z', now)).toBe('30s ago');
        expect(formatCheckedAgo('2026-11-29T06:08:00.000Z', now)).toBe('2m ago');
    });
});

describe('TrayStatusView — the compact window', () => {
    it('renders the status line, folder, pending count, last checked and recent files', () => {
        const { container, cleanup } = mountView({
            snapshot: snapshot({
                status: status({ pending_ops: 2 }),
                recentFiles: [
                    { path: `${ROOT}\\a.txt`, name: 'a.txt', size: 100, updatedAtMs: 2000, state: 'synced' },
                    { path: `${ROOT}\\b.txt`, name: 'b.txt', size: 200, updatedAtMs: 1000, state: 'pending' },
                ],
            }),
        });
        try {
            const text = container.textContent ?? '';
            expect(text).toContain('Syncing — 2 operations left.');
            expect(text).toContain(ROOT);
            expect(text).toContain('2 operations');
            expect(text).toContain('a.txt');
            expect(text).toContain('b.txt');
            expect(text).toContain('Last checked');
            expect(container.querySelector('button')).not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('says plainly when nothing has synced yet — no invented files', () => {
        const { container, cleanup } = mountView({
            snapshot: snapshot({ status: null, recentFiles: [], lastCheckedAt: null }),
        });
        try {
            const text = container.textContent ?? '';
            expect(text).toContain('Checking folder sync…');
            expect(text).toContain('Not checked yet');
            expect(text).toContain('No files synced yet');
        } finally {
            cleanup();
        }
    });

    it('shows the open error with the real reason, and offers Pause only when running', () => {
        const { container, cleanup } = mountView({
            snapshot: snapshot({
                status: null,
                openError: 'state error: sqlite error: database is locked',
            }),
        });
        try {
            const text = container.textContent ?? '';
            expect(text).toContain('Folder sync is off — the engine could not start.');
            expect(text).toContain('database is locked');
            expect(buttonCalled(container, 'Open HCloud')).toBeTruthy();
            expect(buttonCalled(container, 'Open folder')).toBeTruthy();
            expect(buttonCalled(container, 'Quit HCloud')).toBeTruthy();
            expect(
                Array.from(container.querySelectorAll('button')).some((b) =>
                    b.textContent?.includes('Pause'),
                ),
            ).toBe(false);
        } finally {
            cleanup();
        }
    });

    it('Pause calls onPause; Resume replaces it while paused', () => {
        const onPause = vi.fn();
        const onResume = vi.fn();
        const { container, cleanup } = mountView({ onPause, onResume, paused: true });
        try {
            act(() => {
                buttonCalled(container, 'Resume').click();
            });
            expect(onResume).toHaveBeenCalledTimes(1);
            expect(onPause).not.toHaveBeenCalled();
        } finally {
            cleanup();
        }
    });

    it('Open HCloud, Open folder, Sync now and Quit call their handlers', () => {
        const handlers = { onOpenMain: vi.fn(), onOpenFolder: vi.fn(), onSyncNow: vi.fn(), onQuit: vi.fn() };
        const { container, cleanup } = mountView(handlers);
        try {
            for (const [label, fn] of [
                ['Open HCloud', handlers.onOpenMain],
                ['Open folder', handlers.onOpenFolder],
                ['Sync now', handlers.onSyncNow],
                ['Quit HCloud', handlers.onQuit],
            ] as const) {
                act(() => {
                    buttonCalled(container, label).click();
                });
                expect(fn).toHaveBeenCalledTimes(1);
            }
        } finally {
            cleanup();
        }
    });

    it('disables the action buttons while an action is in flight', () => {
        const { container, cleanup } = mountView({ busy: true });
        try {
            const buttons = Array.from(container.querySelectorAll('button'));
            expect(buttons.length).toBeGreaterThan(0);
            expect(buttons.every((b) => b.disabled)).toBe(true);
        } finally {
            cleanup();
        }
    });
});

describe('TrayStatusPage — the live window (injected client, no real Tauri)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    function fakeClient(over: Partial<Record<string, unknown>> = {}) {
        const client = {
            start: vi.fn(),
            stop: vi.fn().mockResolvedValue(status({ running: false })),
            status: vi.fn().mockResolvedValue(status()),
            restart: vi.fn().mockResolvedValue({ scanned: 0, added: 0, modified: 0, deleted: 0, unchanged: 0, enqueued: 0 }),
            syncNow: vi.fn().mockResolvedValue({ scanned: 0, added: 0, modified: 0, deleted: 0, unchanged: 0, enqueued: 0 }),
            listFiles: vi.fn().mockResolvedValue([row()]),
            listPendingOps: vi.fn().mockResolvedValue([]),
            ...over,
        };
        return client as unknown as SyncEngineClient;
    }

    async function mountPage(
        client: SyncEngineClient,
        trayInvoke: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined),
    ): Promise<{ container: HTMLDivElement; cleanup: () => void; trayInvoke: ReturnType<typeof vi.fn> }> {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root: Root = createRoot(container);
        await act(async () => {
            root.render(
                createElement(TrayStatusPage, {
                    client,
                    trayInvoke: trayInvoke as <T>(
                        cmd: string,
                        args?: Record<string, unknown>,
                    ) => Promise<T>,
                }),
            );
        });
        return {
            container,
            cleanup: () => {
                act(() => root.unmount());
                container.remove();
            },
            trayInvoke,
        };
    }

    it('reads status + recent files on mount, and never calls client.start()', async () => {
        const client = fakeClient();
        const { container, cleanup } = await mountPage(client);
        try {
            expect((client.status as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
            expect((client.listFiles as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
            expect((client.start as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
            expect(container.textContent).toContain('Synced — this folder matches your storage.');
            expect(container.textContent).toContain('notes.txt');
        } finally {
            cleanup();
        }
    });

    it('re-polls on the 10 s timer', async () => {
        const client = fakeClient();
        const { container, cleanup } = await mountPage(client);
        try {
            expect(TRAY_STATUS_POLL_MS).toBe(10_000);
            await act(async () => {
                vi.advanceTimersByTime(10_000);
            });
            expect((client.status as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
            expect(container.textContent).toContain('Synced');
        } finally {
            cleanup();
        }
    });

    it('Pause stops the engine, Resume restarts it — through the same commands as the Account card', async () => {
        const client = fakeClient();
        const { container, cleanup } = await mountPage(client);
        try {
            await act(async () => {
                buttonCalled(container, 'Pause').click();
            });
            expect((client.stop as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
            expect(container.textContent).toContain('Paused — nothing uploads or downloads while paused.');
            await act(async () => {
                buttonCalled(container, 'Resume').click();
            });
            expect((client.restart as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
            expect(container.textContent).toContain('Synced — this folder matches your storage.');
        } finally {
            cleanup();
        }
    });

    it('Open HCloud / Open folder / Quit go through the tray invoke commands', async () => {
        const client = fakeClient();
        const trayInvoke = vi.fn().mockResolvedValue(undefined);
        const { container, cleanup } = await mountPage(client, trayInvoke);
        try {
            await act(async () => {
                buttonCalled(container, 'Open HCloud').click();
            });
            expect(trayInvoke).toHaveBeenCalledWith('tray_show_main_window', {});
            await act(async () => {
                buttonCalled(container, 'Open folder').click();
            });
            expect(trayInvoke).toHaveBeenCalledWith('tray_open_sync_folder', { path: ROOT });
            await act(async () => {
                buttonCalled(container, 'Quit HCloud').click();
            });
            expect(trayInvoke).toHaveBeenCalledWith('tray_quit', {});
        } finally {
            cleanup();
        }
    });

    it('a status read failure shows the open error instead of a fake "synced"', async () => {
        const client = fakeClient({
            status: vi.fn().mockRejectedValue(new Error('folder sync is off — the engine could not start: state error')),
            listFiles: vi.fn().mockResolvedValue([]),
        });
        const { container, cleanup } = await mountPage(client);
        try {
            expect(container.textContent).toContain('Folder sync is off — the engine could not start.');
            expect(container.textContent).not.toContain('Synced — this folder matches');
        } finally {
            cleanup();
        }
    });

    it('renders the desktop-only note outside the Tauri shell', async () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root: Root = createRoot(container);
        await act(async () => {
            root.render(createElement(TrayStatusPage, {}) as ReactElement);
        });
        try {
            expect(container.textContent).toContain('only runs inside the HCloud desktop app');
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });
});
