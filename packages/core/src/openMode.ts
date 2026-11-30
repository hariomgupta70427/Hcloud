/**
 * What a stored file can actually be opened as, in THIS browser.
 *
 * §19 locks the policy: streamable formats stream, everything else offers download
 * with the reason in plain language. This module is the decision, and it is
 * deliberately generic rather than video-only — an image, a PDF, a log file and an
 * MP4 all come down the same range-served path, so anything the browser already
 * handles works for free.
 *
 * Two rules that are security decisions rather than product ones, and must not be
 * "improved" without reading §19.6:
 *
 *   • HTML is NEVER served inline. Our stream URLs are same-origin, so an inline
 *     text/html response would execute the file's scripts with our origin's
 *     privileges. HTML is offered as a download, or shown as plain text.
 *   • SVG renders only in <img>, never in an <iframe>. <img> does not run scripts;
 *     a framed SVG does.
 */

export type OpenMode =
    | { kind: 'video'; mime: string; note: string }
    | { kind: 'audio'; mime: string; note: string }
    | { kind: 'image'; mime: string; note: string }
    | { kind: 'pdf'; mime: string; note: string }
    | { kind: 'text'; mime: string; note: string }
    | { kind: 'download'; mime: string; note: string };

/** How confident we are that playback will work, when the kind is video or audio. */
export type Confidence = 'probably' | 'maybe' | 'no';

export interface OpenDecision {
    mode: OpenMode;
    /** Only meaningful for video/audio. */
    confidence: Confidence;
    /** One sentence for the user, in their terms, when something will not open. */
    userMessage?: string;
}

function ext(name: string): string {
    const i = name.lastIndexOf('.');
    return i === -1 ? '' : name.slice(i + 1).toLowerCase();
}

/**
 * Extension → MIME.
 *
 * Needed because a file picked from disk often arrives with an empty `File.type`,
 * and `application/octet-stream` tells a player nothing. The extension picks the
 * candidate; the browser gets the final say through `canPlayType`.
 */
const BY_EXTENSION: Record<string, string> = {
    // video that browsers can play
    mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
    ogv: 'video/ogg',
    // video that they cannot
    mkv: 'video/x-matroska', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv',
    flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg',
    m2ts: 'video/mp2t', vob: 'video/dvd', rmvb: 'application/vnd.rn-realmedia-vbr',
    // audio
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
    oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
    weba: 'audio/webm',
    // images
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
    svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff',
    tiff: 'image/tiff',
    // documents
    pdf: 'application/pdf',
    // text and code
    txt: 'text/plain', md: 'text/markdown', log: 'text/plain', csv: 'text/csv',
    json: 'application/json', xml: 'text/xml', yml: 'text/yaml', yaml: 'text/yaml',
    ts: 'text/plain', js: 'text/javascript', mjs: 'text/javascript',
    css: 'text/css', sql: 'text/plain', sh: 'text/plain', py: 'text/plain',
    rs: 'text/plain', go: 'text/plain', java: 'text/plain', c: 'text/plain',
    h: 'text/plain', cpp: 'text/plain', toml: 'text/plain', ini: 'text/plain',
    tsx: 'text/plain', jsx: 'text/plain', vue: 'text/plain', rb: 'text/plain',
    // explicitly download-only
    html: 'text/html', htm: 'text/html',
    zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar', gz: 'application/gzip',
    exe: 'application/vnd.microsoft.portable-executable', dmg: 'application/x-apple-diskimage',
    iso: 'application/x-iso9660-image', apk: 'application/vnd.android.package-archive',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
    epub: 'application/epub+zip',
};

