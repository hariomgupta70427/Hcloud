/**
 * Spike S0 — PIN-derived encryption for the mtcute session at rest.
 *
 * PROTOTYPE ONLY. Nothing in this folder is imported by the app; the ship plan
 * (what changes in src/, the worker, and Settings) is in S0-REPORT.md.
 *
 * ── What this is ────────────────────────────────────────────────────────────
 * The mtcute session is one auth-key byte string per Telegram DC (256 bytes
 * each), persisted plaintext by mtcute's `IdbStorage` in the `hcloud-mtproto`
 * IndexedDB database (`authKeys` store, one row per DC). Anyone who copies
 * that database — stolen phone, copied browser profile / app-data folder —
 * currently owns the Telegram account. This module seals those bytes under a
 * key derived from a user-chosen PIN, so the stored copy is ciphertext.
 *
 * ── Crypto choices (justified in S0-REPORT.md §2) ──────────────────────────
 *   KDF    PBKDF2-HMAC-SHA-256, 600,000 iterations (OWASP 2023 recommendation
 *          for PBKDF2-HMAC-SHA-256), 16-byte random salt. WebCrypto native —
 *          zero new dependencies, works in the page AND in a SharedWorker,
 *          no WASM, no CSP change. Argon2id would be stronger per guess
 *          (memory-hard) but needs a WASM library + loader + CSP work; it is
 *          the documented upgrade path, not v1.
 *   Cipher AES-256-GCM, fresh 12-byte random IV per DC record. The GCM tag
 *          is the integrity check AND the wrong-PIN detector: a wrong PIN or
 *          a flipped bit both fail authentication, and the two cases are
 *          cryptographically indistinguishable — so they share one error.
 *   Key    The derived key is imported non-extractable: it can encrypt and
 *          decrypt, but `exportKey` fails, so page JS can never read the raw
 *          key bytes out of WebCrypto. The PIN itself is never stored, not
 *          even hashed; the salt is public by design (it only stops
 *          precomputation, it is not a secret).
 *
 * ── What is encrypted, and what is NOT ──────────────────────────────────────
 *   IN   auth-key bytes per DC (the credential). Temp auth keys go through
 *        the same path when the storage wrapper is built — same bytes, same
 *        shape — but this prototype only models the long-lived keys.
 *   OUT  Everything else in `hcloud-mtproto` (cached self user id, peer ids,
 *        ref-messages): identifiers, not credentials — they say WHO you are,
 *        they do not let anyone BE you. OUT: file content, thumbnails and
 *        the file index (`hcloud-manifests`, `hcloud-account-state`): they
 *        reveal filenames, not the account. Encrypting them is a separate,
 *        larger feature (it changes sharing/thumbnails); the session is the
 *        gate, so it comes first.
 *
 * ── Honest limits (also in the report) ──────────────────────────────────────
 *   • A 6-digit PIN has ~20 bits of entropy. PBKDF2 at 600k iterations makes
 *     each guess cost ~0.2–0.5 s on one core, so all 10^6 six-digit PINs cost
 *     ~60–140 core-hours single-core — trivial for a GPU farm, expensive for
 *     a casual thief. The PIN is a lock against casual theft and the
 *     copied-folder case, NOT against a determined offline attacker. The UI
 *     must say so and must offer a passphrase (8+ chars) for users who want
 *     real strength.
 *   • This protects data AT REST. It does NOT protect a running, unlocked
 *     session (the derived key lives in worker memory while unlocked), a
 *     device with malware / code execution, or the Telegram server side.
 *   • Lost PIN = re-login. There is no recovery path by design: anything
 *     that could recover the key without the PIN would also let a thief
 *     recover it. The ship plan must say this in the UI before enabling.
 */
/**
 * WebCrypto only — no dependencies. The browser, the SharedWorker, and
 * Node 24 all expose `globalThis.crypto.subtle`; this module uses the
 * global directly so the shipped copy is byte-identical to the spike.
 */
const subtle: SubtleCrypto = globalThis.crypto.subtle;

/** Envelope format version. Bump when the shape or KDF changes. */
export const ENVELOPE_VERSION = 1;

/** PBKDF2-HMAC-SHA-256 iterations. OWASP Cheat Sheet 2023: 600,000. */
export const CURRENT_ITERATIONS = 600_000;

