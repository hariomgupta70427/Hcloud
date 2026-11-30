//! Native Rust Range seam for the HCloud desktop app (PLAN D4, Phase 3 Track B).
//!
//! The design default for desktop streaming: the Service Worker path is
//! unproven inside a Tauri WebView (S2 FAIL on Linux, UNPROVEN on Windows),
//! so media elements fetch `hcloud-range://localhost/stream/<id>/<size>/<name>`
//! and this module answers with real HTTP Range semantics — 206 + Content-Range,
//! 416 for an unsatisfiable range, 200 when no Range is sent — exactly the shape
//! the S2/S3 spike proved on Linux (`spikes/phase0/s2-s3/S2-S3-REPORT.md` §3),
//! but serving REAL file bytes instead of the spike's fixed 1 MiB buffer.
//!
//! Layout of this file:
//!
//! * **Pure core (std only, fully unit-tested):** `parse_range`,
//!   `serve_range`, the `ByteSource` trait, `MemorySource`, `FileSource`
//!   (local disk files, traversal-proof), `ChunkProviderSource` (Telegram
//!   files via JS, one 1 MiB piece per request), base64, CORS headers.
//!   None of this knows about Tauri, so `cargo test` proves it without a
//!   window, a WebView, or a Telegram session — and proves ONLY it. Never
//!   claim live Telegram behaviour from these tests.
//! * **Tauri wiring:** `RangeSeamState`, the five `hcloud_range_*` commands
//!   and `register_range_scheme`, which mounts the async custom-scheme
//!   protocol on a `tauri::Builder`.
//!
//! > Root cause, real Windows (Track A, 29 Nov 2026): the seam was dead
//! > on WebView2 — every `fetch()` of `hcloud-range://…` rejected in ~1 ms
//! > with no response at all. Registration, CSP and the handler were all
//! > already correct. The fault is one layer down, in wry 0.57.4: on
//! > Windows it never registers the raw scheme with WebView2. It only
//! > adds a `WebResourceRequested` filter for
//! > `https://hcloud-range.localhost/*` (https because the window sets
//! > `useHttpsScheme: true`) and rewrites the initial navigation URL — a
//! > subresource request for the raw scheme goes to WebView2's network
//! > stack, which knows no such scheme. The JS side must therefore
//! > request the workaround URI on Windows
//! > (`RANGE_STREAM_WORKAROUND_PREFIX` in `src/lib/streamUrl.ts`; the
//! > Tauri CSP must list `https://hcloud-range.localhost` in
//! > connect/img/media/frame-src), and the invoke bridge
//! > (`hcloud_range_stream` below) is the fallback when the seam cannot
//! > serve at all. Linux WebKitGTK registers the scheme natively, which
//! > is why the same URL worked there and the failure looked like a
//! > handler bug from the app side.
//!
//! > Source (a) honesty note (Phase 3 recheck, 29 Nov 2026, finding 8):
//! > the local-disk path (`FileSource` + the register-local commands) is
//! > a tested mechanism, NOT a shipped capability — the app never sets a
//! > cache root or registers a local file, so in practice every range
//! > takes the JS chunk-bridge path (source (b)). Do not present (a) as
//! > wired until a download cache or sync root exists to point it at.
//!
//! # Protocol (Rust <-> JS chunk bridge)
//!
//! For a file that is not a local disk file, Rust cannot read Telegram
//! itself. It asks the JS layer (`src/lib/desktopRange.ts`) for the exact
//! bytes it needs, one 1 MiB piece at a time:
//!
//! ```text
//! Rust emits  hcloud-range-need-chunk { requestId, manifestId, token, start, end }
//! JS answers  invoke('hcloud_range_chunk', { requestId, data /* base64 */, ... })
//!             or { requestId, error: 'unauthorized' | 'flood_wait' | ...,
//!                  retryAfterSeconds? }
//! ```
//!
//! Rust waits at most `CHUNK_TIMEOUT_MS` per piece, then answers the player
//! with 504. A `flood_wait` answer becomes a 503 with a `Retry-After`
//! header, so a throttled read is distinguishable from a broken one. No
//! whole file is ever buffered: one response holds at most
//! `MAX_SEAM_WINDOW_BYTES` (32 MiB), assembled from 1 MiB pieces fetched
//! with up to 4 in flight.
//!
//! # URL shape
//!
//! ```text
//! hcloud-range://localhost/stream/<manifestId>/<size>/<encoded-name>
//!     ?d=inline|attachment&t=<stream token>&mime=<encoded mime>
//! ```
//!
//! The size rides in the path and the mime in the query because Rust needs
//! both BEFORE it can resolve a Range, and asking JS for metadata first
//! would add a round trip to every first range of every file. The token is
//! still validated by JS before any byte is read (see `desktopRange.ts`),
//! and a lying size only ever produces a 416 or a short read, never bytes
//! from another file. A locally registered file overrides both: the disk
//! file's real size and mime are authoritative.
//!
//! # Known limitation — the single-response window
//!
//! A Tauri custom-scheme response is one `Vec<u8>`; there is no streaming
//! body. So one response serves at most 32 MiB: a longer requested range
//! is truncated to the window and answered 206 with a `Content-Range`
//! covering exactly the bytes returned. Media players re-request ranges
//! as they play, so playback and seeking are unaffected. A single-GET
//! download of a file over 32 MiB IS truncated — the JS-side chunked
//! downloader (`src/lib/desktopDownload.ts`, finding 3) fetches those in
//! size-verified closed ranges instead, not a bigger buffer. And an
//! open-ended request never expands to the full 32 MiB window: it ramps
//! (1 MiB first, doubling to an 8 MiB ceiling, keyed per manifest —
//! `next_ramp_window`, finding 6), mirroring the web ramp, so the first
//! byte reaches the player after one piece instead of thirty-two.
//!
//! # Integration (main.rs — wired by the Phase 3 coordinator)
//!
//! This module only declares the seam. The integration wires it into
//! the shell's `Builder` (Track A owns `main.rs`):
//!
//! ```rust,ignore
//! mod range_seam; // <-- already present (one line, enables `cargo test`)
//!
//! fn main() {
//!     tauri::Builder::default()
//!         .on_page_load(|window, payload| { /* …as today… */ })
//!         .invoke_handler(tauri::generate_handler![
//!             range_seam::hcloud_range_set_cache_root,
//!             range_seam::hcloud_range_register_local,
//!             range_seam::hcloud_range_unregister,
//!             range_seam::hcloud_range_chunk,
//!             range_seam::hcloud_range_stream,
//!         ])
//!         .run(tauri::generate_context!())
//!         .expect("error while running tauri application");
//! }
//! ```
//!
//! …with `register_range_scheme` called on the builder before `.run`
//! (it adds the managed state and the `hcloud-range` protocol). Two more
//! integration items live OUTSIDE this file and must not be forgotten:
//!
//! * **CSP** (`src-tauri/tauri.conf.json`): `media-src` and `connect-src`
//!   must allow the `hcloud-range:` scheme, or WebView2 blocks the media
//!   element / fetch before Rust ever sees the request. Add `hcloud-range:`
//!   to both directives. On Windows the page requests the workaround URI
//!   `https://hcloud-range.localhost/…` instead (see the root-cause note at
//!   the top of this file), so the same four directives must ALSO list
//!   `https://hcloud-range.localhost` — it is a different origin from
//!   `https://tauri.localhost`, so `'self'` does not cover it.
//! * **No new capability is needed**: custom schemes, events and `invoke`
//!   are all under `core:default`.
//!
//! # CORS (S2/S3 lesson 9 — baked in, not optional)
//!
//! A `fetch()` from the app origin (`https://tauri.localhost` on Windows,
//! `tauri://localhost` on Linux) to `hcloud-range://localhost` is
//! cross-origin. Every seam response — 200, 206, 400, 401, 404, 416, 500,
//! 502, 503, 504 — carries `Access-Control-Allow-Origin: *`, and every
//! successful range response exposes `Content-Range, Content-Length,
//! Accept-Ranges` so JS can read `Content-Range` off a 206. `OPTIONS`
//! preflight is answered 200. The media-element path needs no CORS, but
//! `fetch()`-based code does — which is why the headers are unconditional.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;

/// The custom scheme the seam is registered under.
pub const RANGE_SCHEME: &str = "hcloud-range";

/// One response serves at most this many bytes (see the module docs).
pub const MAX_SEAM_WINDOW_BYTES: u64 = 32 * 1024 * 1024;

/// One JS chunk request covers at most this many bytes.
pub const CHUNK_BYTES: u64 = 1024 * 1024;

/// How long Rust waits for one JS chunk answer before answering 504.
pub const CHUNK_TIMEOUT_MS: u64 = 30_000;

/// One `hcloud_range_stream` invoke call serves at most this many bytes
/// (4 MiB of base64 is ~5.3 MB on the wire). The JS bridge splits bigger
/// ranges into calls of this size; a bigger single ask fails loudly
/// instead of returning a silently short answer.
pub const BRIDGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024;

