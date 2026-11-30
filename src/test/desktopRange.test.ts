import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { clearStreamTokens, validateStreamToken } from '@/lib/streamToken';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauriShell } from '@/lib/tauriShell';
import { desktopStreamUrl, resolveStreamUrl, streamUrl } from '@/lib/streamUrl';
import {
    RANGE_CHUNK_EVENT,
    RANGE_CHUNK_MAX_BYTES,
    answerChunkRequest,
    bytesToBase64,
    installDesktopRangeProvider,
    registerLocalFile,
    resetDesktopRangeProviderForTests,
    setRangeCacheRoot,
    type ChunkRequest,
} from '@/lib/desktopRange';

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

const TAURI_KEY = '__TAURI_INTERNALS__';

function setTauriShell(on: boolean): void {
    if (on) {
        (globalThis as Record<string, unknown>)[TAURI_KEY] = {};
    } else {
        delete (globalThis as Record<string, unknown>)[TAURI_KEY];
    }
}

beforeEach(() => {
    clearStreamTokens();
    setTauriShell(false);
    resetDesktopRangeProviderForTests();
    vi.clearAllMocks();
    mockedListen.mockResolvedValue(() => {});
    mockedInvoke.mockResolvedValue(undefined);
});

afterEach(() => {
    setTauriShell(false);
});

describe('isTauriShell (src/lib/tauriShell.ts)', () => {
    it('is false in a plain browser (no __TAURI_INTERNALS__)', () => {
        expect(isTauriShell()).toBe(false);
    });

    it('is true when the Tauri bridge object is present', () => {
        setTauriShell(true);
        expect(isTauriShell()).toBe(true);
    });
});

