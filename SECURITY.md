# HCloud — Security Note

Plain-language security notes for the HCloud minor project, written so the
owner can show it and defend it in a college presentation. Every claim here
says how it was checked: **code** (read the source), **test** (an automated
test pins it), or **live** (checked against the running service). Anything
marked **not proven** has not been checked that way and must not be claimed
in the presentation.

Last audited: 30 November 2026 (T7 final audit). Baseline: vitest
1849/1849 before this audit; see "What changed in this audit" below.

---

## 1. There is no server to hack

HCloud is a static web app plus one small Cloudflare Worker for public
share links. There is no backend server, no database of ours, no login
system of ours. Files live in the user's own Telegram account (their
private channel), and the app talks to Telegram directly from the device
over `wss://*.web.telegram.org`.

That means the usual targets — a server holding everyone's files, a
password database, an admin panel — do not exist here. An attacker who
wanted the files would have to take over the user's Telegram account
itself, not HCloud.

## 2. No secrets in the code (checked)

**How checked:** searched the whole tree — `src/`, `workers/`,
`packages/`, `android/`, `src-tauri/`, `public/`, `scripts/` and every
`.md` file — for API keys, tokens, passwords, private keys and AWS-style
credentials; checked that no `.env`, keystore, `.pem` or `.key` file is
tracked; and ran the build-time guard `npm run check:secrets` against the
shipped `dist/` (it passed: 48 files, no forbidden value).

**Result: no secret value was found anywhere in the code.** The only
credentials-shaped values in the bundle are the Telegram `api_id` /
`api_hash`, and those are **public app identifiers by design**: every
third-party Telegram client (including Telegram Web) ships its own, they
grant access to no account, and they are documented as intentional in
`vite.config.ts`, `.env.example` and `docs/ARCHITECTURE-V3.md` §14.

Two things that used to be secrets are gone and must stay gone:

- The old Telegram **bot token** was once hardcoded in client code and
  public in git history for ~6.5 months (Feb–Aug 2026); it was exploited
  to rewrite the bot's public profile. It was rotated in @BotFather. The
  current app has **no bot token and no bot at all** — that whole path
  was deleted.
- An R2/S3 key pair was once pasted in chat. It was **never used, never
  stored in any file**, and must be deleted or rotated in the Cloudflare
  dashboard. The public-share flow uses an R2 *binding* instead (see §6),
  so no S3 keys exist anywhere in this project.

The real `.env` file lives only on the owner's machine, is listed in
`.gitignore`, and is never read by any audit or build step. The build
fails if a forbidden secret name (`TELEGRAM_BOT_TOKEN`,
`TELEGRAM_CHAT_ID`, `STREAM_TOKEN_SECRET`, `ADMIN_SECRET`) ever reaches
the shipped bundle — that check runs on every `npm run build`.

**Honest limit:** the old bot token still exists in the *git history* of
the upstream repository (history was deliberately not rewritten, because
GitHub keeps unreachable objects anyway). It is rotated, so it opens
nothing — but do not claim the history is clean.

## 3. Content Security Policy (checked)

