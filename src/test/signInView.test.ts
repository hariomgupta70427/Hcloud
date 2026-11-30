import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    applyPhoneDefault,
    checkCode,
    checkPhone,
    codeDeliveryLine,
    DEFAULT_PHONE_PREFIX,
    DEFAULT_SIGN_IN_METHOD,
    explainAuthError,
    HOME,
    nextAfterSignIn,
    passwordCheckingPhase,
    PASSWORD_CHECK_NOTE,
    resendLine,
    searchForNext,
    TWO_FA_FLOOD_WARNING,
    TWO_FA_PROMISE,
} from '@/pages/signInView';

/**
 * The sign-in decisions, tested without a browser.
 *
 * Two of these are security tests rather than UX tests, and they are the reason this
 * module exists at all:
 *
 *   • `nextAfterSignIn` is an open-redirect guard on a TELEGRAM login. If it ever
 *     returns an off-origin URL, our own redirect becomes a credential-phishing
 *     primitive pointed at the user's Telegram account.
 *   • `explainAuthError` must never advise an automatic retry on FLOOD_WAIT. Telegram
 *     escalates that limit per account, so a retry loop locks the user out of Telegram
 *     itself — a bug in this app with consequences outside it.
 */

describe('checkPhone', () => {
    it('normalises punctuation to E.164', () => {
        expect(checkPhone('+44 (7700) 900-000')).toEqual({ kind: 'ok', e164: '+447700900000' });
    });

    it('accepts an already-clean number', () => {
        expect(checkPhone('+447700900000')).toEqual({ kind: 'ok', e164: '+447700900000' });
    });

    it('🔴 refuses a number with no country code rather than guessing one', () => {
        // Guessing would send a confirmation code to a stranger in another country.
        const check = checkPhone('07700900000');
        expect(check.kind).toBe('invalid');
        if (check.kind !== 'invalid') return;
        expect(check.reason).toMatch(/country code/);
    });

    it('refuses letters, and says what is allowed', () => {
        const check = checkPhone('+44 CALL ME');
        expect(check.kind).toBe('invalid');
        if (check.kind !== 'invalid') return;
        expect(check.reason).toMatch(/only digits/);
    });

    it('refuses something too short and something too long', () => {
        expect(checkPhone('+123').kind).toBe('invalid');
        expect(checkPhone('+1234567890123456').kind).toBe('invalid');
    });

    it('asks for a number when the field is empty, rather than calling it invalid', () => {
        expect(checkPhone('   ')).toEqual({ kind: 'invalid', reason: 'Enter your phone number.' });
    });
});

describe('checkCode', () => {
    it('treats a half-typed code as incomplete, not wrong', () => {
        // Saying "that code is wrong" after one keystroke teaches the user to ignore
        // the message.
        expect(checkCode('123', 5)).toEqual({ kind: 'incomplete' });
        expect(checkCode('', 5)).toEqual({ kind: 'incomplete' });
    });

    it('accepts a full-length numeric code and strips spaces', () => {
        expect(checkCode('1 2 3 4 5', 5)).toEqual({ kind: 'ok', code: '12345' });
    });

    it('refuses a code that is too long, naming the expected length', () => {
        const check = checkCode('123456', 5);
        expect(check.kind).toBe('invalid');
        if (check.kind !== 'invalid') return;
        expect(check.reason).toMatch(/5 digits/);
    });

    it('refuses non-digits', () => {
        expect(checkCode('12a45', 5).kind).toBe('invalid');
    });

    it('accepts any plausible length when Telegram reports length 0 (flash call)', () => {
        expect(checkCode('1234', 0)).toEqual({ kind: 'ok', code: '1234' });
        expect(checkCode('12', 0)).toEqual({ kind: 'incomplete' });
    });
});

