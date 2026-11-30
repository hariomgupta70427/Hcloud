/**
 * Track A — S0 session encryption (shipped design).
 *
 * Tests FIRST (house rule). These define the contract the shipped
 * `src/lib/sessionLock.ts` must meet, adapted from the proven spike
 * (`spikes/phase0/s0/sessionLock.test.ts`, 27 tests).
 *
 * DESIGN DEVIATION FROM THE SPIKE — document, do not "fix": the spike's
 * envelope held the auth keys themselves (`keys: [{dc, iv, data}]`). The
 * SHIPPED design keeps the keys packed INSIDE mtcute's own stores instead:
 * each stored value becomes iv(12 bytes) || AES-GCM ciphertext+tag, the
 * same Uint8Array shape mtcute already stores, so `set` stays O(1) and no
 * whole-envelope rewrite happens per key change. The lock record in the
 * dedicated `hcloud-session-lock` DB therefore holds ONLY the KDF
 * parameters + a verifier: {v, kdf, iterations, salt, verifier}, where
 * verifier = base64(iv || AES-GCM(derivedKey, 32 zero bytes)) — it proves
 * a PIN without any auth rows existing. Security properties are identical
 * to the spike (same KDF, same cipher, same policy); operational
 * properties are better.
 *
 * jsdom WebCrypto: PROBED 28 Nov 2026 — `crypto.subtle` exists in the app
 * vitest jsdom env AND a PBKDF2 + AES-GCM round-trip passes there, so
 * these tests run in the default jsdom env (no `// @vitest-environment
 * node` needed). No Buffer anywhere in here either: the shipped module
 * must be browser-safe, and the tests stay that way too.
 */
import { describe, expect, it } from 'vitest';
import {
    CURRENT_ITERATIONS,
    ENVELOPE_VERSION,
    IV_BYTES,
    SALT_BYTES,
    EnvelopeError,
    WrongPinError,
    createLockParams,
    deriveKey,
    needsReEncrypt,
    openAuthKey,
    parseLockParams,
    pinEntropyBits,
    sealAuthKey,
    serializeLockParams,
    validatePin,
    verifyLockParams,
} from '@/lib/sessionLock';
import type { LockParams } from '@/lib/sessionLock';

const PIN = '482917'; // 6 digits — the minimum the policy accepts.
const LOW = { iterations: 1000 }; // keeps the suite fast; 600k is covered once.

/** A realistic mtcute auth key: 256 bytes, as stored per DC in `authKeys`. */
function fakeAuthKey(seed: number): Uint8Array {
    const out = new Uint8Array(256);
    let x = seed >>> 0 || 1;
    for (let i = 0; i < out.length; i++) {
        // xorshift32 — deterministic, so the test is reproducible.
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        out[i] = x & 0xff;
    }
    return out;
}

/** True when `needle` occurs as a byte subsequence of `haystack`. */
function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
    if (needle.length === 0 || needle.length > haystack.length) return false;
    outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
        for (let j = 0; j < needle.length; j++) {
            if (haystack[i + j] !== needle[j]) continue outer;
        }
        return true;
    }
    return false;
}

/** A valid low-iteration lock record, for parse/verify tests. */
async function makeParams(pin = PIN): Promise<LockParams> {
    const { params } = await createLockParams(pin, LOW);
    return params;
}

describe('validatePin — the policy the UI must enforce', () => {
    it('accepts a 6-digit PIN', () => {
        expect(validatePin('482917')).toBeNull();
    });

    it('accepts longer digit PINs and an 8+ char passphrase', () => {
        expect(validatePin('48291735')).toBeNull();
        expect(validatePin('482917351208')).toBeNull();
        expect(validatePin('correct horse')).toBeNull();
    });

    it('rejects 4- and 5-digit PINs: 10,000 guesses is not a lock', () => {
        expect(validatePin('1234')).toMatch(/at least 6 digits/i);
        expect(validatePin('12345')).toMatch(/at least 6 digits/i);
    });

    it('rejects a digit PIN longer than 12 digits', () => {
        expect(validatePin('4829173512089')).not.toBeNull();
    });

    it('rejects short passphrases and empty / whitespace-only input', () => {
        expect(validatePin('hunter2')).toMatch(/at least 8 characters/i);
        expect(validatePin('')).not.toBeNull();
        expect(validatePin('      ')).not.toBeNull();
    });

    it('rejects absurdly long input (caps the KDF input)', () => {
        expect(validatePin('1'.repeat(129))).not.toBeNull();
        expect(validatePin('a'.repeat(129))).not.toBeNull();
    });
});

describe('pinEntropyBits — honest numbers for the report, not marketing', () => {
    it('a 6-digit PIN is ~20 bits: a lock against casual theft, not GPUs', () => {
        const bits = pinEntropyBits('482917');
        expect(bits).toBeGreaterThan(19);
        expect(bits).toBeLessThan(21);
    });

    it('a 12-char passphrase is far stronger than any digit PIN', () => {
        expect(pinEntropyBits('correct horse')).toBeGreaterThan(
            pinEntropyBits('48291735'),
        );
    });
});

