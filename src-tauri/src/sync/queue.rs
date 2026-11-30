//! Durable op queue (SQLite, same DB as the state).
//!
//! Every change — local or remote — becomes an op row. Ops are processed in
//! `id` order: that insertion order **is** the total order. For remote ops
//! the JS bridge enqueues in channel-message order as it replays the oplog,
//! so the queue preserves the channel's order; for local ops the order is
//! watcher/scan order.
//!
//! Resume: an op carries `durable_bytes` — the same concept as the web
//! engine's `durableBytes` (`packages/core/src/fileManifest.ts`): the byte
//! offset below which every 512 KiB protocol part is acknowledged. An op
//! interrupted mid-way (process killed, laptop shut) resumes from
//! `durable_bytes`, never from zero. `report_progress` only ever moves the
//! offset forward, and only in whole-part steps except for the final part —
//! a regression is rejected, not stored.
//!
//! Op lifecycle: `pending` → `in_progress` → `done` | `failed`.
//! A `FLOOD_WAIT` failure parks the op as `flood_wait` with a
//! `flood_wait_until_ms`; it becomes due again only after the wait elapses
//! (see [`crate::sync::limits::FloodWaitGate`]).

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::sync::identity::FileId;
use crate::sync::state::{now_ms, StateDb, StateError};
use crate::sync::PROTOCOL_PART_SIZE;

/// What the op does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OpKind {
    Upload,
    Download,
    Delete,
    Rename,
    /// A delete that lost to an edit: move the file to Trash instead.
    TrashMove,
}

impl OpKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            OpKind::Upload => "upload",
            OpKind::Download => "download",
            OpKind::Delete => "delete",
            OpKind::Rename => "rename",
            OpKind::TrashMove => "trash_move",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "download" => OpKind::Download,
            "delete" => OpKind::Delete,
            "rename" => OpKind::Rename,
            "trash_move" => OpKind::TrashMove,
            _ => OpKind::Upload,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OpStatus {
    Pending,
    InProgress,
    Done,
    Failed,
    /// Parked by a FLOOD_WAIT until `flood_wait_until_ms`.
    FloodWait,
}

impl OpStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            OpStatus::Pending => "pending",
            OpStatus::InProgress => "in_progress",
            OpStatus::Done => "done",
            OpStatus::Failed => "failed",
            OpStatus::FloodWait => "flood_wait",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "in_progress" => OpStatus::InProgress,
            "done" => OpStatus::Done,
            "failed" => OpStatus::Failed,
            "flood_wait" => OpStatus::FloodWait,
            _ => OpStatus::Pending,
        }
    }
}

/// One queued operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Op {
    pub id: i64,
    pub file_id: FileId,
    pub kind: OpKind,
    pub path: String,
    pub new_path: Option<String>,
    /// Bulk-upload batch this op belongs to (`None` for single ops).
    pub batch_id: Option<String>,
    pub status: OpStatus,
    /// Durable prefix: bytes acknowledged in whole 512 KiB parts.
    /// Resume re-reads from exactly here.
    pub durable_bytes: u64,
    pub total_bytes: u64,
    /// Remote revision the op was based on (compare-and-set base).
    pub base_rev: Option<i64>,
    pub error: Option<String>,
    pub flood_wait_until_ms: Option<i64>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Error)]
pub enum QueueError {
    #[error("state error: {0}")]
    State(#[from] StateError),
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("op {0} not found")]
    NotFound(i64),
    #[error("durable_bytes {0} regresses acknowledged progress {1} for op {2}")]
    ProgressRegression(u64, u64, i64),
    #[error("durable_bytes {0} exceeds total_bytes {1} for op {2}")]
    ProgressOverflow(u64, u64, i64),
    #[error("op {0} is {1}, not pending/in-progress")]
    WrongState(i64, &'static str),
}

/// New-op fields (what the engine and the JS bridge enqueue).
#[derive(Debug, Clone)]
pub struct NewOp {
    pub file_id: FileId,
    pub kind: OpKind,
    pub path: String,
    pub new_path: Option<String>,
    pub batch_id: Option<String>,
    pub total_bytes: u64,
    pub base_rev: Option<i64>,
}

impl NewOp {
    pub fn upload(file_id: FileId, path: &str, total_bytes: u64, base_rev: Option<i64>) -> Self {
        Self {
            file_id,
            kind: OpKind::Upload,
            path: path.to_string(),
            new_path: None,
            batch_id: None,
            total_bytes,
            base_rev,
        }
    }
}

pub struct Queue<'a> {
    db: &'a mut StateDb,
}

