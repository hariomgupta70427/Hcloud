import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fmtBytes, fmtDate, syncLine } from '@/pages/filesView';
import { isTauriShell } from '@/lib/tauriShell';
import { SeamStatus } from '@/components/SeamStatus';
import { TraySetting } from '@/components/TraySetting';
import { accountInitials, maskPhone, profileFromUser, type AccountProfile } from '@/pages/accountView';
import type { IndexTotals, TelegramIndexStatus } from '@/index/index';
import type { SyncConflict } from '@/lib/desktopSync';
import type { DesktopSyncState } from '@/lib/desktopSyncDriver';

/**
 * The desktop folder-sync card (Windows sync track, 29 Nov 2026). The
 * driver state is the only source: the card never invents "synced".
 */
export interface DesktopSyncCardProps {
    state: DesktopSyncState;
    conflicts: SyncConflict[];
    onPause: () => void;
    onResume: () => void;
    onSyncNow: () => void;
    onResolveConflict: (
        conflictId: number,
        resolution: 'keep_both' | 'keep_local' | 'keep_remote'
    ) => void;
    /** Stop watching a folder. Its remote files stay in HCloud. */
    onUnregisterWatchedFolder: (path: string) => void;
}

/**
 * The stored open error arrives wrapped twice — `toBridgeError`
 * (`src/lib/desktopSync.ts`) prefixes "<cmd> failed: " and Rust's
 * `require()` (`src-tauri/src/lib.rs`) prefixes "folder sync is off — the
 * engine could not start: " — so the raw string reads "sync_start failed:
 * folder sync is off — the engine could not start: <reason>". The card
 * unwraps both and prints the reason on the status line itself: never a
 * bare "could not start" (29 Nov 2026: the reason sat below the fold of a
 * 1-track card, so the card read as bare), and never the doubled sentence
 * the old alert printed. Anything unrecognised is shown verbatim — an
 * unknown error is still a real reason.
 */
const OPEN_ERROR_CMD_PREFIX = /^(sync_start|sync_status|sync_stop|sync_bridge_hello) failed: /;
const OPEN_ERROR_REQUIRE_PREFIX = 'folder sync is off — the engine could not start: ';
function openErrorReason(openError: string): string {
    return openError.replace(OPEN_ERROR_CMD_PREFIX, '').replace(OPEN_ERROR_REQUIRE_PREFIX, '');
}

/** One status line for the real driver state — no invented "synced". */
function desktopSyncStatusLine(state: DesktopSyncState): string {
    if (state.openError) {
        const reason = openErrorReason(state.openError);
        // Rust's other `require()` failure already IS the full sentence.
        if (reason.startsWith('folder sync is off — ')) {
            return reason.charAt(0).toUpperCase() + reason.slice(1);
        }
        return `Folder sync is off — the engine could not start: ${reason}`;
    }
    if (state.paused) return 'Paused — nothing uploads or downloads while paused.';
    if (state.floodWaitRemainingSecs > 0) {
        return `Waiting out a rate limit — resumes in about ${state.floodWaitRemainingSecs} second${state.floodWaitRemainingSecs === 1 ? '' : 's'}.`;
    }
    if (!state.running) return 'Folder sync is stopped.';
    if (state.pendingOps > 0) {
        return `Syncing — ${state.pendingOps} operation${state.pendingOps === 1 ? '' : 's'} left.`;
    }
    return 'Synced — this folder matches your storage.';
}

/**
 * Account page (Track C item 5, feedback 27 Nov 2026).
 *
 * The "Synced with your Telegram channel…" line used to sit on the dashboard;
 * it now lives here, next to the profile it belongs to and the controls that
 * act on it. Everything on this page comes from Telegram or from the local
 * index — nothing is invented, and in particular there is no email field:
 * Telegram accounts do not have one.
 *
 * Split on purpose: `AccountPage` fetches (live `getMe()` + profile photo),
 * `AccountView` renders from props alone, so the rendering is testable
 * without a session.
 */

export type ProfileState =
    | { kind: 'loading' }
    /**
     * `stale` is the cached profile from the last visit, shown while the
     * live `getMe()` is still in flight (Batch 4I item 5). It is the real
     * profile as Telegram last reported it — never a placeholder — and the
     * page says so while it refreshes. `refreshFailed` is the same cached
     * profile after the live refresh failed: still shown, and labelled as
     * last visit's, rather than replaced by an error.
     */
    | { kind: 'ready'; profile: AccountProfile; stale?: boolean; refreshFailed?: boolean }
    | { kind: 'error'; message: string };

