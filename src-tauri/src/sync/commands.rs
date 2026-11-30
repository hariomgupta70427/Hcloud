//! Tauri commands + events for the sync engine.
//!
//! The commands are a thin adapter over [`SyncEngine`]: no Telegram calls
//! live here. Anything that needs Telegram is pulled by the JS bridge
//! (`sync_next_op`) and executed by mtcute in JS; the engine only records
//! what the bridge reports back.
//!
//! Events (emitted by Rust, listened to by JS — the bridge awaits
//! `listen()` for all of them **before** calling `sync_start`, because
//! Tauri events are not queued: S2–S3 report §4 lesson 8):
//!
//! * `hcloud-sync-status` — [`SyncStatusPayload`], after start/stop/scan.
//! * `hcloud-sync-progress` — [`SyncProgressPayload`], per acknowledged part.
//! * `hcloud-sync-conflict` — [`SyncConflictPayload`], when one is recorded.
//! * `hcloud-sync-transfer-request` — [`SyncTransferRequestPayload`], a nudge
//!   telling the bridge an op is waiting (the bridge then pulls it).
//!
//! Every command that needs the JS bridge returns an honest error while
//! the bridge is offline — never a fake "synced".

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::SyncEngineState;

use crate::sync::conflicts::ConflictInput;
use crate::sync::engine::{
    BatchFile, BatchReceipt, ConflictChoice, EngineStatus, ScanDiff, SyncEngine,
};
use crate::sync::state::WatchedFolder;
use crate::sync::identity::FileId;
use crate::sync::queue::{NewOp, Op, OpKind};
use crate::sync::state::ConflictRow;

pub const EVENT_STATUS: &str = "hcloud-sync-status";
pub const EVENT_PROGRESS: &str = "hcloud-sync-progress";
pub const EVENT_CONFLICT: &str = "hcloud-sync-conflict";
pub const EVENT_TRANSFER_REQUEST: &str = "hcloud-sync-transfer-request";

/// Status payload, emitted after lifecycle changes.
#[derive(Debug, Clone, Serialize)]
pub struct SyncStatusPayload {
    pub running: bool,
    pub root: String,
    pub pending_ops: i64,
    pub open_conflicts: usize,
    pub flood_wait_remaining_secs: u64,
    pub js_bridge_online: bool,
}

/// Per-part progress, emitted by `sync_report_progress`.
#[derive(Debug, Clone, Serialize)]
pub struct SyncProgressPayload {
    pub op_id: i64,
    pub file_id: String,
    pub path: String,
    pub durable_bytes: u64,
    pub total_bytes: u64,
    pub batch_id: Option<String>,
}

/// Conflict payload, emitted by `sync_report_conflict`.
#[derive(Debug, Clone, Serialize)]
pub struct SyncConflictPayload {
    pub conflict_id: i64,
    pub file_id: String,
    pub local_path: String,
    pub remote_path: Option<String>,
    pub base_rev: Option<i64>,
    pub remote_rev: Option<i64>,
}

/// Nudge: an op is waiting for the bridge to pull it.
#[derive(Debug, Clone, Serialize)]
pub struct SyncTransferRequestPayload {
    pub op_id: i64,
    pub kind: String,
    pub path: String,
}

fn status_payload(engine: &SyncEngine) -> SyncStatusPayload {
    let s = engine.status();
    SyncStatusPayload {
        running: s.running,
        root: s.root,
        pending_ops: s.pending_ops,
        open_conflicts: s.open_conflicts,
        flood_wait_remaining_secs: s.flood_wait_remaining_secs,
        js_bridge_online: s.js_bridge_online,
    }
}

fn emit_status(app: &AppHandle, engine: &SyncEngine) {
    let _ = app.emit(EVENT_STATUS, status_payload(engine));
}

fn file_id_from_key(key: &str) -> Result<FileId, String> {
    FileId::from_key(key).ok_or_else(|| format!("invalid file id key: {key}"))
}

// ── lifecycle ────────────────────────────────────────────────────────────

/// Start the engine: startup full-scan, then the watcher. Returns the scan
/// diff. The JS bridge must have awaited its `listen()` calls first.
#[tauri::command]
pub fn sync_start(app: AppHandle, state: State<'_, SyncEngineState>) -> Result<ScanDiff, String> {
    let engine = state.require()?;
    let diff = engine.start()?;
    // Requeue transfers that went quiet while the app was closed, before
    // the scan's verdict is reported.
    let _ = engine.requeue_stale_ops(5 * 60 * 1000);
    emit_status(&app, &engine);
    Ok(diff)
}

/// Stop the watcher. Queued ops stay in the DB; nothing is lost.
#[tauri::command]
pub fn sync_stop(app: AppHandle, state: State<'_, SyncEngineState>) -> Result<EngineStatus, String> {
    let engine = state.require()?;
    engine.stop();
    let status = engine.status();
    emit_status(&app, &engine);
    Ok(status)
}

