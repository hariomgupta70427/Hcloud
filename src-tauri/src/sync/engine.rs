//! The sync engine: state DB + durable queue + watcher, tied together.
//!
//! [`SyncEngine`] is a cheaply-cloneable handle (`Arc<Mutex<Inner>>`). The
//! Tauri commands hold one handle in `tauri::State`; the watcher dispatcher
//! thread holds another. All mutation goes through the mutex, so the queue's
//! total order cannot interleave.
//!
//! What the engine does NOT do: touch Telegram. Every byte moves through
//! the JS bridge, which pulls the next op with `sync_next_op`, performs the
//! transfer with mtcute, and reports back with `sync_report_progress` /
//! `sync_complete_op` / `sync_fail_op`. If the JS bridge is offline, the
//! engine says so (`js_bridge_online: false` in [`EngineStatus`]) and the
//! queue waits — it never reports a file synced that is not.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::sync::conflicts::{conflicted_copy_name, resolve, ConflictInput, ConflictOutcome};
use crate::sync::identity::{content_hash, FileId, IdentityProvider, PlatformIdentityProvider};
use crate::sync::limits::{FloodWaitGate, TokenBucket};
use crate::sync::queue::{NewOp, Op, OpKind, Queue, QueueError};
use crate::sync::state::{now_ms, ConflictRow, FileRow, FileState, StateDb, StateError, WatchedFolder};
use crate::sync::watcher::{FsEvent, FsEventKind, SyncWatcher};
use crate::sync::{DEFAULT_SYNC_ROOT_NAME, PROTOCOL_PART_SIZE};

#[derive(Debug, Error)]
pub enum EngineError {
    #[error("state error: {0}")]
    State(#[from] StateError),
    #[error("queue error: {0}")]
    Queue(#[from] QueueError),
    #[error("watcher error: {0}")]
    Watcher(#[from] crate::sync::watcher::WatcherError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("conflict {0} not found")]
    ConflictNotFound(i64),
    #[error("sync root does not exist: {0}")]
    RootMissing(String),
    #[error("watched folder does not exist or is not a directory: {0}")]
    WatchedFolderMissing(String),
    #[error("watched folder overlaps the sync folder or another watched folder: {0}")]
    WatchedFolderOverlap(String),
    #[error("engine is stopped")]
    Stopped,
    #[error("JS bridge is offline: the desktop app has not announced itself (sync_bridge_hello). No transfer is attempted and nothing is reported synced.")]
    JsBridgeOffline,
}

impl From<EngineError> for String {
    fn from(e: EngineError) -> String {
        e.to_string()
    }
}

/// What a full scan found (the safety net that catches anything the watcher
/// missed — a crash, a missed event, an external edit while stopped).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScanDiff {
    pub scanned: usize,
    pub added: usize,
    pub modified: usize,
    pub deleted: usize,
    pub unchanged: usize,
    pub enqueued: usize,
}

/// One file in a bulk enqueue (folder drop / multi-select).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchFile {
    pub path: String,
    pub size: u64,
}

/// Result of a bulk enqueue: one durable batch, per-file op ids, and the
/// files that could not be enqueued (missing, unreadable) — never silently
/// dropped.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchReceipt {
    pub batch_id: String,
    pub op_ids: Vec<i64>,
    pub skipped: Vec<String>,
}

/// Engine status, as reported to the UI. Honest by construction: `pending_ops`
/// counts what is actually queued, and `js_bridge_online` is false until the
/// JS side announces itself.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStatus {
    pub running: bool,
    pub root: String,
    pub pending_ops: i64,
    pub open_conflicts: usize,
    pub flood_wait_remaining_secs: u64,
    pub js_bridge_online: bool,
    pub device_name: String,
    /// User-chosen folders watched in addition to the sync root
    /// (Windows round 2 item 5). The UI lists these; the driver uses
    /// them to resolve an op's path to its remote folder.
    pub watched_folders: Vec<WatchedFolder>,
}

/// How the user resolves a conflict. `KeepBoth` is the default the UI
/// offers first — it is the only choice that cannot lose data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictChoice {
    KeepLocal,
    KeepRemote,
    KeepBoth,
}

struct Inner {
    db: StateDb,
    root: PathBuf,
    running: bool,
    flood: FloodWaitGate,
    bucket: TokenBucket,
    js_bridge_online: bool,
    batch_counter: u64,
    device_name: String,
    watcher: Option<SyncWatcher>,
    dispatcher: Option<std::thread::JoinHandle<()>>,
}

/// Cheaply-cloneable handle to the engine.
#[derive(Clone)]
pub struct SyncEngine {
    inner: Arc<Mutex<Inner>>,
}

impl SyncEngine {
    /// Open (or create) the engine. `db_path` is the SQLite file;
    /// `root` is the sync folder (created if missing).
    pub fn open(db_path: &Path, root: &Path, device_name: &str) -> Result<Self, EngineError> {
        std::fs::create_dir_all(root)?;
        let db = StateDb::open(db_path)?;
        let now = Instant::now();
        Ok(Self {
            inner: Arc::new(Mutex::new(Inner {
                db,
                root: root.to_path_buf(),
                running: false,
                flood: FloodWaitGate::new(),
                bucket: TokenBucket::unlimited(now),
                js_bridge_online: false,
                batch_counter: 0,
                device_name: device_name.to_string(),
                watcher: None,
                dispatcher: None,
            })),
        })
    }

