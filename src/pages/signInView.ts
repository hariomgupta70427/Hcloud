import type { SentCodeDeliveryType } from '@mtcute/web';

/**
 * Every decision the sign-in page makes.
 *
 * 🔴 THE PAGE CHOOSES NOTHING — the same rule as `filesView.ts` and `uploadView.ts`, and
 * here it matters more than anywhere else in the app. A wrong decision on this screen
 * does not redraw badly, it either locks the user out of their own Telegram account
 * (FLOOD_WAIT from retried passwords) or sends them somewhere an attacker chose
 * (`?next=`). Neither is testable through a React component without a browser.
 *
 * This module imports ONE type from mtcute and no runtime code, so it stays unit-testable.
 */

/* ── Which login ─────────────────────────────────────────────────────────────── */

export type SignInMethod = 'qr' | 'phone';

/**
 * The sign-in method shown first on EVERY platform — web, the installed
 * Android app (Capacitor) and the Windows app (Tauri).
 *
 * Phone OTP (phone number + Telegram code) is the default everywhere: a
 * phone cannot scan its own screen, a desktop has no phone camera pointed
 * at it, and on the web the code arrives on the device the user already
 * holds. QR stays one tap away as the alternative — this only chooses
 * which tab is selected (and listed first) on first render, never which
 * methods exist. There is one auth screen (`SignInPage`), so there is one
 * default, not a per-shell branch.
 *
 * Pinned by `signInDefaultMethod.test.tsx`, which renders the real page in
 * all three shell conditions.
 */
export const DEFAULT_SIGN_IN_METHOD: SignInMethod = 'phone';

/** Where the phone flow currently is. A linear machine; there is no going sideways. */
export type PhoneStage = 'phone' | 'code' | 'password';

/* ── Phone number ────────────────────────────────────────────────────────────── */

export type PhoneCheck =
    | { kind: 'ok'; e164: string }
    | { kind: 'invalid'; reason: string };

/**
 * Normalise and sanity-check a phone number.
 *
 * Deliberately NOT a real libphonenumber validation: Telegram is the authority on which
 * numbers exist, and a client-side rule that rejects a valid number is worse than one
 * round-trip. This only catches what cannot possibly be a number, and normalises to the
 * `+<digits>` form `auth.sendCode` requires — users type spaces, dashes and brackets.
 *
 * A number with no country code is refused rather than guessed. Guessing would send a
 * confirmation code to a stranger's phone in another country.
 */
export function checkPhone(raw: string): PhoneCheck {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return { kind: 'invalid', reason: 'Enter your phone number.' };

    const digits = trimmed.replace(/[\s()\-.]/g, '');
    if (!/^\+?\d+$/.test(digits)) {
        return { kind: 'invalid', reason: 'A phone number can contain only digits, spaces, dashes and brackets.' };
    }
    const bare = digits.replace(/^\+/, '');
    if (bare.length < 7) {
        return { kind: 'invalid', reason: 'That is too short to be a phone number.' };
    }
    if (bare.length > 15) {
        // E.164 caps the national+country number at 15 digits.
        return { kind: 'invalid', reason: 'That is too long to be a phone number.' };
    }
    if (!digits.startsWith('+')) {
        return {
            kind: 'invalid',
            reason:
                'Include your country code, starting with +. Without it the code could be sent ' +
                'to a different country.',
        };
    }
    return { kind: 'ok', e164: `+${bare}` };
}

/**
 * The country code the phone field starts with.
 *
 * Track A: the user is in India, and an Indian number typed without a code used to
 * be refused outright. The field is prefilled with this, and `applyPhoneDefault`
 * below parses a bare Indian mobile the same way — other countries still have to
 * type their own code (see `checkPhone`).
 */
export const DEFAULT_PHONE_PREFIX = '+91';