/// Engine status. Returns the open failure as an error — never a
/// fabricated "everything is fine" status with an empty root.
#[tauri::command]
pub fn sync_status(state: State<'_, SyncEngineState>) -> Result<EngineStatus, String> {
    Ok(state.require()?.status())
}

/// The JS bridge announces itself after its listeners are registered.
/// Until this is called, `sync_next_op` refuses: the engine will not hand
/// work to a bridge that cannot hear its events.
#[tauri::command]
pub fn sync_bridge_hello(app: AppHandle, state: State<'_, SyncEngineState>) -> Result<EngineStatus, String> {
    let engine = state.require()?;
    engine.set_js_bridge_online(true);
    let status = engine.status();
    emit_status(&app, &engine);
    Ok(status)
}

/// Run a full scan now (the safety net) and report the diff.
#[tauri::command]
pub fn sync_now(app: AppHandle, state: State<'_, SyncEngineState>) -> Result<ScanDiff, String> {
    let engine = state.require()?;
    let _ = engine.requeue_stale_ops(5 * 60 * 1000);
    let diff = engine.full_scan()?;
    emit_status(&app, &engine);
    Ok(diff)
}

/// Change the sync root. Restarts the watcher when it was running.
#[tauri::command]
pub fn sync_set_root(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    root: String,
) -> Result<EngineStatus, String> {
    let engine = state.require()?;
    engine.set_root(Path::new(&root))?;
    let status = engine.status();
    emit_status(&app, &engine);
    Ok(status)
}

/// Register a user-chosen folder as watched: new/changed files under it
/// upload automatically into `remote_folder_id` (the folder it was
/// uploaded into). Restarts the watcher when it was running, so the new
/// base is scanned + watched. Files already uploaded are NOT re-uploaded:
/// the executor skips a complete file with the same size and mtime.
#[tauri::command]
pub fn sync_register_watched_folder(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    path: String,
    remote_folder_id: String,
) -> Result<EngineStatus, String> {
    let engine = state.require()?;
    engine.register_watched_folder(Path::new(&path), &remote_folder_id)?;
    let status = engine.status();
    emit_status(&app, &engine);
    Ok(status)
}

/// Stop watching a folder. Its remote files stay in HCloud; the sync
/// root's convergence may download them into the sync folder on the next
/// converge, as it does for any remote file with no local row.
#[tauri::command]
pub fn sync_unregister_watched_folder(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    path: String,
) -> Result<EngineStatus, String> {
    let engine = state.require()?;
    engine.unregister_watched_folder(Path::new(&path))?;
    let status = engine.status();
    emit_status(&app, &engine);
    Ok(status)
}

/// List the watched folders (path + remote folder id).
#[tauri::command]
pub fn sync_list_watched_folders(
    state: State<'_, SyncEngineState>,
) -> Result<Vec<WatchedFolder>, String> {
    Ok(state.require()?.list_watched_folders()?)
}

/// Open the native folder picker and return the chosen absolute path,
/// or null when the user cancels. The UI uses this after a folder upload
/// so the user can point at the same folder on disk and register it as
/// watched — the browser picker/drop never exposes an absolute path.
#[tauri::command]
pub fn sync_pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Choose the folder to sync")
        .pick_folder()
        .map(|p| p.display().to_string())
}

// ── queue: the JS bridge pulls, executes, reports ────────────────────────

/// Next due op for the JS bridge. `None` means the queue is empty *or* a
/// `FLOOD_WAIT` gate is shut — check `sync_status` to tell which.
///
/// Executor contract (the part the engine cannot enforce itself): before
/// executing a `delete` op, the executor MUST compare-and-set — re-read the
/// remote revision and compare it with the op's `base_rev`. If the remote
/// moved (a download op is pending, or the rev differs), the delete MUST
/// NOT run: report the conflict with `sync_report_conflict` instead
/// (delete-vs-edit → edit wins, delete becomes a Trash move). The queue can
/// briefly hold both a download and a delete for one file; this check is
/// what keeps that safe.
#[tauri::command]
pub fn sync_next_op(state: State<'_, SyncEngineState>) -> Result<Option<Op>, String> {
    let engine = state.require()?;
    Ok(engine.next_op()?)
}

/// Nudge the bridge that an op is waiting (emitted after an enqueue that
/// the bridge did not initiate, e.g. a watcher event).
#[tauri::command]
pub fn sync_request_transfer(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    op_id: i64,
) -> Result<(), String> {
    let engine = state.require()?;
    let pending = engine.list_pending()?;
    let Some(op) = pending.into_iter().find(|o| o.id == op_id) else {
        return Err(format!("op {op_id} is not pending"));
    };
    let _ = app.emit(
        EVENT_TRANSFER_REQUEST,
        SyncTransferRequestPayload {
            op_id: op.id,
            kind: op.kind.as_str().to_string(),
            path: op.path.clone(),
        },
    );
    Ok(())
}

