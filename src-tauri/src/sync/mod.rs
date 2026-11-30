//! HCloud desktop sync engine — Track C, Phase 3 (PLAN §4 items 3–5).
//!
//! Rust core for the Windows (Tauri) sync folder. The engine owns the local
//! truth about the sync folder — what is on disk, what is queued, what
//! conflicts — and delegates every Telegram byte to the JS layer
//! (mtcute-in-JS, RESEARCH §2.7 option (a); the S3 spike proved the
//! Rust → JS → Rust IPC path on Linux). The engine never talks to Telegram
//! directly, and it never reports a file "synced" until the JS bridge has
//! acknowledged the transfer through [`commands`] (`sync_complete_op`).
//!
//! Layout:
//!
//! * [`identity`] — stable file identity. Windows file ID is the real one;
//!   on Linux `(device, inode)` is the test stand-in behind the same trait.
//! * [`watcher`] — `notify` + debouncer watching the sync root.
//! * [`state`] — SQLite state DB (WAL) keyed by file identity + startup scan.
//! * [`queue`] — durable op queue in the same SQLite DB (oplog total order).
//! * [`conflicts`] — compare-and-set + conflicted-copy / edit-wins rules.
//! * [`limits`] — token-bucket bandwidth limiter + `FLOOD_WAIT` backoff as law.
//! * [`engine`] — the [`SyncEngine`] handle tying it together.
//! * [`commands`] — Tauri commands + events for the JS bridge.
//! * [`localio`] — local disk IO the JS executor drives (stat/read/write/
//!   move/delete under the sync root, plus remote-delete application).
//!
//! Honest scope (Linux): everything here is proven by `cargo test` on this
//! VM. Windows file IDs, `ReadDirectoryChangesW` behaviour, and real two-way
//! convergence with a signed-in account are UNPROVEN and need the Windows run
//! (see the Track C report handed to the parent agent).

pub mod commands;
pub mod conflicts;
pub mod engine;
pub mod identity;
pub mod limits;
pub mod localio;
pub mod queue;
pub mod state;
pub mod watcher;

pub use engine::{BatchFile, BatchReceipt, EngineStatus, ScanDiff, SyncEngine};
pub use queue::{Op, OpKind, OpStatus};

/// Protocol part size: 512 KiB. Locked in ARCHITECTURE-V3 §4.1 and
/// `packages/core/src/fileManifest.ts` (`PROTOCOL_PART_SIZE`).
/// The queue resumes from the last acknowledged part, never restarts a file.
pub const PROTOCOL_PART_SIZE: u64 = 512 * 1024;

/// Logical part size: 1 GiB. Same source as above (`LOGICAL_PART_SIZE`).
/// A "file" in Telegram is one logical part; the engine splits at 1 GiB.
pub const LOGICAL_PART_SIZE: u64 = 1024 * 1024 * 1024;

/// Per-file cap: **none invented here.** The landing-page "2 GiB" claim was
/// corrected 2026-11-28 as FALSE for the web app (no per-file limit, 1 GiB
/// parts, hash-verified). The sync engine defaults to the same no-cap rule.
/// `PER_FILE_CAP_BYTES = None` is the record of that decision; if the code
/// ever proves a real cap (e.g. mtcute's part-count ceiling for a non-premium
/// account), this is the one place to set it — and the open question is
/// listed in the Track C report.
pub const PER_FILE_CAP_BYTES: Option<u64> = None;

/// Quiet window the watcher holds after the last debouncer batch before
/// forwarding collapsed events: the debouncer emits one burst as several
/// batches (one per 62.5 ms tick), and forwarding per batch would defeat
/// the collapse — ten rapid writes would arrive as three events. 200 ms
/// covers two ticks with margin under load.
pub const WATCHER_COLLAPSE_QUIET_MS: u64 = 200;

/// Debounce window for the watcher: rapid writes collapse to one event.
pub const WATCH_DEBOUNCE_MS: u64 = 250;

/// Default sync root name under the user's home directory (`~/HCloud`).
pub const DEFAULT_SYNC_ROOT_NAME: &str = "HCloud";
