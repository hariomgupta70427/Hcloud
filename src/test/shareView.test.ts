import { describe, it, expect } from 'vitest';
import { appUrlToInAppPath } from '@/lib/nativeShell';
import {
    DEFAULT_SHARE_EXPIRY_DAYS,
    SHARE_EXPIRY_OPTIONS_DAYS,
    SHARE_PATH,
    checkShare,
    defaultShareExpiry,
    isActiveShare,
    newShareToken,
    openFromSearch,
    parseShareHash,
    revokeSharesForTrashed,
    searchForOpen,
    shareHash,
    shareLinkOrigin,
    shareUrl,
} from '@/pages/shareView';
import type { ShareRecord } from '@/index/fileIndex';

function record(over: Partial<ShareRecord> = {}): ShareRecord {
    return {
        token: 'abc123',
        entryId: 'e1',
        createdAt: '2026-11-06T00:00:00.000Z',
        revokedAt: null,
        expiresAt: null,
        views: 0,
        downloads: 0,
        passwordSalt: null,
        ...over,
    };
}

describe('share tokens', () => {
    it('mints 128-bit base64url tokens (22 chars, no padding, url-safe)', () => {
        const seen = new Set<string>();
        for (let i = 0; i < 50; i++) {
            const t = newShareToken();
            expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
            seen.add(t);
        }
        expect(seen.size).toBe(50); // no collisions in practice
    });

    it('round-trips token -> hash -> token', () => {
        const t = newShareToken();
        expect(parseShareHash(shareHash(t))).toBe(t);
        expect(parseShareHash(`s=${t}`)).toBe(t); // bare form accepted
    });

    it('rejects malformed fragments instead of looking them up', () => {
        expect(parseShareHash('')).toBeNull();
        expect(parseShareHash('#')).toBeNull();
        expect(parseShareHash('#x=abc')).toBeNull();
        expect(parseShareHash('#s=')).toBeNull();
        expect(parseShareHash('#s=short')).toBeNull();
        expect(parseShareHash('#s=has spaces in it........')).toBeNull();
        expect(parseShareHash('#s=abc;DROP TABLE')).toBeNull();
        // 23 chars is not a 128-bit token
        expect(parseShareHash(`#s=${'a'.repeat(23)}`)).toBeNull();
    });

    it('builds the URL with the token in the FRAGMENT, which is never sent to a host', () => {
        const t = newShareToken();
        const url = shareUrl('https://hcloud.example', t);
        expect(url).toBe(`https://hcloud.example${SHARE_PATH}#s=${t}`);
        const u = new URL(url);
        expect(u.pathname).toBe(SHARE_PATH);
        expect(u.search).toBe(''); // nothing in the query — the token is fragment-only
        expect(u.hash).toBe(`#s=${t}`);
    });
});

describe('checkShare', () => {
    const now = Date.parse('2026-11-06T12:00:00.000Z');

    it('accepts a live record', () => {
        expect(checkShare(record(), now)).toEqual({ kind: 'ok' });
        expect(isActiveShare(record(), now)).toBe(true);
    });

    it('refuses a missing record', () => {
        expect(checkShare(null, now).kind).toBe('not-found');
    });

    it('refuses a revoked record even though the token is well-formed', () => {
        const r = record({ revokedAt: '2026-11-06T11:00:00.000Z' });
        expect(checkShare(r, now).kind).toBe('revoked');
        expect(isActiveShare(r, now)).toBe(false);
    });

    it('refuses an expired record, accepts one whose expiry is still ahead', () => {
        expect(checkShare(record({ expiresAt: '2026-11-06T11:00:00.000Z' }), now).kind).toBe('expired');
        expect(checkShare(record({ expiresAt: '2026-11-07T00:00:00.000Z' }), now).kind).toBe('ok');
        // exactly at the expiry instant counts as expired (<=)
        expect(checkShare(record({ expiresAt: '2026-11-06T12:00:00.000Z' }), now).kind).toBe('expired');
    });
});