/** Containers the plan explicitly does not stream, with the reason a user can act on. */
const NOT_STREAMABLE: Record<string, string> = {
    avi: 'AVI is not playable in browsers. Download it and open it in VLC.',
    wmv: 'WMV is not playable in browsers. Download it and open it in VLC.',
    flv: 'FLV is not playable in browsers. Download it and open it in VLC.',
    m2ts: 'MPEG-TS is not playable in browsers without conversion. Download it and open it in VLC.',
    mpg: 'MPEG-1/2 is not reliably playable in browsers. Download it and open it in VLC.',
    mpeg: 'MPEG-1/2 is not reliably playable in browsers. Download it and open it in VLC.',
    vob: 'DVD VOB is not playable in browsers. Download it and open it in VLC.',
    rmvb: 'RealMedia is not playable in browsers. Download it and open it in VLC.',
    heic: 'HEIC only displays in Safari. Download it, or convert it to JPEG.',
    heif: 'HEIF only displays in Safari. Download it, or convert it to JPEG.',
    tif: 'TIFF does not display in browsers. Download it.',
    tiff: 'TIFF does not display in browsers. Download it.',
};

/**
 * Ask the browser, rather than trusting a table.
 *
 * A hardcoded support list is wrong on some device within a month — HEVC in MP4
 * depends on hardware, and Safari's WebM support depends on the version. The
 * extension picks a candidate type; this decides whether it will actually play.
 *
 * Codecs cannot be known without demuxing the file, so only the container is
 * probed. That is why 'maybe' exists and why the viewer treats a media `error`
 * event as the real answer.
 */
function probe(kind: 'video' | 'audio', mime: string): Confidence {
    if (typeof document === 'undefined') return 'maybe';
    const el = document.createElement(kind);
    const verdict = el.canPlayType(mime);
    if (verdict === 'probably') return 'probably';
    if (verdict === 'maybe') return 'maybe';
    return 'no';
}

/** Injectable for tests: jsdom's `canPlayType` always returns '', so every codec
 *  would look unsupported and the interesting branches would be unreachable. */
export type Prober = (kind: 'video' | 'audio', mime: string) => Confidence;

/** Containers that only Chromium demuxes, with the message each browser needs. */
const CHROMIUM_ONLY_CONTAINERS = new Set(['mkv']);

/**
 * Is this a Chromium-family browser?
 *
 * `navigator.userAgentData` exists only in Chromium — but it is ALSO absent in some
 * Chromium embeddings, in older builds, and outside a secure context. So a negative
 * result means "not known to be Chromium", never "cannot play". Tauri's WebView2 on
 * Windows is Chromium and does play Matroska; telling that user we cannot play a file
 * we can would be exactly the false-diagnosis pattern this codebase keeps hitting.
 *
 * Nothing is ever refused on the strength of a brand string. The worst a wrong answer
 * causes is a differently-worded offer to try.
 */
export type ChromiumHint = 'yes' | 'unknown';

function detectChromium(): ChromiumHint {
    try {
        const brands = (navigator as unknown as {
            userAgentData?: { brands?: Array<{ brand?: string }> };
        }).userAgentData?.brands;
        if (Array.isArray(brands)) {
            for (const b of brands) {
                const brand = (b?.brand ?? '').toLowerCase();
                if (brand.includes('chromium') || brand.includes('google chrome') || brand.includes('microsoft edge')) {
                    return 'yes';
                }
            }
        }
    } catch {
        // A hostile or unusual environment must not take the decision down with it.
    }
    return 'unknown';
}

