import { describe, it, expect } from 'vitest';
import { isIOSWebKit, memoryPlayPlan, MEMORY_PLAY_MAX_BYTES } from '@/lib/iosFallback';

/* Minimal Navigator stand-ins — the function reads only these fields. */
function nav(ua: string, platform = '', maxTouchPoints = 0): Navigator {
    return { userAgent: ua, platform, maxTouchPoints } as Navigator;
}

const IPHONE_SAFARI =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPHONE_CRIOS =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_MODE =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const ANDROID_CHROME =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const DESKTOP_MAC_SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const WINDOWS_EDGE =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0';

describe('isIOSWebKit', () => {
    it('is true for iPhone Safari AND iPhone Chrome (all iOS browsers are WebKit)', () => {
        expect(isIOSWebKit(nav(IPHONE_SAFARI, 'iPhone'))).toBe(true);
        expect(isIOSWebKit(nav(IPHONE_CRIOS, 'iPhone'))).toBe(true);
    });

    it('is true for iPadOS 13+ desktop-mode UA (Macintosh + touch points)', () => {
        expect(isIOSWebKit(nav(IPAD_DESKTOP_MODE, 'MacIntel', 5))).toBe(true);
    });

    it('is false for a real desktop Mac (Macintosh, no touch) and for Android/Windows', () => {
        expect(isIOSWebKit(nav(DESKTOP_MAC_SAFARI, 'MacIntel', 0))).toBe(false);
        expect(isIOSWebKit(nav(ANDROID_CHROME, 'Linux armv8l'))).toBe(false);
        expect(isIOSWebKit(nav(WINDOWS_EDGE, 'Win32'))).toBe(false);
    });
});

describe('memoryPlayPlan (R7 fallback decision)', () => {
    const entry = { kind: 'file' as const, size: 50 * 1024 * 1024, name: 'clip.mp4' };

    it('offers in-memory play for a transport failure on a small media file', () => {
        for (const kind of ['no-response', 'error-status', 'empty-body'] as const) {
            expect(memoryPlayPlan(entry, kind, 'video', false).kind).toBe('memory');
            expect(memoryPlayPlan(entry, kind, 'audio', true).kind).toBe('memory');
        }
    });

    it('offers in-memory play for a DECODE failure on iOS (the media-bypass misclassification)', () => {
        expect(memoryPlayPlan(entry, 'decode', 'video', true).kind).toBe('memory');
    });

    it('does NOT offer it for a decode failure elsewhere — same bytes would be refused again', () => {
        const p = memoryPlayPlan(entry, 'decode', 'video', false);
        expect(p.kind).toBe('none');
        expect(p.kind === 'none' && p.reason).toMatch(/refused/);
    });

    it('never offers for an aborted request (a seek, not a failure) or a non-media file', () => {
        expect(memoryPlayPlan(entry, 'aborted', 'video', true).kind).toBe('none');
        expect(memoryPlayPlan(entry, 'error-status', null, true).kind).toBe('none');
    });

    it('caps in-memory play at MEMORY_PLAY_MAX_BYTES and falls back to download-only', () => {
        const big = { kind: 'file' as const, size: MEMORY_PLAY_MAX_BYTES + 1, name: 'big.mp4' };
        const p = memoryPlayPlan(big, 'error-status', 'video', true);
        expect(p.kind).toBe('download-only');
        expect(p.kind === 'download-only' && p.reason).toMatch(/download/);
        // exactly at the cap is still allowed
        expect(memoryPlayPlan({ ...big, size: MEMORY_PLAY_MAX_BYTES }, 'error-status', 'video', true).kind).toBe('memory');
    });
});
