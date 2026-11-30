//! System tray + close-to-tray + small status window (Track C, 29 Nov 2026).
//!
//! The user's report: closing the app ends the process, so folder sync
//! stops and the next launch has to re-open the engine. The tray keeps one
//! long-lived process instead, Mega/Drive-style:
//!
//! * a tray icon (the bundled app icon — no new asset) with a menu:
//!   Show HCloud, Sync status, Open sync folder, Pause/Resume sync, Quit;
//! * closing the main window hides it to the tray and keeps the app +
//!   sync engine running; the app quits ONLY via the tray menu Quit (or
//!   the Quit button in the status window, or the setting below turned
//!   off, in which case closing the main window exits the process —
//!   `app.exit(0)` is called explicitly, because the runtime only exits
//!   when the last window is destroyed, and the hidden status window
//!   would otherwise strand a windowless process);
//! * the status window is a second window (`tray` in `tauri.conf.json`)
//!   loading the `/tray` route of the same `dist/` — never a second
//!   frontend — and it reads the engine through the existing
//!   `sync_status` / `sync_list_files` / `sync_stop` / `sync_start`
//!   commands, never a second sync-status source.
//!
//! The "Run in background / minimise to tray" setting is owned HERE, not
//! by the web app: `TrayState` is managed state, persisted to
//! `tray.json` in the app config dir, default ON. The web control
//! (`src/components/TraySetting.tsx`) only reads/writes it through the
//! `tray_get_minimise_to_tray` / `tray_set_minimise_to_tray` commands, so
//! the toggle cannot drift from what closing actually does. No JS runs
//! before the close handler needs the value, and no startup sync is
//! needed.
//!
//! Wiring (parent applies — this file only defines it):
//! * `main.rs`: `mod tray;`, call `tray::build_tray(app.handle())` in
//!   `.setup()` after the engine state is managed, add
//!   `.on_window_event(|w, e| tray::handle_window_event(w, e))`, and
//!   register the five `tray_*` commands in the one `generate_handler!`.
//! * `tauri.conf.json`: the `tray` window entry (label `tray`, url
//!   `tray`, hidden, `skipTaskbar`, `useHttpsScheme`).
//! * `capabilities/default.json`: add `"tray"` to `windows`.
//! * `src/App.tsx`: the `/tray` route rendering `TrayStatusPage`.
//!
//! What is NOT done here: single-instance enforcement. A second launch
//! while the app sits in the tray still starts a second process that
//! opens the same state DB (see the flakiness note in
//! `src-tauri/tests/engine_open_flakiness.rs`). Close-to-tray removes
//! the close → relaunch churn that triggers it most often, but the full
//! fix is a single-instance guard — a follow-up for the parent.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    image::Image,
    menu::{Menu, MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Runtime, State, Window, WindowEvent,
};

use hcloud::SyncEngineState;

/// Id of the tray icon (and the key `tray_by_id` looks it up by).
pub const TRAY_ID: &str = "hcloud-tray";
/// Label of the main window in `tauri.conf.json`.
pub const MAIN_WINDOW_LABEL: &str = "main";
/// Label of the status window in `tauri.conf.json`.
pub const TRAY_WINDOW_LABEL: &str = "tray";

/// Menu item ids. The ids are the contract with the JS side only in the
/// sense that nothing else needs them — the menu is built and handled
/// entirely here.
pub const MENU_SHOW_MAIN: &str = "tray-show-main";
pub const MENU_SHOW_STATUS: &str = "tray-show-status";
pub const MENU_OPEN_FOLDER: &str = "tray-open-folder";
pub const MENU_PAUSE_RESUME: &str = "tray-pause-resume";
pub const MENU_QUIT: &str = "tray-quit";

/// What a tray menu click means. The id ↔ action mapping is pure and
/// unit-tested below, so a renamed label can never silently rewire Quit
/// to mean Show.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayMenuAction {
    ShowMain,
    ShowStatus,
    OpenFolder,
    PauseResume,
    Quit,
}

impl TrayMenuAction {
    pub fn from_menu_id(id: &str) -> Option<Self> {
        match id {
            MENU_SHOW_MAIN => Some(Self::ShowMain),
            MENU_SHOW_STATUS => Some(Self::ShowStatus),
            MENU_OPEN_FOLDER => Some(Self::OpenFolder),
            MENU_PAUSE_RESUME => Some(Self::PauseResume),
            MENU_QUIT => Some(Self::Quit),
            _ => None,
        }
    }

