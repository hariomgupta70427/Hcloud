//! Local disk IO for the JS sync executor (Windows sync track, 29 Nov 2026).
//!
//! The JS side (`src/lib/desktopSyncExecutor.ts`) moves the real bytes —
//! uploads through mtcute, downloads through the chunk reader — but it runs
//! in a WebView and cannot touch the local disk. These commands are its
//! hands: stat / read / write / move / delete under the sync root, plus
//! applying a remote delete (file + state row + live ops) and listing the
//! engine's rows and pending ops for the driver's diff.
//!
//! Paths arrive in two forms, both resolved by `resolve_synced_path`:
//! a **relative path under the sync root** (`/`-joined, as the executor
//! sends it — downloads, temp files, root ops), and an **absolute path
//! under the sync root or a registered watched folder** (watched-folder
//! uploads: the executor passes the op's absolute path because the
//! within-base rel is ambiguous across bases). Either way `..` escapes
//! and paths outside the synced folders are rejected before any IO
//! happens — a command can never be aimed at a file outside the synced
//! folders. The executor's download temp files (`<name>.hcloud-download`)
//! live under the root too, so the same rule covers them.
//!
//! One range read caps at 2 MiB (`MAX_RANGE_BYTES`): the executor reads
//! 1 MiB chunks, and the cap keeps a single IPC reply bounded. Base64 is
//! the wire form for range bytes — a JSON array of numbers would be ~4x
//! the size for a 1 MiB chunk.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::Serialize;
use tauri::State;

use crate::sync::engine::{resolve_base, SyncEngine};
use crate::sync::identity::{IdentityProvider, PlatformIdentityProvider};
use crate::sync::queue::Op;
use crate::sync::state::FileRow;
use crate::SyncEngineState;

/// One range read caps at 2 MiB. The executor reads 1 MiB chunks; the cap
/// is headroom, not a target.
pub const MAX_RANGE_BYTES: u64 = 2 * 1024 * 1024;

/// Stat result for one file. `file_id` is the `"volume:index"` key string,
/// or `""` when the platform cannot identify the file (the executor falls
/// back to the path then — never an invented ID).
#[derive(Debug, Clone, Serialize)]
pub struct LocalStat {
    pub size: u64,
    pub mtime_ns: i64,
    pub file_id: String,
}

/// Resolve a `/`-joined relative path under the sync root. Rejects empty,
/// absolute, and escaping (`..`) paths before any IO happens.
pub fn resolve_under_root(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() {
        return Err("empty sync path".to_string());
    }
    if rel.contains('\0') {
        return Err(format!("sync path contains NUL: {rel}"));
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err(format!("sync path must be relative: {rel}"));
    }
    for component in rel_path.components() {
        match component {
            Component::RootDir | Component::Prefix(_) | Component::ParentDir => {
                return Err(format!("sync path escapes the sync root: {rel}"));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }
    Ok(root.join(rel_path))
}

/// Resolve a path the executor hands us: a relative path under the sync
/// root (the historical form), or an absolute path under the sync root or
/// a registered watched folder (watched-folder uploads). Absolute paths
/// must fall under a known base, component-wise (`resolve_base` — so
/// `/Photos2` never matches `/Photos`), with no `..` component.
pub fn resolve_synced_path(engine: &SyncEngine, path: &str) -> Result<PathBuf, String> {
    if path.is_empty() {
        return Err("empty sync path".to_string());
    }
    if path.contains('\0') {
        return Err(format!("sync path contains NUL: {path}"));
    }
    let p = Path::new(path);
    if !p.is_absolute() {
        return resolve_under_root(&engine.root(), path);
    }
    for component in p.components() {
        if matches!(component, Component::ParentDir) {
            return Err(format!("sync path escapes the synced folders: {path}"));
        }
    }
    let watched = engine.list_watched_folders()?;
    match resolve_base(&engine.root(), &watched, p) {
        Some(_) => Ok(p.to_path_buf()),
        None => Err(format!("sync path is outside the synced folders: {path}")),
    }
}

fn mtime_ns(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| (d.as_secs() as i64) * 1_000_000_000 + d.subsec_nanos() as i64)
        .unwrap_or(0)
}

/// Stat one file under the root.
pub fn local_stat(engine: &SyncEngine, rel: &str) -> Result<LocalStat, String> {
    let abs = resolve_synced_path(engine, rel)?;
    let meta = std::fs::metadata(&abs).map_err(|e| format!("stat {rel}: {e}"))?;
    Ok(LocalStat {
        size: meta.len(),
        mtime_ns: mtime_ns(&meta),
        file_id: PlatformIdentityProvider
            .identity(&abs)
            .map(|id| id.to_key())
            .unwrap_or_default(),
    })
}

/// Read `[start, end)` as base64. `end - start` caps at [`MAX_RANGE_BYTES`].
pub fn read_local_range(engine: &SyncEngine, rel: &str, start: u64, end: u64) -> Result<String, String> {
    if end < start {
        return Err(format!("invalid range {start}..{end} for {rel}"));
    }
    if end - start > MAX_RANGE_BYTES {
        return Err(format!(
            "range {start}..{end} for {rel} exceeds the {MAX_RANGE_BYTES} byte cap"
        ));
    }
    let abs = resolve_synced_path(engine, rel)?;
    let mut file = std::fs::File::open(&abs).map_err(|e| format!("open {rel}: {e}"))?;
    file.seek(SeekFrom::Start(start))
        .map_err(|e| format!("seek {rel}: {e}"))?;
    let mut buf = vec![0u8; (end - start) as usize];
    file.read_exact(&mut buf)
        .map_err(|e| format!("read {rel} {start}..{end}: {e}"))?;
    Ok(BASE64.encode(&buf))
}

/// Write one chunk at `offset`. With `truncate`, the file is first emptied
/// (the executor passes it on the first chunk of a fresh download temp).
/// Parent directories are created — a remote folder may not exist locally
/// yet when its first file downloads. Returns bytes written.
pub fn write_local_chunk(
    engine: &SyncEngine,
    rel: &str,
    offset: u64,
    data_base64: &str,
    truncate: bool,
) -> Result<u64, String> {
    let data = BASE64
        .decode(data_base64)
        .map_err(|e| format!("invalid base64 for {rel}: {e}"))?;
    let abs = resolve_synced_path(engine, rel)?;
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create parent of {rel}: {e}"))?;
    }
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .open(&abs)
        .map_err(|e| format!("open {rel} for write: {e}"))?;
    if truncate {
        file.set_len(0).map_err(|e| format!("truncate {rel}: {e}"))?;
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("seek {rel}: {e}"))?;
    file.write_all(&data)
        .map_err(|e| format!("write {rel}: {e}"))?;
    Ok(data.len() as u64)
}

