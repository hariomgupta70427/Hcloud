import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ViewerOverlay, ZoomableImage } from '@/components/ViewerOverlay';
import { MediaPlayer } from '@/components/MediaPlayer';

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

// jsdom has no PointerEvent constructor: dispatch MouseEvents of the
// pointer type with pointerId assigned — React listens by event type name.
function pointer(id: number, x: number, y: number, type: string): Event {
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }) as unknown as Record<
        string,
        unknown
    >;
    e.pointerId = id;
    e.pointerType = 'touch';
    return e as unknown as Event;
}

/**
 * Viewer on a phone (v1.2.2, issues 3 and 4).
 *
 * Issue 3 — the header fullscreen button put the WHOLE dialog fullscreen
 * (title, share buttons, text included), which is the "whole column with
 * text enlarged" the user saw on the video. The player already has its own
 * fullscreen button that targets only the video shell, so for the media
 * variant the header button goes away; PDFs and images keep it (their
 * content has no player of its own).
 *
 * Issue 4 — wheel zoom is a desktop gesture; a phone has no wheel. A
 * two-finger pinch now zooms the image by the fingers' distance ratio.
 */
describe('ViewerOverlay fullscreen button', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('has NO header fullscreen button for the media variant', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'Dhindora.mkv',
                variant: 'media',
                onClose: () => {},
                children: 'player',
            })
        );
        try {
            expect(container.querySelector('button[aria-label="Fullscreen"]')).toBeNull();
            expect(container.querySelector('button[aria-label="Exit fullscreen"]')).toBeNull();
            // Maximize stays — it is a dialog class, not fullscreen.
            expect(container.querySelector('button[aria-label="Maximize preview"]')).not.toBeNull();
        } finally {
            unmount();
        }
    });

    it('keeps the header fullscreen button for pdf and page variants', () => {
        for (const variant of ['pdf', 'page'] as const) {
            const { container, unmount } = mount(
                createElement(ViewerOverlay, {
                    title: 'Doc.pdf',
                    variant,
                    onClose: () => {},
                    children: 'content',
                })
            );
            try {
                expect(container.querySelector('button[aria-label="Fullscreen"]')).not.toBeNull();
            } finally {
                unmount();
            }
        }
    });
});

describe('MediaPlayer fullscreen targets the video shell and locks landscape', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('entering fullscreen on a video attempts a landscape orientation lock', async () => {
        const lock = vi.fn(async () => {});
        Object.defineProperty(window.screen, 'orientation', {
            value: { lock, unlock: vi.fn() },
            configurable: true,
        });
        const { container, unmount } = mount(
            createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', fileName: 'clip.mp4' })
        );
        try {
            const button = container.querySelector('button[aria-label="Fullscreen"]') as HTMLButtonElement;
            expect(button).not.toBeNull();
            act(() => {
                button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(10);
            expect(lock).toHaveBeenCalledWith('landscape');
        } finally {
            unmount();
        }
    });

    it('a refused lock does not surface an error', async () => {
        const lock = vi.fn(async () => {
            throw new Error('lock refused');
        });
        Object.defineProperty(window.screen, 'orientation', {
            value: { lock, unlock: vi.fn() },
            configurable: true,
        });
        const { container, unmount } = mount(
            createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', fileName: 'clip.mp4' })
        );
        try {
            const button = container.querySelector('button[aria-label="Fullscreen"]') as HTMLButtonElement;
            act(() => {
                button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(10);
            expect(lock).toHaveBeenCalledWith('landscape');
            expect(container.querySelector('[role="alert"]')).toBeNull();
        } finally {
            unmount();
        }
    });
});

describe('ZoomableImage pinch zoom', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('pinch-zoom works with two pointers', async () => {
        const { container, unmount } = mount(
            createElement(ZoomableImage, { src: 'blob:photo', alt: 'photo.jpg' })
        );
        try {
            await flush(10);
            expect(container.textContent).toContain('100%');
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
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

    it('pinching back to fit resets the zoom level', async () => {
        const { container, unmount } = mount(
            createElement(ZoomableImage, { src: 'blob:photo', alt: 'photo.jpg' })
        );
        try {
            await flush(10);
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
            act(() => {
                stage.dispatchEvent(pointer(1, 150, 300, 'pointerdown'));
                stage.dispatchEvent(pointer(2, 250, 300, 'pointerdown'));
                stage.dispatchEvent(pointer(1, 100, 300, 'pointermove'));
                stage.dispatchEvent(pointer(2, 300, 300, 'pointermove'));
                stage.dispatchEvent(pointer(1, 100, 300, 'pointerup'));
                stage.dispatchEvent(pointer(2, 300, 300, 'pointerup'));
            });
            await flush(10);
            expect(container.textContent).toContain('200%');
            act(() => {
                stage.dispatchEvent(pointer(1, 100, 300, 'pointerdown'));
                stage.dispatchEvent(pointer(2, 300, 300, 'pointerdown'));
                stage.dispatchEvent(pointer(1, 150, 300, 'pointermove'));
                stage.dispatchEvent(pointer(2, 250, 300, 'pointermove'));
                stage.dispatchEvent(pointer(1, 150, 300, 'pointerup'));
                stage.dispatchEvent(pointer(2, 250, 300, 'pointerup'));
            });
            await flush(10);
            expect(container.textContent).toContain('100%');
        } finally {
            unmount();
        }
    });

    it('reports an image load failure to the caller (reader fallback)', async () => {
        const onError = vi.fn();
        const { container, unmount } = mount(
            createElement(ZoomableImage, { src: 'https://localhost/hcloud-stream/x/photo.jpg', alt: 'photo.jpg', onError })
        );
        try {
            await flush(10);
            const img = container.querySelector('img') as HTMLImageElement;
            act(() => {
                img.dispatchEvent(new Event('error'));
            });
            expect(onError).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }
    });
});
