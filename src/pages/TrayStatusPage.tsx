import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Pause, Play, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { isTauriShell } from '@/lib/tauriShell';
import {
    DesktopSyncClient,
    type EngineFileRow,
    type SyncEngineClient,
    type SyncStatus,
} from '@/lib/desktopSync';
import { fmtBytes } from '@/pages/filesView';

/**
 * The small status window (Track C, 29 Nov 2026): the Mega/Drive-style
 * popup that shows what folder sync is doing while the main window is
 * hidden in the tray.
 *
 * It is a route (`/tray`) in the SAME dist — the `tray` window in
 * `tauri.conf.json` loads it, the main window never does. It reads the
 * engine through the EXISTING sync-status invoke commands
 * (`sync_status`, `sync_list_files`, `sync_stop`/`sync_start` for
 * pause/resume) via the existing `DesktopSyncClient`, and the tray
 * commands (`tray_show_main_window`, `tray_open_sync_folder`,
 * `tray_quit`) for its window actions.
 *
 * Deliberately read-only about the loop: the page NEVER calls
 * `client.start()` — the main window's driver owns the listeners, the
 * bridge hello and the drain loop. A second `start()` here would
 * re-announce the bridge and re-run the startup scan from a second
 * window. This window polls `status()` + `listFiles()` every 10 s and
 * acts only when the user clicks Pause/Resume/Sync now.
 *
 * "Last checked" is the last time THIS window successfully read the
 * engine status (its own poll) — the engine keeps no last-checked
 * timestamp of its own, so the label says what it is and the value is
 * never invented.
 *
 * Pause/resume caveat: the toggle acts on the engine directly
 * (`sync_stop` / `sync_start`), the same commands the Account card's
 * Pause/Resume use. The main window's driver keeps its own `paused`
 * flag, so pausing here and resuming there (or the reverse) can leave
 * the Account card's word behind the engine's state until the driver's
 * next status event. The engine is the truth; the card catches up.
 */

export const TRAY_STATUS_POLL_MS = 10_000;

const RECENT_FILES_LIMIT = 5;

export interface RecentFile {
    path: string;
    name: string;
    size: number;
    updatedAtMs: number;
    state: string;
}

export interface TrayStatusSnapshot {
    status: SyncStatus | null;
    openError: string | null;
    recentFiles: RecentFile[];
    lastCheckedAt: string | null;
}

/** The one status line — the same words as the Account card's sync line. */
export function trayStatusLine(args: {
    status: SyncStatus | null;
    openError: string | null;
    paused: boolean;
}): string {
    const { status, openError, paused } = args;
    if (openError) return 'Folder sync is off — the engine could not start.';
    if (paused) return 'Paused — nothing uploads or downloads while paused.';
    if (!status) return 'Checking folder sync…';
    if (status.flood_wait_remaining_secs > 0) {
        const n = status.flood_wait_remaining_secs;
        return `Waiting out a rate limit — resumes in about ${n} second${n === 1 ? '' : 's'}.`;
    }
    if (!status.running) return 'Folder sync is stopped.';
    if (status.pending_ops > 0) {
        return `Syncing — ${status.pending_ops} operation${status.pending_ops === 1 ? '' : 's'} left.`;
    }
    return 'Synced — this folder matches your storage.';
}

/** The last few synced files, newest first, from `sync_list_files`. */
export function recentFilesFromRows(rows: EngineFileRow[], limit: number = RECENT_FILES_LIMIT): RecentFile[] {
    return [...rows]
        .sort((a, b) => b.updated_at_ms - a.updated_at_ms)
        .slice(0, limit)
        .map((r) => ({
            path: r.path,
            name: r.path.split(/[\\/]/).pop() ?? r.path,
            size: r.size,
            updatedAtMs: r.updated_at_ms,
            state: r.state,
        }));
}