    pub fn menu_id(self) -> &'static str {
        match self {
            Self::ShowMain => MENU_SHOW_MAIN,
            Self::ShowStatus => MENU_SHOW_STATUS,
            Self::OpenFolder => MENU_OPEN_FOLDER,
            Self::PauseResume => MENU_PAUSE_RESUME,
            Self::Quit => MENU_QUIT,
        }
    }

    /// The Pause/Resume item's label follows the engine, not the click:
    /// a running engine offers Pause, a stopped one offers Resume.
    pub fn pause_resume_label(running: bool) -> &'static str {
        if running {
            "Pause sync"
        } else {
            "Resume sync"
        }
    }
}

/// What closing a window does. Pure, unit-tested.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseDecision {
    /// Hide the window; the process (and the sync engine) keeps running.
    HideToTray,
    /// Exit the whole process now.
    QuitApp,
    /// Let the close proceed as normal.
    AllowClose,
}

/// The close rule: the main window hides to the tray while the setting is
/// on and quits the app when it is off; the status window is a popup and
/// never quits the app; anything else is left alone.
pub fn decide_window_close(label: &str, minimise_to_tray: bool) -> CloseDecision {
    match label {
        MAIN_WINDOW_LABEL => {
            if minimise_to_tray {
                CloseDecision::HideToTray
            } else {
                CloseDecision::QuitApp
            }
        }
        TRAY_WINDOW_LABEL => CloseDecision::HideToTray,
        _ => CloseDecision::AllowClose,
    }
}

// ── setting persistence ──────────────────────────────────────────────────

const SETTINGS_FILE_NAME: &str = "tray.json";

fn default_minimise_to_tray() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct TraySettingsFile {
    #[serde(default = "default_minimise_to_tray")]
    minimise_to_tray: bool,
}

pub fn settings_file_path(config_dir: &Path) -> PathBuf {
    config_dir.join(SETTINGS_FILE_NAME)
}

/// Read the persisted setting. Missing, unreadable or corrupt means ON —
/// the default is "run in background", and a bad file must never flip the
/// app to quitting on close.
pub fn load_minimise_to_tray(config_dir: &Path) -> bool {
    let Ok(raw) = std::fs::read_to_string(settings_file_path(config_dir)) else {
        return true;
    };
    let Ok(parsed) = serde_json::from_str::<TraySettingsFile>(&raw) else {
        return true;
    };
    parsed.minimise_to_tray
}

fn save_minimise_to_tray(config_dir: &Path, enabled: bool) -> std::io::Result<()> {
    std::fs::create_dir_all(config_dir)?;
    let raw = serde_json::to_string(&TraySettingsFile {
        minimise_to_tray: enabled,
    })
    .map_err(std::io::Error::other)?;
    std::fs::write(settings_file_path(config_dir), raw)
}

/// Managed state for the tray. `tray_built` records whether the icon was
/// actually created: if the icon could not be built, close-to-tray must
/// not hide the main window into a tray that does not exist.
pub struct TrayState {
    minimise_to_tray: Mutex<bool>,
    tray_built: Mutex<bool>,
    config_dir: PathBuf,
}

impl TrayState {
    pub fn load(app: &AppHandle) -> Self {
        let config_dir = app
            .path()
            .app_config_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        Self::for_dir(config_dir)
    }

    pub fn for_dir(config_dir: PathBuf) -> Self {
        let minimise_to_tray = load_minimise_to_tray(&config_dir);
        Self {
            minimise_to_tray: Mutex::new(minimise_to_tray),
            tray_built: Mutex::new(false),
            config_dir,
        }
    }

