import { describe, it, expect, beforeEach } from 'vitest';
import { LocalFileIndex, MemoryStore, type LocalFileIndexPorts } from '@/index/localFileIndex';
import { assertName, type FileIndex, type ShareRecord } from '@/index/fileIndex';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';

/**
 * The index is tested through the INTERFACE, against the IndexedDB implementation's
 * logic with a memory store underneath.
 *
 * Every rule that can silently destroy a user's view of their files lives here:
 * `parentId` never `''` (invariant 4), a folder move that would detach a subtree,
 * trash that would orphan children, restore that would put something back inside a
 * still-trashed parent, and totals that must never count trashed bytes as reclaimed
 * while §16's deletion does not exist.
 */

function manifest(over: Partial<FileManifest> = {}): FileManifest {
    const m = beginManifest({
        id: over.id ?? crypto.randomUUID(),
        name: over.name ?? 'clip.mp4',
        mimeType: 'video/mp4',
        size: over.size ?? 1000,
        sourceLastModified: 0,
        chatId: '-1001',
    });
    m.status = 'complete';
    m.durableBytes = m.size;
    m.contentRoot = 'a'.repeat(64);
    m.parts[0].messageId = 7;
    return { ...m, ...over };
}

function ports(): LocalFileIndexPorts & { manifestMap: Map<string, FileManifest> } {
    const manifestMap = new Map<string, FileManifest>();
    return {
        entries: new MemoryStore(),
        shares: new MemoryStore(),
        manifests: {
            all: async () => [...manifestMap.values()],
            get: async (id) => manifestMap.get(id) ?? null,
            delete: async (id) => void manifestMap.delete(id),
        },
        manifestMap,
    };
}

let p: ReturnType<typeof ports>;
let index: FileIndex;

beforeEach(async () => {
    p = ports();
    index = new LocalFileIndex(p);
    await index.open();
});

async function addFile(name: string, parentId: string | null = null, size = 1000) {
    const m = manifest({ name, size });
    p.manifestMap.set(m.id, m);
    return index.putFile(m, parentId);
}

describe('parentId is string | null, never the empty string', () => {
    it('normalises an empty-string parent to root on write', async () => {
        const f = await addFile('a.mp4', '' as unknown as string);
        expect(f.parentId).toBeNull();
        // The listing that '' can never match must still find it.
        expect((await index.list(null)).map((e) => e.id)).toContain(f.id);
    });

    it('normalises an empty-string parent on read of the listing', async () => {
        const f = await addFile('a.mp4');
        await index.move(f.id, '   ');
        expect((await index.get(f.id))!.parentId).toBeNull();
        expect((await index.list(null)).map((e) => e.id)).toContain(f.id);
    });

    it('treats a whitespace-only parent as root when listing', async () => {
        await addFile('a.mp4');
        expect(await index.list('' as unknown as string)).toHaveLength(1);
    });
});

describe('names', () => {
    it('refuses an empty name', () => {
        expect(() => assertName('   ')).toThrow(/cannot be empty/);
    });

    it('refuses a path separator, so a name is never ambiguous with a path', () => {
        expect(() => assertName('a/b')).toThrow(/cannot contain/);
        expect(() => assertName('a\\b')).toThrow(/cannot contain/);
    });

    it('trims on rename', async () => {
        const f = await addFile('a.mp4');
        await index.rename(f.id, '  renamed.mp4  ');
        expect((await index.get(f.id))!.name).toBe('renamed.mp4');
    });

    it('renames the index entry without touching the Telegram document name', async () => {
        const f = await addFile('original.mp4');
        await index.rename(f.id, 'display.mp4');
        const entry = await index.get(f.id);
        expect(entry!.name).toBe('display.mp4');
        expect(entry!.manifest!.name).toBe('original.mp4');
    });
});