/**
 * Read a phone field the way the user typed it, with the default country code
 * applied only where it is unambiguous.
 *
 * Only two shapes are assumed Indian, and both are explicit about it:
 *   • 10 digits starting 6–9 — an Indian mobile, with no code at all;
 *   • 12 digits starting 91 followed by a 6–9 — the code typed without the `+`.
 *
 * Everything else is returned untouched, so the no-guess rule in `checkPhone`
 * still holds: a UK national number (`07700…`, 11 digits starting 0) or a short
 * entry is never silently re-addressed to India. Guessing there would send a
 * confirmation code to a stranger's phone in another country.
 */
export function applyPhoneDefault(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return raw;
    const digits = trimmed.replace(/[\s()\-.]/g, '');
    if (!/^\+?\d+$/.test(digits)) return raw;
    if (digits.startsWith('+')) return raw;
    const bare = digits;
    if (bare.length === 10 && /^[6-9]/.test(bare)) return `+91${bare}`;
    if (bare.length === 12 && bare.startsWith('91') && /^[6-9]/.test(bare.slice(2))) return `+${bare}`;
    return raw;
}

/** The status line shown the moment a cloud password is submitted. */
export const PASSWORD_CHECK_NOTE = 'Checking your cloud password…';

/**
 * The phase to show the instant a cloud password is submitted, until Telegram
 * answers.
 *
 * Track A: the phone flow used to leave the phase `idle` while the password was
 * being checked — the button spun, but the status line went dead and the wait
 * read as a frozen form. The check is a network round trip (an SRP proof), so
 * the wait is real; saying what is happening is the whole fix. The QR flow had
 * the opposite staleness: its note still read "Two-step verification required."
 * while the check was already running.
 */
export function passwordCheckingPhase(): { kind: 'working'; note: string } {
    return { kind: 'working', note: PASSWORD_CHECK_NOTE };
}

/* ── Confirmation code ───────────────────────────────────────────────────────── */

export type CodeCheck =
    | { kind: 'ok'; code: string }
    | { kind: 'incomplete' }
    | { kind: 'invalid'; reason: string };

/**
 * Is this code ready to submit?
 *
 * `incomplete` is a THIRD state, distinct from invalid, because a half-typed code is not
 * an error — showing "that code is wrong" after one keystroke is how a form teaches the
 * user to ignore it. Only a wrong-length or non-numeric entry is invalid.
 *
 * `expectedLength` comes from Telegram's `SentCode.length`. It is 0 for flash calls, in
 * which case any plausible length is accepted rather than blocking submission.
 */
export function checkCode(raw: string, expectedLength: number): CodeCheck {
    const code = raw.trim().replace(/\s/g, '');
    if (code.length === 0) return { kind: 'incomplete' };
    if (!/^\d+$/.test(code)) {
        return { kind: 'invalid', reason: 'The code is digits only.' };
    }
    if (expectedLength > 0) {
        if (code.length < expectedLength) return { kind: 'incomplete' };
        if (code.length > expectedLength) {
            return { kind: 'invalid', reason: `The code is ${expectedLength} digits.` };
        }
    } else if (code.length < 4) {
        return { kind: 'incomplete' };
    }
    return { kind: 'ok', code };
}

/* ── Where to go after signing in ────────────────────────────────────────────── */

export const NEXT_PARAM = 'next';

/** Where a signed-in user belongs when nothing else is asked for. */
export const HOME = '/app/files';

/**
 * 🔴 THE OPEN-REDIRECT GUARD.
 *
 * The guard sends a signed-out visitor to `/?next=/files/...` so they land where they
 * were going. That parameter is attacker-controllable: a link to
 * `/?next=https://evil.example/login` would, if honoured, show our real login and then
 * hand the user to a copy of it — a credential-phishing primitive built out of our own
 * redirect, and this is a Telegram login, so the credential at stake is an account.
 *
 * Only a path on this origin is ever returned. Everything else falls back to HOME:
 *   • must start with exactly one '/' — `//evil.example` is protocol-relative and is a
 *     full URL to a browser, which is the classic miss;
 *   • no scheme, no backslashes (some parsers treat `\` as `/`), no control characters.
 *
 * Returning HOME rather than refusing keeps a mangled link usable instead of dead.
 */
