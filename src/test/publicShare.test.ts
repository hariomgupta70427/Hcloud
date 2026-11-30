import { describe, it, expect, vi } from 'vitest';
import {
    PUBLIC_SHARE_EXPIRY_DAYS,
    PUBLIC_SHARE_MAX_BYTES,
    PUBLIC_SHARE_WORKER_ORIGIN,
    deletePublicShare,
    getPublicShare,
    isPublicShareable,
    loadPublicShares,
    parsePublicShareResponse,
    publicShareExpiry,
    publicShareUrl,
    revokePublicShare,
    savePublicShare,
    uploadPublicShare,
    type PublicShareRecord,
} from '@/lib/publicShare';

/** A Map-backed stand-in for localStorage, so no test touches the real one. */
function fakeStorage(entries: Record<string, string> = {}): Storage {
    const map = new Map<string, string>(Object.entries(entries));
    return {
        get length() {
            return map.size;
        },
        key: (i: number) => [...map.keys()][i] ?? null,
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
            map.set(k, v);
        },
        removeItem: (k: string) => {
            map.delete(k);
        },
        clear: () => map.clear(),
    };
}

function record(over: Partial<PublicShareRecord> = {}): PublicShareRecord {
    return {
        url: 'https://hcloud-share.guptahariom049.workers.dev/f/AAAAAAAAAAAAAAAAAAAAAA',
        key: 'AAAAAAAAAAAAAAAAAAAAAA',
        revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
        expiresAt: '2026-12-27T00:00:00.000Z',
        filename: 'photo.jpg',
        size: 1234,
        entryId: 'e1',
        createdAt: '2026-11-27T00:00:00.000Z',
        ...over,
    };
}

describe('public share constants', () => {
    it('points at the deployed hcloud-share Worker', () => {
        expect(PUBLIC_SHARE_WORKER_ORIGIN).toBe('https://hcloud-share.guptahariom049.workers.dev');
    });

    it('caps a public share at 100 MB, the Workers free-plan request limit', () => {
        expect(PUBLIC_SHARE_MAX_BYTES).toBe(100 * 1024 * 1024);
        expect(isPublicShareable(100 * 1024 * 1024)).toBe(true);
        expect(isPublicShareable(100 * 1024 * 1024 + 1)).toBe(false);
        expect(isPublicShareable(0)).toBe(false);
    });

    it('expires links after 30 days', () => {
        expect(PUBLIC_SHARE_EXPIRY_DAYS).toBe(30);
        expect(publicShareExpiry(Date.parse('2026-11-27T00:00:00.000Z'))).toBe(
            '2026-12-27T00:00:00.000Z'
        );
    });

    it('builds the public link as <worker>/f/<key>', () => {
        expect(publicShareUrl(PUBLIC_SHARE_WORKER_ORIGIN, 'AAAAAAAAAAAAAAAAAAAAAA')).toBe(
            'https://hcloud-share.guptahariom049.workers.dev/f/AAAAAAAAAAAAAAAAAAAAAA'
        );
    });
});

describe('parsePublicShareResponse', () => {
    it('accepts a complete Worker response', () => {
        const parsed = parsePublicShareResponse({
            url: 'https://hcloud-share.guptahariom049.workers.dev/f/AAAAAAAAAAAAAAAAAAAAAA',
            key: 'AAAAAAAAAAAAAAAAAAAAAA',
            revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
            expiresAt: '2026-12-27T00:00:00.000Z',
            filename: 'photo.jpg',
            size: 1234,
        });
        expect(parsed.key).toBe('AAAAAAAAAAAAAAAAAAAAAA');
        expect(parsed.expiresAt).toBe('2026-12-27T00:00:00.000Z');
    });

    it('rejects a response with a malformed key', () => {
        expect(() =>
            parsePublicShareResponse({
                url: 'https://x/f/short',
                key: 'short',
                revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
                expiresAt: '2026-12-27T00:00:00.000Z',
                filename: 'photo.jpg',
                size: 1,
            })
        ).toThrow(/key/);
    });

    it('rejects a response missing the revoke token', () => {
        expect(() =>
            parsePublicShareResponse({
                url: 'https://x/f/AAAAAAAAAAAAAAAAAAAAAA',
                key: 'AAAAAAAAAAAAAAAAAAAAAA',
                expiresAt: '2026-12-27T00:00:00.000Z',
                filename: 'photo.jpg',
                size: 1,
            })
        ).toThrow(/revoke/);
    });

    it('rejects a non-object response', () => {
        expect(() => parsePublicShareResponse(null)).toThrow();
        expect(() => parsePublicShareResponse('ok')).toThrow();
    });
});

