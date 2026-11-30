import { describe, it, expect, beforeEach } from 'vitest';
import {
    STREAM_TOKEN_TTL_MS,
    clearStreamTokens,
    mintStreamToken,
    revokeStreamTokens,
    validateStreamToken,
} from '@/lib/streamToken';

/**
 * Stream tokens (audit #8): a stream URL is a capability, not just an
 * address. Same-origin + opaque ids was the only mitigation — any tab, any
 * script, any copied URL could read any file. A minted token is bound to one
 * manifest, lives 60 minutes (sliding), and dies with the page (the registry
 * is in-memory, never persisted). It does NOT authenticate: same-origin code
 * can mint its own token, and a token copied within its window still works.
 * That limit is stated in the module comment, not hidden.
 */
describe('stream tokens', () => {
    beforeEach(() => clearStreamTokens());

    it('mints a 22-char base64url token, different every time', () => {
        const a = mintStreamToken('mf-1', 1_000_000);
        const b = mintStreamToken('mf-1', 1_000_000);
        expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
        expect(b).toMatch(/^[A-Za-z0-9_-]{22}$/);
        expect(a).not.toBe(b);
    });

    it('validates a minted token for its own manifest only', () => {
        const token = mintStreamToken('mf-1', 1_000_000);
        expect(validateStreamToken(token, 'mf-1', 1_000_000)).toBe(true);
        expect(validateStreamToken(token, 'mf-2', 1_000_000)).toBe(false);
        expect(validateStreamToken('not-a-token', 'mf-1', 1_000_000)).toBe(false);
    });

    it('expires 60 minutes after the last use (sliding window)', () => {
        const token = mintStreamToken('mf-1', 1_000_000);
        expect(validateStreamToken(token, 'mf-1', 1_000_000 + STREAM_TOKEN_TTL_MS - 1)).toBe(true);
        // That validation refreshed the window: 60 more minutes from here.
        expect(validateStreamToken(token, 'mf-1', 1_000_000 + 2 * STREAM_TOKEN_TTL_MS - 2)).toBe(true);
        expect(validateStreamToken(token, 'mf-1', 1_000_000 + 3 * STREAM_TOKEN_TTL_MS)).toBe(false);
    });

    it('expires an unused token after 60 minutes', () => {
        const token = mintStreamToken('mf-1', 1_000_000);
        expect(validateStreamToken(token, 'mf-1', 1_000_000 + STREAM_TOKEN_TTL_MS)).toBe(false);
    });

    it('revokes every token for a manifest (trash)', () => {
        const a = mintStreamToken('mf-1', 1_000_000);
        const b = mintStreamToken('mf-1', 1_000_000);
        const c = mintStreamToken('mf-2', 1_000_000);
        revokeStreamTokens('mf-1');
        expect(validateStreamToken(a, 'mf-1', 1_000_000)).toBe(false);
        expect(validateStreamToken(b, 'mf-1', 1_000_000)).toBe(false);
        expect(validateStreamToken(c, 'mf-2', 1_000_000)).toBe(true);
    });

    it('caps the registry: minting past the cap evicts the oldest token', () => {
        const first = mintStreamToken('mf-0', 1_000_000);
        for (let i = 1; i <= 1000; i++) mintStreamToken(`mf-${i}`, 1_000_000);
        expect(validateStreamToken(first, 'mf-0', 1_000_000)).toBe(false);
    });
});
