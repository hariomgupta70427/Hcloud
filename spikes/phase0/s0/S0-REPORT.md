# Spike S0 — PIN-derived session encryption at rest

**Date:** 28 Nov 2026 · **Track:** HCloud Phase 0, spike S0 (audit Critical #1, gate for installable apps)
**Status:** PROTOTYPE ONLY — nothing in this folder is imported by the app, nothing shipped.
**Files:** `sessionLock.ts` (implementation), `sessionLock.test.ts` (27 tests),
`vitest.config.ts` (standalone runner). Run: `npx vitest run --config spikes/phase0/s0/vitest.config.ts`
from `~/workspace/hcloud-live`.

---

## 1. The problem, grounded

- The mtcute session is one auth-key byte string (256 bytes) per Telegram DC,
  persisted **plaintext** by mtcute's `IdbStorage` in IndexedDB database
  `hcloud-mtproto`, object store `authKeys`, one row per DC
  (`src/workers/mtprotoWorker.ts` constructs `new IdbStorage('hcloud-mtproto')`;
  `src/lib/mtprotoPort.ts` confirms `MTPROTO_DB_NAME = 'hcloud-mtproto'` and
  reads that store directly in `hasPersistedAuthKey()`).
- Settings says so honestly today (`src/components/SettingsDialog.tsx`):
  "Your Telegram session is stored unencrypted on this device… PIN encryption
  is not built yet."
- The three-platform plan makes this the Phase-0 gate S0
  (`~/workspace/hcloud-platform/PLAN.md` §1, `RESEARCH.md` §5.1 item 2): a
  stolen phone or a copied app-data folder must not hand over the Telegram
  session. User's instruction: security "simple for the end user and not
  compulsory for now" — so the lock is **opt-in**, never forced.

## 2. Design

### 2.1 Envelope (what is stored)

```ts
interface SessionLockEnvelope {
    v: 1;                          // format version — bump on any shape/KDF change
    kdf: 'PBKDF2-SHA-256';
    iterations: number;            // 600,000 (current)
    salt: string;                  // base64, 16 random bytes — stored in the clear
    keys: { dc: number; iv: string; data: string }[];  // per-DC, base64
    createdAt: string;             // ISO, audit only, never trusted
}
```

- **Salt + parameters are stored in the clear next to the ciphertext.** They
  are not secrets: the salt only stops precomputation (rainbow tables), and
  storing the parameters is what makes the envelope self-describing and
  upgradeable (`needsReEncrypt()` flags envelopes made with fewer iterations
  than current, so a successful unlock can re-lock opportunistically at no
  cost to the user — they already typed the PIN).
- **Proposed home:** a dedicated IndexedDB database `hcloud-session-lock`,
  store `sessionLock`, one record. Deliberately *not* inside mtcute's
  `hcloud-mtproto` DB: that DB's schema is owned by mtcute's `IdbStorage`
  driver (version/migrations), and touching it risks breaking the library's
  own upgrades.

### 2.2 Key derivation — PBKDF2, and why not Argon2

| Choice | Value | Justification |
|---|---|---|
| KDF | PBKDF2-HMAC-SHA-256 | WebCrypto native — zero new dependencies, works in the page **and** in a SharedWorker, no WASM, no CSP change |
| Iterations | **600,000** | OWASP Password Storage Cheat Sheet (2023) recommendation for PBKDF2-HMAC-SHA-256 |
| Salt | 16 random bytes (`crypto.getRandomValues`) | PBKDF2 norm (128 bits) |
| Derived key | AES-256-GCM, **non-extractable** | `exportKey` fails by construction — page/worker JS can use the key but never read its raw bytes out of WebCrypto |
| Cipher | AES-256-GCM, fresh 12-byte random IV per DC record | NIST-recommended 96-bit GCM IV; per-record IVs so two DCs (and two locks of the same keys) never share a nonce |
| PIN normalisation | NFC before encoding | Visually identical passphrases typed on different keyboards derive the same key |

**Argon2id was considered and rejected for v1.** It is stronger per guess
(memory-hard — the honest answer to GPU brute force), but: no maintained
browser-native option exists (`argon2-browser` is unmaintained since ~2020;
`hash-wasm` is maintained but adds a ~100 KB WASM payload, an async loader,
and a CSP change — the app just *narrowed* its CSP in Batch 4I, and WASM
needs `wasm-unsafe-eval`). PBKDF2 is already in the platform, already
audited, and costs nothing. **Documented upgrade path:** if the PIN policy
ever moves to passphrase-first, or OWASP raises the iteration floor,
`v` + `needsReEncrypt()` is the migration hook — re-derive under Argon2 on
next unlock and bump the version. Do not pay the dependency/CSP cost before
there is evidence the threat model needs it.

### 2.3 PIN policy

- **Digit PIN: 6–12 digits.** 4 digits is refused outright: 10,000
  combinations is not a lock, it is a delay. The UI must not offer it.
- **Passphrase: 8+ characters**, anything else. Offered alongside the PIN
  for users who want real strength.
- Max 128 characters (caps KDF input).
- `validatePin()` returns a human-readable reason the UI can show verbatim;
  `pinEntropyBits()` gives the honest number (6 digits ≈ 19.9 bits).

### 2.4 What is encrypted — and what is explicitly NOT

| Data | In scope? | Why |
|---|---|---|
| Auth-key bytes per DC (`authKeys`) | **YES — the whole point** | The credential. Whoever holds it *is* the Telegram account. |
| Temp auth keys (`setTemp`/`getTemp`) | YES, same path at ship time | Same shape, same bytes; the storage wrapper (§5) encrypts them identically. Prototype models only the long-lived keys. |
| Cached self user id, peer ids, ref-messages (`kv`, `peers`, `refMessages`) | NO | Identifiers, not credentials. They say *who* you are; they do not let anyone *be* you. |
| File content, thumbnails, file index (`hcloud-manifests`, `hcloud-account-state`) | **NO — separate feature** | They reveal filenames/metadata, not the account. Encrypting them changes sharing/thumbnails and is a larger design; the session is the gate, so it comes first. The audit's "file content plaintext" half of Critical #1 stays open after S0 ships — say so, don't bury it. |
| PIN itself | NEVER stored, not even hashed | There is nothing to steal that verifies guesses faster than the KDF itself. |

### 2.5 Wrong PIN vs tampering — one error, deliberately

AES-GCM authentication failure cannot distinguish "wrong PIN" from "flipped
ciphertext bit" from "swapped salt". The prototype returns one error,
`WrongPinError` ("Wrong PIN or damaged lock data"), for all of them — and
`decryptSession()` returns **nothing** on failure: there is no
partial-plaintext path. Malformed stored data (future version, unknown KDF,
short salt/IV, duplicate DC, bad base64) is rejected by `parseEnvelope()`
*before* any crypto runs, as `EnvelopeError` — stored data is
attacker-controlled data.

### 2.6 Threat model

| Attacker | Protected? | Reason |
|---|---|---|
| Copies the browser profile / app-data folder / IndexedDB files from a **locked, powered-off, or signed-out** device | **YES** | Only ciphertext + public salt/params; see §3.3 for the measured cost |
| Casual snooper on a shared device who opens the app | **YES** | Unlock screen gates the session; no key in memory until the PIN is entered |
| Thief with the device while the app is **unlocked / running** | NO | Derived key lives in worker memory while unlocked — this is at-rest encryption, not a running-process defence |
| Malware / code execution on the device | NO | Can read memory, keylog the PIN, or wait for unlock. No at-rest scheme survives this. |
| Determined offline attacker (GPU farm) vs a **6-digit PIN** | **WEAK — see §3.3** | ~20 bits of entropy. PBKDF2 slows each guess; it does not make 10⁶ guesses infeasible for a GPU rig. The passphrase option is the real answer for this attacker. |
| Telegram server / network attacker | Out of scope | MTProto in transit is Telegram's layer; S0 changes nothing there. |

## 3. Evidence — what ran, where, results

All commands run 28 Nov 2026 from `~/workspace/hcloud-live` (Node v24.22.1,
vitest 4.1.12, shared VM 1.5 CPU).

### 3.1 Spike tests: 27/27 PASS

```
$ npx vitest run --config spikes/phase0/s0/vitest.config.ts
 ✓ spikes/phase0/s0/sessionLock.test.ts (27 tests) 7087ms
 Test Files  1 passed (1)
      Tests  27 passed (27)
   Duration  8.13s
```

Coverage by behaviour (tests were written **before** the implementation):

- **Round-trip:** every DC key byte-for-byte (2 DCs, 256-byte keys);
  through JSON serialisation (the IndexedDB shape); two encryptions of the
  same keys under the same PIN differ (fresh salt + IV) yet both open.
- **Wrong PIN:** `482918` and `000000` both throw `WrongPinError`, no partial
  plaintext.
- **Tamper detection:** flipped ciphertext bit, flipped IV bit, swapped salt
  — all throw `WrongPinError`, exactly like a wrong PIN (as designed, §2.5).
- **Malformed envelope:** future version, unknown KDF, missing salt, non-JSON,
  short salt, short IV, duplicate DC — all throw `EnvelopeError`.
- **PIN change:** re-encrypts with fresh salt/IVs; old PIN stops working, new
  PIN opens; wrong old PIN cannot rotate; policy-violating new PIN is refused
  *before* anything is re-encrypted and the original envelope still opens.
- **Policy:** 6-digit PIN and 8+ char passphrase accepted; 4/5-digit PINs,
  short passphrases, empty/whitespace, >128 chars rejected.
- **Key custody:** derived key is non-extractable (`exportKey('raw')` throws).
- **Parameter upgrades:** envelope at 100,000 iterations flags
  `needsReEncrypt() === true`; current envelope does not.
- **Stolen copy:** serialised envelope contains neither the PIN nor any
  auth-key bytes (checked base64 full + 32-char prefix, and hex prefix);
  plausible wrong PINs (`000000`, `123456`, `111111`, reversed PIN) all fail
  against the re-parsed stolen copy.

### 3.2 Brute-force cost, measured (not asserted)

```
[S0] one PBKDF2(600000) derive: 162.2 ms
[S0] single-core cost to try all 10^6 six-digit PINs: ~45.1 core-hours
```

On this VM one derive costs **~162 ms** (Node 24 / OpenSSL; a desktop browser
is the same order, a low-end phone slower — good for the attacker math, worse
for unlock UX, still well under a second). Single-core, exhausting the whole
6-digit space costs ~45 core-hours. That sounds strong until the GPU caveat:
PBKDF2-SHA-256 parallelises well, so a rig with hundreds of cores cuts it to
minutes–hours. **Honest statement for the UI and the report: a 6-digit PIN
stops the casual thief and the copied-folder case; it does not stop a
determined offline attacker. A passphrase does much better.** This is why the
policy offers a passphrase and why the UI copy (§5.4) must not oversell the
PIN.

### 3.3 Typecheck + lint on the spike files: PASS

```
$ npx tsc --noEmit --strict --target es2022 --module esnext \
    --moduleResolution bundler --skipLibCheck --types node \
    spikes/phase0/s0/sessionLock.ts spikes/phase0/s0/sessionLock.test.ts \
    spikes/phase0/s0/vitest.config.ts
tsc exit: 0
$ npx eslint spikes/phase0/s0/
eslint exit: 0
```

### 3.4 Main gate still green (baseline preserved)

`npm run verify` was run at the end of this spike and **PASSED** (exit 0,
8 executed steps: root + core typecheck, ESLint, Vitest, production build +
bundle-secret scan, licence gate, generated-text scan, scope check; golden
comparison and Gitleaks skipped — no `golden/` dir, no gitleaks binary — as
before). The main suite was then re-run standalone to get the exact count:

```
Test Files  64 passed (64)
     Tests  1081 passed (1081)
```

Baseline **1081/1081 in 64 files confirmed** — unchanged, and the spike
tests were not picked up by the root config, as designed.

## 4. What is still unproven

1. **The storage wrapper against real mtcute.** The ship plan (§5) wraps
   `IdbStorage` so mtcute reads/writes through the encrypting layer. The
   *interface* is grounded — `@mtcute/core` 0.32.1 types verified in this
   spike: `BaseTelegramClient` takes `storage: IMtStorageProvider`, which is
   `{ driver, kv, authKeys }`, and `IAuthKeysRepository` is `{ set, get,
   setTemp, getTemp, deleteByDc, deleteAll }` — a wrapper can implement it.
   But no wrapper has been built or run against a live client yet: the
   "MUST be applied immediately, without batching" contract on `set`, the
   high-level layer's `peers`/`refMessages` repos (present on `IdbStorage`
   beyond the core provider type), and the worker's `rebuild()` path all need
   a real integration test with a signed-in session.