/**
 * The last-known Telegram profile, kept on this device so the page can
 * show who is signed in at once instead of waiting out the MTProto
 * connect on every visit (Batch 4I item 5). The photo is never cached —
 * an object URL does not survive a reload — and the phone is stored
 * already masked, so the full number is never persisted here.
 */
export const PROFILE_CACHE_KEY = 'hcloud-account-profile-v1';

export function readCachedProfile(): AccountProfile | null {
    try {
        const raw = window.localStorage.getItem(PROFILE_CACHE_KEY);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null) return null;
        const p = parsed as Partial<AccountProfile>;
        if (typeof p.id !== 'number' || typeof p.displayName !== 'string') return null;
        const username = typeof p.username === 'string' ? p.username : null;
        const phone = typeof p.phone === 'string' ? p.phone : null;
        // A cache entry written by a pre-4I build can hold "Anonymous" as
        // the name — route it through the same placeholder check as the
        // live path (`profileFromUser`) so it can never flash on first
        // paint while the live refresh is still running.
        const base = profileFromUser({
            id: p.id,
            displayName: p.displayName,
            username,
            phoneNumber: phone,
            isPremium: p.isPremium === true,
            isVerified: p.isVerified === true,
        });
        return { ...base, photoUrl: null };
    } catch {
        return null;
    }
}

function writeCachedProfile(profile: Omit<AccountProfile, 'photoUrl'>): void {
    try {
        window.localStorage.setItem(
            PROFILE_CACHE_KEY,
            JSON.stringify({ ...profile, phone: maskPhone(profile.phone), photoUrl: null })
        );
    } catch {
        // A refused write loses the instant profile, never the page.
    }
}

export interface AccountPageProps {
    sync: TelegramIndexStatus | null;
    syncing: boolean;
    onSyncNow: () => void;
    autoSync: boolean;
    onAutoSyncChange: (next: boolean) => void;
    totals: IndexTotals | null;
    /** Desktop folder sync (Tauri shell only). Null while the driver is starting. */
    desktopSync?: DesktopSyncCardProps | null;
}

export function AccountPage(props: AccountPageProps) {
    // Batch 4I item 5: show last visit's profile at once. The live fetch
    // below still runs and replaces it — the cache only covers the wait,
    // it never stands in for the live check.
    const [profile, setProfile] = useState<ProfileState>(() => {
        const cached = typeof window === 'undefined' ? null : readCachedProfile();
        return cached ? { kind: 'ready', profile: cached, stale: true } : { kind: 'loading' };
    });

    useEffect(() => {
        let cancelled = false;
        let photoUrl: string | null = null;
        void (async () => {
            try {
                // Dynamic like the upload path in FilesPage: mtcute stays out of
                // the entry chunk; the drive already pulls it in statically.
                const { getMtprotoClient } = await import('@/lib/mtprotoPort');
                const { tg } = await getMtprotoClient();
                // Live call, not the cached row: a revoked key must not render
                // a profile for a session Telegram no longer accepts.
                const me = await tg.getMe();
                const base = profileFromUser(me);
                if (cancelled) return;
                setProfile({ kind: 'ready', profile: { ...base, photoUrl: null } });
                writeCachedProfile(base);
                try {
                    const photos = await tg.getProfilePhotos('self', { limit: 1 });
                    const first = photos[0];
                    if (!first) return;
                    const bytes = await tg.downloadAsBuffer(first);
                    photoUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
                    if (!cancelled) setProfile({ kind: 'ready', profile: { ...base, photoUrl } });
                } catch {
                    // No photo, or the photo could not be read: the initials
                    // avatar stays. A missing photo is not a failed page.
                }
            } catch (err) {
                if (!cancelled) {
                    // A failed live refresh must not take away the cached
                    // profile: it is still the last thing Telegram said,
                    // and the page says the refresh failed instead.
                    setProfile((current) =>
                        current.kind === 'ready'
                            ? { ...current, stale: true, refreshFailed: true }
                            : {
                                  kind: 'error',
                                  message: err instanceof Error ? err.message : String(err),
                              }
                    );
                }
            }
        })();
        return () => {
            cancelled = true;
            if (photoUrl) URL.revokeObjectURL(photoUrl);
        };
    }, []);

    return <AccountView profile={profile} {...props} />;
}

