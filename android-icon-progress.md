# Android launcher icon fix — v1.2.3 (progress)

## Task
User: the APK icon is NOT the logo he gave. Apply HIS logo (logo 14 — gradient cloud + white H) as the Android launcher icon, rebuild v1.2.3, deliver. Installs OVER v1.2.2, no uninstall (same v1.2.1 key, cert 6573f58a…).

## Findings (2026-11-30 ~10:20 IST)
- Source: `logo-options/14-webp-vector/logo.svg` — "HCloud — Glossy Gradient Cloud H", vector conversion of his supplied webp. Gradient cloud (light dome #41BCFE → royal #0085FD → deep #0D1DC8, violet radial right lobe) + white H + purple bolt. ViewBox 120x100. Artwork bbox ≈ x 2.8–117.8, y 2–95.6 (cloud 115×72, bolt tip 22.7,95.6).
- Round-2 Windows method (worklog:2530): `rsvg-convert -w 1024`, centred the 1024x854 art on a transparent 1024x1024 canvas → `resources/icon-only.png` → `tauri icon`. Verify: corners alpha 0; cloud spans 96.7% width. Same source will be used for Android.
- CURRENT Android icon (CONFIRMED wrong): `mipmap-xxxhdpi/ic_launcher.png` = purple rounded square, white cloud + up arrow — the old AI-generic icon. Foreground PNG = same purple square. Background PNG = solid near-black. Adaptive XML insets BOTH layers 16.7% (compensating for the old square foreground).
- Manifest: `android:icon="@mipmap/ic_launcher"`, `android:roundIcon="@mipmap/ic_launcher_round"`.
- Tools available: rsvg-convert, ImageMagick `convert`, python3 + PIL 10.2.0. @capacitor/assets ^4.0.0 installed but manual generation chosen (exact safe-zone control, same method as Windows).
- Keystores: ALL THREE match v1.2.1 cert 6573f58a… (verified by keytool SHA256): /home/hatch/.android/debug.keystore, /root/.android/debug.keystore, ~/workspace/hcloud-installers/android-debug.keystore.v1.2.1.

## Icon plan
- Master: rsvg-convert -w 1024 → 1024x854 art, centred on transparent 1024x1024 (same as Windows `resources/icon-only.png` — reuse that file if identical).
- Legacy ic_launcher.png (transparent bg, cloud ~96% width, Windows treatment): mdpi 48, hdpi 72, xhdpi 96, xxhdpi 144, xxxhdpi 192 (+ ldpi 36, tree has mipmap-ldpi).
- ic_launcher_round.png: logo fitted inside the circle (bbox diagonal ≤ diameter, small margin).
- Adaptive foreground (108dp canvas: mdpi 108, hdpi 162, xhdpi 216, xxhdpi 324, xxxhdpi 432): logo at 64dp wide, centred — every opaque pixel inside the 66dp safe circle (max opaque radius from centre ≈ 59.7 viewBox units → 64dp wide ⇒ ≈31.4dp < 33dp; will MEASURE with PIL after generating).
- Adaptive background: transparent (same as Windows icon).
- Adaptive XML: REMOVE the 16.7% insets (safe-zone sizing is baked into the foreground PNG).
- Test-first: new `src/test/androidLauncherIcon.test.ts` (existence + IHDR dimensions per density, old-icon hashes forbidden, XML references without inset, manifest references). Visual check: render launcher-size composites + circular-masked versions and look.

## Build plan
- package.json → 1.2.3; `npx cap sync android` (dist unchanged — web favicon already logo 14; verify dist matches android assets, no dist rebuild); `./gradlew assembleDebug` with VERSION_NAME=1.2.3 (env in worklog ~1756–1761).
- Verify: aapt (com.hcloud.app, 1.2.3, minSdk 24), sha256, apksigner cert = 6573f58a…; upload via remote-storage; report link + expiry.
- Gate: `npm run verify` PASS (house rule).

## Status
- [x] Sources + current icon confirmed (old purple icon)
- [x] Keystores verified (all three = 6573f58a…)
- [x] Regression test written + failing (5/6 failed on old icons), then fixed: the "old purple" detector caught logo 14's own violet anti-aliasing (0.6–1.7% of opaque pixels); threshold changed to <5% (old icon was ~40%+ flat purple) — test now 6/6 green
- [x] Icons generated (script: ~/workspace/hcloud-icon-gen/generate_icons.py) — legacy 36–192px, round fitted in circle, adaptive fg 60dp on 108dp canvas (measured max radius inside 66dp safe circle at every density), background transparent; adaptive XML insets removed
- [x] Visual verification (verify-sheet.png): logo 14 reads clearly at launcher size in legacy, round, adaptive fg on light/dark, and under circle/squircle/square masks; artwork sits inside the red 66dp safe circle
- [x] package.json → 1.2.3; `npx cap sync android` done (dist and android assets now match; note: dist had been rebuilt after the v1.2.2 sync, so a sync was needed)
- [x] `npm run verify` PASS (8 steps)
- [x] dist rebuild (1.2.3, 24s, secrets OK) + cap sync
- [x] APK v1.2.3 built (BUILD SUCCESSFUL 59s): 7,428,372 B, sha256 944d5df93eb5dc0cb18942fa53d91f60f285a1e2d168fdf0e44358f2d315f47e, com.hcloud.app 1.2.3, minSdk 24, targetSdk 36; apksigner cert 6573f58a… = v1.2.1/v1.2.2 key — installs OVER v1.2.2, NO uninstall
- [x] Icons confirmed INSIDE the APK: all four extracted xxxhdpi PNGs byte-identical (sha256) to the generated sources; none match the old hashes; fg 432x432, transparent corners, bbox (96,118,336,313)
- [x] APK copied to ~/workspace/hcloud-installers/HCloud-Android-v1.2.3.apk (hash matches build output)
- [x] vitest full count: 1849/1849 (1843 baseline + 6 new icon tests)
- [x] Uploaded: https://muse.ai/files/1419596467897362/29293067953688397/cod3bewsaqxal94gp6vqxcc2/HCloud-Android-v1.2.3.apk, expires 2026-12-02T05:01Z (~10:31 IST 2 Dec)
- [x] Worklog appended. DONE — see final report.
