/**
 * Spike S0 — PIN-derived session encryption at rest.
 *
 * Tests FIRST (house rule). These tests define the contract the real feature
 * must meet; the implementation in ./sessionLock.ts is written to satisfy them.
 *
 * What is under test: the pure crypto envelope only — derive a key from a PIN
 * with WebCrypto PBKDF2, seal each DC's mtcute auth-key bytes under AES-256-GCM,
 * and open the envelope again. No IndexedDB, no mtcute, no UI here: the
 * storage wiring is the ship plan (see S0-REPORT.md), not this spike.
 *
 * Run (from ~/workspace/hcloud-live):
 *   npx vitest run --config spikes/phase0/s0/vitest.config.ts
 *
 * The main suite (`npm run verify` / `npm test`) does NOT pick these up:
 * the root vitest config includes only files under src.
 */
import { describe, expect, it } from 'vitest';
import {
    CURRENT_ITERATIONS,
    EnvelopeError,
    WrongPinError,
    changePin,
    decryptSession,
    deriveKey,
    encryptSession,
    needsReEncrypt,
    parseEnvelope,
    pinEntropyBits,
    serializeEnvelope,
    validatePin,
} from './sessionLock';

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

const PIN = '482917'; // 6 digits — the minimum the policy accepts.
const KEYS = new Map<number, Uint8Array>([
    [2, fakeAuthKey(2)],
    [4, fakeAuthKey(4)],
]);

