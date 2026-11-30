import { resolveMimeType } from '@/lib/fileTypes';

/**
 * Public share links (R2 + Cloudflare Worker) — the additive path next to
 * same-account Telegram sharing in shareView.ts.
 *
 * Same-account links stay exactly as they are. A public link is a second
 * option in the share flow: the app uploads the file's bytes to the
 * `hcloud-share` Worker, which stores them in the private `hcloud-shares`
 * R2 bucket under a 128-bit random key and serves them back to anyone with
 * the link. The Worker reaches R2 through an R2 binding — there are no S3
 * keys anywhere in this flow, and the app never sees a credential.
 *
 * Rules, all enforced on both sides:
 * - 100 MB per file (the Workers free-plan request body limit). The app
 *   refuses anything bigger before it uploads; the Worker answers 413.
 * - Links expire after 30 days and are revocable. Expiry is enforced on
 *   every GET by the Worker; an expired object is deleted on first notice.
 * - Keys are 128-bit random (22-char base64url) and unguessable. There is
 *   deliberately no list endpoint on the Worker.
 * - Responses carry `Cache-Control: no-store`, so a revoked link stops
 *   working at once instead of lingering in a cache.
 *
 * Everything in this module is pure or injectable, and unit-tested.
 */

export const PUBLIC_SHARE_WORKER_ORIGIN = 'https://hcloud-share.guptahariom049.workers.dev';

/** 100 MB — the Workers free-plan request body limit. */
export const PUBLIC_SHARE_MAX_BYTES = 100 * 1024 * 1024;

/** Public links live 30 days, same as the same-account default. */
export const PUBLIC_SHARE_EXPIRY_DAYS = 30;

/** localStorage key for the owner's own public-share records. */
export const PUBLIC_SHARES_STORAGE_KEY = 'hcloud-public-shares';

/** 128 bits, base64url without padding = 22 chars. */
const KEY_RE = /^[A-Za-z0-9_-]{22}$/;

export interface PublicShareRecord {
    url: string;
    key: string;
    revokeToken: string;
    expiresAt: string;
    filename: string;
    size: number;
    entryId: string;
    createdAt: string;
}

export type PublicShareResult = Omit<PublicShareRecord, 'entryId' | 'createdAt'>;

/** The public link for a Worker key. */
export function publicShareUrl(origin: string, key: string): string {
    return `${origin}/f/${key}`;
}

/** ISO expiry for a public link minted at `nowMs`, `days` out. */
export function publicShareExpiry(nowMs: number, days: number = PUBLIC_SHARE_EXPIRY_DAYS): string {
    return new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString();
}

/** True when a file may be shared publicly: non-empty and within the cap. */
export function isPublicShareable(size: number): boolean {
    return size > 0 && size <= PUBLIC_SHARE_MAX_BYTES;
}

export function isValidPublicShareKey(key: string): boolean {
    return KEY_RE.test(key);
}

/**
 * Validate a Worker's /share response. A malformed answer is a bug in the
 * Worker or a stranger answering, never a link the UI may show.
 */
export function parsePublicShareResponse(input: unknown): PublicShareResult {
    if (!input || typeof input !== 'object') {
        throw new Error('The share server answered with an unreadable response.');
    }
    const r = input as Record<string, unknown>;
    if (typeof r.url !== 'string' || !r.url.startsWith('http')) {
        throw new Error('The share server answered without a public link.');
    }
    if (typeof r.key !== 'string' || !KEY_RE.test(r.key)) {
        throw new Error('The share server answered without a valid share key.');
    }
    if (typeof r.revokeToken !== 'string' || !KEY_RE.test(r.revokeToken)) {
        throw new Error('The share server answered without a revoke token.');
    }
    if (typeof r.expiresAt !== 'string' || Number.isNaN(Date.parse(r.expiresAt))) {
        throw new Error('The share server answered without an expiry date.');
    }
    if (typeof r.filename !== 'string' || r.filename.length === 0) {
        throw new Error('The share server answered without a filename.');
    }
    if (typeof r.size !== 'number' || r.size <= 0) {
        throw new Error('The share server answered without a file size.');
    }
    return {
        url: r.url,
        key: r.key,
        revokeToken: r.revokeToken,
        expiresAt: r.expiresAt,
        filename: r.filename,
        size: r.size,
    };
}

