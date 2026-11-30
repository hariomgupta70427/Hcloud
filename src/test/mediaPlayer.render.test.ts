import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MediaPlayer } from '@/components/MediaPlayer';

/**
 * Render smoke tests: the player must mount without a real media element and expose
 * the same affordances the keyboard/touch users rely on (aria labels), for both the
 * video and the audio variant. Playback itself is the browser's; what is pinned here
 * is that the custom control surface is actually there instead of native `controls`.
 */
describe('MediaPlayer renders its custom control surface', () => {
    it('video: play button, seek slider, time, rate, mute and fullscreen are present', () => {
        const html = renderToString(createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', fileName: 'clip.mp4' }));
        // No native controls attribute anywhere.
        expect(html).not.toContain('controls=""');
        expect(html).toContain('aria-label="Play"'); // center overlay (paused initially)
        expect(html).toContain('aria-label="Seek"');
        expect(html).toContain('aria-label="Playback speed"');
        expect(html).toContain('aria-label="Mute"');
        expect(html).toContain('aria-label="Fullscreen"');
        expect(html).toContain('aria-label="Back 10 seconds"');
        expect(html).toContain('aria-label="Forward 10 seconds"');
        // SSR splits adjacent text nodes with <!-- -->; strip them before matching.
        expect(html.replace(/<!-- -->/g, '')).toContain('0:00 / 0:00');
        expect(html).toContain('clip.mp4');
        expect(html).toContain('<video');
    });

    it('audio: renders the audio element and cover card, still with the custom bar', () => {
        const html = renderToString(createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', fileName: 'song.mp3' }));
        expect(html).toContain('<audio');
        expect(html).not.toContain('<video');
        expect(html).toContain('song.mp3');
        expect(html).toContain('aria-label="Seek"');
        expect(html).toContain('aria-label="Play"');
        // no fullscreen on audio
        expect(html).not.toContain('aria-label="Fullscreen"');
    });

    it('audio: the disc treatment renders with the file monogram and no image element', () => {
        const html = renderToString(createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', fileName: 'song.mp3' }));
        expect(html).toContain('hc-audio-disc');
        // Monogram: first letter of the file name, a crafted placeholder —
        // never a broken <img> when no embedded art exists.
        expect(html).toContain('>S<');
        expect(html).not.toContain('<img');
    });

    it('🔴 audio: the shell is a compact card, not a capped overlay — its own controls must not cover the disc', () => {
        // Windows round 2 item 1: the audio shell was maxHeight 60vh with
        // absolutely-positioned controls (bottom: 0) over a shell whose only
        // in-flow content is the 142px audio head — the controls painted over
        // the bottom ~57% of the 120px vinyl disc. The audio shell therefore
        // sizes to its content (disc + in-flow controls): the audio modifier
        // class the CSS keys the in-flow controls on, and no 60vh cap.
        const html = renderToString(createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', fileName: 'song.mp3' }));
        expect(html).toContain('hc-video-shell--audio');
        expect(html).not.toContain('max-height:60vh');
    });

    it('video: the shell keeps the 60vh cap and the overlay controls', () => {
        const html = renderToString(createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', fileName: 'clip.mp4' }));
        expect(html).not.toContain('hc-video-shell--audio');
        expect(html).toContain('max-height:60vh');
    });

    it('renders without a ref and without a fileName (generic aria label)', () => {
        const html = renderToString(createElement(MediaPlayer, { kind: 'video', src: '/x.mp4' }));
        expect(html).toContain('aria-label="Media player"');
    });

    it('🔴 autoPlay is honoured: opening a file must not land on a black, paused surface', () => {
        // A double-click or a tap is a user gesture, so autoplay is allowed — a panel
        // that opens paused every time "reads as" the file not opening. The prop is
        // threaded to the media element itself, not faked in state.
        const v = renderToString(createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', autoPlay: true }));
        const a = renderToString(createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', autoPlay: true }));
        const mediaTag = (html: string) => /<(video|audio)[^>]*>/.exec(html.replace(/<!-- -->/g, ''))?.[0] ?? '';

        expect(mediaTag(v)).toContain('autoplay=""');
        expect(mediaTag(a)).toContain('autoplay=""');

        // The default stays manual — no autoplay attribute when not requested.
        const off = renderToString(createElement(MediaPlayer, { kind: 'video', src: '/x.mp4' }));
        expect(off).not.toContain('autoplay');
    });
});
