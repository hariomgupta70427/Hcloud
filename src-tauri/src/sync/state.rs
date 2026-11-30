//! SQLite state DB (WAL mode), keyed by file identity.
//!
//! The DB is the engine's memory: what is on disk, what revision Telegram
//! has, what is queued, what conflicts. One file (`sync-state.db`) holds
//! four tables:
//!
//! * `files` — one row per known file, keyed by [`FileId`] key. Path is
//!   `UNIQUE` so a rename updates the row instead of duplicating it.
//! * `ops` — the durable queue (see [`crate::sync::queue`]).
//! * `conflicts` — open conflicts awaiting a user decision.
//! * `selective_sync` — per-folder opt-outs for selective sync v1.
//! * `kv` — small engine metadata (schema version, last scan time).
//!
//! WAL mode is on so a killed process never leaves a torn write: an op
//! interrupted mid-way is still in the DB with its last acknowledged
//! `durable_bytes`, and the queue resumes from there.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::sync::identity::FileId;

#[derive(Debug, Error)]
pub enum StateError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

/// Sync state of one file, as the engine sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileState {
    /// Local and remote agree.
    Synced,
    /// A local change is queued (or in flight).
    Pending,
    /// A conflict is open for this file; no transfer runs until resolved.
    Conflict,
}

impl FileState {
    pub fn as_str(&self) -> &'static str {
        match self {
            FileState::Synced => "synced",
            FileState::Pending => "pending",
            FileState::Conflict => "conflict",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "pending" => FileState::Pending,
            "conflict" => FileState::Conflict,
            _ => FileState::Synced,
        }
    }
}

/// One known file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileRow {
    pub file_id: FileId,
    pub path: String,
    /// `parentId: string | null` — same rule as the web engine: a file with
    /// no parent is at the sync root.
    pub parent_id: Option<String>,
    pub size: u64,
    /// Modification time, nanoseconds since the Unix epoch.
    pub mtime_ns: i64,
    /// Flat SHA-256 from [`crate::sync::identity::content_hash`]; `None`
    /// until a transfer (or an explicit hash pass) has recorded one.
    pub hash: Option<String>,
    /// Remote (channel oplog) revision Telegram has for this file.
    pub remote_rev: Option<i64>,
    pub state: FileState,
    pub updated_at_ms: i64,
}

