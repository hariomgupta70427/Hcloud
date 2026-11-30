//! Engine-open flakiness (29 Nov 2026): does a killed process break the
//! next launch?
//!
//! The user sent two Account screenshots from different launches of the
//! same machine: one shows the Folder sync card as "Folder sync is off —
//! the engine could not start.", the other shows the same card as
//! "Syncing". So the engine open flips between launches.
//!
//! The theory was a stale lock: closing the app kills the process, so a
//! second launch may find the sync state locked (stale `-wal`/`-shm` or a
//! lock left by a killed process). These tests check that theory against
//! the real `StateDb::open` (`src-tauri/src/sync/state.rs`):
//!
//! 1. KILL SIMULATION — open a file DB, write a row, then `mem::forget`
//!    the connection WITHOUT closing it (no close, no checkpoint — the
//!    `-wal` file stays uncheckpointed, exactly what a killed process
//!    leaves behind). A second `StateDb::open` on the same path must
//!    succeed and see the row: SQLite WAL recovery replays the hot
//!    journal. If this passes, a killed process CANNOT poison the next
//!    open via `-wal`/`-shm` residue — the stale-lock theory, as stated,
//!    is wrong.
//!
//! 2. LIVE SECOND CONNECTION — open a second connection while the first
//!    is alive and idle: the open must succeed (a quiescent holder does
//!    not block it — WAL readers/writers coexist, and the 5 s busy
//!    timeout in `StateDb::open` absorbs a brief write lock). But while
//!    the first connection holds an UNCOMMITTED write transaction, the
//!    second open's schema write must fail after the busy timeout with a
//!    "database is locked" error. That is the REAL failure mode the code
//!    supports: it needs a LIVE second process holding a continuous write
//!    lock for >5 s — and there is no single-instance guard anywhere in
//!    the shell, so a double launch (or a relaunch while the previous
//!    process is still exiting) can do exactly that.
//!
//! What this does NOT prove: the exact failure on the user's machine.
//! The card's reason string (`AccountPage.tsx`, "Folder sync could not
//! start: {openError}") names it — a busy failure reads "database is
//! locked" — but it was unreadable in the screenshots because the card
//! rendered one character per line (the CSS worker's fix). On real
//! Windows, read that reason first.

use hcloud::sync::state::StateDb;
use std::path::PathBuf;

fn tmp_db(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("hcloud-flakiness-{name}.db"));
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(format!("{}-wal", path.display()));
    let _ = std::fs::remove_file(format!("{}-shm", path.display()));
    path
}

fn cleanup(path: &PathBuf) {
    let _ = std::fs::remove_file(path);
    let _ = std::fs::remove_file(format!("{}-wal", path.display()));
    let _ = std::fs::remove_file(format!("{}-shm", path.display()));
}

#[test]
fn killed_process_wal_recovers_on_next_open() {
    // A kill leaves the -wal file uncheckpointed. `mem::forget` is the
    // closest a test gets: the connection is never closed, never
    // checkpointed — the next open must replay the hot journal itself.
    let path = tmp_db("kill");
    {
        let mut db = StateDb::open(&path).unwrap();
        db.kv_set("probe", "kill-survives").unwrap();
        std::mem::forget(db);
    }
    assert!(
        std::path::Path::new(&format!("{}-wal", path.display())).exists(),
        "the kill simulation must leave an uncheckpointed -wal behind, or it proves nothing"
    );
    let mut reopened = StateDb::open(&path).expect("a killed process must not break the next open");
    assert_eq!(
        reopened.kv_get("probe").unwrap().as_deref(),
        Some("kill-survives"),
        "the row written before the kill survives WAL recovery"
    );
    cleanup(&path);
}

#[test]
fn live_second_connection_opens_while_first_is_idle() {
    // Two live processes are the normal double-launch case. While the
    // first holds no write lock, the second open must succeed — WAL lets
    // readers and writers coexist, and the busy timeout absorbs a brief
    // write lock.
    let path = tmp_db("second-idle");
    let mut first = StateDb::open(&path).unwrap();
    first.kv_set("probe", "first").unwrap();
    let mut second = StateDb::open(&path).expect("a second live process must open while the first is idle");
    assert_eq!(second.kv_get("probe").unwrap().as_deref(), Some("first"));
    second.kv_set("probe2", "second").unwrap();
    drop(second);
    drop(first);
    cleanup(&path);
}

#[test]
fn live_second_open_fails_while_first_holds_a_write_lock() {
    // The real failure mode: the first connection holds an uncommitted
    // write transaction (a long scan write, a bulk enqueue, or a second
    // process mid-write). The second open's schema write waits out the
    // 5 s busy timeout and fails with "database is locked" — which is
    // what surfaces on the Account card as "the engine could not start".
    let path = tmp_db("second-busy");
    let mut first = StateDb::open(&path).unwrap();
    first.kv_set("probe", "first").unwrap();
    // Hold a write lock: an explicit transaction that is never committed
    // for the duration of the second open.
    let tx = first.conn().transaction().unwrap();
    tx.execute("INSERT INTO kv (key, value) VALUES ('held', '1')", [])
        .unwrap();
    let started = std::time::Instant::now();
    let err = match StateDb::open(&path) {
        Ok(_) => panic!("an open against a >5 s held write lock must fail"),
        Err(e) => e,
    };
    let waited = started.elapsed();
    assert!(
        waited.as_millis() >= 4_500,
        "the open should wait out ~the 5 s busy timeout before failing, waited {waited:?}"
    );
    let message = err.to_string();
    assert!(
        message.contains("locked") || message.contains("busy"),
        "the failure must name the lock, got: {message}"
    );
    drop(tx);
    drop(first);
    cleanup(&path);
}