The deployed app sends a narrow CSP (`vercel.json` and `public/_headers`,
same policy; the Windows app carries its own copy in
`src-tauri/tauri.conf.json`):

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval';
style-src 'self'; img-src 'self' data: blob:;
media-src 'self' blob:; font-src 'self' data:;
connect-src 'self' wss://*.web.telegram.org https://hcloud-share.guptahariom049.workers.dev;
frame-src 'self'; worker-src 'self'; manifest-src 'self';
object-src 'none'; base-uri 'self'; form-action 'self';
frame-ancestors 'none'; upgrade-insecure-requests
```

In plain language: scripts, styles, images and workers may only come
from HCloud itself; the app may only talk to Telegram and to its own
share Worker; no plugins (`object-src 'none'`); no page may frame HCloud
(`frame-ancestors 'none'`, plus `X-Frame-Options: DENY`), so clickjacking
is blocked; `nosniff`, HSTS (2 years, preload) and a Permissions-Policy
that disables camera, microphone, geolocation, payment and USB are also
sent. The only eval-like allowance is `'wasm-unsafe-eval'`, which the
Telegram MTProto WebAssembly module needs to run — scripts themselves
are still `'self'` only. Pinned by `src/test/csp.test.ts`.

## 4. The session lock — PIN encryption (checked in code and tests)

When the owner sets a PIN, the Telegram session keys stored on the
device are encrypted. The details, all verified in
`src/lib/sessionLock.ts` and `src/lib/encryptedStorage.ts`:

- **KDF:** PBKDF2-HMAC-SHA-256, **600,000 iterations** (the OWASP 2023
  recommendation), 16-byte random salt per lock.
- **Cipher:** AES-256-GCM, fresh 12-byte random IV per seal; the GCM tag
  is the integrity check and the wrong-PIN detector.
- **Key handling:** the derived key is imported **non-extractable** — page
  JavaScript can use it but can never read the raw bytes out. The PIN
  itself is never stored, not even hashed. Only `{version, kdf,
  iterations, salt, verifier}` is stored, in a dedicated IndexedDB
  database (`hcloud-session-lock`); the verifier is a seal of 32 zero
  bytes, which proves a PIN without any session data existing.
- **Lock behaviour:** while locked, session reads return nothing and
  writes throw; a stored row that cannot be opened throws
  `WrongPinError` instead of returning empty (returning empty would make
  the client handshake a replacement key and destroy the locked
  session). Sign-out still works while locked. Pinned by
  `src/test/sessionLock.test.ts` (36 tests) and
  `src/test/sessionLockStore.test.ts`.

**Lost PIN = sign in again.** There is no reset, no recovery question,
no back door — by design. The app says so on the setup screen: *"If you
forget this PIN, this device signs out and you sign in again with a QR
code. There is no reset."*

**Honest limits (the app says these in Settings too):**

- A 6-digit PIN has only ~20 bits of entropy. At 600k PBKDF2 iterations
  each guess costs a fraction of a second — that stops a casual thief
  who copies the device's data, not a determined attacker with a GPU
  farm. The setup screen says so and offers a passphrase (8+ characters)
  for real strength.
- The lock protects data **at rest**. It does not protect a running,
  unlocked session, a device with malware, or Telegram's servers.
- **File contents, thumbnails and the file list stay plaintext** on the
  device. Only the session/auth keys are PIN-encrypted. The Settings
  screen states this in plain words.

## 5. Share links (checked in code and tests)

There are two kinds of link, and they are different on purpose.

**Same-account links** (`https://hcloud.pages.dev/app/share#s=<token>`).
The token is a 22-character base64url string holding 128 random bits
(`crypto.getRandomValues`, `src/pages/shareView.ts`). It lives in the
URL **fragment** (`#s=…`), which browsers never send to any server, so
the token is never transmitted. The link only works on a device signed
into the *same* Telegram account; the share record in the owner's
channel is the authority, so revoking the record kills the link on every
device at once. New links default to **30 days** expiry (7 / 30 / 90
offered; "no expiry" is an explicit opt-in, never the default). Moving
a shared file to Trash revokes its links immediately, and restoring the
file does **not** revive them. Pinned by `src/test/shareView.test.ts`.

**Public links** (`https://hcloud-share.guptahariom049.workers.dev/f/<key>`).
Anyone with the link can open the file with no account — that is the
point — so the protections are: a 128-bit random key (22-char
base64url, `crypto.getRandomValues` in `workers/hcloud-share.js`);
**30-day expiry enforced on every GET** (expired objects are deleted
the first time they are noticed and answer 410); **revocable** — only
the owner holds the separate 128-bit revoke token, and a wrong token
gets 403; **100 MB per file** (the Workers free-plan request limit,
enforced by the Worker with 413 and by the app before uploading);
`Cache-Control: no-store` on every response, so a revoked link stops
working at once instead of lingering in a cache; and **no list
endpoint** — keys cannot be enumerated, only guessed, and 128 bits
cannot be guessed. Pinned by `src/test/shareWorker.test.ts` and
`src/test/publicShare.test.ts`.

