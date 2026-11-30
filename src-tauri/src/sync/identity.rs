//! Stable file identity.
//!
//! The sync engine keys every file by a **stable identity**, not by path:
//! renames and moves are single ops keyed by file ID (PLAN §4 item 4), and
//! a path that gets deleted and recreated must not inherit the old file's
//! sync state.
//!
//! * **Windows (the real path):** the NTFS file ID — volume serial number +
//!   64-bit file index from `GetFileInformationByHandle`. It survives
//!   renames and moves within a volume, which is exactly the property the
//!   engine needs. Implemented in [`windows`] behind `cfg(windows)`.
//! * **Linux (the test stand-in):** `(device, inode)` from `stat`. Same
//!   shape, same trait, same guarantees within one filesystem — good enough
//!   to prove the engine logic on this VM, and explicitly NOT the Windows
//!   path. The Windows implementation is unproven until the Windows run.
//!
//! The trait boundary is the point: the engine never calls `stat` or a
//! Windows API directly; it asks the [`IdentityProvider`]. Swapping the
//! stand-in for the real one changes no engine code.

use std::path::Path;

use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use sha2::{Digest, Sha256};

/// A stable file identity: a volume/device plus a per-volume index.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct FileId {
    /// Volume serial number (Windows) or `st_dev` (Linux).
    pub volume: u64,
    /// 64-bit file index (Windows) or `st_ino` (Linux).
    pub index: u64,
}

impl Serialize for FileId {
    /// The wire form is the DB key (`volume:index`), not the struct.
    /// The JS bridge deals in key strings everywhere — `SyncOp.file_id`,
    /// `sync_enqueue_remote_op`'s `file_id` arg, the driver's conflict
    /// reports — and a derived object form (`{volume, index}`) would
    /// silently mismatch every one of them. The DB stores the same key.
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_key())
    }
}

impl<'de> Deserialize<'de> for FileId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let key = String::deserialize(deserializer)?;
        FileId::from_key(&key)
            .ok_or_else(|| de::Error::custom(format!("invalid file id key: {key}")))
    }
}

impl FileId {
    /// The DB key: `volume:index` as decimal. Stable across processes.
    pub fn to_key(&self) -> String {
        format!("{}:{}", self.volume, self.index)
    }

    pub fn from_key(key: &str) -> Option<Self> {
        let (volume, index) = key.split_once(':')?;
        Some(Self { volume: volume.parse().ok()?, index: index.parse().ok()? })
    }
}

/// Anything that can answer "which file is this?" for a path.
pub trait IdentityProvider: Send + Sync {
    /// `None` when the file cannot be identified (missing, unreadable, or
    /// the platform cannot answer). Callers must fall back to the DB's
    /// path lookup — and say so in the status, never silently invent an ID.
    fn identity(&self, path: &Path) -> Option<FileId>;
}

/// The platform implementation: Windows file ID on Windows, `(dev, inode)`
/// on Linux. See the module doc for which one is real and which is the
/// stand-in.
#[derive(Debug, Clone, Copy, Default)]
pub struct PlatformIdentityProvider;

#[cfg(unix)]
impl IdentityProvider for PlatformIdentityProvider {
    fn identity(&self, path: &Path) -> Option<FileId> {
        use std::os::unix::fs::MetadataExt;
        let meta = std::fs::metadata(path).ok()?;
        Some(FileId { volume: meta.dev(), index: meta.ino() })
    }
}

#[cfg(windows)]
impl IdentityProvider for PlatformIdentityProvider {
    fn identity(&self, path: &Path) -> Option<FileId> {
        windows::file_id(path)
    }
}

#[cfg(not(any(unix, windows)))]
impl IdentityProvider for PlatformIdentityProvider {
    fn identity(&self, _path: &Path) -> Option<FileId> {
        None
    }
}