2. **Browser timing on real hardware.** 162 ms is a VM number. Unlock latency
   on a low-end Android phone (the S1 device class) and PBKDF2 inside a
   SharedWorker need measuring before the iteration count is frozen — if a
   phone takes >1 s, the UX (and the "600k is fine" claim) needs revisiting.
3. **Multi-tab lock/unlock semantics.** The key lives in the SharedWorker, so
   unlocking in one tab unlocks all tabs. Locking from one tab must broadcast
   to the others. Designed (§5.3), not built or tested.
4. **Migration on a real signed-in profile.** The plaintext→locked→plaintext
   round-trip is designed with verify-before-delete at each step, but has not
   been run against a live `hcloud-mtproto` DB (that needs a signed-in
   session and is a ship-time test, not a spike test).
5. **File content / thumbnails / index remain plaintext** after S0 ships
   (§2.4). That is a scoped-out decision, not an oversight — but it must stay
   visible as the remaining half of audit Critical #1.

## 5. Ship plan (what would change in the real app)

### 5.1 New code

| File (new) | Contents |
|---|---|
| `src/lib/sessionLock.ts` | This spike's `sessionLock.ts`, minus nothing — it is already browser-identical (global WebCrypto, no Node imports). |
| `src/lib/encryptedStorage.ts` | `SessionLockStorage implements IMtStorageProvider`: wraps a real `IdbStorage`, delegates `driver`/`kv` untouched, replaces `authKeys` with an encrypting repository. `set`/`setTemp` encrypt with the in-memory key; `get`/`getTemp` decrypt; `deleteByDc`/`deleteAll` delete ciphertext. When no key is held (locked), `get` returns `null` and `set` throws a `SessionLockedError` — mtcute must never silently proceed without a session. |
| `src/lib/sessionLockStore.ts` | IndexedDB `hcloud-session-lock` database: read/write/delete the envelope; `hasEnvelope()` for the boot check. |
| `src/components/PinUnlockDialog.tsx` (+ `PinSetupDialog.tsx`) | PIN entry / setup / change / remove UI. Setup shows the lost-PIN warning *before* enabling (§5.4). |
| Tests (ship-time, required) | Wrapper round-trip under `fake-indexeddb` (already a devDep); unlock/lock state machine; migration plaintext→locked→plaintext with verify-before-delete; lost-PIN wipe; `useSession` `'locked'` state; tampered-envelope boot behaviour. |

