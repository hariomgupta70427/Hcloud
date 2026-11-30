import type { ShareRecord } from '@/index/fileIndex';

/**
 * Share links (R4), account-mode edition.
 *
 * There is no server, so a link cannot hand bytes to a signed-out browser — MTProto
 * needs a session. What a link CAN do here: carry an opaque capability token in the
 * URL FRAGMENT (never transmitted to any host), which any device signed into the SAME
 * Telegram account resolves against its own oplog-synced index (`getShare(token)`).
 * The token encodes nothing; the record in the channel is the authority, so revoking
 * the record kills the link on every device at once.
 *
 * Public, signed-out sharing would need a bot or an operator relay — that is the R4
 * fork that is deliberately NOT built (docs/PLAN-2026-11-06.md). This module is the
 * same-account path, and every decision here is pure and unit-tested.
 */

export const SHARE_PATH = '/app/share';

/** Fragment key: `#s=<token>`. */
export const SHARE_HASH_KEY = 's';

/** sessionStorage key used to carry the token across the sign-in redirect. */
export const SHARE_TOKEN_STORAGE_KEY = 'hcloud-share-token';

/** 128 bits, base64url without padding = 22 chars. Matches ShareRecord's doc. */
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

export function newShareToken(): string {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

/** The fragment for a token: `#s=<token>`. */
export function shareHash(token: string): string {
    return `#${SHARE_HASH_KEY}=${token}`;
}

/**
 * Read the token out of a location hash. Accepts `#s=...` and a bare `s=...`.
 * Returns null for anything that is not exactly a 22-char base64url token — a
 * malformed fragment must read as "no link", never as a token we then look up.
 */
export function parseShareHash(hash: string): string | null {
    const h = hash.startsWith('#') ? hash.slice(1) : hash;
    if (!h.startsWith(`${SHARE_HASH_KEY}=`)) return null;
    const token = h.slice(SHARE_HASH_KEY.length + 1);
    return TOKEN_RE.test(token) ? token : null;
}

/** The full share link. The token lives in the fragment, which is never sent anywhere. */
export function shareUrl(origin: string, token: string): string {
    return `${origin}${SHARE_PATH}${shareHash(token)}`;
}

/**
 * The public origin a copied share link must carry.
 * Must stay in sync with `HCLOUD_WEB_HOST` in `src/lib/nativeShell.ts` — the
 * host the Android app honours for deep links.
 */
export const HCLOUD_PUBLIC_ORIGIN = 'https://hcloud.pages.dev';

/**
 * The origin a minted share link must carry.
 *
 * Inside a native shell `window.location.origin` is a shell-local origin
 * that only resolves inside that shell — Tauri serves from
 * `https://tauri.localhost`, Capacitor from `https://localhost` — so a link
 * minted with it is dead in any real browser (Windows round 2 item 8: Copy
 * link on Windows produced `tauri.localhost/app/share#s=...`, which Chrome
 * answers with ERR_CONNECTION_REFUSED). A native shell therefore always
 * mints on the public origin; the web app mints on its own origin, which in
 * production already IS the public origin, and in dev stays local, as a dev
 * link should.
 */
export function shareLinkOrigin(currentOrigin: string, inNativeShell: boolean): string {
    return inNativeShell ? HCLOUD_PUBLIC_ORIGIN : currentOrigin;
}

export type ShareCheck =
    | { kind: 'ok' }
    | { kind: 'not-found'; reason: string }
    | { kind: 'revoked'; reason: string }
    | { kind: 'expired'; reason: string };

/**
 * Is this share record usable right now? The record is the authority: a revoked or
 * expired record refuses even though the token itself is well-formed.
 */
export function checkShare(record: ShareRecord | null, now: number): ShareCheck {
    if (!record) {
        return { kind: 'not-found', reason: 'No shared file matches this link.' };
    }
    if (record.revokedAt !== null) {
        return { kind: 'revoked', reason: 'This link was revoked by its owner.' };
    }
    if (record.expiresAt !== null && Date.parse(record.expiresAt) <= now) {
        return { kind: 'expired', reason: 'This link has expired.' };
    }
    return { kind: 'ok' };
}

/** True when the record is live (not revoked, not expired) at `now`. */
export function isActiveShare(record: ShareRecord, now: number): boolean {
    return checkShare(record, now).kind === 'ok';
}

/**
 * Share expiry default (research D-2026-11-27-C, audit #6).
 *
 * Drive/MEGA/Box/OneDrive all gate expiry behind paid plans; HCloud ships it
 * free and ON by default, because expiry is a local decision — the link stops
 * resolving after a date, no paid service needed — and it serves frozen D8
 * ("no permanent public links") better than optional expiry does. New links
 * default to 30 days; 7 / 30 / 90 are the offered choices, and "no expiry" is
 * an explicit opt-in the UI must label as such (it is not the default and
 * must never be minted silently — see the securityGuards test).
 */
export const DEFAULT_SHARE_EXPIRY_DAYS = 30;
export const SHARE_EXPIRY_OPTIONS_DAYS: readonly number[] = [7, 30, 90];

/** ISO expiry for a link minted at `nowMs`, `days` out. */
export function defaultShareExpiry(nowMs: number, days: number = DEFAULT_SHARE_EXPIRY_DAYS): string {
    return new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Trash disables a share; restore does NOT revive it (MEGA rule, audit #6).
 *
 * Moving a shared file to Trash revokes every live share at the trash time, so
 * the link dies the moment the file leaves the drive. Restoring the file does
 * not un-revoke anything — the owner mints a fresh link. Pure: returns the
 * revoked COPIES the caller must persist with `putShare`; records that are
 * already revoked or expired are left out (nothing to do, nothing to rewrite).
 */
export function revokeSharesForTrashed(records: readonly ShareRecord[], nowMs: number): ShareRecord[] {
    const nowIso = new Date(nowMs).toISOString();
    return records
        .filter((r) => isActiveShare(r, nowMs))
        .map((r) => ({ ...r, revokedAt: nowIso }));
}

/* ── the deep-link back into the drive ─────────────────────────────────── */

export const OPEN_PARAM = 'open';

/**
 * The `?open=<entryId>` parameter: a share link lands in the file's own folder with
 * this set, and the drive opens the entry exactly as a double-click would. Root's
 * absence is meaningful only for `folder`; `open` is simply absent when unused.
 */
export function openFromSearch(search: string): string | null {
    const raw = new URLSearchParams(search).get(OPEN_PARAM);
    return raw && raw.length > 0 ? raw : null;
}

export function searchForOpen(id: string | null): string {
    return id ? `&${OPEN_PARAM}=${encodeURIComponent(id)}` : '';
}
