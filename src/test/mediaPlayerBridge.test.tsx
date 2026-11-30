import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MediaPlayer } from '@/components/MediaPlayer';

/**
 * Playhead preservation across src swaps (Track A, 29 Nov 2026).
 *
 * The progressive bridge blob mints a longer blob URL per chunk, and a new
 * `src` resets the media element to 0. With `preserveTimeOnSrcChange` the
 * player restores the last known playhead once the new source reports
 * metadata, so a growing blob does not jump the viewer back to the start
 * on every growth step. A fresh file (first mount) still starts at 0.
 */

function renderPlayer(root: Root, props: Record<string, unknown>): void {
    act(() => {
        root.render(createElement(MediaPlayer, props as never));
    });
}

function stubMedia(video: HTMLVideoElement, duration: number): { getTime: () => number } {
    let t = 0;
    Object.defineProperty(video, 'currentTime', {
        get: () => t,
        set: (v: number) => {
            t = v;
        },
        configurable: true,
    });
    Object.defineProperty(video, 'duration', {
        get: () => duration,
        configurable: true,
    });
    return { getTime: () => t };
}

describe('MediaPlayer preserveTimeOnSrcChange — a growing blob keeps the playhead', () => {
    it('restores the last known playhead after a src swap, on loadedmetadata', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
            renderPlayer(root, {
                kind: 'video',
                src: 'blob:first',
                fileName: 'clip.mp4',
                preserveTimeOnSrcChange: true,
            });
            const video = container.querySelector('video') as HTMLVideoElement;
            const media = stubMedia(video, 100);
            // The viewer watched 42 s of the first blob.
            act(() => {
                video.currentTime = 42;
                video.dispatchEvent(new Event('timeupdate'));
            });
            expect(media.getTime()).toBe(42);
            // The blob grew: a new, longer URL for the same file.
            renderPlayer(root, {
                kind: 'video',
                src: 'blob:longer',
                fileName: 'clip.mp4',
                preserveTimeOnSrcChange: true,
            });
            act(() => {
                video.dispatchEvent(new Event('loadedmetadata'));
            });
            expect(media.getTime()).toBe(42);
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });

    it('a fresh mount starts at 0 — first mount never restores', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
            renderPlayer(root, {
                kind: 'video',
                src: 'blob:first',
                fileName: 'clip.mp4',
                preserveTimeOnSrcChange: true,
            });
            const video = container.querySelector('video') as HTMLVideoElement;
            const media = stubMedia(video, 100);
            act(() => {
                video.dispatchEvent(new Event('loadedmetadata'));
            });
            expect(media.getTime()).toBe(0);
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });

    it('without the prop a src swap does not restore the playhead', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
            renderPlayer(root, { kind: 'video', src: 'blob:first', fileName: 'clip.mp4' });
            const video = container.querySelector('video') as HTMLVideoElement;
            const media = stubMedia(video, 100);
            act(() => {
                video.currentTime = 42;
                video.dispatchEvent(new Event('timeupdate'));
            });
            // Simulate the element resetting on the swap, as a real browser does.
            act(() => {
                video.currentTime = 0;
            });
            renderPlayer(root, { kind: 'video', src: 'blob:longer', fileName: 'clip.mp4' });
            act(() => {
                video.dispatchEvent(new Event('loadedmetadata'));
            });
            expect(media.getTime()).toBe(0);
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });
});
