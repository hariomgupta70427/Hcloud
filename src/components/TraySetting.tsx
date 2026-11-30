import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauriShell } from '@/lib/tauriShell';

/**
 * "Run in background / minimise to tray" (Track C, 29 Nov 2026).
 *
 * Standalone control — the parent wires it into Settings/Account. It is
 * only the control: the setting itself is owned by Rust
 * (`src-tauri/src/tray.rs`, `TrayState`, persisted to `tray.json` in the
 * app config dir, default ON), because the close handler reads it from
 * managed state and no JS runs before a close needs the value.
 *
 * Behaviour: ON (the default) means closing the HCloud window hides it
 * to the system tray and folder sync keeps running; the app quits only
 * via the tray menu Quit (or the Quit button in the status window). OFF
 * means closing the window quits the app as today.
 *
 * Tauri-gated: outside the desktop shell it renders nothing. A failed
 * save reverts the switch and says so — the Rust command fails when the
 * value cannot be persisted, so the toggle cannot claim a setting a
 * restart would revert.
 */
export interface TraySettingApi {
    get(): Promise<boolean>;
    set(enabled: boolean): Promise<void>;
}

function defaultTraySettingApi(): TraySettingApi {
    return {
        get: () => invoke<boolean>('tray_get_minimise_to_tray', {}),
        set: (enabled: boolean) =>
            invoke<void>('tray_set_minimise_to_tray', { enabled }),
    };
}

export function TraySetting({ api }: { api?: TraySettingApi } = {}) {
    const [resolvedApi] = useState<TraySettingApi | null>(() => {
        if (api) return api;
        if (!isTauriShell()) return null;
        return defaultTraySettingApi();
    });
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [saveError, setSaveError] = useState(false);

    useEffect(() => {
        if (!resolvedApi) return;
        let cancelled = false;
        void resolvedApi
            .get()
            .then((value) => {
                if (!cancelled) setEnabled(value);
            })
            .catch(() => {
                // Unreadable means "unknown", not OFF: fall back to the
                // default ON rather than showing the app quits on close.
                if (!cancelled) setEnabled(true);
            });
        return () => {
            cancelled = true;
        };
    }, [resolvedApi]);

    if (!resolvedApi) return null;

    const onToggle = async () => {
        if (enabled === null) return;
        const next = !enabled;
        setEnabled(next);
        setSaveError(false);
        try {
            await resolvedApi.set(next);
        } catch {
            setEnabled(!next);
            setSaveError(true);
        }
    };

    return (
        <div className="mt-3">
            <button
                type="button"
                role="switch"
                aria-checked={enabled ?? true}
                disabled={enabled === null}
                onClick={() => void onToggle()}
                className="flex w-full items-center justify-between gap-3 text-left"
            >
                <span>
                    <span className="block text-[11px] font-semibold text-muted-foreground">
                        Run in background
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        Closing the HCloud window keeps it running in the system tray, so folder
                        sync continues. Turn it off to quit the app when the window closes.
                    </span>
                </span>
                <span
                    aria-hidden
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                        enabled ? 'bg-primary' : 'bg-muted'
                    }`}
                >
                    <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                            enabled ? 'left-[18px]' : 'left-0.5'
                        }`}
                    />
                </span>
            </button>
            {saveError && (
                <p role="alert" className="mt-1 text-[11px] text-destructive">
                    Could not save this setting — it will reset when the app restarts.
                </p>
            )}
        </div>
    );
}
