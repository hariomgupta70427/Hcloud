import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Expand, Maximize2, Minimize2, Scan, Shrink, X, ZoomIn, ZoomOut } from 'lucide-react';
import { ZOOM_MAX, ZOOM_STEP, pinchZoom, roundScale, wheelZoom } from '@/lib/zoomMath';

/**
 * Track B — the shared Drive-style viewer shell (feedback items 2 and 3),
 * extended in feedback round 3 (item 6) with maximize / fullscreen and a
 * zoomable image view.
 *
 * The PDF frame and the media player used to render inline at the top of the
 * file list, in the wrong ratio, with the page scrolling behind them. Both now
 * render inside this overlay instead: a translucent backdrop, a centered panel
 * sized for what it holds, and the page locked behind it.
 *
 * - `pdf`: a tall document panel (narrower than the media panel, near full
 *   viewport height) so a page reads at a document ratio, not a full-width
 *   strip. The native PDF frame fills the panel body.
 * - `media`: a wide panel for the player; the video keeps its own aspect ratio
 *   inside it, audio is a compact card.
 * - `page`: content-sized panel for image / text previews that rode along in
 *   the same preview section.
 *
 * Close paths: the X button, Escape, or a click on the backdrop itself.
 * Escape is deliberately ignored while an element is fullscreen — in the
 * player that key exits fullscreen first, and closing the viewer on the same
 * press would swallow the file the user was watching. The header's own
 * fullscreen button puts the whole dialog fullscreen, so the same rule
 * covers it: Esc exits fullscreen, a second Esc closes.
 *
 * Maximize is different from fullscreen: it is a dialog class
 * (`hc-viewer-maximized`) that stretches the panel to the viewport without
 * leaving the page, so Esc still closes the viewer from it. PDFs and images
 * get both: maximize + fullscreen in the header. Media does NOT get the
 * header fullscreen button (v1.2.2, issue 3): it put the WHOLE dialog
 * fullscreen — title, share buttons and text included — which is the "whole
 * column enlarged" the user saw on the video. The player has its own
 * fullscreen button that targets only the video shell, so the header one
 * is redundant for media and actively wrong. The two buttons used to read
 * as near-identical (Batch 4I item 14), so their hover titles now state
 * the difference — maximize fills the window and Esc closes, fullscreen
 * takes the whole screen and Esc exits fullscreen first — and the zoom
 * toolbar's "Actual size" button reads "Actual", not a second "100%" next
 * to the zoom-level status.
 *
 * Scroll lock saves the body's previous overflow value and restores exactly
 * that value on unmount, and focus returns to whatever opened the viewer.
 * No portal: like SettingsDialog / CommandPalette, a fixed-position backdrop
 * escapes the page layout on its own.
 *
 * Takeover (Batch 4I item 14): the viewer used to open on top of an already
 * open Details pane — list, pane and viewer visible at once, the pane
 * showing through the translucent backdrop at the right edge. While the
 * viewer is mounted the Details pane is suspended (hidden in the DOM and
 * restored exactly on unmount), and the mount announces
 * `hcloud:viewer-opened` / `hcloud:viewer-closed` on window so the page can
 * close Details in state too (FilesPage: on `hcloud:viewer-opened`,
 * setDetailsEntry(null)). The DOM suspension is the backstop for the case
 * where the page has not wired the event yet.
 */

export type ViewerVariant = 'pdf' | 'media' | 'page';