### 5.2 Changed files

| File | Change |
|---|---|
| `src/workers/mtprotoWorker.ts` | `createClient(storage)` takes a storage provider instead of always building `new IdbStorage(DB_NAME)`. New custom methods: `lockStatus()`, `unlock(pin)` (derives the key **in the worker**, holds the non-extractable `CryptoKey` in worker memory, rebuilds the client on the encrypting storage), `lock()` (drops the key, rebuilds on a locked storage), `setPin(pin)` / `changePin(old, new)` / `removePin(pin)` (migration flows, §5.3). PIN crosses the MessagePort as a string and the reference is dropped after deriving; note the honest limit that a JS string cannot be reliably zeroed. |
| `src/lib/mtprotoPort.ts` | `getMtprotoClient()` gains the locked path: if a lock envelope exists and the worker holds no key, it does **not** create a client — it reports locked. `hasPersistedAuthKey()` gains a locked-aware variant (envelope present ⇒ "session exists but locked"). `resetLocalSession()` also deletes the `hcloud-session-lock` DB, so sign-out never strands a useless envelope. |
| `src/lib/useSession.ts` | New `SessionState`: `{ kind: 'locked' }`. Boot order becomes: (0) lock envelope present and worker key absent → `locked` → PIN screen; (1) no persisted key → signed-out; (2) key exists → connect and prove with `getMe()` (unchanged). |
| `src/components/SettingsDialog.tsx` | Replace the "stored unencrypted… PIN encryption is not built yet" notice with lock status + Enable / Change / Remove PIN. When the lock is on, the notice becomes the honest strength copy (§5.4). |
| `src/pages/SignInPage.tsx` | Update the "stored unencrypted, so sign out on a shared device" detail to reflect the lock when enabled. |
| `src/test/settingsDialog.render.test.ts`, `src/test/batch4i-settings.test.ts` | Update the "stored unencrypted" assertions to the new copy (they currently assert the old wording — these tests *must* change with the feature, not before). |

