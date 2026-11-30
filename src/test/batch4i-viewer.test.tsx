import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ViewerOverlay, ZoomableImage } from '@/components/ViewerOverlay';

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

function click(target: Element): void {
    act(() => {
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
}

/**
 * Batch 4I Track C item 14 — Viewer overlay: it does not take over (the
 * Details pane stays open behind it, three layers), a portrait image sits
 * on a wide canvas with huge empty margins, two "100%" labels sit side by
 * side, and "Maximize preview" / "Fullscreen" read as the same button.
 */
describe('ViewerOverlay takes over the Details pane (Batch 4I item 14)', () => {
    let pane: HTMLElement;

    beforeEach(() => {
        document.body.style.overflow = '';
        pane = document.createElement('aside');
        pane.className = 'hc-details-pane';
        pane.textContent = 'Details for photo.jpg';
        document.body.appendChild(pane);
    });

    afterEach(() => {
        pane.remove();
        document.body.style.overflow = '';
    });

    it('suspends the Details pane while open and restores it on close', () => {
        const { unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'photo.jpg',
                variant: 'page',
                onClose: () => {},
                children: 'preview',
            })
        );
        try {
            expect(pane.style.display).toBe('none');
        } finally {
            unmount();
        }
        expect(pane.style.display).toBe('');
    });

    it('announces open/close so the page can close Details in state too', () => {
        const opened = vi.fn();
        const closed = vi.fn();
        window.addEventListener('hcloud:viewer-opened', opened);
        window.addEventListener('hcloud:viewer-closed', closed);
        const { unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'photo.jpg',
                variant: 'page',
                onClose: () => {},
                children: 'preview',
            })
        );
        try {
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }
        expect(closed).toHaveBeenCalledTimes(1);
        window.removeEventListener('hcloud:viewer-opened', opened);
        window.removeEventListener('hcloud:viewer-closed', closed);
    });
});

describe('ViewerOverlay maximize vs fullscreen (Batch 4I item 14)', () => {
    it('the two buttons explain how they differ on hover', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'a.pdf',
                variant: 'pdf',
                onClose: () => {},
                children: 'x',
            })
        );
        try {
            const maximize = container.querySelector('[aria-label="Maximize preview"]')!;
            const fullscreen = container.querySelector('[aria-label="Fullscreen"]')!;
            expect(maximize.getAttribute('title')).toMatch(/fills the window/i);
            expect(maximize.getAttribute('title')).toMatch(/Esc closes/i);
            expect(fullscreen.getAttribute('title')).toMatch(/whole screen/i);
            expect(fullscreen.getAttribute('title')).not.toMatch(/fills the window/i);
        } finally {
            unmount();
        }
    });

    it('maximize still expands the dialog and restores it', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'a.pdf',
                variant: 'pdf',
                onClose: () => {},
                children: 'x',
            })
        );
        try {
            const dialog = container.querySelector('[role="dialog"]')!;
            click(container.querySelector('[aria-label="Maximize preview"]')!);
            expect(dialog.className).toContain('hc-viewer-maximized');
            click(container.querySelector('[aria-label="Restore preview size"]')!);
            expect(dialog.className).not.toContain('hc-viewer-maximized');
        } finally {
            unmount();
        }
    });
});

describe('ZoomableImage duplicate 100% labels + portrait fit (Batch 4I item 14)', () => {
    function mountImage() {
        return mount(createElement(ZoomableImage, { src: '/photo.jpg', alt: 'photo.jpg' }));
    }

    it('the zoom level and the Actual-size button no longer both read "100%"', () => {
        const { container, unmount } = mountImage();
        try {
            // Status still reads 100% at fit (pinned by the older suite)…
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
            // …but the button says what it does, not the number again.
            const actual = container.querySelector('[aria-label="Actual size (100%)"]')!;
            expect(actual.textContent).toBe('Actual');
        } finally {
            unmount();
        }
    });

    it('a portrait image fits the stage to the image instead of a wide empty canvas', () => {
        const { container, unmount } = mountImage();
        try {
            const img = container.querySelector('img') as HTMLImageElement;
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
            // A loaded 600x1200 portrait in jsdom: real natural size, load event.
            Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => 600 });
            Object.defineProperty(img, 'naturalHeight', { configurable: true, get: () => 1200 });
            act(() => {
                img.dispatchEvent(new Event('load'));
            });
            // Stage width is capped by the image's fitted width (aspect x 60vh),
            // not the full dialog width — no wide empty canvas.
            expect(stage.style.width).toBe('100%');
            expect(stage.style.maxWidth).toBe('30.00vh');
        } finally {
            unmount();
        }
    });
});