    /// In-memory engine (tests).
    pub fn open_in_memory(root: &Path) -> Result<Self, EngineError> {
        std::fs::create_dir_all(root)?;
        let db = StateDb::open_in_memory()?;
        let now = Instant::now();
        Ok(Self {
            inner: Arc::new(Mutex::new(Inner {
                db,
                root: root.to_path_buf(),
                running: false,
                flood: FloodWaitGate::new(),
                bucket: TokenBucket::unlimited(now),
                js_bridge_online: false,
                batch_counter: 0,
                device_name: "test-device".to_string(),
                watcher: None,
                dispatcher: None,
            })),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().expect("sync engine mutex poisoned")
    }

    // ── lifecycle ────────────────────────────────────────────────────────

    /// Start watching. Runs a startup full-scan first (the safety net),
    /// then starts the watcher + dispatcher. Idempotent.
    pub fn start(&self) -> Result<ScanDiff, EngineError> {
        let diff = self.full_scan()?;
        let mut inner = self.lock();
        if inner.running {
            return Ok(diff);
        }
        // The sync root plus every watched folder, on one debouncer.
        let roots: Vec<PathBuf> = {
            let watched = inner.db.list_watched_folders()?;
            std::iter::once(inner.root.clone())
                .chain(watched.iter().map(|w| PathBuf::from(&w.path)))
                .collect()
        };
        let mut watcher = SyncWatcher::start_many(&roots)?;
        let rx = watcher.take_receiver();
        inner.watcher = Some(watcher);
        inner.running = true;
        let handle = self.clone();
        // The watcher already collapses bursts (debounce + quiet window),
        // so the dispatcher forwards each event as it arrives.
        let dispatcher = std::thread::spawn(move || loop {
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(ev) => {
                    if let Err(e) = handle.apply_watcher_event(ev) {
                        eprintln!("[hcloud-sync] watcher event failed: {e}");
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if !handle.is_running() {
                        return;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
            }
        });
        inner.dispatcher = Some(dispatcher);
        Ok(diff)
    }

    pub fn stop(&self) {
        let (watcher, dispatcher) = {
            let mut inner = self.lock();
            inner.running = false;
            (inner.watcher.take(), inner.dispatcher.take())
        };
        if let Some(w) = watcher {
            w.stop();
        }
        if let Some(t) = dispatcher {
            let _ = t.join();
        }
    }

    pub fn is_running(&self) -> bool {
        self.lock().running
    }

    pub fn set_root(&self, root: &Path) -> Result<(), EngineError> {
        if !root.exists() {
            return Err(EngineError::RootMissing(root.display().to_string()));
        }
        let was_running = self.is_running();
        if was_running {
            self.stop();
        }
        self.lock().root = root.to_path_buf();
        if was_running {
            self.start()?;
        }
        Ok(())
    }

    pub fn root(&self) -> PathBuf {
        self.lock().root.clone()
    }

    // ── watched folders (Windows round 2 item 5) ────────────────────────

    pub fn list_watched_folders(&self) -> Result<Vec<WatchedFolder>, EngineError> {
        Ok(self.lock().db.list_watched_folders()?)
    }

    /// Register a folder to watch. The path is canonicalised (symlinks,
    /// `..`, trailing slashes) so prefix matching in `resolve_base` is
    /// exact, and must be disjoint from the sync root and every other
    /// watched folder — overlapping bases would sync one file twice.
    /// When the engine is running, the watcher restarts over the new set
    /// of roots and the new base is scanned (files already uploaded are
    /// NOT re-uploaded: the executor skips a complete file with the same
    /// size and mtime).
    pub fn register_watched_folder(&self, path: &Path, remote_folder_id: &str) -> Result<(), EngineError> {
        let path = path
            .canonicalize()
            .map_err(|_| EngineError::WatchedFolderMissing(path.display().to_string()))?;
        if !path.is_dir() {
            return Err(EngineError::WatchedFolderMissing(path.display().to_string()));
        }
        let root = self.root();
        let watched = self.list_watched_folders()?;
        if path == root || path.starts_with(&root) || root.starts_with(&path) {
            return Err(EngineError::WatchedFolderOverlap(path.display().to_string()));
        }
        for w in &watched {
            let other = PathBuf::from(&w.path);
            if path == other || path.starts_with(&other) || other.starts_with(&path) {
                return Err(EngineError::WatchedFolderOverlap(path.display().to_string()));
            }
        }
        let was_running = self.is_running();
        if was_running {
            self.stop();
        }
        {
            let mut inner = self.lock();
            inner.db.add_watched_folder(&path.display().to_string(), remote_folder_id)?;
        }
        if was_running {
            self.start()?;
        }
        Ok(())
    }

    /// Stop watching a folder. Its file rows stay in the DB (the scan
    /// leaves rows under no scanned base alone), and its remote files stay
    /// in HCloud — the sync root's convergence may download them into the
    /// sync folder on the next converge, as it does for any remote file
    /// with no local row.
    pub fn unregister_watched_folder(&self, path: &Path) -> Result<(), EngineError> {
        let path_str = path
            .canonicalize()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|_| path.display().to_string());
        let was_running = self.is_running();
        if was_running {
            self.stop();
        }
        {
            let mut inner = self.lock();
            inner.db.remove_watched_folder(&path_str)?;
        }
        if was_running {
            self.start()?;
        }
        Ok(())
    }

    pub fn set_js_bridge_online(&self, online: bool) {
        self.lock().js_bridge_online = online;
    }

    pub fn set_bandwidth_limit(&self, bytes_per_sec: u64) {
        let mut inner = self.lock();
        inner.bucket = if bytes_per_sec == 0 {
            TokenBucket::unlimited(Instant::now())
        } else {
            // Burst allowance is one second of the limit (min one part).
            let capacity = bytes_per_sec.max(PROTOCOL_PART_SIZE);
            TokenBucket::new(capacity, bytes_per_sec, Instant::now())
        };
    }

    /// Token-bucket check for one protocol part. Returns
    /// `(allowed, wait_ms)` — the JS executor waits `wait_ms` instead of
    /// bursting when the bucket is empty.
    pub fn bandwidth_take(&self, bytes: u64) -> (bool, u64) {
        let mut inner = self.lock();
        let now = Instant::now();
        if inner.bucket.try_take(bytes, now) {
            (true, 0)
        } else {
            (false, inner.bucket.wait_ms(bytes, now))
        }
    }

    pub fn status(&self) -> EngineStatus {
        let mut inner = self.lock();
        let pending = Queue::new(&mut inner.db).pending_count().unwrap_or(0);
        let open = inner.db.list_open_conflicts().map(|c| c.len()).unwrap_or(0);
        EngineStatus {
            running: inner.running,
            root: inner.root.display().to_string(),
            pending_ops: pending,
            open_conflicts: open,
            flood_wait_remaining_secs: inner.flood.remaining_secs(Instant::now()),
            js_bridge_online: inner.js_bridge_online,
            device_name: inner.device_name.clone(),
            watched_folders: inner.db.list_watched_folders().unwrap_or_default(),
        }
    }

    // ── scan ─────────────────────────────────────────────────────────────

    /// Full scan: reconcile disk vs DB. The safety net for anything the
    /// watcher missed. Returns what changed; enqueues the ops to converge.
    pub fn full_scan(&self) -> Result<ScanDiff, EngineError> {
        let mut inner = self.lock();
        let root = inner.root.clone();
        // Every base gets the same pass: the sync root first, then each
        // watched folder (Windows round 2 item 5).
        let watched = inner.db.list_watched_folders()?;
        let bases: Vec<PathBuf> = std::iter::once(root)
            .chain(watched.iter().map(|w| PathBuf::from(&w.path)))
            .collect();
        let db_path = inner.db.path.clone();
        let mut diff = ScanDiff::default();

        let mut seen: Vec<FileId> = Vec::new();
        for base in &bases {
            Self::scan_base(&mut inner.db, base, &db_path, &mut diff, &mut seen)?;
        }

        // Files in the DB but no longer on disk: enqueue a delete — unless a
        // conflict is open for the file (the user decides then, not the scan).
        let known = inner.db.list_files()?;
        for row in known {
            if seen.contains(&row.file_id) {
                continue;
            }
            if row.state == FileState::Conflict {
                continue;
            }
            // A row under no scanned base — an unregistered watched folder,
            // or a moved root — is left alone: this scan cannot know
            // whether it is gone, only that it did not cover it. Treating
            // it as deleted would enqueue a remote delete for files the
            // user still has, just unwatched.
            {
                let row_path = Path::new(&row.path);
                if !bases.iter().any(|b| row_path.starts_with(b)) {
                    continue;
                }
            }
            let mut q = Queue::new(&mut inner.db);
            if row.remote_rev.is_some() && !q.has_live_op(&row.file_id, OpKind::Delete)? {
                // A pending upload/rename for a deleted file is moot — but
                // a pending download is the remote edit, and it survives:
                // the executor's pre-delete compare-and-set turns
                // delete-vs-edit into "edit wins" (see `sync_next_op`).
                q.cancel_live_except(&row.file_id, Some(OpKind::Download))?;
                q.enqueue(&NewOp {
                    file_id: row.file_id,
                    kind: OpKind::Delete,
                    path: row.path.clone(),
                    new_path: None,
                    batch_id: None,
                    total_bytes: 0,
                    base_rev: row.remote_rev,
                })?;
                diff.enqueued += 1;
            } else if row.remote_rev.is_none() {
                // Never synced: there is nothing remote to delete. Cancel
                // any live upload op so it does not upload a deleted file.
                q.cancel_live_for_file(&row.file_id)?;
            }
            inner.db.delete_file_row(&row.file_id)?;
            diff.deleted += 1;
        }

        inner.db.kv_set("last_scan_ms", &now_ms().to_string())?;
        Ok(diff)
    }


/// Walk one base (the sync root, or one watched folder) and reconcile disk
/// vs DB. Extracted from `full_scan` so every base gets the same pass:
/// new files enqueue uploads, changed files refresh them, renames repoint
/// them. `seen` accumulates the file ids found across ALL bases, so the
/// caller's delete-reconciliation only fires for files under a scanned base.
fn scan_base(
    db: &mut StateDb,
    base: &Path,
    db_path: &Path,
    diff: &mut ScanDiff,
    seen: &mut Vec<FileId>,
) -> Result<(), EngineError> {
    for entry in walkdir::WalkDir::new(base).follow_links(false) {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue, // unreadable entry: skip, do not fail the scan
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        // Never sync the state DB itself if it lives under the root.
        if path == db_path {
            continue;
        }
        // Never sync a download temp file: the executor writes to
        // `<name>.hcloud-download` next to the target, and the scan
        // must not treat a half-written temp as a file to upload.
        if is_download_temp(path) {
            continue;
        }
        diff.scanned += 1;
        let Some(id) = PlatformIdentityProvider.identity(path) else {
            continue;
        };
        seen.push(id);
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let size = meta.len();
        let mtime_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| (d.as_secs() as i64) * 1_000_000_000 + d.subsec_nanos() as i64)
            .unwrap_or(0);
        let path_str = path.display().to_string();
        if !db.is_path_synced(&path_str)? {
            continue; // selective-sync opt-out: not our file
        }
        match db.get_file_by_id(&id)? {
            None => {
                db.upsert_file(&FileRow {
                    file_id: id,
                    path: path_str.clone(),
                    parent_id: parent_id_of(base, path),
                    size,
                    mtime_ns,
                    hash: None,
                    remote_rev: None,
                    state: FileState::Pending,
                    updated_at_ms: now_ms(),
                })?;
                Queue::new(db)
                    .enqueue(&NewOp::upload(id, &path_str, size, None))?;
                diff.added += 1;
                diff.enqueued += 1;
            }
            Some(row) => {
                let content_changed = row.size != size || row.mtime_ns != mtime_ns;
                let path_changed = row.path != path_str;
                if !content_changed && !path_changed {
                    diff.unchanged += 1;
                } else if Queue::new(db).has_live_op(&id, OpKind::Download)? {
                    // A download is in flight for this file: the
                    // executor owns it right now. Never enqueue an
                    // upload for a file being downloaded, and do not
                    // rewrite the row — complete_op records the disk
                    // stat when the download lands.
                    diff.unchanged += 1;
                } else if content_changed {
                    db.upsert_file(&FileRow {
                        file_id: id,
                        path: path_str.clone(),
                        parent_id: parent_id_of(base, path),
                        size,
                        mtime_ns,
                        hash: None,
                        remote_rev: row.remote_rev,
                        state: FileState::Pending,
                        updated_at_ms: now_ms(),
                    })?;
                    let mut q = Queue::new(db);
                    match q.live_op(&id, OpKind::Upload)? {
                        // The file changed under a pending upload: keep
                        // one op, refresh its total, restart its bytes.
                        Some(live) => {
                            q.refresh_total(live.id, size)?;
                        }
                        None => {
                            q.enqueue(&NewOp::upload(id, &path_str, size, row.remote_rev))?;
                        }
                    }
                    diff.enqueued += 1;
                    diff.modified += 1;
                } else {
                    // Path-only change: a rename, not a re-upload.
                    // The parent is recomputed — a rename into a
                    // different folder changes it — and the recorded
                    // hash is kept, because the bytes did not change.
                    db.upsert_file(&FileRow {
                        file_id: id,
                        path: path_str.clone(),
                        parent_id: parent_id_of(base, path),
                        size,
                        mtime_ns,
                        hash: row.hash,
                        remote_rev: row.remote_rev,
                        state: FileState::Pending,
                        updated_at_ms: now_ms(),
                    })?;
                    let mut q = Queue::new(db);
                    // A live upload names the old path: repoint it in
                    // place (same bytes, new name) instead of leaving
                    // an op that stats a file that moved.
                    q.repath_live_upload(&id, &path_str)?;
                    if row.remote_rev.is_some() {
                        if !q.has_live_op(&id, OpKind::Rename)? {
                            q.enqueue(&NewOp {
                                file_id: id,
                                kind: OpKind::Rename,
                                path: row.path.clone(),
                                new_path: Some(path_str.clone()),
                                batch_id: None,
                                total_bytes: 0,
                                base_rev: row.remote_rev,
                            })?;
                            diff.enqueued += 1;
                        }
                    } else if q.live_op(&id, OpKind::Upload)?.is_none() {
                        // Never synced: there is nothing remote to
                        // rename, only an upload under the new name.
                        q.enqueue(&NewOp::upload(id, &path_str, size, None))?;
                        diff.enqueued += 1;
                    }
                    diff.modified += 1;
                }
            }
        }
    }

    Ok(())
}

    // ── watcher events ───────────────────────────────────────────────────

    /// Apply one debounced watcher event. Called by the dispatcher thread.
    pub fn apply_watcher_event(&self, ev: FsEvent) -> Result<(), EngineError> {
        let mut inner = self.lock();
        let root = inner.root.clone();
        // Which base owns this path — the sync root or a watched folder.
        // An event under no known base (a stale watcher after an
        // unregister, or a path outside every base) is ignored.
        let watched = inner.db.list_watched_folders()?;
        let Some((base, _remote_folder_id)) = resolve_base(&root, &watched, &ev.path) else {
            return Ok(());
        };
        let path_str = ev.path.display().to_string();
        if !inner.db.is_path_synced(&path_str)? {
            return Ok(());
        }
        // Resolve the file: the event's ID, else the DB row for the path.
        let file_id = match ev.file_id {
            Some(id) => Some(id),
            None => inner.db.get_file_by_path(&path_str)?.map(|r| r.file_id),
        };
        if is_download_temp(&ev.path) {
            // The executor's temp file: never a sync event.
            return Ok(());
        }
        match ev.kind {
            FsEventKind::Created | FsEventKind::Modified => {
                let Some(id) = file_id else { return Ok(()) };
                if Queue::new(&mut inner.db).has_live_op(&id, OpKind::Download)? {
                    // A download owns this file right now (its temp move
                    // fires a modify): never enqueue an upload for it.
                    return Ok(());
                }
                let Ok(meta) = std::fs::metadata(&ev.path) else { return Ok(()) };
                let mtime_ns = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| (d.as_secs() as i64) * 1_000_000_000 + d.subsec_nanos() as i64)
                    .unwrap_or(0);
                let base_rev = inner.db.get_file_by_id(&id)?.and_then(|r| r.remote_rev);
                inner.db.upsert_file(&FileRow {
                    file_id: id,
                    path: path_str.clone(),
                    parent_id: parent_id_of(&base, &ev.path),
                    size: meta.len(),
                    mtime_ns,
                    hash: None,
                    remote_rev: base_rev,
                    state: FileState::Pending,
                    updated_at_ms: now_ms(),
                })?;
                let mut q = Queue::new(&mut inner.db);
                match q.live_op(&id, OpKind::Upload)? {
                    // Changed under a pending upload: one op, refreshed.
                    Some(live) => {
                        q.refresh_total(live.id, meta.len())?;
                    }
                    None => {
                        q.enqueue(&NewOp::upload(id, &path_str, meta.len(), base_rev))?;
                    }
                }
            }
            FsEventKind::Deleted => {
                let Some(id) = file_id else { return Ok(()) };
                let row = inner.db.get_file_by_id(&id)?;
                let Some(row) = row else { return Ok(()) };
                if row.state == FileState::Conflict {
                    return Ok(()); // the user decides; the scan does not delete
                }
                let mut q = Queue::new(&mut inner.db);
                if row.remote_rev.is_some() && !q.has_live_op(&id, OpKind::Delete)? {
                    q.cancel_live_except(&id, Some(OpKind::Download))?;
                    q.enqueue(&NewOp {
                        file_id: id,
                        kind: OpKind::Delete,
                        path: path_str.clone(),
                        new_path: None,
                        batch_id: None,
                        total_bytes: 0,
                        base_rev: row.remote_rev,
                    })?;
                } else if row.remote_rev.is_none() {
                    q.cancel_live_for_file(&id)?;
                }
                inner.db.delete_file_row(&id)?;
            }
            FsEventKind::Renamed { from } => {
                // One op keyed by file ID — never delete + create.
                let Some(id) = file_id else { return Ok(()) };
                let from_str = from.display().to_string();
                // The row may still sit under the old path.
                let row = inner
                    .db
                    .get_file_by_id(&id)?
                    .or_else(|| inner.db.get_file_by_path(&from_str).ok().flatten());
                let Some(row) = row else {
                    // No row for this identity: it may be a DIRECTORY
                    // rename — directories have no rows. Expand it into
                    // one rename per file inside (files-only v1: a folder
                    // rename is N file renames). The scan is the safety
                    // net if the walk misses anything.
                    if ev.path.is_dir() {
                        rename_dir_contents(&mut inner, &base, &from, &ev.path);
                    }
                    return Ok(());
                };
                let remote_rev = row.remote_rev;
                inner.db.upsert_file(&FileRow {
                    path: path_str.clone(),
                    parent_id: parent_id_of(&base, &ev.path),
                    ..row
                })?;
                let mut q = Queue::new(&mut inner.db);
                // A live upload names the old path: repoint it in place.
                q.repath_live_upload(&id, &path_str)?;
                // Nothing remote to rename for a file that never synced:
                // the repointed upload is the whole truth then.
                if remote_rev.is_some() && !q.has_live_op(&id, OpKind::Rename)? {
                    q.enqueue(&NewOp {
                        file_id: id,
                        kind: OpKind::Rename,
                        path: from_str,
                        new_path: Some(path_str),
                        batch_id: None,
                        total_bytes: 0,
                        base_rev: remote_rev,
                    })?;
                }
            }
        }
        Ok(())
    }

    // ── queue ────────────────────────────────────────────────────────────

    /// Enqueue a bulk upload: one durable batch, one op per file, per-file
    /// progress via `sync_report_progress`. Files that cannot be read are
    /// listed in `skipped`, never silently dropped.
    pub fn enqueue_batch(&self, files: Vec<BatchFile>) -> Result<BatchReceipt, EngineError> {
        let mut inner = self.lock();
        let root = inner.root.clone();
        inner.batch_counter += 1;
        let batch_id = format!("batch-{}-{}", now_ms(), inner.batch_counter);
        let mut ops: Vec<NewOp> = Vec::new();
        let mut skipped: Vec<String> = Vec::new();
        for f in files {
            let path = Path::new(&f.path);
            match PlatformIdentityProvider.identity(path) {
                Some(id) => {
                    // Stat is the truth for size/mtime; the caller's size is
                    // only a fallback for files that vanish mid-enqueue.
                    let (size, mtime_ns) = match std::fs::metadata(path) {
                        Ok(m) => (
                            m.len(),
                            m.modified()
                                .ok()
                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                .map(|d| (d.as_secs() as i64) * 1_000_000_000
                                    + d.subsec_nanos() as i64)
                                .unwrap_or(0),
                        ),
                        Err(_) => (f.size, 0),
                    };
                    inner.db.upsert_file(&FileRow {
                        file_id: id,
                        path: f.path.clone(),
                        parent_id: parent_id_of(&root, path),
                        size,
                        mtime_ns,
                        hash: None,
                        remote_rev: None,
                        state: FileState::Pending,
                        updated_at_ms: now_ms(),
                    })?;
                    ops.push(NewOp {
                        file_id: id,
                        kind: OpKind::Upload,
                        path: f.path.clone(),
                        new_path: None,
                        batch_id: Some(batch_id.clone()),
                        total_bytes: size,
                        base_rev: None,
                    });
                }
                None => skipped.push(f.path.clone()),
            }
        }
        let op_ids = Queue::new(&mut inner.db).enqueue_batch(&batch_id, &ops)?;
        Ok(BatchReceipt { batch_id, op_ids, skipped })
    }

    /// Enqueue a remote op from the JS bridge, in channel-message order.
    /// The JS side replays the oplog and enqueues each remote change as it
    /// replays it — the queue's insertion order is then the channel's order.
    pub fn enqueue_remote(&self, op: NewOp) -> Result<i64, EngineError> {
        let mut inner = self.lock();
        Ok(Queue::new(&mut inner.db).enqueue(&op)?)
    }

    /// Next due op for the JS bridge to execute. Refuses while a
    /// `FLOOD_WAIT` gate is shut — the bridge must surface the wait, not
    /// pull work it cannot do.
    pub fn next_op(&self) -> Result<Option<Op>, EngineError> {
        let mut inner = self.lock();
        if !inner.flood.can_proceed(Instant::now()) {
            return Ok(None);
        }
        if !inner.js_bridge_online {
            return Err(EngineError::JsBridgeOffline);
        }
        Ok(Queue::new(&mut inner.db).next_due(now_ms())?)
    }

    pub fn report_progress(&self, op_id: i64, durable_bytes: u64) -> Result<Op, EngineError> {
        let mut inner = self.lock();
        Ok(Queue::new(&mut inner.db).report_progress(op_id, durable_bytes)?)
    }

    /// Mark an op done and record the remote revision + content hash on the
    /// file row. This — and only this — is what "synced" means.
    ///
    /// `downloaded_file_id`: the identity the JS bridge observed for the
    /// file on disk after a download. Normally `None` (the op's file ID is
    /// right). After a KeepBoth resolution the downloaded file is a *new*
    /// inode at the original path while the op still references the old
    /// file ID — the bridge passes the fresh identity so the row is
    /// re-keyed instead of marking the conflicted copy synced.
    pub fn complete_op(
        &self,
        op_id: i64,
        remote_rev: Option<i64>,
        content_hash: Option<&str>,
        downloaded_file_id: Option<FileId>,
    ) -> Result<Op, EngineError> {
        let mut inner = self.lock();
        let root = inner.root.clone();
        let op = Queue::new(&mut inner.db).complete(op_id)?;
        let effective_id = downloaded_file_id.unwrap_or(op.file_id);
        if let Some(rev) = remote_rev {
            if effective_id != op.file_id {
                // Re-key: the file at this path is a new inode. Stat it
                // for the real size + mtime — the op's total is the
                // remote size claim and a zero mtime would make the next
                // scan re-enqueue an upload of the just-downloaded file.
                let (size, mtime_ns) =
                    stat_file(Path::new(&op.path)).unwrap_or((op.total_bytes, 0));
                inner.db.upsert_file(&FileRow {
                    file_id: effective_id,
                    path: op.path.clone(),
                    parent_id: parent_id_of(&root, Path::new(&op.path)),
                    size,
                    mtime_ns,
                    hash: content_hash.map(|s| s.to_string()),
                    remote_rev: Some(rev),
                    state: FileState::Synced,
                    updated_at_ms: now_ms(),
                })?;
            } else {
                inner.db.set_file_remote_rev(&op.file_id, rev, content_hash)?;
                // The bytes on disk are the truth now: record their size
                // + mtime, or the next scan sees a mismatch against the
                // row and re-enqueues an upload of the just-transferred
                // file.
                if let Some((size, mtime_ns)) = stat_file(Path::new(&op.path)) {
                    inner.db.set_file_stat(&op.file_id, size, mtime_ns)?;
                }
            }
        } else {
            inner.db.set_file_state(&op.file_id, FileState::Synced)?;
        }
        Ok(op)
    }

    /// Fail an op. A `FLOOD_WAIT` in the error text parks the op (and the
    /// gate) for the full wait; anything else fails it plainly.
    pub fn fail_op(&self, op_id: i64, error: &str) -> Result<Op, EngineError> {
        let mut inner = self.lock();
        let flood = crate::sync::limits::parse_flood_wait(error);
        if let Some(secs) = flood {
            inner.flood.register(secs, Instant::now());
        }
        Ok(Queue::new(&mut inner.db).fail(op_id, error, flood)?)
    }

    pub fn list_pending(&self) -> Result<Vec<Op>, EngineError> {
        let mut inner = self.lock();
        Ok(Queue::new(&mut inner.db).list_pending()?)
    }

    /// Every row of the state DB, for the driver's channel-vs-local diff
    /// (`sync_list_files`).
    pub fn list_files(&self) -> Result<Vec<FileRow>, EngineError> {
        let mut inner = self.lock();
        Ok(inner.db.list_files()?)
    }

    /// Forget a file the channel deleted: drop its state row and cancel
    /// any live ops for it. The caller deletes the bytes from disk first
    /// (`localio::sync_apply_remote_delete`); this owns the DB half.
    /// Returns whether a row existed. A missing row is not an error — the
    /// file may never have been tracked.
    pub fn apply_remote_delete(&self, path: &Path) -> Result<bool, EngineError> {
        let mut inner = self.lock();
        let path_str = path.display().to_string();
        let Some(row) = inner.db.get_file_by_path(&path_str)? else {
            return Ok(false);
        };
        let id = row.file_id;
        inner.db.delete_file_row(&id)?;
        Queue::new(&mut inner.db).cancel_live_for_file(&id)?;
        Ok(true)
    }

    /// Requeue transfers that went quiet (JS bridge died mid-transfer).
    /// Called by `sync_now` before the scan. Kept progress is preserved.
    pub fn requeue_stale_ops(&self, older_than_ms: i64) -> Result<usize, EngineError> {
        let mut inner = self.lock();
        Ok(Queue::new(&mut inner.db).requeue_stale(older_than_ms)?)
    }

    // ── conflicts ────────────────────────────────────────────────────────

    /// Record a conflict found by the JS executor (e.g. the remote revision
    /// moved while a local op was in flight). Returns the conflict id.
    /// The file is marked `conflict` and every live op for it is failed, so
    /// no transfer runs until the user resolves it.
    pub fn record_conflict(
        &self,
        file_id: FileId,
        local_path: &str,
        remote_path: Option<&str>,
        base_rev: Option<i64>,
        remote_rev: Option<i64>,
    ) -> Result<i64, EngineError> {
        let mut inner = self.lock();
        let id = inner.db.insert_conflict(&file_id, local_path, remote_path, base_rev, remote_rev)?;
        inner.db.set_file_state(&file_id, FileState::Conflict)?;
        Queue::new(&mut inner.db)
            .fail_live_for_file(&file_id, "conflict open — resolve before syncing")?;
        Ok(id)
    }

    pub fn list_conflicts(&self) -> Result<Vec<ConflictRow>, EngineError> {
        let mut inner = self.lock();
        Ok(inner.db.list_open_conflicts()?)
    }

    /// Resolve a conflict. `KeepBoth` is the only choice that cannot lose
    /// data and is what the UI offers first.
    pub fn resolve_conflict(
        &self,
        conflict_id: i64,
        choice: ConflictChoice,
    ) -> Result<Vec<i64>, EngineError> {
        let mut inner = self.lock();
        let conflict = inner
            .db
            .get_conflict(conflict_id)?
            .ok_or(EngineError::ConflictNotFound(conflict_id))?;
        let mut enqueued: Vec<i64> = Vec::new();
        let today = chrono_date();
        match choice {
            ConflictChoice::KeepBoth => {
                // The local file keeps its bytes under a conflicted-copy name;
                // the remote version downloads to the original path.
                let copy_name = conflicted_copy_name(
                    &conflict.local_path,
                    &inner.device_name,
                    &today,
                );
                let copy_path = PathBuf::from(&copy_name);
                if Path::new(&conflict.local_path).exists() {
                    std::fs::rename(&conflict.local_path, &copy_path)?;
                }
                // The row follows the inode to its new (copy) path; the
                // original path will be re-created by the download below
                // under a fresh identity (see `complete_op`).
                if let Some(row) = inner.db.get_file_by_id(&conflict.file_id)? {
                    inner.db.upsert_file(&FileRow { path: copy_name.clone(), ..row })?;
                }
                if let Some(id) = PlatformIdentityProvider.identity(&copy_path) {
                    let mut q = Queue::new(&mut inner.db);
                    enqueued.push(q.enqueue(&NewOp::upload(
                        id,
                        &copy_name,
                        std::fs::metadata(&copy_path).map(|m| m.len()).unwrap_or(0),
                        None,
                    ))?);
                    enqueued.push(q.enqueue(&NewOp {
                        file_id: conflict.file_id,
                        kind: OpKind::Download,
                        path: conflict.local_path.clone(),
                        new_path: None,
                        batch_id: None,
                        total_bytes: 0,
                        base_rev: conflict.remote_rev,
                    })?);
                }
                inner.db.resolve_conflict_row(conflict_id, "resolved_keep_both")?;
            }
            ConflictChoice::KeepLocal => {
                let mut q = Queue::new(&mut inner.db);
                enqueued.push(q.enqueue(&NewOp::upload(
                    conflict.file_id,
                    &conflict.local_path,
                    std::fs::metadata(&conflict.local_path).map(|m| m.len()).unwrap_or(0),
                    conflict.remote_rev,
                ))?);
                inner.db.resolve_conflict_row(conflict_id, "resolved_keep_local")?;
            }
            ConflictChoice::KeepRemote => {
                let mut q = Queue::new(&mut inner.db);
                enqueued.push(q.enqueue(&NewOp {
                    file_id: conflict.file_id,
                    kind: OpKind::Download,
                    path: conflict.local_path.clone(),
                    new_path: None,
                    batch_id: None,
                    total_bytes: 0,
                    base_rev: conflict.remote_rev,
                })?);
                inner.db.resolve_conflict_row(conflict_id, "resolved_keep_remote")?;
            }
        }
        inner.db.set_file_state(&conflict.file_id, FileState::Pending)?;
        Ok(enqueued)
    }

    /// Pure conflict decision (exposed for the commands layer + tests).
    pub fn decide_conflict(&self, input: ConflictInput) -> ConflictOutcome {
        resolve(input)
    }

    // ── selective sync ───────────────────────────────────────────────────

    pub fn set_folder_enabled(&self, path: &str, enabled: bool) -> Result<(), EngineError> {
        let mut inner = self.lock();
        Ok(inner.db.set_folder_enabled(path, enabled)?)
    }

    pub fn list_selective_sync(&self) -> Result<Vec<(String, bool)>, EngineError> {
        let mut inner = self.lock();
        Ok(inner.db.list_selective_sync()?)
    }

    /// Hash a file on demand (used by the bridge before an upload resumes,
    /// to check the bytes are still the bytes that were hashed).
    pub fn hash_file(&self, path: &Path) -> Result<String, EngineError> {
        Ok(content_hash(path)?)
    }
}

/// (size, mtime_ns) for a file on disk, or None when it cannot be read.
fn stat_file(path: &Path) -> Option<(u64, i64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| (d.as_secs() as i64) * 1_000_000_000 + d.subsec_nanos() as i64)
        .unwrap_or(0);
    Some((meta.len(), mtime_ns))
}

