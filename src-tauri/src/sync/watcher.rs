//! Filesystem watcher: `notify` + `notify-debouncer-full`.
//!
//! Watches the sync root and emits debounced [`FsEvent`]s. The debouncer is
//! the first collapse: ten rapid writes to one file arrive as one event.
//! The engine applies a second, pure collapse ([`collapse_events`]) so the
//! queue never sees `create + modify + modify` for one file.
//!
//! Platform note: on Windows the underlying backend is
//! `ReadDirectoryChangesW`; on Linux it is inotify. Both go through the
//! same `notify` event kinds, but the exact rename pairing and the latency
//! of the debouncer are platform behaviour — the Windows run must confirm
//! renames arrive as one `Rename(Both)` event with `[from, to]` paths.
//! Nothing here claims Windows behaviour from the Linux tests.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::time::Duration;

use notify::event::{ModifyKind, RenameMode};
use notify::{EventKind, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, DebouncedEvent};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::sync::identity::{FileId, IdentityProvider, PlatformIdentityProvider};
use crate::sync::{WATCHER_COLLAPSE_QUIET_MS, WATCH_DEBOUNCE_MS};

#[derive(Debug, Error)]
pub enum WatcherError {
    #[error("notify error: {0}")]
    Notify(#[from] notify::Error),
    #[error("watcher channel closed")]
    ChannelClosed,
}

/// What happened to a file, after debouncing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FsEventKind {
    Created,
    Modified,
    Deleted,
    /// Single op: same file, old path → new path.
    Renamed { from: PathBuf },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FsEvent {
    /// Stable identity when the file still exists (or existed); `None`
    /// when the file is gone and no DB row could supply it.
    pub file_id: Option<FileId>,
    pub path: PathBuf,
    pub kind: FsEventKind,
}

/// Pure collapse of a same-path event burst into the minimal op set.
///
/// * create + modify… → create (one upload, not N)
/// * modify + modify → modify
/// * create + delete → nothing (the file never existed remotely)
/// * delete + create → modify (a replace, not a delete + upload)
/// * rename chains collapse to the first `from` and the last `to`
/// * a delete after a rename keeps the rename's `from` (the engine resolves
///   the file by ID, so the path history does not matter beyond this)
///
/// The debouncer already collapses most bursts; this is the deterministic
/// second pass the engine applies before enqueueing, and the one the tests
/// pin exactly.
pub fn collapse_events(events: &[FsEvent]) -> Vec<FsEvent> {
    // Collapse per path, preserving first-seen order of paths.
    let mut out: Vec<FsEvent> = Vec::new();
    let mut index_of: std::collections::HashMap<PathBuf, usize> = std::collections::HashMap::new();

    for ev in events {
        let key = match &ev.kind {
            FsEventKind::Renamed { from } => from.clone(),
            _ => ev.path.clone(),
        };
        // Renames re-key by their destination for later events.
        let lookup_key = ev.path.clone();
        if let Some(&i) = index_of.get(&lookup_key).or_else(|| index_of.get(&key)) {
            let prev = &mut out[i];
            let merged = merge_pair(prev, ev);
            match merged {
                Merge::Keep => {}
                Merge::Replace(new_ev) => {
                    *prev = new_ev;
                }
                Merge::Drop => {
                    out.remove(i);
                    index_of.remove(&lookup_key);
                    index_of.remove(&key);
                    // Re-index everything after the removal.
                    for (j, e) in out.iter().enumerate() {
                        index_of.insert(e.path.clone(), j);
                    }
                }
            }
            // A rename changes the path future events arrive under.
            if let FsEventKind::Renamed { .. } = ev.kind {
                index_of.insert(ev.path.clone(), i);
            }
        } else {
            index_of.insert(ev.path.clone(), out.len());
            out.push(ev.clone());
        }
    }
    out
}

enum Merge {
    Keep,
    Replace(FsEvent),
    Drop,
}

fn merge_pair(prev: &FsEvent, next: &FsEvent) -> Merge {
    use FsEventKind::*;
    match (&prev.kind, &next.kind) {
        // A file created then deleted inside one burst never existed.
        (Created, Deleted) => Merge::Drop,
        // Create followed by writes is still just a create.
        (Created, Modified) => Merge::Keep,
        // Repeated writes are one modify.
        (Modified, Modified) => Merge::Keep,
        // Delete then recreate is a replace, not delete + upload.
        (Deleted, Created) => Merge::Replace(FsEvent {
            file_id: next.file_id.or(prev.file_id),
            path: next.path.clone(),
            kind: Modified,
        }),
        // A rename followed by a modify keeps the rename (same file ID).
        (Renamed { .. }, Modified) => Merge::Keep,
        // A rename followed by a delete: the file is gone; keep the delete
        // at the new path so the engine can resolve it by ID.
        (Renamed { .. }, Deleted) => Merge::Replace(FsEvent {
            file_id: next.file_id.or(prev.file_id),
            path: next.path.clone(),
            kind: Deleted,
        }),
        // A second rename extends the chain: first `from`, last `to`.
        (Renamed { from }, Renamed { .. }) => Merge::Replace(FsEvent {
            file_id: next.file_id.or(prev.file_id),
            path: next.path.clone(),
            kind: Renamed { from: from.clone() },
        }),
        _ => Merge::Keep,
    }
}

/// Map one debounced notify event to zero or more [`FsEvent`]s.
///
/// `Rename(Both)` with `[from, to]` becomes one `Renamed` event — the
/// single-op rule. Anything unrecognised (access events, `Other`) maps to
/// nothing: the startup full-scan is the safety net for anything the
/// watcher misses.
fn map_debounced(
    ev: &DebouncedEvent,
    ids: &dyn IdentityProvider,
) -> Vec<FsEvent> {
    let paths = &ev.event.paths;
    if paths.is_empty() {
        return Vec::new();
    }
    match &ev.event.kind {
        EventKind::Create(_) => vec![FsEvent {
            file_id: ids.identity(&paths[0]),
            path: paths[0].clone(),
            kind: FsEventKind::Created,
        }],
        EventKind::Modify(ModifyKind::Name(RenameMode::Both)) if paths.len() >= 2 => {
            vec![FsEvent {
                file_id: ids.identity(&paths[1]).or_else(|| ids.identity(&paths[0])),
                path: paths[1].clone(),
                kind: FsEventKind::Renamed { from: paths[0].clone() },
            }]
        }
        EventKind::Modify(_) => vec![FsEvent {
            file_id: ids.identity(&paths[0]),
            path: paths[0].clone(),
            kind: FsEventKind::Modified,
        }],
        EventKind::Remove(_) => vec![FsEvent {
            file_id: None, // gone from disk; the engine resolves by path/DB
            path: paths[0].clone(),
            kind: FsEventKind::Deleted,
        }],
        _ => Vec::new(),
    }
}

/// A running watcher. Owns the debouncer thread; dropping the handle stops
/// the watch (the debouncer is dropped with the thread).
pub struct SyncWatcher {
    receiver: Receiver<FsEvent>,
    stop: Arc<std::sync::atomic::AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl SyncWatcher {
    /// Start watching `root` recursively. Events arrive on the returned
    /// receiver, already debounced and collapsed.
    pub fn start(root: &Path) -> Result<Self, WatcherError> {
        Self::start_many(&[root.to_path_buf()])
    }

    /// Start watching several roots with one debouncer (Windows round 2
    /// item 5: the sync root plus every watched folder). Events carry
    /// absolute paths, so the engine can tell which base an event belongs
    /// to. A root that cannot be watched fails the whole start — a
    /// half-watched set would silently drop a folder's changes.
    pub fn start_many(roots: &[PathBuf]) -> Result<Self, WatcherError> {
        let (raw_tx, raw_rx) = channel::<DebounceEventResult>();
        let (out_tx, out_rx) = channel::<FsEvent>();
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stop_thread = Arc::clone(&stop);

        let mut debouncer = new_debouncer(
            Duration::from_millis(WATCH_DEBOUNCE_MS),
            None,
            raw_tx,
        )?;
        for root in roots {
            debouncer.watch(root, RecursiveMode::Recursive)?;
        }

        let thread = std::thread::spawn(move || {
            let _debouncer = debouncer; // kept alive for the thread's life
            let ids = PlatformIdentityProvider;
            // The debouncer emits one burst as several batches (one per
            // tick). Hold batches for a quiet window and collapse across
            // them, so ten rapid writes arrive downstream as ONE event.
            // Forwarding per batch would defeat the collapse.
            let mut pending: Vec<FsEvent> = Vec::new();
            let mut last_batch = std::time::Instant::now();
            let flush = |pending: &mut Vec<FsEvent>, out_tx: &Sender<FsEvent>| -> bool {
                if pending.is_empty() {
                    return true;
                }
                let collapsed = collapse_events(pending);
                pending.clear();
                for ev in collapsed {
                    if out_tx.send(ev).is_err() {
                        return false;
                    }
                }
                true
            };
            loop {
                match raw_rx.recv_timeout(Duration::from_millis(50)) {
                    Ok(Ok(events)) => {
                        for ev in &events {
                            pending.extend(map_debounced(ev, &ids));
                        }
                        last_batch = std::time::Instant::now();
                    }
                    Ok(Err(_errs)) => {
                        // Watcher errors (e.g. a transient read failure) are
                        // not fatal: the startup scan is the safety net, and
                        // the next event still arrives. Nothing is faked.
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                        if !pending.is_empty()
                            && last_batch.elapsed()
                                >= Duration::from_millis(WATCHER_COLLAPSE_QUIET_MS)
                            && !flush(&mut pending, &out_tx)
                        {
                            return;
                        }
                        if stop_thread.load(std::sync::atomic::Ordering::Relaxed) {
                            flush(&mut pending, &out_tx);
                            return;
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                        flush(&mut pending, &out_tx);
                        return;
                    }
                }
            }
        });

        Ok(Self { receiver: out_rx, stop, thread: Some(thread) })
    }

    pub fn receiver(&self) -> &Receiver<FsEvent> {
        &self.receiver
    }

    /// Take the receiver out (the engine's dispatcher owns it).
    pub fn take_receiver(&mut self) -> Receiver<FsEvent> {
        // Replace with a fresh channel that is never written to; the real
        // receiver moves out. Dropping the sender end closes it, so the
        // replacement receiver would see `Disconnected` immediately — but
        // nothing reads it after this call.
        let (_, rx) = channel::<FsEvent>();
        std::mem::replace(&mut self.receiver, rx)
    }

    pub fn stop(mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

// `SyncWatcher::stop` consumes; also stop on drop so a leaked handle does
// not leave a thread watching a folder forever.
impl Drop for SyncWatcher {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

/// Test seam: map a batch of debounced events without a live watcher.
#[cfg(test)]
pub fn map_debounced_for_test(
    kind: EventKind,
    paths: Vec<PathBuf>,
) -> Vec<FsEvent> {
    let mut event = notify::Event::new(kind);
    for p in paths {
        event = event.add_path(p);
    }
    let ev = DebouncedEvent::new(event, std::time::Instant::now());
    map_debounced(&ev, &PlatformIdentityProvider)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn ev(id: Option<FileId>, path: &str, kind: FsEventKind) -> FsEvent {
        FsEvent { file_id: id, path: PathBuf::from(path), kind }
    }

    #[test]
    fn rapid_writes_collapse_to_one_event() {
        let id = Some(FileId { volume: 1, index: 1 });
        let burst = vec![
            ev(id, "/root/a.txt", FsEventKind::Created),
            ev(id, "/root/a.txt", FsEventKind::Modified),
            ev(id, "/root/a.txt", FsEventKind::Modified),
            ev(id, "/root/a.txt", FsEventKind::Modified),
        ];
        let collapsed = collapse_events(&burst);
        assert_eq!(collapsed.len(), 1);
        assert_eq!(collapsed[0].kind, FsEventKind::Created);
    }

    #[test]
    fn create_then_delete_in_one_burst_is_nothing() {
        let id = Some(FileId { volume: 1, index: 1 });
        let burst = vec![
            ev(id, "/root/tmp.txt", FsEventKind::Created),
            ev(id, "/root/tmp.txt", FsEventKind::Modified),
            ev(id, "/root/tmp.txt", FsEventKind::Deleted),
        ];
        assert!(collapse_events(&burst).is_empty());
    }

    #[test]
    fn delete_then_recreate_is_one_modify() {
        let burst = vec![
            ev(None, "/root/a.txt", FsEventKind::Deleted),
            ev(Some(FileId { volume: 1, index: 2 }), "/root/a.txt", FsEventKind::Created),
        ];
        let collapsed = collapse_events(&burst);
        assert_eq!(collapsed.len(), 1);
        assert_eq!(collapsed[0].kind, FsEventKind::Modified);
    }

    #[test]
    fn rename_chain_collapses_to_first_from_last_to() {
        let burst = vec![
            ev(
                Some(FileId { volume: 1, index: 1 }),
                "/root/b.txt",
                FsEventKind::Renamed { from: PathBuf::from("/root/a.txt") },
            ),
            ev(
                Some(FileId { volume: 1, index: 1 }),
                "/root/c.txt",
                FsEventKind::Renamed { from: PathBuf::from("/root/b.txt") },
            ),
        ];
        let collapsed = collapse_events(&burst);
        assert_eq!(collapsed.len(), 1);
        assert_eq!(
            collapsed[0],
            ev(
                Some(FileId { volume: 1, index: 1 }),
                "/root/c.txt",
                FsEventKind::Renamed { from: PathBuf::from("/root/a.txt") }
            )
        );
    }

    #[test]
    fn rename_both_maps_to_a_single_renamed_event() {
        let mapped = map_debounced_for_test(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            vec![PathBuf::from("/root/a.txt"), PathBuf::from("/root/b.txt")],
        );
        assert_eq!(mapped.len(), 1);
        assert_eq!(mapped[0].path, PathBuf::from("/root/b.txt"));
        assert_eq!(
            mapped[0].kind,
            FsEventKind::Renamed { from: PathBuf::from("/root/a.txt") }
        );
    }

    #[test]
    fn access_and_other_events_map_to_nothing() {
        assert!(map_debounced_for_test(
            EventKind::Access(notify::event::AccessKind::Read),
            vec![PathBuf::from("/root/a.txt")],
        )
        .is_empty());
    }

    #[test]
    fn live_watcher_reports_a_create_and_collapses_rapid_writes() {
        // Linux-only proof (inotify). The Windows equivalent — one
        // `Rename(Both)` per rename, same collapse — is owed on Windows.
        let root = std::env::temp_dir().join("hcloud-sync-test-watch");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let mut watcher = SyncWatcher::start(&root).expect("watcher starts");
        let rx = watcher.take_receiver();

        // Ten rapid writes to one file: the debouncer + collapse must
        // deliver at most two events for it (create + at most one modify).
        let path = root.join("burst.txt");
        for i in 0..10 {
            let mut f = std::fs::File::create(&path).unwrap();
            writeln!(f, "write {i}").unwrap();
            std::thread::sleep(Duration::from_millis(15));
        }
        // Wait up to 3 s for the debounced delivery.
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        let mut got: Vec<FsEvent> = Vec::new();
        while std::time::Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(300)) {
                Ok(ev) => got.push(ev),
                Err(_) => {
                    if !got.is_empty() {
                        break;
                    }
                }
            }
        }
        assert!(!got.is_empty(), "watcher delivered nothing for 10 rapid writes");
        assert!(
            got.len() <= 2,
            "10 rapid writes must collapse to <= 2 events, got {}: {got:?}",
            got.len()
        );
        assert_eq!(
            got[0].kind,
            FsEventKind::Created,
            "the collapsed burst starts with the create, not a stray modify"
        );
        assert!(
            got.iter().any(|e| e.path == path),
            "an event must name the written file"
        );
        drop(rx);
        watcher.stop();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn live_watcher_reports_events_from_a_second_root() {
        // Windows round 2 item 5: one watcher over several roots — a write
        // under the second root must arrive, not just writes under the first.
        let base = std::env::temp_dir().join("hcloud-sync-test-watch-many");
        let _ = std::fs::remove_dir_all(&base);
        let a = base.join("a");
        let b = base.join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let mut watcher = SyncWatcher::start_many(&[a.clone(), b.clone()]).expect("watcher starts");
        let rx = watcher.take_receiver();
        let path = b.join("second.txt");
        std::fs::write(&path, b"from the second root").unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        let mut got: Vec<FsEvent> = Vec::new();
        while std::time::Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(300)) {
                Ok(ev) => got.push(ev),
                Err(_) => {
                    if !got.is_empty() {
                        break;
                    }
                }
            }
        }
        assert!(got.iter().any(|e| e.path == path), "no event named {path:?}; got {got:?}");
        drop(rx);
        watcher.stop();
        let _ = std::fs::remove_dir_all(&base);
    }
}