/// First window for a fresh or diverged offset on an open-ended request
/// (finding 6, 29 Nov 2026): mirrors the web ramp (`FIRST_WINDOW` in
/// `packages/core/src/rangeMath.ts`). An open-ended first request used to
/// expand to the full 32 MiB window — all 32 pieces fetched through the JS
/// bridge before the first byte reached the player (~20 s at the measured
/// ~1.5 MB/s read-back rate). A media element's open-ended first request
/// now gets 1 MiB, so playback starts after one piece.
pub const FIRST_RAMP_WINDOW_BYTES: u64 = 1024 * 1024;

/// Ceiling for the ramped window (`OPEN_ENDED_WINDOW` on the web).
pub const MAX_RAMP_WINDOW_BYTES: u64 = 8 * 1024 * 1024;

/// The last window served for one manifest, so the next open-ended request
/// can ramp. Same shape as the web `WindowState` in `rangeMath.ts`.
#[derive(Debug, Clone, Copy)]
pub struct RampState {
    pub start: u64,
    pub end: u64,
    pub window: u64,
}

/// Next window for an open-ended request: 1 MiB cold or diverged, doubling
/// on a sequential continuation up to the 8 MiB ceiling. Pure, so the ramp
/// is unit-testable without a WebView. Closed ranges never go through this
/// — the player named an exact extent, and shortening it would make it
/// re-request the same bytes for no gain.
pub fn next_ramp_window(previous: Option<RampState>, start: u64) -> u64 {
    let Some(prev) = previous else {
        return FIRST_RAMP_WINDOW_BYTES;
    };
    let sequential = start >= prev.start && start <= prev.end + 1;
    if !sequential {
        return FIRST_RAMP_WINDOW_BYTES;
    }
    (prev.window * 2).min(MAX_RAMP_WINDOW_BYTES)
}

/// True when the request asks for "the rest of the file" (`bytes=N-`) or
/// sends no Range at all. A suffix range (`bytes=-N`) is a closed extent,
/// not open-ended.
pub fn is_open_ended_range(range: Option<&str>) -> bool {
    let Some(header) = range else { return true };
    let Some(rest) = header.strip_prefix("bytes=") else {
        return false;
    };
    let Some((_, after)) = rest.split_once('-') else {
        return false;
    };
    after.is_empty()
}

/// Chunk pieces fetched concurrently while assembling one response.
const CHUNK_CONCURRENCY: usize = 4;

/// Event Rust emits when it needs one piece of a Telegram file.
pub const CHUNK_REQUEST_EVENT: &str = "hcloud-range-need-chunk";

// ── Range parsing ────────────────────────────────────────────────────────────

/// Outcome of parsing one `Range` header against a known total length.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RangeOutcome {
    /// Serve bytes `start..=end` (both inclusive, already clamped to total).
    Valid { start: u64, end: u64 },
    /// Syntactically fine, unsatisfiable (`start >= total`, `end < start`,
    /// suffix of zero). Answers 416 with `Content-Range: bytes */total`.
    Unsatisfiable,
    /// Not a `bytes=` single range at all. Answers 400.
    Malformed,
}

/// Parse `bytes=start-end` / `bytes=start-` / `bytes=-suffix`.
///
/// One range only: a comma (multi-range) is malformed — the players we
/// serve never ask for one, and synthesising a multipart body is out of
/// scope for a seam whose responses are single slices.
pub fn parse_range(header: &str, total: u64) -> RangeOutcome {
    let Some(rest) = header.strip_prefix("bytes=") else {
        return RangeOutcome::Malformed;
    };
    if rest.contains(',') {
        return RangeOutcome::Malformed;
    }
    let Some((a, b)) = rest.split_once('-') else {
        return RangeOutcome::Malformed;
    };
    if a.is_empty() && b.is_empty() {
        return RangeOutcome::Malformed;
    }
    if a.is_empty() {
        // Suffix range: the last N bytes.
        let Ok(n) = b.parse::<u64>() else {
            return RangeOutcome::Malformed;
        };
        if n == 0 || total == 0 {
            return RangeOutcome::Unsatisfiable;
        }
        let start = total.saturating_sub(n);
        return RangeOutcome::Valid {
            start,
            end: total - 1,
        };
    }
    let Ok(start) = a.parse::<u64>() else {
        return RangeOutcome::Malformed;
    };
    if b.is_empty() {
        if start >= total {
            return RangeOutcome::Unsatisfiable;
        }
        return RangeOutcome::Valid {
            start,
            end: total - 1,
        };
    }
    let Ok(end) = b.parse::<u64>() else {
        return RangeOutcome::Malformed;
    };
    if start >= total || end < start {
        return RangeOutcome::Unsatisfiable;
    }
    RangeOutcome::Valid {
        start,
        end: end.min(total - 1),
    }
}

// ── Responses ────────────────────────────────────────────────────────────────

/// One seam response: status, headers and body. Pure data — the Tauri
/// wiring converts it into an `http::Response` at the edge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeamResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl SeamResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// CORS headers every seam response carries (S2/S3 lesson 9).
fn cors_headers() -> Vec<(String, String)> {
    vec![(
        "Access-Control-Allow-Origin".to_string(),
        "*".to_string(),
    )]
}

/// `Access-Control-Expose-Headers` for range responses, so JS can read
/// `Content-Range` off a 206.
fn expose_headers() -> Vec<(String, String)> {
    vec![(
        "Access-Control-Expose-Headers".to_string(),
        "Content-Range, Content-Length, Accept-Ranges".to_string(),
    )]
}

fn with_cors(mut headers: Vec<(String, String)>) -> Vec<(String, String)> {
    headers.extend(cors_headers());
    headers
}

/// The OPTIONS preflight answer: 200, no body.
pub fn options_response() -> SeamResponse {
    SeamResponse {
        status: 200,
        headers: vec![
            ("Access-Control-Allow-Origin".to_string(), "*".to_string()),
            (
                "Access-Control-Allow-Methods".to_string(),
                "GET, OPTIONS".to_string(),
            ),
            (
                "Access-Control-Allow-Headers".to_string(),
                "Range, Content-Range, Content-Type".to_string(),
            ),
            ("Access-Control-Max-Age".to_string(), "86400".to_string()),
        ],
        body: Vec::new(),
    }
}

/// An error response: CORS headers, a stage header naming WHERE it broke
/// (mirroring `streamBridge.ts`'s `StageError`), and an optional
/// `Retry-After` for flood waits.
pub fn error_response(status: u16, stage: &str, message: &str) -> SeamResponse {
    error_response_with_retry(status, stage, message, None)
}

pub fn error_response_with_retry(
    status: u16,
    stage: &str,
    message: &str,
    retry_after_seconds: Option<u64>,
) -> SeamResponse {
    let mut headers = vec![
        (
            "Content-Type".to_string(),
            "text/plain; charset=utf-8".to_string(),
        ),
        ("X-HCloud-Stage".to_string(), stage.to_string()),
    ];
    if let Some(secs) = retry_after_seconds {
        headers.push(("Retry-After".to_string(), secs.to_string()));
    }
    SeamResponse {
        status,
        headers: with_cors(headers),
        body: message.as_bytes().to_vec(),
    }
}

// ── Byte sources ─────────────────────────────────────────────────────────────

/// Why a read failed, with the HTTP status the player should see.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceError {
    /// No such file / stream.
    NotFound,
    /// The token or the path is not allowed.
    Forbidden,
    /// A JS chunk answer never arrived in time.
    Timeout,
    /// Telegram asked us to wait `seconds`.
    FloodWait { seconds: u64 },
    /// The upstream (Telegram via JS, or the disk) failed.
    Upstream(String),
    /// A local I/O failure.
    Io(String),
}

impl SourceError {
    pub fn status(&self) -> u16 {
        match self {
            SourceError::NotFound => 404,
            SourceError::Forbidden => 401,
            SourceError::Timeout => 504,
            SourceError::FloodWait { .. } => 503,
            SourceError::Upstream(_) => 502,
            SourceError::Io(_) => 500,
        }
    }

    pub fn stage(&self) -> &'static str {
        match self {
            SourceError::NotFound => "not-found",
            SourceError::Forbidden => "auth",
            SourceError::Timeout => "chunk-timeout",
            SourceError::FloodWait { .. } => "flood-wait",
            SourceError::Upstream(_) => "upstream",
            SourceError::Io(_) => "io",
        }
    }

    pub fn message(&self) -> String {
        match self {
            SourceError::NotFound => "no such file".to_string(),
            SourceError::Forbidden => "this stream link is not valid for this file".to_string(),
            SourceError::Timeout => "the chunk provider did not answer in time".to_string(),
            SourceError::FloodWait { seconds } => {
                format!("Telegram asked us to wait {}s before reading more", seconds)
            }
            SourceError::Upstream(m) => m.clone(),
            SourceError::Io(m) => m.clone(),
        }
    }

    pub fn retry_after(&self) -> Option<u64> {
        match self {
            SourceError::FloodWait { seconds } => Some(*seconds),
            _ => None,
        }
    }
}

/// Anything that can serve the bytes of one file.
pub trait ByteSource {
    fn total_len(&self) -> u64;
    fn mime(&self) -> &str;
    /// Bytes `start..=end` inclusive. Callers keep `end - start + 1`
    /// bounded (see `MAX_SEAM_WINDOW_BYTES`); implementations need not
    /// enforce the bound, but must return exactly the asked slice.
    fn read_range(&self, start: u64, end: u64) -> Result<Vec<u8>, SourceError>;
}

