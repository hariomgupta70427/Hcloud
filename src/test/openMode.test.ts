import { describe, it, expect } from 'vitest';
import { decideOpenMode, type Confidence, type Prober } from '@/lib/openMode';

/**
 * §19 is a user-visible contract, so it is tested rather than trusted: streamable
 * formats stream, everything else offers download with a reason a person can act on,
 * and nothing ever attempts playback the browser cannot finish.
 *
 * The prober is injected because jsdom's `canPlayType` always returns '', which would
 * make every codec look unsupported and leave the interesting branches unreachable.
 */
const prober = (verdict: Confidence): Prober => () => verdict;
const yes = prober('probably');
const maybe = prober('maybe');
const no = prober('no');

describe('MKV: offered everywhere, with the limitation named per browser (Option A)', () => {
    it('offers playback on Chromium and says the support is unofficial', () => {
        const d = decideOpenMode('holiday.mkv', 'video/x-matroska', no, 'yes');
        expect(d.mode.kind).toBe('video');
        expect(d.userMessage).toMatch(/unofficial/);
        expect(d.userMessage).toMatch(/VLC/);
    });

    it('still OFFERS playback when Chromium cannot be detected, and names the browsers', () => {
        const d = decideOpenMode('holiday.mkv', 'video/x-matroska', no, 'unknown');
        // Never refused on the strength of a brand string: userAgentData is absent in
        // some Chromium embeddings and outside a secure context, and Tauri's WebView2
        // on Windows does play Matroska.
        expect(d.mode.kind).toBe('video');
        expect(d.userMessage).toMatch(/Chrome and Edge/);
        expect(d.userMessage).toMatch(/Firefox and Safari/);
        expect(d.userMessage).toMatch(/download/);
    });

    it('ignores canPlayType for Matroska, because it says "" even where playback works', () => {
        for (const verdict of [yes, maybe, no]) {
            expect(decideOpenMode('a.mkv', 'video/x-matroska', verdict, 'yes').mode.kind).toBe('video');
        }
    });

    it('does not throw when navigator has no userAgentData at all', () => {
        // jsdom has none, so the default detector runs the absent path here.
        expect(() => decideOpenMode('a.mkv', '', no)).not.toThrow();
        expect(decideOpenMode('a.mkv', '', no).mode.kind).toBe('video');
    });
});

describe('.ts is TypeScript unless the stored MIME says video (audit #17)', () => {
    it('opens a .ts file with no stored MIME as text', () => {
        const d = decideOpenMode('app.ts', '', yes);
        expect(d.mode.kind).toBe('text');
        expect(d.mode.mime).toBe('text/plain');
    });

    it('opens a .ts file stored as text/plain as text', () => {
        expect(decideOpenMode('app.ts', 'text/plain', yes).mode.kind).toBe('text');
    });

    it('still refuses a real MPEG-TS file whose stored MIME is video/mp2t', () => {
        const d = decideOpenMode('stream.ts', 'video/mp2t', yes);
        expect(d.mode.kind).toBe('download');
        expect(d.userMessage).toMatch(/MPEG-TS|VLC/);
    });

    it('still refuses a real MPEG-TS file stored as video/mpeg', () => {
        expect(decideOpenMode('stream.ts', 'video/mpeg', yes).mode.kind).toBe('download');
    });
});

describe('containers browsers cannot play', () => {

    it('refuses the not-streamable list even when the browser claims it can play it', () => {
        // The list wins over the probe: some browsers answer "maybe" for AVI and then
        // fail at decode time, which is the worst outcome.
        // `.ts` is deliberately NOT in this list any more: a .ts file with no
        // stored video MIME is TypeScript source (audit #17) — see the '.ts'
        // describe block above. Only a stored video/* MIME makes it MPEG-TS.
        for (const name of ['a.avi', 'b.wmv', 'c.flv', 'e.vob', 'f.mpeg']) {
            expect(decideOpenMode(name, '', yes).mode.kind, name).toBe('download');
        }
    });

    it('explains HEIC and TIFF rather than showing a broken image', () => {
        expect(decideOpenMode('p.heic', '', yes).userMessage).toMatch(/Safari|JPEG/);
        expect(decideOpenMode('scan.tiff', '', yes).mode.kind).toBe('download');
    });
});

