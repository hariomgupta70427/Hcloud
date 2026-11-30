//! HCloud desktop shell — library half (Track A owns `main.rs`).
//!
//! The sync engine lives in [`sync`]. The shell opens it at startup
//! (Windows sync track, 29 Nov 2026) — fallibly, never fatal: a failure
//! to open is stored in [`SyncEngineState::open_error`] and every sync
//! command answers with that real reason instead of a generic state
//! error, while the rest of the app still runs. The DB lives at
//! `<app_data_dir>/sync-state.db`; the default sync root is `~/HCloud`.
//!
//! ```ignore
//! use hcloud::{open_sync_engine, SyncEngineState};
//!
//! fn main() {
//!     tauri::Builder::default()
//!         // …existing builder calls…
//!         .setup(|app| {
//!             let state = match open_sync_engine(app) {
//!                 Ok(engine) => SyncEngineState::opened(engine),
//!                 Err(e) => SyncEngineState::failed(e.to_string()),
//!             };
//!             app.manage(state);
//!             Ok(())
//!         })
//!         .run(tauri::generate_context!())
//!         .expect("error while running tauri application");
//! }
//! ```
//!
//! `with_sync_engine` is the one-call form: it registers the engine as
//! managed state *and* installs the command handler.

pub mod sync;

use std::path::Path;

use tauri::{Builder, Manager, Wry};

use sync::engine::{EngineError, SyncEngine};

/// Open the sync engine for a Tauri app handle (call inside `setup`).
/// The state DB goes under the app-data dir; the sync root is `~/HCloud`.
pub fn open_sync_engine(app: &tauri::AppHandle) -> Result<SyncEngine, EngineError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| EngineError::Io(std::io::Error::other(e.to_string())))?;
    let home_dir = app
        .path()
        .home_dir()
        .map_err(|e| EngineError::Io(std::io::Error::other(e.to_string())))?;
    open_sync_engine_for_dirs(&app_data_dir, &home_dir, &device_name())
}

/// Open the sync engine for explicit directories (tests, non-Tauri hosts).
pub fn open_sync_engine_for_dirs(
    app_data_dir: &Path,
    home_dir: &Path,
    device_name: &str,
) -> Result<SyncEngine, EngineError> {
    std::fs::create_dir_all(app_data_dir)?;
    let db_path = sync::commands::default_db_path(app_data_dir);
    let root = sync::commands::default_sync_root(home_dir);
    SyncEngine::open(&db_path, &root, device_name)
}

/// Managed state for the sync engine. The shell always manages this —
/// even when opening the engine failed — so every sync command can answer
/// with the real open error instead of Tauri's generic "state not managed"
/// failure. An engine that failed to open is never retried silently: the
/// user restarts the app (or the UI reports the stored reason).
pub struct SyncEngineState {
    engine: Option<SyncEngine>,
    open_error: Option<String>,
}

impl SyncEngineState {
    pub fn opened(engine: SyncEngine) -> Self {
        Self {
            engine: Some(engine),
            open_error: None,
        }
    }

    pub fn failed(error: String) -> Self {
        Self {
            engine: None,
            open_error: Some(error),
        }
    }

    /// The engine, or the stored open failure as a human-readable error.
    /// Every sync command goes through this — never a fake "synced".
    pub fn require(&self) -> Result<&SyncEngine, String> {
        match (&self.engine, &self.open_error) {
            (Some(engine), _) => Ok(engine),
            (None, Some(error)) => Err(format!("folder sync is off — the engine could not start: {error}")),
            (None, None) => Err("folder sync is off — the engine was never opened".to_string()),
        }
    }
}

/// Register the engine as managed state and install its command handler.
/// One call; returns the builder for chaining.
pub fn with_sync_engine(builder: Builder<Wry>, engine: SyncEngine) -> Builder<Wry> {
    builder
        .manage(SyncEngineState::opened(engine))
        .invoke_handler(sync::commands::sync_invoke_handler())
}

/// Best-effort device name for conflicted-copy markers. Hostname when the
/// platform offers one, else a fixed fallback — never a secret, never the
/// user's name.
fn device_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "desktop".to_string())
}