/// An in-memory source. Tests, and the shape a future RAM cache would use.
pub struct MemorySource {
    data: Vec<u8>,
    mime: String,
}

impl MemorySource {
    pub fn new(data: Vec<u8>, mime: &str) -> Self {
        MemorySource {
            data,
            mime: mime.to_string(),
        }
    }
}

impl ByteSource for MemorySource {
    fn total_len(&self) -> u64 {
        self.data.len() as u64
    }

    fn mime(&self) -> &str {
        &self.mime
    }

    fn read_range(&self, start: u64, end: u64) -> Result<Vec<u8>, SourceError> {
        if start > end || end as usize >= self.data.len() {
            return Err(SourceError::NotFound);
        }
        Ok(self.data[start as usize..=end as usize].to_vec())
    }
}

/// Resolve a requested path against the allowed cache root.
///
/// Rejects absolute paths and `..` lexically, then canonicalises (which
/// also resolves symlinks) and requires the result to still sit under the
/// canonicalised root. A missing file is `NotFound`, not a traversal error
/// — the distinction matters to the caller, and a traversal attempt must
/// never be reported as "your file is gone".
pub fn resolve_local_path(root: &Path, requested: &str) -> Result<PathBuf, SourceError> {
    let req = Path::new(requested);
    if req.is_absolute() {
        return Err(SourceError::Forbidden);
    }
    for component in req.components() {
        match component {
            Component::ParentDir => return Err(SourceError::Forbidden),
            Component::RootDir | Component::Prefix(_) => return Err(SourceError::Forbidden),
            Component::CurDir | Component::Normal(_) => {}
        }
    }
    let root_canon = root
        .canonicalize()
        .map_err(|e| SourceError::Io(format!("cache root is not readable: {}", e)))?;
    let joined = root_canon.join(req);
    let canon = joined
        .canonicalize()
        .map_err(|_| SourceError::NotFound)?;
    if !canon.starts_with(&root_canon) {
        return Err(SourceError::Forbidden);
    }
    Ok(canon)
}

/// A file already on disk under the cache root (source (a)).
pub struct FileSource {
    path: PathBuf,
    len: u64,
    mime: String,
}

impl FileSource {
    /// Open `requested` (a root-relative path) for reading. Validates the
    /// path on EVERY open, so a file swapped for a symlink after
    /// registration still cannot escape the root.
    pub fn open(root: &Path, requested: &str, mime: &str) -> Result<Self, SourceError> {
        let path = resolve_local_path(root, requested)?;
        let len = std::fs::metadata(&path)
            .map_err(|_| SourceError::NotFound)?
            .len();
        Ok(FileSource {
            path,
            len,
            mime: mime.to_string(),
        })
    }

    /// Open an already-validated absolute path (used for a registered local
    /// file whose path was checked at registration). Re-validates against
    /// the root before opening.
    pub fn open_absolute(root: &Path, path: &Path, mime: &str) -> Result<Self, SourceError> {
        let root_canon = root
            .canonicalize()
            .map_err(|e| SourceError::Io(format!("cache root is not readable: {}", e)))?;
        let canon = path
            .canonicalize()
            .map_err(|_| SourceError::NotFound)?;
        if !canon.starts_with(&root_canon) {
            return Err(SourceError::Forbidden);
        }
        let len = std::fs::metadata(&canon)
            .map_err(|_| SourceError::NotFound)?
            .len();
        Ok(FileSource {
            path: canon,
            len,
            mime: mime.to_string(),
        })
    }
}

impl ByteSource for FileSource {
    fn total_len(&self) -> u64 {
        self.len
    }

    fn mime(&self) -> &str {
        &self.mime
    }

    fn read_range(&self, start: u64, end: u64) -> Result<Vec<u8>, SourceError> {
        if start > end || end >= self.len {
            return Err(SourceError::NotFound);
        }
        let mut file = File::open(&self.path).map_err(|e| SourceError::Io(e.to_string()))?;
        file.seek(SeekFrom::Start(start))
            .map_err(|e| SourceError::Io(e.to_string()))?;
        let mut buf = vec![0u8; (end - start + 1) as usize];
        file.read_exact(&mut buf)
            .map_err(|e| SourceError::Io(e.to_string()))?;
        Ok(buf)
    }
}

/// A Telegram file (source (b)): bytes come from JS, one 1 MiB piece per
/// call to the provider function. The provider is injected so the pure
/// core stays testable — in production it is the event + wait bridge in
/// `request_chunk_from_js` below.
pub struct ChunkProviderSource<F>
where
    F: Fn(u64, u64) -> Result<Vec<u8>, SourceError> + Send + Sync,
{
    total: u64,
    mime: String,
    request: F,
}

impl<F> ChunkProviderSource<F>
where
    F: Fn(u64, u64) -> Result<Vec<u8>, SourceError> + Send + Sync,
{
    pub fn new(total: u64, mime: &str, request: F) -> Self {
        ChunkProviderSource {
            total,
            mime: mime.to_string(),
            request,
        }
    }
}

impl<F> ByteSource for ChunkProviderSource<F>
where
    F: Fn(u64, u64) -> Result<Vec<u8>, SourceError> + Send + Sync,
{
    fn total_len(&self) -> u64 {
        self.total
    }

    fn mime(&self) -> &str {
        &self.mime
    }

    fn read_range(&self, start: u64, end: u64) -> Result<Vec<u8>, SourceError> {
        if start > end || end >= self.total {
            return Err(SourceError::NotFound);
        }
        // Split into 1 MiB pieces; fetch up to CHUNK_CONCURRENCY at a
        // time (the reader underneath already parallelises its own RPCs,
        // so more would buy nothing), then assemble in order. The first
        // error wins — a partial assembly is never returned as if whole.
        let mut pieces: Vec<(u64, u64)> = Vec::new();
        let mut at = start;
        while at <= end {
            let piece_end = (at + CHUNK_BYTES - 1).min(end);
            pieces.push((at, piece_end));
            at = piece_end + 1;
        }
        let total_len = (end - start + 1) as usize;
        let results: Vec<std::sync::Mutex<Option<Result<Vec<u8>, SourceError>>>> =
            (0..pieces.len()).map(|_| std::sync::Mutex::new(None)).collect();
        let next = std::sync::Mutex::new(0usize);
        let pieces_ref = &pieces;
        let results_ref = &results;
        let request_ref = &self.request;
        std::thread::scope(|scope| {
            // Borrowed, not moved: every worker shares the one index mutex.
            for _ in 0..CHUNK_CONCURRENCY.min(pieces.len()) {
                scope.spawn(|| loop {
                    let index = {
                        let mut guard = next.lock().unwrap_or_else(|e| e.into_inner());
                        if *guard >= pieces_ref.len() {
                            return;
                        }
                        let i = *guard;
                        *guard += 1;
                        i
                    };
                    let (ps, pe) = pieces_ref[index];
                    let got = request_ref(ps, pe);
                    if let Ok(mut slot) = results_ref[index].lock() {
                        *slot = Some(got);
                    }
                });
            }
        });
        let mut out = Vec::with_capacity(total_len);
        for slot in &results {
            let taken = slot
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take()
                .unwrap_or_else(|| Err(SourceError::Upstream("chunk provider gave no answer".to_string())));
            match taken {
                Ok(bytes) => out.extend_from_slice(&bytes),
                Err(e) => return Err(e),
            }
        }
        if out.len() as u64 != end - start + 1 {
            return Err(SourceError::Upstream(format!(
                "short read from chunk provider: got {} of {} bytes",
                out.len(),
                end - start + 1
            )));
        }
        Ok(out)
    }
}

// ── Serving ──────────────────────────────────────────────────────────────────