describe('nextAfterSignIn: the open-redirect guard', () => {
    it('returns an internal path unchanged', () => {
        expect(nextAfterSignIn('?next=%2Ffiles%3Ffolder%3Dabc')).toBe('/files?folder=abc');
    });

    it('falls back to the drive when there is no parameter', () => {
        expect(nextAfterSignIn('')).toBe(HOME);
        expect(nextAfterSignIn('?next=')).toBe(HOME);
    });

    it('🔴 refuses an absolute URL to another origin', () => {
        expect(nextAfterSignIn('?next=https%3A%2F%2Fevil.example%2Flogin')).toBe(HOME);
        expect(nextAfterSignIn('?next=http%3A%2F%2Fevil.example')).toBe(HOME);
    });

    it('🔴 refuses a protocol-relative URL, which a browser treats as absolute', () => {
        // The classic miss: '//evil.example' starts with '/' and passes a naive check.
        expect(nextAfterSignIn('?next=%2F%2Fevil.example')).toBe(HOME);
        expect(nextAfterSignIn('?next=%2F%2F%2Fevil.example')).toBe(HOME);
    });

    it('🔴 refuses a backslash, which some parsers treat as a separator', () => {
        expect(nextAfterSignIn('?next=%2F%5Cevil.example')).toBe(HOME);
        expect(nextAfterSignIn('?next=%5C%5Cevil.example')).toBe(HOME);
    });

    it('🔴 refuses javascript: and data: however they are dressed up', () => {
        expect(nextAfterSignIn('?next=javascript%3Aalert(1)')).toBe(HOME);
        expect(nextAfterSignIn('?next=%2Fjavascript%3Aalert(1)')).toBe(HOME);
        expect(nextAfterSignIn('?next=data%3Atext%2Fhtml%2Chi')).toBe(HOME);
    });

    it('refuses control characters', () => {
        expect(nextAfterSignIn('?next=%2Ffiles%0A')).toBe(HOME);
        expect(nextAfterSignIn('?next=%2F%00evil')).toBe(HOME);
    });

    it('never returns anything that is not a same-origin path', () => {
        // A property test over the shapes an attacker would actually try.
        const hostile = [
            'https://evil.example',
            '//evil.example',
            '\\\\evil.example',
            'javascript:alert(1)',
            'HTTPS://EVIL.EXAMPLE',
            '/\tjavascript:alert(1)',
            'file:///etc/passwd',
            'mailto:a@b.c',
        ];
        for (const raw of hostile) {
            const out = nextAfterSignIn(`?next=${encodeURIComponent(raw)}`);
            expect(out.startsWith('/')).toBe(true);
            expect(out.startsWith('//')).toBe(false);
            expect(out).not.toMatch(/:/);
        }
    });
});

describe('searchForNext', () => {
    it('round-trips a path through the guard', () => {
        const search = searchForNext('/files?folder=abc');
        expect(nextAfterSignIn(search)).toBe('/files?folder=abc');
    });

    it('adds nothing for the default destination', () => {
        expect(searchForNext(HOME)).toBe('');
        expect(searchForNext('/')).toBe('');
        // The landing page and the sign-in root itself never carry a `next=` —
        // emitting one would bounce the user between them.
        expect(searchForNext('/app')).toBe('');
    });
});

