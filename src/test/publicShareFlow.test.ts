import { describe, it, expect, vi } from 'vitest';
import type { IndexEntry } from '@/index/index';
import type { ClickPlan } from '@/pages/filesView';
import { createPublicLinkForEntry } from '@/lib/publicShareFlow';
import { PUBLIC_SHARES_STORAGE_KEY } from '@/lib/publicShare';

function entry(over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry {
    return {
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'image/png',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-29T10:00:00.000Z',
        trashedAt: null,
        status: 'complete',
        durableBytes: 1024,
        contentRoot: 'a'.repeat(64),
        manifest: null,
        ...over,
    };
}

function viewPlan(): ClickPlan {
    return {
        kind: 'view',
        manifestId: 'm1',
        fileName: 'photo.png',
        mode: 'image',
        confidence: 'high',
        inlineUrl: 'https://x/inline',
        downloadUrl: 'https://x/download',
    } as unknown as ClickPlan;
}

function storageStub(initial: Record<string, unknown> = {}): { store: Map<string, string>; storage: Storage } {
    const store = new Map<string, string>(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
    const storage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
            store.set(k, v);
        },
        removeItem: (k: string) => {
            store.delete(k);
        },
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() {
            return store.size;
        },
    } as unknown as Storage;
    return { store, storage };
}

const CANNED = {
    url: 'https://hcloud-share.guptahariom049.workers.dev/f/AAAAAAAAAAAAAAAAAAAAAA',
    key: 'AAAAAAAAAAAAAAAAAAAAAA',
    revokeToken: 'BBBBBBBBBBBBBBBBBBBBBB',
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    filename: 'photo.png',
    size: 1024,
};

describe('createPublicLinkForEntry (Round 3 — viewer + Details share one flow)', () => {
    it('refuses a file over the 100 MB cap before planning anything', async () => {
        const plan = vi.fn();
        const readBlob = vi.fn();
        const upload = vi.fn();
        await expect(
            createPublicLinkForEntry(entry({ id: 'e1', name: 'big.mp4', size: 101 * 1024 * 1024 }), {
                plan,
                readBlob,
                upload,
            })
        ).rejects.toThrow(/capped at 100/);
        expect(plan).not.toHaveBeenCalled();
        expect(readBlob).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();
    });

    it('refuses an empty file', async () => {
        const upload = vi.fn();
        await expect(
            createPublicLinkForEntry(entry({ id: 'e1', name: 'empty.txt', size: 0 }), {
                plan: vi.fn(),
                readBlob: vi.fn(),
                upload,
            })
        ).rejects.toThrow(/capped at 100/);
        expect(upload).not.toHaveBeenCalled();
    });

    it('refuses a folder', async () => {
        await expect(
            createPublicLinkForEntry(entry({ id: 'f1', name: 'docs', kind: 'folder' }), {
                plan: vi.fn(),
                readBlob: vi.fn(),
            })
        ).rejects.toThrow(/Folders cannot be shared/);
    });

    it('reuses a live stored link without planning, reading, or uploading', async () => {
        const { storage } = storageStub({
            [PUBLIC_SHARES_STORAGE_KEY]: {
                e1: { ...CANNED, entryId: 'e1', createdAt: new Date().toISOString() },
            },
        });
        const plan = vi.fn();
        const readBlob = vi.fn();
        const upload = vi.fn();
        const out = await createPublicLinkForEntry(entry({ id: 'e1', name: 'photo.png' }), {
            plan,
            readBlob,
            upload,
            storage,
        });
        expect(out).toEqual({ kind: 'ready', url: CANNED.url, expiresAt: CANNED.expiresAt, reused: true });
        expect(plan).not.toHaveBeenCalled();
        expect(readBlob).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();
    });

    it('creates a fresh link when the stored one expired', async () => {
        const { storage } = storageStub({
            [PUBLIC_SHARES_STORAGE_KEY]: {
                e1: {
                    ...CANNED,
                    entryId: 'e1',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    expiresAt: '2026-01-31T00:00:00.000Z',
                },
            },
        });
        const upload = vi.fn().mockResolvedValue(CANNED);
        const out = await createPublicLinkForEntry(entry({ id: 'e1', name: 'photo.png' }), {
            plan: () => viewPlan(),
            readBlob: async () => new Blob(['x'.repeat(1024)], { type: 'image/png' }),
            upload,
            storage,
        });
        expect(out).toEqual({ kind: 'ready', url: CANNED.url, expiresAt: CANNED.expiresAt, reused: false });
        expect(upload).toHaveBeenCalledTimes(1);
    });

    it('maps a blocked plan onto refused without reading or uploading', async () => {
        const blocked = { kind: 'blocked', why: 'no-session', headline: 'Sign in', detail: 'd' } as unknown as ClickPlan;
        const readBlob = vi.fn();
        const upload = vi.fn();
        const out = await createPublicLinkForEntry(entry({ id: 'e1', name: 'photo.png' }), {
            plan: () => blocked,
            readBlob,
            upload,
        });
        expect(out.kind).toBe('refused');
        expect(readBlob).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();
    });

    it('maps a not-ready plan onto refused without reading or uploading', async () => {
        const notReady = {
            kind: 'not-ready',
            stage: 'worker',
            headline: 'Not ready',
            detail: 'd',
            reloadFixes: true,
        } as unknown as ClickPlan;
        const readBlob = vi.fn();
        const upload = vi.fn();
        const out = await createPublicLinkForEntry(entry({ id: 'e1', name: 'photo.png' }), {
            plan: () => notReady,
            readBlob,
            upload,
        });
        expect(out.kind).toBe('refused');
        expect(readBlob).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();
    });

    it('uploads the read bytes and saves the record on the happy path', async () => {
        const { store, storage } = storageStub();
        const blob = new Blob(['x'.repeat(1024)], { type: 'image/png' });
        const upload = vi.fn().mockResolvedValue(CANNED);
        const out = await createPublicLinkForEntry(entry({ id: 'e1', name: 'photo.png' }), {
            plan: () => viewPlan(),
            readBlob: async () => blob,
            upload,
            storage,
        });
        expect(out).toEqual({ kind: 'ready', url: CANNED.url, expiresAt: CANNED.expiresAt, reused: false });
        expect(upload).toHaveBeenCalledWith(
            'https://hcloud-share.guptahariom049.workers.dev',
            blob,
            'photo.png'
        );
        const saved = JSON.parse(store.get(PUBLIC_SHARES_STORAGE_KEY) ?? '{}') as Record<string, { key: string }>;
        expect(saved.e1?.key).toBe(CANNED.key);
    });

    it('refuses a blob that grew past the cap after the read (truncated-read defence)', async () => {
        const upload = vi.fn();
        await expect(
            createPublicLinkForEntry(entry({ id: 'e1', name: 'photo.png', size: 1024 }), {
                plan: () => viewPlan(),
                // No 101 MB allocation: the helper only reads .size before
                // refusing, so a size-only stand-in proves the check.
                readBlob: async () => ({ size: 101 * 1024 * 1024 }) as unknown as Blob,
                upload,
            })
        ).rejects.toThrow(/capped at 100/);
        expect(upload).not.toHaveBeenCalled();
    });
});