describe('video and audio follow the browser, not a table', () => {
    it('plays what the browser says it can probably play', () => {
        const d = decideOpenMode('clip.mp4', 'video/mp4', yes);
        expect(d.mode.kind).toBe('video');
        expect(d.confidence).toBe('probably');
        expect(d.userMessage).toBeUndefined();
    });

    it('offers playback with a warning when the browser is unsure', () => {
        const d = decideOpenMode('clip.mp4', 'video/mp4', maybe);
        expect(d.mode.kind).toBe('video');
        expect(d.confidence).toBe('maybe');
        expect(d.userMessage).toMatch(/not certain/);
    });

    it('does not attempt playback the browser has refused', () => {
        const d = decideOpenMode('clip.webm', 'video/webm', no);
        expect(d.mode.kind).toBe('download');
        expect(d.userMessage).toMatch(/cannot play/);
    });

    it('routes audio through the same decision', () => {
        expect(decideOpenMode('song.mp3', '', yes).mode.kind).toBe('audio');
        expect(decideOpenMode('song.flac', '', no).mode.kind).toBe('download');
    });
});

describe('extension fills in for a missing or generic MIME type', () => {
    it('uses the extension when File.type was empty', () => {
        expect(decideOpenMode('clip.mp4', '', yes).mode.mime).toBe('video/mp4');
    });

    it('uses the extension when the browser said octet-stream', () => {
        expect(decideOpenMode('photo.png', 'application/octet-stream', yes).mode.mime).toBe('image/png');
    });

    it('keeps an informative stored MIME type over the extension guess', () => {
        expect(decideOpenMode('weird', 'application/pdf', yes).mode.kind).toBe('pdf');
    });
});

describe('inline viewers', () => {
    it('renders images', () => {
        for (const n of ['a.png', 'b.jpg', 'c.gif', 'd.webp', 'e.avif']) {
            expect(decideOpenMode(n, '', yes).mode.kind, n).toBe('image');
        }
    });

    it('notes that SVG is only ever put in an img, never framed', () => {
        const d = decideOpenMode('logo.svg', '', yes);
        expect(d.mode.kind).toBe('image');
        expect(d.mode.note).toMatch(/never framed/);
    });

    it('frames PDF, and says why it is not an object element', () => {
        const d = decideOpenMode('doc.pdf', '', yes);
        expect(d.mode.kind).toBe('pdf');
        expect(d.mode.note).toMatch(/object-src/);
    });

    it('shows text and code as text', () => {
        for (const n of ['notes.txt', 'a.md', 'b.json', 'c.csv', 'd.py', 'e.tsx', 'f.log']) {
            expect(decideOpenMode(n, '', yes).mode.kind, n).toBe('text');
        }
    });
});

describe('HTML is never rendered inline', () => {
    it('shows HTML as plain text and says why', () => {
        const d = decideOpenMode('page.html', 'text/html', yes);
        expect(d.mode.kind).toBe('text');
        // The critical assertion: the served type must not be renderable.
        expect(d.mode.mime).toBe('text/plain');
        expect(d.userMessage).toMatch(/run code/);
    });

    it('does the same for a .htm stored with an explicit text/html type', () => {
        expect(decideOpenMode('old.htm', 'text/html', yes).mode.mime).toBe('text/plain');
    });
});

describe('everything else downloads with a reason', () => {
    it('names the type it has no viewer for', () => {
        expect(decideOpenMode('bundle.zip', '', yes).userMessage).toMatch(/no built-in viewer/);
        expect(decideOpenMode('sheet.xlsx', '', yes).mode.kind).toBe('download');
        expect(decideOpenMode('deck.pptx', '', yes).mode.kind).toBe('download');
        expect(decideOpenMode('report.docx', '', yes).mode.kind).toBe('download');
    });

    it('falls back to the extension in the message when there is no useful MIME type', () => {
        expect(decideOpenMode('thing.xyz', '', yes).userMessage).toMatch(/\.xyz/);
    });

    it('never returns a renderable kind for an unknown type', () => {
        const d = decideOpenMode('mystery', '', yes);
        expect(d.mode.kind).toBe('download');
        expect(d.confidence).toBe('no');
    });
});