export function ViewerOverlay({
    title,
    subtitle,
    thumb,
    actions,
    variant,
    onClose,
    children,
}: {
    title: string;
    subtitle?: string;
    thumb?: ReactNode;
    actions?: ReactNode;
    variant: ViewerVariant;
    onClose: () => void;
    children: ReactNode;
}) {
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const [maximized, setMaximized] = useState(false);
    const [isFull, setIsFull] = useState(false);

    useEffect(() => {
        // Focus the panel so keyboard users land inside the viewer, and
        // remember where focus was so closing puts it back.
        const previouslyFocused = document.activeElement as HTMLElement | null;
        dialogRef.current?.focus();

        // Lock the page behind the viewer; restore the exact previous value.
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        // Take over: suspend any open Details pane while the viewer owns the
        // screen (see the header comment), and announce it for the page.
        const panes = Array.from(document.querySelectorAll<HTMLElement>('.hc-details-pane'));
        const previousDisplays = panes.map((pane) => pane.style.display);
        panes.forEach((pane) => {
            pane.style.display = 'none';
        });
        window.dispatchEvent(new CustomEvent('hcloud:viewer-opened'));

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            // Fullscreen owns Escape while it is active (browser exits
            // fullscreen); closing the viewer too would lose the file.
            if (document.fullscreenElement) return;
            e.stopPropagation();
            onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
            panes.forEach((pane, i) => {
                pane.style.display = previousDisplays[i] ?? '';
            });
            window.dispatchEvent(new CustomEvent('hcloud:viewer-closed'));
            document.body.style.overflow = previousOverflow;
            previouslyFocused?.focus?.();
        };
    }, [onClose]);

    useEffect(() => {
        const onFs = () => setIsFull(document.fullscreenElement === dialogRef.current);
        document.addEventListener('fullscreenchange', onFs);
        return () => document.removeEventListener('fullscreenchange', onFs);
    }, []);

    const toggleFullscreen = () => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (document.fullscreenElement) {
            void document.exitFullscreen?.();
        } else {
            // Guarded: jsdom and older browsers have no requestFullscreen.
            void dialog.requestFullscreen?.();
        }
    };

    return (
        <div
            className="hc-viewer-backdrop"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                tabIndex={-1}
                className={`hc-viewer-dialog hc-viewer-${variant}${maximized ? ' hc-viewer-maximized' : ''}`}
            >
                <div className="hc-viewer-header">
                    <div className="flex min-w-0 items-center gap-3">
                        {thumb}
                        <div className="min-w-0">
                            <h2 className="break-all text-sm font-semibold tracking-tight">{title}</h2>
                            {subtitle && (
                                <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">{subtitle}</p>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {actions}
                        <button
                            onClick={() => setMaximized((m) => !m)}
                            className="icon-btn"
                            title={
                                maximized
                                    ? 'Restore preview size — back to the normal panel'
                                    : 'Maximize preview — fills the window (Esc closes)'
                            }
                            aria-label={maximized ? 'Restore preview size' : 'Maximize preview'}
                        >
                            {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                        </button>
                        {/* v1.2.2 (issue 3): no header fullscreen for media —
                            it put the whole dialog (title, share buttons,
                            text) fullscreen. The player's own button targets
                            only the video shell; PDFs and images keep this
                            one because their content has no player. */}
                        {variant !== 'media' && (
                            <button
                                onClick={toggleFullscreen}
                                className="icon-btn"
                                title={
                                    isFull
                                        ? 'Exit fullscreen — back to the preview'
                                        : 'Fullscreen — the whole screen (Esc exits fullscreen first)'
                                }
                                aria-label={isFull ? 'Exit fullscreen' : 'Fullscreen'}
                            >
                                {isFull ? <Shrink size={15} /> : <Expand size={15} />}
                            </button>
                        )}
                        <button onClick={onClose} className="icon-btn" title="Close preview" aria-label="Close preview">
                            <X size={15} />
                        </button>
                    </div>
                </div>
                {children}
            </div>
        </div>
    );
}

/* ── zoomable image (item 6) ───────────────────────────────────────────── */

/**
 * An image with the viewing controls a user expects: zoom in/out, fit to
 * screen, actual size (100%), and drag to pan while zoomed. Mouse wheel
 * zooms toward the cursor; keyboard: + and - zoom, 0 fits.
 *
 * The model is one number: `scale`, where 1 is fit-to-screen (the image
 * constrained to the stage, as before). Zooming multiplies it; "actual
 * size" sets it to naturalWidth / fittedWidth, read off the element itself
 * — `clientWidth` is the layout width at fit and is unaffected by the
 * transform, so the ratio is exact. Panning is a translate on top of the
 * scale, clamped so the image cannot be dragged clean off the stage; at
 * fit there is nothing to pan, so drags are ignored.
 *
 * Touch pinch (v1.2.2, issue 4): wheel zoom is a desktop gesture, and a
 * phone has no wheel. Two pointers on the stage start a pinch: the scale
 * follows the fingers' distance ratio and the point under the midpoint
 * stays under it (the pure `pinchZoom` math, same fixed-point rule as the
 * wheel). A pinch starting mid-drag ends the drag; the drag handler
 * ignores moves while two pointers are down, so the two gestures cannot
 * fight. `onError` reports a failed image load to the caller — in the
 * native shell the viewer falls back to reader bytes (see FilesPage).
 */
export function ZoomableImage({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const [scale, setScale] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [dragging, setDragging] = useState(false);
    const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
    // The pointers currently on the stage, by pointerId, and the pinch
    // gesture they started (its start positions + the scale/pan then).
    const pointers = useRef(new Map<number, { x: number; y: number }>());
    const pinch = useRef<{
        start: [{ x: number; y: number }, { x: number; y: number }];
        scale: number;
        pan: { x: number; y: number };
    } | null>(null);
    /**
     * The image's natural size, once loaded. A portrait image used to sit
     * in a stage as wide as the dialog — a tall photo in a 960px canvas
     * with huge empty margins on both sides (Batch 4I item 14). Once the
     * natural size is known the stage is fitted to the image instead (see
     * stageStyle below); before load the stage keeps its old full-width
     * shape, so nothing jumps while the image is still arriving.
     */
    const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

    // A new file starts at fit, never at the previous file's zoom.
    useEffect(() => {
        setScale(1);
        setPan({ x: 0, y: 0 });
        setNatural(null);
    }, [src]);

    const onImgLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
        const img = e.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            setNatural({ w: img.naturalWidth, h: img.naturalHeight });
        }
    };

    /**
     * Fit the canvas to the image. The image renders at most 60vh tall
     * (`.hc-zoom-img` max-height), so its fitted width is aspect × 60vh;
     * it also never renders wider than its natural width (an <img> does not
     * upscale). The stage is capped at the smaller of those two widths —
     * a portrait photo gets a narrow stage, a landscape one the full width
     * — and centers itself. The caps are in vh (not CSS min(), which older
     * engines and the jsdom test suite do not parse): the natural-width cap
     * is converted with the viewport height at load time, so it goes stale
     * only if the window is resized while the viewer is open.
     */
    const aspect = natural && natural.h > 0 ? natural.w / natural.h : null;
    const stageStyle: CSSProperties | undefined =
        aspect && natural
            ? (() => {
                  const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight / 100 : 1;
                  const maxW = Math.min(aspect * 60, natural.w / vh);
                  return {
                      flex: '0 1 auto',
                      alignSelf: 'center',
                      width: '100%',
                      maxWidth: `${maxW.toFixed(2)}vh`,
                      minHeight: 0,
                  };
              })()
            : undefined;

    const zoomIn = () => {
        setScale(roundScale(Math.min(ZOOM_MAX, scale * ZOOM_STEP)));
    };
    const zoomOut = () => {
        const next = roundScale(scale / ZOOM_STEP);
        if (next <= 1) {
            setPan({ x: 0, y: 0 });
            setScale(1);
        } else {
            setScale(next);
        }
    };
    const fit = () => {
        setScale(1);
        setPan({ x: 0, y: 0 });
    };
    const actualSize = () => {
        const img = imgRef.current;
        if (!img) return;
        const natural = img.naturalWidth;
        const fitted = img.clientWidth;
        if (!Number.isFinite(natural) || natural <= 0 || !Number.isFinite(fitted) || fitted <= 0) return;
        setPan({ x: 0, y: 0 });
        setScale(roundScale(Math.min(ZOOM_MAX, Math.max(0.1, natural / fitted))));
    };

    const clampPanFor = (x: number, y: number, s: number): { x: number; y: number } => {
        const stage = stageRef.current;
        const img = imgRef.current;
        if (!stage || !img) return { x, y };
        // Rendered size is layout size times the scale; the stage only
        // overflows by half the excess on each side (origin is centered).
        // jsdom reports 0 for layout sizes, so the slack (20px) is the floor.
        const maxX = Math.max(0, (img.clientWidth * s - stage.clientWidth) / 2) + 20;
        const maxY = Math.max(0, (img.clientHeight * s - stage.clientHeight) / 2) + 20;
        return {
            x: Math.max(-maxX, Math.min(maxX, x)),
            y: Math.max(-maxY, Math.min(maxY, y)),
        };
    };

    const clampPan = (x: number, y: number): { x: number; y: number } => clampPanFor(x, y, scale);

    useEffect(() => {
        if (!dragging) return;
        const move = (e: PointerEvent) => {
            // A second finger down starts a pinch; the drag handler ignores
            // moves while two pointers are down, so the gestures cannot fight.
            if (pointers.current.size >= 2) return;
            const dx = e.clientX - dragStart.current.x;
            const dy = e.clientY - dragStart.current.y;
            setPan(clampPan(dragStart.current.panX + dx, dragStart.current.panY + dy));
        };
        const up = () => setDragging(false);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        return () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
        // clampPan reads scale through the closure; re-bind when it changes
        // mid-drag so the clamp follows the zoom.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dragging, scale]);

    useEffect(() => {
        const stage = stageRef.current;
        const img = imgRef.current;
        if (!stage || !img) return;
        // Windows round 2 item 2 — mouse-wheel zoom, toward the cursor.
        // React attaches wheel listeners as passive, so an onWheel prop
        // cannot preventDefault, and without it the viewer body scrolls
        // under the zoom. A native non-passive listener owns the gesture
        // instead; it re-binds when scale/pan change, like the drag effect.
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const rect = img.getBoundingClientRect();
            const result = wheelZoom({
                scale,
                pan,
                cursor: { x: e.clientX, y: e.clientY },
                imgCenter: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
                deltaY: e.deltaY,
                deltaMode: e.deltaMode,
            });
            setPan(clampPanFor(result.pan.x, result.pan.y, result.scale));
            setScale(result.scale);
        };
        stage.addEventListener('wheel', onWheel, { passive: false });
        return () => stage.removeEventListener('wheel', onWheel);
    }, [scale, pan]);

    const onPointerDown = (e: React.PointerEvent) => {
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.current.size === 2) {
            // Two fingers: a pinch starts, and a drag in progress ends.
            const [a, b] = [...pointers.current.values()];
            pinch.current = { start: [a, b], scale, pan };
            setDragging(false);
            try {
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            } catch {
                /* jsdom / older browsers: capture is best-effort */
            }
            return;
        }
        // At fit the whole image is visible — a drag has nothing to move.
        if (scale <= 1) return;
        dragStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
        setDragging(true);
        try {
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        } catch {
            /* jsdom / older browsers: capture is best-effort */
        }
    };

    const onPointerMove = (e: React.PointerEvent) => {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const g = pinch.current;
        if (pointers.current.size !== 2 || !g) return;
        const [a, b] = [...pointers.current.values()];
        const img = imgRef.current;
        const rect = img?.getBoundingClientRect();
        const center =
            rect && rect.width > 0
                ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
                : { x: 0, y: 0 };
        const result = pinchZoom({
            scale: g.scale,
            pan: g.pan,
            start: g.start,
            current: [a, b],
            imgCenter: center,
        });
        setPan(clampPanFor(result.pan.x, result.pan.y, result.scale));
        setScale(result.scale);
    };

    const onPointerUp = (e: React.PointerEvent) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            zoomIn();
        } else if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            zoomOut();
        } else if (e.key === '0') {
            e.preventDefault();
            fit();
        }
    };

    return (
        <div className="hc-zoom mt-3">
            <div className="hc-zoom-toolbar" role="toolbar" aria-label="Image zoom controls">
                <button onClick={zoomOut} disabled={scale <= 1} className="icon-btn" title="Zoom out (-)" aria-label="Zoom out">
                    <ZoomOut size={15} />
                </button>
                <span className="hc-zoom-level tabular-nums" role="status" aria-label={`Zoom ${Math.round(scale * 100)} percent`}>
                    {Math.round(scale * 100)}%
                </span>
                <button onClick={zoomIn} disabled={scale >= ZOOM_MAX} className="icon-btn" title="Zoom in (+)" aria-label="Zoom in">
                    <ZoomIn size={15} />
                </button>
                <span className="hc-zoom-sep" aria-hidden="true" />
                <button onClick={fit} className="icon-btn" title="Fit to screen (0)" aria-label="Fit to screen">
                    <Scan size={15} />
                </button>
                {/*
                 * The button used to read "100%" — a second "100%" next to
                 * the zoom-level status, which also reads 100% at fit. The
                 * status keeps its number; the button says what it does.
                 * The aria-label keeps "(100%)" so assistive tech still
                 * hears the exact size.
                 */}
                <button onClick={actualSize} className="hc-zoom-actual" title="Actual size" aria-label="Actual size (100%)">
                    Actual
                </button>
            </div>
            <div
                ref={stageRef}
                className={`hc-zoom-stage${scale > 1 ? ' hc-zoom-stage--zoomed' : ''}${dragging ? ' hc-zoom-stage--dragging' : ''}`}
                style={stageStyle}
                tabIndex={0}
                role="group"
                aria-label={`Image viewer — ${alt}. Mouse wheel zooms toward the cursor; plus and minus zoom, 0 fits; pinch to zoom on touch.`}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
            >
                <img
                    ref={imgRef}
                    src={src}
                    alt={alt}
                    draggable={false}
                    className="hc-zoom-img"
                    onLoad={onImgLoad}
                    onError={onError}
                    style={{
                        transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
                        transition: dragging ? 'none' : 'transform 0.15s ease-out',
                    }}
                />
            </div>
        </div>
    );
}
