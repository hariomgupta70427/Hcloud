import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ViewerOverlay, ZoomableImage } from '@/components/ViewerOverlay';
import { wheelZoom } from '@/lib/zoomMath';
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

function keydown(target: Element, key: string): void {
    act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
}

function click(target: Element): void {
    act(() => {
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
}

describe('ViewerOverlay (Track B — Drive-style viewer shell)', () => {
    beforeEach(() => {
        document.body.style.overflow = '';
    });
    afterEach(() => {
        document.body.style.overflow = '';
    });

    it('renders a labelled modal dialog with its title and children', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'report.pdf',
                subtitle: '245 KB · Dec 20, 2026',
                variant: 'pdf',
                onClose: () => {},
                children: createElement('iframe', { src: '/f.pdf', title: 'report.pdf' }),
            })
        );
        try {
            const dialog = container.querySelector('[role="dialog"]');
            expect(dialog).not.toBeNull();
            expect(dialog?.getAttribute('aria-modal')).toBe('true');
            expect(dialog?.getAttribute('aria-label')).toBe('report.pdf');
            expect(dialog?.textContent).toContain('245 KB · Dec 20, 2026');
            expect(dialog?.querySelector('iframe')).not.toBeNull();
        } finally {
            unmount();
        }
    });

    it('pdf variant gets the document panel class, media variant the media panel class', () => {
        const pdf = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose: () => {} , children: 'x' })
        );
        expect(pdf.container.querySelector('[role="dialog"]')?.className).toContain('hc-viewer-pdf');
        pdf.unmount();
        const media = mount(
            createElement(ViewerOverlay, { title: 'a.mp4', variant: 'media', onClose: () => {} , children: 'x' })
        );
        expect(media.container.querySelector('[role="dialog"]')?.className).toContain('hc-viewer-media');
        media.unmount();
    });

    it('close button calls onClose', () => {
        const onClose = vi.fn();
        const { container, unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose , children: 'x' })
        );
        try {
            click(container.querySelector('[aria-label="Close preview"]')!);
            expect(onClose).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }
    });

    it('backdrop click closes, a click inside the dialog does not', () => {
        const onClose = vi.fn();
        const { container, unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose , children: 'x' })
        );
        try {
            const backdrop = container.querySelector('.hc-viewer-backdrop')!;
            click(container.querySelector('[role="dialog"]')!);
            expect(onClose).not.toHaveBeenCalled();
            click(backdrop);
            expect(onClose).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }
    });

    it('Escape closes, but not while the player is fullscreen (Esc exits fullscreen first)', () => {
        const onClose = vi.fn();
        const { container, unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.mp4', variant: 'media', onClose , children: 'x' })
        );
        try {
            keydown(container.querySelector('[role="dialog"]')!, 'Escape');
            expect(onClose).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }

        const onClose2 = vi.fn();
        const video = document.createElement('video');
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => video,
        });
        try {
            const second = mount(
                createElement(ViewerOverlay, { title: 'a.mp4', variant: 'media', onClose: onClose2 , children: 'x' })
            );
            try {
                keydown(second.container.querySelector('[role="dialog"]')!, 'Escape');
                expect(onClose2).not.toHaveBeenCalled();
            } finally {
                second.unmount();
            }
        } finally {
            Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
        }
    });

    it('locks body scroll while open and restores the previous value on close', () => {
        document.body.style.overflow = 'auto';
        const { unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose: () => {} , children: 'x' })
        );
        expect(document.body.style.overflow).toBe('hidden');
        unmount();
        expect(document.body.style.overflow).toBe('auto');
    });

    it('returns focus to the element that opened the viewer', () => {
        const opener = document.createElement('button');
        opener.textContent = 'Open';
        document.body.appendChild(opener);
        opener.focus();
        expect(document.activeElement).toBe(opener);
        const { unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose: () => {} , children: 'x' })
        );
        unmount();
        expect(document.activeElement).toBe(opener);
        opener.remove();
    });

    it('MediaPlayer inside the overlay still exposes every control and the loading state', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, {
                title: 'clip.mp4',
                variant: 'media',
                onClose: () => {},
                children: createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', fileName: 'clip.mp4' }),
            })
        );
        try {
            const dialog = container.querySelector('[role="dialog"]')!;
            expect(dialog.querySelector('video')).not.toBeNull();
            expect(dialog.querySelector('[aria-label="Play"]')).not.toBeNull();
            expect(dialog.querySelector('[aria-label="Seek"]')).not.toBeNull();
            expect(dialog.querySelector('[aria-label="Playback speed"]')).not.toBeNull();
            expect(dialog.querySelector('[aria-label="Mute"]')).not.toBeNull();
            expect(dialog.querySelector('[aria-label="Volume"]')).not.toBeNull();
            expect(dialog.querySelector('[aria-label="Fullscreen"]')).not.toBeNull();
            expect(dialog.textContent).toContain('0:00 / 0:00');
            // Loading state: the player starts in "loading" until metadata arrives.
            expect(dialog.querySelector('[role="status"]')?.textContent).toContain('Loading file');
        } finally {
            unmount();
        }
    });
});