export type PublicShareFetch = typeof fetch;

async function readWorkerError(res: {
    status: number;
    json: () => Promise<unknown>;
}): Promise<string> {
    try {
        const body = await res.json();
        if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
            return (body as { error: string }).error;
        }
    } catch {
        /* the body is not JSON — fall through to the status line */
    }
    return `The share server answered ${res.status}.`;
}

/**
 * Upload a file's bytes to the Worker and return the public link record.
 * The filename rides in X-Filename (URL-encoded, the Worker decodes it).
 *
 * The request content type is NOT the blob's type verbatim: the blob comes
 * from the stream bridge, whose type is the Telegram-stored MIME — usually
 * application/octet-stream, which used to be stored as-is, so the link then
 * downloaded instead of previewing. resolveMimeType keeps a specific blob
 * type and replaces a generic one with the filename extension's type; the
 * Worker applies the same rule again at serve time, so a wrong type stored
 * before this fix is still corrected on read.
 */
export async function uploadPublicShare(
    origin: string,
    blob: Blob,
    filename: string,
    fetchImpl: PublicShareFetch = fetch
): Promise<PublicShareResult> {
    const res = await fetchImpl(`${origin}/share`, {
        method: 'POST',
        headers: {
            'Content-Type': resolveMimeType(filename, blob.type),
            'X-Filename': encodeURIComponent(filename),
        },
        body: blob,
    });
    if (!res.ok) {
        throw new Error(await readWorkerError(res));
    }
    return parsePublicShareResponse(await res.json());
}

/** Revoke a public link. The Worker deletes the object; the link 404s. */
export async function revokePublicShare(
    origin: string,
    key: string,
    revokeToken: string,
    fetchImpl: PublicShareFetch = fetch
): Promise<void> {
    const res = await fetchImpl(`${origin}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, revokeToken }),
    });
    if (!res.ok) {
        throw new Error(await readWorkerError(res));
    }
}

/* ── the owner's local record of their public links ─────────────────────── */

function defaultStorage(): Storage | null {
    try {
        if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
            return globalThis.localStorage;
        }
    } catch {
        /* private mode: no storage at all */
    }
    return null;
}

/**
 * All stored public-share records, keyed by entry id. Corrupted storage or
 * a record with a malformed key reads as "no shares", never a throw — the
 * panel must still render when storage is damaged.
 */
export function loadPublicShares(storage: Storage | null = defaultStorage()): Record<string, PublicShareRecord> {
    try {
        const raw = storage?.getItem(PUBLIC_SHARES_STORAGE_KEY);
        if (!raw) return {};
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        const out: Record<string, PublicShareRecord> = {};
        for (const [entryId, rec] of Object.entries(parsed as Record<string, unknown>)) {
            if (
                rec &&
                typeof rec === 'object' &&
                typeof (rec as { key?: unknown }).key === 'string' &&
                KEY_RE.test((rec as { key: string }).key) &&
                typeof (rec as { url?: unknown }).url === 'string'
            ) {
                out[entryId] = rec as PublicShareRecord;
            }
        }
        return out;
    } catch {
        return {};
    }
}

export function getPublicShare(
    storage: Storage | null | undefined,
    entryId: string
): PublicShareRecord | null {
    return loadPublicShares(storage ?? defaultStorage())[entryId] ?? null;
}

export function savePublicShare(storage: Storage | null | undefined, record: PublicShareRecord): void {
    const store = storage ?? defaultStorage();
    if (!store) return;
    try {
        const all = loadPublicShares(store);
        all[record.entryId] = record;
        store.setItem(PUBLIC_SHARES_STORAGE_KEY, JSON.stringify(all));
    } catch {
        /* storage full or unavailable — the link itself still works */
    }
}

export function deletePublicShare(storage: Storage | null | undefined, entryId: string): void {
    const store = storage ?? defaultStorage();
    if (!store) return;
    try {
        const all = loadPublicShares(store);
        delete all[entryId];
        store.setItem(PUBLIC_SHARES_STORAGE_KEY, JSON.stringify(all));
    } catch {
        /* nothing to do — the record is already unreachable */
    }
}