/** Salt length (bytes). 128 bits — the PBKDF2 norm. */
export const SALT_BYTES = 16;

/** AES-GCM IV length (bytes). 96 bits — the NIST-recommended GCM IV. */
export const IV_BYTES = 12;

/** Derived key length (bits). AES-256. */
const KEY_BITS = 256;

/** Longest PIN/passphrase accepted (chars). Caps KDF input; also a UI bound. */
const MAX_PIN_CHARS = 128;

/** Minimum digit-PIN length. 4 digits = 10,000 guesses = no lock at all. */
const MIN_DIGIT_PIN = 6;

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

/** One DC's auth key, sealed. `data` is ciphertext + 16-byte GCM tag. */
export interface EncryptedDcKey {
    /** Telegram DC id, e.g. 2 or 4. */
    dc: number;
    /** base64, 12 bytes. Fresh random per record, per encryption. */
    iv: string;
    /** base64, ciphertext || tag. */
    data: string;
}

/**
 * The stored lock record. JSON-serialisable; this is exactly what lands in
 * IndexedDB (proposed store: `sessionLock` in a dedicated `hcloud-session-lock`
 * database — see S0-REPORT.md §5). Salt and parameters are stored in the
 * clear next to the ciphertext: they are not secrets, and storing them is
 * what makes the envelope self-describing and upgradeable.
 */
export interface SessionLockEnvelope {
    v: 1;
    kdf: 'PBKDF2-SHA-256';
    iterations: number;
    /** base64, 16 bytes. */
    salt: string;
    keys: EncryptedDcKey[];
    /** ISO timestamp, for audit/debugging only — never trusted. */
    createdAt: string;
}