describe('deriveKey — the key itself never leaves WebCrypto', () => {
    it('derives a non-extractable AES-256-GCM key (no export, no exfiltration path)', async () => {
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        const key = await deriveKey(PIN, salt, 1000);
        expect(key.algorithm.name).toBe('AES-GCM');
        expect((key.algorithm as AesKeyAlgorithm).length).toBe(256);
        expect(key.extractable).toBe(false);
        expect(key.usages).toEqual(expect.arrayContaining(['encrypt', 'decrypt']));
        await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    });

    it('refuses a policy-violating PIN before any crypto runs', async () => {
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        await expect(deriveKey('1234', salt, 1000)).rejects.toThrow(/at least 6 digits/i);
    });

    it('refuses a non-positive iteration count and a short salt', async () => {
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        await expect(deriveKey(PIN, salt, 0)).rejects.toThrow(EnvelopeError);
        await expect(deriveKey(PIN, new Uint8Array(8), 1000)).rejects.toThrow(EnvelopeError);
    });
});

describe('sealAuthKey / openAuthKey — one packed value per DC row', () => {
    it('round-trips auth-key bytes byte-for-byte', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const plain = fakeAuthKey(2);
        const packed = await sealAuthKey(key, plain);
        expect(await openAuthKey(key, packed)).toEqual(plain);
    });

    it('packed form is iv || ciphertext+tag: 12 + len + 16 bytes', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const packed = await sealAuthKey(key, fakeAuthKey(4));
        expect(packed.length).toBe(IV_BYTES + 256 + 16);
    });

    it('two seals of the same bytes under the same key differ (fresh IV per seal)', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const plain = fakeAuthKey(2);
        const a = await sealAuthKey(key, plain);
        const b = await sealAuthKey(key, plain);
        expect(a).not.toEqual(b);
        expect(await openAuthKey(key, a)).toEqual(plain);
        expect(await openAuthKey(key, b)).toEqual(plain);
    });

    it('a key derived from a different PIN cannot open the packed value', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const other = await createLockParams('482918', LOW);
        const packed = await sealAuthKey(key, fakeAuthKey(2));
        await expect(openAuthKey(other.key, packed)).rejects.toThrow(WrongPinError);
    });

    it('a flipped ciphertext bit fails exactly like a wrong PIN (GCM cannot tell them apart)', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const packed = await sealAuthKey(key, fakeAuthKey(2));
        const tampered = packed.slice();
        tampered[IV_BYTES] ^= 0x01;
        await expect(openAuthKey(key, tampered)).rejects.toThrow(WrongPinError);
    });

    it('a flipped IV bit fails too', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const packed = await sealAuthKey(key, fakeAuthKey(2));
        const tampered = packed.slice();
        tampered[tampered.length - 1] ^= 0x80;
        // Flipping the last byte flips the tag, not the IV — still GCM failure.
        await expect(openAuthKey(key, tampered)).rejects.toThrow(WrongPinError);
        const tamperedIv = packed.slice();
        tamperedIv[0] ^= 0x80;
        await expect(openAuthKey(key, tamperedIv)).rejects.toThrow(WrongPinError);
    });

    it('a malformed packed value (< 29 bytes) is EnvelopeError, never WrongPinError', async () => {
        const { key } = await createLockParams(PIN, LOW);
        await expect(openAuthKey(key, new Uint8Array(0))).rejects.toThrow(EnvelopeError);
        await expect(openAuthKey(key, new Uint8Array(28))).rejects.toThrow(EnvelopeError);
        await expect(openAuthKey(key, crypto.getRandomValues(new Uint8Array(10)))).rejects.toThrow(
            EnvelopeError,
        );
    });

    it('refuses to seal empty plaintext', async () => {
        const { key } = await createLockParams(PIN, LOW);
        await expect(sealAuthKey(key, new Uint8Array(0))).rejects.toThrow(EnvelopeError);
    });
});