/// Report acknowledged progress (one 512 KiB part at a time, or the final
/// offset). Emits `hcloud-sync-progress`.
#[tauri::command]
pub fn sync_report_progress(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    op_id: i64,
    durable_bytes: u64,
) -> Result<Op, String> {
    let engine = state.require()?;
    let op = engine.report_progress(op_id, durable_bytes)?;
    let _ = app.emit(
        EVENT_PROGRESS,
        SyncProgressPayload {
            op_id: op.id,
            file_id: op.file_id.to_key(),
            path: op.path.clone(),
            durable_bytes: op.durable_bytes,
            total_bytes: op.total_bytes,
            batch_id: op.batch_id.clone(),
        },
    );
    Ok(op)
}

/// Mark an op done. `remote_rev` is the channel revision Telegram now has
/// for the file; `content_hash` is the flat SHA-256 the bridge recorded.
/// `downloaded_file_id` is the identity the bridge observed on disk after a
/// download (needed after a KeepBoth resolution — see `complete_op`).
#[tauri::command]
pub fn sync_complete_op(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    op_id: i64,
    remote_rev: Option<i64>,
    content_hash: Option<String>,
    downloaded_file_id: Option<String>,
) -> Result<Op, String> {
    let engine = state.require()?;
    let downloaded = match downloaded_file_id {
        Some(key) => Some(file_id_from_key(&key)?),
        None => None,
    };
    let op = engine.complete_op(op_id, remote_rev, content_hash.as_deref(), downloaded)?;
    emit_status(&app, &engine);
    Ok(op)
}

/// Fail an op. A `FLOOD_WAIT` in `error` parks the op (and the gate) for
/// the full wait; anything else fails it plainly.
#[tauri::command]
pub fn sync_fail_op(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    op_id: i64,
    error: String,
) -> Result<Op, String> {
    let engine = state.require()?;
    let op = engine.fail_op(op_id, &error)?;
    emit_status(&app, &engine);
    Ok(op)
}

/// Enqueue a bulk upload: one durable batch, one op per file.
/// Returns per-file op ids and the files that could not be enqueued.
#[tauri::command]
pub fn sync_enqueue_batch(
    state: State<'_, SyncEngineState>,
    files: Vec<BatchFile>,
) -> Result<BatchReceipt, String> {
    let engine = state.require()?;
    Ok(engine.enqueue_batch(files)?)
}

/// Enqueue a remote op from the JS bridge, in channel-message order.
/// The bridge replays the oplog and enqueues each remote change as it
/// replays it; the queue preserves that order.
#[tauri::command]
pub fn sync_enqueue_remote_op(
    state: State<'_, SyncEngineState>,
    file_id: String,
    kind: String,
    path: String,
    new_path: Option<String>,
    total_bytes: u64,
    base_rev: Option<i64>,
) -> Result<i64, String> {
    let engine = state.require()?;
    let kind = OpKind::from_db(&kind);
    Ok(engine.enqueue_remote(NewOp {
        file_id: file_id_from_key(&file_id)?,
        kind,
        path,
        new_path,
        batch_id: None,
        total_bytes,
        base_rev,
    })?)
}

// ── conflicts ────────────────────────────────────────────────────────────

/// Record a conflict the JS executor found (remote moved while a local op
/// was in flight). Emits `hcloud-sync-conflict`.
#[tauri::command]
pub fn sync_report_conflict(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    file_id: String,
    local_path: String,
    remote_path: Option<String>,
    base_rev: Option<i64>,
    remote_rev: Option<i64>,
) -> Result<i64, String> {
    let engine = state.require()?;
    let id = engine.record_conflict(
        file_id_from_key(&file_id)?,
        &local_path,
        remote_path.as_deref(),
        base_rev,
        remote_rev,
    )?;
    let _ = app.emit(
        EVENT_CONFLICT,
        SyncConflictPayload {
            conflict_id: id,
            file_id,
            local_path,
            remote_path,
            base_rev,
            remote_rev,
        },
    );
    emit_status(&app, &engine);
    Ok(id)
}

#[tauri::command]
pub fn sync_list_conflicts(state: State<'_, SyncEngineState>) -> Result<Vec<ConflictRow>, String> {
    let engine = state.require()?;
    Ok(engine.list_conflicts()?)
}