export function nextAfterSignIn(search: string): string {
    let raw: string | null;
    try {
        raw = new URLSearchParams(search).get(NEXT_PARAM);
    } catch {
        return HOME;
    }
    if (raw === null || raw === '') return HOME;
    if (!raw.startsWith('/')) return HOME;
    if (raw.startsWith('//')) return HOME;
    if (raw.includes('\\')) return HOME;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(raw)) return HOME;
    if (/^\/+\s*[a-z][a-z0-9+.-]*:/i.test(raw)) return HOME;
    return raw;
}

/** The `?next=` to put on a redirect to the login, for a path we want to come back to. */
export function searchForNext(pathWithSearch: string): string {
    // `/` is the landing page and `/app` is the sign-in itself — neither needs a
    // `next`, and emitting one for them would bounce the user in a loop.
    if (!pathWithSearch || pathWithSearch === HOME || pathWithSearch === '/' || pathWithSearch === '/app') return '';
    return `?${NEXT_PARAM}=${encodeURIComponent(pathWithSearch)}`;
}

/* ── What Telegram's errors mean, and what the user should do ─────────────────── */

/** What the user can do next. The UI shows exactly one affordance per value. */
export type AuthRetry =
    | 'retype-phone'
    | 'retype-code'
    | 'resend-code'
    | 'retype-password'
    | 'new-qr'
    | 'wait'
    | 'restart'
    | 'none';

export interface AuthFailure {
    headline: string;
    detail: string;
    retry: AuthRetry;
    /** Seconds Telegram told us to wait, when it did. */
    waitSeconds: number | null;
    /** True when the account itself is the problem, not the attempt. */
    terminal: boolean;
}

interface RpcLike {
    text: string;
    code: number;
    seconds?: number;
}

function asRpc(e: unknown): RpcLike | null {
    if (!e || typeof e !== 'object') return null;
    const o = e as Record<string, unknown>;
    return typeof o.text === 'string' && typeof o.code === 'number' ? (e as RpcLike) : null;
}

/**
 * Plain English for every sign-in failure worth distinguishing.
 *
 * 🔴 FLOOD_WAIT IS NOT A GENERIC ERROR AND MUST NEVER BE RETRIED AUTOMATICALLY. Telegram
 * rate-limits sign-in attempts per account, and the penalty escalates — a retry loop on a
 * wrong password can lock a user out of their own account for hours. So the wait is
 * surfaced as a number, `retry` is `'wait'`, and nothing here ever retries on its own.
 *
 * `PHONE_CODE_EXPIRED` and `PHONE_CODE_INVALID` are separated because the fix differs:
 * one needs a new code, the other a re-read of the one already on the phone. Reporting
 * both as "wrong code" sends the user back to a code that can no longer work.
 */
