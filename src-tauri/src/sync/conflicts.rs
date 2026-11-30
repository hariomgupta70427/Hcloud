//! Conflict rules (PLAN §4 item 4, D7: never silently overwrite).
//!
//! Pure functions, no I/O — every rule is a unit test below.
//!
//! The model: each file carries a `base_rev` — the remote revision both
//! sides had seen when the local copy was last in sync. A write commits
//! only if the remote revision is still `base_rev` (compare-and-set). If
//! the remote moved first, the local write does not overwrite: it becomes a
//! named "conflicted copy" and both versions are kept.
//!
//! Rules, in decision order:
//!
//! 1. **Rename is a single op keyed by file ID** — never a delete + create.
//!    A rename never conflicts with itself.
//! 2. **Both sides deleted** → nothing to keep, no conflict.
//! 3. **Delete vs edit → edit wins.** The delete becomes a Trash move: the
//!    edited version is kept, and the side that deleted gets the file moved
//!    to Trash instead of being destroyed.
//! 4. **Both edited from the same base** → conflicted copy (both kept).
//! 5. **Only one side edited** → no conflict, that side wins.
//! 6. **Stale base** (the local `base_rev` is behind the remote revision and
//!    the local side also edited) → compare-and-set fails: the caller must
//!    re-read the remote revision and resolve again. It is surfaced as a
//!    conflict, never silently overwritten.

use serde::{Deserialize, Serialize};

/// What the engine does with a file whose local and remote states diverged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictOutcome {
    /// No conflict: apply the single-sided change.
    NoConflict,
    /// Both sides edited from the same base: keep both. The loser's version
    /// is saved under [`conflicted_copy_name`].
    KeepBoth,
    /// One side deleted, the other edited: the edit wins, the delete is
    /// downgraded to a Trash move.
    EditWinsTrashDelete,
    /// A rename/move: one op keyed by file ID, never delete + create.
    RenameSingleOp,
    /// Compare-and-set failed: `base_rev` is stale. Re-read the remote
    /// revision and resolve again; do not commit.
    StaleBase,
}

/// Inputs to the conflict decision. All revision numbers are the channel
/// oplog revisions (`remote_rev` in the state DB); `None` means "no remote
/// version known".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConflictInput {
    pub base_rev: Option<i64>,
    pub remote_rev: Option<i64>,
    /// The local side changed the file since `base_rev`.
    pub local_changed: bool,
    /// The remote side changed the file since `base_rev`.
    pub remote_changed: bool,
    /// The local side deleted the file.
    pub local_deleted: bool,
    /// The remote side deleted the file.
    pub remote_deleted: bool,
    /// This change is a rename/move of the same file ID.
    pub is_rename: bool,
}

pub fn resolve(input: ConflictInput) -> ConflictOutcome {
    // 1. A rename is one op keyed by file ID — it never conflicts with itself.
    if input.is_rename {
        return ConflictOutcome::RenameSingleOp;
    }
    // 2. Both deleted: nothing left to argue about.
    if input.local_deleted && input.remote_deleted {
        return ConflictOutcome::NoConflict;
    }
    // 3. Delete vs edit: the edit wins, the delete becomes a Trash move.
    if (input.local_deleted && input.remote_changed)
        || (input.remote_deleted && input.local_changed)
    {
        return ConflictOutcome::EditWinsTrashDelete;
    }
    // 4/5. Edit vs edit, or one-sided edit.
    if input.local_changed && input.remote_changed {
        // Compare-and-set: commit only when the remote is still at the base
        // the local side last saw. A remote that moved first means the local
        // base is stale — the caller must re-read before deciding.
        match (input.base_rev, input.remote_rev) {
            (Some(base), Some(remote)) if remote != base => {
                return ConflictOutcome::StaleBase;
            }
            _ => return ConflictOutcome::KeepBoth,
        }
    }
    ConflictOutcome::NoConflict
}