### 5.3 Migration path (existing plaintext sessions)

- **Enable (opt-in, from Settings, signed-in only):** worker reads plaintext
  auth keys via the inner `IdbStorage` → `encryptSession(pin, keys)` →
  write envelope to `hcloud-session-lock` → **verify by decrypting the
  stored envelope and comparing bytes** → only then `deleteAll()` the
  plaintext `authKeys` rows → rebuild the client on the encrypting storage.
  Any failure before the delete aborts and the session stays plaintext.
- **Disable (signed-in, PIN required):** decrypt envelope → write plaintext
  keys back into `IdbStorage.authKeys` → verify via `get` → delete envelope
  → rebuild on plain storage.
- **Unlock (app start, envelope present):** PIN screen → `unlock(pin)` in
  the worker → on `WrongPinError`, stay locked (in-memory attempt delay
  grows per failure; no auto-wipe — wiping on guesses would let anyone
  destroy the session by guessing). On success, `needsReEncrypt()` →
  opportunistically re-lock at current parameters.
- **Lost PIN (the honest story):** there is no recovery. The only path is
  "Forget this device": delete the envelope (the plaintext keys are already
  gone) → signed-out → re-login via QR. **This must be stated in the UI
  before the user enables the lock, not discovered afterwards.** The Telegram
  account itself is never at risk — only the local session copy is lost.