describe('MediaPlayer seek slider keyboard (regression: double skip)', () => {
    it('one ArrowLeft on the focused seek bar seeks exactly 5s, not 10s', () => {
        const { container, unmount } = mount(
            createElement(MediaPlayer, { kind: 'video', src: '/x.mp4', fileName: 'clip.mp4' })
        );
        try {
            const video = container.querySelector('video')!;
            // jsdom has no media engine: give the element a real duration/position.
            let currentTime = 50;
            Object.defineProperty(video, 'duration', { configurable: true, get: () => 100 });
            Object.defineProperty(video, 'currentTime', {
                configurable: true,
                get: () => currentTime,
                set: (v: number) => { currentTime = v; },
            });
            const slider = container.querySelector('[aria-label="Seek"]') as HTMLElement;
            slider.focus();
            keydown(slider, 'ArrowLeft');
            // ARROW_SEEK_SECONDS is 5. Before the fix the slider handler AND the
            // wrapper handler both fired, seeking 10s per press.
            expect(currentTime).toBe(45);
            keydown(slider, 'ArrowRight');
            expect(currentTime).toBe(50);
        } finally {
            unmount();
        }
    });
});

describe('ViewerOverlay maximize / fullscreen (Track D item 6)', () => {
    it('the maximize button expands the dialog to fill the viewport, and restores it', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose: () => {}, children: 'x' })
        );
        try {
            const dialog = container.querySelector('[role="dialog"]')!;
            expect(dialog.className).not.toContain('hc-viewer-maximized');
            click(container.querySelector('[aria-label="Maximize preview"]')!);
            expect(dialog.className).toContain('hc-viewer-maximized');
            click(container.querySelector('[aria-label="Restore preview size"]')!);
            expect(dialog.className).not.toContain('hc-viewer-maximized');
        } finally {
            unmount();
        }
    });

    it('the fullscreen button requests fullscreen on the dialog (guarded when unavailable)', () => {
        const { container, unmount } = mount(
            createElement(ViewerOverlay, { title: 'a.pdf', variant: 'pdf', onClose: () => {}, children: 'x' })
        );
        try {
            const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
            let requested = false;
            (dialog as unknown as { requestFullscreen: () => Promise<void> }).requestFullscreen = async () => {
                requested = true;
            };
            click(container.querySelector('[aria-label="Fullscreen"]')!);
            expect(requested).toBe(true);
        } finally {
            unmount();
        }
    });
});

