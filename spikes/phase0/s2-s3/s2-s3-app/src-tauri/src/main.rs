//! HCloud Phase 0 spike — S2 (Service Worker) + S3 (mtcute-in-Tauri).
//!
//! Rust side: Tauri commands + a native Range seam.
//!
//! * `hcloud-range://localhost/test.bin` — custom URI scheme serving a
//!   deterministic 1 MiB buffer (byte[i] = i % 256) with real HTTP Range
//!   semantics: `206 Partial Content` + `Content-Range`, `416` for an
//!   unsatisfiable range, `200` with no Range header. This is the
//!   design-default streaming seam from RESEARCH §2.2 / PLAN D4, proven
//!   here independently of any Service Worker.
//! * `rust_ping` / `js_pong` / `pong_status` — the Rust -> JS -> Rust
//!   round-trip (S3): Rust emits an event, the JS layer answers by
//!   invoking a command, Rust records the pong.
//! * `report_js_result` — every JS check is appended as one JSON line to
//!   the results file (env `S2S3_RESULTS_FILE`, default
//!   `./s2s3-results.jsonl` in the process working directory) and echoed
//!   to stdout, so a headless run leaves a complete transcript.
//! * `tests_done` — exits the process, but ONLY when `S2S3_AUTOQUIT=1`
//!   (headless runs). Interactive Windows runs never auto-quit.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, State};

/// Set by `tests_done`; the watchdog exits(3) if the suite never finishes.
static DONE: AtomicBool = AtomicBool::new(false);

/// Deterministic 1 MiB seam buffer: byte[i] = i % 256.
fn seam_buffer() -> &'static Vec<u8> {
    static BUF: OnceLock<Vec<u8>> = OnceLock::new();
    BUF.get_or_init(|| (0..1024 * 1024).map(|i: usize| (i % 256) as u8).collect())
}

fn results_file() -> String {
    std::env::var("S2S3_RESULTS_FILE").unwrap_or_else(|_| "s2s3-results.jsonl".to_string())
}

fn autoquit() -> bool {
    std::env::var("S2S3_AUTOQUIT").map(|v| v == "1").unwrap_or(false)
}

#[derive(Default)]
struct SpikeState {
    pongs: Mutex<HashMap<String, Pong>>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Pong {
    nonce: String,
    status: String,
    /// Milliseconds since the Unix epoch when Rust recorded the pong.
    at_ms: u128,
}

#[derive(Clone, Serialize)]
struct SpikeConfig {
    autoquit: bool,
    results_file: String,
}

#[derive(Clone, Serialize)]
struct PingPayload {
    nonce: String,
    sent_at: u128,
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[tauri::command]
fn spike_config() -> SpikeConfig {
    SpikeConfig {
        autoquit: autoquit(),
        results_file: results_file(),
    }
}

#[tauri::command]
fn ping() -> &'static str {
    "pong"
}

/// Emit the ping event to the JS layer; the JS handler answers via `js_pong`.
#[tauri::command]
fn rust_ping(app: AppHandle, nonce: String) -> Result<(), String> {
    app.emit(
        "s2s3-rust-ping",
        PingPayload {
            nonce,
            sent_at: now_ms(),
        },
    )
    .map_err(|e| e.to_string())
}

/// JS side of the round-trip: records the pong (with the exact nonce) in state.
#[tauri::command]
fn js_pong(state: State<'_, SpikeState>, nonce: String, status: String) {
    let mut pongs = state.pongs.lock().unwrap_or_else(|e| e.into_inner());
    pongs.insert(
        nonce.clone(),
        Pong {
            nonce,
            status,
            at_ms: now_ms(),
        },
    );
}

#[tauri::command]
fn pong_status(state: State<'_, SpikeState>, nonce: String) -> Option<Pong> {
    let pongs = state.pongs.lock().unwrap_or_else(|e| e.into_inner());
    pongs.get(&nonce).cloned()
}

/// One JS check result: append as JSONL and echo to stdout.
#[tauri::command]
fn report_js_result(id: String, verdict: String, detail: String) {
    let line = serde_json::json!({
        "ts_ms": now_ms(),
        "id": id,
        "verdict": verdict,
        "detail": detail,
    })
    .to_string();
    println!("[js-result] {}", line);
    let path = results_file();
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{}", line);
    }
}

/// The native Range seam over a plain command (ground truth for the logic
/// behind the custom-scheme fetch): byte-exact slice of the 1 MiB buffer.
#[tauri::command]
fn native_range(start: usize, end: usize) -> Result<Vec<u8>, String> {
    let buf = seam_buffer();
    if start > end || end >= buf.len() {
        return Err(format!(
            "range {}-{} out of bounds for {}-byte buffer",
            start,
            end,
            buf.len()
        ));
    }
    Ok(buf[start..=end].to_vec())
}

/// End of the suite. Exits only in headless mode (`S2S3_AUTOQUIT=1`).
#[tauri::command]
fn tests_done() -> String {
    DONE.store(true, Ordering::SeqCst);
    println!("[spike] tests_done received; autoquit={}", autoquit());
    if autoquit() {
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(1000));
            std::process::exit(0);
        });
        "exiting (autoquit)".to_string()
    } else {
        "recorded (interactive mode — window stays open)".to_string()
    }
}