/// One user-chosen folder the engine watches in addition to the sync root
/// (Windows round 2 item 5). `path` is the absolute local folder;
/// `remote_folder_id` is the HCloud folder its files upload into.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WatchedFolder {
    pub path: String,
    pub remote_folder_id: String,
    pub added_at_ms: i64,
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// The state DB. Single-threaded by construction: the engine holds one
/// `StateDb` behind a `Mutex` and every method takes `&mut self`.
pub struct StateDb {
    conn: Connection,
    pub path: PathBuf,
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS files (
    file_id     TEXT PRIMARY KEY,
    path        TEXT NOT NULL UNIQUE,
    parent_id   TEXT,
    size        INTEGER NOT NULL,
    mtime_ns    INTEGER NOT NULL,
    hash        TEXT,
    remote_rev  INTEGER,
    state       TEXT NOT NULL DEFAULT 'synced',
    updated_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ops (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id             TEXT NOT NULL,
    kind                TEXT NOT NULL,
    path                TEXT NOT NULL,
    new_path            TEXT,
    batch_id            TEXT,
    status              TEXT NOT NULL DEFAULT 'pending',
    durable_bytes       INTEGER NOT NULL DEFAULT 0,
    total_bytes         INTEGER NOT NULL DEFAULT 0,
    base_rev            INTEGER,
    error               TEXT,
    flood_wait_until_ms INTEGER,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ops_status_idx ON ops (status, id);
CREATE TABLE IF NOT EXISTS conflicts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id     TEXT NOT NULL,
    local_path  TEXT NOT NULL,
    remote_path TEXT,
    base_rev    INTEGER,
    remote_rev  INTEGER,
    status      TEXT NOT NULL DEFAULT 'open',
    created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS selective_sync (
    path    TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS watched_folders (
    path             TEXT PRIMARY KEY,
    remote_folder_id TEXT NOT NULL,
    added_at_ms      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

impl StateDb {
    /// Open (creating parent dirs) and migrate. WAL mode + a busy timeout
    /// so a second reader never fails a write outright.
    pub fn open(path: &Path) -> Result<Self, StateError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "busy_timeout", "5000")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.execute_batch(SCHEMA)?;
        // A DB created before the path UNIQUE constraint existed can hold
        // two rows for one path; the scan's upsert would trip over the
        // stale one. Keep the newest row per path (highest rowid = last
        // inserted) and cancel its live ops. A no-op on a clean DB.
        conn.execute(
            "DELETE FROM ops WHERE file_id IN
                 (SELECT file_id FROM files
                  WHERE rowid NOT IN (SELECT MAX(rowid) FROM files GROUP BY path))
                 AND status IN ('pending', 'in_progress', 'flood_wait')",
            [],
        )?;
        conn.execute(
            "DELETE FROM files WHERE rowid NOT IN (SELECT MAX(rowid) FROM files GROUP BY path)",
            [],
        )?;
        conn.pragma_update(None, "user_version", "1")?;
        Ok(Self { conn, path: path.to_path_buf() })
    }

    /// Open an in-memory DB (tests).
    pub fn open_in_memory() -> Result<Self, StateError> {
        let conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.execute_batch(SCHEMA)?;
        Ok(Self { conn, path: PathBuf::from(":memory:") })
    }

    pub fn conn(&mut self) -> &mut Connection {
        &mut self.conn
    }

    // ── files ──────────────────────────────────────────────────────────────

    pub fn upsert_file(&mut self, row: &FileRow) -> Result<(), StateError> {
        // A file replaced on disk keeps its path but gets a new OS identity;
        // the stale row holding that path must go first, or the INSERT
        // violates the path UNIQUE constraint and the whole scan fails —
        // the engine then never starts (29 Nov 2026: exactly the state of
        // the DB on the user's machine). The stale row's live ops are
        // cancelled with it (same predicate as
        // `Queue::cancel_live_for_file`): they describe bytes of a file
        // that no longer exists, and the scan enqueues a fresh upload for
        // the new identity right after this returns.
        let tx = self.conn.transaction()?;
        tx.execute(
            "DELETE FROM ops WHERE file_id IN
                 (SELECT file_id FROM files WHERE path = ?1 AND file_id != ?2)
                 AND status IN ('pending', 'in_progress', 'flood_wait')",
            params![row.path, row.file_id.to_key()],
        )?;
        tx.execute(
            "DELETE FROM files WHERE path = ?1 AND file_id != ?2",
            params![row.path, row.file_id.to_key()],
        )?;
        tx.execute(
            "INSERT INTO files (file_id, path, parent_id, size, mtime_ns, hash, remote_rev, state, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(file_id) DO UPDATE SET
               path = excluded.path, parent_id = excluded.parent_id,
               size = excluded.size, mtime_ns = excluded.mtime_ns,
               hash = COALESCE(excluded.hash, files.hash),
               remote_rev = COALESCE(excluded.remote_rev, files.remote_rev),
               state = excluded.state, updated_at = excluded.updated_at",
            params![
                row.file_id.to_key(),
                row.path,
                row.parent_id,
                row.size as i64,
                row.mtime_ns,
                row.hash,
                row.remote_rev,
                row.state.as_str(),
                row.updated_at_ms,
            ],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn get_file_by_id(&mut self, id: &FileId) -> Result<Option<FileRow>, StateError> {
        self.conn
            .query_row(
                "SELECT file_id, path, parent_id, size, mtime_ns, hash, remote_rev, state, updated_at
                 FROM files WHERE file_id = ?1",
                params![id.to_key()],
                row_from_file,
            )
            .optional()
            .map_err(StateError::from)
    }

    pub fn get_file_by_path(&mut self, path: &str) -> Result<Option<FileRow>, StateError> {
        self.conn
            .query_row(
                "SELECT file_id, path, parent_id, size, mtime_ns, hash, remote_rev, state, updated_at
                 FROM files WHERE path = ?1",
                params![path],
                row_from_file,
            )
            .optional()
            .map_err(StateError::from)
    }

    pub fn list_files(&mut self) -> Result<Vec<FileRow>, StateError> {
        let mut stmt = self.conn.prepare(
            "SELECT file_id, path, parent_id, size, mtime_ns, hash, remote_rev, state, updated_at
             FROM files ORDER BY path",
        )?;
        let rows = stmt.query_map([], row_from_file)?.collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn set_file_state(&mut self, id: &FileId, state: FileState) -> Result<(), StateError> {
        self.conn.execute(
            "UPDATE files SET state = ?1, updated_at = ?2 WHERE file_id = ?3",
            params![state.as_str(), now_ms(), id.to_key()],
        )?;
        Ok(())
    }

    pub fn set_file_remote_rev(
        &mut self,
        id: &FileId,
        remote_rev: i64,
        hash: Option<&str>,
    ) -> Result<(), StateError> {
        self.conn.execute(
            "UPDATE files SET remote_rev = ?1, hash = COALESCE(?2, hash),
             state = 'synced', updated_at = ?3 WHERE file_id = ?4",
            params![remote_rev, hash, now_ms(), id.to_key()],
        )?;
        Ok(())
    }

    /// Record the size + mtime the file actually has on disk right now.
    /// Used when a transfer lands: the row must match the disk, or the
    /// next scan sees a mismatch and re-enqueues an upload of a file
    /// that only just synced.
    pub fn set_file_stat(&mut self, id: &FileId, size: u64, mtime_ns: i64) -> Result<(), StateError> {
        self.conn.execute(
            "UPDATE files SET size = ?1, mtime_ns = ?2, updated_at = ?3 WHERE file_id = ?4",
            params![size as i64, mtime_ns, now_ms(), id.to_key()],
        )?;
        Ok(())
    }

    pub fn delete_file_row(&mut self, id: &FileId) -> Result<(), StateError> {
        self.conn.execute("DELETE FROM files WHERE file_id = ?1", params![id.to_key()])?;
        Ok(())
    }

    // ── selective sync ─────────────────────────────────────────────────────

    pub fn set_folder_enabled(&mut self, path: &str, enabled: bool) -> Result<(), StateError> {
        self.conn.execute(
            "INSERT INTO selective_sync (path, enabled) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET enabled = excluded.enabled",
            params![path, enabled as i64],
        )?;
        Ok(())
    }

    pub fn list_selective_sync(&mut self) -> Result<Vec<(String, bool)>, StateError> {
        let mut stmt = self.conn.prepare("SELECT path, enabled FROM selective_sync ORDER BY path")?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0)))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    // ── watched folders (Windows round 2 item 5) ────────────────────────

    /// Register (or re-point) a watched folder. One row per local path.
    pub fn add_watched_folder(&mut self, path: &str, remote_folder_id: &str) -> Result<(), StateError> {
        self.conn.execute(
            "INSERT INTO watched_folders (path, remote_folder_id, added_at_ms) VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET remote_folder_id = excluded.remote_folder_id",
            params![path, remote_folder_id, now_ms()],
        )?;
        Ok(())
    }

    pub fn remove_watched_folder(&mut self, path: &str) -> Result<(), StateError> {
        self.conn.execute("DELETE FROM watched_folders WHERE path = ?1", params![path])?;
        Ok(())
    }

    pub fn list_watched_folders(&mut self) -> Result<Vec<WatchedFolder>, StateError> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, remote_folder_id, added_at_ms FROM watched_folders ORDER BY path")?;
        let rows = stmt
            .query_map([], |r| {
                Ok(WatchedFolder {
                    path: r.get(0)?,
                    remote_folder_id: r.get(1)?,
                    added_at_ms: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Is `path` synced? A folder disabled by the user disables everything
    /// under it; anything without an explicit opt-out is synced.
    pub fn is_path_synced(&mut self, path: &str) -> Result<bool, StateError> {
        let rows = self.list_selective_sync()?;
        let mut cur = Path::new(path);
        loop {
            let cur_str = cur.to_string_lossy();
            for (folder, enabled) in &rows {
                if folder == &*cur_str {
                    return Ok(*enabled);
                }
            }
            match cur.parent() {
                Some(parent) if parent != cur => cur = parent,
                _ => return Ok(true),
            }
        }
    }

    // ── conflicts ────────────────────────────────────────────────────────

    pub fn insert_conflict(
        &mut self,
        file_id: &FileId,
        local_path: &str,
        remote_path: Option<&str>,
        base_rev: Option<i64>,
        remote_rev: Option<i64>,
    ) -> Result<i64, StateError> {
        self.conn.execute(
            "INSERT INTO conflicts (file_id, local_path, remote_path, base_rev, remote_rev, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'open', ?6)",
            params![file_id.to_key(), local_path, remote_path, base_rev, remote_rev, now_ms()],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn list_open_conflicts(&mut self) -> Result<Vec<ConflictRow>, StateError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, file_id, local_path, remote_path, base_rev, remote_rev, status, created_at
             FROM conflicts WHERE status = 'open' ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], row_from_conflict)?.collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_conflict(&mut self, id: i64) -> Result<Option<ConflictRow>, StateError> {
        self.conn
            .query_row(
                "SELECT id, file_id, local_path, remote_path, base_rev, remote_rev, status, created_at
                 FROM conflicts WHERE id = ?1",
                params![id],
                row_from_conflict,
            )
            .optional()
            .map_err(StateError::from)
    }

    pub fn resolve_conflict_row(&mut self, id: i64, status: &str) -> Result<(), StateError> {
        self.conn.execute(
            "UPDATE conflicts SET status = ?1 WHERE id = ?2",
            params![status, id],
        )?;
        Ok(())
    }

    // ── kv ─────────────────────────────────────────────────────────────────

    pub fn kv_get(&mut self, key: &str) -> Result<Option<String>, StateError> {
        self.conn
            .query_row("SELECT value FROM kv WHERE key = ?1", params![key], |r| r.get(0))
            .optional()
            .map_err(StateError::from)
    }

    pub fn kv_set(&mut self, key: &str, value: &str) -> Result<(), StateError> {
        self.conn.execute(
            "INSERT INTO kv (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }
}

fn row_from_conflict(row: &rusqlite::Row<'_>) -> rusqlite::Result<ConflictRow> {
    let key: String = row.get(1)?;
    Ok(ConflictRow {
        id: row.get(0)?,
        file_id: FileId::from_key(&key).unwrap_or(FileId { volume: 0, index: 0 }),
        local_path: row.get(2)?,
        remote_path: row.get(3)?,
        base_rev: row.get(4)?,
        remote_rev: row.get(5)?,
        status: row.get(6)?,
        created_at_ms: row.get(7)?,
    })
}

/// One open conflict awaiting a user decision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConflictRow {
    pub id: i64,
    pub file_id: FileId,
    pub local_path: String,
    pub remote_path: Option<String>,
    pub base_rev: Option<i64>,
    pub remote_rev: Option<i64>,
    /// 'open' | 'resolved_keep_local' | 'resolved_keep_remote' | 'resolved_keep_both'
    pub status: String,
    pub created_at_ms: i64,
}

fn row_from_file(row: &rusqlite::Row<'_>) -> rusqlite::Result<FileRow> {
    let key: String = row.get(0)?;
    Ok(FileRow {
        file_id: FileId::from_key(&key).unwrap_or(FileId { volume: 0, index: 0 }),
        path: row.get(1)?,
        parent_id: row.get(2)?,
        size: row.get::<_, i64>(3)? as u64,
        mtime_ns: row.get(4)?,
        hash: row.get(5)?,
        remote_rev: row.get(6)?,
        state: FileState::from_db(&row.get::<_, String>(7)?),
        updated_at_ms: row.get(8)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: FileId, path: &str) -> FileRow {
        FileRow {
            file_id: id,
            path: path.to_string(),
            parent_id: None,
            size: 42,
            mtime_ns: 1_000_000,
            hash: Some("abc".to_string()),
            remote_rev: Some(7),
            state: FileState::Synced,
            updated_at_ms: now_ms(),
        }
    }

    #[test]
    fn file_round_trip_by_id_and_path() {
        let mut db = StateDb::open_in_memory().unwrap();
        let id = FileId { volume: 1, index: 2 };
        db.upsert_file(&row(id, "/root/a.txt")).unwrap();
        let by_id = db.get_file_by_id(&id).unwrap().expect("row by id");
        assert_eq!(by_id.path, "/root/a.txt");
        assert_eq!(by_id.remote_rev, Some(7));
        let by_path = db.get_file_by_path("/root/a.txt").unwrap().expect("row by path");
        assert_eq!(by_path.file_id, id);
    }

    #[test]
    fn upsert_file_replaces_stale_row_for_same_path() {
        // 29 Nov 2026: a file replaced on disk keeps its path but gets a
        // new OS identity. The old row holding that path must not make the
        // upsert — and the whole startup scan — fail with
        // UNIQUE constraint failed: files.path.
        let mut db = StateDb::open_in_memory().unwrap();
        let stale = FileId { volume: 1, index: 1 };
        let fresh = FileId { volume: 1, index: 2 };
        db.upsert_file(&row(stale, "/root/a.txt")).unwrap();
        db.upsert_file(&row(fresh, "/root/a.txt")).unwrap();
        let files = db.list_files().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].file_id, fresh);
        assert!(db.get_file_by_id(&stale).unwrap().is_none());
    }

    #[test]
    fn upsert_file_cancels_stale_live_ops() {
        use crate::sync::queue::{NewOp, Queue};
        let mut db = StateDb::open_in_memory().unwrap();
        let stale = FileId { volume: 1, index: 1 };
        let fresh = FileId { volume: 1, index: 2 };
        let other = FileId { volume: 1, index: 3 };
        db.upsert_file(&row(stale, "/root/a.txt")).unwrap();
        Queue::new(&mut db)
            .enqueue(&NewOp::upload(stale, "/root/a.txt", 42, None))
            .unwrap();
        db.upsert_file(&row(other, "/root/b.txt")).unwrap();
        Queue::new(&mut db)
            .enqueue(&NewOp::upload(other, "/root/b.txt", 42, None))
            .unwrap();
        db.upsert_file(&row(fresh, "/root/a.txt")).unwrap();
        let pending = Queue::new(&mut db).list_pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].file_id, other);
    }

    #[test]
    fn open_dedupes_legacy_duplicate_paths() {
        use crate::sync::queue::Queue;
        // A DB created before the path UNIQUE constraint existed can hold
        // two rows for one path. Opening it must keep the newest row per
        // path (and cancel its live ops) instead of failing the first scan
        // that touches it.
        let dir = std::env::temp_dir().join("hcloud-sync-state-legacy-dedupe");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("sync-state.db");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE files (
                    file_id TEXT PRIMARY KEY, path TEXT NOT NULL,
                    parent_id TEXT, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
                    hash TEXT, remote_rev INTEGER, state TEXT NOT NULL DEFAULT 'synced',
                    updated_at INTEGER NOT NULL);
                CREATE TABLE ops (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT NOT NULL,
                    kind TEXT NOT NULL, path TEXT NOT NULL, new_path TEXT,
                    batch_id TEXT, status TEXT NOT NULL DEFAULT 'pending',
                    durable_bytes INTEGER NOT NULL DEFAULT 0,
                    total_bytes INTEGER NOT NULL DEFAULT 0, base_rev INTEGER,
                    error TEXT, flood_wait_until_ms INTEGER,
                    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);",
            )
            .unwrap();
            conn.execute(
                "INSERT INTO files VALUES ('1:1', '/root/a.txt', NULL, 1, 1, NULL, NULL, 'synced', 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO files VALUES ('1:2', '/root/a.txt', NULL, 2, 2, NULL, NULL, 'synced', 2)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ops (file_id, kind, path, status, total_bytes, created_at, updated_at)
                 VALUES ('1:1', 'upload', '/root/a.txt', 'pending', 1, 1, 1)",
                [],
            )
            .unwrap();
        }
        let mut db = StateDb::open(&db_path).unwrap();
        let files = db.list_files().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].file_id, FileId { volume: 1, index: 2 });
        assert!(Queue::new(&mut db).list_pending().unwrap().is_empty());
    }

    #[test]
    fn upsert_on_same_id_updates_path_not_duplicates() {
        // A rename updates the row: same file ID, new path, still one row.
        let mut db = StateDb::open_in_memory().unwrap();
        let id = FileId { volume: 1, index: 2 };
        db.upsert_file(&row(id, "/root/a.txt")).unwrap();
        db.upsert_file(&row(id, "/root/b.txt")).unwrap();
        let files = db.list_files().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "/root/b.txt");
        assert!(db.get_file_by_path("/root/a.txt").unwrap().is_none());
    }

    #[test]
    fn reopening_a_file_db_keeps_rows() {
        // Simulated kill: close and reopen — the DB is the memory.
        let path = std::env::temp_dir().join("hcloud-sync-test-state.db");
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(format!("{}.wal", path.display()));
        let _ = std::fs::remove_file(format!("{}-shm", path.display()));
        {
            let mut db = StateDb::open(&path).unwrap();
            db.upsert_file(&row(FileId { volume: 9, index: 9 }, "/root/keep.txt")).unwrap();
        }
        let mut db2 = StateDb::open(&path).unwrap();
        assert!(db2.get_file_by_path("/root/keep.txt").unwrap().is_some());
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(format!("{}.wal", path.display()));
        let _ = std::fs::remove_file(format!("{}-shm", path.display()));
    }

    #[test]
    fn selective_sync_folder_opt_out_covers_children() {
        let mut db = StateDb::open_in_memory().unwrap();
        assert!(db.is_path_synced("/root/photos/a.jpg").unwrap());
        db.set_folder_enabled("/root/photos", false).unwrap();
        assert!(!db.is_path_synced("/root/photos/a.jpg").unwrap());
        assert!(db.is_path_synced("/root/docs/b.txt").unwrap());
        db.set_folder_enabled("/root/photos", true).unwrap();
        assert!(db.is_path_synced("/root/photos/a.jpg").unwrap());
    }

    #[test]
    fn file_state_transitions() {
        let mut db = StateDb::open_in_memory().unwrap();
        let id = FileId { volume: 1, index: 5 };
        db.upsert_file(&row(id, "/root/s.txt")).unwrap();
        db.set_file_state(&id, FileState::Pending).unwrap();
        assert_eq!(db.get_file_by_id(&id).unwrap().unwrap().state, FileState::Pending);
        db.set_file_remote_rev(&id, 11, Some("deadbeef")).unwrap();
        let after = db.get_file_by_id(&id).unwrap().unwrap();
        assert_eq!(after.state, FileState::Synced);
        assert_eq!(after.remote_rev, Some(11));
        assert_eq!(after.hash.as_deref(), Some("deadbeef"));
    }

    #[test]
    fn watched_folders_round_trip() {
        // Windows round 2 item 5: a watched folder is one DB row — its
        // local path and the remote folder it uploads into.
        let mut db = StateDb::open_in_memory().unwrap();
        assert!(db.list_watched_folders().unwrap().is_empty());
        db.add_watched_folder("/home/user/Photos", "remote-photos").unwrap();
        db.add_watched_folder("/home/user/Docs", "remote-docs").unwrap();
        // Re-adding the same path re-points it, never duplicates it.
        db.add_watched_folder("/home/user/Photos", "remote-photos-2").unwrap();
        let list = db.list_watched_folders().unwrap();
        assert_eq!(list.len(), 2);
        let photos = list.iter().find(|w| w.path == "/home/user/Photos").unwrap();
        assert_eq!(photos.remote_folder_id, "remote-photos-2");
        db.remove_watched_folder("/home/user/Docs").unwrap();
        let list = db.list_watched_folders().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].path, "/home/user/Photos");
    }
}