/** When this window last verified the engine status. Never invented. */
export function formatCheckedAgo(checkedAt: string | null, nowMs: number = Date.now()): string {
    if (!checkedAt) return 'Not checked yet';
    const diffMs = nowMs - Date.parse(checkedAt);
    if (Number.isNaN(diffMs) || diffMs < 0) return 'just now';
    if (diffMs < 5_000) return 'just now';
    if (diffMs < 60_000) return `${Math.floor(diffMs / 1000)}s ago`;
    if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
    return `${Math.floor(diffMs / 3_600_000)}h ago`;
}

export interface TrayStatusViewProps {
    snapshot: TrayStatusSnapshot;
    paused: boolean;
    busy: boolean;
    onPause: () => void;
    onResume: () => void;
    onSyncNow: () => void;
    onOpenMain: () => void;
    onOpenFolder: () => void;
    onQuit: () => void;
}

/** Pure render from props alone — the part the tests mount directly. */
export function TrayStatusView(props: TrayStatusViewProps) {
    const { snapshot, paused, busy } = props;
    const { status, openError, recentFiles, lastCheckedAt } = snapshot;
    const root = status?.root ?? '';
    const canControl = status !== null && !openError;

    return (
        <div className="min-h-screen bg-background px-4 py-4 text-foreground">
            <header className="flex items-center justify-between gap-2">
                <div>
                    <h1 className="text-base font-semibold leading-tight">HCloud</h1>
                    <p className="text-xs text-muted-foreground">Folder sync</p>
                </div>
                <span
                    role="status"
                    className="max-w-[220px] rounded-full border px-2 py-0.5 text-right text-[11px] leading-snug text-muted-foreground"
                >
                    {trayStatusLine({ status, openError, paused })}
                </span>
            </header>

            {openError && (
                <p role="alert" className="mt-3 break-words rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs leading-relaxed">
                    Folder sync could not start: {openError} Your files are unaffected — viewing,
                    playing and downloading still work.
                </p>
            )}

            <dl className="mt-4 space-y-2 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                    <dt className="shrink-0 text-xs text-muted-foreground">Folder</dt>
                    <dd className="min-w-0 truncate text-right text-xs" title={root || undefined}>
                        {root || 'Not set yet'}
                    </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                    <dt className="shrink-0 text-xs text-muted-foreground">Pending</dt>
                    <dd className="text-xs">
                        {status
                            ? `${status.pending_ops} operation${status.pending_ops === 1 ? '' : 's'}`
                            : '—'}
                    </dd>
                </div>
                {status && status.open_conflicts > 0 && (
                    <div className="flex items-baseline justify-between gap-3">
                        <dt className="shrink-0 text-xs text-muted-foreground">Conflicts</dt>
                        <dd className="text-xs">
                            {status.open_conflicts} need{status.open_conflicts === 1 ? 's' : ''} a decision
                        </dd>
                    </div>
                )}
                <div className="flex items-baseline justify-between gap-3">
                    <dt className="shrink-0 text-xs text-muted-foreground">Last checked</dt>
                    <dd className="text-xs" title={lastCheckedAt ?? undefined}>
                        {formatCheckedAgo(lastCheckedAt)}
                    </dd>
                </div>
            </dl>

            <section aria-label="Recently synced files" className="mt-4">
                <h2 className="text-xs font-semibold text-muted-foreground">Recently synced</h2>
                {recentFiles.length === 0 ? (
                    <p className="mt-1 text-xs text-muted-foreground">No files synced yet</p>
                ) : (
                    <ul className="mt-1 divide-y">
                        {recentFiles.map((f) => (
                            <li key={f.path} className="flex items-baseline justify-between gap-3 py-1">
                                <span className="min-w-0 truncate text-xs" title={f.path}>
                                    {f.name}
                                </span>
                                <span className="shrink-0 text-[11px] text-muted-foreground">
                                    {fmtBytes(f.size)}
                                    {f.state === 'pending' ? ' · pending' : ''}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            <div className="mt-4 flex flex-wrap gap-2">
                {canControl && (
                    <>
                        {paused ? (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={props.onResume}
                                className="btn-sm-primary"
                            >
                                <Play size={13} aria-hidden /> Resume
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={props.onPause}
                                className="btn-sm-primary"
                            >
                                <Pause size={13} aria-hidden /> Pause
                            </button>
                        )}
                        <button
                            type="button"
                            disabled={busy}
                            onClick={props.onSyncNow}
                            className="btn-sm-ghost"
                        >
                            <RefreshCw size={13} aria-hidden /> Sync now
                        </button>
                    </>
                )}
                <button
                    type="button"
                    disabled={busy || !root}
                    onClick={props.onOpenFolder}
                    className="btn-sm-ghost"
                    title={root || undefined}
                >
                    <FolderOpen size={13} aria-hidden /> Open folder
                </button>
            </div>

            <div className="mt-2 flex gap-2">
                <button
                    type="button"
                    disabled={busy}
                    onClick={props.onOpenMain}
                    className="btn-sm-primary flex-1"
                >
                    Open HCloud
                </button>
                <button
                    type="button"
                    disabled={busy}
                    onClick={props.onQuit}
                    className="btn-sm-ghost"
                    title="Quit HCloud completely — folder sync stops"
                >
                    Quit HCloud
                </button>
            </div>
        </div>
    );
}

export interface TrayStatusPageProps {
    /** Injected in tests; production builds the real client (Tauri only). */
    client?: SyncEngineClient;
    /** Injected in tests; production uses `@tauri-apps/api/core` invoke. */
    trayInvoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

export default function TrayStatusPage({ client: injectedClient, trayInvoke }: TrayStatusPageProps = {}) {
    const [client] = useState<SyncEngineClient | null>(() => {
        if (injectedClient) return injectedClient;
        if (!isTauriShell()) return null;
        return new DesktopSyncClient();
    });
    const invokeTray =
        trayInvoke ??
        (<T,>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args ?? {}));
    const [snapshot, setSnapshot] = useState<TrayStatusSnapshot>({
        status: null,
        openError: null,
        recentFiles: [],
        lastCheckedAt: null,
    });
    const [paused, setPaused] = useState(false);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(async () => {
        if (!client) return;
        try {
            const [s, files] = await Promise.all([client.status(), client.listFiles()]);
            setSnapshot({
                status: s,
                openError: null,
                recentFiles: recentFilesFromRows(files),
                lastCheckedAt: new Date().toISOString(),
            });
        } catch (err) {
            setSnapshot((prev) => ({
                ...prev,
                status: null,
                openError: err instanceof Error ? err.message : String(err),
            }));
        }
    }, [client]);

    useEffect(() => {
        if (!client) return;
        void refresh();
        const timer = setInterval(() => void refresh(), TRAY_STATUS_POLL_MS);
        return () => clearInterval(timer);
    }, [client, refresh]);

    if (!client) {
        return (
            <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
                <p className="max-w-xs text-center text-sm text-muted-foreground">
                    This status window only runs inside the HCloud desktop app.
                </p>
            </div>
        );
    }

    const runAction = async (fn: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await fn();
        } finally {
            setBusy(false);
        }
    };

    return (
        <TrayStatusView
            snapshot={snapshot}
            paused={paused}
            busy={busy}
            onPause={() =>
                void runAction(async () => {
                    await client.stop();
                    setPaused(true);
                    await refresh();
                })
            }
            onResume={() =>
                void runAction(async () => {
                    await client.restart();
                    setPaused(false);
                    await refresh();
                })
            }
            onSyncNow={() =>
                void runAction(async () => {
                    await client.syncNow();
                    await refresh();
                })
            }
            onOpenMain={() => void runAction(() => invokeTray('tray_show_main_window', {}))}
            onOpenFolder={() =>
                void runAction(() =>
                    invokeTray('tray_open_sync_folder', { path: snapshot.status?.root ?? '' }),
                )
            }
            onQuit={() => void runAction(() => invokeTray('tray_quit', {}))}
        />
    );
}