describe('resolveStreamUrl — the single desktop/web selection point', () => {
    const ref = { id: 'mf-clip', name: 'clip.mp4', size: 123456, mimeType: 'video/mp4' };

    it('on the web returns the existing Service Worker URL, byte-identical to streamUrl()', () => {
        const resolved = resolveStreamUrl(ref, 'inline');
        expect(resolved).toMatch(/^\/hcloud-stream\/mf-clip\/clip\.mp4\?d=inline&t=[A-Za-z0-9_-]{22}$/);
        // Same token scheme: the token in the resolved URL validates for this manifest.
        const token = new URL(resolved, 'http://localhost').searchParams.get('t');
        expect(validateStreamToken(token, 'mf-clip')).toBe(true);
    });

    it('in the Tauri shell returns an hcloud-range:// URL carrying id, size, name, mime and a live token', () => {
        setTauriShell(true);
        const resolved = resolveStreamUrl(ref, 'inline');
        expect(resolved).toMatch(
            /^hcloud-range:\/\/localhost\/stream\/mf-clip\/123456\/clip\.mp4\?d=inline&t=[A-Za-z0-9_-]{22}&mime=video%2Fmp4$/
        );
        const url = new URL(resolved);
        expect(validateStreamToken(url.searchParams.get('t'), 'mf-clip')).toBe(true);
    });

    it('in the Tauri shell keeps the attachment disposition for downloads', () => {
        setTauriShell(true);
        expect(resolveStreamUrl(ref, 'attachment')).toContain('?d=attachment&t=');
    });

    it('desktopStreamUrl() percent-encodes a hostile name and mime', () => {
        setTauriShell(true);
        const url = desktopStreamUrl(
            { id: 'mf-x', name: 'my file (1).mp4', size: 10, mimeType: 'video/mp4' },
            'inline'
        );
        expect(url).toContain('/mf-x/10/my%20file%20(1).mp4?');
        expect(url).toContain('mime=video%2Fmp4');
    });

    it('streamUrl() itself is unchanged: still the web path even in the shell', () => {
        // The lab page and the SW self-test keep probing the worker path;
        // only the decision layer (resolveStreamUrl) switches.
        setTauriShell(true);
        expect(streamUrl({ id: 'mf-clip', name: 'clip.mp4' })).toMatch(/^\/hcloud-stream\//);
    });
});

describe('answerChunkRequest — the JS half of the chunk protocol', () => {
    const req: ChunkRequest = {
        requestId: 7,
        manifestId: 'mf-clip',
        token: 'live-token',
        start: 0,
        end: 3,
    };
    const bytes = new Uint8Array([0, 1, 2, 3]);

    it('serves the exact bytes as base64 for a live token', async () => {
        const deps = {
            tokenValid: () => true,
            readRange: vi.fn().mockResolvedValue(bytes),
        };
        const ans = await answerChunkRequest(req, deps);
        expect(ans).toEqual({ requestId: 7, data: bytesToBase64(bytes) });
        expect(deps.readRange).toHaveBeenCalledWith('mf-clip', 0, 3, expect.any(AbortSignal));
        expect(ans.data && atob(ans.data)).toBe('\x00\x01\x02\x03');
    });

    it('refuses a stale/foreign token before any Telegram work', async () => {
        const deps = { tokenValid: () => false, readRange: vi.fn() };
        const ans = await answerChunkRequest(req, deps);
        expect(ans.error).toBe('unauthorized');
        expect(deps.readRange).not.toHaveBeenCalled();
    });

    it('refuses a piece larger than the 1 MiB protocol window', async () => {
        const deps = { tokenValid: () => true, readRange: vi.fn() };
        const ans = await answerChunkRequest(
            { ...req, end: RANGE_CHUNK_MAX_BYTES + 5 },
            deps
        );
        expect(ans.error).toBe('range-too-large');
        expect(deps.readRange).not.toHaveBeenCalled();
    });

    it('surfaces a FLOOD_WAIT as a named error with retry seconds, not a generic failure', async () => {
        const deps = {
            tokenValid: () => true,
            readRange: vi.fn().mockRejectedValue({ text: 'FLOOD_WAIT_42', seconds: 42 }),
        };
        const ans = await answerChunkRequest(req, deps);
        expect(ans.error).toBe('flood_wait');
        expect(ans.retryAfterSeconds).toBe(42);
    });

    it('surfaces a FLOOD_WAIT written as "FLOOD_WAIT 30" the same way', async () => {
        const deps = {
            tokenValid: () => true,
            readRange: vi.fn().mockRejectedValue(new Error('FLOOD_WAIT 30')),
        };
        const ans = await answerChunkRequest(req, deps);
        expect(ans.error).toBe('flood_wait');
        expect(ans.retryAfterSeconds).toBe(30);
    });

    it('maps any other read failure to a plain error string', async () => {
        const deps = {
            tokenValid: () => true,
            readRange: vi.fn().mockRejectedValue(new Error('FILE_REFERENCE_EXPIRED')),
        };
        const ans = await answerChunkRequest(req, deps);
        expect(ans.error).toBe('read-failed');
        expect(ans.requestId).toBe(7);
    });
});

describe('installDesktopRangeProvider — wiring the listener', () => {
    it('does nothing on the web (no Tauri bridge, no listen call)', () => {
        const dispose = installDesktopRangeProvider(() => {});
        expect(mockedListen).not.toHaveBeenCalled();
        expect(typeof dispose).toBe('function');
        dispose();
    });

    it('in the shell subscribes to hcloud-range-need-chunk exactly once', async () => {
        setTauriShell(true);
        let captured: ((event: { payload: ChunkRequest }) => void) | null = null;
        mockedListen.mockImplementation(async (_event, handler) => {
            captured = handler as (event: { payload: ChunkRequest }) => void;
            return () => {};
        });
        const log = vi.fn();
        const dispose = installDesktopRangeProvider(log);
        expect(mockedListen).toHaveBeenCalledWith(RANGE_CHUNK_EVENT, expect.any(Function));
        expect(mockedListen).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(expect.stringContaining('desktop range provider installed'));
        // Installing again does not add a second listener.
        installDesktopRangeProvider(log);
        expect(mockedListen).toHaveBeenCalledTimes(1);
        dispose();
        expect(captured).not.toBeNull();
    });

    it('answers a Rust chunk request through the real handler path', async () => {
        setTauriShell(true);
        let captured: ((event: { payload: ChunkRequest }) => Promise<void>) | null = null;
        mockedListen.mockImplementation(async (_event, handler) => {
            captured = handler as (event: { payload: ChunkRequest }) => Promise<void>;
            return () => {};
        });
        const readRange = vi.fn().mockResolvedValue(new Uint8Array([9, 8, 7]));
        installDesktopRangeProvider(() => {}, {
            tokenValid: (token) => token === 'live-token',
            readRange,
        });
        expect(captured).not.toBeNull();
        await captured!({
            payload: { requestId: 3, manifestId: 'mf-clip', token: 'live-token', start: 0, end: 2 },
        });
        // The handler answers asynchronously (read, then invoke); wait for it.
        await vi.waitFor(() => expect(mockedInvoke).toHaveBeenCalledTimes(1));
        expect(mockedInvoke).toHaveBeenCalledWith(
            'hcloud_range_chunk',
            expect.objectContaining({ requestId: 3, data: bytesToBase64(new Uint8Array([9, 8, 7])) })
        );
        expect(readRange).toHaveBeenCalledWith('mf-clip', 0, 2, expect.any(AbortSignal));
    });
});

describe('local-file registration commands', () => {
    it('setRangeCacheRoot invokes hcloud_range_set_cache_root', async () => {
        await setRangeCacheRoot('/home/user/HCloud');
        expect(mockedInvoke).toHaveBeenCalledWith('hcloud_range_set_cache_root', {
            path: '/home/user/HCloud',
        });
    });

    it('registerLocalFile invokes hcloud_range_register_local with the full binding', async () => {
        await registerLocalFile({
            manifestId: 'mf-clip',
            fileName: 'clip.mp4',
            localPath: '/home/user/HCloud/clip.mp4',
            token: 'tok',
            size: 123456,
            mime: 'video/mp4',
        });
        expect(mockedInvoke).toHaveBeenCalledWith('hcloud_range_register_local', {
            manifestId: 'mf-clip',
            fileName: 'clip.mp4',
            path: '/home/user/HCloud/clip.mp4',
            token: 'tok',
            size: 123456,
            mime: 'video/mp4',
        });
    });
});
