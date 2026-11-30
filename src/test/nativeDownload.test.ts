import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatform, writeFile, appendFile, deleteFile } = vi.hoisted(() => ({
    isNativePlatform: vi.fn(() => false),
    writeFile: vi.fn(async () => ({ uri: 'file:///documents/x' })),
    appendFile: vi.fn(async () => {}),
    deleteFile: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform },
}));
vi.mock('@capacitor/filesystem', () => ({
    Filesystem: { writeFile, appendFile, deleteFile },
    Directory: { Documents: 'DOCUMENTS' },
}));

import { downloadFileToDevice } from '@/lib/nativeDownload';

/**
 * Track D (Phase 2) — downloads in the Android shell.
 *
 * FINDING: the shell has no download path at all. Downloads are plain
 * <a download> anchor clicks (FilesPage downloadOne, the viewer's
 * "Download instead"), and an Android WebView without a DownloadListener
 * silently drops those — no file, no error, no toast. MainActivity is a
 * bare BridgeActivity and Capacitor 8.6.0 ships no DownloadListener, and
 * @capacitor/filesystem was not installed. So on a phone every Download
 * button is dead, which also strands PDFs (the WebView has no PDF viewer)
 * and every format the viewer refuses with "download it instead".
 *
 * The fix streams the bytes through the page (fetch reaches the Service
 * Worker, so the token-gated stream URL works) and appends them to the
 * public Documents folder in 1 MiB base64 chunks — never holding the whole
 * file in memory. On the web the call reports 'unavailable' without
 * touching the plugin, so the anchor path is untouched there.
 */
function streamBody(bytes: Uint8Array): ReadableStream<Uint8Array> {
    // Yield in 64 KiB pieces, like real network chunks — the chunking (not
    // the piece size) is what is under test.
    const piece = 64 * 1024;
    let off = 0;
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            if (off >= bytes.length) {
                controller.close();
                return;
            }
            controller.enqueue(bytes.slice(off, Math.min(bytes.length, off + piece)));
            off += piece;
        },
    });
}

function fakeFetch(bytes: Uint8Array, status = 200): typeof fetch {
    return (async () =>
        new Response(streamBody(bytes), {
            status,
            headers: { 'Content-Type': 'application/octet-stream' },
        })) as unknown as typeof fetch;
}

function b64(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

describe('nativeDownload — availability', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(false);
    });

    it('reports unavailable on the web without touching fetch or the plugin', async () => {
        const fetchImpl = vi.fn();
        const res = await downloadFileToDevice(
            { fileName: 'report.pdf', url: 'https://localhost/hcloud-stream/x/report.pdf' },
            fetchImpl
        );
        expect(res.status).toBe('unavailable');
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(writeFile).not.toHaveBeenCalled();
    });
});

describe('nativeDownload — in the shell', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isNativePlatform.mockReturnValue(true);
    });

    const url = 'https://localhost/hcloud-stream/abc/report.pdf?d=attachment&t=tok';

    it('saves a small file with one write, base64, into Documents', async () => {
        const bytes = new TextEncoder().encode('hello');
        const res = await downloadFileToDevice({ fileName: 'report.pdf', url }, fakeFetch(bytes));
        expect(res).toEqual({ status: 'saved', path: 'report.pdf', bytes: 5 });
        expect(writeFile).toHaveBeenCalledTimes(1);
        expect(writeFile).toHaveBeenCalledWith({
            path: 'report.pdf',
            data: b64(bytes),
            directory: 'DOCUMENTS',
        });
        expect(appendFile).not.toHaveBeenCalled();
        // One pre-clear of any stale file of the same name — not a partial-file cleanup.
        expect(deleteFile).toHaveBeenCalledTimes(1);
        expect(deleteFile).toHaveBeenCalledWith({ path: 'report.pdf', directory: 'DOCUMENTS' });
    });

    it('chunks a 2.5 MiB file into 1 MiB writes without holding it whole', async () => {
        const total = 2 * 1024 * 1024 + 512 * 1024;
        const bytes = new Uint8Array(total);
        for (let i = 0; i < total; i++) bytes[i] = i % 251;
        const res = await downloadFileToDevice({ fileName: 'big.mp4', url }, fakeFetch(bytes));
        expect(res).toEqual({ status: 'saved', path: 'big.mp4', bytes: total });
        expect(writeFile).toHaveBeenCalledTimes(1);
        expect(appendFile).toHaveBeenCalledTimes(2);
        // Every chunk that reached the plugin round-trips to the source bytes
        // (each chunk is independently valid base64 — the plugin decodes one
        // call at a time, so the chunks must not be joined first).
        const firstCall = writeFile.mock.calls[0] as unknown as [{ data: string }] | undefined;
        const firstWrite = firstCall?.[0];
        expect(firstWrite).toBeDefined();
        const written = [
            (firstWrite as { data: string }).data,
            ...appendFile.mock.calls.map((c) => ((c as unknown as [{ data: string }])[0]).data),
        ];
        const parts = written.map(
            (chunk) => Uint8Array.from(atob(chunk), (ch) => ch.charCodeAt(0))
        );
        const decoded = new Uint8Array(total);
        let at = 0;
        for (const part of parts) {
            decoded.set(part, at);
            at += part.length;
        }
        // Plain loop, not toEqual: vitest's deep equality on a 2.5M-element
        // typed array takes ~30 s in this environment.
        expect(decoded.length).toBe(bytes.length);
        let mismatch = -1;
        for (let i = 0; i < bytes.length; i++) {
            if (decoded[i] !== bytes[i]) { mismatch = i; break; }
        }
        expect(mismatch).toBe(-1);
        // No single plugin call carried more than 1 MiB.
        for (const chunk of written) expect(atob(chunk).length).toBeLessThanOrEqual(1024 * 1024);
    }, 30000);

    it('a non-OK fetch reports unavailable and writes nothing', async () => {
        const res = await downloadFileToDevice(
            { fileName: 'gone.pdf', url },
            fakeFetch(new Uint8Array(0), 404)
        );
        expect(res.status).toBe('unavailable');
        expect(writeFile).not.toHaveBeenCalled();
    });

    it('a failed write reports unavailable and removes the partial file', async () => {
        writeFile.mockRejectedValueOnce(new Error('no space'));
        const res = await downloadFileToDevice(
            { fileName: 'report.pdf', url },
            fakeFetch(new TextEncoder().encode('hello'))
        );
        expect(res.status).toBe('unavailable');
        expect(deleteFile).toHaveBeenCalledWith({ path: 'report.pdf', directory: 'DOCUMENTS' });
    });

    it('a fetch failure reports unavailable and writes nothing', async () => {
        const failing = vi.fn(async () => {
            throw new Error('network down');
        }) as unknown as typeof fetch;
        const res = await downloadFileToDevice({ fileName: 'report.pdf', url }, failing);
        expect(res.status).toBe('unavailable');
        expect(writeFile).not.toHaveBeenCalled();
    });

    it('a path-traversal file name is flattened, never a directory escape', async () => {
        const res = await downloadFileToDevice(
            { fileName: '../../etc/passwd', url },
            fakeFetch(new TextEncoder().encode('x'))
        );
        expect(res.status).toBe('saved');
        expect(writeFile).toHaveBeenCalledWith(
            expect.objectContaining({ path: '....etcpasswd' })
        );
    });
});