describe('ZoomableImage (Track D item 6 — images zoom, fit, actual size, pan)', () => {
    function mountImage() {
        return mount(createElement(ZoomableImage, { src: '/photo.jpg', alt: 'photo.jpg' }));
    }

    it('renders the image with zoom controls and a 100% label at fit', () => {
        const { container, unmount } = mountImage();
        try {
            expect(container.querySelector('img')?.getAttribute('src')).toBe('/photo.jpg');
            expect(container.querySelector('[aria-label="Zoom in"]')).not.toBeNull();
            expect(container.querySelector('[aria-label="Zoom out"]')).not.toBeNull();
            expect(container.querySelector('[aria-label="Fit to screen"]')).not.toBeNull();
            expect(container.querySelector('[aria-label="Actual size (100%)"]')).not.toBeNull();
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
        } finally {
            unmount();
        }
    });

    it('Zoom in steps the level up, Fit resets it, keyboard 0 resets it too', () => {
        const { container, unmount } = mountImage();
        try {
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
            click(container.querySelector('[aria-label="Zoom in"]')!);
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('125%');
            click(container.querySelector('[aria-label="Zoom in"]')!);
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('156%');
            keydown(stage, '0');
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
            click(container.querySelector('[aria-label="Zoom in"]')!);
            click(container.querySelector('[aria-label="Fit to screen"]')!);
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
        } finally {
            unmount();
        }
    });

    it('keyboard + and - zoom, and zoom out never goes below fit', () => {
        const { container, unmount } = mountImage();
        try {
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
            keydown(stage, '+');
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('125%');
            keydown(stage, '-');
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
            keydown(stage, '-');
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
        } finally {
            unmount();
        }
    });

    it('Actual size sets the scale from the image natural size, and drag pans while zoomed', () => {
        const { container, unmount } = mountImage();
        try {
            const img = container.querySelector('img') as HTMLImageElement;
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
            // jsdom never loads the image: give it a real natural size and a
            // real fitted layout width, as a loaded 800px photo in a 400px stage.
            Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => 800 });
            Object.defineProperty(img, 'clientWidth', { configurable: true, get: () => 400 });
            click(container.querySelector('[aria-label="Actual size (100%)"]')!);
            expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('200%');
            expect(img.style.transform).toContain('scale(2)');
            // Drag to pan: pointer down at (200,150), move to (180,140).
            act(() => {
                stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 150 }));
            });
            act(() => {
                window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 180, clientY: 140 }));
            });
            act(() => {
                window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
            });
            expect(img.style.transform).toContain('translate(-20px, -10px)');
        } finally {
            unmount();
        }
    });

    it('drag does nothing at fit (nothing to pan)', () => {
        const { container, unmount } = mountImage();
        try {
            const img = container.querySelector('img') as HTMLImageElement;
            const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
            act(() => {
                stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 150 }));
            });
            act(() => {
                window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 100, clientY: 50 }));
            });
            act(() => {
                window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
            });
            expect(img.style.transform).not.toContain('translate(-100px');
        } finally {
            unmount();
        }
    });
});

describe('MediaPlayer audio disc (Track D item 5 — vinyl treatment)', () => {
    it('audio renders a spinning-disc treatment with the file monogram, never an <img>', () => {
        const { container, unmount } = mount(
            createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', fileName: 'song.mp3' })
        );
        try {
            const disc = container.querySelector('.hc-audio-disc');
            expect(disc).not.toBeNull();
            expect(disc?.textContent).toContain('S');
            expect(container.querySelector('.hc-audio-disc img')).toBeNull();
            // Paused at mount: the disc is still, not spinning.
            expect(disc?.className).not.toContain('hc-audio-disc--spinning');
        } finally {
            unmount();
        }
    });

    it('the disc spins while playing and stops when paused', () => {
        const { container, unmount } = mount(
            createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', fileName: 'song.mp3' })
        );
        try {
            const audio = container.querySelector('audio')!;
            const disc = () => container.querySelector('.hc-audio-disc')!;
            act(() => {
                audio.dispatchEvent(new Event('play'));
            });
            expect(disc().className).toContain('hc-audio-disc--spinning');
            act(() => {
                audio.dispatchEvent(new Event('pause'));
            });
            expect(disc().className).not.toContain('hc-audio-disc--spinning');
        } finally {
            unmount();
        }
    });

    it('clicking the disc toggles playback', () => {
        const { container, unmount } = mount(
            createElement(MediaPlayer, { kind: 'audio', src: '/x.mp3', fileName: 'song.mp3' })
        );
        try {
            const audio = container.querySelector('audio') as HTMLAudioElement;
            let played = false;
            let paused = false;
            (audio as unknown as { play: () => Promise<void> }).play = async () => {
                played = true;
            };
            (audio as unknown as { pause: () => void }).pause = () => {
                paused = true;
            };
            Object.defineProperty(audio, 'paused', { configurable: true, get: () => !played || paused });
            click(container.querySelector('.hc-audio-disc')!);
            expect(played).toBe(true);
        } finally {
            unmount();
        }
    });
});

