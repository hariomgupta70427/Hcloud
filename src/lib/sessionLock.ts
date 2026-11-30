/**
 * Track A — S0 session encryption at rest (SHIPPED).
 *
 * ── Design deviation from the spike — FROZEN ───────────────────────────────
 * The spike (`spikes/phase0/s0/sessionLock.ts`) sealed the auth keys
 * THEMSELVES into an envelope (`keys: [{dc, iv, data}]`) stored in the
 * dedicated lock DB. The SHIPPED design keeps the keys packed INSIDE
 * mtcute's own stores instead: each stored value becomes
 * iv(12 bytes) || AES-GCM ciphertext+tag, the same Uint8Array shape
 * mtcute already stores, so `set` stays O(1) and no whole-envelope
 * rewrite happens per key change. This module therefore provides the
 * per-value seal/open primitives (`sealAuthKey` / `openAuthKey`) plus
 * the lock record that lives in the dedicated `hcloud-session-lock` DB
 * (`src/lib/sessionLockStore.ts`): ONLY {v, kdf, iterations, salt,
 * verifier}, where verifier = base64(iv || AES-GCM(derivedKey, 32 zero
 * bytes)) — it proves a PIN without any auth rows existing.
 * Security properties are identical to the spike (same KDF, same
 * cipher, same PIN policy); operational properties are better.
 *
 * ── What this is ────────────────────────────────────────────────────────────
 * The mtcute session is one auth-key byte string per Telegram DC (256
 * bytes each), persisted plaintext by mtcute's `IdbStorage` in the
 * `hcloud-mtproto` IndexedDB database (`authKeys` store, one row per
 * DC). Anyone who copies that database — stolen phone, copied browser
 * profile / app-data folder — currently owns the Telegram account.
 * This module seals those bytes under a key derived from a user-chosen
 * PIN, so the stored copy is ciphertext. The encrypting wrapper that
 * applies it is `src/lib/encryptedStorage.ts`.
 *
 * ── Crypto choices (justified in spikes/phase0/s0/S0-REPORT.md §2) ─────────
 *   KDF    PBKDF2-HMAC-SHA-256, 600,000 iterations (OWASP 2023
 *          recommendation for PBKDF2-HMAC-SHA-256), 16-byte random salt.
 *          WebCrypto native — zero new dependencies, works in the page
 *          AND in a SharedWorker, no WASM, no CSP change.
 *   Cipher AES-256-GCM, fresh 12-byte random IV per seal. The GCM tag is
 *          the integrity check AND the wrong-PIN detector: a wrong PIN
 *          or a flipped bit both fail authentication, and the two cases
 *          are cryptographically indistinguishable — so they share one
 *          error (`WrongPinError`).
 *   Key    The derived key is imported non-extractable: it can encrypt
 *          and decrypt, but `exportKey` fails, so page JS can never read
 *          the raw key bytes out of WebCrypto. The PIN itself is never
 *          stored, not even hashed; the salt is public by design (it
 *          only stops precomputation, it is not a secret).
 *
 * ── No Buffer ───────────────────────────────────────────────────────────────
 * `vite.config.ts` deliberately has NO Buffer polyfill (it broke QR
 * login). The spike used `Buffer.from` for base64; this module uses
 * browser-safe `btoa`/`atob` helpers instead, so it works in the page,
 * in a SharedWorker, and in Node tests alike.
 *
 * ── Honest limits (also in the report) ──────────────────────────────────────
 *   • A 6-digit PIN has ~20 bits of entropy. PBKDF2 at 600k iterations
 *     makes each guess cost ~0.2–0.5 s on one core — trivial for a GPU
 *     farm, expensive for a casual thief. The PIN is a lock against
 *     casual theft and the copied-folder case, NOT against a determined
 *     offline attacker. The UI must say so and must offer a passphrase
 *     (8+ chars) for users who want real strength.
 *   • This protects data AT REST. It does NOT protect a running,
 *     unlocked session (the derived key lives in worker memory while
 *     unlocked), a device with malware / code execution, or the
 *     Telegram server side.
 *   • Lost PIN = re-login. There is no recovery path by design.
 *   • File content, thumbnails and the file index stay plaintext after
 *     S0 ships — S0 closes the *session* half of audit Critical #1 only.
 */

/**
 * WebCrypto only — no dependencies. The browser, the SharedWorker, and
 * Node 24 all expose `globalThis.crypto.subtle`; this module uses the
 * global directly so it is identical everywhere it runs.
 */
const subtle: SubtleCrypto = globalThis.crypto.subtle;

