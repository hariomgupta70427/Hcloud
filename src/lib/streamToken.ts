/**
 * Per-request stream tokens (audit #8).
 *
 * Before this, a stream URL was only an address: `/hcloud-stream/<opaque-id>/…`
 * served any file to anything on this origin, forever, with no expiry — a URL
 * copied out of devtools or a log kept working. A token makes the URL a
 * short-lived capability instead:
 *  - bound to ONE manifest id (a token for file A serves nothing for file B);
 *  - 60-minute sliding window (each successful use refreshes it; an unused
 *    token dies after 60 minutes);
 *  - in-memory only (the registry dies with the page — a token never survives
 *    a reload, and nothing about it is persisted);
 *  - capped at 1,000 entries, oldest evicted first (thumbnails mint tokens on
 *    every listing render, so the registry must be bounded).
 *
 * What it is NOT: authentication. Any script running on this origin can mint
 * its own token through the same code, and a token copied within its window
 * still works. The honest claim is narrower: a leaked or stale URL stops
 * working quickly, and trashing a file kills its tokens immediately.
 * The SW forwards `pathname + search` unchanged, so the `t=` query reaches
 * `serveRange` in streamBridge.ts with no worker change.
 */

export const STREAM_TOKEN_TTL_MS = 60 * 60 * 1000;
export const STREAM_TOKEN_MAX_ENTRIES = 1000;

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function randomToken(): string {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = bytes[i + 1] ?? 0;
        const b2 = bytes[i + 2] ?? 0;
        out += BASE64URL[b0 >> 2];
        out += BASE64URL[((b0 & 0x03) << 4) | (b1 >> 4)];
        if (i + 1 < bytes.length) out += BASE64URL[((b1 & 0x0f) << 2) | (b2 >> 6)];
        if (i + 2 < bytes.length) out += BASE64URL[b2 & 0x3f];
    }
    return out;
}

interface TokenEntry {
    manifestId: string;
    lastSeen: number;
}

/** Insertion-ordered: the first key is the oldest token. */
const registry = new Map<string, TokenEntry>();

function pruneExpired(nowMs: number): void {
    for (const [token, entry] of registry) {
        if (nowMs - entry.lastSeen >= STREAM_TOKEN_TTL_MS) registry.delete(token);
    }
}

export function mintStreamToken(manifestId: string, nowMs: number = Date.now()): string {
    pruneExpired(nowMs);
    const token = randomToken();
    registry.set(token, { manifestId, lastSeen: nowMs });
    while (registry.size > STREAM_TOKEN_MAX_ENTRIES) {
        const oldest = registry.keys().next().value;
        if (oldest === undefined) break;
        registry.delete(oldest);
    }
    return token;
}

/** True only for a live token bound to this manifest. A success refreshes the window. */
export function validateStreamToken(token: string | null, manifestId: string, nowMs: number = Date.now()): boolean {
    if (!token) return false;
    const entry = registry.get(token);
    if (!entry || entry.manifestId !== manifestId) return false;
    if (nowMs - entry.lastSeen >= STREAM_TOKEN_TTL_MS) {
        registry.delete(token);
        return false;
    }
    entry.lastSeen = nowMs;
    return true;
}

/** Kill every live token for a manifest — called when its file is trashed. */
export function revokeStreamTokens(manifestId: string): void {
    for (const [token, entry] of registry) {
        if (entry.manifestId === manifestId) registry.delete(token);
    }
}

/** Test hook: empty the registry between tests. */
export function clearStreamTokens(): void {
    registry.clear();
}
