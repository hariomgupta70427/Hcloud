import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronLeft, ChevronRight, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import { ZOOM_MAX, ZOOM_STEP, pinchZoom, roundScale } from '@/lib/zoomMath';
import type { PdfDocLike, PdfPageLike } from '@/lib/thumbnails';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/**
 * A real PDF viewer (v1.2.2, issue 2).
 *
 * The viewer framed PDFs in an <iframe>, and Android WebView has no
 * built-in PDF viewer — the frame stays a big blank white area. This
 * renders with the bundled pdf.js canvas renderer instead (the same worker
 * the thumbnails already use), from bytes the caller fetched — in the
 * native shell those come from the reader, never from the SW URL, which
 * the shell's local server answers before the worker sees it.
 *
 * The model is the image viewer's: `zoom` where 1 is fit-to-width (the
 * page exactly as wide as the stage; the stage scrolls vertically to read
 * down the page). Zoom buttons step by ZOOM_STEP; a two-finger pinch
 * zooms by the fingers' distance ratio and keeps the point under the
 * midpoint stable by moving the scroll offset (the pinch math treats the
 * scroll offset as a negative pan). Page controls turn pages; a document
 * you cannot turn or zoom is not a document viewer.
 *
 * The pdf.js surface here is the data form: `getDocument({ data })`.
 * pdf.js v6 always builds a real module Worker, so the worker source is
 * set before getDocument — without it, getDocument throws 'No
 * "GlobalWorkerOptions.workerSrc" specified'.
 */

export interface PdfJsDataLike {
    GlobalWorkerOptions: { workerSrc: string };
    getDocument(opts: { data: Uint8Array }): { promise: Promise<PdfDocLike> };
}

export interface PdfViewerDeps {
    /** Injectable pdf.js loader (tests). Defaults to the lazy `pdfjs-dist` import. */
    loadPdfjs?: () => Promise<PdfJsDataLike>;
    /** The pdf.js worker asset URL (tests). Defaults to the bundled worker. */
    pdfWorkerUrl?: string;
}