/// The executor's download temp suffix. Temp files are never sync files:
/// the scan and the watcher both skip them, so a half-written download is
/// never mistaken for a new local file.
const DOWNLOAD_TEMP_SUFFIX: &str = ".hcloud-download";

fn is_download_temp(path: &Path) -> bool {
    path.to_string_lossy().ends_with(DOWNLOAD_TEMP_SUFFIX)
}

/// Expand a directory rename into one rename op per tracked file inside
/// it. Files the channel never saw just get their row repointed; a live
/// upload is repointed in place. Per-file failures are logged and skipped
/// — the startup scan is the safety net, and one bad file must not fail
/// the whole directory.
fn rename_dir_contents(inner: &mut Inner, root: &Path, from_dir: &Path, to_dir: &Path) {
    for entry in walkdir::WalkDir::new(to_dir).follow_links(false) {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let new_path = entry.path();
        let Ok(rel) = new_path.strip_prefix(to_dir) else {
            continue;
        };
        let old_path = from_dir.join(rel);
        let old_str = old_path.display().to_string();
        let new_str = new_path.display().to_string();
        let result = (|| -> Result<(), EngineError> {
            let Some(row) = inner.db.get_file_by_path(&old_str)? else {
                return Ok(()); // untracked file inside the folder: the scan picks it up
            };
            inner.db.upsert_file(&FileRow {
                path: new_str.clone(),
                parent_id: parent_id_of(root, new_path),
                ..row.clone()
            })?;
            let mut q = Queue::new(&mut inner.db);
            q.repath_live_upload(&row.file_id, &new_str)?;
            if row.remote_rev.is_some() && !q.has_live_op(&row.file_id, OpKind::Rename)? {
                q.enqueue(&NewOp {
                    file_id: row.file_id,
                    kind: OpKind::Rename,
                    path: old_str.clone(),
                    new_path: Some(new_str.clone()),
                    batch_id: None,
                    total_bytes: 0,
                    base_rev: row.remote_rev,
                })?;
            } else if row.remote_rev.is_none()
                && q.live_op(&row.file_id, OpKind::Upload)?.is_none()
            {
                let size = std::fs::metadata(new_path).map(|m| m.len()).unwrap_or(0);
                q.enqueue(&NewOp::upload(row.file_id, &new_str, size, None))?;
            }
            Ok(())
        })();
        if let Err(e) = result {
            eprintln!("[hcloud-sync] directory rename {old_str} -> {new_str} failed: {e}");
        }
    }
}