/// Atomic rename inside the root. The destination's parent is created.
pub fn move_local(engine: &SyncEngine, from: &str, to: &str) -> Result<(), String> {
    let abs_from = resolve_synced_path(engine, from)?;
    let abs_to = resolve_synced_path(engine, to)?;
    if let Some(parent) = abs_to.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create parent of {to}: {e}"))?;
    }
    std::fs::rename(&abs_from, &abs_to).map_err(|e| format!("move {from} -> {to}: {e}"))?;
    Ok(())
}

/// Delete one file. Returns whether a file existed. A missing file is not
/// an error — the executor uses this to clean up download temps.
pub fn delete_local(engine: &SyncEngine, rel: &str) -> Result<bool, String> {
    let abs = resolve_synced_path(engine, rel)?;
    match std::fs::remove_file(&abs) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("delete {rel}: {e}")),
    }
}

/// Apply a remote delete: delete the bytes from disk (if present), then
/// forget the state row and cancel live ops via the engine. Returns
/// whether a state row existed. A file the engine never tracked is a
/// quiet no-op for the DB half — the disk delete still runs.
pub fn apply_remote_delete(engine: &SyncEngine, rel: &str) -> Result<bool, String> {
    let abs = resolve_synced_path(engine, rel)?;
    match std::fs::remove_file(&abs) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("delete {rel}: {e}")),
    }
    Ok(engine.apply_remote_delete(&abs)?)
}

// ── Tauri commands: thin wrappers over the plain fns above ───────────────

#[tauri::command]
pub fn sync_local_stat(engine: State<'_, SyncEngineState>, path: String) -> Result<LocalStat, String> {
    local_stat(engine.require()?, &path)
}

#[tauri::command]
pub fn sync_read_local_range(
    engine: State<'_, SyncEngineState>,
    path: String,
    start: u64,
    end: u64,
) -> Result<String, String> {
    read_local_range(engine.require()?, &path, start, end)
}

#[tauri::command]
pub fn sync_write_local_chunk(
    engine: State<'_, SyncEngineState>,
    path: String,
    offset: u64,
    data: String,
    truncate: bool,
) -> Result<u64, String> {
    write_local_chunk(engine.require()?, &path, offset, &data, truncate)
}

#[tauri::command]
pub fn sync_move_local(
    engine: State<'_, SyncEngineState>,
    from: String,
    to: String,
) -> Result<(), String> {
    move_local(engine.require()?, &from, &to)
}

#[tauri::command]
pub fn sync_delete_local(engine: State<'_, SyncEngineState>, path: String) -> Result<bool, String> {
    delete_local(engine.require()?, &path)
}

#[tauri::command]
pub fn sync_apply_remote_delete(
    engine: State<'_, SyncEngineState>,
    path: String,
) -> Result<bool, String> {
    apply_remote_delete(engine.require()?, &path)
}

#[tauri::command]
pub fn sync_list_files(engine: State<'_, SyncEngineState>) -> Result<Vec<FileRow>, String> {
    Ok(engine.require()?.list_files()?)
}