**In-app stream URLs** are short-lived capabilities too: a token bound
to one file, 60-minute sliding window, in-memory only (dies with the
page), capped at 1,000 entries, and killed immediately when the file is
trashed (`src/lib/streamToken.ts`). They are not authentication — any
script on the same origin can mint one — the honest claim is only that
a leaked or stale URL stops working quickly.

## 6. The share Worker and the R2 bucket (checked in code; live behaviour spot-checked earlier)

The Worker (`workers/hcloud-share.js`) is the only server piece:

- **CORS allow-list** (exact origins, no wildcards, no reflected
  `Origin`): `https://hcloud.pages.dev`, local dev
  (`http://127.0.0.1:5173`, `http://localhost:5173`), and the native
  shells `https://tauri.localhost`, `https://localhost`,
  `capacitor://localhost`. Any other origin gets **no**
  `Access-Control-Allow-Origin` header — a browser will not expose the
  response to it. Verified by test, including an `https://evil.example`
  probe.
- **Range support:** single-part `bytes=` ranges, 206 with correct
  `Content-Range` / `Content-Length`, 416 with `bytes */total` when
  unsatisfiable, suffix and open-ended ranges included — so audio/video
  stream and seek instead of downloading whole.
- **Preview, not download:** a browser visit gets a small dependency-free
  preview page (image / audio / video / PDF / generic card); the raw
  bytes are served `inline` with the correct Content-Type. The filename
  is HTML-escaped everywhere it is printed, and the Content-Type rule
  trusts a specific stored type but replaces a generic
  `application/octet-stream` with the extension's type. `?download=1`
  is the only forced download.
- **R2 bucket `hcloud-shares` is private.** There is no public bucket
  URL and no `r2.dev` public access anywhere in the code; the only way
  in is the Worker's R2 binding (`SHARES`), and there are no S3 keys in
  the flow at all. **Not proven from this audit alone:** the bucket's
  dashboard-side "public access" setting was recorded as private when
  it was created (worklog, 27 Nov 2026) but was not re-checked in the
  Cloudflare dashboard during this audit — that is a 30-second dashboard
  check, not a code claim.

**Honest limit:** `POST /share` has no login — it cannot, because the
app has no accounts and any HCloud user must be able to create a link.
That means anyone who finds the Worker URL can upload files up to
100 MB each and fill the bucket's 10 GB free tier, which would stop
legitimate shares until the owner deletes objects. There is no billing
exposure (free tier, no card attached to the Worker path), but there is
no per-IP rate limit either. This is the one deliberate hole in the
Worker, and it is disclosed here rather than hidden.

## 7. Signing of the APK and the Windows installer — PLAIN LIMITATION

- **Android APK (v1.2.3): signed with a debug key**, not a release key.
  The key is a locally generated debug keystore (certificate
  `6573f58a…`), shared across v1.2.1–v1.2.3 so updates install over each
  other. `android/app/build.gradle` only applies a release signing
  config when `ANDROID_KEYSTORE_PATH` and friends are set in the
  environment; without them a release build stays unsigned. The app is
  **not on the Play Store** and has never been through Play signing.
- **Windows EXE (v1.2.0, NSIS): unsigned.** There is no code-signing
  certificate and no signing step in `src-tauri/tauri.conf.json`.
  Windows SmartScreen will warn on first run; users must click through.

What this means in plain language: the binaries prove *which key*
signed them, not *who* the author is. A user cannot tell from the
signature alone that an APK/EXE really came from Hariom — they have to
trust the download link itself. Do not claim the apps are "verified" or
"trusted by Google/Microsoft". A proper release key (kept offline, with
its password out of the repo) and, for Windows, a code-signing
certificate are the real fix, and they cost money and setup the project
has not done yet.

