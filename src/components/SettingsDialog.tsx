import { useEffect, useState } from 'react';
import { HardDrive, Lock, LogOut, X } from 'lucide-react';
import { useOptionalTheme } from '@/components/ThemeProvider';
import {
    changeSessionPin,
    getLockStatus,
    lockSession,
    removeSessionPin,
    SESSION_LOCK_CHANGED_EVENT,
    setSessionPin,
    type LockStatus,
} from '@/lib/mtprotoPort';
import {
    FILES_PLAINTEXT_NOTE,
    PIN_NEVER_LEAVES_DEVICE,
    PinSetupDialog,
    SESSION_LOCK_STRENGTH_COPY,
    type PinSetupAction,
    type PinSetupMode,
} from '@/components/PinSetupDialog';

/**
 * Settings (audit #7) — the first production sign-out surface.
 *
 * Before this, ending a session was only possible from the dev-only lab page:
 * on a shared or lost device the user could not end the session from the app
 * at all. This dialog wires the existing core (`resetLocalSession` in
 * mtprotoPort.ts) — it does not re-implement reset. With no PIN lock set, the
 * session is stored unencrypted on this device, so the dialog says so plainly
 * and offers the lock; "sign out" stays the honest control on a device the
 * user does not fully control.
 *
 * Two sign-out choices, because they delete different things:
 *  - keep: end the Telegram session; files stay in the account's channel and
 *    come back on the next sign-in. This device forgets the session.
 *  - wipe: the same, plus this browser's HCloud preferences and caches are
 *    erased too — for a shared device.
 *
 * Batch 4I item 12: the dialog was almost empty (warning, one storage line,
 * sign out). It now surfaces the preferences that already exist — appearance
 * (theme), row density and auto-sync — instead of leaving the user to find
 * them scattered around the page, and says plainly what has no setting.
 *
 * S0 session lock (opt-in, off by default, one control in Settings): the
 * "stored unencrypted" warning is replaced by a Session lock section. When
 * no lock exists it offers to enable one and says plainly the session key
 * is still unencrypted; when a lock exists it shows the honest strength
 * copy (a short PIN will not stop a determined attacker) and one line
 * stating files, thumbnails and the file list stay unencrypted — the
 * remaining half of audit Critical #1. The lock is per device; no PIN is
 * ever synced, backed up or sent anywhere.
 *
 * The preferences are controlled when the page passes them (density /
 * autoSync / theme + change handlers); otherwise the dialog manages them
 * itself against the same localStorage keys the page reads
 * (`hcloud-density-v1`, `hcloud:auto-sync-v1`, `hcloud-theme`), so the
 * dialog stays usable — and testable — on its own. A density change made
 * here also updates the page's `data-density` attribute at once, so it
 * applies live without a reload; theme goes through the ThemeProvider when
 * one is present and falls back to the stored value otherwise.
 *
 * The lock section follows the same controlled/uncontrolled pattern:
 * pass lockStatus + onEnable / onChangePin / onRemovePin / onLock and the
 * parent owns the lock dialogs; omit them and the dialog reads the status
 * from the mtprotoPort page API itself, opens its own PinSetupDialog, and
 * re-reads the status after every change (and when the lock changes in
 * another tab, via SESSION_LOCK_CHANGED_EVENT).
 */
export type SignOutMode = 'keep' | 'wipe';
export type DensityPreference = 'comfortable' | 'compact';
export type ThemePreference = 'system' | 'light' | 'dark';

const DENSITY_STORAGE_KEY = 'hcloud-density-v1';
const AUTO_SYNC_STORAGE_KEY = 'hcloud:auto-sync-v1';
const THEME_STORAGE_KEY = 'hcloud-theme';