/// `parentId: string | null` — the web engine's rule: a file directly under
/// the sync root has no parent; anything deeper names its parent folder
/// path. (Folder rows themselves are not synced in v1; the parent is a
/// path label, not a row.)
/// Which base owns `path`: the sync root, or the longest matching watched
/// folder (Windows round 2 item 5). Returns the base path and the watched
/// folder's remote id (`None` for the sync root), or `None` when the path is
/// under no known base. `starts_with` is component-wise, so `/Photos2`
/// never matches `/Photos`.
pub fn resolve_base(
    root: &Path,
    watched: &[WatchedFolder],
    path: &Path,
) -> Option<(PathBuf, Option<String>)> {
    let mut best: Option<(PathBuf, Option<String>)> = None;
    if path.starts_with(root) {
        best = Some((root.to_path_buf(), None));
    }
    for w in watched {
        let base = PathBuf::from(&w.path);
        if path.starts_with(&base) {
            let longer = best
                .as_ref()
                .map(|(b, _)| base.components().count() > b.components().count())
                .unwrap_or(true);
            if longer {
                best = Some((base, Some(w.remote_folder_id.clone())));
            }
        }
    }
    best
}

fn parent_id_of(root: &Path, path: &Path) -> Option<String> {
    let parent = path.parent()?;
    if parent == root {
        None
    } else {
        Some(parent.display().to_string())
    }
}