describe('folders and navigation', () => {
    it('lists folders before files, folders by name and files newest first', async () => {
        const zeta = await index.createFolder('zeta', null);
        const alpha = await index.createFolder('alpha', null);
        const first = await addFile('old.mp4');
        await new Promise((r) => setTimeout(r, 2));
        const second = await addFile('new.mp4');
        const rows = await index.list(null);
        expect(rows.map((r) => r.id)).toEqual([alpha.id, zeta.id, second.id, first.id]);
    });

    it('builds a breadcrumb from root to the entry', async () => {
        const a = await index.createFolder('a', null);
        const b = await index.createFolder('b', a.id);
        const c = await index.createFolder('c', b.id);
        expect((await index.path(c.id)).map((e) => e.name)).toEqual(['a', 'b', 'c']);
        expect(await index.path(null)).toEqual([]);
    });

    it('refuses to create a folder inside a file', async () => {
        const f = await addFile('a.mp4');
        await expect(index.createFolder('bad', f.id)).rejects.toThrow(/inside a file/);
    });

    it('reports a folder with no bytes rather than a fake size', async () => {
        const folder = await index.createFolder('a', null);
        expect(folder.size).toBe(0);
        expect(folder.manifest).toBeNull();
    });
});

describe('move refuses anything that would detach a subtree', () => {
    it('refuses to move an entry into itself', async () => {
        const a = await index.createFolder('a', null);
        await expect(index.move(a.id, a.id)).rejects.toThrow(/into itself/);
    });

    it('refuses to move a folder into its own descendant', async () => {
        const a = await index.createFolder('a', null);
        const b = await index.createFolder('b', a.id);
        const c = await index.createFolder('c', b.id);
        // Allowing this detaches a, b and c from the root: nothing would list them.
        await expect(index.move(a.id, c.id)).rejects.toThrow(/own descendant/);
        expect((await index.path(c.id)).map((e) => e.name)).toEqual(['a', 'b', 'c']);
    });

    it('refuses to move into a file', async () => {
        const f = await addFile('a.mp4');
        const g = await index.createFolder('g', null);
        await expect(index.move(g.id, f.id)).rejects.toThrow(/into a file/);
    });

    it('refuses to move into an entry that does not exist', async () => {
        const f = await addFile('a.mp4');
        await expect(index.move(f.id, 'nope')).rejects.toThrow(/no such entry/);
    });

    it('allows a legitimate move and reflects it in both listings', async () => {
        const a = await index.createFolder('a', null);
        const f = await addFile('x.mp4');
        await index.move(f.id, a.id);
        expect(await index.list(null)).toHaveLength(1);
        expect((await index.list(a.id)).map((e) => e.name)).toEqual(['x.mp4']);
    });
});

