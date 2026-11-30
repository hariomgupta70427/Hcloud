# Android APK rebuild v1.2 — progress

Scope: rebuild the Android APK from the current tree (v1.2.0, com.hcloud.app, minSdk 24, debug-signed). Build only — NO source edits. Hero exit band is PARKED by the user's decision — do not touch landing files.

## Toolchain check (30 Nov ~00:04 IST)
- Temurin JDK 21 present (`~/workspace/tools/android-sdk/jdk-21`, 21.0.13.1+2), `java -version` OK.
- SDK: platforms android-36, build-tools 35.0.0 + 36.0.0, cmdline-tools, licenses, platform-tools present.
- `~/.gradle` (GRADLE_USER_HOME) exists with caches (repopulated by the 28 Nov builds).
- `android/gradlew` executable.
- package.json version 1.2.0. NOTE: `android/app/build.gradle` takes versionName from env `VERSION_NAME`, defaulting to "1.0" — so the gradle run must set `VERSION_NAME=1.2.0` (versionCode left at default 1, as in prior debug builds).
- Egress truststore serial check: DONE. Truststore held Hatch CA serial `647a1d74…` (28 Nov) but the live bundle has `3c8c2fbd…` — the CA rotated. Rebuilt from the live `/run/hatch/egress-tls/ca-bundle.pem`: 121/121 certs imported (cert000 empty split artifact, expected), new truststore in place, old kept as `egress-truststore.p12.bak-20261130`. Hatch serial now matches live.

## Steps
- [x] Truststore serial vs live CA bundle — DONE (rebuilt, 121/121, serial matches live)
- [x] `npm run build` (NODE_OPTIONS=--max-old-space-size=2048) — DONE 30 Nov ~00:06 IST, exit 0, vite built in 27.07s, check:secrets OK (48 files)
- [x] `npx cap sync android` — DONE, exit 0, 6 plugins (app 8.1.2, filesystem 8.1.6, haptics 8.0.2, share 8.0.3, splash-screen 8.0.2, status-bar 8.0.4)
- [x] `./gradlew assembleDebug --no-daemon` (VERSION_NAME=1.2.0) — DONE, BUILD SUCCESSFUL in 1m 6s, 274 tasks (34 executed, 240 up-to-date)
- [x] Verify APK (aapt badging, size, sha256, bundled markers) — DONE (see below)
- [x] Copy to ~/workspace/hcloud-installers/HCloud-Android-v1.2.apk + upload — DONE (link below; one service restart hit the first copy+upload command after the copy had completed — copy verified by sha256, upload retried once and returned ok:true)

## Result (30 Nov ~00:25 IST)
- APK: `~/workspace/hcloud-live/android/app/build/outputs/apk/debug/app-debug.apk` (also `~/workspace/hcloud-installers/HCloud-Android-v1.2.apk`)
- Size: 7,334,784 bytes; sha256 `4f451ea1b96987c488daf8967ad3f498c7599880da698dbaea13d3b17a720370`
- aapt: package `com.hcloud.app`, versionCode 1, versionName **1.2.0**, sdkVersion 24, targetSdkVersion 36, label HCloud
- apksigner: Verifies, debug-signed (1 signer, `C=US, O=Android, CN=Android Debug`)
- **CRITICAL: debug signing key CHANGED vs v1.1.** v1.1 cert SHA-256 `05190056dcab23793702289caa6730729582839e1b7828ccc6916ca5116f358e`; v1.2 cert `c42c7dbeee591bfdb78611d7bea8b6b0206349390fcc8da71f41f8021f0953d4`. `~/.android/debug.keystore` does not exist (wiped by a runtime restart) — Gradle generated a fresh debug keystore for this build. **He MUST uninstall the v1.1 APK before installing v1.2** — Android refuses to install over an APK signed with a different key. Debug key only; no release impact.
- Bundled-content checks (APK unzipped to /tmp, then removed): `hcloud-sw.js` and `index.html` sha256 match fresh `dist/` exactly; "Create public link" present in FilesPage chunk; "Welcome to HCloud" ×2 + "Get started" ×1 present; "Share · this account" ×1 + "Sync this folder" ×2 present; hero round-9 CSS marker `margin-left:-50vw` present, `translateX(-50%)` count 0 in both CSS files; `crossOrigin` present in RowThumb chunk. "wheelZoom" literal is 0 in dist too — minified away in production bundles (expected, not a missing feature). Capacitor config: appId com.hcloud.app, resolveServiceWorkerRequests true, androidScheme https.
- Download: https://muse.ai/files/1419596467897362/2608215016322801/7flgylwfh8cy36vhgtmytgky/HCloud-Android-v1.2.apk — expires 2026-12-01T18:54:26Z (~00:24 IST 2 Dec).
- Note: the Android launcher icon was NOT changed by this rebuild (round-2's icon regeneration was Tauri/desktop only) — it is the same as v1.1.