describe('open deep-link param', () => {
    it('reads ?open=<id> and ignores absence/blank', () => {
        expect(openFromSearch('?open=e1')).toBe('e1');
        expect(openFromSearch('?folder=f1&open=e2')).toBe('e2');
        expect(openFromSearch('?folder=f1')).toBeNull();
        expect(openFromSearch('?open=')).toBeNull();
        expect(openFromSearch('')).toBeNull();
    });

    it('builds the param, url-encoded, with the right separator', () => {
        expect(searchForOpen('e1')).toBe('&open=e1');
        expect(searchForOpen(null)).toBe('');
        expect(searchForOpen('a b')).toBe('&open=a%20b');
    });
});

describe('share expiry default (research D-2026-11-27-C, audit #6)', () => {
    it('new links default to 30 days, not never', () => {
        expect(DEFAULT_SHARE_EXPIRY_DAYS).toBe(30);
        expect(SHARE_EXPIRY_OPTIONS_DAYS).toEqual([7, 30, 90]);
        const now = Date.parse('2026-11-27T12:00:00.000Z');
        expect(defaultShareExpiry(now)).toBe('2026-12-27T12:00:00.000Z');
        // the defaulted link is live now and dead after its expiry
        const r = record({ expiresAt: defaultShareExpiry(now) });
        expect(checkShare(r, now).kind).toBe('ok');
        expect(checkShare(r, Date.parse('2026-12-28T00:00:00.000Z')).kind).toBe('expired');
    });
});

describe('trash disables a share; restore does not revive it (MEGA rule, audit #6)', () => {
    it('revokes every live share of a trashed entry, once, stamped at the trash time', () => {
        const now = Date.parse('2026-11-27T12:00:00.000Z');
        const live = record({ token: 'live-token' });
        const alreadyRevoked = record({ token: 'revoked-token', revokedAt: '2026-11-20T00:00:00.000Z' });
        const expired = record({ token: 'expired-token', expiresAt: '2026-11-01T00:00:00.000Z' });
        const out = revokeSharesForTrashed([live, alreadyRevoked, expired], now);
        expect(out).toHaveLength(1);
        expect(out[0].token).toBe('live-token');
        expect(out[0].revokedAt).toBe('2026-11-27T12:00:00.000Z');
        // the revoked copy no longer resolves
        expect(checkShare(out[0], now).kind).toBe('revoked');
        // and the ORIGINAL record object is untouched (pure function)
        expect(live.revokedAt).toBeNull();
    });

    it('returns nothing when nothing is live', () => {
        expect(revokeSharesForTrashed([], Date.now())).toEqual([]);
    });
});

describe('shareLinkOrigin — a copied link must open in any browser (Windows round 2 item 8)', () => {
    const token = 'AAAAAAAAAAAAAAAAAAAAAA'; // 22-char token, as minted

    it('Tauri desktop mints on the public origin, never tauri.localhost', () => {
        expect(shareLinkOrigin('https://tauri.localhost', true)).toBe('https://hcloud.pages.dev');
        expect(shareUrl(shareLinkOrigin('https://tauri.localhost', true), token)).toBe(
            `https://hcloud.pages.dev/app/share#s=${token}`,
        );
    });

    it('Capacitor Android mints on the public origin, never https://localhost', () => {
        expect(shareLinkOrigin('https://localhost', true)).toBe('https://hcloud.pages.dev');
        expect(shareUrl(shareLinkOrigin('https://localhost', true), token)).toBe(
            `https://hcloud.pages.dev/app/share#s=${token}`,
        );
    });

    it('the web keeps its own origin — production already is the public origin, dev stays local', () => {
        expect(shareLinkOrigin('https://hcloud.pages.dev', false)).toBe('https://hcloud.pages.dev');
        expect(shareLinkOrigin('http://localhost:5173', false)).toBe('http://localhost:5173');
    });

    it('a desktop-minted link is a link the Android app opens in-app (route check)', () => {
        const url = shareUrl(shareLinkOrigin('https://tauri.localhost', true), token);
        expect(appUrlToInAppPath(url)).toBe(`/app/share#s=${token}`);
    });

    it('never mints a shell-local origin: no tauri.localhost, no bare localhost', () => {
        for (const origin of ['https://tauri.localhost', 'https://localhost', 'capacitor://localhost']) {
            const url = shareUrl(shareLinkOrigin(origin, true), token);
            expect(url).not.toContain('tauri.localhost');
            expect(new URL(url).host).toBe('hcloud.pages.dev');
        }
    });
});