export function PdfViewer({
    getBytes,
    fileName,
    deps,
}: {
    /** The PDF bytes — the caller fetched them (reader in the shell). */
    getBytes: () => Promise<Uint8Array>;
    fileName: string;
    deps?: PdfViewerDeps;
}) {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [error, setError] = useState<string | null>(null);
    const [doc, setDoc] = useState<PdfDocLike | null>(null);
    const [numPages, setNumPages] = useState(0);
    const [pageNum, setPageNum] = useState(1);
    const [page, setPage] = useState<PdfPageLike | null>(null);
    const [zoom, setZoom] = useState(1);
    // The scroll offset the next render must apply (a pinch sets it; the
    // render effect applies it after sizing the canvas, so the scroll
    // follows the zoom instead of being left behind by it).
    const pendingScroll = useRef<{ x: number; y: number } | null>(null);
    const pointers = useRef(new Map<number, { x: number; y: number }>());
    const pinch = useRef<{
        start: [{ x: number; y: number }, { x: number; y: number }];
        zoom: number;
        scroll: { x: number; y: number };
    } | null>(null);

    // Load the document once (per file).
    useEffect(() => {
        let cancelled = false;
        setStatus('loading');
        setError(null);
        setDoc(null);
        setNumPages(0);
        setPageNum(1);
        setPage(null);
        setZoom(1);
        void (async () => {
            try {
                const bytes = await getBytes();
                const loadPdfjs =
                    deps?.loadPdfjs ??
                    (async () => (await import('pdfjs-dist')) as unknown as PdfJsDataLike);
                const pdfjs = await loadPdfjs();
                // BEFORE getDocument: the worker source is read when the
                // Worker is constructed, and a late assignment would not
                // save the render.
                pdfjs.GlobalWorkerOptions.workerSrc = deps?.pdfWorkerUrl ?? pdfWorkerUrl;
                const d = await pdfjs.getDocument({ data: bytes }).promise;
                if (cancelled) return;
                if (d.numPages < 1) {
                    setStatus('error');
                    setError('This PDF has no pages.');
                    return;
                }
                setDoc(d);
                setNumPages(d.numPages);
                setStatus('ready');
            } catch (err) {
                if (cancelled) return;
                setStatus('error');
                setError(err instanceof Error ? err.message : String(err));
            }
        })();
        return () => {
            cancelled = true;
        };
        // getBytes is a fresh closure per render in the caller; the page
        // passes a stable one per file (see FilesPage). Re-running on every
        // render would re-fetch the document.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fileName]);

    // Load the current page.
    useEffect(() => {
        if (!doc || status !== 'ready') return;
        let cancelled = false;
        setPage(null);
        void doc.getPage(pageNum).then((p) => {
            if (!cancelled) setPage(p);
        });
        return () => {
            cancelled = true;
        };
    }, [doc, pageNum, status]);

    // Render the page to the canvas at fit-width × zoom.
    useEffect(() => {
        const canvas = canvasRef.current;
        const stage = stageRef.current;
        if (!canvas || !page) return;
        const atOne = page.getViewport({ scale: 1 });
        const stageW = stage?.clientWidth ?? 0;
        // jsdom reports 0 for layout sizes: render at scale 1 there, so
        // the canvas still exists and the page still turns.
        const fit = stageW > 0 && atOne.width > 0 ? stageW / atOne.width : 1;
        const viewport = page.getViewport({ scale: fit * zoom });
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        void page.render({ canvasContext: ctx, viewport }).promise;
        const scroll = pendingScroll.current;
        if (scroll && stage) {
            stage.scrollLeft = Math.max(0, scroll.x);
            stage.scrollTop = Math.max(0, scroll.y);
            pendingScroll.current = null;
        }
    }, [page, zoom]);

    const zoomIn = () => setZoom((z) => roundScale(Math.min(ZOOM_MAX, z * ZOOM_STEP)));
    const zoomOut = () => {
        const next = roundScale(zoom / ZOOM_STEP);
        setZoom(next <= 1 ? 1 : next);
    };
    const fit = () => {
        setZoom(1);
        pendingScroll.current = { x: 0, y: 0 };
        const stage = stageRef.current;
        if (stage) {
            stage.scrollLeft = 0;
            stage.scrollTop = 0;
        }
    };
    const prevPage = () => setPageNum((n) => Math.max(1, n - 1));
    const nextPage = () => setPageNum((n) => Math.min(numPages, n + 1));

    const onPointerDown = (e: ReactPointerEvent) => {
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()];
            const stage = stageRef.current;
            pinch.current = {
                start: [a, b],
                zoom,
                scroll: { x: stage?.scrollLeft ?? 0, y: stage?.scrollTop ?? 0 },
            };
        }
    };
    const onPointerMove = (e: ReactPointerEvent) => {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const g = pinch.current;
        if (pointers.current.size !== 2 || !g) return;
        const [a, b] = [...pointers.current.values()];
        const canvas = canvasRef.current;
        const rect = canvas?.getBoundingClientRect();
        const center =
            rect && rect.width > 0
                ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
                : { x: 0, y: 0 };
        const result = pinchZoom({
            scale: g.zoom,
            pan: { x: -g.scroll.x, y: -g.scroll.y },
            start: g.start,
            current: [a, b],
            imgCenter: center,
        });
        pendingScroll.current = { x: -result.pan.x, y: -result.pan.y };
        setZoom(result.scale);
    };
    const onPointerUp = (e: ReactPointerEvent) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
    };

    if (status === 'loading') {
        return (
            <div className="hc-pdf mt-3" role="status" aria-label={`Loading ${fileName}`}>
                <p className="text-[12px] text-muted-foreground">Loading document…</p>
            </div>
        );
    }

    if (status === 'error') {
        return (
            <div className="hc-pdf mt-3" role="alert">
                <p className="text-xs font-semibold">This PDF could not be opened.</p>
                {error && <p className="mt-1 break-all text-[11px] text-muted-foreground">{error}</p>}
                <p className="mt-1 text-[11px] text-muted-foreground">Use Download to save a copy instead.</p>
            </div>
        );
    }

    return (
        <div className="hc-pdf mt-3">
            <div className="hc-pdf-toolbar" role="toolbar" aria-label="PDF controls">
                <button
                    onClick={prevPage}
                    disabled={pageNum <= 1}
                    className="icon-btn"
                    title="Previous page"
                    aria-label="Previous page"
                >
                    <ChevronLeft size={15} />
                </button>
                <span className="hc-pdf-page tabular-nums" role="status" aria-label={`Page ${pageNum} of ${numPages}`}>
                    Page {pageNum} of {numPages}
                </span>
                <button
                    onClick={nextPage}
                    disabled={pageNum >= numPages}
                    className="icon-btn"
                    title="Next page"
                    aria-label="Next page"
                >
                    <ChevronRight size={15} />
                </button>
                <span className="hc-zoom-sep" aria-hidden="true" />
                <button onClick={zoomOut} disabled={zoom <= 1} className="icon-btn" title="Zoom out" aria-label="Zoom out">
                    <ZoomOut size={15} />
                </button>
                <span className="hc-zoom-level tabular-nums" role="status" aria-label={`Zoom ${Math.round(zoom * 100)} percent`}>
                    {Math.round(zoom * 100)}%
                </span>
                <button
                    onClick={zoomIn}
                    disabled={zoom >= ZOOM_MAX}
                    className="icon-btn"
                    title="Zoom in"
                    aria-label="Zoom in"
                >
                    <ZoomIn size={15} />
                </button>
                <span className="hc-zoom-sep" aria-hidden="true" />
                <button onClick={fit} className="icon-btn" title="Fit to width" aria-label="Fit to width">
                    <Scan size={15} />
                </button>
            </div>
            <div
                ref={stageRef}
                className="hc-pdf-stage"
                role="group"
                aria-label={`PDF viewer — ${fileName}. Pinch to zoom; use the toolbar to turn pages.`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
            >
                <canvas ref={canvasRef} className="hc-pdf-canvas" aria-label={`Page ${pageNum} of ${fileName}`} />
            </div>
        </div>
    );
}