export function AccountView({
    profile,
    sync,
    syncing,
    onSyncNow,
    autoSync,
    onAutoSyncChange,
    totals,
    desktopSync,
}: AccountPageProps & { profile: ProfileState }) {
    // Batch 4I item 3: all-zero totals are only facts once the channel
    // sync has settled. On a first load with an empty mirror the totals
    // read zeros while the reconcile is still running — rendering "0 files
    // · 0 B stored" then is a lie the Home view contradicts a moment
    // later, so zeros stay a loading state until the sync confirms them.
    const totalsUnconfirmed =
        totals !== null &&
        (totals.files === 0 &&
            totals.folders === 0 &&
            totals.bytes === 0 &&
            totals.trashedBytes === 0 &&
            totals.uploading === 0 &&
            (totals.trashedFiles ?? 0) === 0 &&
            (totals.trashedFolders ?? 0) === 0) &&
        (sync === null || sync.syncing === true);
    const totalsReady = totals !== null && !totalsUnconfirmed;
    // Batch 4I item 3: whether Trash holds anything is a COUNT, not a
    // byte sum — a trashed folder holds 0 B and still counts.
    const trashedCount = totals ? (totals.trashedFiles ?? 0) + (totals.trashedFolders ?? 0) : 0;

    return (
        <div className="hc-account">
            <section className="hc-account-card hc-account-profile" aria-label="Your profile">
                <h2>Profile</h2>
                {profile.kind === 'loading' && (
                    <p className="hc-account-note" role="status">
                        Loading your profile…
                    </p>
                )}
                {profile.kind === 'error' && (
                    <p className="hc-account-note" role="alert">
                        Could not load your profile: {profile.message} Your files are
                        unaffected — this page only reads who is signed in.
                    </p>
                )}
                {profile.kind === 'ready' && (
                    <>
                        <div className="hc-account-head">
                            {profile.profile.photoUrl ? (
                                <img
                                    className="hc-account-avatar"
                                    src={profile.profile.photoUrl}
                                    alt="Your profile photo"
                                />
                            ) : (
                                <span className="hc-account-avatar" aria-hidden>
                                    {accountInitials(profile.profile.displayName)}
                                </span>
                            )}
                            <div className="min-w-0">
                                <p className="hc-account-name">{profile.profile.displayName}</p>
                                <p className="hc-account-sub">
                                    {profile.profile.username
                                        ? `@${profile.profile.username}`
                                        : 'No username set'}
                                </p>
                                <p className="hc-account-badges">
                                    {profile.profile.isPremium && <span>Premium</span>}
                                    {profile.profile.isVerified && <span>Verified</span>}
                                    {!profile.profile.isPremium && !profile.profile.isVerified && (
                                        <span>Telegram account</span>
                                    )}
                                </p>
                            </div>
                        </div>
                        <dl className="hc-account-rows">
                            <div>
                                <dt>Phone</dt>
                                {/* Batch 4I item 5: only the last four digits,
                                    never the full number in plain text. */}
                                <dd>
                                    {profile.profile.phone
                                        ? maskPhone(profile.profile.phone)
                                        : 'Not shared'}
                                </dd>
                            </div>
                            <div>
                                <dt>Account ID</dt>
                                <dd className="tabular-nums">{profile.profile.id}</dd>
                            </div>
                        </dl>
                        {profile.stale && !profile.refreshFailed && (
                            <p className="hc-account-note" role="status">
                                Showing your profile from your last visit — refreshing it…
                            </p>
                        )}
                        {profile.refreshFailed && (
                            <p className="hc-account-note" role="status">
                                Could not refresh your profile — showing your
                                profile from your last visit. Your files are unaffected.
                            </p>
                        )}
                        <p className="hc-account-note">
                            Your account has no email address, so there is no email to show
                            here. Your photo comes from your account — update it there and
                            it appears here on the next visit.
                        </p>
                    </>
                )}
            </section>

            <section className="hc-account-card hc-account-sync" aria-label="Sync">
                <h2>Sync</h2>
                <label className="hc-account-switch">
                    <input
                        type="checkbox"
                        role="switch"
                        checked={autoSync}
                        onChange={(e) => onAutoSyncChange(e.target.checked)}
                    />
                    <span>Auto-sync</span>
                </label>
                <p className="hc-account-note">
                    With auto-sync on, the drive re-reads your storage when this tab
                    becomes visible and every 5 minutes while it is open — no clicking
                    needed. With it off, only Sync now below re-reads. Either way, sync only
                    re-reads: it never deletes files or folders, and turning it off changes
                    nothing already stored.
                </p>
                <dl className="hc-account-rows">
                    <div>
                        <dt>Last synced</dt>
                        <dd>{sync?.lastSyncAt ? fmtDate(sync.lastSyncAt) : 'Not synced yet'}</dd>
                    </div>
                    <div>
                        <dt>Status</dt>
                        <dd>
                            {sync
                                ? // Batch 4I item 11: while the background
                                  // reconcile is still running, the channel
                                  // has not been found unreachable — it has
                                  // not been reached YET. "Local only" is
                                  // only said once the reconcile has finished
                                  // without reaching it (syncLine's
                                  // connected === false then).
                                  sync.syncing
                                    ? 'Syncing with your storage…'
                                    : syncLine(sync)
                                : 'Sync status is not available yet — it appears once the drive has read your storage.'}
                        </dd>
                    </div>
                </dl>
                <button
                    type="button"
                    onClick={onSyncNow}
                    // Batch 4I item 11: a sync that is not running can
                    // always be retried — including from local-only, where
                    // the retry is the way back. The old `!sync?.connected`
                    // condition left a dead disabled button with no way to
                    // re-reach the channel short of reloading. Only
                    // `sync === null` (the index is not open yet) still
                    // disables it.
                    disabled={syncing || sync === null}
                    className="hc-upload-btn"
                    title="Re-read the index from your storage"
                >
                    <RefreshCw size={15} className={syncing ? 'animate-spin' : ''} aria-hidden />
                    {syncing ? 'Syncing…' : 'Sync now'}
                </button>
            </section>

            {/* Folder sync (Windows sync track, 29 Nov 2026): the real
                driver state, not a promise. The "Sync" card above is the
                Telegram channel re-read; this one is the local folder. */}
            {isTauriShell() && (
                <section className="hc-account-card hc-account-desktop-sync" aria-label="Folder sync">
                    <h2>Folder sync</h2>
                    {desktopSync ? (
                        <>
                            <p className="hc-account-note" role="status">
                                {desktopSyncStatusLine(desktopSync.state)}
                            </p>
                            {desktopSync.state.openError && (
                                <p className="hc-account-note" role="alert">
                                    Your files are unaffected — viewing, playing and downloading
                                    still work.
                                </p>
                            )}
                            {/* Seam health (Track A, 29 Nov 2026): the
                                bridge/seam status line, between the status
                                text and the rows. */}
                            <SeamStatus />
                            <dl className="hc-account-rows">
                                <div>
                                    <dt>Folder</dt>
                                    {/* 29 Nov 2026: `break-all` wrapped this
                                        path one character per line while the
                                        card was a ~10 px sliver. It now
                                        truncates with an ellipsis
                                        (hc-account-path); the full path is
                                        the cell's title. */}
                                    <dd
                                        className="hc-account-path"
                                        title={desktopSync.state.root || undefined}
                                    >
                                        {desktopSync.state.root || 'Not set yet'}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Pending</dt>
                                    <dd>
                                        {/* `?? 0`: 29 Nov 2026 the card showed a bare
                                            "operations" with no number while the engine was
                                            down — React renders `{undefined}` as nothing.
                                            The driver also coerces non-finite counts to 0;
                                            this is the last line of defence. */}
                                        {desktopSync.state.pendingOps ?? 0} operation
                                        {(desktopSync.state.pendingOps ?? 0) === 1 ? '' : 's'}
                                    </dd>
                                </div>
                                {desktopSync.state.lastConvergedAt && (
                                    <div>
                                        <dt>Last checked</dt>
                                        <dd>{fmtDate(desktopSync.state.lastConvergedAt)}</dd>
                                    </div>
                                )}
                            </dl>
                            {/* Watched folders (Windows round 2 item 5):
                                folders the user registered after a folder
                                upload. New files added to them upload
                                automatically into the matching remote folder;
                                convergence never downloads them into the
                                sync folder. Removing one stops future
                                uploads — its files stay in HCloud. */}
                            {desktopSync.state.watchedFolders.length > 0 && (
                                <div className="hc-account-watched">
                                    <h3>Synced folders</h3>
                                    <p className="hc-account-note">
                                        New files added to these folders upload automatically.
                                    </p>
                                    <ul>
                                        {desktopSync.state.watchedFolders.map((w) => (
                                            <li key={w.path}>
                                                <span
                                                    className="hc-account-path"
                                                    title={w.path}
                                                >
                                                    {w.path}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        desktopSync.onUnregisterWatchedFolder(w.path)
                                                    }
                                                    aria-label={`Stop syncing ${w.path}`}
                                                >
                                                    Remove
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            {desktopSync.conflicts.length > 0 && (
                                <div className="hc-account-conflicts">
                                    <h3>
                                        {desktopSync.conflicts.length} conflict
                                        {desktopSync.conflicts.length === 1 ? '' : 's'} — choose
                                        what to keep
                                    </h3>
                                    <ul>
                                        {desktopSync.conflicts.map((conflict) => (
                                            <li key={conflict.id}>
                                                <p className="break-all">{conflict.local_path}</p>
                                                <div className="hc-account-conflict-actions">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            desktopSync.onResolveConflict(
                                                                conflict.id,
                                                                'keep_both'
                                                            )
                                                        }
                                                    >
                                                        Keep both
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            desktopSync.onResolveConflict(
                                                                conflict.id,
                                                                'keep_local'
                                                            )
                                                        }
                                                    >
                                                        Keep local
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            desktopSync.onResolveConflict(
                                                                conflict.id,
                                                                'keep_remote'
                                                            )
                                                        }
                                                    >
                                                        Keep remote
                                                    </button>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                    <p className="hc-account-note">
                                        Keep both saves your local file under a conflicted-copy
                                        name and downloads the remote version. Nothing is
                                        overwritten until you choose.
                                    </p>
                                </div>
                            )}
                            <label className="hc-account-switch">
                                <input
                                    type="checkbox"
                                    role="switch"
                                    checked={!desktopSync.state.paused}
                                    onChange={(e) => {
                                        if (e.target.checked) desktopSync.onResume();
                                        else desktopSync.onPause();
                                    }}
                                />
                                <span>{desktopSync.state.paused ? 'Paused' : 'Syncing'}</span>
                            </label>
                            <button
                                type="button"
                                onClick={desktopSync.onSyncNow}
                                disabled={desktopSync.state.paused}
                                className="hc-upload-btn"
                                title="Re-scan the folder and sync now"
                            >
                                <RefreshCw size={15} aria-hidden />
                                Sync folder now
                            </button>
                            <p className="hc-account-note">
                                Files in this folder sync both ways with your storage.
                                A folder rename syncs as one rename per file inside it.
                            </p>
                            {/* Tray / background running (Track C, 29 Nov
                                2026): closing the window hides it to the
                                tray and sync keeps running while this is
                                on. */}
                            <TraySetting />
                        </>
                    ) : (
                        <p className="hc-account-note" role="status">
                            Starting folder sync…
                        </p>
                    )}
                </section>
            )}

            <section className="hc-account-card hc-account-storage" aria-label="Storage">
                <h2>Storage</h2>
                {totalsReady && totals ? (
                    <>
                        <dl className="hc-account-rows">
                            <div>
                                <dt>Stored</dt>
                                {/* Batch 4I item 10: no percentage. There is
                                    no quota, so a percent is a share of
                                    nothing — "13.2 GB · 100%" claimed a
                                    limit that does not exist. */}
                                <dd>{fmtBytes(totals.bytes)}</dd>
                            </div>
                            <div>
                                <dt>Trash</dt>
                                <dd>
                                    {trashedCount > 0
                                        ? `${fmtBytes(totals.trashedBytes)} · ${trashedCount} item${trashedCount === 1 ? '' : 's'} in Trash`
                                        : 'nothing in Trash'}
                                </dd>
                            </div>
                            <div>
                                <dt>Files</dt>
                                <dd>
                                    {totals.files} file{totals.files === 1 ? '' : 's'} ·{' '}
                                    {totals.folders} folder{totals.folders === 1 ? '' : 's'}
                                </dd>
                            </div>
                        </dl>
                        <p className="hc-account-note">
                            {fmtBytes(totals.bytes)} stored in your storage. No storage
                            limit: your files live in your own storage, which has no quota — so
                            there is no percentage to show.
                        </p>
                        <p className="hc-account-note">
                            {trashedCount > 0
                                ? `${fmtBytes(totals.trashedBytes)} in Trash — still held in your storage, not reclaimed`
                                : 'nothing in Trash'}
                        </p>
                    </>
                ) : (
                    <p className="hc-account-note">Storage totals are still loading.</p>
                )}
            </section>
        </div>
    );
}
