/**
 * The Profile card must never render "Anonymous" (Account top shot,
 * 29 Nov 2026: "Anonymous / No username set" while the avatar, the masked
 * phone and the Telegram ID all rendered).
 *
 * What the trace proved:
 *   • mtcute's live `getMe()` CANNOT produce "Anonymous": `User.firstName`
 *     falls back to "Deleted Account", and `displayName` is first + last
 *     name or "Deleted Account" (`@mtcute/core/highlevel/types/peers/
 *     user.js`). No "Anonymous" literal exists in current `src/` or
 *     `src-tauri/src/`.
 *   • Batch 4I's fix only handled an EMPTY display name. A literal
 *     "Anonymous" — a first name Telegram literally has, a stale cache
 *     written by a pre-4I build whose fallback was "Anonymous", or an
 *     older build's live path — passes straight through `profileFromUser`
 *     today. That is the hole.
 *   • The fix treats the placeholder strings ("Anonymous" and mtcute's
 *     own "Deleted Account") exactly like an empty name, in both the live
 *     path (`profileFromUser`) and the cached path (`readCachedProfile`,
 *     which routes through the same function): @username, then the masked
 *     phone as the identifier, then "HCloud user".
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { maskPhone, profileFromUser } from '@/pages/accountView';
import {
    PROFILE_CACHE_KEY,
    readCachedProfile,
} from '@/pages/AccountPage';

function user(over: Record<string, unknown> = {}) {
    return {
        id: 1734483460,
        displayName: 'Hariom Gupta',
        username: null,
        phoneNumber: '+919876549413',
        isPremium: false,
        isVerified: false,
        ...over,
    };
}

describe('profileFromUser never renders a placeholder as a name', () => {
    it('a real first name passes through untouched', () => {
        expect(profileFromUser(user()).displayName).toBe('Hariom Gupta');
    });

    it('a literal "Anonymous" falls back to the username', () => {
        const p = profileFromUser(user({ displayName: 'Anonymous', username: 'hariomgupta70427' }));
        expect(p.displayName).toBe('@hariomgupta70427');
    });

    it('a literal "Anonymous" with no username falls back to the masked phone', () => {
        const p = profileFromUser(user({ displayName: 'Anonymous', username: null }));
        expect(p.displayName).toBe(maskPhone('+919876549413'));
        expect(p.displayName).not.toBe('Anonymous');
        expect(p.displayName).toContain('9413');
        expect(p.displayName).not.toContain('987654');
    });

    it('mtcute\'s own "Deleted Account" placeholder falls back the same way', () => {
        const p = profileFromUser(user({ displayName: 'Deleted Account', username: null }));
        expect(p.displayName).toBe(maskPhone('+919876549413'));
        const q = profileFromUser(
            user({ displayName: 'Deleted Account', username: null, phoneNumber: null })
        );
        expect(q.displayName).toBe('HCloud user');
    });

    it('a blank display name still falls back, as Batch 4I pinned', () => {
        expect(profileFromUser(user({ displayName: '   ', username: null })).displayName).toBe(
            maskPhone('+919876549413')
        );
    });
});

describe('a cached "Anonymous" profile never renders as Anonymous', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    afterEach(() => {
        window.localStorage.clear();
    });

    it('readCachedProfile sanitises a pre-4I cache entry', () => {
        window.localStorage.setItem(
            PROFILE_CACHE_KEY,
            JSON.stringify({
                id: 1734483460,
                displayName: 'Anonymous',
                username: null,
                phone: maskPhone('+919876549413'),
                isPremium: false,
                isVerified: false,
                photoUrl: null,
            })
        );
        const cached = readCachedProfile();
        expect(cached, 'cached profile').not.toBeNull();
        expect(cached!.displayName).not.toBe('Anonymous');
        expect(cached!.displayName).toBe(maskPhone('+919876549413'));
    });

    it('a cached real name is untouched', () => {
        window.localStorage.setItem(
            PROFILE_CACHE_KEY,
            JSON.stringify({
                id: 1734483460,
                displayName: 'Hariom Gupta',
                username: null,
                phone: maskPhone('+919876549413'),
                isPremium: false,
                isVerified: false,
                photoUrl: null,
            })
        );
        expect(readCachedProfile()!.displayName).toBe('Hariom Gupta');
    });
});
