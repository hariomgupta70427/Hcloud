# HCloud — Credentials Rotation Plan (AFTER EXAMS)

**Status:** PLAN ONLY — nothing has been rotated, revoked, re-authenticated, or
touched. This document is a runbook for later.

**When to run it:** after the Minor Project presentation on **3 Dec 2026** at the
earliest — ideally after the end-semester exams finish (last paper 26 Dec 2026).
Never run it the day before a demo or presentation: Step 3 signs every device
out, and a rotation done wrong leaves the live demo dead until someone re-signs
in with a QR code. Budget a quiet hour with all three platforms (web, Android
APK, Windows EXE) in hand, plus the official Telegram app on his phone.

**Sources for this plan (no `.env` was read):** `.env.example`, `vite.config.ts`,
`DEPLOY.md`, `SECURITY.md`, `docs/ARCHITECTURE-V3.md` §14, `workers/hcloud-share.js`,
`src/lib/mtprotoPort.ts`, `src/lib/sessionLock.ts`, `src/lib/publicShare.ts`,
`HCLOUD-PEAK-WORKLOG.md` (Batch 4A), `windows-round3-progress.md`, and the
Cloudflare connector doc (`~/workspace/custom-connectors/custom.cloudflare/`).

---

## 1. Inventory — what credentials exist, and where each one lives