function readStored(key: string): string | null {
    try {
        if (typeof window === 'undefined') return null;
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeStored(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        /* a refused write loses the preference, never the dialog */
    }
}

function readDensity(): DensityPreference {
    return readStored(DENSITY_STORAGE_KEY) === 'compact' ? 'compact' : 'comfortable';
}

function readAutoSync(): boolean {
    return readStored(AUTO_SYNC_STORAGE_KEY) !== 'off';
}

function readTheme(): ThemePreference {
    const stored = readStored(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

/** Apply a density choice to the live page at once (the page owns this attribute). */
function applyDensityLive(density: DensityPreference): void {
    try {
        document.querySelector('.hc-app')?.setAttribute('data-density', density);
    } catch {
        /* no page root (tests, SSR) — the stored value still applies on load */
    }
}

const BUILD_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A build stamp a person can read: "28 Nov 2026, 04:31 UTC" instead of the
 * raw "2026-11-28T04:31:13.112Z". Formatted in UTC so the same build reads
 * the same everywhere; an unparseable stamp is returned unchanged rather
 * than replaced with an invented date. The full ISO stamp stays in the
 * line's title attribute, so a version check can still quote it exactly.
 */
export function formatBuildTime(iso: string): string {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return iso;
    const d = new Date(t);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${d.getUTCDate()} ${BUILD_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

export function SettingsDialog({
    onClose,
    onSignOut,
    signingOut,
    storageLine,
    density: densityProp,
    onDensityChange,
    autoSync: autoSyncProp,
    onAutoSyncChange,
    theme: themeProp,
    onThemeChange,
    lockStatus: lockStatusProp,
    onEnable,
    onChangePin,
    onRemovePin,
    onLock,
}: {
    onClose: () => void;
    onSignOut: (mode: SignOutMode) => void;
    signingOut: boolean;
    storageLine?: string;
    /** Row density; uncontrolled (localStorage-backed) when omitted. */
    density?: DensityPreference;
    onDensityChange?: (density: DensityPreference) => void;
    /** Background re-read; uncontrolled (localStorage-backed) when omitted. */
    autoSync?: boolean;
    onAutoSyncChange?: (autoSync: boolean) => void;
    /** Appearance; uncontrolled (localStorage-backed) when omitted. */
    theme?: ThemePreference;
    onThemeChange?: (theme: ThemePreference) => void;
    /** Session lock; uncontrolled (page-API-backed) when omitted. */
    lockStatus?: LockStatus;
    /** Open the PIN setup (controlled mode); omitted opens the dialog itself. */
    onEnable?: () => void;
    /** Open the PIN change (controlled mode); omitted opens the dialog itself. */
    onChangePin?: () => void;
    /** Open the PIN removal (controlled mode); omitted opens the dialog itself. */
    onRemovePin?: () => void;
    /** Lock the session now (controlled mode); omitted locks via the page API. */
    onLock?: () => void;
}) {
    // The theme lives in a provider above the app; the dialog is also
    // rendered on its own in tests, where there is no provider — useTheme
    // throws there, so use the non-throwing useOptionalTheme and fall back
    // to the stored value instead of crashing. (A hook inside try/catch
    // reads as a conditional hook to the linter, so the try/catch form is
    // not an option — this was the one ESLint error blocking the gate.)
    const themeApi = useOptionalTheme();

    const [storedDensity, setStoredDensity] = useState<DensityPreference>(readDensity);
    const [storedAutoSync, setStoredAutoSync] = useState<boolean>(readAutoSync);
    const [storedTheme, setStoredTheme] = useState<ThemePreference>(readTheme);

    // Session lock (S0), same controlled/uncontrolled pattern as the
    // preferences above. storedLock is null until the page API has been
    // read (uncontrolled) or a local lock change has re-read it; a locally
    // read status wins over the prop, so the section updates at once after
    // an enable / change / remove made from inside this dialog.
    const [storedLock, setStoredLock] = useState<LockStatus | null>(null);
    const [lockLoadError, setLockLoadError] = useState<string | null>(null);
    const [lockActionError, setLockActionError] = useState<string | null>(null);
    const [pinDialog, setPinDialog] = useState<PinSetupMode | null>(null);
    const lock = storedLock ?? lockStatusProp ?? null;

    // Track D: Escape closes the dialog (desktop key, and the Android back
    // button, which nativeShell.ts delivers as a synthetic Escape). Skipped
    // while the PIN sub-dialog is open — it owns Escape then, and closing
    // both at once would lose the sub-dialog's state.
    useEffect(() => {
        if (pinDialog !== null) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [pinDialog, onClose]);

    useEffect(() => {
        // Controlled: the parent owns the status; nothing to read.
        if (lockStatusProp !== undefined) return;
        let cancelled = false;
        const refresh = async () => {
            try {
                const next = await getLockStatus();
                if (!cancelled) {
                    setStoredLock(next);
                    setLockLoadError(null);
                }
            } catch (err) {
                // Never claim a lock state that was not read: show the
                // failure instead of the enable CTA or the locked copy.
                if (!cancelled) {
                    setLockLoadError(err instanceof Error ? err.message : String(err));
                }
            }
        };
        void refresh();
        const onChanged = () => void refresh();
        window.addEventListener(SESSION_LOCK_CHANGED_EVENT, onChanged);
        return () => {
            cancelled = true;
            window.removeEventListener(SESSION_LOCK_CHANGED_EVENT, onChanged);
        };
    }, [lockStatusProp]);

    const refreshLock = async () => {
        const next = await getLockStatus();
        setStoredLock(next);
    };

    const openSetup = () => {
        if (onEnable) {
            onEnable();
            return;
        }
        setLockActionError(null);
        setPinDialog('setup');
    };

    const openChange = () => {
        if (onChangePin) {
            onChangePin();
            return;
        }
        setLockActionError(null);
        setPinDialog('change');
    };

    const openRemove = () => {
        if (onRemovePin) {
            onRemovePin();
            return;
        }
        setLockActionError(null);
        setPinDialog('remove');
    };

    const lockNow = async () => {
        if (onLock) {
            onLock();
            return;
        }
        setLockActionError(null);
        try {
            await lockSession();
            await refreshLock();
        } catch (err) {
            setLockActionError(err instanceof Error ? err.message : String(err));
        }
    };

    /** Maps a confirmed PIN dialog action onto the page API, then re-reads. */
    const handlePinConfirm = async (action: PinSetupAction) => {
        if (action.kind === 'setup') {
            await setSessionPin(action.pin);
        } else if (action.kind === 'change') {
            await changeSessionPin(action.oldPin, action.newPin);
        } else {
            await removeSessionPin(action.pin);
        }
        await refreshLock();
    };

    const density = densityProp ?? storedDensity;
    const autoSync = autoSyncProp ?? storedAutoSync;
    const theme = themeProp ?? themeApi?.theme ?? storedTheme;

    const applyDensity = (next: DensityPreference) => {
        if (onDensityChange) {
            onDensityChange(next);
            return;
        }
        setStoredDensity(next);
        writeStored(DENSITY_STORAGE_KEY, next);
        applyDensityLive(next);
    };

    const applyAutoSync = (next: boolean) => {
        if (onAutoSyncChange) {
            onAutoSyncChange(next);
            return;
        }
        setStoredAutoSync(next);
        writeStored(AUTO_SYNC_STORAGE_KEY, next ? 'on' : 'off');
    };

    const applyTheme = (next: ThemePreference) => {
        if (onThemeChange) {
            onThemeChange(next);
            return;
        }
        if (themeApi) {
            themeApi.setTheme(next);
            return;
        }
        setStoredTheme(next);
        writeStored(THEME_STORAGE_KEY, next);
    };

    const togglePressed = (pressed: boolean) =>
        `btn-sm-ghost${pressed ? ' !border-primary/60 !bg-primary/10 font-semibold' : ''}`;

    return (
        <>
            <div className="modal-backdrop">
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="hc-settings-title"
                    className="hc-dialog card-premium w-full max-w-md p-6"
                >
                <div className="flex items-start justify-between gap-3">
                    <h2 id="hc-settings-title" className="hc-dialog-title">Settings</h2>
                    <button type="button" onClick={onClose} className="icon-btn" aria-label="Close settings">
                        <X size={15} />
                    </button>
                </div>

                <h3 className="mt-5 text-xs font-semibold">Session lock</h3>
                {lock === null ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                        {lockLoadError
                            ? `Could not check the session lock: ${lockLoadError}`
                            : 'Checking session lock…'}
                    </p>
                ) : lock.hasEnvelope ? (
                    <div className="mt-1">
                        <p className="flex items-center gap-1.5 text-[11px] font-semibold">
                            <Lock size={12} aria-hidden /> Session locked with a PIN
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                            {SESSION_LOCK_STRENGTH_COPY}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                            {PIN_NEVER_LEAVES_DEVICE}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                            {FILES_PLAINTEXT_NOTE}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                            <button type="button" onClick={openChange} className="btn-sm-ghost">
                                Change PIN
                            </button>
                            <button type="button" onClick={openRemove} className="btn-sm-ghost">
                                Remove PIN
                            </button>
                            {!lock.locked && (
                                <button
                                    type="button"
                                    onClick={() => void lockNow()}
                                    className="btn-sm-ghost"
                                >
                                    Lock now
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="mt-1">
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                            Your session key is stored unencrypted on this device. Lock it
                            with a PIN so someone who copies this device&apos;s data cannot
                            use your account.
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                            {PIN_NEVER_LEAVES_DEVICE}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                            {FILES_PLAINTEXT_NOTE}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                            <button type="button" onClick={openSetup} className="btn-sm-ghost">
                                <Lock size={13} aria-hidden />
                                Lock session with a PIN
                            </button>
                        </div>
                    </div>
                )}
                {lockActionError && (
                    <p role="alert" className="notice notice-danger mt-3 text-xs">
                        {lockActionError}
                    </p>
                )}

                {storageLine && (
                    <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <HardDrive size={13} aria-hidden /> {storageLine}
                    </p>
                )}

                <h3 className="mt-5 text-xs font-semibold">Preferences</h3>
                <p className="mt-1 text-[11px] text-muted-foreground">
                    These live in this browser only — they do not follow your account to
                    another device.
                </p>

                <div className="mt-3">
                    <p className="text-[11px] font-semibold text-muted-foreground">Appearance</p>
                    <div role="group" aria-label="Appearance" className="mt-1.5 flex flex-wrap gap-1.5">
                        {(['system', 'light', 'dark'] as const).map((option) => (
                            <button
                                key={option}
                                type="button"
                                aria-pressed={theme === option}
                                onClick={() => applyTheme(option)}
                                className={togglePressed(theme === option)}
                            >
                                {option === 'system' ? 'System' : option === 'light' ? 'Light' : 'Dark'}
                            </button>
                        ))}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                        System follows your device.
                    </p>
                </div>

                <div className="mt-3">
                    <p className="text-[11px] font-semibold text-muted-foreground">Row density</p>
                    <div role="group" aria-label="Row density" className="mt-1.5 flex flex-wrap gap-1.5">
                        <button
                            type="button"
                            aria-pressed={density === 'comfortable'}
                            onClick={() => applyDensity('comfortable')}
                            className={togglePressed(density === 'comfortable')}
                        >
                            Comfortable
                        </button>
                        <button
                            type="button"
                            aria-pressed={density === 'compact'}
                            onClick={() => applyDensity('compact')}
                            className={togglePressed(density === 'compact')}
                        >
                            Compact
                        </button>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                        Compact rows are 44px; touch stays at 56px.
                    </p>
                </div>

                <div className="mt-3">
                    <button
                        type="button"
                        role="switch"
                        aria-checked={autoSync}
                        onClick={() => applyAutoSync(!autoSync)}
                        className="flex w-full items-center justify-between gap-3 text-left"
                    >
                        <span>
                            <span className="block text-[11px] font-semibold text-muted-foreground">Auto-sync</span>
                            <span className="mt-0.5 block text-[11px] text-muted-foreground">
                                Re-reads your storage every 5 minutes while it is on.
                                Turn it off to sync by hand.
                            </span>
                        </span>
                        <span
                            aria-hidden
                            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${autoSync ? 'bg-primary' : 'bg-muted'}`}
                        >
                            <span
                                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${autoSync ? 'left-[18px]' : 'left-0.5'}`}
                            />
                        </span>
                    </button>
                </div>

                <p className="mt-4 text-[11px] text-muted-foreground">
                    Sharing, storage and notifications have no settings yet — share a file
                    from its Details pane or the viewer.
                </p>

                <h3 className="mt-5 text-xs font-semibold">Sign out</h3>
                <p className="mt-1 text-[11px] text-muted-foreground">
                    Your files stay in your storage either way — signing out only
                    forgets the session on this device. Sign in again to see them.
                </p>
                <div className="mt-3 flex flex-col gap-2">
                    <button
                        type="button"
                        data-signout="keep"
                        disabled={signingOut}
                        onClick={() => onSignOut('keep')}
                        className="btn-sm-ghost justify-start"
                    >
                        <LogOut size={13} aria-hidden />
                        {signingOut ? 'Signing out…' : 'Sign out'}
                    </button>
                    <button
                        type="button"
                        data-signout="wipe"
                        disabled={signingOut}
                        onClick={() => onSignOut('wipe')}
                        className="btn-sm-ghost justify-start !text-destructive"
                    >
                        <LogOut size={13} aria-hidden />
                        {signingOut ? 'Signing out…' : 'Sign out and erase this device’s data'}
                    </button>
                    <p className="text-[11px] text-muted-foreground">
                        Erasing also clears this browser&apos;s HCloud preferences and caches.
                        Use it on a shared device.
                    </p>
                </div>

                {/*
                 * About this build. The stamp used to sit in the page footer, where it
                 * read as debug text left visible; it lives here now, where a version
                 * check belongs. It exists so a closing report can ask Hariom to
                 * "confirm build X" and the app has a way to show it. The visible
                 * date is human-readable ("28 Nov 2026, 04:31 UTC"); the raw ISO
                 * stamp stays in the title attribute for an exact version check.
                 */}
                <p className="hc-build" title={`Built ${__BUILD_TIME__} · commit ${__BUILD_SHA__}`}>
                    Build {__BUILD_SHA__} · {formatBuildTime(__BUILD_TIME__)}
                </p>
                </div>
            </div>
            {pinDialog !== null && (
                <PinSetupDialog
                    mode={pinDialog}
                    onClose={() => setPinDialog(null)}
                    onConfirm={(action) => handlePinConfirm(action)}
                />
            )}
        </>
    );
}