describe('uploadPublicShare', () => {
    it('POSTs the bytes to /share with the filename header and returns the record', async () => {
        const fetchImpl = vi.fn(async () => ({
            ok: true,
            status: 201,
            json: async () => ({
                url: 'https://hcloud-share.guptahariom049.workers.dev/f/AAAAAAAAAAAAAAAAAAAAAA',
                key: 'AAAAAAAAAAAAAAAAAAAAAA',
                revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
                expiresAt: '2026-12-27T00:00:00.000Z',
                filename: 'photo.jpg',
                size: 1234,
            }),
        }));
        const blob = new Blob(['bytes'], { type: 'image/jpeg' });
        const out = await uploadPublicShare(PUBLIC_SHARE_WORKER_ORIGIN, blob, 'photo.jpg', fetchImpl as never);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`${PUBLIC_SHARE_WORKER_ORIGIN}/share`);
        expect(init.method).toBe('POST');
        expect((init.headers as Record<string, string>)['X-Filename']).toBe('photo.jpg');
        expect(init.body).toBe(blob);
        expect(out.key).toBe('AAAAAAAAAAAAAAAAAAAAAA');
    });

    it('throws a readable error when the Worker refuses an oversized file', async () => {
        const fetchImpl = vi.fn(async () => ({
            ok: false,
            status: 413,
            json: async () => ({ error: 'File is larger than the 100 MB public-share limit.' }),
        }));
        const blob = new Blob(['x']);
        await expect(
            uploadPublicShare(PUBLIC_SHARE_WORKER_ORIGIN, blob, 'big.bin', fetchImpl as never)
        ).rejects.toThrow(/100 MB/);
    });

    it('throws when the Worker answers without a JSON error body', async () => {
        const fetchImpl = vi.fn(async () => ({
            ok: false,
            status: 500,
            json: async () => {
                throw new Error('no json');
            },
        }));
        const blob = new Blob(['x']);
        await expect(
            uploadPublicShare(PUBLIC_SHARE_WORKER_ORIGIN, blob, 'a.bin', fetchImpl as never)
        ).rejects.toThrow(/500/);
    });
});

describe('uploadPublicShare Content-Type (Track D item 7 — client side)', () => {
    it('derives the upload Content-Type from the filename when the blob type is generic', async () => {
        // The bytes come from the stream bridge as a blob whose type is the
        // Telegram-stored MIME — often application/octet-stream, which the
        // Worker used to store verbatim, so the link then downloaded instead
        // of previewing. The filename extension is the reliable signal.
        const fetchImpl = vi.fn(async () => ({
            ok: true,
            status: 201,
            json: async () => ({
                url: `${PUBLIC_SHARE_WORKER_ORIGIN}/f/AAAAAAAAAAAAAAAAAAAAAA`,
                key: 'AAAAAAAAAAAAAAAAAAAAAA',
                revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
                expiresAt: '2026-12-27T00:00:00.000Z',
                filename: 'song.mp3',
                size: 5,
            }),
        }));
        const blob = new Blob(['bytes'], { type: 'application/octet-stream' });
        await uploadPublicShare(PUBLIC_SHARE_WORKER_ORIGIN, blob, 'song.mp3', fetchImpl as never);
        const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect((init.headers as Record<string, string>)['Content-Type']).toBe('audio/mpeg');
    });

    it('keeps a specific blob type instead of the extension guess', async () => {
        const fetchImpl = vi.fn(async () => ({
            ok: true,
            status: 201,
            json: async () => ({
                url: `${PUBLIC_SHARE_WORKER_ORIGIN}/f/AAAAAAAAAAAAAAAAAAAAAA`,
                key: 'AAAAAAAAAAAAAAAAAAAAAA',
                revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
                expiresAt: '2026-12-27T00:00:00.000Z',
                filename: 'photo.jpg',
                size: 5,
            }),
        }));
        const blob = new Blob(['bytes'], { type: 'image/jpeg' });
        await uploadPublicShare(PUBLIC_SHARE_WORKER_ORIGIN, blob, 'photo.jpg', fetchImpl as never);
        const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect((init.headers as Record<string, string>)['Content-Type']).toBe('image/jpeg');
    });

    it('falls back to octet-stream when neither blob nor extension says anything', async () => {
        const fetchImpl = vi.fn(async () => ({
            ok: true,
            status: 201,
            json: async () => ({
                url: `${PUBLIC_SHARE_WORKER_ORIGIN}/f/AAAAAAAAAAAAAAAAAAAAAA`,
                key: 'AAAAAAAAAAAAAAAAAAAAAA',
                revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
                expiresAt: '2026-12-27T00:00:00.000Z',
                filename: 'mystery',
                size: 5,
            }),
        }));
        const blob = new Blob(['bytes']);
        await uploadPublicShare(PUBLIC_SHARE_WORKER_ORIGIN, blob, 'mystery', fetchImpl as never);
        const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream');
    });
});