describe('explainAuthError', () => {
    const rpc = (text: string, code = 400, seconds?: number) => ({ text, code, seconds });

    it('🔴 never advises retrying a FLOOD_WAIT, and surfaces the wait', () => {
        const f = explainAuthError(rpc('FLOOD_WAIT_%d', 420, 86_400));
        expect(f.retry).toBe('wait');
        expect(f.waitSeconds).toBe(86_400);
        expect(f.detail).toMatch(/per account/);
        expect(f.detail).toMatch(/retrying sooner makes it longer/);
    });

    it('handles a FLOOD_WAIT with no seconds attached', () => {
        const f = explainAuthError(rpc('FLOOD_WAIT', 420));
        expect(f.retry).toBe('wait');
        expect(f.waitSeconds).toBeNull();
    });

    it('🔴 separates an expired code from a wrong one, because the fix differs', () => {
        expect(explainAuthError(rpc('PHONE_CODE_INVALID')).retry).toBe('retype-code');
        expect(explainAuthError(rpc('PHONE_CODE_EXPIRED')).retry).toBe('resend-code');
    });

    it('routes 2FA to the password step rather than reporting a failure', () => {
        expect(explainAuthError(rpc('SESSION_PASSWORD_NEEDED')).retry).toBe('retype-password');
        expect(explainAuthError(rpc('PASSWORD_HASH_INVALID')).retry).toBe('retype-password');
    });

    it('warns, on a wrong password, that attempts are rate-limited', () => {
        expect(explainAuthError(rpc('PASSWORD_HASH_INVALID')).detail).toMatch(/rate limit/i);
    });

    it('states that the password is never sent, on the screen where that matters', () => {
        expect(explainAuthError(rpc('PASSWORD_HASH_INVALID')).detail).toMatch(/without ever being sent/);
    });

    it('marks a banned or deactivated account terminal, with no retry offered', () => {
        for (const text of ['PHONE_NUMBER_BANNED', 'USER_DEACTIVATED', 'USER_DEACTIVATED_BAN']) {
            const f = explainAuthError(rpc(text));
            expect(f.terminal).toBe(true);
            expect(f.retry).toBe('none');
        }
    });

    it('says HCloud cannot register an account for an unoccupied number', () => {
        const f = explainAuthError(rpc('PHONE_NUMBER_UNOCCUPIED'));
        expect(f.detail).toMatch(/cannot create one/);
        expect(f.retry).toBe('retype-phone');
    });

    it('asks for a new QR on an expired or reused login token', () => {
        expect(explainAuthError(rpc('AUTH_TOKEN_EXPIRED')).retry).toBe('new-qr');
        expect(explainAuthError(rpc('AUTH_TOKEN_ALREADY_ACCEPTED')).retry).toBe('new-qr');
    });

    it('treats a revoked session as signed out, not as a broken app', () => {
        for (const text of ['SESSION_REVOKED', 'AUTH_KEY_UNREGISTERED', 'AUTH_KEY_INVALID']) {
            expect(explainAuthError(rpc(text)).retry).toBe('restart');
        }
    });

    it('carries an unknown Telegram error through with its code, rather than inventing a cause', () => {
        const f = explainAuthError(rpc('SOMETHING_NEW', 500));
        expect(f.detail).toContain('SOMETHING_NEW');
        expect(f.detail).toContain('500');
    });

    it('handles a plain Error and a non-error without throwing', () => {
        expect(explainAuthError(new TypeError('boom')).detail).toBe('TypeError: boom');
        expect(explainAuthError('nope').detail).toBe('nope');
        expect(explainAuthError(null).retry).toBe('restart');
    });
});

describe('codeDeliveryLine: never send the user looking for the wrong message', () => {
    it('says Telegram app, not SMS, for an in-app code', () => {
        const line = codeDeliveryLine('app', '+447700900000');
        expect(line).toMatch(/other signed-in Telegram app/);
        expect(line).toMatch(/not an SMS/);
    });

    it('names SMS, calls and email distinctly', () => {
        expect(codeDeliveryLine('sms', '+1')).toMatch(/SMS/);
        expect(codeDeliveryLine('call', '+1')).toMatch(/calling/);
        expect(codeDeliveryLine('flash_call', '+1')).toMatch(/last digits/);
        expect(codeDeliveryLine('email', '+1')).toMatch(/email/);
        expect(codeDeliveryLine('fragment', '+1')).toMatch(/fragment\.com/);
    });

    it('falls back without claiming a channel it does not know', () => {
        const line = codeDeliveryLine('something_new', '+447700900000');
        expect(line).toContain('+447700900000');
        expect(line).not.toMatch(/SMS|email|calling/);
    });
});

describe('resendLine', () => {
    it('offers nothing when Telegram says there is no next method', () => {
        expect(resendLine('none', 60)).toBeNull();
        expect(resendLine('', 60)).toBeNull();
    });

    it('names the next route and the wait', () => {
        expect(resendLine('sms', 60)).toMatch(/by SMS/);
        expect(resendLine('sms', 60)).toMatch(/60s/);
        expect(resendLine('call', 0)).toMatch(/by phone call/);
        expect(resendLine('call', 0)).not.toMatch(/ask again/);
    });
});

