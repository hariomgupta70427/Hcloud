/**
 * Tests for the desktop folder-sync card on the Account page
 * (`src/pages/AccountPage.tsx`, `AccountView` + `desktopSync` prop).
 *
 * The card replaces the Phase 3 "Folder sync is not in this build yet"
 * notice. What is pinned here:
 *
 *   1. outside the Tauri shell there is no Folder sync card at all;
 *   2. in the shell with no driver state yet, the card says it is
 *      starting — never the old "not in this build" text;
 *   3. the status line is the real driver state: synced / syncing with
 *      the pending count / paused / rate-limit wait / engine failed to
 *      open (with the real reason);
 *   4. the synced folder path is shown;
 *   5. pause/resume is a switch, Sync now is an action, and both call
 *      the handlers FilesPage wires to the driver;
 *   6. open conflicts list with Keep both / Keep local / Keep remote,
 *      and resolving one calls back with the conflict id + resolution.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement, act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { IndexTotals, TelegramIndexStatus } from '@/index/index';
import { AccountView, type DesktopSyncCardProps, type ProfileState } from '@/pages/AccountPage';
import type { DesktopSyncState } from '@/lib/desktopSyncDriver';
import type { SyncConflict } from '@/lib/desktopSync';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAURI_KEY = '__TAURI_INTERNALS__';
type GlobalWithTauri = typeof globalThis & { [TAURI_KEY]?: unknown };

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
        root: 'C:\\Users\\test\\HCloud',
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

function section(container: HTMLDivElement): Element {
    const el = container.querySelector('.hc-account-desktop-sync');
    expect(el, 'folder sync section').not.toBeNull();
    return el!;
}

function clickIn(sectionEl: Element, label: string): void {
    const buttons = Array.from(sectionEl.querySelectorAll('button'));
    const button = buttons.find((b) => b.textContent?.includes(label));
    expect(button, `button "${label}" in the folder sync card`).toBeDefined();
    act(() => {
        button!.click();
    });
}

function toggleSyncSwitch(sectionEl: Element): void {
    const input = sectionEl.querySelector('input[role="switch"]') as HTMLInputElement | null;
    expect(input, 'pause/resume switch').not.toBeNull();
    act(() => {
        input!.click();
    });
}

beforeEach(() => {
    (globalThis as GlobalWithTauri)[TAURI_KEY] = { invoke: vi.fn(), transformCallback: vi.fn() };
});

afterEach(() => {
    delete (globalThis as GlobalWithTauri)[TAURI_KEY];
});

describe('folder sync card', () => {
    it('outside the Tauri shell there is no Folder sync card', () => {
        delete (globalThis as GlobalWithTauri)[TAURI_KEY];
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps(),
        });
        expect(container.textContent).not.toContain('Folder sync');
        cleanup();
    });

    it('in the shell with no driver state yet, the card says it is starting', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: null,
        });
        expect(container.textContent).toContain('Folder sync');
        expect(container.textContent).toContain('Starting folder sync');
        expect(container.textContent).not.toContain('not in this build yet');
        cleanup();
    });

    it('a synced state shows the folder path and a synced status', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps(),
        });
        expect(container.textContent).toContain('C:\\Users\\test\\HCloud');
        expect(container.textContent).toContain('Synced — this folder matches your storage.');
        cleanup();
    });

    it('pending ops read as syncing with the count', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({ state: syncState({ pendingOps: 3 }) }),
        });
        expect(container.textContent).toContain('Syncing — 3 operations left.');
        cleanup();
    });

    it('a missing pending count still renders "0 operations", never a bare "operations"', () => {
        // 29 Nov 2026: the card showed a bare "operations" with no number
        // while the engine was down — React renders `{undefined}` as
        // nothing. The render coerces to 0 as its last line of defence.
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({
                state: syncState({ pendingOps: undefined as unknown as number }),
            }),
        });
        expect(section(container).textContent).toContain('0 operations');
        cleanup();
    });

    it('a paused state offers resume, and Sync now is disabled while paused', () => {
        const props = cardProps({ state: syncState({ paused: true, running: false }) });
        const { container, cleanup } = mountView({ profile: { kind: 'loading' }, desktopSync: props });
        expect(container.textContent).toContain('Paused — nothing uploads or downloads while paused.');
        toggleSyncSwitch(section(container));
        expect(props.onResume).toHaveBeenCalledTimes(1);
        const syncNow = Array.from(section(container).querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Sync folder now')
        );
        expect(syncNow?.disabled).toBe(true);
        cleanup();
    });

    it('pause calls onPause and Sync now calls onSyncNow', () => {
        const props = cardProps();
        const { container, cleanup } = mountView({ profile: { kind: 'loading' }, desktopSync: props });
        toggleSyncSwitch(section(container));
        expect(props.onPause).toHaveBeenCalledTimes(1);
        clickIn(section(container), 'Sync folder now');
        expect(props.onSyncNow).toHaveBeenCalledTimes(1);
        cleanup();
    });

    it('a watched folder lists with its path and a Remove button; Remove calls back with the path', () => {
        const onUnregisterWatchedFolder = vi.fn();
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({
                state: syncState({
                    watchedFolders: [
                        { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
                    ],
                }),
                onUnregisterWatchedFolder,
            }),
        });
        try {
            const el = section(container);
            expect(el.textContent).toContain('Synced folders');
            expect(el.textContent).toContain('D:\\Photos');
            clickIn(el, 'Remove');
            expect(onUnregisterWatchedFolder).toHaveBeenCalledWith('D:\\Photos');
        } finally {
            cleanup();
        }
    });

    it('with no watched folders there is no synced-folders list', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps(),
        });
        try {
            expect(section(container).textContent).not.toContain('Synced folders');
        } finally {
            cleanup();
        }
    });

    it('an engine that failed to open shows the real reason', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({
                state: syncState({ running: false, openError: 'sync engine failed to open: database is locked' }),
            }),
        });
        expect(container.textContent).toContain('could not start');
        expect(container.textContent).toContain('database is locked');
        cleanup();
    });

    it('a flood wait reads as a rate-limit wait with seconds', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({ state: syncState({ floodWaitRemainingSecs: 42, pendingOps: 2 }) }),
        });
        expect(container.textContent).toContain('rate limit');
        expect(container.textContent).toContain('42');
        cleanup();
    });

    it('open conflicts list with three resolutions, and resolving calls back', () => {
        const conflict: SyncConflict = {
            id: 7,
            file_id: '1:5',
            local_path: 'C:\\Users\\test\\HCloud\\notes.md',
            remote_path: 'notes.md',
            base_rev: 5,
            remote_rev: 6,
            status: 'open',
        };
        const props = cardProps({
            state: syncState({ openConflicts: 1 }),
            conflicts: [conflict],
        });
        const { container, cleanup } = mountView({ profile: { kind: 'loading' }, desktopSync: props });
        expect(container.textContent).toContain('notes.md');
        clickIn(section(container), 'Keep both');
        expect(props.onResolveConflict).toHaveBeenCalledWith(7, 'keep_both');
        clickIn(section(container), 'Keep local');
        expect(props.onResolveConflict).toHaveBeenCalledWith(7, 'keep_local');
        clickIn(section(container), 'Keep remote');
        expect(props.onResolveConflict).toHaveBeenCalledWith(7, 'keep_remote');
        cleanup();
    });

    it('a failed engine shows the real reason on the status line itself, never bare and never doubled', () => {
        // The stored open error arrives wrapped twice in production:
        // `toBridgeError` prefixes "<cmd> failed: " and Rust `require()`
        // prefixes "folder sync is off — the engine could not start: ".
        // The card must unwrap both and print the reason on the status
        // line — in the 29 Nov screenshots the reason was below the fold
        // of a 1-track card, so the card read as a bare "could not start".
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({
                state: syncState({
                    running: false,
                    openError:
                        'sync_start failed: folder sync is off — the engine could not start: database is locked',
                }),
            }),
        });
        const statusLine = section(container).querySelector('p[role="status"]');
        expect(statusLine?.textContent).toBe(
            'Folder sync is off — the engine could not start: database is locked'
        );
        expect(container.textContent).not.toContain('sync_start failed');
        expect(container.textContent).not.toContain('could not start: folder sync is off');
        cleanup();
    });

    it('an unrecognised open error is still shown verbatim after the reason', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            desktopSync: cardProps({
                state: syncState({ running: false, openError: 'sync engine failed to open: database is locked' }),
            }),
        });
        expect(container.textContent).toContain('could not start');
        expect(container.textContent).toContain('database is locked');
        cleanup();
    });
});

describe('folder sync card action placement — the "Sync folder now" pill never overlaps card text', () => {
    it('the button and the pause switch sit in normal flow, after the status and the rows', () => {
        const props = cardProps();
        const { container, cleanup } = mountView({ profile: { kind: 'loading' }, desktopSync: props });
        const card = section(container);
        const statusEl = card.querySelector('p[role="status"]')!;
        const rowsEl = card.querySelector('dl.hc-account-rows')!;
        const button = Array.from(card.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Sync folder now')
        )!;
        const switchLabel = card.querySelector('label.hc-account-switch')!;
        expect(statusEl, 'status line').not.toBeNull();
        expect(rowsEl, 'rows').not.toBeNull();
        expect(button, '"Sync folder now" button').toBeDefined();
        expect(switchLabel, 'pause/resume switch').not.toBeNull();
        // In-flow order: status, rows, switch, button. A pill that is
        // positioned over the text (the 29 Nov scrolled shot) cannot come
        // from this order — it came from the 1-track card the button
        // overflowed. The full-width span (pinned in
        // desktopSyncCardLayout.test.ts) is what gives it room.
        for (const el of [switchLabel, button]) {
            expect(
                el.compareDocumentPosition(statusEl) & Node.DOCUMENT_POSITION_PRECEDING
            ).toBeTruthy();
            expect(el.compareDocumentPosition(rowsEl) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
        }
        cleanup();
    });

    it('no stylesheet rule pulls the card button out of flow', () => {
        const css = readFileSync('src/index.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g));
        const buttonRules = rules.filter(([, selector]) => selector.includes('.hc-upload-btn'));
        expect(buttonRules.length, '.hc-upload-btn rules').toBeGreaterThan(0);
        for (const [, selector, declarations] of buttonRules) {
            expect(
                declarations,
                `positioning in "${selector.trim()}"`
            ).not.toMatch(/position\s*:\s*(absolute|fixed)/);
        }
    });
});