/** Lock-record format version. Bump when the shape or KDF changes. */
export const ENVELOPE_VERSION = 1;

/** PBKDF2-HMAC-SHA-256 iterations. OWASP Cheat Sheet 2023: 600,000. */
export const CURRENT_ITERATIONS = 600_000;

/** Salt length (bytes). 128 bits — the PBKDF2 norm. */
export const SALT_BYTES = 16;

/** AES-GCM IV length (bytes). 96 bits — the NIST-recommended GCM IV. */
export const IV_BYTES = 12;

/** Derived key length (bits). AES-256. */
const KEY_BITS = 256;

/** AES-GCM authentication tag length (bytes). Appended to the ciphertext. */
const TAG_BYTES = 16;

/** Shortest well-formed packed value: IV + tag + 1 byte of plaintext. */
const MIN_PACKED_BYTES = IV_BYTES + TAG_BYTES + 1;

/** Verifier plaintext length (bytes): 32 zero bytes. */
const VERIFIER_PLAINTEXT_BYTES = 32;

/** Verifier packed length: IV + 32 zero bytes + tag. */
const VERIFIER_PACKED_BYTES = IV_BYTES + VERIFIER_PLAINTEXT_BYTES + TAG_BYTES;

/** Longest PIN/passphrase accepted (chars). Caps KDF input; also a UI bound. */
const MAX_PIN_CHARS = 128;

/** Minimum digit-PIN length. 4 digits = 10,000 guesses = no lock at all. */
const MIN_DIGIT_PIN = 6;

/** Maximum digit-PIN length. Longer digit strings must be a passphrase. */
const MAX_DIGIT_PIN = 12;

/** Minimum passphrase length (non-digit input). */
const MIN_PASSPHRASE = 8;

export class WrongPinError extends Error {
    constructor() {
        // Deliberately one message for both causes: GCM authentication
        // failure cannot distinguish "wrong PIN" from "tampered data", and
        // pretending otherwise would leak which one it was.
        super('Wrong PIN or damaged lock data — the session could not be opened.');
        this.name = 'WrongPinError';
    }
}

export class EnvelopeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'EnvelopeError';
    }
}

/**
 * The stored lock record. JSON-serialisable; this is exactly what lands
 * in IndexedDB (`sessionLock` store in the dedicated `hcloud-session-lock`
 * database — see `src/lib/sessionLockStore.ts`). Salt and parameters are
 * stored in the clear next to the verifier: they are not secrets, and
 * storing them is what makes the record self-describing and upgradeable.
 * The auth keys themselves are NOT here — they live packed inside
 * mtcute's own stores (see the module header).
 */
export interface LockParams {
    v: 1;
    kdf: 'PBKDF2-SHA-256';
    iterations: number;
    /** base64, 16 bytes. */
    salt: string;
    /** base64, 60 bytes: iv || AES-GCM(derivedKey, 32 zero bytes). */
    verifier: string;
}

export interface CreateLockOptions {
    /** Override the iteration count (tests use a low count for speed). */
    iterations?: number;
}

/**
 * PIN policy. Returns `null` when acceptable, else a human-readable reason
 * the UI can show verbatim. Two shapes are accepted:
 *   • digit PIN: 6–12 digits (6 is the floor; 4 is not a lock);
 *   • passphrase: 8+ characters, anything else.
 * The input is NFC-normalised before measuring, so visually identical
 * passphrases typed on different keyboards derive the same key.
 */
export function validatePin(pin: string): string | null {
    if (typeof pin !== 'string') return 'Enter a PIN.';
    const norm = pin.normalize('NFC');
    if (norm.length === 0 || norm.trim().length === 0) return 'Enter a PIN.';
    if (norm.length > MAX_PIN_CHARS) return 'PIN is too long (maximum 128 characters).';
    if (/^\d+$/.test(norm)) {
        if (norm.length < MIN_DIGIT_PIN) {
            return 'PIN must be at least 6 digits — a 4-digit PIN has only 10,000 combinations.';
        }
        if (norm.length > MAX_DIGIT_PIN) {
            return 'A digit PIN is at most 12 digits; use a passphrase for longer.';
        }
        return null;
    }
    if (norm.length < MIN_PASSPHRASE) {
        return 'Passphrase must be at least 8 characters.';
    }
    return null;
}

/**
 * Entropy estimate (bits) for the report/UI honesty copy. Digit PINs are
 * exact (log2(10) per digit); passphrases assume ~4.7 bits/char (Shannon's
 * estimate for printed English) — a rough lower bound, not a promise.
 */