/// Resolve a conflict. `KeepBoth` is the default the UI offers first.
#[tauri::command]
pub fn sync_resolve_conflict(
    app: AppHandle,
    state: State<'_, SyncEngineState>,
    conflict_id: i64,
    resolution: String,
) -> Result<Vec<i64>, String> {
    let engine = state.require()?;
    let choice = match resolution.as_str() {
        "keep_local" => ConflictChoice::KeepLocal,
        "keep_remote" => ConflictChoice::KeepRemote,
        "keep_both" => ConflictChoice::KeepBoth,
        other => return Err(format!("unknown resolution: {other} (keep_both|keep_local|keep_remote)")),
    };
    let ops = engine.resolve_conflict(conflict_id, choice)?;
    emit_status(&app, &engine);
    Ok(ops)
}

/// Pure conflict decision (compare-and-set outcome for a base/remote pair).
/// Exposed so the UI can explain *why* a file conflicts before recording it.
///
/// Flat args (not a struct) because the JS bridge calls this command with
/// one field per input; a struct arg would only move the same fields.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn sync_decide_conflict(
    state: State<'_, SyncEngineState>,
    base_rev: Option<i64>,
    remote_rev: Option<i64>,
    local_changed: bool,
    remote_changed: bool,
    local_deleted: bool,
    remote_deleted: bool,
    is_rename: bool,
) -> String {
    let engine = match state.require() {
        Ok(engine) => engine,
        // A plain-String command cannot use `?`: answer with the open
        // failure as a JSON string, so the UI can show the real reason.
        Err(message) => {
            return serde_json::to_string(&message)
                .unwrap_or_else(|_| "\"folder sync is off\"".to_string())
        }
    };
    let outcome = engine.decide_conflict(ConflictInput {
        base_rev,
        remote_rev,
        local_changed,
        remote_changed,
        local_deleted,
        remote_deleted,
        is_rename,
    });
    serde_json::to_string(&outcome).unwrap_or_else(|_| "\"unknown\"".to_string())
}

// ── selective sync + limits ──────────────────────────────────────────────

#[tauri::command]
pub fn sync_set_folder_enabled(
    state: State<'_, SyncEngineState>,
    path: String,
    enabled: bool,
) -> Result<(), String> {
    let engine = state.require()?;
    Ok(engine.set_folder_enabled(&path, enabled)?)
}

#[tauri::command]
pub fn sync_list_selective_sync(state: State<'_, SyncEngineState>) -> Result<Vec<(String, bool)>, String> {
    let engine = state.require()?;
    Ok(engine.list_selective_sync()?)
}

/// Token-bucket check for one protocol part. Returns `(allowed, wait_ms)`.
/// The JS executor waits `wait_ms` instead of bursting. `0` disables the
/// limit (the v1 default).
#[tauri::command]
pub fn sync_take_bandwidth(
    state: State<'_, SyncEngineState>,
    bytes_per_sec: u64,
    bytes: u64,
) -> Result<(bool, u64), String> {
    let engine = state.require()?;
    // The limit is (re)applied per call so the UI can change it without a
    // restart; a 0 limit means "unlimited" and skips the bucket.
    if bytes_per_sec > 0 {
        engine.set_bandwidth_limit(bytes_per_sec);
    }
    Ok(engine.bandwidth_take(bytes))
}

/// Default state-DB path for an app-data directory: `<app_data>/sync-state.db`.
pub fn default_db_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("sync-state.db")
}

/// Default sync root for a home directory: `~/HCloud`.
pub fn default_sync_root(home_dir: &Path) -> PathBuf {
    crate::sync::engine::default_sync_root(home_dir)
}

/// The full command list, for Track A to register in `main.rs`:
///
/// ```ignore
/// use hcloud::sync::commands::sync_invoke_handler;
/// tauri::Builder::default()
///     .manage(engine)
///     .invoke_handler(sync_invoke_handler())
/// ```
pub fn sync_invoke_handler() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        sync_start,
        sync_stop,
        sync_status,
        sync_bridge_hello,
        sync_now,
        sync_set_root,
        sync_register_watched_folder,
        sync_unregister_watched_folder,
        sync_list_watched_folders,
        sync_pick_folder,
        sync_next_op,
        sync_request_transfer,
        sync_report_progress,
        sync_complete_op,
        sync_fail_op,
        sync_enqueue_batch,
        sync_enqueue_remote_op,
        sync_report_conflict,
        sync_list_conflicts,
        sync_resolve_conflict,
        sync_decide_conflict,
        sync_set_folder_enabled,
        sync_list_selective_sync,
        sync_take_bandwidth,
        super::localio::sync_local_stat,
        super::localio::sync_read_local_range,
        super::localio::sync_write_local_chunk,
        super::localio::sync_move_local,
        super::localio::sync_delete_local,
        super::localio::sync_apply_remote_delete,
        super::localio::sync_list_files,
        super::localio::sync_list_pending_ops,
    ]
}