#[tauri::command]
pub fn sync_list_pending_ops(engine: State<'_, SyncEngineState>) -> Result<Vec<Op>, String> {
    Ok(engine.require()?.list_pending()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::engine::SyncEngine;
    use crate::sync::queue::{NewOp, OpKind};
    use std::io::Write;

    fn tmp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("hcloud-sync-localio-{name}"));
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
    fn resolve_under_root_rejects_escapes() {
        let root = Path::new("/home/user/HCloud");
        assert!(resolve_under_root(root, "sub/file.txt").is_ok());
        assert!(resolve_under_root(root, "file.txt").is_ok());
        assert!(resolve_under_root(root, "").is_err());
        assert!(resolve_under_root(root, "..").is_err());
        assert!(resolve_under_root(root, "../secret.txt").is_err());
        assert!(resolve_under_root(root, "sub/../../secret.txt").is_err());
        assert!(resolve_under_root(root, "/etc/passwd").is_err());
        assert!(resolve_under_root(root, "sub\0/file.txt").is_err());
    }

    #[test]
    fn stat_read_write_move_delete_round_trip() {
        let root = tmp_root("round-trip");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        // Fresh write (truncate) then an append chunk.
        let first = BASE64.encode(b"hello ");
        let second = BASE64.encode(b"world");
        assert_eq!(
            write_local_chunk(&engine, "docs/note.txt", 0, &first, true).unwrap(),
            6
        );
        assert_eq!(
            write_local_chunk(&engine, "docs/note.txt", 6, &second, false).unwrap(),
            5
        );
        let stat = local_stat(&engine, "docs/note.txt").unwrap();
        assert_eq!(stat.size, 11);
        assert!(stat.mtime_ns > 0);
        assert!(!stat.file_id.is_empty());
        // A mid-file range read returns exactly those bytes.
        let mid = read_local_range(&engine, "docs/note.txt", 6, 11).unwrap();
        assert_eq!(BASE64.decode(mid).unwrap(), b"world");
        // Oversize and inverted ranges are refused before any IO.
        assert!(read_local_range(&engine, "docs/note.txt", 0, MAX_RANGE_BYTES + 1).is_err());
        assert!(read_local_range(&engine, "docs/note.txt", 5, 2).is_err());
        // Move + delete.
        move_local(&engine, "docs/note.txt", "docs/renamed.txt").unwrap();
        assert!(local_stat(&engine, "docs/note.txt").is_err());
        assert_eq!(local_stat(&engine, "docs/renamed.txt").unwrap().size, 11);
        assert!(delete_local(&engine, "docs/renamed.txt").unwrap());
        assert!(!delete_local(&engine, "docs/renamed.txt").unwrap());
        assert!(local_stat(&engine, "docs/renamed.txt").is_err());
    }

    #[test]
    fn absolute_path_under_watched_folder_stats_and_reads() {
        let root = tmp_root("synced-root");
        let watched = tmp_root("synced-watched");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine
            .register_watched_folder(&watched, "remote-folder-1")
            .unwrap();
        let path = write(&watched, "sub/photo.jpg", b"bytes-here");
        let abs = path.display().to_string();
        let stat = local_stat(&engine, &abs).unwrap();
        assert_eq!(stat.size, 10);
        let mid = read_local_range(&engine, &abs, 0, 5).unwrap();
        assert_eq!(BASE64.decode(mid).unwrap(), b"bytes");
        // An absolute path under the root itself also resolves.
        let root_file = write(&root, "root.txt", b"root");
        let stat = local_stat(&engine, &root_file.display().to_string()).unwrap();
        assert_eq!(stat.size, 4);
    }

    #[test]
    fn absolute_path_outside_synced_folders_is_refused() {
        let root = tmp_root("synced-root-refuse");
        let watched = tmp_root("synced-watched-refuse");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine
            .register_watched_folder(&watched, "remote-folder-1")
            .unwrap();
        // Outside every base.
        assert!(local_stat(&engine, "/etc/passwd").is_err());
        // `..` escape through a known base.
        let escape = watched.join("..").join("secret.txt").display().to_string();
        assert!(local_stat(&engine, &escape).is_err());
        let escape = root.join("..").join("secret.txt").display().to_string();
        assert!(local_stat(&engine, &escape).is_err());
        // A lookalike prefix is not a base (`/Photos2` vs `/Photos`).
        let lookalike = format!("{}2/evil.txt", watched.display());
        assert!(local_stat(&engine, &lookalike).is_err());
    }

    #[test]
    fn apply_remote_delete_removes_file_row_and_ops() {
        let root = tmp_root("apply-remote-delete");
        let path = write(&root, "gone.txt", b"doomed");
        let engine = SyncEngine::open_in_memory(&root).unwrap();
        engine.full_scan().unwrap();
        let id = PlatformIdentityProvider.identity(&path).unwrap();
        engine.set_js_bridge_online(true);
        engine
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
        assert!(apply_remote_delete(&engine, "gone.txt").unwrap());
        assert!(!path.exists());
        assert!(engine.list_files().unwrap().is_empty());
        assert!(engine.list_pending().unwrap().is_empty());
        // Untracked file: disk delete still runs, DB half is a no-op.
        write(&root, "untracked.txt", b"x");
        assert!(!apply_remote_delete(&engine, "untracked.txt").unwrap());
        assert!(!root.join("untracked.txt").exists());
    }
}