impl<'a> Queue<'a> {
    pub fn new(db: &'a mut StateDb) -> Self {
        Self { db }
    }

    /// Enqueue one op. Returns the op id (the total-order key).
    pub fn enqueue(&mut self, op: &NewOp) -> Result<i64, QueueError> {
        let now = now_ms();
        self.db.conn().execute(
            "INSERT INTO ops (file_id, kind, path, new_path, batch_id, status,
                              durable_bytes, total_bytes, base_rev, error,
                              flood_wait_until_ms, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, ?6, ?7, NULL, NULL, ?8, ?8)",
            params![
                op.file_id.to_key(),
                op.kind.as_str(),
                op.path,
                op.new_path,
                op.batch_id,
                op.total_bytes as i64,
                op.base_rev,
                now,
            ],
        )?;
        Ok(self.db.conn().last_insert_rowid())
    }

    /// Enqueue a batch atomically: one `batch_id` for the whole multi-file
    /// enqueue, one op row per file. A crash mid-batch cannot half-commit.
    pub fn enqueue_batch(&mut self, batch_id: &str, ops: &[NewOp]) -> Result<Vec<i64>, QueueError> {
        let tx = self.db.conn().transaction()?;
        let now = now_ms();
        let mut ids = Vec::with_capacity(ops.len());
        for op in ops {
            tx.execute(
                "INSERT INTO ops (file_id, kind, path, new_path, batch_id, status,
                                  durable_bytes, total_bytes, base_rev, error,
                                  flood_wait_until_ms, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, ?6, ?7, NULL, NULL, ?8, ?8)",
                params![
                    op.file_id.to_key(),
                    op.kind.as_str(),
                    op.path,
                    op.new_path,
                    batch_id,
                    op.total_bytes as i64,
                    op.base_rev,
                    now,
                ],
            )?;
            ids.push(tx.last_insert_rowid());
        }
        tx.commit()?;
        Ok(ids)
    }

    pub fn get(&mut self, id: i64) -> Result<Option<Op>, QueueError> {
        self.db
            .conn()
            .query_row(
                "SELECT id, file_id, kind, path, new_path, batch_id, status,
                        durable_bytes, total_bytes, base_rev, error,
                        flood_wait_until_ms, created_at, updated_at
                 FROM ops WHERE id = ?1",
                params![id],
                row_from_op,
            )
            .optional()
            .map_err(|e| QueueError::State(e.into()))
    }

    /// Next due op in total order: pending first, then flood-waited ops whose
    /// wait has elapsed. `flood_wait` ops still inside their wait are never
    /// returned — the queue does not retry hot.
    pub fn next_due(&mut self, now_ms_value: i64) -> Result<Option<Op>, QueueError> {
        self.db
            .conn()
            .query_row(
                "SELECT id, file_id, kind, path, new_path, batch_id, status,
                        durable_bytes, total_bytes, base_rev, error,
                        flood_wait_until_ms, created_at, updated_at
                 FROM ops
                 WHERE status = 'pending'
                    OR (status = 'flood_wait' AND flood_wait_until_ms <= ?1)
                 ORDER BY id ASC LIMIT 1",
                params![now_ms_value],
                row_from_op,
            )
            .optional()
            .map_err(|e| QueueError::State(e.into()))
    }

    pub fn pending_count(&mut self) -> Result<i64, QueueError> {
        let n: i64 = self.db.conn().query_row(
            "SELECT COUNT(*) FROM ops WHERE status IN ('pending', 'in_progress', 'flood_wait')",
            [],
            |r| r.get(0),
        )?;
        Ok(n)
    }

    pub fn list_pending(&mut self) -> Result<Vec<Op>, QueueError> {
        let mut stmt = self.db.conn().prepare(
            "SELECT id, file_id, kind, path, new_path, batch_id, status,
                    durable_bytes, total_bytes, base_rev, error,
                    flood_wait_until_ms, created_at, updated_at
             FROM ops WHERE status IN ('pending', 'in_progress', 'flood_wait')
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], row_from_op)?.collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Is there already a live op for this file + kind? The engine uses this
    /// to dedupe watcher bursts: ten rapid writes are one upload op, not ten.
    pub fn has_live_op(&mut self, file_id: &FileId, kind: OpKind) -> Result<bool, QueueError> {
        let n: i64 = self.db.conn().query_row(
            "SELECT COUNT(*) FROM ops WHERE file_id = ?1 AND kind = ?2
             AND status IN ('pending', 'in_progress', 'flood_wait')",
            params![file_id.to_key(), kind.as_str()],
            |r| r.get(0),
        )?;
        Ok(n > 0)
    }

    pub fn mark_in_progress(&mut self, id: i64) -> Result<(), QueueError> {
        let changed = self.db.conn().execute(
            "UPDATE ops SET status = 'in_progress', updated_at = ?1
             WHERE id = ?2 AND status IN ('pending', 'flood_wait')",
            params![now_ms(), id],
        )?;
        if changed == 0 {
            return Err(QueueError::WrongState(id, "not pending"));
        }
        Ok(())
    }

    /// Record acknowledged progress. Only forward, only within the file.
    /// Mid-file progress must land on a 512 KiB part boundary: a partial part
    /// is not durable until its whole part is acknowledged.
    pub fn report_progress(&mut self, id: i64, durable_bytes: u64) -> Result<Op, QueueError> {
        let op = self.get(id)?.ok_or(QueueError::NotFound(id))?;
        if !matches!(op.status, OpStatus::Pending | OpStatus::InProgress) {
            return Err(QueueError::WrongState(id, "not active"));
        }
        if durable_bytes < op.durable_bytes {
            return Err(QueueError::ProgressRegression(durable_bytes, op.durable_bytes, id));
        }
        if op.total_bytes > 0 && durable_bytes > op.total_bytes {
            return Err(QueueError::ProgressOverflow(durable_bytes, op.total_bytes, id));
        }
        let aligned = align_durable(durable_bytes, op.total_bytes);
        self.db.conn().execute(
            "UPDATE ops SET durable_bytes = ?1, status = 'in_progress', updated_at = ?2 WHERE id = ?3",
            params![aligned as i64, now_ms(), id],
        )?;
        self.get(id).map(|o| o.expect("op just updated"))
    }

    pub fn complete(&mut self, id: i64) -> Result<Op, QueueError> {
        let op = self.get(id)?.ok_or(QueueError::NotFound(id))?;
        if !matches!(op.status, OpStatus::Pending | OpStatus::InProgress) {
            return Err(QueueError::WrongState(id, "not active"));
        }
        self.db.conn().execute(
            "UPDATE ops SET status = 'done', durable_bytes = total_bytes, updated_at = ?1 WHERE id = ?2",
            params![now_ms(), id],
        )?;
        self.get(id).map(|o| o.expect("op just updated"))
    }

    /// A live op whose file changed underneath it: refresh the total and
    /// reset `durable_bytes` to 0. Previously acknowledged parts may no
    /// longer match the new bytes, so resetting is the safe choice — the
    /// op stays one op (deduped), it just restarts its byte count.
    pub fn refresh_total(&mut self, id: i64, total_bytes: u64) -> Result<Op, QueueError> {
        let op = self.get(id)?.ok_or(QueueError::NotFound(id))?;
        if !matches!(op.status, OpStatus::Pending | OpStatus::InProgress) {
            return Err(QueueError::WrongState(id, "not active"));
        }
        self.db.conn().execute(
            "UPDATE ops SET total_bytes = ?1, durable_bytes = 0,
             status = 'pending', updated_at = ?2 WHERE id = ?3",
            params![total_bytes as i64, now_ms(), id],
        )?;
        self.get(id).map(|o| o.expect("op just updated"))
    }

    /// A file was renamed under a live upload: repoint the op at the new
    /// path in place. The bytes are the same file, so the acknowledged
    /// parts survive — only the path was stale. Returns whether an op
    /// was repointed.
    pub fn repath_live_upload(&mut self, file_id: &FileId, new_path: &str) -> Result<bool, QueueError> {
        let changed = self.db.conn().execute(
            "UPDATE ops SET path = ?1, updated_at = ?2 WHERE file_id = ?3 AND kind = 'upload'
             AND status IN ('pending', 'in_progress', 'flood_wait')",
            params![new_path, now_ms(), file_id.to_key()],
        )?;
        Ok(changed > 0)
    }

    /// Find the live op for a file + kind, if one exists.
    pub fn live_op(&mut self, file_id: &FileId, kind: OpKind) -> Result<Option<Op>, QueueError> {
        self.db
            .conn()
            .query_row(
                "SELECT id, file_id, kind, path, new_path, batch_id, status,
                        durable_bytes, total_bytes, base_rev, error,
                        flood_wait_until_ms, created_at, updated_at
                 FROM ops WHERE file_id = ?1 AND kind = ?2
                 AND status IN ('pending', 'in_progress', 'flood_wait')
                 ORDER BY id ASC LIMIT 1",
                params![file_id.to_key(), kind.as_str()],
                row_from_op,
            )
            .optional()
            .map_err(|e| QueueError::State(e.into()))
    }

    /// Cancel every live op for a file except one kind (the file was deleted
    /// before its first sync, so there is nothing remote to delete — the ops
    /// are dropped, not failed). Returns how many were cancelled.
    pub fn cancel_live_for_file(&mut self, file_id: &FileId) -> Result<usize, QueueError> {
        self.cancel_live_except(file_id, None)
    }

    /// Cancel live ops for a file except `except` (when `Some`). Used when
    /// a local delete supersedes local work: a pending upload or rename for
    /// a deleted file is moot, but a pending *download* is the remote edit
    /// — it must survive, because the executor's pre-delete compare-and-set
    /// (remote rev vs the delete op's `base_rev`) is what turns
    /// delete-vs-edit into "edit wins" instead of a silent delete.
    pub fn cancel_live_except(
        &mut self,
        file_id: &FileId,
        except: Option<OpKind>,
    ) -> Result<usize, QueueError> {
        let n = match except {
            Some(kind) => self.db.conn().execute(
                "DELETE FROM ops WHERE file_id = ?1 AND kind != ?2
                 AND status IN ('pending', 'in_progress', 'flood_wait')",
                params![file_id.to_key(), kind.as_str()],
            )?,
            None => self.db.conn().execute(
                "DELETE FROM ops WHERE file_id = ?1
                 AND status IN ('pending', 'in_progress', 'flood_wait')",
                params![file_id.to_key()],
            )?,
        };
        Ok(n)
    }

    /// Fail every live op for a file (a conflict just opened for it: no
    /// transfer runs until the user resolves it).
    pub fn fail_live_for_file(&mut self, file_id: &FileId, error: &str) -> Result<usize, QueueError> {
        let n = self.db.conn().execute(
            "UPDATE ops SET status = 'failed', error = ?1, updated_at = ?2
             WHERE file_id = ?3 AND status IN ('pending', 'in_progress', 'flood_wait')",
            params![error, now_ms(), file_id.to_key()],
        )?;
        Ok(n)
    }

    /// Requeue `in_progress` ops that have not reported progress for longer
    /// than `older_than_ms` (the JS bridge died mid-transfer, or the app
    /// was killed). `durable_bytes` is kept: the resume starts from the
    /// last acknowledged part, not from zero.
    pub fn requeue_stale(&mut self, older_than_ms: i64) -> Result<usize, QueueError> {
        let cutoff = now_ms() - older_than_ms;
        let n = self.db.conn().execute(
            "UPDATE ops SET status = 'pending', updated_at = ?1
             WHERE status = 'in_progress' AND updated_at < ?2",
            params![now_ms(), cutoff],
        )?;
        Ok(n)
    }

    /// Fail an op. With `flood_wait_secs` the op parks as `flood_wait`
    /// until the wait elapses; without it, it is `failed` with the error.
    /// Failing a finished op is a programming error, not a state change.
    pub fn fail(&mut self, id: i64, error: &str, flood_wait_secs: Option<u64>) -> Result<Op, QueueError> {
        let op = self.get(id)?.ok_or(QueueError::NotFound(id))?;
        if op.status == OpStatus::Done {
            return Err(QueueError::WrongState(id, "done"));
        }
        let now = now_ms();
        match flood_wait_secs {
            Some(secs) => {
                let until = now + (secs as i64) * 1000;
                self.db.conn().execute(
                    "UPDATE ops SET status = 'flood_wait', error = ?1,
                     flood_wait_until_ms = ?2, updated_at = ?3 WHERE id = ?4",
                    params![error, until, now, id],
                )?;
            }
            None => {
                self.db.conn().execute(
                    "UPDATE ops SET status = 'failed', error = ?1, updated_at = ?2 WHERE id = ?3",
                    params![error, now, id],
                )?;
            }
        }
        let _ = op;
        self.get(id).map(|o| o.expect("op just updated"))
    }

    /// Requeue a failed op (manual retry from the UI, or after a restart).
    pub fn requeue(&mut self, id: i64) -> Result<Op, QueueError> {
        let changed = self.db.conn().execute(
            "UPDATE ops SET status = 'pending', error = NULL,
             flood_wait_until_ms = NULL, updated_at = ?1
             WHERE id = ?2 AND status IN ('failed', 'flood_wait')",
            params![now_ms(), id],
        )?;
        if changed == 0 {
            return Err(QueueError::WrongState(id, "not failed"));
        }
        self.get(id).map(|o| o.expect("op just updated"))
    }
}