describe('validatePin — the policy the UI must enforce', () => {
    it('accepts a 6-digit PIN', () => {
        expect(validatePin('482917')).toBeNull();
    });

    it('accepts longer digit PINs and an 8+ char passphrase', () => {
        expect(validatePin('48291735')).toBeNull();
        expect(validatePin('correct horse')).toBeNull();
    });

    it('rejects 4- and 5-digit PINs: 10,000 guesses is not a lock', () => {
        expect(validatePin('1234')).toMatch(/at least 6 digits/i);
        expect(validatePin('12345')).toMatch(/at least 6 digits/i);
    });

    it('rejects short passphrases and empty / whitespace-only input', () => {
        expect(validatePin('hunter2')).toMatch(/at least 8 characters/i);
        expect(validatePin('')).not.toBeNull();
        expect(validatePin('      ')).not.toBeNull();
    });

    it('rejects absurdly long input (caps the KDF input)', () => {
        expect(validatePin('1'.repeat(129))).not.toBeNull();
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

describe('encryptSession / decryptSession — round-trip', () => {
    it('round-trips every DC key byte-for-byte', async () => {
        const env = await encryptSession(PIN, KEYS);
        const out = await decryptSession(PIN, env);
        expect(out.size).toBe(KEYS.size);
        for (const [dc, key] of KEYS) {
            expect(out.get(dc)).toEqual(key);
        }
    });

    it('round-trips through JSON serialisation (the IndexedDB shape)', async () => {
        const env = await encryptSession(PIN, KEYS);
        const parsed = parseEnvelope(serializeEnvelope(env));
        const out = await decryptSession(PIN, parsed);
        for (const [dc, key] of KEYS) expect(out.get(dc)).toEqual(key);
    });

    it('two encryptions of the same keys under the same PIN differ (fresh salt + IV)', async () => {
        const a = await encryptSession(PIN, KEYS);
        const b = await encryptSession(PIN, KEYS);
        expect(serializeEnvelope(a)).not.toBe(serializeEnvelope(b));
        // …yet both open.
        expect((await decryptSession(PIN, a)).get(2)).toEqual(KEYS.get(2));
        expect((await decryptSession(PIN, b)).get(2)).toEqual(KEYS.get(2));
    });

    it('refuses to lock an empty key set and a policy-violating PIN', async () => {
        await expect(encryptSession(PIN, new Map())).rejects.toThrow(EnvelopeError);
        await expect(encryptSession('1234', KEYS)).rejects.toThrow(/at least 6 digits/i);
    });

    it('records the KDF parameters in the envelope (no hidden defaults)', async () => {
        const env = await encryptSession(PIN, KEYS);
        expect(env.v).toBe(1);
        expect(env.kdf).toBe('PBKDF2-SHA-256');
        expect(env.iterations).toBe(CURRENT_ITERATIONS);
        expect(env.iterations).toBeGreaterThanOrEqual(600_000);
    });
});

describe('decryptSession — wrong PIN and tampering', () => {
    it('a wrong PIN fails — and yields no partial plaintext', async () => {
        const env = await encryptSession(PIN, KEYS);
        await expect(decryptSession('482918', env)).rejects.toThrow(WrongPinError);
        await expect(decryptSession('000000', env)).rejects.toThrow(WrongPinError);
    });

    it('a flipped ciphertext bit fails exactly like a wrong PIN (GCM cannot tell them apart)', async () => {
        const env = await encryptSession(PIN, KEYS);
        const tampered = structuredClone(env);
        const bytes = Buffer.from(tampered.keys[0].data, 'base64');
        bytes[0] ^= 0x01;
        tampered.keys[0].data = bytes.toString('base64');
        await expect(decryptSession(PIN, tampered)).rejects.toThrow(WrongPinError);
    });

    it('a flipped IV bit fails too', async () => {
        const env = await encryptSession(PIN, KEYS);
        const tampered = structuredClone(env);
        const iv = Buffer.from(tampered.keys[0].iv, 'base64');
        iv[iv.length - 1] ^= 0x80;
        tampered.keys[0].iv = iv.toString('base64');
        await expect(decryptSession(PIN, tampered)).rejects.toThrow(WrongPinError);
    });

    it('a swapped salt fails (the derived key is different)', async () => {
        const env = await encryptSession(PIN, KEYS);
        const other = await encryptSession(PIN, KEYS);
        const tampered = { ...env, salt: other.salt };
        await expect(decryptSession(PIN, tampered)).rejects.toThrow(WrongPinError);
    });
});

describe('parseEnvelope — malformed stored data is rejected, never trusted', () => {
    it('rejects a future version, an unknown KDF, and missing fields', () => {
        const good = serializeEnvelope({
            v: 1,
            kdf: 'PBKDF2-SHA-256',
            iterations: CURRENT_ITERATIONS,
            salt: Buffer.from(new Uint8Array(16)).toString('base64'),
            keys: [],
            createdAt: new Date().toISOString(),
        });
        const base = JSON.parse(good) as Record<string, unknown>;
        expect(() => parseEnvelope(JSON.stringify({ ...base, v: 2 }))).toThrow(EnvelopeError);
        expect(() => parseEnvelope(JSON.stringify({ ...base, kdf: 'scrypt' }))).toThrow(
            EnvelopeError,
        );
        expect(() => parseEnvelope(JSON.stringify({ ...base, salt: undefined }))).toThrow(
            EnvelopeError,
        );
        expect(() => parseEnvelope('not json at all')).toThrow(EnvelopeError);
    });

    it('rejects a short salt, a short IV, and a duplicate DC entry', () => {
        const good = serializeEnvelope({
            v: 1,
            kdf: 'PBKDF2-SHA-256',
            iterations: CURRENT_ITERATIONS,
            salt: Buffer.from(new Uint8Array(16)).toString('base64'),
            keys: [
                {
                    dc: 2,
                    iv: Buffer.from(new Uint8Array(12)).toString('base64'),
                    data: Buffer.from(new Uint8Array(32)).toString('base64'),
                },
            ],
            createdAt: new Date().toISOString(),
        });
        const base = JSON.parse(good) as {
            salt: string;
            keys: Array<{ dc: number; iv: string; data: string }>;
        };
        expect(() =>
            parseEnvelope(JSON.stringify({ ...base, salt: Buffer.from([1, 2, 3]).toString('base64') })),
        ).toThrow(EnvelopeError);
        expect(() =>
            parseEnvelope(
                JSON.stringify({
                    ...base,
                    keys: [{ ...base.keys[0], iv: Buffer.from([1]).toString('base64') }],
                }),
            ),
        ).toThrow(EnvelopeError);
        expect(() =>
            parseEnvelope(JSON.stringify({ ...base, keys: [base.keys[0], base.keys[0]] })),
        ).toThrow(EnvelopeError);
    });
});

describe('changePin — re-lock under a new PIN, old PIN stops working', () => {
    it('re-encrypts with fresh salt/IVs; old PIN fails, new PIN opens', async () => {
        const env = await encryptSession(PIN, KEYS);
        const rotated = await changePin(PIN, '903481', env);
        expect(serializeEnvelope(rotated)).not.toBe(serializeEnvelope(env));
        await expect(decryptSession(PIN, rotated)).rejects.toThrow(WrongPinError);
        const out = await decryptSession('903481', rotated);
        for (const [dc, key] of KEYS) expect(out.get(dc)).toEqual(key);
    });

    it('a wrong old PIN cannot rotate the lock', async () => {
        const env = await encryptSession(PIN, KEYS);
        await expect(changePin('000000', '903481', env)).rejects.toThrow(WrongPinError);
    });

    it('a policy-violating new PIN is refused before anything is re-encrypted', async () => {
        const env = await encryptSession(PIN, KEYS);
        await expect(changePin(PIN, '1234', env)).rejects.toThrow(/at least 6 digits/i);
        // The original envelope is untouched and still opens with the old PIN.
        expect((await decryptSession(PIN, env)).get(2)).toEqual(KEYS.get(2));
    });
});

describe('needsReEncrypt — parameter upgrades are detectable', () => {
    it('flags an envelope made with fewer iterations than current', async () => {
        const env = await encryptSession(PIN, KEYS, { iterations: 100_000 });
        expect(needsReEncrypt(env)).toBe(true);
    });

    it('does not flag a current envelope', async () => {
        const env = await encryptSession(PIN, KEYS);
        expect(needsReEncrypt(env)).toBe(false);
    });
});

describe('deriveKey — the key itself never leaves WebCrypto', () => {
    it('derives a non-extractable AES-GCM key (no export, no exfiltration path)', async () => {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const key = await deriveKey(PIN, salt, CURRENT_ITERATIONS);
        expect(key.algorithm.name).toBe('AES-GCM');
        expect(key.extractable).toBe(false);
        expect(key.usages).toEqual(expect.arrayContaining(['encrypt', 'decrypt']));
        await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    });
});

describe('stolen copy — ciphertext alone yields nothing', () => {
    it('the serialised envelope contains neither the PIN nor any auth-key bytes', async () => {
        const env = await encryptSession(PIN, KEYS);
        const serialised = serializeEnvelope(env);
        // The PIN must never be stored, even hashed, alongside the envelope.
        expect(serialised).not.toContain(PIN);
        // No auth key may appear in any recognisable encoding.
        for (const key of KEYS.values()) {
            const b64 = Buffer.from(key).toString('base64');
            expect(serialised).not.toContain(b64);
            expect(serialised).not.toContain(b64.slice(0, 32));
            const hex = Buffer.from(key).toString('hex');
            expect(serialised).not.toContain(hex.slice(0, 32));
        }
    });

    it('plausible wrong PINs all fail against the stolen copy', async () => {
        const env = await encryptSession(PIN, KEYS);
        const stolen = parseEnvelope(serializeEnvelope(env)); // fresh context, PIN unknown
        for (const guess of ['000000', '123456', '111111', '482917'.split('').reverse().join('')]) {
            await expect(decryptSession(guess, stolen)).rejects.toThrow(WrongPinError);
        }
    });

    it('measures one KDF run so the brute-force cost can be stated honestly', async () => {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const t0 = performance.now();
        await deriveKey(PIN, salt, CURRENT_ITERATIONS);
        const ms = performance.now() - t0;
        // Evidence for the report — printed, not asserted tightly: CI speed varies.
        console.log(`[S0] one PBKDF2(${CURRENT_ITERATIONS}) derive: ${ms.toFixed(1)} ms`);
        console.log(
            `[S0] single-core cost to try all 10^6 six-digit PINs: ~${((ms * 1e6) / 3.6e6).toFixed(1)} core-hours`,
        );
        expect(ms).toBeGreaterThan(0);
        expect(ms).toBeLessThan(10_000);
    });
});