## 8. Known honest limits (already disclosed in the app)

- File contents, thumbnails and the file index remain **plaintext** on
  the device — only the session/auth keys are PIN-encrypted (§4).
- **14 files** recovered from the owner's channel have **no stored
  checksum**, so their contents cannot be verified. The app shows the
  live count in the Files view and says so on each file's details; those
  files stay unverifiable until they are re-uploaded with a checksum.
- Expired public-share objects are deleted **lazily** — only when
  someone first tries to open them after expiry. Until then they sit in
  the bucket (invisible, unservable, but present).
- The service worker serves stream URLs only for GET/HEAD and only for
  live stream tokens; anything else gets a 405/opaque error by design.
- Live behaviour that was **not** re-proven in this audit: real media
  playback and seeking from a public link on a real phone, real-device
  PIN-unlock behaviour, and the Cloudflare dashboard state of the R2
  bucket (§6). The claims above are code-verified and test-verified;
  device behaviour still needs the owner's own test.

## 9. What changed in this audit

- **One real bug, fixed:** `POST /share` called `decodeURIComponent`
  directly on the `X-Filename` header. A malformed value (a bare `%`)
  threw `URIError` and turned the whole request into a 500. The Worker
  now falls back to the filename `"file"` instead
  (`workers/hcloud-share.js`, `decodeFilename()`). Test-first: a new
  test in `src/test/shareWorker.test.ts` failed with the `URIError`
  before the fix and passes after it.
- **Nothing else needed a code change.** Every other area above was
  verified as designed; the findings are disclosures (debug signing,
  plaintext content, unauthenticated share upload, lazy expiry
  cleanup), not fixes.
- Gate after the fix: `npm run verify` did **NOT** pass end to end —
  it stopped at the Vitest step (typecheck, core typecheck and ESLint
  all passed first). Full run: **1855/1857 passed, 2 failed**. Neither
  failure is from this audit's change (it touches only
  `workers/hcloud-share.js` and `src/test/shareWorker.test.ts`):
  (1) `androidAppShell.test.ts` failed mid-run because another track
  (T5, phone-OTP default) was editing `SignInPage.tsx` in the same
  shared tree at the same time — re-run after its implementation
  landed: **19/19 green**. (2) `webPlayback.test.ts` — "the progressive
  path actually reads through the reader when no fetchRange is
  injected" — times out at the 5 s limit (10.3 s in isolation), a
  pre-existing failure unrelated to this audit; it belongs to its
  owning track, not to T7, and was left untouched. All 9
  security-relevant suites re-run after the fix: **120/120 green**
  (shareWorker 15/15 incl. the new test, publicShare, publicShareFlow,
  shareView, sessionLock, sessionLockStore, csp, streamToken,
  checkBundleSecrets). `check-bundle-secrets` on `dist/` also run
  directly: OK, 48 files, no forbidden value.
- Note on counts: the full run totalled 1857 tests, not 1850, because
  other tracks added tests to the shared tree while this audit ran
  (baseline 1849 + 1 new T7 test + 7 from concurrent work).

## 10. Verdict

**Defensible — with the limits above stated out loud.** The architecture
(no server, no password database, no bot token), the secret hygiene
(build-time guard, no secret in the tree), the narrowed CSP, the
PIN encryption (PBKDF2 600k + AES-256-GCM, non-extractable key), and the
share-link design (128-bit tokens, 30-day expiry, revocation, private
R2) are all real and checkable, and an examiner can verify each one
from the file paths named here. The honest weaknesses are the debug
signing, the plaintext file content, the 6-digit PIN's ~20 bits of
entropy, the unauthenticated share-upload endpoint, and the 14
checksum-less files — all disclosed in the app or above. Present it
that way: lead with what is proven, name the limits before anyone asks,
and do not claim anything marked "not proven".