export function explainAuthError(err: unknown): AuthFailure {
    const rpc = asRpc(err);
    if (!rpc) {
        const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        return {
            headline: 'Sign-in could not be completed.',
            detail: message,
            retry: 'restart',
            waitSeconds: null,
            terminal: false,
        };
    }

    // mtcute reports the template name; the count is on `seconds`.
    if (rpc.text === 'FLOOD_WAIT_%d' || rpc.text.startsWith('FLOOD_WAIT')) {
        const s = rpc.seconds ?? null;
        return {
            headline: 'Telegram is rate-limiting this account.',
            detail:
                (s === null
                    ? 'Too many sign-in attempts. '
                    : `Too many sign-in attempts. Wait ${s} second${s === 1 ? '' : 's'} before trying again. `) +
                'This limit is applied by Telegram, per account, and retrying sooner makes it longer.',
            retry: 'wait',
            waitSeconds: s,
            terminal: false,
        };
    }

    switch (rpc.text) {
        case 'PHONE_NUMBER_INVALID':
            return {
                headline: 'Telegram does not recognise that number.',
                detail: 'Check the country code and the number, then try again.',
                retry: 'retype-phone',
                waitSeconds: null,
                terminal: false,
            };
        case 'PHONE_NUMBER_BANNED':
            return {
                headline: 'That number is banned from Telegram.',
                detail: 'Nothing in HCloud can change this — contact Telegram support.',
                retry: 'none',
                waitSeconds: null,
                terminal: true,
            };
        case 'PHONE_NUMBER_UNOCCUPIED':
            return {
                headline: 'That number has no Telegram account.',
                detail:
                    'HCloud signs in to an existing Telegram account; it cannot create one. ' +
                    'Register in a Telegram app first, then come back.',
                retry: 'retype-phone',
                waitSeconds: null,
                terminal: false,
            };
        case 'PHONE_CODE_INVALID':
            return {
                headline: 'That code is not right.',
                detail: 'Check the code Telegram sent you and type it again.',
                retry: 'retype-code',
                waitSeconds: null,
                terminal: false,
            };
        case 'PHONE_CODE_EXPIRED':
            return {
                headline: 'That code has expired.',
                detail: 'Codes are short-lived. Request a new one.',
                retry: 'resend-code',
                waitSeconds: null,
                terminal: false,
            };
        case 'PHONE_CODE_EMPTY':
            return {
                headline: 'No code was submitted.',
                detail: 'Type the code Telegram sent you.',
                retry: 'retype-code',
                waitSeconds: null,
                terminal: false,
            };
        case 'PASSWORD_HASH_INVALID':
            return {
                headline: 'Incorrect cloud password.',
                detail:
                    'The password is checked by Telegram without ever being sent — only a proof ' +
                    'computed on this device goes over the wire. Try again, but note that repeated ' +
                    'wrong attempts trigger a rate limit on your account.',
                retry: 'retype-password',
                waitSeconds: null,
                terminal: false,
            };
        case 'SESSION_PASSWORD_NEEDED':
            return {
                headline: 'This account has two-step verification.',
                detail: 'Enter your Telegram cloud password to finish signing in.',
                retry: 'retype-password',
                waitSeconds: null,
                terminal: false,
            };
        case 'AUTH_TOKEN_EXPIRED':
            return {
                headline: 'The QR code expired before it was scanned.',
                detail: 'A fresh code has been requested — scan the new one.',
                retry: 'new-qr',
                waitSeconds: null,
                terminal: false,
            };
        case 'AUTH_TOKEN_ALREADY_ACCEPTED':
            return {
                headline: 'That QR code was already used.',
                detail: 'Request a new one and scan it.',
                retry: 'new-qr',
                waitSeconds: null,
                terminal: false,
            };
        case 'AUTH_RESTART':
            return {
                headline: 'Telegram asked us to start again.',
                detail: 'Begin the sign-in from the start.',
                retry: 'restart',
                waitSeconds: null,
                terminal: false,
            };
        case 'SESSION_REVOKED':
        case 'AUTH_KEY_UNREGISTERED':
        case 'AUTH_KEY_INVALID':
            return {
                headline: 'This session is no longer valid.',
                detail: 'It was signed out elsewhere. Sign in again.',
                retry: 'restart',
                waitSeconds: null,
                terminal: false,
            };
        case 'USER_DEACTIVATED':
        case 'USER_DEACTIVATED_BAN':
            return {
                headline: 'That Telegram account is deactivated.',
                detail: 'Nothing in HCloud can change this — contact Telegram support.',
                retry: 'none',
                waitSeconds: null,
                terminal: true,
            };
        default:
            return {
                headline: 'Telegram refused the sign-in.',
                detail: `Error ${rpc.code}: ${rpc.text}`,
                retry: 'restart',
                waitSeconds: null,
                terminal: false,
            };
    }
}

/* ── What the code screen says ───────────────────────────────────────────────── */