/// Name for the loser's version when a conflict keeps both copies.
///
/// `notes (conflicted copy 2026-11-28).md` — stem, then the marker, then the
/// original extension, so the file still opens in the right app. The device
/// tag is included when known so two machines' copies do not collide with
/// each other.
pub fn conflicted_copy_name(path: &str, device: &str, date: &str) -> String {
    let (stem, ext) = match path.rfind('.') {
        Some(dot) if dot > 0 => (&path[..dot], &path[dot..]),
        _ => (path, ""),
    };
    if device.is_empty() {
        format!("{stem} (conflicted copy {date}){ext}")
    } else {
        format!("{stem} (conflicted copy {device} {date}){ext}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn both_edited() -> ConflictInput {
        ConflictInput {
            base_rev: Some(10),
            remote_rev: Some(10),
            local_changed: true,
            remote_changed: true,
            local_deleted: false,
            remote_deleted: false,
            is_rename: false,
        }
    }

    #[test]
    fn both_edited_from_same_base_becomes_conflicted_copy() {
        assert_eq!(resolve(both_edited()), ConflictOutcome::KeepBoth);
    }

    #[test]
    fn both_edited_with_remote_ahead_is_stale_base_not_silent_overwrite() {
        let input = ConflictInput { remote_rev: Some(12), ..both_edited() };
        assert_eq!(resolve(input), ConflictOutcome::StaleBase);
    }

    #[test]
    fn local_delete_vs_remote_edit_edit_wins() {
        let input = ConflictInput {
            base_rev: Some(10),
            remote_rev: Some(11),
            local_changed: false,
            remote_changed: true,
            local_deleted: true,
            remote_deleted: false,
            is_rename: false,
        };
        assert_eq!(resolve(input), ConflictOutcome::EditWinsTrashDelete);
    }

    #[test]
    fn remote_delete_vs_local_edit_edit_wins() {
        let input = ConflictInput {
            base_rev: Some(10),
            remote_rev: Some(11),
            local_changed: true,
            remote_changed: false,
            local_deleted: false,
            remote_deleted: true,
            is_rename: false,
        };
        assert_eq!(resolve(input), ConflictOutcome::EditWinsTrashDelete);
    }

    #[test]
    fn both_deleted_is_no_conflict() {
        let input = ConflictInput {
            base_rev: Some(10),
            remote_rev: Some(11),
            local_changed: false,
            remote_changed: false,
            local_deleted: true,
            remote_deleted: true,
            is_rename: false,
        };
        assert_eq!(resolve(input), ConflictOutcome::NoConflict);
    }

    #[test]
    fn one_sided_edit_is_no_conflict() {
        let local_only = ConflictInput { remote_changed: false, ..both_edited() };
        assert_eq!(resolve(local_only), ConflictOutcome::NoConflict);
        let remote_only = ConflictInput { local_changed: false, ..both_edited() };
        assert_eq!(resolve(remote_only), ConflictOutcome::NoConflict);
    }

    #[test]
    fn rename_is_a_single_op_never_delete_plus_create() {
        let input = ConflictInput {
            base_rev: Some(10),
            remote_rev: Some(10),
            local_changed: true,
            remote_changed: false,
            local_deleted: false,
            remote_deleted: false,
            is_rename: true,
        };
        assert_eq!(resolve(input), ConflictOutcome::RenameSingleOp);
    }

    #[test]
    fn conflicted_copy_name_keeps_extension_and_marks_device() {
        assert_eq!(
            conflicted_copy_name("notes.md", "WIN-HARIOM", "2026-11-28"),
            "notes (conflicted copy WIN-HARIOM 2026-11-28).md"
        );
        assert_eq!(
            conflicted_copy_name("archive", "", "2026-11-28"),
            "archive (conflicted copy 2026-11-28)"
        );
        assert_eq!(
            conflicted_copy_name("a.b.c.txt", "pc", "2026-11-28"),
            "a.b.c (conflicted copy pc 2026-11-28).txt"
        );
    }
}
