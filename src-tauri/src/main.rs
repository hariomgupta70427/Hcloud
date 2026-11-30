//! HCloud desktop shell (Phase 3, Track A) — minimal Tauri 2.12 shell.
//!
//! The shell is deliberately thin: it opens the real web build (`dist/`)
//! in a 1200x800 main window, plus a hidden 380x520 tray status window
//! (Track C) that shows folder sync while the main window is in the tray. Track B's native Range seam (PLAN D4)
//! lives in `range_seam` and is wired below (`register_range_scheme` +
//! the `hcloud_range_*` commands); Track C's sync engine lives in the
//! `hcloud` library crate (`lib.rs`) and IS opened here at startup
//! (Windows sync track, 29 Nov 2026 — the executor exists now, so the
//! engine queues ops something executes). All 32 sync commands are
//! registered in the same single `generate_handler!` (Tauri takes exactly
//! one invoke handler — the two tracks' handlers are merged here, never
//! stacked); the engine opens fallibly in `.setup()` and a failure is
//! stored in `SyncEngineState`, never fatal.
//!
//! House rules that apply to this file:
//! * Always build with `tauri build`, never raw `cargo build` — only the
//!   CLI enables the `custom-protocol` feature, and a raw build serves
//!   `devUrl` instead of the bundled `dist/` (blank window).
//! * `useHttpsScheme: true` is set in `tauri.conf.json` from the first
//!   release and must never change — it fixes the app origin to
//!   `https://tauri.localhost` on Windows, and changing it later would
//!   strand the IndexedDB session store.
//! * The `#[cfg(test)]` module below pins the shell wiring in Rust as
//!   well as in the TS suite (`src/test/tauriShell.test.ts`): if the
//!   config drifts, the tests fail before the build does.

// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Phase 3 Track B: the native Rust Range seam (PLAN D4). Declared here so
// `cargo test` compiles its unit tests; wired into the Builder in `main()`
// below (`register_range_scheme` + the `hcloud_range_*` commands).
//
// `tauri::Manager` is imported for `.setup()`'s `app.manage(state)` — the
// trait, not an inherent method, provides `manage`.
use tauri::Manager;

mod range_seam;
mod tray;