describe('trash and restore keep everything reachable', () => {
    it('trashes a folder and its whole subtree, so nothing is left unreachable', async () => {
        const a = await index.createFolder('a', null);
        const b = await index.createFolder('b', a.id);
        const f = await addFile('deep.mp4', b.id);
        await index.trash(a.id);
        expect(await index.list(null)).toHaveLength(0);
        expect((await index.get(f.id))!.trashedAt).not.toBeNull();
        expect((await index.listTrash()).map((e) => e.id).sort()).toEqual([a.id, b.id, f.id].sort());
    });

    it('restores the same subtree it trashed', async () => {
        const a = await index.createFolder('a', null);
        const f = await addFile('deep.mp4', a.id);
        await index.trash(a.id);
        await index.restore(a.id);
        expect((await index.list(null)).map((e) => e.id)).toEqual([a.id]);
        expect((await index.list(a.id)).map((e) => e.id)).toEqual([f.id]);
    });

    it('does not resurrect a child that was already in the trash beforehand', async () => {
        const a = await index.createFolder('a', null);
        const f = await addFile('already.mp4', a.id);
        await index.trash(f.id);
        await new Promise((r) => setTimeout(r, 2));
        await index.trash(a.id);
        await index.restore(a.id);
        expect((await index.get(a.id))!.trashedAt).toBeNull();
        expect((await index.get(f.id))!.trashedAt).not.toBeNull();
    });

    it('restores to the root when the original parent is still trashed', async () => {
        const a = await index.createFolder('a', null);
        const f = await addFile('x.mp4', a.id);
        await index.trash(a.id);
        // Restoring only the child would otherwise put it inside a folder that is in
        // no listing, i.e. make it unreachable while appearing restored.
        await index.restore(f.id);
        const entry = await index.get(f.id);
        expect(entry!.trashedAt).toBeNull();
        expect(entry!.parentId).toBeNull();
        expect((await index.list(null)).map((e) => e.id)).toContain(f.id);
    });

    it('hides trashed entries from a listing unless asked', async () => {
        const f = await addFile('x.mp4');
        await index.trash(f.id);
        expect(await index.list(null)).toHaveLength(0);
        expect(await index.list(null, { includeTrashed: true })).toHaveLength(1);
    });

    it('is idempotent', async () => {
        const f = await addFile('x.mp4');
        await index.trash(f.id);
        const at = (await index.get(f.id))!.trashedAt;
        await index.trash(f.id);
        expect((await index.get(f.id))!.trashedAt).toBe(at);
        await index.restore(f.id);
        await index.restore(f.id);
        expect((await index.get(f.id))!.trashedAt).toBeNull();
    });
});

describe('purge removes the record, and says nothing about the bytes', () => {
    it('removes the entry and its manifest', async () => {
        const f = await addFile('x.mp4');
        await index.purge(f.id);
        expect(await index.get(f.id)).toBeNull();
        expect(p.manifestMap.has(f.id)).toBe(false);
    });

    it('purges a whole subtree', async () => {
        const a = await index.createFolder('a', null);
        const f = await addFile('x.mp4', a.id);
        await index.purge(a.id);
        expect(await index.get(a.id)).toBeNull();
        expect(await index.get(f.id)).toBeNull();
    });
});

describe('totals never claim trashed bytes were reclaimed', () => {
    it('counts complete files, folders and bytes', async () => {
        await index.createFolder('a', null);
        await addFile('one.mp4', null, 1500);
        await addFile('two.mp4', null, 2500);
        const t = await index.totals();
        expect(t).toMatchObject({ files: 2, folders: 1, bytes: 4000, trashedBytes: 0, uploading: 0 });
    });

    it('moves a trashed file into trashedBytes and OUT of bytes', async () => {
        const f = await addFile('one.mp4', null, 1500);
        await addFile('two.mp4', null, 2500);
        await index.trash(f.id);
        const t = await index.totals();
        // §16: the bytes are still in Telegram. Counting them as freed would be a
        // false claim about the user's storage.
        expect(t.bytes).toBe(2500);
        expect(t.trashedBytes).toBe(1500);
        expect(t.files).toBe(1);
    });

    it('counts an unfinished upload as uploading and not as bytes', async () => {
        const m = manifest({ name: 'part.bin', size: 9000 });
        m.status = 'uploading';
        m.durableBytes = 4096;
        m.contentRoot = '';
        p.manifestMap.set(m.id, m);
        await index.putFile(m, null);
        const t = await index.totals();
        expect(t.uploading).toBe(1);
        expect(t.bytes).toBe(0);
    });
});

describe('putFile is idempotent, because the upload writes the manifest repeatedly', () => {
    it('does not create a second row for a resumed upload', async () => {
        const m = manifest({ name: 'big.bin', size: 5000 });
        m.status = 'uploading';
        p.manifestMap.set(m.id, m);
        await index.putFile(m, null);
        m.durableBytes = 4096;
        await index.putFile(m, null);
        m.status = 'complete';
        m.durableBytes = 5000;
        await index.putFile(m, null);
        expect(await index.list(null)).toHaveLength(1);
        expect((await index.get(m.id))!.status).toBe('complete');
    });

    it('keeps a rename across a later manifest write', async () => {
        const m = manifest({ name: 'original.bin' });
        p.manifestMap.set(m.id, m);
        await index.putFile(m, null);
        await index.rename(m.id, 'renamed.bin');
        await index.putFile(m, null);
        expect((await index.get(m.id))!.name).toBe('renamed.bin');
    });
});