/// Align a reported durable offset to whole 512 KiB parts, except the final
/// offset, which may be the file's exact end. A partial part is not durable.
pub fn align_durable(reported: u64, total: u64) -> u64 {
    if total > 0 && reported >= total {
        return total;
    }
    reported / PROTOCOL_PART_SIZE * PROTOCOL_PART_SIZE
}

fn row_from_op(row: &rusqlite::Row<'_>) -> rusqlite::Result<Op> {
    let key: String = row.get(1)?;
    Ok(Op {
        id: row.get(0)?,
        file_id: FileId::from_key(&key).unwrap_or(FileId { volume: 0, index: 0 }),
        kind: OpKind::from_db(&row.get::<_, String>(2)?),
        path: row.get(3)?,
        new_path: row.get(4)?,
        batch_id: row.get(5)?,
        status: OpStatus::from_db(&row.get::<_, String>(6)?),
        durable_bytes: row.get::<_, i64>(7)? as u64,
        total_bytes: row.get::<_, i64>(8)? as u64,
        base_rev: row.get(9)?,
        error: row.get(10)?,
        flood_wait_until_ms: row.get(11)?,
        created_at_ms: row.get(12)?,
        updated_at_ms: row.get(13)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::state::StateDb;

    fn fid(n: u64) -> FileId {
        FileId { volume: 1, index: n }
    }

    fn upload_op(n: u64, path: &str, total: u64) -> NewOp {
        NewOp::upload(fid(n), path, total, Some(3))
    }

    #[test]
    fn enqueue_and_next_due_preserve_insertion_order() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        let a = q.enqueue(&upload_op(1, "/root/a.txt", 100)).unwrap();
        let b = q.enqueue(&upload_op(2, "/root/b.txt", 100)).unwrap();
        assert!(b > a, "ids are the total-order key");
        let next = q.next_due(now_ms()).unwrap().expect("first op due");
        assert_eq!(next.id, a);
        assert_eq!(next.kind, OpKind::Upload);
        assert_eq!(next.durable_bytes, 0);
    }

    #[test]
    fn progress_is_monotonic_part_aligned_and_bounded() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        // 3 MiB file: six 512 KiB parts.
        let id = q.enqueue(&upload_op(1, "/root/big.bin", 3 * 1024 * 1024)).unwrap();
        // A partial part (600 KiB) is not durable: aligns down to 512 KiB.
        let op = q.report_progress(id, 600 * 1024).unwrap();
        assert_eq!(op.durable_bytes, 512 * 1024);
        // Regression is rejected, not stored.
        let err = q.report_progress(id, 100).unwrap_err();
        assert!(matches!(err, QueueError::ProgressRegression(..)));
        assert_eq!(q.get(id).unwrap().unwrap().durable_bytes, 512 * 1024);
        // Overflow past the file end is rejected.
        assert!(matches!(
            q.report_progress(id, 4 * 1024 * 1024).unwrap_err(),
            QueueError::ProgressOverflow(..)
        ));
        // The exact end is allowed (final partial part).
        let op = q.report_progress(id, 3 * 1024 * 1024).unwrap();
        assert_eq!(op.durable_bytes, 3 * 1024 * 1024);
    }

    #[test]
    fn op_survives_a_simulated_kill_with_its_progress() {
        // The resume contract: reopen the DB, the op is still pending with
        // its last acknowledged part — it never restarts the whole file.
        let path = std::env::temp_dir().join("hcloud-sync-test-queue.db");
        let _ = std::fs::remove_file(&path);
        let id;
        {
            let mut db = StateDb::open(&path).unwrap();
            let mut q = Queue::new(&mut db);
            id = q.enqueue(&upload_op(7, "/root/huge.bin", 2 * 1024 * 1024)).unwrap();
            q.report_progress(id, 512 * 1024).unwrap();
            // No commit call needed — every op write is its own transaction.
            // The process "dies" here when `db` drops.
        }
        let mut db2 = StateDb::open(&path).unwrap();
        let mut q2 = Queue::new(&mut db2);
        let op = q2.get(id).unwrap().expect("op survived the kill");
        assert_eq!(op.status, OpStatus::InProgress);
        assert_eq!(op.durable_bytes, 512 * 1024);
        assert_eq!(op.total_bytes, 2 * 1024 * 1024);
        // Resume continues from the acknowledged part, not from zero.
        let op = q2.report_progress(id, 1024 * 1024).unwrap();
        assert_eq!(op.durable_bytes, 1024 * 1024);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(format!("{}.wal", path.display()));
        let _ = std::fs::remove_file(format!("{}-shm", path.display()));
    }

    #[test]
    fn flood_wait_parks_the_op_until_the_wait_elapses() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        let id = q.enqueue(&upload_op(1, "/root/a.txt", 100)).unwrap();
        let now = now_ms();
        q.fail(id, "FLOOD_WAIT_30", Some(30)).unwrap();
        let op = q.get(id).unwrap().unwrap();
        assert_eq!(op.status, OpStatus::FloodWait);
        // Still inside the wait: nothing is due — the queue never retries hot.
        assert!(q.next_due(now + 29_000).unwrap().is_none());
        // After the wait: due again, in order.
        let due = q.next_due(now + 31_000).unwrap().expect("due after flood wait");
        assert_eq!(due.id, id);
    }

    #[test]
    fn refresh_total_on_a_big_file() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        let id = q.enqueue(&upload_op(1, "/root/big.bin", 2 * 1024 * 1024)).unwrap();
        q.report_progress(id, 512 * 1024).unwrap();
        let refreshed = q.refresh_total(id, 3 * 1024 * 1024).unwrap();
        assert_eq!(refreshed.total_bytes, 3 * 1024 * 1024);
        assert_eq!(refreshed.durable_bytes, 0, "acked parts may not match new bytes");
        assert_eq!(refreshed.status, OpStatus::Pending);
        assert_eq!(q.pending_count().unwrap(), 1, "still exactly one op");
    }

    #[test]
    fn requeue_stale_only_touches_quiet_in_progress_ops() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        let fresh = q.enqueue(&upload_op(1, "/root/a.txt", 100)).unwrap();
        let stale = q.enqueue(&upload_op(2, "/root/b.txt", 100)).unwrap();
        q.report_progress(fresh, 100).unwrap(); // in_progress, just now
        q.report_progress(stale, 100).unwrap();
        // Age the stale one by hand: 10 minutes of silence.
        q.db.conn()
            .execute(
                "UPDATE ops SET updated_at = ?1 WHERE id = ?2",
                rusqlite::params![now_ms() - 600_000, stale],
            )
            .unwrap();
        let n = q.requeue_stale(60_000).unwrap();
        assert_eq!(n, 1, "only the quiet op is requeued");
        assert_eq!(q.get(stale).unwrap().unwrap().status, OpStatus::Pending);
        assert_eq!(q.get(fresh).unwrap().unwrap().status, OpStatus::InProgress);
        // Durable progress survives the requeue.
        assert_eq!(q.get(stale).unwrap().unwrap().durable_bytes, 100);
    }

    #[test]
    fn cancel_live_for_file_drops_unfinished_uploads() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        q.enqueue(&upload_op(1, "/root/a.txt", 100)).unwrap();
        q.enqueue(&upload_op(2, "/root/b.txt", 100)).unwrap();
        assert_eq!(q.cancel_live_for_file(&fid(1)).unwrap(), 1);
        assert_eq!(q.pending_count().unwrap(), 1);
        assert!(q.get(1).unwrap().is_none());
    }

    #[test]
    fn batch_enqueue_is_atomic_and_shares_one_batch_id() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        let ops = vec![
            NewOp::upload(fid(1), "/root/a.txt", 10, None),
            NewOp::upload(fid(2), "/root/b.txt", 20, None),
            NewOp::upload(fid(3), "/root/c.txt", 30, None),
        ];
        let ids = q.enqueue_batch("batch-1", &ops).unwrap();
        assert_eq!(ids.len(), 3);
        let pending = q.list_pending().unwrap();
        assert_eq!(pending.len(), 3);
        assert!(pending.iter().all(|o| o.batch_id.as_deref() == Some("batch-1")));
        assert_eq!(q.pending_count().unwrap(), 3);
    }

    #[test]
    fn watcher_burst_dedupes_on_live_op() {
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        assert!(!q.has_live_op(&fid(1), OpKind::Upload).unwrap());
        q.enqueue(&upload_op(1, "/root/a.txt", 100)).unwrap();
        assert!(q.has_live_op(&fid(1), OpKind::Upload).unwrap());
        assert!(!q.has_live_op(&fid(1), OpKind::Download).unwrap());
    }

    #[test]
    fn repath_live_upload_keeps_durable_progress() {
        // A file renamed under a pending upload: repoint the op at the
        // new path in place. The bytes are the same file, so the
        // acknowledged parts survive — only the path was stale.
        let mut db = StateDb::open_in_memory().unwrap();
        let mut q = Queue::new(&mut db);
        let id = q.enqueue(&upload_op(1, "/root/old.txt", 2 * 1024 * 1024)).unwrap();
        q.report_progress(id, 512 * 1024).unwrap();
        assert!(q.repath_live_upload(&fid(1), "/root/new.txt").unwrap());
        let op = q.get(id).unwrap().unwrap();
        assert_eq!(op.path, "/root/new.txt");
        assert_eq!(op.durable_bytes, 512 * 1024, "repointing a path must not reset progress");
        assert!(!q.repath_live_upload(&fid(9), "/root/nope.txt").unwrap());
    }
}