/// Percent-encode a filename for `filename*=UTF-8''…` (RFC 5987): ASCII
/// only, so the header value can never contain a byte `http` rejects.
pub fn pct_encode_filename(name: &str) -> String {
    let mut out = String::new();
    for &b in name.as_bytes() {
        let c = b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '!' | '#' | '$' | '&' | '+' | '-' | '.' | '^' | '_' | '`' | '|' | '~') {
            out.push(c);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

/// Percent-decode `%XX` and `+`-free sequences (the name in the URL path
/// was encoded with `encodeURIComponent`, so `+` stays a literal plus).
pub fn pct_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                hex_val(bytes[i + 1]),
                hex_val(bytes[i + 2]),
            ) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Serve one range request from any `ByteSource`.
///
/// `range` is the raw `Range` header value, or `None` when the client sent
/// none. `disposition` is `"inline"` or `"attachment"`. `window` caps the
/// bytes of a single response (`MAX_SEAM_WINDOW_BYTES` in production).
pub fn serve_range_with_window(
    source: &dyn ByteSource,
    range: Option<&str>,
    disposition: &str,
    file_name: &str,
    window: u64,
) -> SeamResponse {
    let total = source.total_len();
    let attachment = disposition == "attachment";
    let mime = if attachment {
        // A download must never be interpreted.
        "application/octet-stream"
    } else {
        source.mime()
    };

    let (start, end, status) = match range {
        None => {
            if total == 0 {
                (0, 0, 200)
            } else if total > window {
                (0, window - 1, 206)
            } else {
                (0, total - 1, 200)
            }
        }
        Some(header) => match parse_range(header, total) {
            RangeOutcome::Valid { start, end } => {
                // Truncate an over-long range to the window; the
                // Content-Range below covers exactly what is returned.
                let end = end.min(start + window - 1);
                (start, end, 206)
            }
            RangeOutcome::Unsatisfiable => {
                // The expose list matters here too: the fetch is
                // cross-origin, so without it JS cannot read Content-Range
                // off the 416 even though Rust sent it.
                let mut headers = vec![
                    (
                        "Content-Range".to_string(),
                        format!("bytes */{}", total),
                    ),
                    ("Content-Length".to_string(), "0".to_string()),
                ];
                headers.extend(expose_headers());
                return SeamResponse {
                    status: 416,
                    headers: with_cors(headers),
                    body: Vec::new(),
                };
            }
            RangeOutcome::Malformed => {
                return error_response(400, "parse", "malformed Range header");
            }
        },
    };

    if total == 0 {
        let headers = with_cors(vec![
            ("Content-Type".to_string(), mime.to_string()),
            ("Content-Length".to_string(), "0".to_string()),
            ("Accept-Ranges".to_string(), "bytes".to_string()),
            (
                "Content-Disposition".to_string(),
                format!(
                    "{}; filename*=UTF-8''{}",
                    if attachment { "attachment" } else { "inline" },
                    pct_encode_filename(file_name)
                ),
            ),
        ]);
        return SeamResponse {
            status: 200,
            headers,
            body: Vec::new(),
        };
    }

    match source.read_range(start, end) {
        Ok(bytes) => {
            let len = bytes.len();
            let mut headers = vec![
                ("Content-Type".to_string(), mime.to_string()),
                ("Content-Length".to_string(), len.to_string()),
                ("Accept-Ranges".to_string(), "bytes".to_string()),
                (
                    "Content-Disposition".to_string(),
                    format!(
                        "{}; filename*=UTF-8''{}",
                        if attachment { "attachment" } else { "inline" },
                        pct_encode_filename(file_name)
                    ),
                ),
            ];
            if status == 206 {
                headers.push((
                    "Content-Range".to_string(),
                    format!("bytes {}-{}/{}", start, end, total),
                ));
            }
            headers.extend(expose_headers());
            SeamResponse {
                status,
                headers: with_cors(headers),
                body: bytes,
            }
        }
        Err(e) => error_response_with_retry(e.status(), e.stage(), &e.message(), e.retry_after()),
    }
}

/// `serve_range_with_window` with the production window.
pub fn serve_range(
    source: &dyn ByteSource,
    range: Option<&str>,
    disposition: &str,
    file_name: &str,
) -> SeamResponse {
    serve_range_with_window(source, range, disposition, file_name, MAX_SEAM_WINDOW_BYTES)
}

// ── Base64 (no new crate — the shell's dep set stays minimal) ───────────────

const B64_ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(B64_ALPHABET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            B64_ALPHABET[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64_ALPHABET[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

fn b64_val(b: u8) -> Option<u32> {
    match b {
        b'A'..=b'Z' => Some((b - b'A') as u32),
        b'a'..=b'z' => Some((b - b'a' + 26) as u32),
        b'0'..=b'9' => Some((b - b'0' + 52) as u32),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let bytes = input.as_bytes();
    if bytes.len() % 4 != 0 {
        return Err("base64 length is not a multiple of 4".to_string());
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        let pad = chunk.iter().filter(|&&b| b == b'=').count();
        if pad > 2 || (pad > 0 && !chunk[4 - pad..].iter().all(|&b| b == b'=')) {
            return Err("bad base64 padding".to_string());
        }
        let mut n: u32 = 0;
        for (i, &b) in chunk.iter().enumerate() {
            if b == b'=' {
                continue;
            }
            let v = b64_val(b).ok_or_else(|| format!("bad base64 character: {}", b as char))?;
            n |= v << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

// ── Tauri wiring ─────────────────────────────────────────────────────────────

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

/// One local file bound to a manifest (registered by JS, source (a)).
#[derive(Debug, Clone)]
pub struct LocalRegistration {
    /// Canonical absolute path, validated against the cache root.
    pub path: PathBuf,
    /// The stream token this binding answers to.
    pub token: String,
    /// Display name (used for Content-Disposition).
    pub file_name: String,
    /// Mime at registration time; the disk length is authoritative.
    pub mime: String,
}

/// One JS chunk answer, after base64 decoding.
#[derive(Debug)]
struct ChunkAnswer {
    data: Option<Vec<u8>>,
    error: Option<String>,
    retry_after_seconds: Option<u64>,
}

/// Shared seam state, managed by Tauri. Fields are private to this module:
/// the commands and the scheme handler are the only accessors, which keeps
/// the pending-request map from ever being observed half-updated.
pub struct RangeSeamState {
    /// The allowed root for local files. Unset until JS calls
    /// `hcloud_range_set_cache_root` — local serving stays off until then.
    cache_root: Mutex<Option<PathBuf>>,
    /// manifest id → local-file binding.
    local_files: Mutex<HashMap<String, LocalRegistration>>,
    /// Chunk requests still waiting for a JS answer.
    pending: Mutex<HashMap<u64, mpsc::Sender<ChunkAnswer>>>,
    next_id: AtomicU64,
    /// Last ramped window served per manifest (finding 6). Only
    /// open-ended requests read or write it; closed ranges are unaffected.
    ramp: Mutex<HashMap<String, RampState>>,
}

impl Default for RangeSeamState {
    fn default() -> Self {
        RangeSeamState {
            cache_root: Mutex::new(None),
            local_files: Mutex::new(HashMap::new()),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            ramp: Mutex::new(HashMap::new()),
        }
    }
}

/// The event payload Rust emits to ask JS for one piece.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkRequestEvent {
    pub request_id: u64,
    pub manifest_id: String,
    pub token: String,
    pub start: u64,
    pub end: u64,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Validate an absolute path against the cache root (registration time).
fn validate_absolute_under_root(root: &Path, path: &Path) -> Result<PathBuf, SourceError> {
    let root_canon = root
        .canonicalize()
        .map_err(|e| SourceError::Io(format!("cache root is not readable: {}", e)))?;
    let canon = path
        .canonicalize()
        .map_err(|_| SourceError::NotFound)?;
    if !canon.starts_with(&root_canon) {
        return Err(SourceError::Forbidden);
    }
    Ok(canon)
}

/// Set the allowed root for local files. The path must exist and be a
/// directory; it is canonicalised once here so later checks compare
/// canonical paths on both sides.
#[tauri::command]
pub fn hcloud_range_set_cache_root(
    state: State<'_, RangeSeamState>,
    path: String,
) -> Result<(), String> {
    let canon = Path::new(&path)
        .canonicalize()
        .map_err(|e| format!("cache root is not readable: {}", e))?;
    if !canon.is_dir() {
        return Err("cache root is not a directory".to_string());
    }
    *lock(&state.cache_root) = Some(canon);
    Ok(())
}

/// Bind one manifest to a file already on disk. The path is validated
/// against the cache root NOW (no traversal, no symlink escape) and
/// re-validated on every serve, so a file swapped after registration
/// still cannot escape.
#[tauri::command]
pub fn hcloud_range_register_local(
    state: State<'_, RangeSeamState>,
    manifest_id: String,
    file_name: String,
    path: String,
    token: String,
    size: u64,
    mime: String,
) -> Result<(), String> {
    let root = lock(&state.cache_root)
        .clone()
        .ok_or_else(|| "cache root is not set — call hcloud_range_set_cache_root first".to_string())?;
    if token.is_empty() {
        return Err("a local binding needs a stream token".to_string());
    }
    let _ = size; // The disk length is authoritative at serve time.
    let canon = validate_absolute_under_root(&root, Path::new(&path))
        .map_err(|e| e.message())?;
    lock(&state.local_files).insert(
        manifest_id,
        LocalRegistration {
            path: canon,
            token,
            file_name,
            mime,
        },
    );
    Ok(())
}

/// Drop a local-file binding (file trashed, or the cache moved).
#[tauri::command]
pub fn hcloud_range_unregister(state: State<'_, RangeSeamState>, manifest_id: String) {
    lock(&state.local_files).remove(&manifest_id);
}

/// JS's answer to one chunk request. The pending entry is consumed here —
/// a late answer for a request Rust already timed out on is dropped, not
/// applied to the next request with the same id (ids are never reused).
#[tauri::command]
pub fn hcloud_range_chunk(
    state: State<'_, RangeSeamState>,
    request_id: u64,
    data: Option<String>,
    error: Option<String>,
    retry_after_seconds: Option<u64>,
) {
    let decoded: Option<Vec<u8>> = match data {
        Some(b64) => match base64_decode(&b64) {
            Ok(bytes) => Some(bytes),
            Err(_) => {
                // A corrupt answer is an upstream failure, not bytes.
                let answer = ChunkAnswer {
                    data: None,
                    error: Some("bad-base64".to_string()),
                    retry_after_seconds: None,
                };
                if let Some(tx) = lock(&state.pending).remove(&request_id) {
                    let _ = tx.send(answer);
                }
                return;
            }
        },
        None => None,
    };
    let answer = ChunkAnswer {
        data: decoded,
        error,
        retry_after_seconds,
    };
    if let Some(tx) = lock(&state.pending).remove(&request_id) {
        let _ = tx.send(answer);
    }
}

/// Serve one explicit byte range over `invoke` — the bridge fallback
/// (Track A, 29 Nov 2026).
///
/// The seam is dead on real WebView2 when the page requests the raw
/// `hcloud-range://` scheme (wry only intercepts the
/// `https://hcloud-range.localhost` workaround URI), and it stays unproven
/// on real Windows until the user tests the fix. So the player must not
/// depend on the seam alone: JS fetches ranges through this command
/// (`fetchRangeViaBridge` in `src/lib/desktopRange.ts`) and assembles a
/// blob URL. It reads from the SAME `ByteSource` the seam uses — a local
/// disk file, or the JS chunk provider for Telegram files — so the two
/// transports cannot disagree about the bytes. One call serves at most
/// `BRIDGE_CHUNK_BYTES` (4 MiB); a bigger ask fails loudly, and a short
/// read is an error, never a prefix returned as if it were the range.
///
/// Needs adding to `generate_handler!` in `main.rs` (one line) — see the
/// module docs. No new capability is needed: invoke is `core:default`.
#[tauri::command]
pub fn hcloud_range_stream(
    app: AppHandle,
    state: State<'_, RangeSeamState>,
    manifest_id: String,
    token: String,
    size: u64,
    mime: String,
    start: u64,
    end: u64,
) -> Result<String, String> {
    let parsed = StreamRequest {
        manifest_id,
        size,
        file_name: String::new(),
        token,
        disposition: "inline".to_string(),
        mime: safe_mime(&mime).to_string(),
    };
    if parsed.token.is_empty() {
        return Err(
            "this stream link carries no token — reopen the file to get a fresh link".to_string(),
        );
    }
    let seam: &RangeSeamState = &state;
    let source = build_source(&app, seam, &parsed)
        .map_err(|e| e.message())
        .map(|(source, _)| source)?;
    let bytes = stream_range_bytes(&*source, start, end, BRIDGE_CHUNK_BYTES)
        .map_err(|e| e.message())?;
    Ok(base64_encode(&bytes))
}

fn chunk_answer_to_result(ans: ChunkAnswer) -> Result<Vec<u8>, SourceError> {
    if let Some(err) = ans.error.as_deref() {
        return Err(match err {
            "flood_wait" => SourceError::FloodWait {
                seconds: ans.retry_after_seconds.unwrap_or(0),
            },
            "unauthorized" => SourceError::Forbidden,
            other => SourceError::Upstream(format!("chunk provider failed: {}", other)),
        });
    }
    match ans.data {
        Some(bytes) => Ok(bytes),
        None => Err(SourceError::Upstream(
            "chunk provider answered with neither data nor error".to_string(),
        )),
    }
}

/// One parsed seam URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamRequest {
    pub manifest_id: String,
    pub size: u64,
    pub file_name: String,
    pub token: String,
    pub disposition: String,
    pub mime: String,
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == key {
            return Some(pct_decode(v));
        }
    }
    None
}

/// Parse `hcloud-range://localhost/stream/<id>/<size>/<name>?d=…&t=…&mime=…`.
/// The mime is sanitised to a token-safe value: a crafted URL must not be
/// able to smuggle a newline (or anything else) into a response header.
pub fn parse_stream_uri(uri: &str) -> Result<StreamRequest, SourceError> {
    let after_scheme = uri
        .split_once("://")
        .map(|(_, rest)| rest)
        .ok_or_else(|| SourceError::Upstream("seam URL has no scheme".to_string()))?;
    let path_and_query = after_scheme
        .split_once('/')
        .map(|(_, rest)| format!("/{}", rest))
        .ok_or_else(|| SourceError::Upstream("seam URL has no path".to_string()))?;
    let (path, query) = match path_and_query.split_once('?') {
        Some((p, q)) => (p, q),
        None => (path_and_query.as_str(), ""),
    };
    let segments: Vec<&str> = path.split('/').collect();
    if segments.len() != 5 || segments[0] != "" || segments[1] != "stream" {
        return Err(SourceError::Upstream(format!(
            "unrecognised seam path {}",
            path
        )));
    }
    let manifest_id = segments[2];
    if manifest_id.is_empty() {
        return Err(SourceError::Upstream(
            "seam path carries no manifest id".to_string(),
        ));
    }
    let size: u64 = segments[3]
        .parse()
        .map_err(|_| SourceError::Upstream("seam path carries no numeric size".to_string()))?;
    let file_name = pct_decode(segments[4]);
    if file_name.is_empty() {
        return Err(SourceError::Upstream(
            "seam path carries no file name".to_string(),
        ));
    }
    let token = query_param(query, "t").unwrap_or_default();
    let disposition = query_param(query, "d").unwrap_or_else(|| "inline".to_string());
    let disposition = if disposition == "attachment" {
        "attachment".to_string()
    } else {
        "inline".to_string()
    };
    let mime = query_param(query, "mime").unwrap_or_else(|| "application/octet-stream".to_string());
    Ok(StreamRequest {
        manifest_id: manifest_id.to_string(),
        size,
        file_name,
        token,
        disposition,
        mime: safe_mime(&mime).to_string(),
    })
}

/// A mime is safe for a header only if it is `type/subtype` over token
/// characters. Anything else falls back to octet-stream — never a
/// truncated or quoted value, which would still be attacker-influenced.
fn safe_mime(mime: &str) -> &str {
    fn token_ok(s: &str) -> bool {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '!' | '#' | '$' | '&' | '^' | '_' | '.' | '+' | '-' | '~'))
    }
    match mime.split_once('/') {
        Some((a, b)) if token_ok(a) && token_ok(b) => mime,
        _ => "application/octet-stream",
    }
}

/// Ask JS for one 1 MiB piece, waiting at most `CHUNK_TIMEOUT_MS`.
fn request_chunk_from_js<R: tauri::Runtime>(
    app: &AppHandle<R>,
    seam: &RangeSeamState,
    manifest_id: &str,
    token: &str,
    start: u64,
    end: u64,
) -> Result<Vec<u8>, SourceError> {
    let id = seam.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel::<ChunkAnswer>();
    lock(&seam.pending).insert(id, tx);
    let event = ChunkRequestEvent {
        request_id: id,
        manifest_id: manifest_id.to_string(),
        token: token.to_string(),
        start,
        end,
    };
    if let Err(e) = app.emit(CHUNK_REQUEST_EVENT, event) {
        lock(&seam.pending).remove(&id);
        return Err(SourceError::Upstream(format!(
            "could not ask JS for bytes: {}",
            e
        )));
    }
    let answer = rx.recv_timeout(Duration::from_millis(CHUNK_TIMEOUT_MS));
    lock(&seam.pending).remove(&id);
    match answer {
        Ok(ans) => chunk_answer_to_result(ans),
        Err(mpsc::RecvTimeoutError::Timeout) => Err(SourceError::Timeout),
        Err(mpsc::RecvTimeoutError::Disconnected) => Err(SourceError::Upstream(
            "chunk channel closed before JS answered".to_string(),
        )),
    }
}

/// Which side of the seam a byte source reads from. The handler needs it
/// for the window decision: a local-disk read costs no JS round trips, so
/// an open-ended local request keeps the full window instead of ramping.
enum SourceKind {
    LocalDisk,
    TelegramBridge,
}

/// Build the `ByteSource` for one parsed seam request — the ONE source
/// construction both transports share.
///
/// * Source (a): a locally registered file. The token must match the one
///   given at registration; the disk file's length and mime win over the URL.
/// * Source (b): Telegram via JS. The size and mime come from the URL; the
///   token is validated by JS before any byte is read.
fn build_source<'a, R: tauri::Runtime>(
    app: &'a AppHandle<R>,
    seam: &'a RangeSeamState,
    parsed: &StreamRequest,
) -> Result<(Box<dyn ByteSource + 'a>, SourceKind), SourceError> {
    if let Some(reg) = lock(&seam.local_files).get(&parsed.manifest_id).cloned() {
        if reg.token != parsed.token {
            return Err(SourceError::Forbidden);
        }
        let Some(root) = lock(&seam.cache_root).clone() else {
            return Err(SourceError::Io(
                "the local cache root is not set".to_string(),
            ));
        };
        let source = FileSource::open_absolute(&root, &reg.path, &reg.mime)?;
        return Ok((Box::new(source), SourceKind::LocalDisk));
    }

    let manifest_id = parsed.manifest_id.clone();
    let token = parsed.token.clone();
    let app_clone = app.clone();
    let manifest_id_for_provider = manifest_id.clone();
    let provider = move |start: u64, end: u64| {
        request_chunk_from_js(&app_clone, seam, &manifest_id_for_provider, &token, start, end)
    };
    let source = ChunkProviderSource::new(parsed.size, &parsed.mime, provider);
    Ok((Box::new(source), SourceKind::TelegramBridge))
}

/// Read one explicit byte range from any `ByteSource` — the pure core of
/// the `hcloud_range_stream` invoke command. The cap is checked before the
/// bounds (a range that is both too large and out of bounds is a caller
/// bug about size, not about the file); a short read from the source is a
/// failure, never a prefix returned as if it were the range.
pub fn stream_range_bytes(
    source: &dyn ByteSource,
    start: u64,
    end: u64,
    max_chunk: u64,
) -> Result<Vec<u8>, SourceError> {
    if start > end {
        return Err(SourceError::NotFound);
    }
    if end - start + 1 > max_chunk {
        return Err(SourceError::Upstream(format!(
            "bridge range {}-{} is too large for one call (max {} bytes) — split it",
            start, end, max_chunk
        )));
    }
    if end >= source.total_len() {
        return Err(SourceError::NotFound);
    }
    let bytes = source.read_range(start, end)?;
    if bytes.len() as u64 != end - start + 1 {
        return Err(SourceError::Upstream(format!(
            "short read from chunk provider: got {} of {} bytes",
            bytes.len(),
            end - start + 1
        )));
    }
    Ok(bytes)
}

/// Answer one seam request. Pure apart from the state lookups and the JS
/// round trip for Telegram files — the Range math itself is `serve_range`.
fn handle_seam_request<R: tauri::Runtime>(
    app: &AppHandle<R>,
    request: tauri::http::Request<Vec<u8>>,
) -> SeamResponse {
    if request.method() == tauri::http::Method::OPTIONS {
        return options_response();
    }
    if request.method() != tauri::http::Method::GET {
        return error_response(405, "method", "the range seam only serves GET");
    }
    let uri = request.uri().to_string();
    let parsed = match parse_stream_uri(&uri) {
        Ok(p) => p,
        Err(e) => return error_response(400, "parse", &e.message()),
    };
    if parsed.token.is_empty() {
        return error_response(
            401,
            "auth",
            "this stream link carries no token — reopen the file to get a fresh link",
        );
    }
    let range = request
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let state = app.state::<RangeSeamState>();
    let seam: &RangeSeamState = &state;
    let manifest_id = parsed.manifest_id.clone();

    // The byte source (one construction for both transports — see
    // `build_source`). A failure here is a proper error response, never a
    // panic, a hang, or an empty 200: the token, the cache root and the
    // disk read each map to a status + stage the player can report.
    let (source, kind) = match build_source(app, seam, &parsed) {
        Ok(s) => s,
        Err(e) => {
            return error_response_with_retry(e.status(), e.stage(), &e.message(), e.retry_after())
        }
    };
    let source = &*source;

    // Finding 6: an open-ended request ramps (1 MiB first, doubling to an
    // 8 MiB ceiling, keyed per manifest) instead of expanding to the full
    // 32 MiB window. A closed range keeps the 32 MiB window — the player
    // named an exact extent. Local-disk files also keep the full window: a
    // disk read costs no JS round trips. (Telegram files ramp; the file
    // name for Content-Disposition comes from the URL for them, from the
    // registration for local files.)
    let file_name = match kind {
        SourceKind::LocalDisk => lock(&seam.local_files)
            .get(&parsed.manifest_id)
            .map(|reg| reg.file_name.clone())
            .unwrap_or_else(|| parsed.file_name.clone()),
        SourceKind::TelegramBridge => parsed.file_name.clone(),
    };
    let window = if matches!(kind, SourceKind::LocalDisk) {
        MAX_SEAM_WINDOW_BYTES
    } else if is_open_ended_range(range.as_deref()) {
        let start = range
            .as_deref()
            .and_then(|h| h.strip_prefix("bytes="))
            .and_then(|rest| rest.split_once('-').map(|(a, _)| a))
            .and_then(|a| a.parse::<u64>().ok())
            .unwrap_or(0);
        let previous = lock(&seam.ramp).get(&manifest_id).copied();
        let window = next_ramp_window(previous, start);
        let end = start.saturating_add(window - 1).min(parsed.size.saturating_sub(1));
        lock(&seam.ramp).insert(manifest_id.clone(), RampState { start, end, window });
        window
    } else {
        MAX_SEAM_WINDOW_BYTES
    };
    serve_range_with_window(
        source,
        range.as_deref(),
        &parsed.disposition,
        &file_name,
        window,
    )
}

/// Convert a pure `SeamResponse` into the `http::Response` the WebView gets.
fn to_http_response(resp: SeamResponse) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder().status(resp.status);
    for (name, value) in &resp.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    builder.body(resp.body).unwrap_or_else(|_| {
        tauri::http::Response::builder()
            .status(500)
            .body(Vec::new())
            .unwrap()
    })
}

/// Mount the seam on a `tauri::Builder`: managed state + the async
/// `hcloud-range` custom-scheme protocol.
///
/// The handler runs on a spawned thread per request (the async protocol
/// must not block the WebView thread while it waits on JS), and answers
/// through the responder. The five `hcloud_range_*` commands still need
/// adding to `generate_handler!` in `main.rs` — see the module docs.
pub fn register_range_scheme<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
) -> tauri::Builder<R> {
    builder
        .manage(RangeSeamState::default())
        .register_asynchronous_uri_scheme_protocol(
            RANGE_SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                std::thread::spawn(move || {
                    let response = handle_seam_request(&app, request);
                    responder.respond(to_http_response(response));
                });
            },
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_bytes(n: usize) -> Vec<u8> {
        (0..n).map(|i| (i % 256) as u8).collect()
    }

    fn has_cors(resp: &SeamResponse) -> bool {
        resp.header("access-control-allow-origin") == Some("*")
    }

    // ── parse_range ──────────────────────────────────────────────────────────

    #[test]
    fn parse_closed_range() {
        assert_eq!(
            parse_range("bytes=100-199", 1024),
            RangeOutcome::Valid {
                start: 100,
                end: 199
            }
        );
    }

    #[test]
    fn parse_open_ended_range() {
        assert_eq!(
            parse_range("bytes=900-", 1024),
            RangeOutcome::Valid {
                start: 900,
                end: 1023
            }
        );
    }

    #[test]
    fn parse_suffix_range() {
        assert_eq!(
            parse_range("bytes=-100", 1024),
            RangeOutcome::Valid {
                start: 924,
                end: 1023
            }
        );
    }

    #[test]
    fn parse_suffix_larger_than_total_clamps_to_start() {
        assert_eq!(
            parse_range("bytes=-9999", 100),
            RangeOutcome::Valid { start: 0, end: 99 }
        );
    }

    #[test]
    fn parse_end_beyond_total_clamps() {
        assert_eq!(
            parse_range("bytes=900-9999", 1024),
            RangeOutcome::Valid {
                start: 900,
                end: 1023
            }
        );
    }

    #[test]
    fn parse_start_at_total_is_unsatisfiable() {
        assert_eq!(parse_range("bytes=1024-", 1024), RangeOutcome::Unsatisfiable);
        assert_eq!(
            parse_range("bytes=2000-3000", 1024),
            RangeOutcome::Unsatisfiable
        );
    }

    #[test]
    fn parse_reversed_range_is_unsatisfiable() {
        assert_eq!(parse_range("bytes=200-100", 1024), RangeOutcome::Unsatisfiable);
    }

    #[test]
    fn parse_zero_suffix_is_unsatisfiable() {
        assert_eq!(parse_range("bytes=-0", 1024), RangeOutcome::Unsatisfiable);
    }

    #[test]
    fn parse_empty_total_is_unsatisfiable_for_any_range() {
        assert_eq!(parse_range("bytes=0-0", 0), RangeOutcome::Unsatisfiable);
        assert_eq!(parse_range("bytes=-1", 0), RangeOutcome::Unsatisfiable);
    }

    #[test]
    fn parse_malformed_forms() {
        for bad in [
            "bytes",
            "bytes=",
            "bytes=-",
            "bytes=5",
            "bytes=a-b",
            "bytes=0-b",
            "bytes=0-1,2-3",
            "items=0-1",
            "bytes= 0-1",
            "bytes=0 -1",
            "",
        ] {
            assert_eq!(parse_range(bad, 1024), RangeOutcome::Malformed, "input: {:?}", bad);
        }
    }

    // ── serve_range ──────────────────────────────────────────────────────────

    #[test]
    fn serve_full_file_without_range() {
        let src = MemorySource::new(test_bytes(1000), "video/mp4");
        let resp = serve_range(&src, None, "inline", "clip.mp4");
        assert_eq!(resp.status, 200);
        assert_eq!(resp.body.len(), 1000);
        assert_eq!(resp.body, test_bytes(1000));
        assert_eq!(resp.header("content-type"), Some("video/mp4"));
        assert_eq!(resp.header("content-length"), Some("1000"));
        assert_eq!(resp.header("accept-ranges"), Some("bytes"));
        assert!(resp.header("content-range").is_none());
        assert!(has_cors(&resp));
        assert!(resp
            .header("access-control-expose-headers")
            .unwrap_or("")
            .contains("Content-Range"));
    }

    #[test]
    fn serve_partial_range_is_byte_exact() {
        let src = MemorySource::new(test_bytes(1024), "video/mp4");
        let resp = serve_range(&src, Some("bytes=100-199"), "inline", "clip.mp4");
        assert_eq!(resp.status, 206);
        assert_eq!(resp.body.len(), 100);
        assert_eq!(resp.body, test_bytes(200)[100..200].to_vec());
        assert_eq!(
            resp.header("content-range"),
            Some("bytes 100-199/1024")
        );
        assert_eq!(resp.header("content-length"), Some("100"));
        assert!(has_cors(&resp));
    }

    #[test]
    fn serve_suffix_and_open_ended_ranges() {
        let src = MemorySource::new(test_bytes(1024), "video/mp4");
        let suffix = serve_range(&src, Some("bytes=-10"), "inline", "clip.mp4");
        assert_eq!(suffix.status, 206);
        assert_eq!(suffix.header("content-range"), Some("bytes 1014-1023/1024"));
        let open = serve_range(&src, Some("bytes=1000-"), "inline", "clip.mp4");
        assert_eq!(open.status, 206);
        assert_eq!(open.header("content-range"), Some("bytes 1000-1023/1024"));
    }

    #[test]
    fn serve_out_of_range_is_416_with_total() {
        let src = MemorySource::new(test_bytes(1024), "video/mp4");
        let resp = serve_range(&src, Some("bytes=2000-3000"), "inline", "clip.mp4");
        assert_eq!(resp.status, 416);
        assert_eq!(resp.header("content-range"), Some("bytes */1024"));
        assert!(resp.body.is_empty());
        assert!(has_cors(&resp));
        // The fetch is cross-origin: without the expose list JS cannot
        // read Content-Range off the 416 even though Rust sent it. This
        // was a real E2E failure (Linux WebView run) before the header
        // was added here.
        assert!(resp
            .header("access-control-expose-headers")
            .unwrap_or("")
            .contains("Content-Range"));
    }

    #[test]
    fn serve_malformed_range_is_400_with_cors() {
        let src = MemorySource::new(test_bytes(1024), "video/mp4");
        let resp = serve_range(&src, Some("nonsense"), "inline", "clip.mp4");
        assert_eq!(resp.status, 400);
        assert!(has_cors(&resp));
        assert_eq!(resp.header("x-hcloud-stage"), Some("parse"));
    }

    #[test]
    fn serve_attachment_forces_octet_stream() {
        let src = MemorySource::new(test_bytes(100), "text/html");
        let resp = serve_range(&src, None, "attachment", "page.html");
        assert_eq!(resp.header("content-type"), Some("application/octet-stream"));
        assert!(resp
            .header("content-disposition")
            .unwrap_or("")
            .starts_with("attachment;"));
    }

    #[test]
    fn serve_empty_file() {
        let src = MemorySource::new(Vec::new(), "video/mp4");
        let full = serve_range(&src, None, "inline", "empty.mp4");
        assert_eq!(full.status, 200);
        assert_eq!(full.header("content-length"), Some("0"));
        let ranged = serve_range(&src, Some("bytes=0-0"), "inline", "empty.mp4");
        assert_eq!(ranged.status, 416);
        assert_eq!(ranged.header("content-range"), Some("bytes */0"));
    }

    #[test]
    fn ramp_window_starts_at_1mib_then_doubles_to_8mib() {
        // Recheck 29 Nov 2026 (finding 6): an open-ended first request must
        // NOT expand to the full 32 MiB window — the first byte would wait
        // for all 32 pieces. Mirror the web ramp (FIRST_WINDOW 1 MiB,
        // OPEN_ENDED_WINDOW 8 MiB ceiling, keyed per manifest).
        assert_eq!(next_ramp_window(None, 0), FIRST_RAMP_WINDOW_BYTES);
        let prev = RampState { start: 0, end: FIRST_RAMP_WINDOW_BYTES - 1, window: FIRST_RAMP_WINDOW_BYTES };
        assert_eq!(next_ramp_window(Some(prev), FIRST_RAMP_WINDOW_BYTES), 2 * FIRST_RAMP_WINDOW_BYTES);
        let prev = RampState { start: 0, end: 8 * 1024 * 1024 - 1, window: 8 * 1024 * 1024 };
        assert_eq!(next_ramp_window(Some(prev), 8 * 1024 * 1024), MAX_RAMP_WINDOW_BYTES);
        // A diverged offset restarts at the first window.
        assert_eq!(next_ramp_window(Some(prev), 100 * 1024 * 1024), FIRST_RAMP_WINDOW_BYTES);
        assert_eq!(FIRST_RAMP_WINDOW_BYTES, 1024 * 1024);
        assert_eq!(MAX_RAMP_WINDOW_BYTES, 8 * 1024 * 1024);
    }

    #[test]
    fn open_ended_detection_matches_the_ramp_contract() {
        assert!(is_open_ended_range(None));
        assert!(is_open_ended_range(Some("bytes=0-")));
        assert!(is_open_ended_range(Some("bytes=1048576-")));
        assert!(!is_open_ended_range(Some("bytes=0-99")));
        assert!(!is_open_ended_range(Some("bytes=-100")));
        assert!(!is_open_ended_range(Some("nonsense")));
    }

    #[test]
    fn serve_truncates_to_the_window_with_honest_content_range() {
        let src = MemorySource::new(test_bytes(1000), "video/mp4");
        // A 10-byte window: the player asked for 500 bytes and gets the
        // first 10, with a Content-Range covering exactly those 10.
        let resp = serve_range_with_window(&src, Some("bytes=0-499"), "inline", "clip.mp4", 10);
        assert_eq!(resp.status, 206);
        assert_eq!(resp.body.len(), 10);
        assert_eq!(resp.header("content-range"), Some("bytes 0-9/1000"));
        assert_eq!(resp.header("content-length"), Some("10"));
        // No Range on an over-window file becomes a truncated 206, never a
        // 200 whose Content-Length lies about the body.
        let no_range = serve_range_with_window(&src, None, "inline", "clip.mp4", 10);
        assert_eq!(no_range.status, 206);
        assert_eq!(no_range.body.len(), 10);
        assert_eq!(no_range.header("content-range"), Some("bytes 0-9/1000"));
    }

    #[test]
    fn options_preflight_answers_cors() {
        let resp = options_response();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.header("access-control-allow-origin"), Some("*"));
        assert!(resp
            .header("access-control-allow-methods")
            .unwrap_or("")
            .contains("GET"));
        assert!(resp
            .header("access-control-allow-headers")
            .unwrap_or("")
            .contains("Range"));
    }

    #[test]
    fn error_responses_carry_cors_stage_and_retry_after() {
        let resp = error_response_with_retry(503, "flood-wait", "wait", Some(42));
        assert_eq!(resp.status, 503);
        assert!(has_cors(&resp));
        assert_eq!(resp.header("x-hcloud-stage"), Some("flood-wait"));
        assert_eq!(resp.header("retry-after"), Some("42"));
        let plain = error_response(404, "not-found", "gone");
        assert_eq!(plain.header("retry-after"), None);
    }

    // ── path traversal ───────────────────────────────────────────────────────

    fn temp_root() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "hcloud-range-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(dir.join("cache").join("sub")).unwrap();
        std::fs::write(dir.join("cache").join("sub").join("file.bin"), test_bytes(256)).unwrap();
        std::fs::write(dir.join("outside.txt"), b"secret").unwrap();
        dir.join("cache")
    }

    #[test]
    fn local_path_allows_inside_and_rejects_traversal() {
        let root = temp_root();
        let ok = resolve_local_path(&root, "sub/file.bin").unwrap();
        assert!(ok.ends_with("sub/file.bin"));
        for bad in ["../outside.txt", "sub/../../outside.txt", "/etc/passwd", "sub/../..//outside.txt"] {
            let err = resolve_local_path(&root, bad).unwrap_err();
            assert_eq!(err, SourceError::Forbidden, "input: {:?}", bad);
        }
        let missing = resolve_local_path(&root, "sub/nope.bin").unwrap_err();
        assert_eq!(missing, SourceError::NotFound);
    }

    #[test]
    #[cfg(unix)]
    fn local_path_rejects_symlink_escape() {
        let root = temp_root();
        std::os::unix::fs::symlink(root.parent().unwrap().join("outside.txt"), root.join("escape.bin"))
            .unwrap();
        let err = resolve_local_path(&root, "escape.bin").unwrap_err();
        assert_eq!(err, SourceError::Forbidden);
    }

    #[test]
    fn file_source_serves_real_disk_bytes() {
        let root = temp_root();
        let src = FileSource::open(&root, "sub/file.bin", "application/octet-stream").unwrap();
        assert_eq!(src.total_len(), 256);
        let resp = serve_range(&src, Some("bytes=250-255"), "inline", "file.bin");
        assert_eq!(resp.status, 206);
        assert_eq!(resp.body, test_bytes(256)[250..256].to_vec());
    }

    // ── chunk provider ───────────────────────────────────────────────────────

    #[test]
    fn chunk_provider_assembles_pieces_in_order() {
        let total = 2 * CHUNK_BYTES as usize + 100;
        let data = test_bytes(total);
        let data_ref = &data;
        let src = ChunkProviderSource::new(total as u64, "video/mp4", move |start, end| {
            Ok(data_ref[start as usize..=end as usize].to_vec())
        });
        let got = src.read_range(0, total as u64 - 1).unwrap();
        assert_eq!(got, data);
    }

    #[test]
    fn chunk_provider_splits_on_1mib_boundaries() {
        let calls = Mutex::new(Vec::new());
        let src = ChunkProviderSource::new(2 * CHUNK_BYTES + 10, "video/mp4", |start, end| {
            calls
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push((start, end));
            Ok(vec![0u8; (end - start + 1) as usize])
        });
        let _ = src.read_range(0, 2 * CHUNK_BYTES + 9).unwrap();
        let mut got = calls.lock().unwrap_or_else(|e| e.into_inner()).clone();
        got.sort();
        assert_eq!(
            got,
            vec![
                (0, CHUNK_BYTES - 1),
                (CHUNK_BYTES, 2 * CHUNK_BYTES - 1),
                (2 * CHUNK_BYTES, 2 * CHUNK_BYTES + 9),
            ]
        );
    }

    #[test]
    fn chunk_provider_first_error_wins() {
        let src = ChunkProviderSource::new(3 * CHUNK_BYTES, "video/mp4", |start, _end| {
            if start == 0 {
                Err(SourceError::FloodWait { seconds: 30 })
            } else {
                Ok(vec![0u8; CHUNK_BYTES as usize])
            }
        });
        let err = src.read_range(0, 3 * CHUNK_BYTES - 1).unwrap_err();
        assert_eq!(err, SourceError::FloodWait { seconds: 30 });
        assert_eq!(err.status(), 503);
        assert_eq!(err.retry_after(), Some(30));
    }

    #[test]
    fn chunk_provider_timeout_surfaces_as_504() {
        let src = ChunkProviderSource::new(100, "video/mp4", |_, _| Err(SourceError::Timeout));
        let resp = serve_range(&src, Some("bytes=0-99"), "inline", "clip.mp4");
        assert_eq!(resp.status, 504);
        assert_eq!(resp.header("x-hcloud-stage"), Some("chunk-timeout"));
        assert!(has_cors(&resp));
    }

    #[test]
    fn chunk_answer_mapping() {
        assert_eq!(
            chunk_answer_to_result(ChunkAnswer {
                data: Some(vec![1, 2, 3]),
                error: None,
                retry_after_seconds: None,
            })
            .unwrap(),
            vec![1, 2, 3]
        );
        assert_eq!(
            chunk_answer_to_result(ChunkAnswer {
                data: None,
                error: Some("flood_wait".to_string()),
                retry_after_seconds: Some(42),
            })
            .unwrap_err(),
            SourceError::FloodWait { seconds: 42 }
        );
        assert_eq!(
            chunk_answer_to_result(ChunkAnswer {
                data: None,
                error: Some("unauthorized".to_string()),
                retry_after_seconds: None,
            })
            .unwrap_err(),
            SourceError::Forbidden
        );
        assert_eq!(
            chunk_answer_to_result(ChunkAnswer {
                data: None,
                error: Some("read-failed".to_string()),
                retry_after_seconds: None,
            })
            .unwrap_err()
            .status(),
            502
        );
        assert!(chunk_answer_to_result(ChunkAnswer {
            data: None,
            error: None,
            retry_after_seconds: None,
        })
        .is_err());
    }

    // ── URL parsing ──────────────────────────────────────────────────────────

    #[test]
    fn parse_stream_uri_valid() {
        let req = parse_stream_uri(
            "hcloud-range://localhost/stream/mf-clip/123456/clip.mp4?d=inline&t=tok123&mime=video%2Fmp4",
        )
        .unwrap();
        assert_eq!(
            req,
            StreamRequest {
                manifest_id: "mf-clip".to_string(),
                size: 123456,
                file_name: "clip.mp4".to_string(),
                token: "tok123".to_string(),
                disposition: "inline".to_string(),
                mime: "video/mp4".to_string(),
            }
        );
    }

    #[test]
    fn parse_stream_uri_defaults_and_attachment() {
        let req = parse_stream_uri(
            "hcloud-range://localhost/stream/mf-x/10/a%20b.mp4?d=attachment&t=tok",
        )
        .unwrap();
        assert_eq!(req.disposition, "attachment");
        assert_eq!(req.file_name, "a b.mp4");
        assert_eq!(req.mime, "application/octet-stream");
    }

    #[test]
    fn parse_stream_uri_rejects_bad_shapes() {
        for bad in [
            "hcloud-range://localhost/other/mf/10/a.mp4?t=x",
            "hcloud-range://localhost/stream/mf/notanumber/a.mp4?t=x",
            "hcloud-range://localhost/stream//10/a.mp4?t=x",
            "hcloud-range://localhost/stream/mf/10/?t=x",
            "not-a-url",
        ] {
            assert!(parse_stream_uri(bad).is_err(), "input: {:?}", bad);
        }
    }

    #[test]
    fn parse_stream_uri_sanitises_hostile_mime() {
        let req = parse_stream_uri(
            "hcloud-range://localhost/stream/mf/10/a.mp4?t=x&mime=text%2Fhtml%0D%0AX-Injected%3A+1",
        )
        .unwrap();
        assert_eq!(req.mime, "application/octet-stream");
    }

    // ── base64 + filename coding ─────────────────────────────────────────────

    #[test]
    fn base64_vectors_and_round_trip() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_encode(b"Hello, World!"), "SGVsbG8sIFdvcmxkIQ==");
        assert_eq!(base64_decode("TWFu").unwrap(), b"Man");
        assert_eq!(base64_decode("SGVsbG8sIFdvcmxkIQ==").unwrap(), b"Hello, World!");
        assert_eq!(base64_decode("").unwrap(), b"");
        let data = test_bytes(10_000);
        assert_eq!(base64_decode(&base64_encode(&data)).unwrap(), data);
        assert!(base64_decode("!!!").is_err());
        assert!(base64_decode("TWF").is_err());
    }

    #[test]
    fn filename_pct_round_trip_is_ascii_only() {
        let name = "my file (1) — ünïcode.mp4";
        let encoded = pct_encode_filename(name);
        assert!(encoded.is_ascii());
        assert_eq!(pct_decode(&encoded), name);
        assert_eq!(pct_decode("a%20b.mp4"), "a b.mp4");
    }

    #[test]
    fn source_error_statuses() {
        assert_eq!(SourceError::NotFound.status(), 404);
        assert_eq!(SourceError::Forbidden.status(), 401);
        assert_eq!(SourceError::Timeout.status(), 504);
        assert_eq!(SourceError::FloodWait { seconds: 5 }.status(), 503);
        assert_eq!(
            SourceError::Upstream("x".to_string()).status(),
            502
        );
        assert_eq!(SourceError::Io("x".to_string()).status(), 500);
    }

    // ── invoke bridge fallback (`hcloud_range_stream`) ───────────────────────
    //
    // The seam is dead on real WebView2 (Windows): wry only intercepts
    // `https://hcloud-range.localhost/*`, never the raw `hcloud-range://`
    // scheme. Until the JS side switches to the workaround URI, and as a
    // permanent fallback when the seam cannot serve, the player fetches
    // byte ranges through this invoke command instead. These tests pin the
    // pure core the command is built on: exact slices, bound checks, and
    // the per-call cap — a short or over-long answer must fail loudly,
    // never return a prefix as if it were the range.

    #[test]
    fn bridge_range_returns_exact_slice() {
        let src = MemorySource::new(test_bytes(1000), "video/mp4");
        assert_eq!(
            stream_range_bytes(&src, 100, 199, BRIDGE_CHUNK_BYTES).unwrap(),
            test_bytes(200)[100..200].to_vec()
        );
        assert_eq!(
            stream_range_bytes(&src, 0, 0, BRIDGE_CHUNK_BYTES).unwrap(),
            vec![0u8]
        );
    }

    #[test]
    fn bridge_range_rejects_out_of_bounds() {
        let src = MemorySource::new(test_bytes(100), "video/mp4");
        // End at the total: there is no byte 100 in a 100-byte file.
        assert_eq!(
            stream_range_bytes(&src, 90, 100, BRIDGE_CHUNK_BYTES).unwrap_err(),
            SourceError::NotFound
        );
        // Reversed.
        assert_eq!(
            stream_range_bytes(&src, 50, 49, BRIDGE_CHUNK_BYTES).unwrap_err(),
            SourceError::NotFound
        );
        // Start past the end.
        assert_eq!(
            stream_range_bytes(&src, 100, 100, BRIDGE_CHUNK_BYTES).unwrap_err(),
            SourceError::NotFound
        );
    }

    #[test]
    fn bridge_range_rejects_over_cap_call() {
        // One invoke call serves at most BRIDGE_CHUNK_BYTES (4 MiB): a
        // bigger ask must fail before any byte is read, so the caller
        // splits it instead of getting a silently short answer.
        let src = MemorySource::new(test_bytes(100), "video/mp4");
        let err = stream_range_bytes(&src, 0, BRIDGE_CHUNK_BYTES, 1024).unwrap_err();
        assert_eq!(err.status(), 502);
        assert!(err.message().contains("too large"));
        assert_eq!(BRIDGE_CHUNK_BYTES, 4 * 1024 * 1024);
    }
}
