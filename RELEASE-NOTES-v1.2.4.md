# HCloud v1.2.4 — Release Notes

> **Status: PREPARED, NOT PUBLISHED.** This file is the draft for the
> v1.2.4 GitHub Release. The tag `v1.2.4` does not exist yet and the
> assets below are not built yet — they come from the rebuild track.
> Do not publish until the three assets are in hand and their hashes are
> recorded here.

## Download

- **Android:** `HCloud-Android-v1.2.4.apk` — installs over v1.2.x, no
  uninstall (same signing key).
- **Windows installer:** `HCloud-Windows-Setup-v1.2.4.exe` — NSIS installer.
  Unsigned, so SmartScreen shows "More info → Run anyway" on first install.
- **Windows portable:** `HCloud-Windows-Portable-v1.2.4.exe` — no install,
  run anywhere.
- **Web:** no download — https://hcloud.pages.dev

## What's in v1.2.4

### Viewer & playback round (Android)
- MP3 and other audio that failed to play in the Android viewer now falls
  back automatically to a reader-backed path instead of stopping at an
  error card — small files play from a local copy, large media streams
  progressively. The manual "play from memory" button now uses the same
  reader path, so it actually works when streaming doesn't answer.
- PDF opens in a real in-app reader (pdf.js canvas) with page controls and
  pinch zoom, instead of a blank frame — Android WebView has no built-in
  PDF viewer.
- Video fullscreen now targets the player itself, not the whole viewer
  dialog; the viewer header no longer wraps its share buttons on narrow
  screens.
- Images support pinch zoom; unfinished uploads move into their own
  collapsible section instead of cluttering the file list; desktop-only
  hints are hidden on touch screens; the viewer is a proper full-screen
  sheet on phones.

### Responsive round (Android)
- The Account page cards, bottom tab bar, and top app bar now fit phone
  screens (360–411 px) with zero horizontal overflow — the layout
  squeezing and clipped tabs from v1.2 are fixed, and the stray
  off-screen button is gone.
- The Home empty state no longer shows two upload buttons at once, and
  shows "Syncing…" instead of "0 files" while the first sync is still
  settling.

### Launcher icon
- The Android launcher icon is now logo 14 — the gradient cloud + white H
  — at every density (legacy, round, and adaptive), replacing the old
  purple-square icon. Verified byte-identical inside the APK.

### Sign-in
- Phone number + code is now the default sign-in method on every platform
  (web, Android, Windows). QR sign-in stays one tap away. Live OTP
  sign-in is verified in code and tests; it still needs a real sign-in
  test on a phone to call it proven.

### Copy & presentation
- Telegram is no longer named all over the interface — the app presents
  itself as a cloud drive, with the storage backend mentioned only where
  it has to be.
- Landing showcase section refreshed with the current product shots.

### Under the hood
- Full test suite green (1,800+ vitest tests), `npm run verify` passing.
- Windows folder-sync engine and public-share flow (30-day expiry,
  revocable, 100 MB per shared file) carried over from v1.2.0.
- The hero landing band issue remains parked — see
  `hero-round9-progress.md`. No fix is attempted in this release.

## Assets to attach

| File | Platform | Status |
| --- | --- | --- |
| `HCloud-Android-v1.2.4.apk` | Android | ⏳ to be built by the rebuild track |
| `HCloud-Windows-Setup-v1.2.4.exe` | Windows installer | ⏳ to be built by the rebuild track |
| `HCloud-Windows-Portable-v1.2.4.exe` | Windows portable | ⏳ to be built by the rebuild track |

Record each asset's size and SHA-256 here before publishing. Do not
attach an asset whose hash was not verified against the build output.

## Known limits (honest)

- The hero landing band is parked, not fixed.
- Live OTP sign-in and the new playback fallback are verified in code,
  tests, and headless renders — the phone verdict is still Hariom's.
- Public-share preview rendering per media type from a signed-out browser
  and the 100 MB share cap at share time are proven by synthetic probes,
  not by a real signed-out playback test.