export interface EncryptOptions {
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
        if (norm.length > 12) return 'A digit PIN is at most 12 digits; use a passphrase for longer.';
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

function toBase64(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString('base64');
}

function fromBase64(s: string, what: string): Uint8Array {
    if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
        throw new EnvelopeError(`Invalid base64 in ${what}.`);
    }
    return new Uint8Array(Buffer.from(s, 'base64'));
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
    if (salt.length < SALT_BYTES) {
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
 * Seal every DC auth key under the PIN. Each DC gets its own fresh IV; the
 * salt is fresh per envelope, so two locks of the same keys under the same
 * PIN are indistinguishable from each other.
 */
export async function encryptSession(
    pin: string,
    keys: Map<number, Uint8Array>,
    opts: EncryptOptions = {},
): Promise<SessionLockEnvelope> {
    const policy = validatePin(pin);
    if (policy) throw new EnvelopeError(policy);
    if (!(keys instanceof Map) || keys.size === 0) {
        throw new EnvelopeError('No session keys to lock.');
    }
    const iterations = opts.iterations ?? CURRENT_ITERATIONS;
    if (!Number.isInteger(iterations) || iterations < 1) {
        throw new EnvelopeError('Iteration count must be a positive integer.');
    }
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const key = await deriveKey(pin, salt, iterations);
    const sealed: EncryptedDcKey[] = [];
    for (const [dc, authKey] of keys) {
        if (!Number.isInteger(dc) || dc < 0) {
            throw new EnvelopeError(`Invalid DC id: ${String(dc)}.`);
        }
        if (!(authKey instanceof Uint8Array) || authKey.length === 0) {
            throw new EnvelopeError(`Empty auth key for DC ${dc}.`);
        }
        const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
        const ciphertext = await subtle.encrypt(
            { name: 'AES-GCM', iv: iv as BufferSource },
            key,
            authKey as BufferSource,
        );
        sealed.push({ dc, iv: toBase64(iv), data: toBase64(new Uint8Array(ciphertext)) });
    }
    return {
        v: 1,
        kdf: 'PBKDF2-SHA-256',
        iterations,
        salt: toBase64(salt),
        keys: sealed,
        createdAt: new Date().toISOString(),
    };
}

/**
 * Open a sealed envelope. Throws {@link WrongPinError} on a wrong PIN *or*
 * any tampering (ciphertext, IV, or salt) — GCM authentication failure is
 * one event, and the caller must not be able to tell which cause it was.
 * Throws {@link EnvelopeError} on structurally invalid stored data.
 * On success returns the auth keys; on failure it returns nothing — there is
 * no partial-plaintext path.
 */
export async function decryptSession(
    pin: string,
    envelope: SessionLockEnvelope,
): Promise<Map<number, Uint8Array>> {
    const env = parseEnvelope(serializeEnvelope(envelope));
    const policy = validatePin(pin);
    if (policy) throw new EnvelopeError(policy);
    const salt = fromBase64(env.salt, 'salt');
    if (salt.length !== SALT_BYTES) {
        throw new EnvelopeError('Salt must be 16 bytes.');
    }
    const key = await deriveKey(pin, salt, env.iterations);
    const out = new Map<number, Uint8Array>();
    for (const record of env.keys) {
        const iv = fromBase64(record.iv, 'IV');
        if (iv.length !== IV_BYTES) throw new EnvelopeError('IV must be 12 bytes.');
        const data = fromBase64(record.data, 'ciphertext');
        let plaintext: ArrayBuffer;
        try {
            plaintext = await subtle.decrypt(
                { name: 'AES-GCM', iv: iv as BufferSource },
                key,
                data as BufferSource,
            );
        } catch {
            // Wrong PIN, flipped ciphertext bit, flipped IV bit, swapped salt:
            // all arrive here as one indistinguishable authentication failure.
            throw new WrongPinError();
        }
        out.set(record.dc, new Uint8Array(plaintext));
    }
    return out;
}

/** Serialise for storage (IndexedDB value or JSON string). */
export function serializeEnvelope(envelope: SessionLockEnvelope): string {
    return JSON.stringify(envelope);
}

/**
 * Parse + strictly validate stored data. Anything malformed is rejected
 * before any crypto runs — stored data is attacker-controlled data.
 */
export function parseEnvelope(serialised: string): SessionLockEnvelope {
    let raw: unknown;
    try {
        raw = JSON.parse(serialised);
    } catch {
        throw new EnvelopeError('Lock data is not valid JSON.');
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new EnvelopeError('Lock data is not an object.');
    }
    const obj = raw as Record<string, unknown>;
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
    if (!Array.isArray(obj.keys)) throw new EnvelopeError('Lock data has no keys.');
    const seen = new Set<number>();
    for (const record of obj.keys as Array<Record<string, unknown>>) {
        if (typeof record !== 'object' || record === null) {
            throw new EnvelopeError('Lock data has a malformed key record.');
        }
        if (!Number.isInteger(record.dc) || (record.dc as number) < 0) {
            throw new EnvelopeError('Lock data has an invalid DC id.');
        }
        if (seen.has(record.dc as number)) {
            throw new EnvelopeError(`Duplicate DC id in lock data: ${String(record.dc)}.`);
        }
        seen.add(record.dc as number);
        if (typeof record.iv !== 'string' || typeof record.data !== 'string') {
            throw new EnvelopeError('Lock data key record is missing iv/data.');
        }
        const iv = fromBase64(record.iv, 'IV');
        if (iv.length !== IV_BYTES) throw new EnvelopeError('IV must be 12 bytes.');
        const data = fromBase64(record.data, 'ciphertext');
        if (data.length < 16 + 1) {
            throw new EnvelopeError('Ciphertext is too short to hold a GCM tag.');
        }
    }
    if (typeof obj.createdAt !== 'string') {
        throw new EnvelopeError('Lock data has no creation timestamp.');
    }
    return raw as SessionLockEnvelope;
}

/**
 * True when the envelope was made with weaker parameters than current (e.g.
 * an older iteration count). The ship plan re-locks opportunistically on a
 * successful unlock when this is true — the user already typed the PIN, so
 * the upgrade costs them nothing.
 */
export function needsReEncrypt(envelope: SessionLockEnvelope): boolean {
    return envelope.v !== ENVELOPE_VERSION || envelope.iterations < CURRENT_ITERATIONS;
}

/**
 * Re-lock under a new PIN. Validates the new PIN BEFORE touching the old
 * lock, and verifies the old PIN by decrypting first — so a wrong old PIN
 * or a bad new PIN leaves the original envelope usable and untouched. The
 * caller replaces the stored envelope with the return value only on success.
 */
export async function changePin(
    oldPin: string,
    newPin: string,
    envelope: SessionLockEnvelope,
): Promise<SessionLockEnvelope> {
    const policy = validatePin(newPin);
    if (policy) throw new EnvelopeError(policy);
    const keys = await decryptSession(oldPin, envelope);
    return encryptSession(newPin, keys);
}