/// Parse `bytes=start-end` / `bytes=start-` / `bytes=-suffix`.
fn parse_range(header: &str, total: usize) -> Option<Result<(usize, usize), ()>> {
    let h = header.strip_prefix("bytes=")?;
    let (a, b) = h.split_once('-')?;
    if a.is_empty() && b.is_empty() {
        return None;
    }
    if a.is_empty() {
        // Suffix range: last N bytes.
        let n: usize = b.parse().ok()?;
        if n == 0 {
            return Some(Err(()));
        }
        let start = total.saturating_sub(n);
        return Some(Ok((start, total - 1)));
    }
    let start: usize = a.parse().ok()?;
    if b.is_empty() {
        if start >= total {
            return Some(Err(()));
        }
        return Some(Ok((start, total - 1)));
    }
    let end: usize = b.parse().ok()?;
    if start >= total || end < start {
        return Some(Err(()));
    }
    Some(Ok((start, end.min(total - 1))))
}

fn main() {
    let state = SpikeState::default();
    tauri::Builder::default()
        .manage(state)
        .setup(|_app| {
            println!("[spike] setup ok; autoquit={} results_file={}", autoquit(), results_file());
            // Headless watchdog: a run that never reports must fail loudly
            // instead of hanging the harness forever.
            std::thread::spawn(|| {
                std::thread::sleep(std::time::Duration::from_secs(150));
                if !DONE.load(Ordering::SeqCst) {
                    eprintln!("[spike] WATCHDOG: suite did not finish within 150s — exiting(3)");
                    std::process::exit(3);
                }
            });
            Ok(())
        })
        .on_page_load(|window, payload| {
            println!("[spike] page loaded: window={} url={}", window.label(), payload.url());
        })
        .register_uri_scheme_protocol("hcloud-range", |_ctx, request| {
            let buf = seam_buffer();
            let total = buf.len();
            let path = request.uri().path().to_string();
            let range_hdr = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("<none>")
                .to_string();
            println!("[seam] request method={} path={} range={}", request.method(), path, range_hdr);
            // CORS: the page origin (tauri://localhost / https://tauri.localhost)
            // differs from this scheme, so WebKit/WebView2 treat the fetch as
            // cross-origin. Without Access-Control-Allow-Origin the response
            // is discarded client-side even though Rust served it (run 3:
            // handler logged the GET, fetch still threw "Load failed").
            // The Range header is not CORS-safelisted, so preflight OPTIONS
            // must also be answered.
            if request.method() == tauri::http::Method::OPTIONS {
                return tauri::http::Response::builder()
                    .status(200)
                    .header("access-control-allow-origin", "*")
                    .header("access-control-allow-methods", "GET, OPTIONS")
                    .header("access-control-allow-headers", "Range, Content-Range, Content-Type")
                    .header("access-control-max-age", "86400")
                    .body(Vec::new())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(Vec::new())
                            .unwrap()
                    });
            }
            if path != "/test.bin" {
                return tauri::http::Response::builder()
                    .status(404)
                    .header("access-control-allow-origin", "*")
                    .body(format!("no such seam resource: {}", path).into_bytes())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(Vec::new())
                            .unwrap()
                    });
            }
            match request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|h| parse_range(h, total))
            {
                None => tauri::http::Response::builder()
                    .status(200)
                    .header("access-control-allow-origin", "*")
                    .header("access-control-expose-headers", "Content-Range, Content-Length, Accept-Ranges")
                    .header("content-type", "application/octet-stream")
                    .header("content-length", total.to_string())
                    .header("accept-ranges", "bytes")
                    .body(buf.clone())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(Vec::new())
                            .unwrap()
                    }),
                Some(None) => tauri::http::Response::builder()
                    .status(400)
                    .header("access-control-allow-origin", "*")
                    .body(b"malformed Range header".to_vec())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(Vec::new())
                            .unwrap()
                    }),
                Some(Some(Err(()))) => tauri::http::Response::builder()
                    .status(416)
                    .header("access-control-allow-origin", "*")
                    .header("content-range", format!("bytes */{}", total))
                    .body(Vec::new())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(Vec::new())
                            .unwrap()
                    }),
                Some(Some(Ok((start, end)))) => {
                    let slice = buf[start..=end].to_vec();
                    tauri::http::Response::builder()
                        .status(206)
                        .header("access-control-allow-origin", "*")
                        .header("access-control-expose-headers", "Content-Range, Content-Length, Accept-Ranges")
                        .header("content-type", "application/octet-stream")
                        .header("content-length", slice.len().to_string())
                        .header("content-range", format!("bytes {}-{}/{}", start, end, total))
                        .header("accept-ranges", "bytes")
                        .body(slice)
                        .unwrap_or_else(|_| {
                            tauri::http::Response::builder()
                                .status(500)
                                .body(Vec::new())
                                .unwrap()
                        })
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            spike_config,
            ping,
            rust_ping,
            js_pong,
            pong_status,
            report_js_result,
            native_range,
            tests_done
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
