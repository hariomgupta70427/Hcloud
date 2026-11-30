import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { clearStreamTokens } from '@/lib/streamToken';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import {
    getSeamBase,
    resetSeamBaseForTests,
    setSeamBase,
    desktopStreamUrl,
    seamBaseForNavigator,
} from '@/lib/streamUrl';
import {
    getSeamStatus,
    probeSeam,
    resetSeamProbeForTests,
    seamProbeUrl,
    subscribeSeamStatus,
} from '@/lib/seamProbe';

const TAURI_KEY = '__TAURI_INTERNALS__';

function setTauriShell(on: boolean): void {
    if (on) {
        (globalThis as Record<string, unknown>)[TAURI_KEY] = {};
    } else {
        delete (globalThis as Record<string, unknown>)[TAURI_KEY];
    }
}

const WINDOWS_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const LINUX_UA =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function setUserAgent(ua: string): void {
    Object.defineProperty(window.navigator, 'userAgent', {
        value: ua,
        configurable: true,
    });
}

const ref = { id: 'mf-clip', name: 'clip.mp4', size: 123456, mimeType: 'video/mp4' };

function okFetch(status = 401): typeof fetch {
    return vi.fn().mockResolvedValue({ status }) as unknown as typeof fetch;
}

function failingFetch(message = 'TypeError: Failed to fetch'): typeof fetch {
    return vi.fn().mockRejectedValue(new TypeError(message)) as unknown as typeof fetch;
}

beforeEach(() => {
    clearStreamTokens();
    setTauriShell(false);
    resetSeamBaseForTests();
    resetSeamProbeForTests();
    vi.clearAllMocks();
});

afterEach(() => {
    setTauriShell(false);
    resetSeamBaseForTests();
    resetSeamProbeForTests();
});

describe('seamBaseForNavigator — Windows needs the WebView2 workaround URI', () => {
    it('Windows NT user agent selects the workaround base', () => {
        expect(seamBaseForNavigator({ userAgent: WINDOWS_UA })).toBe('workaround');
    });

    it('Linux user agent keeps the real hcloud-range:// scheme', () => {
        expect(seamBaseForNavigator({ userAgent: LINUX_UA })).toBe('scheme');
    });

    it('an absent user agent keeps the real scheme', () => {
        expect(seamBaseForNavigator({})).toBe('scheme');
        expect(seamBaseForNavigator(undefined)).toBe('scheme');
    });
});

describe('desktopStreamUrl — the seam URL the player actually fetches', () => {
    it('in the shell on Windows builds the https://hcloud-range.localhost workaround URL', () => {
        setTauriShell(true);
        setUserAgent(WINDOWS_UA);
        const url = desktopStreamUrl(ref, 'inline');
        expect(url).toMatch(
            /^https:\/\/hcloud-range\.localhost\/stream\/mf-clip\/123456\/clip\.mp4\?d=inline&t=[A-Za-z0-9_-]{22}&mime=video%2Fmp4$/
        );
    });

    it('in the shell on Linux keeps the hcloud-range:// URL', () => {
        setTauriShell(true);
        setUserAgent(LINUX_UA);
        expect(desktopStreamUrl(ref, 'inline')).toMatch(/^hcloud-range:\/\/localhost\/stream\/mf-clip\//);
    });

    it('follows the base the probe selected, even when it disagrees with the UA guess', () => {
        setTauriShell(true);
        setUserAgent(LINUX_UA);
        setSeamBase('workaround');
        expect(getSeamBase()).toBe('workaround');
        expect(desktopStreamUrl(ref, 'inline')).toMatch(/^https:\/\/hcloud-range\.localhost\/stream\//);
    });
});

describe('seamProbeUrl — the startup probe needs no real file', () => {
    it('builds a token-less probe URL: any HTTP answer proves the seam is served', () => {
        expect(seamProbeUrl('scheme')).toBe(
            'hcloud-range://localhost/stream/__hcloud-seam-probe__/16/probe.bin?d=inline&mime=application%2Foctet-stream'
        );
        expect(seamProbeUrl('workaround')).toBe(
            'https://hcloud-range.localhost/stream/__hcloud-seam-probe__/16/probe.bin?d=inline&mime=application%2Foctet-stream'
        );
    });
});

describe('probeSeam — a real fetch, not a guess', () => {
    it('outside the shell it never fetches and stays unknown', async () => {
        const fetchFn = vi.fn();
        const status = await probeSeam({ fetchFn: fetchFn as unknown as typeof fetch });
        expect(status.state).toBe('unknown');
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('in the shell on Windows, a 401 from the workaround URI is OK (Rust answered)', async () => {
        setTauriShell(true);
        setUserAgent(WINDOWS_UA);
        const fetchFn = okFetch(401);
        const status = await probeSeam({ fetchFn });
        expect(status.state).toBe('ok');
        expect(status.base).toBe('workaround');
        expect(fetchFn).toHaveBeenCalledTimes(1);
        expect(String((fetchFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]?.[0])).toContain(
            'https://hcloud-range.localhost/stream/'
        );
        expect(getSeamStatus().state).toBe('ok');
    });

    it('a rejected preferred base falls back to the other base and switches it', async () => {
        setTauriShell(true);
        setUserAgent(WINDOWS_UA);
        const fetchFn = vi
            .fn()
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockResolvedValueOnce({ status: 401 }) as unknown as typeof fetch;
        const status = await probeSeam({ fetchFn });
        expect(status.state).toBe('ok');
        expect(status.base).toBe('scheme');
        expect(getSeamBase()).toBe('scheme');
        expect(status.detail).toMatch(/switched/i);
    });

    it('both bases rejecting is failed, with the real reason — never a bare "transport failure"', async () => {
        setTauriShell(true);
        setUserAgent(WINDOWS_UA);
        const status = await probeSeam({ fetchFn: failingFetch('Failed to fetch') });
        expect(status.state).toBe('failed');
        expect(status.reason).toMatch(/Failed to fetch/);
        expect(status.detail).toMatch(/bridge fallback/i);
    });

    it('notifies subscribers when the probe settles', async () => {
        setTauriShell(true);
        setUserAgent(LINUX_UA);
        const seen: string[] = [];
        const unsub = subscribeSeamStatus((s) => seen.push(s.state));
        await probeSeam({ fetchFn: okFetch(401) });
        unsub();
        expect(seen).toContain('ok');
    });

    it('a forced re-probe runs again after a failure', async () => {
        setTauriShell(true);
        setUserAgent(LINUX_UA);
        const first = await probeSeam({ fetchFn: failingFetch() });
        expect(first.state).toBe('failed');
        const second = await probeSeam({ fetchFn: okFetch(401), force: true });
        expect(second.state).toBe('ok');
    });
});