export function pinEntropyBits(pin: string): number {
    const norm = pin.normalize('NFC');
    if (/^\d+$/.test(norm)) return norm.length * Math.log2(10);
    return norm.length * 4.7;
}

/**
 * Browser-safe base64 encode. Chunked so long byte strings do not blow
 * the argument-list limit — and deliberately Buffer-free (see header).
 */
function toBase64(bytes: Uint8Array): string {
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

/** Browser-safe base64 decode. Anything malformed is an EnvelopeError. */
function fromBase64(s: string, what: string): Uint8Array {
    if (
        typeof s !== 'string' ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(s) ||
        s.length % 4 !== 0
    ) {
        throw new EnvelopeError(`Invalid base64 in ${what}.`);
    }
    let binary: string;
    try {
        binary = atob(s);
    } catch {
        throw new EnvelopeError(`Invalid base64 in ${what}.`);
    }
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
}

function encodePin(pin: string): Uint8Array {
    return new TextEncoder().encode(pin.normalize('NFC'));
}

/**
 * Derive the AES-256-GCM key from a PIN. The returned CryptoKey is
 * non-extractable: it can be used, never exported. Callers must not retain
 * the PIN string longer than this call; the key object is the thing to hold.
 */
export async function deriveKey(
    pin: string,
    salt: Uint8Array,
    iterations: number,
): Promise<CryptoKey> {
    const policy = validatePin(pin);
    if (policy) throw new EnvelopeError(policy);
    if (!Number.isInteger(iterations) || iterations < 1) {
        throw new EnvelopeError('Iteration count must be a positive integer.');
    }
    if (!(salt instanceof Uint8Array) || salt.length < SALT_BYTES) {
        throw new EnvelopeError('Salt is too short.');
    }
    const base = await subtle.importKey('raw', encodePin(pin), 'PBKDF2', false, [
        'deriveKey',
    ]);
    return subtle.deriveKey(
        { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
        base,
        { name: 'AES-GCM', length: KEY_BITS },
        false, // non-extractable — see module header
        ['encrypt', 'decrypt'],
    );
}

/**
 * Seal one auth-key (or temp auth-key) value under the held key. The
 * result is iv(12 bytes) || ciphertext || tag — the same Uint8Array
 * shape mtcute already stores, so it drops straight into the
 * `authKeys` / `tempAuthKeys` rows. Each seal gets a fresh random IV,
 * so two seals of the same bytes never look alike.
 */
export async function sealAuthKey(
    key: CryptoKey,
    plaintext: Uint8Array,
): Promise<Uint8Array> {
    if (!(plaintext instanceof Uint8Array) || plaintext.length === 0) {
        throw new EnvelopeError('Nothing to seal: auth key is empty.');
    }
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ciphertext = await subtle.encrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        key,
        plaintext as BufferSource,
    );
    const packed = new Uint8Array(IV_BYTES + ciphertext.byteLength);
    packed.set(iv, 0);
    packed.set(new Uint8Array(ciphertext), IV_BYTES);
    return packed;
}

/**
 * Open one packed value. Throws {@link WrongPinError} on a wrong key *or*
 * any tampering (ciphertext, IV, or salt) — GCM authentication failure is
 * one event, and the caller must not be able to tell which cause it was.
 * Throws {@link EnvelopeError} on a malformed packed value (< 29 bytes).
 * On failure it returns nothing — there is no partial-plaintext path.
 */
export async function openAuthKey(
    key: CryptoKey,
    packed: Uint8Array,
): Promise<Uint8Array> {
    if (!(packed instanceof Uint8Array) || packed.length < MIN_PACKED_BYTES) {
        throw new EnvelopeError('Packed auth key is too short to hold an IV and a GCM tag.');
    }
    const iv = packed.slice(0, IV_BYTES);
    const data = packed.slice(IV_BYTES);
    let plaintext: ArrayBuffer;
    try {
        plaintext = await subtle.decrypt(
            { name: 'AES-GCM', iv: iv as BufferSource },
            key,
            data as BufferSource,
        );
    } catch {
        // Wrong key, flipped ciphertext bit, flipped IV bit, swapped salt:
        // all arrive here as one indistinguishable authentication failure.
        throw new WrongPinError();
    }
    return new Uint8Array(plaintext);
}

/**
 * Create a new lock record under a PIN. Fresh random salt per lock, and
 * the verifier is a fresh seal of 32 zero bytes under the derived key —
 * it proves the PIN later without any auth rows existing. Returns the
 * record AND the derived key, so the caller can seal the existing
 * plaintext keys without deriving twice. The caller persists the record
 * with `writeLockParams` (see `src/lib/sessionLockStore.ts`).
 */
export async function createLockParams(
    pin: string,
    opts: CreateLockOptions = {},
): Promise<{ params: LockParams; key: CryptoKey }> {
    const policy = validatePin(pin);
    if (policy) throw new EnvelopeError(policy);
    const iterations = opts.iterations ?? CURRENT_ITERATIONS;
    if (!Number.isInteger(iterations) || iterations < 1) {
        throw new EnvelopeError('Iteration count must be a positive integer.');
    }
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const key = await deriveKey(pin, salt, iterations);
    const verifierPacked = await sealAuthKey(key, new Uint8Array(VERIFIER_PLAINTEXT_BYTES));
    const params: LockParams = {
        v: 1,
        kdf: 'PBKDF2-SHA-256',
        iterations,
        salt: toBase64(salt),
        verifier: toBase64(verifierPacked),
    };
    return { params, key };
}

/**
 * Verify a PIN against a lock record and return the derived key on
 * success. Throws {@link WrongPinError} on a wrong PIN or a tampered
 * verifier/salt, {@link EnvelopeError} on a structurally invalid record.
 */
export async function verifyLockParams(
    pin: string,
    params: LockParams,
): Promise<CryptoKey> {
    const checked = validateLockParams(params);
    const salt = fromBase64(checked.salt, 'salt');
    const verifierPacked = fromBase64(checked.verifier, 'verifier');
    const key = await deriveKey(pin, salt, checked.iterations);
    const verifierPlain = await openAuthKey(key, verifierPacked);
    if (
        verifierPlain.length !== VERIFIER_PLAINTEXT_BYTES ||
        verifierPlain.some((b) => b !== 0)
    ) {
        // GCM passed, so the key was right — but the verifier is not the
        // 32 zero bytes this version writes. Stored data is inconsistent.
        throw new EnvelopeError('Lock verifier does not match the expected value.');
    }
    return key;
}

/** Structural validation shared by `parseLockParams` and `verifyLockParams`. */
function validateLockParams(params: unknown): LockParams {
    if (typeof params !== 'object' || params === null || Array.isArray(params)) {
        throw new EnvelopeError('Lock data is not an object.');
    }
    const obj = params as Record<string, unknown>;
    if (obj.v !== ENVELOPE_VERSION) {
        throw new EnvelopeError(`Unsupported lock version: ${String(obj.v)}.`);
    }
    if (obj.kdf !== 'PBKDF2-SHA-256') {
        throw new EnvelopeError(`Unsupported KDF: ${String(obj.kdf)}.`);
    }
    if (!Number.isInteger(obj.iterations) || (obj.iterations as number) < 1) {
        throw new EnvelopeError('Lock data has an invalid iteration count.');
    }
    if (typeof obj.salt !== 'string') throw new EnvelopeError('Lock data has no salt.');
    const salt = fromBase64(obj.salt, 'salt');
    if (salt.length !== SALT_BYTES) throw new EnvelopeError('Salt must be 16 bytes.');
    if (typeof obj.verifier !== 'string') {
        throw new EnvelopeError('Lock data has no verifier.');
    }
    const verifier = fromBase64(obj.verifier, 'verifier');
    if (verifier.length !== VERIFIER_PACKED_BYTES) {
        throw new EnvelopeError('Verifier must be 60 bytes (IV + 32 zero bytes + GCM tag).');
    }
    return {
        v: 1,
        kdf: 'PBKDF2-SHA-256',
        iterations: obj.iterations as number,
        salt: obj.salt,
        verifier: obj.verifier,
    };
}

/** Serialise for storage (the IndexedDB value). */
export function serializeLockParams(params: LockParams): string {
    return JSON.stringify(params);
}

/**
 * Parse + strictly validate stored data. Anything malformed is rejected
 * before any crypto runs — stored data is attacker-controlled data.
 */
export function parseLockParams(serialised: string): LockParams {
    let raw: unknown;
    try {
        raw = JSON.parse(serialised);
    } catch {
        throw new EnvelopeError('Lock data is not valid JSON.');
    }
    return validateLockParams(raw);
}

/**
 * True when the lock was made with weaker parameters than current (e.g.
 * an older iteration count). The ship plan re-locks opportunistically on
 * a successful unlock when this is true — the user already typed the PIN,
 * so the upgrade costs them nothing.
 */
export function needsReEncrypt(params: LockParams): boolean {
    return params.v !== ENVELOPE_VERSION || params.iterations < CURRENT_ITERATIONS;
}