| # | Credential | Where it lives | What it unlocks |
|---|------------|----------------|-----------------|
| A | Telegram **API ID + API hash** (one pair, from my.telegram.org/apps) | Local `.env` (gitignored, never committed); baked into the client bundle at build time by `vite.config.ts` (`define`) — so it is inside `dist/`, inside the APK, and inside the Windows EXE | Identifies the HCloud app to Telegram. **By design these are public app identifiers, not secrets** (see `docs/ARCHITECTURE-V3.md` §14 and `.env.example`): they grant access to **no account**. Every third-party Telegram client ships its own pair in the open. |
| B | Telegram **MTProto session** — one auth key (256 bytes) per Telegram DC, per device | On each device separately, in IndexedDB database `hcloud-mtproto`, store `authKeys` (via mtcute's `IdbStorage`). Web = browser profile; Android = Capacitor WebView storage; Windows = Tauri/WebView2 app data. Optionally sealed at rest by the PIN lock (see F) | **This is the real credential.** Whoever holds a device's auth keys owns that Telegram account's session until the session is terminated server-side. There is no server-side HCloud session — the session *is* these keys. |
| C | **R2 S3 key pair** (Access Key ID + Secret) | **Nowhere in the app, repo, or any config.** It was pasted in chat on 27 Nov 2026 and was never used, copied, or stored (worklog Batch 4A). It exists only in Cloudflare's dashboard (R2 → Manage R2 API Tokens) and in that chat message | Would grant direct S3-style access to the R2 account if still valid. The app does not need it: the Worker reaches the bucket through an R2 **binding** (`SHARES` → `hcloud-shares`), with no keys anywhere in the flow. |
| D | **Cloudflare API token** (Pages Edit + Account Read) | Held by Muse's **registered connection** (`custom.cloudflare`); the real value is swapped in only on approved requests to `api.cloudflare.com`. It was **never pasted in chat, never written in a file, and never put in a command or log** | Deploys the Pages site and manages the Worker / R2 bucket via the API. |
| E | Public-share **link keys + revoke tokens** | Per link, 128-bit random (22-char base64url). The key is in the link URL; the revoke token is stored only in the owner's `localStorage` (`hcloud-public-shares`) on the device that created the link | Each opens/revokes **one** shared file in the private `hcloud-shares` bucket. Not a shared credential — there is nothing account-wide to rotate. |
| F | Session-lock **PIN / passphrase** | **Not stored anywhere**, not even hashed. Only a verifier record lives in IndexedDB database `hcloud-session-lock` (`{v, kdf, iterations, salt, verifier}`); the derived key lives only in the worker's memory while unlocked | Locks the stored auth keys (B) at rest on that device (PBKDF2-HMAC-SHA-256, 600,000 iterations + AES-256-GCM). A 6-digit PIN is a lock against casual theft, not a determined offline attacker. |

**Deleted already — do not chase:** the old Telegram **bot token** (hardcoded in client code Feb–Aug 2026, exploited once, rotated in @BotFather; see `SECURITY.md` — history deliberately not rewritten). `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `STREAM_TOKEN_SECRET`, `FIREBASE_*`, `VITE_UPLOAD_SERVER_URL` are all deleted with their subsystems; `npm run build` fails if any of them reaches `dist/`.

---

## 2. What rotates, and what does NOT

### ROTATES

1. **(C) R2 S3 key pair — delete it in the Cloudflare dashboard.** It was
   exposed in chat, so it must be treated as compromised even though it was
   never used. This is the only item where exposure is *known*.
2. **(A) Telegram API ID + API hash — create a new app pair, switch to it.**
   Rotation here is hygiene, not emergency: the pair is public by design and
   grants access to no account. The reason to rotate it at all is that the
   pair has been sitting in a bundle and a local `.env` since the project
   started, and a fresh pair is cheap. It is **not** urgent.
3. **(B) Telegram MTProto session — terminate it server-side, then sign in
   fresh on each device.** This is the rotation that actually changes who can
   use the account. It is also the only step that signs everything out.

### DOES NOT ROTATE

- **(D) Cloudflare API token — NO rotation needed.** It was never exposed:
  it is a registered connection, never pasted in chat, never written to a file
  or log. **Rotate it only if exposure is ever found** (e.g. the token value
  appears in a chat message, a file, or a log). If that happens, revoke it in
  the Cloudflare dashboard (My Profile → API Tokens), create a replacement
  with the same scopes (Pages Edit + Account Read), and re-register the
  `custom.cloudflare` connection — the app itself is untouched, only the
  deploy helpers stop working until the connection is re-registered.
- **(E) Public-share link keys / revoke tokens — no rotation.** They are
  per-link, not account-wide. Existing links keep working across the whole
  rotation. If one link leaks, revoke *that link* (Details pane → Revoke, or
  `POST /revoke` with its key + revoke token); never touch the bucket.
- **(F) Session-lock PIN — no rotation needed.** It is not stored anywhere.
  Change it only if he wants a stronger passphrase (Settings → Session lock).
  Note: losing the PIN means signing in again with the QR — that is by design.
- **Worker code, R2 bucket, R2 binding — no secrets in them, nothing to
  rotate.** The Worker (`workers/hcloud-share.js`) holds no keys at all.
  Do not "fix" this by adding S3 keys to the Worker — that would be a
  regression, not a hardening.

---

## 3. The order — the safe sequence

The rule: **cheapest / zero-blast-radius first, sign-out last, and never
delete the old thing until the new thing is verified working.**

| Step | What | Why this position |
|------|------|-------------------|
| **0** | **Prep** (below) | Nothing breaks in prep. |
| **1** | **Delete the R2 S3 key pair** (dashboard only) | Zero blast radius — nothing uses it. Proves the dashboard path works before touching anything live. |
| **2** | **Rotate the Telegram API ID + hash** (new app → rebuild all three platforms → redeploy → verify → only then delete the old app) | Keeps the demo working at every point: the old pair keeps working until the old app is deleted, and the new pair is verified before the old one goes. |
| **3** | **Rotate the Telegram session** (terminate server-side → re-sign-in on web, then APK, then EXE) | Signs everything out, so it goes last — after the new API pair is already proven, so re-sign-in happens exactly once, against the new pair. |

### Step 0 — Prep (do this first, breaks nothing)

- [ ] Confirm the date: after 3 Dec 2026, not the day before any demo.
- [ ] Have in hand: his phone with the official Telegram app (needed for
      session termination and for QR sign-in), the web app open at
      `https://hcloud.pages.dev`, the Android APK installed, the Windows EXE
      installed.
- [ ] Note the current state before touching anything: on web, open Account /
      profile and note the file count (e.g. "1 file · 1.78 MB") and the
      Telegram username shown. This is the "known good" to compare against
      after each step.
- [ ] If a session-lock PIN is set on any device, **remove it first**
      (Settings → Session lock → Remove PIN). Reason: if the session is
      terminated while a lock envelope exists, the next boot shows a lock
      screen for a session that no longer exists, and the only way out is
      "Forget locked session". Removing the PIN first avoids the orphaned
      lock screen. Re-enable it after Step 3.
- [ ] List the public-share links that matter: on the device that created
      them, Details pane → public link section. Copy the URLs somewhere safe
      (they are not secrets, they are just links). They should all survive
      the rotation — this list is the check.

### Step 1 — Delete the R2 S3 key pair (dashboard only, ~5 min)

1. Sign in to the Cloudflare dashboard **in his own browser** (never the
   cloud browser).
2. R2 → Manage R2 API Tokens → find the token created around 27 Nov 2026
   (the one whose pair was pasted in chat) → **Delete** it.
   - If no token from that date is listed, it was already deleted — note
     that and move on. Do **not** delete any other token.
   - **Do NOT delete the `hcloud-shares` bucket.** Deleting the bucket
     destroys every public share link permanently. The bucket is not a
     credential.
3. Verify: nothing in the app changes. Open the web app — files still listed.
   Create a test public link (any small file → Details → Create public link)
   and open it signed-out — it must still load. Revoke the test link after.
   - If anything about public shares broke, the cause is not this step
     (nothing uses these keys) — stop and check the Worker (Step 2's
     checklist, §4), do not "fix" it by creating a new key pair.

### Step 2 — Rotate the Telegram API ID + hash (~30–45 min incl. rebuilds)

1. Go to **my.telegram.org/apps** in his own browser, signed in as his
   Telegram account. Create a **new** app (any name, e.g. "HCloud 2") and
   copy the new API ID + API hash.
   - **Do NOT delete the old app yet.** The old pair is the rollback.
2. Put the new pair in the local `.env` (`TELEGRAM_API_ID`,
   `TELEGRAM_API_HASH`). Do not paste the values into chat, a doc, or a log.
   - Note: the values are app identifiers, not account credentials — but
     there is still no reason to scatter them.
3. Rebuild + redeploy **web**: `npm run build` (the build's secret scan must
   pass — it fails the build if a deleted secret reaches `dist/`), then
   deploy the `dist/` folder to Cloudflare Pages with the established route
   (`cf_pages.py deploy <account-id> hcloud <dist-dir>`; account ID
   `858819055faa0ac4f449e3ec5d10d45a` is recorded in the worklog Batch 4A).
   - Caveat: `DEPLOY.md` still describes a Vercel setup. The live site is
     Cloudflare Pages via direct upload, and the API pair is baked into the
     bundle at build time — there is no Pages dashboard env-var step. If the
     deploy route has changed since Nov 2026, follow the current worklog /
     connector doc, not `DEPLOY.md`.
4. Rebuild the **Android APK** and **Windows EXE** from the same source (the
   pair is baked into their bundled `dist/` too), and install them.
5. Verify (full checklist in §4, checks 2a–2c). **Existing sessions are
   expected to survive this step**: auth keys are per-DC keys, not bound to
   the app ID, so a signed-in device should stay signed in after the new
   build loads. If any platform asks to sign in again, that is the expected
   fallback, not a failure — sign in with the QR and move on.
6. Only after all three platforms are verified on the new pair: delete the
   **old** app at my.telegram.org/apps.

### Step 3 — Rotate the Telegram session (~15 min + re-sign-ins)

1. On his phone, open the **official Telegram app** → Settings → Devices
   (or Privacy → Active Sessions). Find the session(s) named **HCloud** /
   the sessions from his devices — **terminate only those**.
   - **Do NOT terminate his main Telegram session on his phone**, and do not
     use "Terminate all other sessions" unless he means to sign out of
     Telegram everywhere. Terminating the wrong session signs him out of
     Telegram itself on that device.
   - Alternative / belt-and-braces: in HCloud on each device, Settings →
     Sign out. That deletes the local keys (`resetLocalSession`: worker
     disposes its client, deletes its own IndexedDB, mounts a fresh client)
     but does **not** invalidate the keys server-side — a copied key could
     still be used until Telegram expires it. Server-side termination from
     the official app is the step that actually rotates the session; local
     sign-out alone is not rotation.
2. Re-sign-in **one platform at a time, verifying each before moving on**:
   **web first, then APK, then Windows EXE.** Each sign-in is QR (or phone
   code) in that app. After each sign-in, run that platform's checks (§4).
3. Re-enable the session-lock PIN if it was removed in Step 0 (Settings →
   Session lock), on each device where he wants it.

---

## 4. Verify-nothing-breaks checklist

Run the checks after **each** step (not just at the end). If a check fails,
stop — do not start the next step. Rollback for that step is in §5.

### After Step 1 (R2 key deletion)

- [ ] **1a. Web still loads signed-in:** `https://hcloud.pages.dev` → /app
      shows the same files and counts as Step 0. No sign-in prompt.
- [ ] **1b. Public share still works:** create a test public link (small
      file, Details → Create public link) → open the link in a signed-out /
      private browser window → file previews or downloads (200, correct
      type). Then revoke it (Details → Revoke) → the same link now 404s.
- [ ] **1c. No Worker redeploy needed:** this step changes no Worker code
      and no binding. If 1b passed, do not redeploy anything.

### After Step 2 (new API ID + hash) — run on all three platforms

- [ ] **2a. Web:** hard-refresh `https://hcloud.pages.dev`. Confirm the new
      build is live (build fingerprint: the app logs `__BUILD_SHA__` /
      `__BUILD_TIME__` — a stale tab holding the old bundle is a known trap;
      close the tab and open a fresh one). Sign-in state: still signed in
      (expected), or sign-in prompt → sign in with QR (acceptable fallback).
      File list, counts, and profile match Step 0.
- [ ] **2b. APK:** install the rebuilt APK, open it. Same checks: signed in
      (or QR sign-in), same files/counts, Account page renders.
- [ ] **2c. Windows EXE:** install/run the rebuilt build. Same checks.
- [ ] **2d. Upload/download round-trip (web is enough here):** upload a
      small test file → it appears in the file list → download it → bytes
      match (same size; open it). Delete the test file after (and confirm it
      stays deleted after a reload — the trash flow from Batch 4I).
- [ ] **2e. Public share still works:** repeat 1b with a fresh test link
      (create → signed-out open → revoke → 404).
- [ ] **2f. 30-day expiry still enforced:** the fresh link's `expiresAt`
      must be ~30 days from now (check the Details pane / the `/share`
      response). Full 30-day expiry cannot be waited out — the 410 path is
      covered by the Worker's code and by `src/test/shareWorker.test.ts`
      (expired object → 410 + lazy delete). If `expiresAt` is wrong (missing
      or not ~30 days out), stop: the Worker or the client regressed.
- [ ] **2g. Only then delete the old my.telegram.org app.**

### After Step 3 (session termination + re-sign-in) — run per platform as you go

- [ ] **3a. Web re-auth:** after terminating the HCloud session(s), the web
      app must show the sign-in page (QR / phone). Sign in with QR. Profile
      (`getMe()` name/username/photo) matches, file list and counts match
      Step 0. **No files are lost by this step — files live in the Telegram
      channel, not on the device; the local index rebuilds from the channel.**
- [ ] **3b. APK re-auth:** same — sign-in page → QR → same profile, files,
      counts. Auto-sync status reads correctly.
- [ ] **3c. Windows EXE re-auth:** same — sign-in → same profile, files,
      counts. Watched-folder sync (if configured) still lists its folders;
      re-add a folder only if it is missing, and verify a test file dropped
      in it syncs.
- [ ] **3d. Upload/download round-trip** (repeat 2d on web).
- [ ] **3e. Public share still works** (repeat 1b) — public shares are
      independent of the Telegram session, so they must be unaffected. If a
      previously created link 404s, the bucket was touched by mistake — see
      §5.
- [ ] **3f. 30-day expiry** (repeat 2f on a fresh link).
- [ ] **3g. Session-lock PIN** re-enabled where wanted; lock the app once
      and unlock with the PIN to prove it works; a wrong PIN must stay
      locked.
- [ ] **3h. Old session is really dead:** in the official Telegram app →
      Devices, no HCloud session from before the rotation remains. Any
      session with a pre-rotation start time is a sign the termination
      missed one — terminate it and re-check.

### Worker spot-checks (curl, only if a share check fails — not routine)

The Worker is `https://hcloud-share.guptahariom049.workers.dev`
(`workers/hcloud-share.js`, R2 binding `SHARES` → bucket `hcloud-shares`).
Known-good behaviour, live-verified 27–29 Nov 2026: unknown key → 404;
`POST /share` → 201 with `{url, key, revokeToken, expiresAt, filename,
size}`; signed-out `GET /f/:key` → 200 inline with correct Content-Type and
`Cache-Control: no-store`; `Range: bytes=0-9` → 206 with correct
`Content-Range`; out-of-range → 416; wrong-token revoke → 403; real revoke
→ `{"ok":true}`; GET after revoke → 404; expired → 410. If any of these
differ, the Worker (not the credential) changed — redeploy from
`workers/hcloud-share.js` via the established route
(`cf_r2.py upload-worker <account-id> hcloud-share workers/hcloud-share.js
hcloud-shares`) and re-run the probes, revoking every probe afterwards so
nothing is left in the bucket.

---

## 5. What breaks if done wrong — failure modes and rollback

| # | Mistake | What happens | Rollback / fix |
|---|---------|--------------|----------------|
| 1 | **Terminate the session (Step 3) without re-signing in** | All three platforms show the sign-in page; the live demo is dead until someone signs in. Files are **not** lost (they live in the Telegram channel). | Sign in again with QR on each platform. That is the whole fix — but it needs his phone and a few minutes per device, which is why Step 3 is last and never before a demo. |
| 2 | **Terminate the wrong Telegram session** (e.g. his phone's main Telegram, or "Terminate all") | He is signed out of Telegram itself on that device, not just HCloud. | Sign back into the official Telegram app (phone code). Then re-sign-in to HCloud. Annoying, not destructive. |
| 3 | **Delete the old my.telegram.org app before the new build is verified** (Step 2) | Any platform still running the old bundle can no longer sign in (new sign-ins fail; existing sessions usually survive, but a signed-out device cannot get back in). | Recreate the app / restore the old pair in `.env`, rebuild, redeploy, reinstall. That is why the old app is deleted only after §4 checks 2a–2c pass. |
| 4 | **Rotate the API pair but forget to rebuild one platform** (e.g. ship a new web build, old APK) | Mixed builds: the forgotten platform keeps working on the old pair until the old app is deleted — then it breaks with no warning. | Rebuild the missed platform from the same source and reinstall. Verify its build fingerprint before deleting the old app. |
| 5 | **Delete the R2 bucket instead of the S3 key pair** (Step 1) | Every public share link 404s permanently and irreversibly; the revoke tokens and `localStorage` records become useless. The Telegram files are unaffected. | **No rollback.** This is the one irreversible mistake in the plan. Double-check the dashboard screen says "API Tokens", not "Buckets", before confirming. |
| 6 | **Rotate the R2 keys and then "update the Worker" with new S3 keys** | The Worker does not use S3 keys (binding only). Adding keys / secrets to the Worker is dead config at best; at worst it creates a secret that can leak. | Remove the added secret/binding and redeploy the Worker from `workers/hcloud-share.js`. No Worker redeploy is needed for any step in this plan unless a share check fails. |
| 7 | **Rotate the Cloudflare API token without re-registering the connection** | No user-facing breakage — the app keeps running. Only deploys and Worker/R2 management via the helpers stop working (401/403) until the connection is re-registered. | Re-register `custom.cloudflare` with the new token (same scopes: Pages Edit + Account Read). Only relevant if the token is ever rotated (§2, "does not rotate"). |
| 8 | **Session terminated while a PIN lock is set, PIN then forgotten** | Lock screen for a session that no longer exists; the PIN cannot be recovered (it is never stored). | On the lock screen use "Forget locked session" (or Settings → sign out path), then sign in fresh with QR. Files are unaffected. |
| 9 | **Re-sign-in with the wrong Telegram account** (e.g. a second account on his phone) | HCloud shows the wrong account's files — or an empty drive. Looks like data loss; it is not. | Sign out in HCloud and sign in again with the correct account's QR. (Precedent: the Hashnode sign-in landed on the wrong Google account; the fix is always "check which account is signed in before doing anything".) |
| 10 | **Stale bundle / stale tab after redeploy** | The old bundle keeps running in an open tab and the verification looks like it passed against new code when it did not. | Close the tab, open a fresh one, and check the build fingerprint (`__BUILD_SHA__` / `__BUILD_TIME__`) before trusting any check. Same for APK/EXE: confirm the installed version is the rebuilt one. |

### The one-line summary of the whole plan

> Delete the unused R2 keys first (nothing can break), then swap the Telegram
> app pair with the old one kept as rollback until all three platforms are
> verified, then — and only then — terminate the Telegram session and sign in
> fresh on web, APK, and EXE. The Cloudflare token does not rotate. If any
> check fails, stop, roll back that step, and do not start the next one.

---

*Plan prepared 30 Nov 2026. Not executed. No credential was read, rotated,
revoked, or touched; `.env` was not opened. Re-check the deploy route and
the connector doc at execution time — if either has changed since Nov 2026,
follow the current version, not this plan's snapshot.*