describe('the 2FA copy keeps both promises', () => {
    it('states that the password never leaves the device', () => {
        expect(TWO_FA_PROMISE).toMatch(/never leaves this device/);
        expect(TWO_FA_PROMISE).toMatch(/not saved anywhere/);
    });

    it('warns about the account-level rate limit before submission', () => {
        expect(TWO_FA_FLOOD_WARNING).toMatch(/rate-limit/);
    });
});

/**
 * Source with comments removed.
 *
 * The structural tests below assert what a file IMPORTS, not what it talks about. Both
 * `App.tsx` and `SignInPage.tsx` explain at length why Firebase and
 * `telegramBYODService` are absent — naming the thing you removed is how the next
 * reader learns not to put it back, and a guard that punished those sentences would
 * push the explanation out of the code.
 */
function codeOnly(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('the shipped app imports nothing from the old app', () => {
    /**
     * Structural, and the most load-bearing test in this file.
     *
     * `App.tsx` previously imported `AuthPage`, `DashboardLayout`, eight dashboard pages
     * and `authStore` statically. Because those reach `src/lib/firebase.ts`, every
     * visitor downloaded 556 kB of Firebase before seeing a login screen — and no amount
     * of route-level lazy loading fixed it, because a static import is not lazy.
     *
     * If a future edit re-adds one of these imports, the regression is silent: the app
     * still works, it just gets heavy again and the old tree stops being deletable.
     */
    const app = codeOnly(readFileSync('src/App.tsx', 'utf8'));

    it('imports no Firebase, no store, and no old page or layout', () => {
        for (const forbidden of [
            'firebase',
            'authStore',
            'authService',
            'fileService',
            'AuthPage',
            'DashboardLayout',
            'dashboard/',
            'SharedFilePage',
            'telegramBYODService',
            'chunkedUploadService',
            '@tanstack/react-query',
        ]) {
            expect(app).not.toContain(forbidden);
        }
    });

    it('serves the landing page at / and the privacy page at /privacy; the drive stays behind a guard', () => {
        // Reversal approved 2026-11-28 (three-platform plan D8 — Hariom: "I
        // approve all the recommended things"): the 2026-11-07 "no landing
        // page" decision is superseded. `/` is now the landing page and the
        // app lives at `/app`. The old assertion expected NO `LandingPage`
        // here; that pin died with the decision it pinned.
        expect(app).toContain('LandingPage');
        expect(app).toContain('PrivacyPage');
        expect(app).toContain('path="/privacy"');
        expect(app).toContain('SignInPage');
        expect(app).toContain('RequireSession');
        expect(app).toContain('path="/app"');
        // Batch 4I integration (Track A item 2): the drive route is
        // `/app/files/*`, not `/app/files` — the exact path matched only the
        // bare base, so every deep link fell through to the catch-all and the
        // signed-in redirect sent the user to Home, losing the route.
        // Asserted against the RAW source, not `app`: codeOnly's naive
        // `/*…*/` strip eats the `/*` inside the path string itself, so
        // `app` here reads `path="/app/files}` and can never contain the
        // real route. (The old `path="/app/files"` pin failed for the same
        // reason — the stripper, not the route.)
        expect(readFileSync('src/App.tsx', 'utf8')).toContain('path="/app/files/*"');
        // The signed-in redirect is a dynamic `<Navigate to={…}>` now (Root
        // computes the post-sign-in destination), not a literal `to="/app"`,
        // so the old literal pin is gone with the old root route.
    });

    it('gates the lab routes on a build-time flag, so they can be tree-shaken', () => {
        // A runtime check would still ship the lab chunks; `import.meta.env.DEV` is
        // replaced with `false` at build time so Rollup drops the branch entirely.
        expect(app).toContain('import.meta.env.DEV');
    });

    it('never builds a stream URL, like every other page (the d3a32ea rule)', () => {
        expect(app).not.toMatch(/hcloud-stream/);
    });
});

describe('the default sign-in method is phone OTP on every platform (T5)', () => {
    it('exports phone as the default — web, Capacitor and Tauri share one SignInPage', () => {
        expect(DEFAULT_SIGN_IN_METHOD).toBe('phone');
    });

    it('the page initialises from that constant, not a per-shell branch', () => {
        const page = readFileSync('src/pages/SignInPage.tsx', 'utf8');
        expect(page).toContain('DEFAULT_SIGN_IN_METHOD');
        expect(page).not.toContain("isCapacitorShell() ? 'phone' : 'qr'");
    });
});

describe('the phone input defaults to +91 (Track A)', () => {
    it('exports +91 as the default country code', () => {
        expect(DEFAULT_PHONE_PREFIX).toBe('+91');
    });

    it('leaves an empty field alone, so the "enter your number" message still shows', () => {
        expect(applyPhoneDefault('')).toBe('');
        expect(applyPhoneDefault('   ')).toBe('   ');
    });

    it('prefixes a bare 10-digit Indian mobile, so typing just the number works', () => {
        expect(applyPhoneDefault('9876543210')).toBe('+919876543210');
        expect(applyPhoneDefault('98765 43210')).toBe('+919876543210');
    });

    it('accepts the 91 code typed without the +', () => {
        expect(applyPhoneDefault('919876543210')).toBe('+919876543210');
    });

    it('never rewrites a number that already carries a country code', () => {
        expect(applyPhoneDefault('+44 7700 900000')).toBe('+44 7700 900000');
        expect(applyPhoneDefault('+1 415 555 0132')).toBe('+1 415 555 0132');
    });

    it('leaves other national numbers alone — the no-guess rule still holds outside India', () => {
        // 11 digits starting with 0 is a UK national number, not an Indian mobile.
        expect(applyPhoneDefault('07700900000')).toBe('07700900000');
        // Too short to be an Indian mobile, and too ambiguous to assume.
        expect(applyPhoneDefault('98765')).toBe('98765');
    });

    it('a bare Indian mobile passes checkPhone once the default is applied', () => {
        expect(checkPhone(applyPhoneDefault('9876543210'))).toEqual({
            kind: 'ok',
            e164: '+919876543210',
        });
    });
});

describe('2FA submits with immediate feedback (Track A)', () => {
    it('the checking phase is a working phase that names the password check', () => {
        const phase = passwordCheckingPhase();
        expect(phase.kind).toBe('working');
        expect(phase.note).toBe(PASSWORD_CHECK_NOTE);
        expect(PASSWORD_CHECK_NOTE).toMatch(/password/i);
    });
});

describe('the sign-in page sends nothing to a server', () => {
    /**
     * 🔴 THE INVARIANT 3 TEST. The app this replaces POSTed
     * `{ phone, code, phoneCodeHash, sessionString, password }` to a Vercel function,
     * which computed SRP server-side and stored the full-account session in Firestore.
     * The whole point of this page is that no such call exists, so assert it structurally
     * rather than trusting a reviewer to notice one being added back.
     */
    const page = codeOnly(readFileSync('src/pages/SignInPage.tsx', 'utf8'));

    it('makes no fetch, no XHR and no /api call', () => {
        expect(page).not.toMatch(/fetch\(/);
        expect(page).not.toMatch(/XMLHttpRequest/);
        expect(page).not.toMatch(/['"`]\/api\//);
        expect(page).not.toContain('telegramBYODService');
    });

    it('never persists or logs the password', () => {
        expect(page).not.toMatch(/localStorage|sessionStorage|indexedDB/);
        expect(page).not.toMatch(/console\.(log|info|warn|error)/);
        // The only places the password value is written are React state and the clear.
        expect(page).toContain('setPwValue(\'\')');
    });

    it('passes the QR password as a function, so a typo does not discard the login token', () => {
        // mtcute treats a function password as dynamic and re-prompts within the same
        // authorisation; a plain string throws and forces a fresh scan per typo.
        expect(page).toMatch(/password:\s*async\s*\(\)\s*=>/);
        expect(page).toContain('invalidPasswordCallback');
    });

    it('uses the on-device mtcute flow for phone sign-in', () => {
        for (const method of ['sendCode', 'signIn', 'resendCode', 'checkPassword', 'getPasswordHint']) {
            expect(page).toContain(method);
        }
    });
});
