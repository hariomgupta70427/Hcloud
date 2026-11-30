import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { PdfViewer } from '@/components/PdfViewer';
import type { PdfDocLike, PdfPageLike } from '@/lib/thumbnails';

// jsdom + React 18: act() needs the environment flag, else it warns and
// state updates are not flushed synchronously.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(ui);
    });
    return {
        container,
        unmount: () => {
            act(() => {
                root.unmount();
            });
            container.remove();
        },
    };
}

async function flush(ms = 0): Promise<void> {
    await act(async () => {
        await new Promise((r) => setTimeout(r, ms));
    });
}

function fakePage(): PdfPageLike {
    return {
        getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
        render: () => ({ promise: Promise.resolve(undefined) }),
    };
}

function fakeDoc(numPages = 3): PdfDocLike {
    return {
        numPages,
        getPage: async () => fakePage(),
    };
}

function fakePdfjs(doc: PdfDocLike) {
    return {
        GlobalWorkerOptions: { workerSrc: '' },
        getDocument: vi.fn(() => ({ promise: Promise.resolve(doc) })),
    };
}

/**
 * PDF viewer (v1.2.2, issue 2).
 *
 * The viewer framed PDFs in an <iframe>, and Android WebView has no
 * built-in PDF viewer — the frame stays a big blank white area. The fix
 * renders with the bundled pdf.js canvas renderer, from bytes the reader
 * fetched (never the SW URL, which the shell's local server answers
 * before the worker sees it). Pinch zoom and page controls come with it:
 * a document you cannot turn or zoom is not a document viewer.
 */
describe('PdfViewer', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('renders the first page to a canvas and reports the page count', async () => {
        const doc = fakeDoc(3);
        const pdfjs = fakePdfjs(doc);
        const getBytes = vi.fn(async () => new Uint8Array([37, 80, 68, 70]));
        const { container, unmount } = mount(
            createElement(PdfViewer, {
                getBytes,
                fileName: 'College ID Card.pdf',
                deps: { loadPdfjs: async () => pdfjs as never, pdfWorkerUrl: 'blob:worker' },
            })
        );
        try {
            await flush(20);
            expect(getBytes).toHaveBeenCalledTimes(1);
            expect(pdfjs.getDocument).toHaveBeenCalledTimes(1);
            // The bytes (not a URL) are what pdf.js opens.
            expect(pdfjs.getDocument).toHaveBeenCalledWith({ data: expect.any(Uint8Array) });
            expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe('blob:worker');
            const canvas = container.querySelector('canvas');
            expect(canvas).not.toBeNull();
            expect(container.textContent).toContain('Page 1 of 3');
        } finally {
            unmount();
        }
    });

    it('turns pages with the prev/next controls', async () => {
        const doc = fakeDoc(3);
        const pdfjs = fakePdfjs(doc);
        const getPage = vi.spyOn(doc, 'getPage');
        const { container, unmount } = mount(
            createElement(PdfViewer, {
                getBytes: async () => new Uint8Array([37, 80, 68, 70]),
                fileName: 'Doc.pdf',
                deps: { loadPdfjs: async () => pdfjs as never },
            })
        );
        try {
            await flush(20);
            expect(container.textContent).toContain('Page 1 of 3');
            const next = container.querySelector('button[aria-label="Next page"]') as HTMLButtonElement;
            act(() => {
                next.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(20);
            expect(container.textContent).toContain('Page 2 of 3');
            expect(getPage).toHaveBeenCalledWith(2);
            const prev = container.querySelector('button[aria-label="Previous page"]') as HTMLButtonElement;
            act(() => {
                prev.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(20);
            expect(container.textContent).toContain('Page 1 of 3');
        } finally {
            unmount();
        }
    });

    it('zooms with the buttons and reports the level', async () => {
        const doc = fakeDoc(1);
        const pdfjs = fakePdfjs(doc);
        const { container, unmount } = mount(
            createElement(PdfViewer, {
                getBytes: async () => new Uint8Array([37, 80, 68, 70]),
                fileName: 'Doc.pdf',
                deps: { loadPdfjs: async () => pdfjs as never },
            })
        );
        try {
            await flush(20);
            expect(container.textContent).toContain('100%');
            const zoomIn = container.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement;
            act(() => {
                zoomIn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(10);
            expect(container.textContent).toContain('125%');
        } finally {
            unmount();
        }
    });

    it('pinch-zoom works with two pointers', async () => {
        const doc = fakeDoc(1);
        const pdfjs = fakePdfjs(doc);
        const { container, unmount } = mount(
            createElement(PdfViewer, {
                getBytes: async () => new Uint8Array([37, 80, 68, 70]),
                fileName: 'Doc.pdf',
                deps: { loadPdfjs: async () => pdfjs as never },
            })
        );
        try {
            await flush(20);
            expect(container.textContent).toContain('100%');
            const stage = container.querySelector('.hc-pdf-stage') as HTMLElement;
            // jsdom has no PointerEvent constructor: dispatch MouseEvents
            // of the pointer type with pointerId assigned — React listens
            // by event type name, and the synthetic event reads pointerId
            // off the native event.
            const pointer = (id: number, x: number, y: number, type: string) => {
                const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }) as unknown as Record<
                    string,
                    unknown
                >;
                e.pointerId = id;
                e.pointerType = 'touch';
                return e as unknown as Event;
            };
            act(() => {
                stage.dispatchEvent(pointer(1, 150, 300, 'pointerdown'));
                stage.dispatchEvent(pointer(2, 250, 300, 'pointerdown'));
                stage.dispatchEvent(pointer(1, 100, 300, 'pointermove'));
                stage.dispatchEvent(pointer(2, 300, 300, 'pointermove'));
                stage.dispatchEvent(pointer(1, 100, 300, 'pointerup'));
                stage.dispatchEvent(pointer(2, 300, 300, 'pointerup'));
            });
            await flush(10);
            // Fingers spread 100px → 200px: 2x zoom.
            expect(container.textContent).toContain('200%');
        } finally {
            unmount();
        }
    });

    it('shows a loading state, then an honest error when the bytes cannot be read', async () => {
        const { container, unmount } = mount(
            createElement(PdfViewer, {
                getBytes: async () => {
                    throw new Error('manifest-missing');
                },
                fileName: 'Doc.pdf',
                deps: { loadPdfjs: async () => fakePdfjs(fakeDoc(1)) as never },
            })
        );
        try {
            expect(container.textContent).toContain('Loading document');
            await flush(20);
            expect(container.textContent).toContain('could not be opened');
            expect(container.textContent).toContain('manifest-missing');
            expect(container.querySelector('canvas')).toBeNull();
        } finally {
            unmount();
        }
    });

    it('shows an honest error when the document has no pages', async () => {
        const doc = fakeDoc(0);
        const pdfjs = fakePdfjs(doc);
        const { container, unmount } = mount(
            createElement(PdfViewer, {
                getBytes: async () => new Uint8Array([37, 80, 68, 70]),
                fileName: 'Empty.pdf',
                deps: { loadPdfjs: async () => pdfjs as never },
            })
        );
        try {
            await flush(20);
            expect(container.textContent).toContain('no pages');
        } finally {
            unmount();
        }
    });
});
