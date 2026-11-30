#!/usr/bin/env bash
# Assemble the S1 spike web bundle (no bundler, no npm install: the spike is
# plain static files) and validate it.
#
#   ./build-spike.sh            assembles spike-www/ next to this script
#   ./build-spike.sh --check    validates only, without assembling
#
# What it checks:
#   - every file the page references exists (index.html, spike.js,
#     spike-sw.js, spike-worker.js, spike-shared-worker.js, fixture/test.mp4)
#   - all JS parses (node --check)
#   - no absolute http(s) URL snuck in (the spike must run offline, on
#     https://localhost inside the Capacitor shell, with no network)
#   - the fixture is the exact file generated for this spike (sha256 printed)
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$SRC/spike-www"
FIXTURE_SHA_EXPECTED="c969e0312fede73175b1d17f2cc1cbfe4fb524cf95779a07baebb4edc7d147b3"

if [ "${1:-}" = "--check" ]; then
  CHECK_ONLY=1
else
  CHECK_ONLY=0
fi

for f in index.html spike.js spike-sw.js spike-worker.js spike-shared-worker.js fixture/test.mp4; do
  if [ ! -f "$SRC/$f" ]; then
    echo "MISSING: $SRC/$f" >&2
    exit 1
  fi
done

for f in spike.js spike-sw.js spike-worker.js spike-shared-worker.js; do
  node --check "$SRC/$f"
  echo "parse OK: $f"
done

if grep -rnE "https?://" "$SRC/index.html" "$SRC/spike.js" "$SRC/spike-sw.js" "$SRC/spike-worker.js" "$SRC/spike-shared-worker.js" | grep -v "localhost" | grep -v "w3.org" ; then
  echo "FAIL: absolute http(s) URL found above (the spike must run offline)" >&2
  exit 1
fi

SHA="$(sha256sum "$SRC/fixture/test.mp4" | cut -d' ' -f1)"
SIZE="$(stat -c%s "$SRC/fixture/test.mp4")"
echo "fixture: test.mp4 $SIZE bytes sha256=$SHA"
if [ "$SHA" != "$FIXTURE_SHA_EXPECTED" ]; then
  echo "WARN: fixture sha differs from the one recorded in S1-REPORT.md ($FIXTURE_SHA_EXPECTED)." >&2
  echo "      If the fixture was regenerated on purpose, update the report; otherwise stop and check." >&2
fi

if [ "$CHECK_ONLY" = 1 ]; then
  echo "check only: OK"
  exit 0
fi

rm -rf "$OUT"
mkdir -p "$OUT/fixture"
cp "$SRC/index.html" "$SRC/spike.js" "$SRC/spike-sw.js" "$SRC/spike-worker.js" "$SRC/spike-shared-worker.js" "$OUT/"
cp "$SRC/fixture/test.mp4" "$OUT/fixture/test.mp4"
echo "assembled: $OUT"
find "$OUT" -type f | sort | xargs ls -la
echo "next: build the APK — see README.md (Option A: GitHub Actions scratch app; Option B: real HCloud shell)"