export function decideOpenMode(
    name: string,
    storedMime: string,
    probeFn: Prober = probe,
    chromiumHint: ChromiumHint = detectChromium()
): OpenDecision {
    const e = ext(name);
    // The stored mime wins only when it is informative. A file picked from disk
    // frequently has none, and octet-stream is the browser saying "I don't know".
    const generic = !storedMime || storedMime === 'application/octet-stream';
    const mime = generic ? (BY_EXTENSION[e] ?? 'application/octet-stream') : storedMime;

    const refuse = (note: string, userMessage: string): OpenDecision => ({
        mode: { kind: 'download', mime, note },
        confidence: 'no',
        userMessage,
    });

    // Matroska: Chromium demuxes it, Firefox and Safari do not, and
    // canPlayType('video/x-matroska') returns '' even where playback works — so the
    // probe is useless here and the decision must not rest on it. Playback is always
    // OFFERED; only the wording changes, and a media error falls through to the
    // download card with the transport already verified (§21.6).
    if (CHROMIUM_ONLY_CONTAINERS.has(e)) {
        return {
            mode: { kind: 'video', mime, note: `Matroska; chromium hint "${chromiumHint}"; canPlayType is not consulted` },
            confidence: 'maybe',
            userMessage:
                chromiumHint === 'yes'
                    ? 'MKV support in this browser is unofficial, so playback may fail. If it does, ' +
                      'download the file and open it in VLC.'
                    : 'MKV plays in Chrome and Edge. Firefox and Safari cannot play this container, so ' +
                      'playback here may fail — you can try it, or download the file and open it in VLC.',
        };
    }

    // `.ts` is ambiguous: TypeScript source AND MPEG transport stream share the
    // extension. The stored MIME decides, mirroring fileTypes.ts — TypeScript
    // unless the stored MIME is video/*. A bare extension lookup cannot decide
    // this, which is why `ts` is NOT in NOT_STREAMABLE and the old `ts_code`
    // entry (which ext() could never return) is deleted.
    if (e === 'ts' && mime.startsWith('video/')) {
        return refuse(
            'extension .ts with a stored video MIME is MPEG-TS',
            'MPEG-TS is not playable in browsers without conversion. Download it and open it in VLC.'
        );
    }

    if (NOT_STREAMABLE[e]) {
        return refuse(`extension .${e} is on the not-streamable list`, NOT_STREAMABLE[e]);
    }

    // HTML never renders inline: same-origin stream URLs would run its scripts with
    // our privileges. Shown as text instead, which is still useful and inert.
    if (mime === 'text/html') {
        return {
            mode: { kind: 'text', mime: 'text/plain', note: 'HTML shown as plain text, never rendered' },
            confidence: 'no',
            userMessage:
                'HTML is shown as source rather than rendered, because rendering it here would let ' +
                'the file run code as if it were part of HCloud. Download it to open it in a browser tab.',
        };
    }

    if (mime.startsWith('video/')) {
        const confidence = probeFn('video', mime);
        if (confidence === 'no') {
            return refuse(
                `canPlayType("${mime}") returned ""`,
                `This browser reports it cannot play ${mime}. Download it and open it in a player.`
            );
        }
        return {
            mode: { kind: 'video', mime, note: `canPlayType("${mime}") = ${confidence}` },
            confidence,
            userMessage:
                confidence === 'maybe'
                    ? 'This browser is not certain it can decode this file. If playback fails, download it instead.'
                    : undefined,
        };
    }

    if (mime.startsWith('audio/')) {
        const confidence = probeFn('audio', mime);
        if (confidence === 'no') {
            return refuse(
                `canPlayType("${mime}") returned ""`,
                `This browser reports it cannot play ${mime}. Download it and open it in a player.`
            );
        }
        return {
            mode: { kind: 'audio', mime, note: `canPlayType("${mime}") = ${confidence}` },
            confidence,
            userMessage:
                confidence === 'maybe'
                    ? 'This browser is not certain it can decode this file. If playback fails, download it instead.'
                    : undefined,
        };
    }

    if (mime.startsWith('image/')) {
        return {
            mode: { kind: 'image', mime, note: `rendered in <img>${mime === 'image/svg+xml' ? ' (never framed: <img> does not run scripts)' : ''}` },
            confidence: 'probably',
        };
    }

    if (mime === 'application/pdf') {
        return {
            mode: { kind: 'pdf', mime, note: 'framed; object-src is none in our CSP so <object>/<embed> would be blocked' },
            confidence: 'probably',
        };
    }

    if (
        mime.startsWith('text/') ||
        mime === 'application/json' ||
        mime === 'application/xml'
    ) {
        return {
            mode: { kind: 'text', mime, note: 'first 512 KiB shown as text' },
            confidence: 'probably',
        };
    }

    return refuse(
        `no inline viewer for ${mime}`,
        `HCloud has no built-in viewer for ${mime === 'application/octet-stream' ? `.${e || 'this type'}` : mime}. Download it to open it locally.`
    );
}

/** Bytes of a text file the viewer will render. A 2 GB log must not become 2 GB of DOM. */
export const TEXT_PREVIEW_LIMIT = 512 * 1024;
