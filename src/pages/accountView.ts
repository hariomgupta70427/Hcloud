/**
 * Account profile facts, kept pure so they are unit-testable without Telegram.
 *
 * What Telegram actually knows about the signed-in user comes from a live
 * `tg.getMe()` (a `users.getUsers` call) — display name, username, phone
 * number, id, Premium and verified flags — plus the current profile photo via
 * `tg.getProfilePhotos('self')` + `tg.downloadAsBuffer(photo)`.
 *
 * What it does NOT know: an email address. Telegram accounts have no email,
 * so there is deliberately no `email` field anywhere in this module — a
 * profile page must never invent one. A custom avatar upload is a different
 * matter: Telegram's API does offer `photos.uploadProfilePhoto`, so it is
 * technically possible without a backend, but it is NOT built in this round —
 * the page shows the photo Telegram already has, read-only.
 */

export interface AccountProfile {
    id: number;
    displayName: string;
    username: string | null;
    phone: string | null;
    isPremium: boolean;
    isVerified: boolean;
    /** Object URL for the downloaded Telegram photo, or null for initials. */
    photoUrl: string | null;
}

/**
 * The `getMe()` user, reduced to the fields this page is allowed to show.
 * Structural on purpose: mtcute's `User` satisfies it, and so does a test
 * double — the page never reaches past these six fields.
 */
export interface TelegramSelfLike {
    id: number;
    displayName: string;
    username: string | null;
    phoneNumber: string | null;
    isPremium: boolean;
    isVerified: boolean;
}

/**
 * Placeholder strings that are not names. mtcute's `User.displayName` is
 * "Deleted Account" when the account has no first name, and a literal
 * "Anonymous" reaches this function whenever the account genuinely has no
 * name at all (or a stale cache from a build whose fallback was
 * "Anonymous"). Neither is a name Telegram gave — both are holes in the
 * data — so both count as missing, exactly like a blank name.
 */
const PLACEHOLDER_NAMES = new Set(['Anonymous', 'Deleted Account']);

/**
 * The name to show for a signed-in account. A real name wins; otherwise
 * the @username; otherwise the masked phone as the identifier (never the
 * full number — `maskPhone`); otherwise a plain label. "Anonymous" is
 * never a valid answer.
 */
export function resolveDisplayName(
    displayName: string,
    username: string | null,
    phone: string | null
): string {
    const name = displayName.trim();
    if (name !== '' && !PLACEHOLDER_NAMES.has(name)) return name;
    if (username) return `@${username}`;
    const masked = maskPhone(phone);
    if (masked) return masked;
    return 'HCloud user';
}

export function profileFromUser(user: TelegramSelfLike): Omit<AccountProfile, 'photoUrl'> {
    // Batch 4I item 5 + 29 Nov 2026: a signed-in account with no usable
    // display name must never render as "Anonymous" — that is not a name
    // Telegram gave, it is a hole in the data.
    const displayName = resolveDisplayName(user.displayName, user.username, user.phoneNumber);
    return {
        id: user.id,
        displayName,
        username: user.username ?? null,
        phone: user.phoneNumber ?? null,
        isPremium: user.isPremium,
        isVerified: user.isVerified,
    };
}

/**
 * The phone number, masked for display (Batch 4I item 5).
 *
 * Telegram knows the full number and the app needs nothing of it on
 * screen: only the last four digits are shown, the rest are bullets.
 * `null` stays `null` ("Not shared by Telegram"); a number with four or
 * fewer digits has nothing safe to show, so it is fully masked.
 */
export function maskPhone(phone: string | null): string | null {
    if (phone === null) return null;
    // Idempotent: a value the cache already masked passes through, so a
    // cached profile is never masked twice into "••••".
    if (phone.includes('•')) return phone;
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 0) return phone;
    if (digits.length <= 4) return '•'.repeat(digits.length);
    const prefix = phone.trim().startsWith('+') ? '+' : '';
    return `${prefix}${'•'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

/** Initials for the fallback avatar: first letters of the first two words. */
export function accountInitials(displayName: string): string {
    const parts = displayName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return parts
        .slice(0, 2)
        .map((p) => p[0]!.toUpperCase())
        .join('');
}