/// Today's date as `YYYY-MM-DD`, without a date crate (the engine has none).
fn chrono_date() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86400) as i64;
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

/// Default sync root for a home directory: `~/HCloud`.
pub fn default_sync_root(home: &Path) -> PathBuf {
    home.join(DEFAULT_SYNC_ROOT_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("hcloud-sync-engine-{name}"));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(root: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = root.join(name);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let mut f = std::fs::File::create(&path).unwrap();
        f.write_all(bytes).unwrap();
        path
    }

    #[test]
    fn scan_discovers_new_files_and_reconciles_on_second_scan() {
        let root = tmp_root("scan");
        write(&root, "a.txt", b"hello");
        write(&root, "sub/b.txt", b"world");
        let engine = SyncEngine::open_in_memory(&root).unwrap();

        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.scanned, 2);
        assert_eq!(diff.added, 2);
        assert_eq!(diff.enqueued, 2);
        assert_eq!(engine.status().pending_ops, 2);

        // Second scan: nothing changed, nothing enqueued.
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.unchanged, 2);
        assert_eq!(diff.enqueued, 0);

        // Edit one file: one modify, one refreshed op (still 2 pending —
        // the upload is refreshed, not duplicated).
        std::thread::sleep(Duration::from_millis(5));
        write(&root, "a.txt", b"hello again, longer");
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.modified, 1);
        assert_eq!(diff.enqueued, 1);
        assert_eq!(engine.status().pending_ops, 2, "edit refreshes the pending upload, never duplicates it");
        let pending = engine.list_pending().unwrap();
        let a_op = pending.iter().find(|o| o.path.ends_with("a.txt")).unwrap();
        assert_eq!(a_op.total_bytes, 19, "refreshed op carries the new size");

        // Delete one file: a delete op is enqueued (it was synced before?
        // remote_rev is None for scan-added files, so no remote delete is
        // needed — the row just goes away).
        std::fs::remove_file(root.join("sub/b.txt")).unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.deleted, 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_enqueues_remote_delete_only_for_previously_synced_files() {
        let root = tmp_root("scan-del");
        let path = write(&root, "gone.txt", b"data");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        // Pretend the file was synced: give it a remote revision.
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        {
            let mut inner = engine.lock();
            inner.db.set_file_remote_rev(&id, 42, None).unwrap();
        }
        std::fs::remove_file(&path).unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.deleted, 1);
        assert_eq!(diff.enqueued, 1, "a delete op must exist for a synced file");
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].kind, OpKind::Delete);
        assert_eq!(pending[0].base_rev, Some(42));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn rename_of_unsynced_file_repoints_the_pending_upload() {
        // A rename must never produce a delete op — and for a file the
        // channel never saw there is nothing remote to rename, so no
        // rename op either: the pending upload is repointed in place to
        // the new path (same op, same bytes). A rename op here would
        // always fail in the executor — it refuses to rename a file with
        // no index entry. (Windows sync track, 29 Nov 2026: the old
        // version of this test expected one rename op; that rule was
        // wrong for unsynced files. A rename of a SYNCED file still
        // enqueues exactly one rename op — see the scan test
        // `scan_path_only_change_is_a_rename_not_an_upload`.)
        let root = tmp_root("rename");
        let from = write(&root, "old.txt", b"same bytes");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&from).unwrap();
        let upload_id = engine.list_pending().unwrap()[0].id;
        let to = root.join("new.txt");
        std::fs::rename(&from, &to).unwrap();
        engine
            .apply_watcher_event(FsEvent {
                file_id: Some(id),
                path: to.clone(),
                kind: FsEventKind::Renamed { from: from.clone() },
            })
            .unwrap();
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 1, "one op: the repointed upload, nothing else");
        assert_eq!(pending[0].id, upload_id, "same op, repointed — not a new op");
        assert_eq!(pending[0].kind, OpKind::Upload);
        assert_eq!(pending[0].path, to.display().to_string());
        assert!(
            !pending.iter().any(|o| o.kind == OpKind::Rename),
            "nothing remote to rename for a file the channel never saw"
        );
        assert!(
            !pending.iter().any(|o| o.kind == OpKind::Delete),
            "a rename must never produce a delete op"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn bulk_enqueue_is_one_batch_with_per_file_ops_and_skips() {
        let root = tmp_root("batch");
        let a = write(&root, "a.txt", b"a");
        let b = write(&root, "b.txt", b"bb");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        let receipt = engine
            .enqueue_batch(vec![
                BatchFile { path: a.display().to_string(), size: 1 },
                BatchFile { path: b.display().to_string(), size: 2 },
                BatchFile { path: root.join("missing.txt").display().to_string(), size: 0 },
            ])
            .unwrap();
        assert_eq!(receipt.op_ids.len(), 2);
        assert_eq!(receipt.skipped.len(), 1);
        assert!(receipt.batch_id.starts_with("batch-"));
        let pending = engine.list_pending().unwrap();
        assert!(pending.iter().all(|o| o.batch_id.as_deref() == Some(receipt.batch_id.as_str())));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn next_op_refuses_while_js_bridge_is_offline_and_during_flood_wait() {
        let root = tmp_root("offline");
        write(&root, "a.txt", b"x");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        // Bridge never announced: honest refusal, not a fake op.
        assert!(matches!(engine.next_op().unwrap_err(), EngineError::JsBridgeOffline));
        engine.set_js_bridge_online(true);
        assert!(engine.next_op().unwrap().is_some());
        // Flood wait parks everything.
        let op = engine.next_op().unwrap().unwrap();
        engine.fail_op(op.id, "upload failed: FLOOD_WAIT_60").unwrap();
        assert!(engine.next_op().unwrap().is_none(), "gate shut during FLOOD_WAIT");
        let status = engine.status();
        assert!(status.flood_wait_remaining_secs > 0);
        assert!(status.flood_wait_remaining_secs <= 60);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn conflict_keep_both_preserves_both_versions() {
        let root = tmp_root("conflict");
        let path = write(&root, "notes.md", b"local edit");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        let cid = engine
            .record_conflict(id, &path.display().to_string(), None, Some(5), Some(6))
            .unwrap();
        let enqueued = engine.resolve_conflict(cid, ConflictChoice::KeepBoth).unwrap();
        assert_eq!(enqueued.len(), 2, "upload the copy + download the remote");
        assert!(!path.exists(), "original path is freed for the remote download");
        let copy = std::fs::read_dir(&root)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .find(|n| n.contains("conflicted copy"));
        assert!(copy.is_some(), "a conflicted copy must exist on disk");
        assert_eq!(engine.list_conflicts().unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn complete_op_is_the_only_thing_that_means_synced() {
        let root = tmp_root("complete");
        let path = write(&root, "a.txt", b"data");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        engine.set_js_bridge_online(true);
        let op = engine.next_op().unwrap().unwrap();
        engine.report_progress(op.id, 4).unwrap();
        let done = engine.complete_op(op.id, Some(9), Some("cafebabe"), None).unwrap();
        assert_eq!(done.status, crate::sync::queue::OpStatus::Done);
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        let row = {
            let mut inner = engine.lock();
            inner.db.get_file_by_id(&id).unwrap().unwrap()
        };
        assert_eq!(row.state, FileState::Synced);
        assert_eq!(row.remote_rev, Some(9));
        assert_eq!(row.hash.as_deref(), Some("cafebabe"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn complete_op_rekey_stats_the_file_instead_of_zero_mtime() {
        // Gap (Windows sync track): the re-key branch upserted
        // size=op.total_bytes, mtime_ns=0, so the next scan saw a
        // mismatch and re-enqueued an upload of the just-downloaded file.
        let root = tmp_root("rekey");
        let path = write(&root, "a.txt", b"downloaded bytes");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.set_js_bridge_online(true);
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        let op_id = engine
            .enqueue_remote(NewOp {
                file_id: id,
                kind: OpKind::Download,
                path: path.display().to_string(),
                new_path: None,
                batch_id: None,
                total_bytes: 999, // deliberately wrong: the remote size claim
                base_rev: Some(5),
            })
            .unwrap();
        let fresh = FileId { volume: 999, index: 888 };
        engine.complete_op(op_id, Some(7), Some("hash"), Some(fresh)).unwrap();
        let row = {
            let mut inner = engine.lock();
            inner.db.get_file_by_id(&fresh).unwrap().expect("re-keyed row")
        };
        assert_eq!(row.size, 16, "real size from disk, not the op's total_bytes");
        assert!(row.mtime_ns > 0, "real mtime from disk, never 0");
        assert_eq!(row.remote_rev, Some(7));
        assert_eq!(row.hash.as_deref(), Some("hash"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn complete_op_download_updates_the_row_stat_so_the_scan_stays_quiet() {
        // The non-re-key branch had the same hole the other way: it
        // recorded the remote revision but left the row's pre-download
        // size/mtime, so the next scan re-enqueued an upload.
        let root = tmp_root("complete-stat");
        let path = write(&root, "a.txt", b"downloaded bytes");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        {
            let mut inner = engine.lock();
            inner.db
                .upsert_file(&FileRow {
                    file_id: id,
                    path: path.display().to_string(),
                    parent_id: None,
                    size: 999,
                    mtime_ns: 1,
                    hash: None,
                    remote_rev: None,
                    state: FileState::Pending,
                    updated_at_ms: now_ms(),
                })
                .unwrap();
        }
        engine.set_js_bridge_online(true);
        let op_id = engine
            .enqueue_remote(NewOp {
                file_id: id,
                kind: OpKind::Download,
                path: path.display().to_string(),
                new_path: None,
                batch_id: None,
                total_bytes: 16,
                base_rev: Some(5),
            })
            .unwrap();
        engine.complete_op(op_id, Some(7), Some("hash"), None).unwrap();
        let row = {
            let mut inner = engine.lock();
            inner.db.get_file_by_id(&id).unwrap().expect("row")
        };
        assert_eq!(row.size, 16, "the row records the disk size after a download");
        assert!(row.mtime_ns > 1, "the row records the disk mtime after a download");
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.unchanged, 1);
        assert_eq!(diff.enqueued, 0, "a just-downloaded file must not re-enqueue an upload");
        let _ = std::fs::remove_dir_all(&root);
    }


    #[test]
    fn apply_remote_delete_removes_row_and_cancels_live_ops() {
        let root = tmp_root("apply-remote-delete");
        let path = write(&root, "gone.txt", b"doomed");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        engine.set_js_bridge_online(true);
        let op_id = engine
            .enqueue_remote(NewOp {
                file_id: id,
                kind: OpKind::Download,
                path: path.display().to_string(),
                new_path: None,
                batch_id: None,
                total_bytes: 6,
                base_rev: Some(3),
            })
            .unwrap();
        assert!(engine.apply_remote_delete(&path).unwrap());
        let row = {
            let mut inner = engine.lock();
            inner.db.get_file_by_id(&id).unwrap()
        };
        assert!(row.is_none());
        assert!(engine
            .list_pending()
            .unwrap()
            .iter()
            .all(|o| o.id != op_id));
        // A second call is a quiet no-op, not an error.
        assert!(!engine.apply_remote_delete(&path).unwrap());
    }
    #[test]
    fn scan_path_only_change_is_a_rename_not_an_upload() {
        // Gap (Windows sync track): the scan enqueued an Upload for ANY
        // row difference, so a pure rename re-uploaded the whole file.
        let root = tmp_root("scan-rename");
        let from = write(&root, "old.txt", b"same bytes");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&from).unwrap();
        {
            let mut inner = engine.lock();
            inner.db.set_file_remote_rev(&id, 42, Some("abc")).unwrap();
        }
        engine.set_js_bridge_online(true);
        let op = engine.next_op().unwrap().unwrap();
        engine.complete_op(op.id, Some(42), Some("abc"), None).unwrap();
        assert_eq!(engine.status().pending_ops, 0);
        let to = root.join("new.txt");
        std::fs::rename(&from, &to).unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.modified, 1);
        assert_eq!(diff.enqueued, 1);
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].kind, OpKind::Rename);
        assert_eq!(pending[0].path, from.display().to_string());
        assert_eq!(pending[0].new_path.as_deref(), Some(to.to_str().unwrap()));
        assert_eq!(pending[0].base_rev, Some(42));
        assert!(
            !pending.iter().any(|o| o.kind == OpKind::Upload),
            "a rename must not upload"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_rename_of_unsynced_file_repoints_the_pending_upload() {
        // Never synced, so there is nothing remote to rename: the pending
        // upload is repointed at the new path in place — not duplicated,
        // and not left naming a file that no longer exists there.
        let root = tmp_root("scan-rename-unsynced");
        let from = write(&root, "old.txt", b"bytes");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        assert_eq!(engine.status().pending_ops, 1);
        let to = root.join("new.txt");
        std::fs::rename(&from, &to).unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.enqueued, 0, "no new op: the pending upload is repointed, not duplicated");
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].kind, OpKind::Upload);
        assert_eq!(pending[0].path, to.display().to_string(), "the upload now names the new path");
        let row = {
            let mut inner = engine.lock();
            inner
                .db
                .get_file_by_path(&to.display().to_string())
                .unwrap()
                .expect("row at new path")
        };
        assert!(row.remote_rev.is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn live_download_blocks_scan_and_watcher_uploads() {
        // Gap (Windows sync track): the scan/watcher saw a file being
        // downloaded and enqueued an upload for it — the download's own
        // temp move, or an edit landing mid-download, became an upload.
        let root = tmp_root("live-download-guard");
        let path = write(&root, "a.txt", b"remote version");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        engine.set_js_bridge_online(true);
        let dl = engine
            .enqueue_remote(NewOp {
                file_id: id,
                kind: OpKind::Download,
                path: path.display().to_string(),
                new_path: None,
                batch_id: None,
                total_bytes: 14,
                base_rev: Some(5),
            })
            .unwrap();
        std::thread::sleep(Duration::from_millis(5));
        write(&root, "a.txt", b"changed while downloading!");
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.enqueued, 0, "scan must not enqueue an upload under a live download");
        engine
            .apply_watcher_event(FsEvent {
                file_id: Some(id),
                path: path.clone(),
                kind: FsEventKind::Modified,
            })
            .unwrap();
        let pending = engine.list_pending().unwrap();
        assert_eq!(
            pending.iter().filter(|o| o.kind == OpKind::Upload).count(),
            1,
            "no second upload may appear under a live download (the first scan's upload stays)"
        );
        assert!(
            pending.iter().any(|o| o.id == dl && o.kind == OpKind::Download),
            "the download itself survives"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_ignores_hcloud_download_temp_files() {
        // The executor downloads to `<name>.hcloud-download` next to the
        // target. The scan must never treat a temp file as a file to sync.
        let root = tmp_root("scan-temp");
        write(&root, "a.txt", b"real");
        write(&root, "b.txt.hcloud-download", b"partial download bytes");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.scanned, 1, "the temp file is not a sync file");
        assert_eq!(diff.added, 1);
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert!(pending[0].path.ends_with("a.txt"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn folder_rename_event_expands_to_per_file_renames() {
        // Gap (Windows sync track): a directory rename produced no ops at
        // all — the directory has no file row, so the Renamed arm returned
        // early. Files-only v1 means N file renames for one folder rename.
        let root = tmp_root("dir-rename");
        write(&root, "photos/a.txt", b"aaa");
        write(&root, "photos/b.txt", b"bbb");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        engine.set_js_bridge_online(true);
        for _ in 0..2 {
            let op = engine.next_op().unwrap().unwrap();
            engine.complete_op(op.id, Some(42), Some("hash"), None).unwrap();
        }
        assert_eq!(engine.status().pending_ops, 0);
        let from_dir = root.join("photos");
        let to_dir = root.join("pictures");
        std::fs::rename(&from_dir, &to_dir).unwrap();
        let dir_id = PlatformIdentityProvider.identity(&to_dir).unwrap();
        engine
            .apply_watcher_event(FsEvent {
                file_id: Some(dir_id),
                path: to_dir.clone(),
                kind: FsEventKind::Renamed { from: from_dir.clone() },
            })
            .unwrap();
        let pending = engine.list_pending().unwrap();
        let renames: Vec<&Op> = pending.iter().filter(|o| o.kind == OpKind::Rename).collect();
        assert_eq!(renames.len(), 2, "one rename op per file in the folder");
        for r in &renames {
            assert!(r.path.starts_with(&from_dir.display().to_string()));
            assert!(r.new_path.as_deref().unwrap().starts_with(&to_dir.display().to_string()));
            assert_eq!(r.base_rev, Some(42));
        }
        assert!(!pending.iter().any(|o| o.kind == OpKind::Upload));
        assert!(!pending.iter().any(|o| o.kind == OpKind::Delete));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_folder_rename_is_per_file_renames_without_watcher_events() {
        // The scan is the safety net for a folder rename the watcher
        // missed: each file's path changed with identical bytes, so each
        // one becomes a rename op.
        let root = tmp_root("scan-dir-rename");
        write(&root, "photos/a.txt", b"aaa");
        write(&root, "photos/b.txt", b"bbb");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        engine.set_js_bridge_online(true);
        for _ in 0..2 {
            let op = engine.next_op().unwrap().unwrap();
            engine.complete_op(op.id, Some(42), Some("hash"), None).unwrap();
        }
        std::fs::rename(root.join("photos"), root.join("pictures")).unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.enqueued, 2);
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.iter().filter(|o| o.kind == OpKind::Rename).count(), 2);
        assert!(!pending.iter().any(|o| o.kind == OpKind::Upload));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn chrono_date_is_yyyy_mm_dd() {
        let d = chrono_date();
        assert_eq!(d.len(), 10);
        assert_eq!(&d[4..5], "-");
        assert_eq!(&d[7..8], "-");
        assert!(d.starts_with("2026-"), "today is in 2026: {d}");
    }

    #[test]
    fn watched_folder_scan_enqueues_uploads_under_the_watched_root() {
        // Windows round 2 item 5: a registered folder is scanned like the
        // sync root — a file directly inside it gets an upload op, and its
        // row's parent is None (the watched folder itself is the parent).
        let root = tmp_root("watch-root");
        let watched = tmp_root("watch-photos");
        write(&watched, "a.jpg", b"photo");
        write(&watched, "sub/b.jpg", b"nested");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.register_watched_folder(&watched, "remote-photos").unwrap();
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.scanned, 2);
        assert_eq!(diff.added, 2);
        assert_eq!(diff.enqueued, 2);
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 2);
        let top = pending.iter().find(|o| o.path.ends_with("a.jpg")).unwrap();
        assert_eq!(top.kind, OpKind::Upload);
        let id = PlatformIdentityProvider.identity(&watched.join("a.jpg")).unwrap();
        let row = engine.lock().db.get_file_by_id(&id).unwrap().unwrap();
        assert_eq!(row.parent_id, None);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&watched);
    }

    #[test]
    fn watched_folder_event_enqueues_upload() {
        // A create under a watched folder enqueues an upload — the event
        // path must resolve the watched base, not the sync root.
        let root = tmp_root("watch-ev-root");
        let watched = tmp_root("watch-ev-photos");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.register_watched_folder(&watched, "remote-photos").unwrap();
        let path = write(&watched, "new.jpg", b"just added");
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        engine
            .apply_watcher_event(FsEvent {
                file_id: Some(id),
                path: path.clone(),
                kind: FsEventKind::Created,
            })
            .unwrap();
        let pending = engine.list_pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].path, path.display().to_string());
        assert_eq!(pending[0].kind, OpKind::Upload);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&watched);
    }

    #[test]
    fn watched_folder_unregister_stops_covering_it() {
        let root = tmp_root("watch-unreg-root");
        let watched = tmp_root("watch-unreg-photos");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.register_watched_folder(&watched, "remote-photos").unwrap();
        engine.unregister_watched_folder(&watched).unwrap();
        assert!(engine.list_watched_folders().unwrap().is_empty());
        write(&watched, "after.jpg", b"too late");
        let diff = engine.full_scan().unwrap();
        assert_eq!(diff.scanned, 0, "an unregistered folder is not scanned");
        assert_eq!(diff.enqueued, 0);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&watched);
    }

    #[test]
    fn start_succeeds_when_a_file_was_replaced() {
        // 29 Nov 2026: the engine never started on the user's machine —
        // `state error: sqlite error: UNIQUE constraint failed: files.path`
        // — because a file replaced on disk kept its path but got a new OS
        // identity, and the startup scan's upsert for the new identity hit
        // the stale row holding that path. Seed that exact DB state (a
        // stale row for a path the real file now occupies) and start().
        let root = tmp_root("replaced");
        let path = write(&root, "a.txt", b"hello");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        let stale = FileId { volume: 999, index: 999 };
        engine
            .lock()
            .db
            .upsert_file(&FileRow {
                file_id: stale,
                path: path.display().to_string(),
                parent_id: None,
                size: 5,
                mtime_ns: 1,
                hash: None,
                remote_rev: None,
                state: FileState::Pending,
                updated_at_ms: now_ms(),
            })
            .unwrap();
        engine.start().unwrap();
        engine.stop();
        let files = engine.list_files().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, path.display().to_string());
        assert_ne!(files[0].file_id, stale);
        assert_eq!(engine.status().pending_ops, 1);
    }

    #[test]
    fn resolve_base_longest_match_wins() {
        let root = PathBuf::from("/home/user/HCloud");
        let watched = vec![
            WatchedFolder {
                path: "/home/user/Photos".to_string(),
                remote_folder_id: "r-photos".to_string(),
                added_at_ms: 0,
            },
            WatchedFolder {
                path: "/home/user/Photos/2025".to_string(),
                remote_folder_id: "r-2025".to_string(),
                added_at_ms: 0,
            },
        ];
        // A nested watched folder wins over its parent.
        let (base, remote) = resolve_base(&root, &watched, Path::new("/home/user/Photos/2025/a.jpg")).unwrap();
        assert_eq!(base, PathBuf::from("/home/user/Photos/2025"));
        assert_eq!(remote.as_deref(), Some("r-2025"));
        // Under the sync root: the root itself, no remote override.
        let (base, remote) = resolve_base(&root, &watched, Path::new("/home/user/HCloud/x.txt")).unwrap();
        assert_eq!(base, root);
        assert_eq!(remote, None);
        // Under neither: no base at all.
        assert_eq!(resolve_base(&root, &watched, Path::new("/etc/passwd")), None);
    }
}