/// Windows file-ID implementation (real path — UNPROVEN on this Linux VM).
///
/// Opens the file with `FILE_FLAG_BACKUP_SEMANTICS` (works for directories
/// too) and reads `nFileIndexHigh`/`nFileIndexLow` + `dwVolumeSerialNumber`
/// from `GetFileInformationByHandle`. Zero desired access: this is a
/// metadata read, not an open for data.
#[cfg(windows)]
pub mod windows {
    use super::FileId;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_EXISTING,
    };

    pub fn file_id(path: &Path) -> Option<FileId> {
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let handle: HANDLE = unsafe {
            CreateFileW(
                wide.as_ptr(),
                0, // metadata only
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                std::ptr::null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            return None;
        }
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { GetFileInformationByHandle(handle, &mut info) };
        unsafe {
            CloseHandle(handle);
        }
        if ok == 0 {
            return None;
        }
        let index = ((info.nFileIndexHigh as u64) << 32) | (info.nFileIndexLow as u64);
        Some(FileId { volume: info.dwVolumeSerialNumber as u64, index })
    }
}

/// SHA-256 of a file's contents, hex-encoded.
///
/// The web engine hashes in 1 MiB blocks with a Merkle root
/// (`packages/core/src/contentHash.ts`); the state DB stores the flat
/// SHA-256 as the change-detection hash. The two are different hashes for
/// different jobs — this one only answers "did the bytes change since the
/// last scan", and it is never presented as the web engine's content root.
pub fn content_hash(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher)?;
    Ok(hex::encode(hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp_file(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("hcloud-sync-test-{name}"));
        let mut f = std::fs::File::create(&path).unwrap();
        f.write_all(bytes).unwrap();
        path
    }

    #[test]
    fn file_id_key_round_trips() {
        let id = FileId { volume: 123, index: 456 };
        assert_eq!(FileId::from_key(&id.to_key()), Some(id));
        assert_eq!(FileId::from_key("not-a-key"), None);
        assert_eq!(FileId::from_key("1:2:3"), None);
    }

    #[test]
    fn file_id_serializes_as_its_key_string() {
        // The wire shape the JS bridge parses: a "volume:index" string,
        // never an object. A derived Serialize would have emitted
        // {"volume":123,"index":456} and silently mismatched SyncOp.
        let id = FileId { volume: 123, index: 456 };
        assert_eq!(serde_json::to_string(&id).unwrap(), "\"123:456\"");
        assert_eq!(serde_json::from_str::<FileId>("\"123:456\"").unwrap(), id);
        assert!(serde_json::from_str::<FileId>("\"not-a-key\"").is_err());
        assert!(serde_json::from_str::<FileId>("{\"volume\":123,\"index\":456}").is_err());
    }

    #[test]
    fn identity_is_stable_across_rename() {
        // The property the whole rename rule rests on: the ID follows the
        // file, not the path.
        let from = tmp_file("id-a.txt", b"hello");
        let to = std::env::temp_dir().join("hcloud-sync-test-id-b.txt");
        let provider = PlatformIdentityProvider;
        let before = provider.identity(&from).expect("identity for existing file");
        std::fs::rename(&from, &to).unwrap();
        let after = provider.identity(&to).expect("identity after rename");
        assert_eq!(before, after, "identity must survive a rename");
        assert_eq!(provider.identity(&from), None, "old path no longer identifies");
        let _ = std::fs::remove_file(&to);
    }

    #[test]
    fn identity_is_none_for_missing_file() {
        let provider = PlatformIdentityProvider;
        assert_eq!(
            provider.identity(&std::env::temp_dir().join("hcloud-sync-test-no-such-file")),
            None
        );
    }

    #[test]
    fn content_hash_is_deterministic_and_content_bound() {
        let a = tmp_file("hash-a.txt", b"same bytes");
        let b = tmp_file("hash-b.txt", b"same bytes");
        let c = tmp_file("hash-c.txt", b"different bytes");
        assert_eq!(content_hash(&a).unwrap(), content_hash(&b).unwrap());
        assert_ne!(content_hash(&a).unwrap(), content_hash(&c).unwrap());
        for p in [a, b, c] {
            let _ = std::fs::remove_file(p);
        }
    }
}
