# Android store readiness (Stage D)

Everything needed to take the Capacitor build (`com.hcloud.app`) to Play Console.
This file is the source of truth for listing copy and the Data safety form. Keep
it in sync with `docs/DESIGN.md` copy rules and `docs/PLAN-2026-11-06.md` section 5.

## App identity

- Package: `com.hcloud.app` (see `capacitor.config.ts`, `android/app/build.gradle`)
- Name: **HCloud** (never "Telegram ..."; the underlying network is named only in
  the privacy/terms text where legally required)
- minSdk 24, targetSdk/compileSdk 36, 64-bit, Java 21 toolchain, Gradle 8.14.3
- Permissions requested: `android.permission.INTERNET` only. No storage, SMS,
  contacts, location, camera, or media permissions.
- `allowBackup="false"`, `fullBackupContent="false"`, and
  `res/xml/data_extraction_rules.xml` excludes every domain from cloud backup and
  device transfer. Reason: the WebView's IndexedDB holds the Telegram auth key;
  Android backup/transfer would copy it off the device.

## Release pipeline

`.github/workflows/android-release.yml` runs on tag `android-v*` or manual
dispatch. It always builds a debug APK; it builds signed release APK + AAB only
when these secrets exist:

- `ANDROID_KEYSTORE_B64` (base64 of the upload keystore; decoded to a temp file
  at build time, never committed)
- `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`

`android/app/build.gradle` reads `ANDROID_KEYSTORE_PATH` + the three password
env vars and `VERSION_NAME`/`VERSION_CODE`; without them the release build stays
unsigned and version stays 1.0/1. Web build runs first (`npm run build` includes
the bundle-secret gate), then `npx cap sync android`, then gradle.

## Store listing copy (draft, copy-rule compliant)

Short description (<= 80 chars):

> Your own Telegram account as cloud storage. Free, private, no servers of ours.

Full description (draft):

> HCloud turns the Telegram account you already have into cloud storage for
> your files. There is no server of ours in the path: the app talks MTProto
> directly to Telegram from your device, and your session key never leaves
> this phone (it lives in the WebView's IndexedDB, and Android backup/transfer
> is switched off so it cannot be copied out).
>
> - Upload and download files of any size - there is no per-file size limit;
>   files stream in 1 GiB chunks.
> - Folders, trash with restore, resumable uploads, in-app preview for images,
>   video, audio, PDF and text.
> - Same-account share links: the link token stays in the URL fragment and is
>   resolved against your own drive, not a server.
> - Dark and light themes, works offline for the app shell.
>
> HCloud is a third-party client built on the public MTProto API. It is not
> affiliated with or endorsed by Telegram.

Copy rules that apply here (from `docs/DESIGN.md` section 9): never say
"unlimited" storage; never state a per-file size limit; say "no per-file size
limit" only together with the 1 GiB chunking fact; the word HCloud is the
product name everywhere.

## Data safety form answers (draft)

| Question | Answer |
| --- | --- |
| Does the app collect user data? | No. No analytics, no ads, no tracking identifiers. |
| Is data encrypted in transit? | Yes - MTProto (Telegram's encrypted protocol) over WebSocket/TLS. |
| Is data encrypted at rest? | Files are stored as Telegram documents in the user's own account; Telegram applies its server-side storage. On-device, the session is in IndexedDB with backup disabled. |
| Can the user request data deletion? | Yes - deleting in HCloud deletes from the user's Telegram account (hard delete, trash purge reclaims the bytes). Account deletion via Telegram removes everything. |
| Is data shared with third parties? | No. There is no third party: no own backend exists. |
| Is the app compliant with Play Families Policy? | Not child-directed; no data collection. |
| Security practices | Session key never leaves the device; `allowBackup=false`; no exported components beyond the launcher. |

## Privacy policy

- Public URL: `https://hcloud.pages.dev/privacy`
- STATUS: LIVE — the `/privacy` route exists (`src/pages/PrivacyPage.tsx`,
  routed in `App.tsx`). It states: no data collection by us, MTProto in
  transit, session key on-device only, backup disabled, hard delete, and
  the Telegram affiliation disclaimer. Play requires a working privacy
  policy URL before the first submission; this one is it.

## Deep links (App Links) - INTENT FILTER LIVE, VERIFICATION PENDING

`https://hcloud.pages.dev/app/share/*` and `/app/files/*` links open the app:
the intent-filter is in `android/app/src/main/AndroidManifest.xml` (Phase 2,
Track A) and `src/lib/nativeShell.ts` routes the incoming URL to the matching
in-app route. What is still missing for verified App Links (no chooser):

1. `assetlinks.json` served from `https://hcloud.pages.dev/.well-known/assetlinks.json`
   with the SHA-256 fingerprint of the upload key (`keytool -list -printcert -jar` on the AAB, or from Play Console).
2. The intent-filter already carries `android:autoVerify="true"` (added Phase 2,
   Track A), so the system verifies it automatically once `assetlinks.json` is live.

Blocked until the first signed AAB exists, because the fingerprint comes from
the signing key. Not required for v1 launch: until verification lands, the app
still appears in the chooser for these links, and share links still work by
opening in the browser first.

## Known honest limits

- Account mode needs a SharedWorker; Android WebView 148+ (July 2026) has it.
  On older WebViews the app shows an honest "update Android System WebView"
  message instead of running two clients on one auth key. In the native
  single-window shell a dedicated Worker is used instead (see
  `packages/core/src/workerSupport.ts`).
- First launch needs a network connection for sign-in (QR or phone); after
  that the app shell works offline.
- The app cannot read or write other apps' storage; downloads go through the
  system share sheet.