describe('revokePublicShare', () => {
    it('POSTs the key and revoke token as JSON to /revoke', async () => {
        const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
        await revokePublicShare(
            PUBLIC_SHARE_WORKER_ORIGIN,
            'AAAAAAAAAAAAAAAAAAAAAA',
            'BBBBBBBBBBBBBBBBBBBBBB',
            fetchImpl as never
        );
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`${PUBLIC_SHARE_WORKER_ORIGIN}/revoke`);
        expect(JSON.parse(String(init.body))).toEqual({
            key: 'AAAAAAAAAAAAAAAAAAAAAA',
            revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
        });
    });

    it('throws on a wrong revoke token', async () => {
        const fetchImpl = vi.fn(async () => ({
            ok: false,
            status: 403,
            json: async () => ({ error: 'Wrong revoke token.' }),
        }));
        await expect(
            revokePublicShare(
                PUBLIC_SHARE_WORKER_ORIGIN,
                'AAAAAAAAAAAAAAAAAAAAAA',
                'BBBBBBBBBBBBBBBBBBBBBB',
                fetchImpl as never
            )
        ).rejects.toThrow(/Wrong revoke token/);
    });
});

describe('local public-share records', () => {
    it('round-trips a record per entry through the storage helper', () => {
        const storage = fakeStorage();
        savePublicShare(storage, record());
        expect(getPublicShare(storage, 'e1')?.url).toContain('/f/AAAAAAAAAAAAAAAAAAAAAA');
        expect(getPublicShare(storage, 'missing')).toBeNull();
        deletePublicShare(storage, 'e1');
        expect(getPublicShare(storage, 'e1')).toBeNull();
    });

    it('keeps records for other entries when one is deleted', () => {
        const storage = fakeStorage();
        savePublicShare(storage, record());
        savePublicShare(storage, record({ entryId: 'e2', key: 'CCCCCCCCCCCCCCCCCCCCCC' }));
        deletePublicShare(storage, 'e1');
        expect(getPublicShare(storage, 'e2')?.key).toBe('CCCCCCCCCCCCCCCCCCCCCC');
        expect(Object.keys(loadPublicShares(storage))).toEqual(['e2']);
    });

    it('treats corrupted stored JSON as no shares, never throws', () => {
        const storage = fakeStorage({ 'hcloud-public-shares': '{not json' });
        expect(loadPublicShares(storage)).toEqual({});
        expect(getPublicShare(storage, 'e1')).toBeNull();
    });

    it('ignores a stored record with a malformed key', () => {
        const storage = fakeStorage();
        savePublicShare(storage, record());
        const all = loadPublicShares(storage);
        all['e1'] = { ...all['e1'], key: 'short' };
        storage.setItem('hcloud-public-shares', JSON.stringify(all));
        expect(getPublicShare(storage, 'e1')).toBeNull();
    });
});