    pub fn minimise_to_tray(&self) -> bool {
        *self
            .minimise_to_tray
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    /// The close rule, as one predicate: hide only when the user wants it
    /// AND there is a tray icon to come back through.
    pub fn should_minimise(&self) -> bool {
        self.minimise_to_tray()
            && *self.tray_built.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn set_tray_built(&self) {
        if let Ok(mut guard) = self.tray_built.lock() {
            *guard = true;
        }
    }

    /// Persist first, then update memory: a failed write leaves the old
    /// value in force, so the toggle cannot claim a setting that a
    /// restart would revert.
    pub fn set_minimise(&self, enabled: bool) -> std::io::Result<()> {
        save_minimise_to_tray(&self.config_dir, enabled)?;
        if let Ok(mut guard) = self.minimise_to_tray.lock() {
            *guard = enabled;
        }
        Ok(())
    }
}

// ── tray construction ────────────────────────────────────────────────────

/// The tray icon image: the app's own window icon (the bundled
/// `icons/icon.png`, no new asset). `None` only when no window icon is
/// set — the caller then skips the tray rather than failing startup.
fn tray_icon(app: &AppHandle) -> Option<Image<'_>> {
    app.default_window_icon().cloned()
}

/// Build the menu. `running` comes from the engine (Pause vs Resume);
/// `folder_available` is false when the engine failed to open, in which
/// case Open sync folder is disabled rather than opening nothing.
pub fn build_tray_menu<R: Runtime>(
    app: &AppHandle<R>,
    running: bool,
    folder_available: bool,
) -> tauri::Result<Menu<R>> {
    let show = MenuItemBuilder::with_id(MENU_SHOW_MAIN, "Show HCloud").build(app)?;
    let status = MenuItemBuilder::with_id(MENU_SHOW_STATUS, "Sync status").build(app)?;
    let folder = MenuItemBuilder::with_id(MENU_OPEN_FOLDER, "Open sync folder")
        .enabled(folder_available)
        .build(app)?;
    let pause = MenuItemBuilder::with_id(
        MENU_PAUSE_RESUME,
        TrayMenuAction::pause_resume_label(running),
    )
    .build(app)?;
    let quit = MenuItemBuilder::with_id(MENU_QUIT, "Quit HCloud").build(app)?;
    MenuBuilder::new(app)
        .item(&show)
        .item(&status)
        .item(&folder)
        .item(&pause)
        .separator()
        .item(&quit)
        .build()
}

/// Build the tray icon + menu and manage the setting state. Called from
/// `.setup()` in `main.rs`, after the engine state is managed (the menu's
/// Pause/Resume label and Open-folder enablement read it).
///
/// Never fails startup: a missing icon logs and leaves the app running
/// as today (no tray, closing quits). The close handler reads
/// `TrayState::should_minimise`, which is false until the icon exists.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let state = TrayState::load(app);
    app.manage(state);
    let Some(icon) = tray_icon(app) else {
        eprintln!("[hcloud-tray] no app icon available — running without a tray icon");
        return Ok(());
    };
    let menu = build_tray_menu(app, engine_running(app), engine_root(app).is_some())?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .menu(&menu)
        .tooltip("HCloud — folder sync")
        .on_menu_event(|app, event| {
            if let Some(action) = TrayMenuAction::from_menu_id(event.id().as_ref()) {
                handle_menu_action(app, action);
            }
        })
        .on_tray_icon_event(|tray, event| {
            // Left click opens the status window (Drive-style popup);
            // right click shows the menu (the OS default for a tray menu);
            // double-click opens the main window.
            let app = tray.app_handle();
            match event {
                TrayIconEvent::Click {
                    button,
                    button_state,
                    ..
                } if button == MouseButton::Left
                    && button_state == MouseButtonState::Up =>
                {
                    show_tray_window(app);
                }
                TrayIconEvent::DoubleClick { button, .. }
                    if button == MouseButton::Left =>
                {
                    show_main_window(app);
                }
                _ => {}
            }
        })
        .build(app)?;
    if let Some(state) = app.try_state::<TrayState>() {
        state.set_tray_built();
    }
    Ok(())
}

/// Rebuild the menu after a Pause/Resume toggle, so the item's label
/// follows the engine. Best-effort: a failed rebuild leaves the old
/// menu, whose action still toggles correctly.
pub fn refresh_tray_menu(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    match build_tray_menu(app, engine_running(app), engine_root(app).is_some()) {
        Ok(menu) => {
            let _ = tray.set_menu(Some(menu));
        }
        Err(e) => eprintln!("[hcloud-tray] could not rebuild tray menu: {e}"),
    }
}

// ── window events ────────────────────────────────────────────────────────

/// The `.on_window_event` handler (registered in `main.rs`). Reads the
/// setting from managed state; when the state is missing (tray never
/// wired) the main window quits on close, as today — never hides into a
/// tray that does not exist.
pub fn handle_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        let minimise = window
            .try_state::<TrayState>()
            .map(|s| s.should_minimise())
            .unwrap_or(false);
        match decide_window_close(window.label(), minimise) {
            CloseDecision::HideToTray => {
                api.prevent_close();
                let _ = window.hide();
            }
            CloseDecision::QuitApp => {
                // Explicit exit: the runtime only exits when the last
                // window is destroyed, and the hidden status window would
                // otherwise strand a windowless process.
                window.app_handle().exit(0);
            }
            CloseDecision::AllowClose => {}
        }
    }
}