describe('ZoomableImage wheel zoom (Windows round 2 item 2)', () => {
    function mountImage() {
        return mount(createElement(ZoomableImage, { src: '/photo.jpg', alt: 'photo.jpg' }));
    }

    function wheel(target: Element, init: WheelEventInit): WheelEvent {
        const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
        act(() => {
            target.dispatchEvent(ev);
        });
        return ev;
    }

    /** Give jsdom a real layout: a 400x300 image fitted in a 400x300 stage. */
    function stubLayout(img: HTMLImageElement, stage: HTMLElement) {
        Object.defineProperty(img, 'clientWidth', { configurable: true, get: () => 400 });
        Object.defineProperty(img, 'clientHeight', { configurable: true, get: () => 300 });
        Object.defineProperty(stage, 'clientWidth', { configurable: true, get: () => 400 });
        Object.defineProperty(stage, 'clientHeight', { configurable: true, get: () => 300 });
        img.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    }

    describe('wheelZoom math (pure)', () => {
        const at = (over: Partial<Parameters<typeof wheelZoom>[0]> = {}) =>
            wheelZoom({
                scale: 1,
                pan: { x: 0, y: 0 },
                cursor: { x: 200, y: 150 },
                imgCenter: { x: 200, y: 150 },
                deltaY: -100,
                ...over,
            });

        it('wheel up zooms in ~1.22x per notch; at the centre the pan stays put', () => {
            const out = at();
            expect(out.scale).toBe(1.22);
            expect(out.pan).toEqual({ x: 0, y: 0 });
        });

        it('zooms toward the cursor: the point under the cursor stays under it', () => {
            // Cursor 100px right of the image centre, at fit: the image must
            // shift left by 22px so that point stays under the cursor.
            const out = at({ cursor: { x: 300, y: 150 } });
            expect(out.scale).toBe(1.22);
            expect(out.pan.x).toBe(-22);
            expect(out.pan.y).toBe(0);
        });

        it('wheel down zooms out, and reaching fit resets the pan', () => {
            const out = at({ scale: 1.22, deltaY: 100 });
            expect(out.scale).toBe(1);
            expect(out.pan).toEqual({ x: 0, y: 0 });
            // Already at fit: wheel down is a no-op, never below fit.
            expect(at({ deltaY: 100 }).scale).toBe(1);
        });

        it('clamps at the 8x ceiling and smooths trackpad deltas', () => {
            expect(at({ scale: 8, deltaY: -100 }).scale).toBe(8);
            expect(at({ deltaY: -10 }).scale).toBe(1.02);
            expect(at({ deltaY: 0 }).scale).toBe(1);
        });

        it('line-mode deltas (Firefox) count as a notch, not a hair', () => {
            const out = at({ deltaY: -3, deltaMode: 1 });
            expect(out.scale).toBe(1.22);
        });
    });

    describe('wheel zoom in the viewer', () => {
        it('wheel up over the image zooms in and the page does not scroll', () => {
            const { container, unmount } = mountImage();
            try {
                const img = container.querySelector('img') as HTMLImageElement;
                const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
                stubLayout(img, stage);
                const ev = wheel(stage, { deltaY: -100, clientX: 200, clientY: 150 });
                expect(ev.defaultPrevented).toBe(true);
                expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('122%');
                expect(img.style.transform).toContain('scale(1.22)');
            } finally {
                unmount();
            }
        });

        it('wheel zooms toward the cursor, and wheel down returns to fit', () => {
            const { container, unmount } = mountImage();
            try {
                const img = container.querySelector('img') as HTMLImageElement;
                const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
                stubLayout(img, stage);
                wheel(stage, { deltaY: -100, clientX: 300, clientY: 150 });
                expect(img.style.transform).toContain('translate(-22px, 0px)');
                expect(img.style.transform).toContain('scale(1.22)');
                wheel(stage, { deltaY: 100, clientX: 300, clientY: 150 });
                expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
                expect(img.style.transform).toContain('translate(0px, 0px)');
            } finally {
                unmount();
            }
        });

        it('wheel down at fit does nothing', () => {
            const { container, unmount } = mountImage();
            try {
                const stage = container.querySelector('.hc-zoom-stage') as HTMLElement;
                wheel(stage, { deltaY: 100, clientX: 200, clientY: 150 });
                expect(container.querySelector('.hc-zoom-level')?.textContent).toBe('100%');
            } finally {
                unmount();
            }
        });
    });
});
