# HCloud S2/S3 spike app

Minimal Tauri 2.12 prototype for Phase 0 spikes S2 (Service Worker streaming)
and S3 (mtcute-in-Tauri). Full write-up, verdicts, and the Windows run
instructions: [`../S2-S3-REPORT.md`](../S2-S3-REPORT.md).

**No sign-in, no real credentials.** The mtcute client uses placeholder
`apiId`/`apiHash` and is never connected — no `connect()`, `call()`, `getMe()`,
QR, or phone flow.

## Run on Linux (this VM)

```sh
npm install
npm run tauri:build        # MUST use the CLI, never raw `cargo build` (see report §4.4)
./run-headless.sh          # runs the release binary under xvfb-run; exits 0 iff no check FAILs
```

Results land in `s2s3-results.jsonl` (one JSON line per check) and on stdout.
The 4.1 GiB `src-tauri/target/` build tree lives outside the repo at
`~/workspace/hcloud-spike-builds/s2-s3-target/` (keeps the repo-wide
`npm run verify` ESLint gate green — Tauri codegen emits binary blobs with
`.js` extensions). The runnable release binary + `.deb` are there too.

## Run on Windows

See `../S2-S3-REPORT.md` §5 (exact install list, build, and what to observe).
Short version: install Rust + Node 24 + VS Build Tools (C++ workload) +
WebView2, then `npm install && npm run tauri:build -- --bundles nsis`, then
run the exe with `S2S3_AUTOQUIT=1` and read the JSONL transcript.

## Layout

- `src/main.ts` — the suite (S2 + S3 + native-seam checks)
- `src/mtcute-worker.ts` — dedicated-Worker mtcute client (mirrors the real `src/workers/mtprotoWorker.ts`)
- `public/sw.js`, `public/range-test.bin` — S2 worker + deterministic Range fixture
- `src-tauri/src/main.rs` — Tauri commands + `hcloud-range://` Range-seam handler
- `src-tauri/tauri.conf.json` — `useHttpsScheme: true` from the start
- `run-headless.sh` — headless Linux runner
