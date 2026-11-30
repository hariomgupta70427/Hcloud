import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { FileText, Film, Folder, Image as ImageIcon, Music2 } from 'lucide-react';
import { requestThumbnail, type ThumbnailCapture } from '@/lib/thumbnails';
import type { ThumbKind } from '@/pages/filesView';

/**
 * The leading tile of a drive row.
 *
 * Folders, videos and non-media files get the category glyph. ONLY images with a
 * ready stream URL get a REAL thumbnail derived client-side from the file's own bytes
 * (an <img>; the browser paints the image directly). A VIDEO row never mounts a media
 * element of its own: the only element allowed to open a video's stream is the player
 * (see `thumbUrlFor` in filesView.ts — it returns null for video, and this file keeps
 * the glyph even if a URL were passed, as defence in depth). N rows × one streaming
 * video each meant N concurrent full-bridge reads in a folder of videos, and opening a
 * file queued behind the very thumbnails it had asked for. No thumbnail bytes are ever
 * stored in Telegram — that is what keeps the no-own-server invariant intact.
 *
 * Video posters and PDF first pages arrive through `capture` instead (see
 * `thumbCaptureFor` in filesView.ts): the tile asks the thumbnail service for
 * ONE poster, and only once this tile is actually visible (IntersectionObserver
 * with a 200 px margin). The service captures strictly one at a time and
 * caches per file, so a folder of videos still costs one stream, not N — and
 * the capture element is detached, created by the service, never mounted in
 * this row: this component still renders only an <img> of a finished poster
 * or the glyph, never a <video>. A failed or unstarted capture keeps the
 * glyph, never a broken image.
 *
 * The URL arrives as a plain prop built by thumbUrlFor in filesView.ts; this file
 * never constructs a stream URL itself. If a thumbnail fails to load (interrupted
 * upload, revoked part), the tile falls back to the glyph — a broken image icon
 * in a file manager reads as "your files are corrupt".
 */
const TileIcon = {
    folder: Folder,
    image: ImageIcon,
    video: Film,
    audio: Music2,
    file: FileText,
} as const;

/**
 * Presentation-only subtype tint. `filesView` intentionally classifies only the
 * five broad kinds; the exact extension never changes a handler or a decision,
 * so it is safe to use it here purely to pick the mockup's per-type tile colour.
 */
function tileClass(kind: ThumbKind, name: string): string {
    if (kind !== 'file') return `tile-${kind}`;
    const ext = name.toLowerCase().split('.').pop() ?? '';
    if (ext === 'pdf') return 'tile-pdf';
    if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return 'tile-archive';
    if (['psd', 'ai', 'fig', 'sketch', 'xd', 'svg'].includes(ext)) return 'tile-design';
    return 'tile-doc';
}

export function RowThumb({
    kind,
    url,
    name,
    capture,
    variant = 'row',
}: {
    kind: ThumbKind;
    /** Inline stream URL, only for image/video rows whose gate is ready. */
    url: string | null;
    name: string;
    /** Video-poster / PDF-first-page capture request (thumbCaptureFor). Only video + PDF rows ever carry one. */
    capture?: ThumbnailCapture;
    /**
     * `row` is the 40px leading tile of a drive row. `card` is the Recents
     * card tile (Batch 4I item 15): a full-width 16:10 preview instead of
     * a tiny square, so a photo reads as a photo and a generic file gets
     * an extension badge instead of only a glyph. The row tile is
     * untouched — its 40px size is pinned by the shell suite.
     */
    variant?: 'row' | 'card';
}) {
    const [failed, setFailed] = useState(false);
    const [poster, setPoster] = useState<{ entryId: string; url: string } | null>(null);
    const tileRef = useRef<HTMLSpanElement | null>(null);
    const startedRef = useRef<string | null>(null);
    const glyph =
        kind === 'folder' ? '📁' : kind === 'audio' ? '🎵' : kind === 'image' ? '🖼️' : kind === 'video' ? '🎬' : '📄';
    const Icon = TileIcon[kind];
    const tileCls = `hc-file-tile ${tileClass(kind, name)}`;
    const isCard = variant === 'card';
    // Inline style beats the 40px `.hc-file-tile` rule without touching the
    // shared stylesheet (owned by no track here): the card tile spans the
    // card at a 16:10 preview ratio.
    const cardStyle: CSSProperties | undefined = isCard
        ? { width: '100%', height: 'auto', aspectRatio: '16 / 10', borderRadius: 12 }
        : undefined;
    // Extension badge for a generic file on a card: "EXE" reads at a glance,
    // where the bare glyph did not. Only a bare extension (1–4 chars, not
    // the whole name) is shown; folders and media kinds keep their glyph.
    const ext =
        kind === 'file'
            ? (name.split('.').pop() ?? '')
            : '';
    const extBadge =
        isCard && kind === 'file' && ext.length >= 1 && ext.length <= 4 && ext !== name
            ? ext.toUpperCase()
            : null;

    // Lazy poster: start the capture only once this tile is actually visible,
    // and only once per file. No IntersectionObserver (SSR, old browsers)
    // means no capture — the glyph stays, which is the safe default.
    useEffect(() => {
        if (!capture || (kind !== 'video' && kind !== 'file')) return;
        if (startedRef.current === capture.entryId) return;
        const el = tileRef.current;
        if (!el || typeof IntersectionObserver === 'undefined') return;
        let cancelled = false;
        const obs = new IntersectionObserver(
            (entries) => {
                if (!entries.some((e) => e.isIntersecting)) return;
                if (startedRef.current === capture.entryId) return;
                startedRef.current = capture.entryId;
                obs.disconnect();
                void requestThumbnail(capture).then((u) => {
                    if (!cancelled && u) setPoster({ entryId: capture.entryId, url: u });
                });
            },
            { rootMargin: '200px' }
        );
        obs.observe(el);
        return () => {
            cancelled = true;
            obs.disconnect();
        };
    }, [capture, kind]);

    if (url && !failed && kind === 'image') {
        return (
            <span aria-hidden className={tileCls} style={cardStyle} ref={tileRef}>
                <img
                    src={url}
                    alt=""
                    loading="lazy"
                    onError={() => setFailed(true)}
                    className="w-full h-full object-cover"
                />
            </span>
        );
    }

    if (poster && poster.entryId === capture?.entryId && !failed && (kind === 'video' || kind === 'file')) {
        return (
            <span aria-hidden className={tileCls} style={cardStyle} ref={tileRef}>
                <img
                    src={poster.url}
                    alt=""
                    loading="lazy"
                    onError={() => setFailed(true)}
                    className="w-full h-full object-cover"
                />
            </span>
        );
    }

    return (
        <span aria-hidden className={tileCls} style={cardStyle} title={name} ref={tileRef}>
            <span className="hc-thumb-emoji">{glyph}</span>
            <Icon aria-hidden="true" style={isCard ? { width: 30, height: 30 } : undefined} />
            {extBadge && (
                <span
                    style={{
                        position: 'absolute',
                        left: 8,
                        bottom: 8,
                        padding: '2px 6px',
                        border: '1px solid var(--hc-border)',
                        borderRadius: 6,
                        background: 'var(--hc-surface)',
                        color: 'var(--hc-text-2)',
                        fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                    }}
                >
                    {extBadge}
                </span>
            )}
        </span>
    );
}