fn main() {
    let builder = tauri::Builder::default()
        .on_page_load(|window, payload| {
            println!(
                "[hcloud] page loaded: window={} url={}",
                window.label(),
                payload.url()
            );
        })
        // Windows sync track, 29 Nov 2026: the engine opens here, at
        // startup, fallibly — a state-DB or home-dir failure is stored in
        // `SyncEngineState` and every sync command answers with that real
        // reason, while the rest of the app still runs (Phase 3 recheck
        // finding 10: never fatal before any UI appears). The engine
        // creates ~/HCloud on first run and the JS driver starts the
        // watcher + initial convergence once the app mounts.
        // One invoke handler only: Track B's 4 Range-seam commands +
        // Track C's 32 sync commands, merged (see the header comment).
        .setup(|app| {
            let state = match hcloud::open_sync_engine(app.handle()) {
                Ok(engine) => {
                    println!("[hcloud] sync engine opened");
                    hcloud::SyncEngineState::opened(engine)
                }
                Err(e) => {
                    eprintln!("[hcloud] sync engine failed to open: {e}");
                    hcloud::SyncEngineState::failed(e.to_string())
                }
            };
            app.manage(state);
            // Track C (29 Nov 2026): tray icon + close-to-tray. Must come
            // after manage(state): the menu's Pause/Resume label and the
            // Open-folder enablement read the engine state. Never fatal:
            // a missing icon logs inside build_tray and the app runs as
            // today (closing quits — should_minimise is false until the
            // icon exists).
            if let Err(e) = tray::build_tray(app.handle()) {
                eprintln!("[hcloud-tray] tray unavailable, running without it: {e}");
            }
            Ok(())
        })
        .on_window_event(|window, event| tray::handle_window_event(window, event))
        .invoke_handler(tauri::generate_handler![
            range_seam::hcloud_range_set_cache_root,
            range_seam::hcloud_range_register_local,
            range_seam::hcloud_range_unregister,
            range_seam::hcloud_range_chunk,
            // Track A (29 Nov 2026): the bridge fallback's byte-range
            // command — without this line every invoke('hcloud_range_stream')
            // fails with "command not found".
            range_seam::hcloud_range_stream,
            hcloud::sync::commands::sync_start,
            hcloud::sync::commands::sync_stop,
            hcloud::sync::commands::sync_status,
            hcloud::sync::commands::sync_bridge_hello,
            hcloud::sync::commands::sync_now,
            hcloud::sync::commands::sync_set_root,
            // Round 3 (29 Nov 2026): the four watched-folder commands —
            // round 2 added them to the `sync_invoke_handler()` helper
            // (which nothing calls) but not to this list, so the shipped
            // Windows build answered every invoke with "Command not
            // found". The test below pins the full list.
            hcloud::sync::commands::sync_register_watched_folder,
            hcloud::sync::commands::sync_unregister_watched_folder,
            hcloud::sync::commands::sync_list_watched_folders,
            hcloud::sync::commands::sync_pick_folder,
            hcloud::sync::commands::sync_next_op,
            hcloud::sync::commands::sync_request_transfer,
            hcloud::sync::commands::sync_report_progress,
            hcloud::sync::commands::sync_complete_op,
            hcloud::sync::commands::sync_fail_op,
            hcloud::sync::commands::sync_enqueue_batch,
            hcloud::sync::commands::sync_enqueue_remote_op,
            hcloud::sync::commands::sync_report_conflict,
            hcloud::sync::commands::sync_list_conflicts,
            hcloud::sync::commands::sync_resolve_conflict,
            hcloud::sync::commands::sync_decide_conflict,
            hcloud::sync::commands::sync_set_folder_enabled,
            hcloud::sync::commands::sync_list_selective_sync,
            hcloud::sync::commands::sync_take_bandwidth,
            hcloud::sync::localio::sync_local_stat,
            hcloud::sync::localio::sync_read_local_range,
            hcloud::sync::localio::sync_write_local_chunk,
            hcloud::sync::localio::sync_move_local,
            hcloud::sync::localio::sync_delete_local,
            hcloud::sync::localio::sync_apply_remote_delete,
            hcloud::sync::localio::sync_list_files,
            hcloud::sync::localio::sync_list_pending_ops,
            // Track C tray (29 Nov 2026): the setting + status-window
            // commands. The icon/menu themselves live in `tray.rs` and
            // are built in `.setup()` above.
            tray::tray_get_minimise_to_tray,
            tray::tray_set_minimise_to_tray,
            tray::tray_show_main_window,
            tray::tray_open_sync_folder,
            tray::tray_quit,
        ]);
    // Phase 3 Track B: mount the hcloud-range:// scheme (managed state +
    // async custom-scheme protocol) before .run().
    let builder = range_seam::register_range_scheme(builder);
    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    fn tauri_conf() -> Value {
        serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("src-tauri/tauri.conf.json must be valid JSON")
    }

    fn capabilities() -> Value {
        serde_json::from_str(include_str!("../capabilities/default.json"))
            .expect("src-tauri/capabilities/default.json must be valid JSON")
    }

    #[test]
    fn config_product_identity() {
        let conf = tauri_conf();
        assert_eq!(conf["productName"].as_str(), Some("HCloud"));
        assert_eq!(conf["identifier"].as_str(), Some("com.hcloud.app"));
        assert_eq!(conf["version"].as_str(), Some("1.2.0"));
    }

    #[test]
    fn config_main_window_defaults() {
        let conf = tauri_conf();
        let windows = conf["app"]["windows"]
            .as_array()
            .expect("app.windows must be an array");
        // Track C (29 Nov 2026): the main window plus the hidden tray
        // status window — exactly two, no more.
        assert_eq!(windows.len(), 2, "main window + tray status window");
        let win = &windows[0];
        assert_eq!(win["width"].as_u64(), Some(1200));
        assert_eq!(win["height"].as_u64(), Some(800));
        // From the first release: changing this later strands IndexedDB.
        assert_eq!(win["useHttpsScheme"].as_bool(), Some(true));
        let tray = &windows[1];
        assert_eq!(tray["label"].as_str(), Some("tray"));
        assert_eq!(tray["url"].as_str(), Some("tray"));
        assert_eq!(tray["width"].as_u64(), Some(380));
        assert_eq!(tray["height"].as_u64(), Some(520));
        assert_eq!(tray["visible"].as_bool(), Some(false));
        assert_eq!(tray["skipTaskbar"].as_bool(), Some(true));
        assert_eq!(tray["useHttpsScheme"].as_bool(), Some(true));
    }

    #[test]
    fn config_frontend_wiring() {
        let conf = tauri_conf();
        assert_eq!(conf["build"]["frontendDist"].as_str(), Some("../dist"));
        assert_eq!(
            conf["build"]["devUrl"].as_str(),
            Some("http://localhost:1420")
        );
    }

    #[test]
    fn config_bundle_targets() {
        let conf = tauri_conf();
        let targets = conf["bundle"]["targets"]
            .as_array()
            .expect("bundle.targets must be an array");
        let names: Vec<&str> = targets.iter().filter_map(|t| t.as_str()).collect();
        assert!(names.contains(&"nsis"), "NSIS is the Windows v1 target");
        assert!(names.contains(&"deb"), "deb lets Linux prove the build");
    }

    #[test]
    fn config_csp_mirrors_web_policy() {
        let conf = tauri_conf();
        let csp = conf["app"]["security"]["csp"]
            .as_str()
            .expect("app.security.csp must be a string");
        assert!(csp.contains("'wasm-unsafe-eval'"), "mtcute WASM needs it");
        assert!(csp.contains("wss://*.web.telegram.org"), "MTProto needs it");
        assert!(csp.contains("frame-ancestors 'none'"));
        assert!(
            !csp.contains("upgrade-insecure-requests"),
            "meaningless on an https origin"
        );
        assert!(
            csp.contains("ipc:") && csp.contains("http://ipc.localhost"),
            "Tauri IPC must stay reachable under the CSP"
        );
        // Phase 3 integration: the native Range seam (PLAN D4) serves media
        // and fetch traffic from hcloud-range: — both directives must allow
        // it or WebView2 blocks the request before Rust ever sees it.
        assert!(
            csp.contains("media-src 'self' blob: hcloud-range:"),
            "media-src must allow hcloud-range:"
        );
        assert!(
            csp.contains("hcloud-range:"),
            "connect-src must allow hcloud-range:"
        );
        // Images are plain <img> and PDFs are <iframe> in the viewer, so
        // img-src and frame-src must allow the seam too — media-src alone
        // does not cover them (recheck 29 Nov 2026: both were refused).
        assert!(
            csp.contains("img-src 'self' data: blob: hcloud-range:"),
            "img-src must allow hcloud-range:"
        );
        assert!(
            csp.contains("frame-src 'self' hcloud-range:"),
            "frame-src must allow hcloud-range:"
        );
        // Track A (29 Nov 2026): on Windows wry only serves the seam at
        // the https://hcloud-range.localhost workaround origin — the CSP
        // must list it in all four directives or WebView2 blocks the
        // workaround fetch/media before Rust ever sees it.
        assert!(
            csp.contains("img-src 'self' data: blob: hcloud-range: https://hcloud-range.localhost"),
            "img-src must allow the Windows workaround origin"
        );
        assert!(
            csp.contains("media-src 'self' blob: hcloud-range: https://hcloud-range.localhost"),
            "media-src must allow the Windows workaround origin"
        );
        assert!(
            csp.contains("connect-src 'self' hcloud-range: https://hcloud-range.localhost"),
            "connect-src must allow the Windows workaround origin"
        );
        assert!(
            csp.contains("frame-src 'self' hcloud-range: https://hcloud-range.localhost"),
            "frame-src must allow the Windows workaround origin"
        );
        let dev_csp = conf["app"]["security"]["devCsp"]
            .as_str()
            .expect("app.security.devCsp must be a string");
        assert!(
            dev_csp.contains("img-src 'self' data: blob: hcloud-range:"),
            "devCsp img-src must allow hcloud-range:"
        );
        assert!(
            dev_csp.contains("frame-src 'self' hcloud-range:"),
            "devCsp frame-src must allow hcloud-range:"
        );
        // Track A: same workaround-origin requirement as the release CSP.
        assert!(
            dev_csp.contains("img-src 'self' data: blob: hcloud-range: https://hcloud-range.localhost"),
            "devCsp img-src must allow the Windows workaround origin"
        );
        assert!(
            dev_csp.contains("media-src 'self' blob: hcloud-range: https://hcloud-range.localhost"),
            "devCsp media-src must allow the Windows workaround origin"
        );
        assert!(
            dev_csp.contains("connect-src 'self' hcloud-range: https://hcloud-range.localhost"),
            "devCsp connect-src must allow the Windows workaround origin"
        );
        assert!(
            dev_csp.contains("frame-src 'self' hcloud-range: https://hcloud-range.localhost"),
            "devCsp frame-src must allow the Windows workaround origin"
        );
    }

    #[test]
    fn capabilities_grant_core_and_event_only() {
        let caps = capabilities();
        assert_eq!(caps["identifier"].as_str(), Some("default"));
        assert_eq!(
            caps["permissions"],
            // core:event:default is Track B's grant (Range seam events).
            serde_json::json!(["core:default", "core:event:default"]),
            "no fs/shell/dialog grant without a Track B/C request"
        );
        // Track C: the same grants, now also scoped to the tray window.
        // No new permission — core:default already covers the tray/window
        // surface the tray uses; only the window list grows.
        assert_eq!(caps["windows"], serde_json::json!(["main", "tray"]));
    }

    /// Round 3 (29 Nov 2026): every `#[tauri::command]` defined in the
    /// sync / seam / tray modules must be registered in main()'s single
    /// `generate_handler!` — round 2 added four watched-folder commands
    /// to the `sync_invoke_handler()` helper (which nothing calls) but
    /// not to main.rs's own list, so the shipped Windows build answered
    /// every invoke with "Command … not found". This test parses the
    /// sources, so a future command cannot slip through the same gap.
    #[test]
    fn invoke_handler_registers_every_tauri_command() {
        fn command_names(source: &str) -> Vec<String> {
            let mut names = Vec::new();
            let mut rest = source;
            while let Some(idx) = rest.find("#[tauri::command") {
                let after = &rest[idx + "#[tauri::command".len()..];
                if let Some(fn_idx) = after.find("pub fn ") {
                    let start = fn_idx + "pub fn ".len();
                    if let Some(end) = after[start..].find('(') {
                        names.push(after[start..start + end].trim().to_string());
                    }
                }
                rest = &after[1..];
            }
            names
        }

        let main_src = include_str!("main.rs");
        let handler = main_src
            .split("invoke_handler(tauri::generate_handler![")
            .nth(1)
            .expect("main.rs must build its invoke handler inline")
            .split("]);")
            .next()
            .expect("the handler block must close");
        for (file, source) in [
            ("sync/commands.rs", include_str!("sync/commands.rs")),
            ("sync/localio.rs", include_str!("sync/localio.rs")),
            ("range_seam.rs", include_str!("range_seam.rs")),
            ("tray.rs", include_str!("tray.rs")),
        ] {
            for name in command_names(source) {
                assert!(
                    handler.contains(&format!("::{name},")),
                    "{file} defines #[tauri::command] {name} but main.rs never registers it in generate_handler! — the frontend invoke fails with 'Command {name} not found'"
                );
            }
        }
    }
}