/**
 * Where the code was actually sent.
 *
 * Telegram decides the channel, not us, and getting this wrong wastes real minutes: a
 * user told to "check your SMS" who was actually sent an in-app message will sit waiting
 * for a text that is never coming.
 */
export function codeDeliveryLine(type: SentCodeDeliveryType | string, phone: string): string {
    switch (type) {
        case 'app':
            return `Telegram sent a code to your other signed-in Telegram app — not an SMS. Check Telegram on another device.`;
        case 'sms':
        case 'sms_word':
        case 'sms_phrase':
            return `Telegram sent a code by SMS to ${phone}.`;
        case 'call':
            return `Telegram is calling ${phone} and will read out a code.`;
        case 'flash_call':
        case 'missed_call':
            return `Telegram is calling ${phone} and hanging up — the code is the last digits of the calling number.`;
        case 'email':
            return 'Telegram sent a code to the email address on this account.';
        case 'fragment':
            return 'This is a Fragment anonymous number — collect the code from fragment.com.';
        default:
            return `Telegram sent a code for ${phone}.`;
    }
}

/**
 * Can the code be re-sent, and by what route?
 *
 * Returns null when Telegram says there is no next method, so the UI does not offer a
 * "resend" that the server will refuse.
 */
export function resendLine(nextType: string, timeoutSeconds: number): string | null {
    if (!nextType || nextType === 'none') return null;
    const how =
        nextType === 'sms' || nextType === 'sms_word' || nextType === 'sms_phrase'
            ? 'by SMS'
            : nextType === 'call' || nextType === 'flash_call' || nextType === 'missed_call'
              ? 'by phone call'
              : nextType === 'email'
                ? 'by email'
                : `as ${nextType}`;
    const wait = timeoutSeconds > 0 ? ` You can ask again in ${timeoutSeconds}s.` : '';
    return `Didn't arrive? Telegram can resend it ${how}.${wait}`;
}

/* ── Fixed copy ──────────────────────────────────────────────────────────────── */

/**
 * What the 2FA field promises, and the warning it owes the user.
 *
 * Both halves are load-bearing. The first is the architectural guarantee (invariant 3):
 * the password computes an SRP proof on this device and the password itself never goes
 * anywhere. The second is the consequence of being wrong, which the user cannot discover
 * any other way until they are already locked out.
 */
export const TWO_FA_PROMISE =
    'Your cloud password never leaves this device. HCloud computes a proof from it in your ' +
    'browser and sends only that proof — Telegram never receives the password, and neither ' +
    'do we. It is not saved anywhere.';

export const TWO_FA_FLOOD_WARNING =
    'Repeated wrong attempts make Telegram rate-limit your account, so check it before submitting.';

/** What the QR panel says while waiting, so an empty box is never just an empty box. */
export const QR_INSTRUCTIONS = [
    'Open Telegram on your phone',
    'Go to Settings → Devices → Link Desktop Device',
    'Point your phone at this code',
    // Without this step the browser just sits at "Scan accepted": Telegram shows a
    // login-confirmation dialog on the PHONE, and sign-in completes only after the
    // user taps Confirm there. "Scan karne ke baad kuch nahi hua" is almost always
    // this missing tap, not a broken code.
    'Tap Confirm on your phone — sign-in finishes only after that',
];

/**
 * The one sentence that explains why this app wants a Telegram login at all.
 *
 * Users are rightly suspicious of a website asking for Telegram access. Saying what the
 * session is for, and where it stays, is the difference between a login and a phishing
 * screen that happens to be ours.
 */
export const WHY_TELEGRAM =
    'HCloud stores your files in your own Telegram account. Signing in creates a session ' +
    'that stays on this device — your files go straight to Telegram and never through our servers.';

/** Shown when this context cannot host the one-client-per-device worker (R3). */
export const NO_SHARED_WORKER =
    'HCloud keeps one connection per device, which needs a SharedWorker. This ' +
    'browser does not have one. Updating Android System WebView (148 or newer) or using ' +
    'a desktop browser fixes it.';