### 5.4 UX (simple, optional, per the user's instruction)

- Off by default. One toggle in Settings: "Lock session with a PIN".
- Setup: enter PIN twice (or a passphrase) → warning shown first: "If you
  forget this PIN, this device signs out and you sign in again with a QR
  code. There is no reset." → confirm.
- Unlock: one PIN field on app start when locked; nothing else changes.
- Strength copy (do not oversell): "Your session is locked with your PIN.
  It stops someone who copies this device's data from using your Telegram
  account. A short PIN won't stop a determined attacker — use a passphrase
  for stronger protection."
- No PIN is ever synced, backed up, or sent anywhere. The lock is per
  device (consistent with PLAN decision D6: one sign-in per device).

## 6. Go / no-go recommendation

**GO — build the real feature, with the conditions in §5.**

- The crypto is standard (PBKDF2-HMAC-SHA-256 600k + AES-256-GCM), zero new
  dependencies, $0 cost, and the prototype proves the envelope end-to-end:
  27/27 tests, round-trip, wrong-PIN, tamper, stolen-copy, PIN change, and
  non-extractable key custody all pass with measured (not asserted) timings.
- The ship path is concrete and grounded in mtcute 0.32.1's actual storage
  types; the main risk is integration (wrapper vs live client), which is
  exactly what the ship-time tests in §5.1 are for.
- **Conditions:** (1) 6-digit PIN floor + passphrase offered; (2) lost-PIN
  copy shown before enabling; (3) the wrapper approach — never
  decrypt-to-disk on unlock; (4) ship tests including migration and the
  `'locked'` session state; (5) browser verification on a real device,
  including low-end Android unlock timing, before calling it done.
- **NO-GO for claiming the threat model is closed:** a 6-digit PIN does not
  stop a determined offline GPU attacker, and file content / thumbnails /
  index stay plaintext after S0. Both must stay stated honestly in Settings
  and in the report of the shipped feature — S0 closes the *session* half of
  audit Critical #1, which is the Phase-0 gate for installable apps, and
  that gate is what this spike was asked to prove.
