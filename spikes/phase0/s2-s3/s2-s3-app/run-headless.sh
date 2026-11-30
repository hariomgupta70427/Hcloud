#!/usr/bin/env bash
# Headless Linux run of the S2/S3 spike binary under Xvfb.
# Usage (from s2-s3-app/):
#   ./run-headless.sh            # uses src-tauri/target/release/hcloud-s2-s3-spike
#   ./run-headless.sh /path/to/binary
# NOTE: the RELEASE binary is required. A debug `cargo build` binary loads
# devUrl (http://localhost:1420) instead of dist/ (Tauri uses devUrl
# whenever debug_assertions is on), so a debug binary with no dev server
# running shows a blank page and reports nothing.
# Exits 0 only when every recorded check is PASS (or the suite reports DONE with 0 FAIL).
# Results: s2s3-results.jsonl in the current directory + the same lines on stdout.
set -u
cd "$(dirname "$0")"
BIN="${1:-$HOME/workspace/hcloud-spike-builds/s2-s3-target/release/hcloud-s2-s3-spike}"
OUT="s2s3-results.jsonl"
rm -f "$OUT"
if [ ! -x "$BIN" ]; then
  echo "binary not found or not executable: $BIN" >&2
  echo "Rebuild it with 'npm run tauri:build' (lands in src-tauri/target/release/)," >&2
  echo "or pass the binary path as an argument." >&2
  exit 2
fi
echo "== running $BIN under xvfb-run (S2S3_AUTOQUIT=1, results -> $OUT) =="
S2S3_AUTOQUIT=1 S2S3_RESULTS_FILE="$PWD/$OUT" xvfb-run -a -s "-screen 0 1280x800x24" "$BIN" 2>&1 | tee "s2s3-run-stdout.log"
echo "== results file =="
cat "$OUT" 2>/dev/null || echo "(no results file — the app never reported)"
echo "== verdict =="
if [ -s "$OUT" ] && ! grep -q '"verdict":"FAIL"' "$OUT"; then
  echo "ALL RECORDED CHECKS PASS (see $OUT)"
  exit 0
else
  echo "FAILURES PRESENT OR NO RESULTS (see $OUT and s2s3-run-stdout.log)"
  exit 1
fi