describe('open() adopts files uploaded before the index existed', () => {
    it('creates an entry for a manifest that has none, at the root', async () => {
        const m = manifest({ name: 'legacy.mp4' });
        p.manifestMap.set(m.id, m);
        const fresh = new LocalFileIndex(p);
        await fresh.open();
        const rows = await fresh.list(null);
        expect(rows.map((r) => r.name)).toEqual(['legacy.mp4']);
    });

    it('does not duplicate on a second open', async () => {
        const m = manifest({ name: 'legacy.mp4' });
        p.manifestMap.set(m.id, m);
        const fresh = new LocalFileIndex(p);
        await fresh.open();
        await fresh.open();
        expect(await fresh.list(null)).toHaveLength(1);
    });
});

describe('share records hold no Telegram coordinate', () => {
    const record = (over: Partial<ShareRecord> = {}): ShareRecord => ({
        token: 'dGVzdC10b2tlbg',
        entryId: 'entry-1',
        createdAt: new Date().toISOString(),
        revokedAt: null,
        expiresAt: null,
        views: 0,
        downloads: 0,
        passwordSalt: null,
        ...over,
    });

    it('round-trips by token', async () => {
        await index.putShare(record());
        expect((await index.getShare('dGVzdC10b2tlbg'))!.entryId).toBe('entry-1');
        expect(await index.getShare('missing')).toBeNull();
    });

    it('lists an entry\'s shares newest first', async () => {
        await index.putShare(record({ token: 'a', createdAt: new Date(1000).toISOString() }));
        await index.putShare(record({ token: 'b', createdAt: new Date(2000).toISOString() }));
        await index.putShare(record({ token: 'c', entryId: 'other' }));
        expect((await index.listShares('entry-1')).map((s) => s.token)).toEqual(['b', 'a']);
    });

    it('has no field that could carry a document id, access hash or file reference', async () => {
        await index.putShare(record());
        const stored = await index.getShare('dGVzdC10b2tlbg');
        // The shape is the guarantee: coordinates live in the URL fragment, which is
        // never transmitted to any host.
        expect(Object.keys(stored!).sort()).toEqual([
            'createdAt', 'downloads', 'entryId', 'expiresAt', 'passwordSalt',
            'revokedAt', 'token', 'views',
        ]);
    });
});

describe('subscribe fires on mutation, so the UI never polls', () => {
    it('notifies on create, rename, move, trash, restore and purge', async () => {
        let count = 0;
        const off = index.subscribe(() => count++);
        const f = await addFile('x.mp4');
        await index.rename(f.id, 'y.mp4');
        const a = await index.createFolder('a', null);
        await index.move(f.id, a.id);
        await index.trash(f.id);
        await index.restore(f.id);
        await index.purge(f.id);
        expect(count).toBe(7);
        off();
        await addFile('z.mp4');
        expect(count).toBe(7);
    });
});

describe('listAll — every entry in every folder, for Recents and global search', () => {
    it('returns files and folders from nested folders, but never trashed entries', async () => {
        const docs = await index.createFolder('Docs', null);
        const deep = await index.createFolder('Deep', docs.id);
        const rootFile = await addFile('root.txt');
        const nested = await addFile('nested.txt', docs.id);
        const deepFile = await addFile('deep.txt', deep.id);
        await index.trash(nested.id);

        const all = await index.listAll();
        const ids = all.map((e) => e.id);
        expect(ids).toContain(docs.id);
        expect(ids).toContain(deep.id);
        expect(ids).toContain(rootFile.id);
        expect(ids).toContain(deepFile.id);
        expect(ids).not.toContain(nested.id);
    });
});