// ── menu actions ─────────────────────────────────────────────────────────

fn engine_running(app: &AppHandle) -> bool {
    app.try_state::<SyncEngineState>()
        .and_then(|s| s.require().ok().map(|e| e.is_running()))
        .unwrap_or(false)
}

fn engine_root(app: &AppHandle) -> Option<PathBuf> {
    app.try_state::<SyncEngineState>()
        .and_then(|s| s.require().ok().map(|e| e.root()))
}

/// Show the main window (and restore it if minimised).
pub fn show_main_window(app: &AppHandle) {
    match app.get_webview_window(MAIN_WINDOW_LABEL) {
        Some(win) => {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
        None => eprintln!("[hcloud-tray] main window is gone; cannot show it"),
    }
}

/// Show the status window. It is created hidden (`visible: false` in
/// `tauri.conf.json`) and only ever shown from here.
pub fn show_tray_window(app: &AppHandle) {
    match app.get_webview_window(TRAY_WINDOW_LABEL) {
        Some(win) => {
            let _ = win.show();
            let _ = win.set_focus();
        }
        None => eprintln!(
            "[hcloud-tray] status window is not configured (no 'tray' window in tauri.conf.json)"
        ),
    }
}

fn handle_menu_action(app: &AppHandle, action: TrayMenuAction) {
    match action {
        TrayMenuAction::ShowMain => show_main_window(app),
        TrayMenuAction::ShowStatus => show_tray_window(app),
        TrayMenuAction::OpenFolder => {
            if let Some(root) = engine_root(app) {
                if let Err(e) = open_folder(&root) {
                    eprintln!("[hcloud-tray] could not open sync folder: {e}");
                }
            }
        }
        TrayMenuAction::PauseResume => {
            // Engine-level toggle, the same stop/start the driver's
            // pause/resume use. Caveat, documented in the status window:
            // the main window's driver keeps its own `paused` flag, so
            // pausing here and resuming there (or the reverse) can leave
            // the Account card's word ("Paused") behind the engine's
            // state until the next driver tick. The engine is the truth;
            // the card catches up on its next status event.
            if let Some(state) = app.try_state::<SyncEngineState>() {
                if let Ok(engine) = state.require() {
                    if engine.is_running() {
                        engine.stop();
                    } else if let Err(e) = engine.start() {
                        eprintln!("[hcloud-tray] could not restart folder sync: {e}");
                    }
                    refresh_tray_menu(app);
                }
            }
        }
        TrayMenuAction::Quit => app.exit(0),
    }
}

// ── folders ──────────────────────────────────────────────────────────────

/// Open a folder in the OS file manager. Only a real directory is
/// opened — a missing or non-directory path is refused before any
/// process is spawned.
pub fn open_folder(path: &Path) -> Result<(), String> {
    if !path.is_dir() {
        return Err(format!(
            "sync folder is not a directory: {}",
            path.display()
        ));
    }
    #[cfg(target_os = "windows")]
    let spawned = Command::new("explorer").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let spawned = Command::new("open").arg(path).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let spawned = Command::new("xdg-open").arg(path).spawn();
    spawned
        .map(|_| ())
        .map_err(|e| format!("could not open {}: {e}", path.display()))
}

// ── invoke commands (registered in main.rs) ─────────────────────────────

/// The setting, for the `TraySetting` control.
#[tauri::command]
pub fn tray_get_minimise_to_tray(state: State<'_, TrayState>) -> bool {
    state.minimise_to_tray()
}

/// The setting, from the `TraySetting` control. Fails when the value
/// cannot be persisted, so the toggle cannot claim a setting a restart
/// would revert.
#[tauri::command]
pub fn tray_set_minimise_to_tray(state: State<'_, TrayState>, enabled: bool) -> Result<(), String> {
    state
        .set_minimise(enabled)
        .map_err(|e| format!("could not save the tray setting: {e}"))
}

/// "Open HCloud" in the status window: show the main window.
#[tauri::command]
pub fn tray_show_main_window(app: AppHandle) {
    show_main_window(&app);
}

/// "Open folder" in the status window: open the sync root in Explorer.
/// The path comes from the engine's own status — the command still
/// refuses anything that is not a directory.
#[tauri::command]
pub fn tray_open_sync_folder(path: String) -> Result<(), String> {
    open_folder(Path::new(&path))
}

/// "Quit HCloud" in the status window: exit the whole process, tray and
/// all. The ONLY in-app quit path.
#[tauri::command]
pub fn tray_quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("hcloud-tray-test-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn menu_ids_round_trip_for_every_action() {
        for action in [
            TrayMenuAction::ShowMain,
            TrayMenuAction::ShowStatus,
            TrayMenuAction::OpenFolder,
            TrayMenuAction::PauseResume,
            TrayMenuAction::Quit,
        ] {
            assert_eq!(
                TrayMenuAction::from_menu_id(action.menu_id()),
                Some(action),
                "every menu id must map back to its action"
            );
        }
        assert_eq!(TrayMenuAction::from_menu_id("tray-nope"), None);
        assert_eq!(TrayMenuAction::from_menu_id(""), None);
    }

    #[test]
    fn pause_resume_label_follows_the_engine_state() {
        assert_eq!(TrayMenuAction::pause_resume_label(true), "Pause sync");
        assert_eq!(TrayMenuAction::pause_resume_label(false), "Resume sync");
    }

    #[test]
    fn close_decision_main_window_hides_when_on_quits_when_off() {
        assert_eq!(
            decide_window_close(MAIN_WINDOW_LABEL, true),
            CloseDecision::HideToTray
        );
        assert_eq!(
            decide_window_close(MAIN_WINDOW_LABEL, false),
            CloseDecision::QuitApp
        );
    }

    #[test]
    fn close_decision_status_window_never_quits_the_app() {
        assert_eq!(
            decide_window_close(TRAY_WINDOW_LABEL, true),
            CloseDecision::HideToTray
        );
        assert_eq!(
            decide_window_close(TRAY_WINDOW_LABEL, false),
            CloseDecision::HideToTray,
            "closing the status popup hides it even with the setting off"
        );
    }

    #[test]
    fn close_decision_unknown_window_is_left_alone() {
        assert_eq!(
            decide_window_close("something-else", true),
            CloseDecision::AllowClose
        );
    }

    #[test]
    fn minimise_setting_defaults_on_and_round_trips_through_disk() {
        let dir = tmp_dir("setting-default");
        assert!(
            load_minimise_to_tray(&dir),
            "a missing tray.json means ON — the default is run in background"
        );
        let state = TrayState::for_dir(dir.clone());
        assert!(state.minimise_to_tray());
        assert!(
            !state.should_minimise(),
            "no tray icon built yet, so hiding would strand the window"
        );
        state.set_minimise(false).unwrap();
        assert!(!state.minimise_to_tray());
        assert!(
            !load_minimise_to_tray(&dir),
            "the OFF choice survives a restart"
        );
        state.set_minimise(true).unwrap();
        assert!(load_minimise_to_tray(&dir));
        state.set_tray_built();
        assert!(
            state.should_minimise(),
            "ON + icon built means closing hides to the tray"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_settings_file_falls_back_to_on() {
        let dir = tmp_dir("setting-corrupt");
        std::fs::write(settings_file_path(&dir), "{not json").unwrap();
        assert!(load_minimise_to_tray(&dir));
        std::fs::write(
            settings_file_path(&dir),
            serde_json::json!({ "minimise_to_tray": "yes" }).to_string(),
        )
        .unwrap();
        assert!(
            load_minimise_to_tray(&dir),
            "a wrong-typed value also falls back to ON"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn open_folder_refuses_a_missing_or_non_directory_path() {
        let dir = tmp_dir("open-folder");
        assert!(open_folder(&dir.join("no-such-folder")).is_err());
        let file = dir.join("a-file.txt");
        std::fs::write(&file, b"x").unwrap();
        assert!(
            open_folder(&file).is_err(),
            "a file is not a folder — nothing is spawned"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bundled_icon_is_a_512px_png_for_the_tray() {
        // The tray reuses the app icon; this pins the asset itself (PNG
        // signature + IHDR size, read with std only — no image decoder
        // is pulled in for the tray).
        let bytes = include_bytes!("../icons/icon.png");
        assert_eq!(
            &bytes[..8],
            b"\x89PNG\r\n\x1a\n",
            "src-tauri/icons/icon.png must be a PNG"
        );
        let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        assert_eq!((width, height), (512, 512));
    }
}