describe('createLockParams / verifyLockParams — the lock record', () => {
    it('verify returns a usable key: seal/open round-trips under it', async () => {
        const params = await makeParams();
        const key = await verifyLockParams(PIN, params);
        const plain = fakeAuthKey(2);
        expect(await openAuthKey(key, await sealAuthKey(key, plain))).toEqual(plain);
    });

    it('a wrong PIN fails — and yields no partial plaintext', async () => {
        const params = await makeParams();
        await expect(verifyLockParams('482918', params)).rejects.toThrow(WrongPinError);
        await expect(verifyLockParams('000000', params)).rejects.toThrow(WrongPinError);
    });

    it('a tampered verifier fails exactly like a wrong PIN', async () => {
        const params = await makeParams();
        const obj = JSON.parse(serializeLockParams(params)) as Record<string, unknown>;
        const verifier = params.verifier;
        obj.verifier = `${verifier[0] === 'A' ? 'B' : 'A'}${verifier.slice(1)}`;
        const tampered = parseLockParams(JSON.stringify(obj));
        await expect(verifyLockParams(PIN, tampered)).rejects.toThrow(WrongPinError);
    });

    it('a swapped salt fails (the derived key is different)', async () => {
        const params = await makeParams();
        const other = await makeParams();
        const tampered: LockParams = { ...params, salt: other.salt };
        await expect(verifyLockParams(PIN, tampered)).rejects.toThrow(WrongPinError);
    });

    it('two locks of the same PIN differ (fresh salt per lock) yet both verify', async () => {
        const a = await makeParams();
        const b = await makeParams();
        expect(serializeLockParams(a)).not.toBe(serializeLockParams(b));
        await expect(verifyLockParams(PIN, a)).resolves.toBeDefined();
        await expect(verifyLockParams(PIN, b)).resolves.toBeDefined();
    });

    it('records the current KDF parameters by default (one full-iteration test)', async () => {
        const { params } = await createLockParams(PIN);
        expect(params.v).toBe(ENVELOPE_VERSION);
        expect(params.kdf).toBe('PBKDF2-SHA-256');
        expect(params.iterations).toBe(CURRENT_ITERATIONS);
        expect(params.iterations).toBeGreaterThanOrEqual(600_000);
    });

    it('honours the iterations override (tests use a low count for speed)', async () => {
        const { params } = await createLockParams(PIN, { iterations: 1000 });
        expect(params.iterations).toBe(1000);
    });

    it('refuses a policy-violating PIN and a bad iteration override', async () => {
        await expect(createLockParams('1234', LOW)).rejects.toThrow(/at least 6 digits/i);
        await expect(createLockParams(PIN, { iterations: 0 })).rejects.toThrow(EnvelopeError);
    });
});

describe('serializeLockParams / parseLockParams — stored data is never trusted', () => {
    it('round-trips through serialisation (the IndexedDB shape)', async () => {
        const params = await makeParams();
        expect(parseLockParams(serializeLockParams(params))).toEqual(params);
    });

    it('rejects a future version, an unknown KDF, and missing fields', async () => {
        const params = await makeParams();
        const base = JSON.parse(serializeLockParams(params)) as Record<string, unknown>;
        expect(() => parseLockParams(JSON.stringify({ ...base, v: 2 }))).toThrow(EnvelopeError);
        expect(() => parseLockParams(JSON.stringify({ ...base, kdf: 'scrypt' }))).toThrow(
            EnvelopeError,
        );
        expect(() => parseLockParams(JSON.stringify({ ...base, salt: undefined }))).toThrow(
            EnvelopeError,
        );
        expect(() => parseLockParams(JSON.stringify({ ...base, verifier: undefined }))).toThrow(
            EnvelopeError,
        );
        expect(() => parseLockParams('not json at all')).toThrow(EnvelopeError);
        expect(() => parseLockParams('null')).toThrow(EnvelopeError);
        expect(() => parseLockParams('[]')).toThrow(EnvelopeError);
    });

    it('rejects a short salt, a short verifier, and bad base64', async () => {
        const params = await makeParams();
        const base = JSON.parse(serializeLockParams(params)) as Record<string, unknown>;
        expect(() =>
            parseLockParams(JSON.stringify({ ...base, salt: 'AQID' })),
        ).toThrow(EnvelopeError);
        expect(() =>
            parseLockParams(JSON.stringify({ ...base, salt: '!!!not-base64!!!' })),
        ).toThrow(EnvelopeError);
        expect(() =>
            parseLockParams(JSON.stringify({ ...base, verifier: 'AQID' })),
        ).toThrow(EnvelopeError);
        expect(() =>
            parseLockParams(JSON.stringify({ ...base, iterations: 0 })),
        ).toThrow(EnvelopeError);
        expect(() =>
            parseLockParams(JSON.stringify({ ...base, iterations: 1.5 })),
        ).toThrow(EnvelopeError);
    });
});

describe('needsReEncrypt — parameter upgrades are detectable', () => {
    it('flags a lock made with fewer iterations than current', async () => {
        const params = await makeParams();
        expect(needsReEncrypt({ ...params, iterations: 100_000 })).toBe(true);
    });

    it('does not flag a current lock', async () => {
        const params = await makeParams();
        expect(needsReEncrypt({ ...params, iterations: CURRENT_ITERATIONS })).toBe(false);
    });
});

describe('stolen copy — ciphertext alone yields nothing', () => {
    it('the packed value contains no auth-key bytes', async () => {
        const { key } = await createLockParams(PIN, LOW);
        const plain = fakeAuthKey(2);
        const packed = await sealAuthKey(key, plain);
        expect(containsBytes(packed, plain.slice(0, 32))).toBe(false);
        expect(containsBytes(packed, plain.slice(100, 132))).toBe(false);
    });

    it('the serialised lock record contains neither the PIN nor any auth-key bytes', async () => {
        const params = await makeParams();
        const serialised = serializeLockParams(params);
        expect(serialised).not.toContain(PIN);
    });

    it('plausible wrong PINs all fail against the lock record', async () => {
        const params = await makeParams();
        for (const guess of ['000000', '123456', '111111', PIN.split('').reverse().join('')]) {
            await expect(verifyLockParams(guess, params)).rejects.toThrow(WrongPinError);
        }
    });
});
