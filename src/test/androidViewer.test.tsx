/**
 * Android viewer + playback round (v1.2.2, 30 Nov 2026): the user's real-phone
 * screenshots of the v1.2.1 APK showed the layout fixes working (tab bar fits,
 * FAB fully visible) but the viewer, playback, header and design failing:
 *
 *   1. MP3 DOES NOT PLAY — the Service Worker bridge is bypassed in the
 *      Capacitor WebView (`resolveServiceWorkerRequests: true` hands
 *      same-origin requests to the shell's local server, which 404s
 *      /hcloud-stream/... before the worker sees them). The fix is a
 *      reader-backed automatic fallback (`webPlayback.ts` + `readerRange.ts`,
 *      already unit-tested): on a transport failure the viewer fetches a
 *      local copy through the MTProto reader instead of the dead SW URL.
 *      This file pins the end-to-end behaviour in the real FilesPage: a
 *      media error on an audio file ends with a blob source and a
 *      "local copy" note, and no failure card.
 *   2. PDF BLANK — Android WebView has no built-in PDF viewer, so the
 *      iframe stayed a big blank white area. The fix renders with the
 *      bundled pdf.js canvas renderer (`PdfViewer`), from reader bytes in
 *      the shell. Pinned here: a PDF in the shell shows a canvas and a page
 *      label, and no iframe; a PDF over the 256 MiB in-memory cap is
 *      download-only instead.
 *   3. VIDEO FULLSCREEN — already pinned in viewerMobile.test.tsx (the
 *      header button is hidden for media; the player's own toggle targets
 *      the video shell + landscape lock).
 *   4. PINCH TO ZOOM — already pinned in pinchZoom.test.ts + the
 *      viewerMobile ZoomableImage tests; the CSS pins below cover the
 *      `touch-action: none` the gesture needs on the stages.
 *   5. HEADER STILL CONGESTED — the mobile header is one row: search +
 *      avatar + ONE overflow menu (`TopActionsMenu`). The breadcrumb, view
 *      toggle, Search-all, Settings and theme toggle move into the menu.
 *   6. VIEWER TOOLBAR BUTTONS WRAP — "Share · this account" wrapped to 3
 *      lines. The fix is `hc-viewer-action` (nowrap, flex-shrink 0) with a
 *      short label on phones.
 *   7. DESKTOP HINTS LEAKING — the mouse/keyboard hint hides on coarse
 *      pointers (text stays in the DOM, so the batch4i-chrome test that
 *      pins it still passes).
 *   8. INTERRUPTED UPLOADS CLUTTER — unfinished uploads move out of the
 *      main list into a collapsible "Unfinished uploads" section, collapsed
 *      by default; Resume/Discard still work from there. Nothing is
 *      deleted without asking.
 *   9. MOBILE DESIGN PASS — the viewer is a proper full-screen sheet on
 *      phones (no inset panel, no radius, no border).
 *
 * Mounts the REAL FilesPage in jsdom behind a fake in-memory index (same
 * harness shape as androidResponsive.test.tsx). CSS pins read the real
 * src/index.css, because the collapse/overflow rules live in the cascade,
 * not in the DOM.
 *
 * The worker stubs: jsdom has no SharedWorker and no Service Worker, so
 * the click gate would refuse every file. The tests stub both — a
 * controlling stream worker (`navigator.serviceWorker.controller` whose
 * script is /hcloud-sw.js) and a no-op MTProto client (`@/lib/mtprotoPort`
 * mocked: the connection itself is out of scope here; the viewer behaviour
 * given a working connection is what is pinned). The reader is faked too
 * (`getStreamReader` returns exact-size zero bytes), so the fallback and
 * the PDF bytes never touch Telegram.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IndexEntry, IndexTotals, TelegramIndexStatus } from '@/index/index';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');

/** Calls the faked reader / pdf.js saw, so tests can assert the transport used. */
const calls = vi.hoisted(() => ({
    getStreamReader: [] as string[],
    getDocument: [] as { data: Uint8Array }[],
}));

const fake = vi.hoisted(() => {
    const store = new Map<string, IndexEntry>();
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const l of [...listeners]) l();
    };
    const entry = (over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry => ({
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'text/plain',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-29T10:00:00.000Z',
        trashedAt: null,
        status: 'complete',
        durableBytes: 1024,
        contentRoot: 'a'.repeat(64),
        manifest: null,
        ...over,
    });
    const seed = (rows: IndexEntry[]) => {
        store.clear();
        listeners.clear();
        calls.getStreamReader.length = 0;
        calls.getDocument.length = 0;
        for (const r of rows) store.set(r.id, r);
    };
    const all = () => [...store.values()];
    const untrashed = () => all().filter((e) => !e.trashedAt);
    const index = {
        list: async (parentId: string | null) => all().filter((e) => e.parentId === parentId && !e.trashedAt),
        listAll: async () => untrashed(),
        listTrash: async () => all().filter((e) => !!e.trashedAt),
        path: async (id: string | null) => (id === null ? [] : all().filter((e) => e.id === id)),
        totals: async (): Promise<IndexTotals> => ({
            files: untrashed().filter((e) => e.kind === 'file').length,
            folders: untrashed().filter((e) => e.kind === 'folder').length,
            bytes: untrashed()
                .filter((e) => e.kind === 'file')
                .reduce((n, e) => n + (e.size ?? 0), 0),
            trashedBytes: 0,
            uploading: untrashed().filter((e) => e.kind === 'file' && e.status !== 'complete').length,
            trashedFiles: 0,
            trashedFolders: 0,
        }),
        trash: async (id: string) => {
            const e = store.get(id);
            if (e) store.set(id, { ...e, trashedAt: new Date().toISOString() });
            emit();
        },
        restore: async () => {},
        purge: async () => {},
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        flushNow: async () => {},
        move: async () => {},
        rename: async () => {},
        createFolder: async () => 'folder-1',
        listShares: async () => [],
        putShare: async () => {},
        requestPurge: async () => Date.now() + 10000,
        listPendingPurges: async () => [],
        cancelPendingPurge: async () => {},
        executePurge: async () => {},
        resumePendingPurges: async () => {},
        open: async () => {},
    };
    const status: TelegramIndexStatus = {
        connected: true,
        pending: 0,
        route: 'oplog',
        unverifiable: 0,
        error: null,
        snapshotPresent: true,
        lastSyncAt: '2026-11-30T12:31:00.000Z',
        arrivedFromChannel: 0,
        syncing: false,
        lines: [],
    };
    return { store, entry, seed, index, status };
});

vi.mock('@/index/index', () => ({
    getFileIndex: async () => fake.index,
    indexStatus: () => fake.status,
    resyncIndexFromChannel: async () => {},
}));

// The MTProto connection itself is out of scope for viewer tests: the real
// getMtprotoClient would construct a worker and handshake with Telegram.
// The gate only needs supportsMtprotoWorker() true (the worker stub below
// makes the page "controlled"), so the connection setup is a no-op.
vi.mock('@/lib/mtprotoPort', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/mtprotoPort')>();
    return {
        ...actual,
        supportsMtprotoWorker: () => true,
        getMtprotoClient: async () => ({ port: {}, tg: {} }) as never,
    };
});

// The reader is faked: exact-size zero bytes for whatever range is asked,
// so the fallback blob and the PDF bytes never touch Telegram — and the
// size verification in loadFileBytesViaReader still runs against real
// lengths (a short read would throw, as in production).
vi.mock('@/lib/streamBridge', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/streamBridge')>();
    return {
        ...actual,
        getStreamReader: async (id: string) => {
            calls.getStreamReader.push(id);
            return {
                readAll: async (start: number, end: number) => new Uint8Array(end - start + 1),
            };
        },
    };
});

// pdf.js is faked at the module level (the dynamic import in PdfViewer and
// in thumbnails both resolve to this). One page, 600x800 at scale 1.
vi.mock('pdfjs-dist', () => ({
    GlobalWorkerOptions: { workerSrc: '' },
    getDocument: (opts: { data: Uint8Array }) => {
        calls.getDocument.push(opts);
        return {
            promise: Promise.resolve({
                numPages: 1,
                getPage: async () => ({
                    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
                    render: () => ({ promise: Promise.resolve(undefined) }),
                }),
            }),
        };
    },
}));

import FilesPage from '@/pages/FilesPage';
import { ThemeProvider } from '@/components/ThemeProvider';

function mount(): { container: HTMLDivElement; root: Root; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(
            createElement(ThemeProvider, {
                defaultTheme: 'dark',
                storageKey: 'hcloud-theme-test',
                children: createElement(FilesPage),
            }),
        );
    });
    return {
        container,
        root,
        cleanup: () => {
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

/** A manifest for a file that is fully stored (status complete). */
function completeManifest(id: string, name: string, mimeType: string, size: number): FileManifest {
    return {
        ...beginManifest({ id, name, mimeType, size, sourceLastModified: 0, chatId: '-1001' }),
        status: 'complete',
    };
}

/** The stream worker the click gate needs: this page IS controlled by it. */
function stubServiceWorker(): void {
    const sw = {
        controller: { scriptURL: 'https://localhost/hcloud-sw.js' },
        ready: Promise.resolve({ scope: 'https://localhost/' }),
        register: async () => ({ scope: 'https://localhost/' }),
        getRegistrations: async () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true });
}

function stubShell(): void {
    (window as unknown as { Capacitor: object }).Capacitor = {};
    stubServiceWorker();
}

function clearShell(): void {
    delete (window as unknown as { Capacitor?: object }).Capacitor;
    delete (navigator as unknown as { serviceWorker?: object }).serviceWorker;
}

/** Double-click a row by file name (the gesture that opens a file). Scoped
 * to the main list: the Recent strip above it renders the same names as
 * tiles, and double-clicking a tile does not open the file. */
async function openFile(container: HTMLDivElement, name: string): Promise<void> {
    const list = container.querySelector('.hc-files:not(.hc-unfinished-list)');
    expect(list).not.toBeNull();
    const row = [...list!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(name));
    expect(row).toBeDefined();
    act(() => {
        row!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    await flush(100);
}

function clickButton(container: HTMLDivElement, text: string): HTMLButtonElement {
    const btn = [...container.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(text));
    expect(btn).toBeDefined();
    act(() => {
        btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    return btn!;
}

describe('Android viewer — CSS pins (src/index.css)', () => {
    it('mobile header hides the breadcrumb, view toggle, Search-all, Settings, theme toggle and "/" kbd at ≤640px, and shows the overflow menu', () => {
        const block = css.indexOf('@media (max-width: 640px)');
        expect(block).toBeGreaterThan(-1);
        const tail = css.slice(block);
        expect(tail).toMatch(/\.hc-topbar \.hc-crumbs \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-topbar \.hc-view-toggle \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-topbar \.hc-cmdk-btn \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-topbar \.hc-settings-btn \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-topbar \.hc-theme-toggle \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-topbar \.hc-search-kbd \{ display: none; \}/);
        expect(tail).toMatch(/\.hc-topbar \.hc-top-menu \{ display: block; \}/);
    });

    it('the overflow menu is hidden on desktop (the controls are inline there)', () => {
        expect(css).toContain('.hc-top-menu { position: relative; flex: none; display: none; }');
    });

    it('viewer share buttons never wrap and never shrink', () => {
        expect(css).toContain('.hc-viewer-action { white-space: nowrap; flex-shrink: 0; }');
        expect(css).toContain('.hc-viewer-action-short { display: none; }');
        // On phones the long label hides and the short one shows.
        expect(css).toMatch(/@media \(max-width: 640px\) \{[\s\S]*?\.hc-viewer-action-long \{ display: none; \}/);
        expect(css).toMatch(/@media \(max-width: 640px\) \{[\s\S]*?\.hc-viewer-action-short \{ display: inline; \}/);
    });

    it('the desktop hint hides on coarse pointers (the text stays in the DOM)', () => {
        expect(css).toMatch(/@media \(pointer: coarse\) \{[\s\S]*?\.hc-help \{ display: none; \}/);
        // The text itself is still rendered — the batch4i-chrome test pins it.
        expect(css).not.toMatch(/\.hc-help \{[^}]*content:/);
    });

    it('the viewer is a full-screen sheet on phones: no inset, no radius, no border', () => {
        expect(css).toMatch(
            /@media \(max-width: 640px\) \{[\s\S]*?\.hc-viewer-dialog \{[^}]*max-width: none;[^}]*border-radius: 0;/,
        );
        expect(css).toMatch(
            /@media \(max-width: 640px\) \{[\s\S]*?\.hc-viewer-backdrop \{[^}]*padding: env\(safe-area-inset-top\)/,
        );
        // The 16px-minimum Track D backdrop rule must come BEFORE the
        // v1.2.2 env()-only override — same specificity, later wins. The
        // harness caught the sheet keeping a 16px inset when the override
        // sat before it.
        const trackD = css.indexOf('max(16px, env(safe-area-inset-top))');
        const v122 = css.indexOf('.hc-viewer-backdrop { padding: env(safe-area-inset-top)');
        expect(trackD).toBeGreaterThan(-1);
        expect(v122).toBeGreaterThan(-1);
        expect(v122).toBeGreaterThan(trackD);
    });

    it('the zoom and PDF stages own touch (pinch must reach the component even at fit)', () => {
        expect(css).toMatch(/\.hc-zoom-stage \{[^}]*touch-action: none;/);
        expect(css).toMatch(/\.hc-pdf-stage \{[^}]*touch-action: none;/);
    });

    it('the unfinished-uploads section has its styles (card, header, chevron, hint)', () => {
        expect(css).toContain('.hc-unfinished { margin: 0 0 12px;');
        expect(css).toContain('.hc-unfinished-head { display: flex;');
        expect(css).toContain('.hc-unfinished-chevron.is-open { transform: rotate(180deg); }');
        expect(css).toContain('.hc-unfinished-hint { margin-left: auto;');
    });
});

describe('Android viewer — mobile header menu (real FilesPage)', () => {
    beforeEach(() => {
        fake.seed([fake.entry({ id: 'f-1', name: 'Readme.txt', size: 1300 })]);
        fake.status.syncing = false;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('the header has ONE overflow menu, and it opens to the controls that left the bar', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            const menuBtn = container.querySelector('[aria-label="More options"]') as HTMLButtonElement | null;
            expect(menuBtn).not.toBeNull();
            // The desktop controls are still in the DOM (CSS hides them on
            // phones); the menu is the phone entry point to the same actions.
            expect(container.querySelector('.hc-view-toggle')).not.toBeNull();
            act(() => {
                menuBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(20);
            const menu = container.querySelector('[role="menu"]');
            expect(menu).not.toBeNull();
            expect(menu!.textContent).toContain('List view');
            expect(menu!.textContent).toContain('Search all files');
            expect(menu!.textContent).toContain('Density');
            expect(menu!.textContent).toContain('Settings');
            expect(menu!.textContent).toContain('Switch to light theme');
        } finally {
            cleanup();
        }
    });

    it('choosing "View as grid" in the menu actually switches the view', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            expect(container.querySelector('.hc-app')?.getAttribute('data-view')).toBe('list');
            const menuBtn = container.querySelector('[aria-label="More options"]') as HTMLButtonElement | null;
            expect(menuBtn).not.toBeNull();
            act(() => {
                menuBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            await flush(20);
            clickButton(container, 'Grid view');
            await flush(20);
            expect(container.querySelector('.hc-app')?.getAttribute('data-view')).toBe('grid');
        } finally {
            cleanup();
        }
    });
});

describe('Android viewer — unfinished uploads section (real FilesPage)', () => {
    beforeEach(() => {
        const interruptedManifest = beginManifest({
            id: 'm-dankstory',
            name: 'dankstory-20250421-0001.jpg',
            mimeType: 'image/jpeg',
            size: 22016,
            sourceLastModified: 0,
            chatId: '-1001',
        });
        fake.seed([
            fake.entry({ id: 'root-a', name: 'Readme.txt', size: 1300 }),
            fake.entry({
                id: 'dankstory',
                name: 'dankstory-20250421-0001.jpg',
                mimeType: 'image/jpeg',
                size: 22016,
                status: 'uploading',
                durableBytes: 0,
                manifest: interruptedManifest,
            }),
        ]);
        fake.status.syncing = false;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('unfinished uploads live in a collapsed section, not in the main list', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            // The section header shows the count; the row itself is not rendered.
            const head = container.querySelector('.hc-unfinished-head');
            expect(head).not.toBeNull();
            expect(head!.textContent).toContain('Unfinished uploads (1)');
            expect(container.querySelector('.hc-unfinished-list')).toBeNull();
            // The finished file IS in the main list; the interrupted one is
            // not (it still shows in the Recent strip above the list — that
            // is a recents view, not the file list — so scope the check).
            const mainList = container.querySelector('.hc-files:not(.hc-unfinished-list)');
            expect(mainList?.textContent).toContain('Readme.txt');
            expect(mainList?.textContent).not.toContain('dankstory');
        } finally {
            cleanup();
        }
    });

    it('expanding the section shows the interrupted row with Resume and Discard', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            clickButton(container, 'Unfinished uploads (1)');
            await flush(20);
            const sectionList = container.querySelector('.hc-unfinished-list');
            expect(sectionList).not.toBeNull();
            expect(sectionList!.textContent).toContain('dankstory-20250421-0001.jpg');
            expect(sectionList!.textContent).toContain('interrupted');
            // The buttons carry an icon + label, so the text has a leading
            // space; compare trimmed.
            const labels = [...sectionList!.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
            expect(labels).toContain('Resume');
            expect(labels).toContain('Discard');
            // And collapsing hides it again — the main list stays clean.
            clickButton(container, 'Unfinished uploads (1)');
            await flush(20);
            expect(container.querySelector('.hc-unfinished-list')).toBeNull();
            expect(container.querySelector('.hc-files:not(.hc-unfinished-list)')?.textContent).not.toContain(
                'dankstory',
            );
        } finally {
            cleanup();
        }
    });
});

describe('Android viewer — viewer actions do not wrap (real FilesPage)', () => {
    beforeEach(() => {
        stubShell();
        fake.seed([
            fake.entry({
                id: 'img-1',
                name: 'photo.jpg',
                mimeType: 'image/jpeg',
                size: 22016,
                manifest: completeManifest('m-img-1', 'photo.jpg', 'image/jpeg', 22016),
            }),
        ]);
        fake.status.syncing = false;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
        clearShell();
    });

    it('the share buttons are non-wrapping actions with a short label for phones', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            await openFile(container, 'photo.jpg');
            const actions = [...container.querySelectorAll('.hc-viewer-action')];
            expect(actions.length).toBeGreaterThanOrEqual(2);
            const share = actions.find((b) => (b.textContent ?? '').includes('Share · this account'));
            expect(share).toBeDefined();
            expect(share!.querySelector('.hc-viewer-action-long')?.textContent).toBe('Share · this account');
            expect(share!.querySelector('.hc-viewer-action-short')?.textContent).toBe('Share');
        } finally {
            cleanup();
        }
    });
});

describe('Android viewer — PDF renders in the shell (real FilesPage)', () => {
    beforeEach(() => {
        stubShell();
        fake.seed([
            fake.entry({
                id: 'pdf-1',
                name: 'College ID Card.pdf',
                mimeType: 'application/pdf',
                size: 443800,
                manifest: completeManifest('m-pdf-1', 'College ID Card.pdf', 'application/pdf', 443800),
            }),
        ]);
        fake.status.syncing = false;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
        clearShell();
    });

    it('a PDF in the shell renders a pdf.js canvas, not a blank iframe, from reader bytes', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            await openFile(container, 'College ID Card.pdf');
            await flush(120);
            // No iframe anywhere in the viewer — the iframe was the blank frame.
            expect(container.querySelector('.hc-viewer-dialog iframe')).toBeNull();
            // The pdf.js canvas is present, with content (sized by the viewport).
            const canvas = container.querySelector('.hc-pdf-canvas') as HTMLCanvasElement | null;
            expect(canvas).not.toBeNull();
            expect(canvas!.width).toBe(600);
            expect(canvas!.height).toBe(800);
            expect(container.textContent).toContain('Page 1 of 1');
            // And the bytes came from the reader, not the SW URL.
            expect(calls.getStreamReader).toContain('m-pdf-1');
            expect(calls.getDocument).toHaveLength(1);
            expect(calls.getDocument[0].data.byteLength).toBe(443800);
        } finally {
            cleanup();
        }
    });
});

describe('Android viewer — PDF over the in-memory cap is download-only', () => {
    beforeEach(() => {
        stubShell();
        fake.seed([
            fake.entry({
                id: 'pdf-big',
                name: 'Huge Manual.pdf',
                mimeType: 'application/pdf',
                size: 300_000_000,
                manifest: completeManifest('m-pdf-big', 'Huge Manual.pdf', 'application/pdf', 300_000_000),
            }),
        ]);
        fake.status.syncing = false;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
        clearShell();
    });

    it('a 300 MB PDF in the shell offers Download instead of a viewer that cannot hold it', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            await openFile(container, 'Huge Manual.pdf');
            await flush(60);
            expect(container.querySelector('.hc-pdf-canvas')).toBeNull();
            expect(container.textContent).toContain('in-memory cap');
            expect(
                [...container.querySelectorAll('button')].some((b) => (b.textContent ?? '').trim() === 'Download instead'),
            ).toBe(true);
            // The reader was never asked for bytes it cannot hold.
            expect(calls.getStreamReader).not.toContain('m-pdf-big');
        } finally {
            cleanup();
        }
    });
});

describe('Android viewer — audio auto-fallback (real FilesPage)', () => {
    // jsdom has no codecs: `canPlayType` always returns '', so the mode
    // probe would refuse the mp3 ("this browser reports it cannot play
    // audio/mpeg") and the viewer would never open. A real Android WebView
    // plays mp3 — the probe is stubbed here, exactly as the openMode
    // comment prescribes for tests.
    const origCanPlayType = HTMLAudioElement.prototype.canPlayType;
    beforeEach(() => {
        HTMLAudioElement.prototype.canPlayType = () => 'probably';
        stubShell();
        fake.seed([
            fake.entry({
                id: 'mp3-1',
                name: 'Kina Chir.mp3',
                mimeType: 'audio/mpeg',
                size: 8_000_000,
                manifest: completeManifest('m-mp3-1', 'Kina Chir.mp3', 'audio/mpeg', 8_000_000),
            }),
        ]);
        fake.status.syncing = false;
        window.localStorage.clear();
        window.history.replaceState(null, '', '/app/files');
    });
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
        HTMLAudioElement.prototype.canPlayType = origCanPlayType;
        clearShell();
    });

    it('a media error on the dead SW URL falls back to a reader blob — no failure card', async () => {
        const { container, cleanup } = mount();
        try {
            await flush(80);
            await openFile(container, 'Kina Chir.mp3');
            const audio = container.querySelector('audio');
            expect(audio).not.toBeNull();
            // The viewer opened on the SW URL, exactly as on his phone.
            expect(audio!.getAttribute('src')).toContain('/hcloud-stream/');
            // The SW bridge answers nothing (connection refused, as on the
            // phone): the player errors, the probe confirms no-response, and
            // the viewer fetches a local copy through the reader instead.
            audio!.dispatchEvent(new Event('error'));
            await flush(800);
            expect(container.textContent).not.toContain('Transport failure');
            expect(container.textContent).toContain('local copy');
            const after = container.querySelector('audio');
            expect(after).not.toBeNull();
            expect(after!.getAttribute('src') ?? '').toMatch(/^blob:/);
            expect(calls.getStreamReader).toContain('m-mp3-1');
        } finally {
            cleanup();
        }
    });

    it('a media error AFTER the blob swap is a decode failure, not a transport one', async () => {
        // The harness caught this: after the fallback, the player errored
        // again on the (zero) blob bytes, and onMediaError probed the SW URL
        // — still dead — so it reported "Transport failure" for bytes that
        // HAD been delivered. Once the source is the local copy, an error
        // can only be decoding: the reader already verified the size.
        const { container, cleanup } = mount();
        try {
            await flush(80);
            await openFile(container, 'Kina Chir.mp3');
            const audio = container.querySelector('audio');
            expect(audio).not.toBeNull();
            audio!.dispatchEvent(new Event('error'));
            await flush(800);
            const blobAudio = container.querySelector('audio');
            expect(blobAudio).not.toBeNull();
            expect(blobAudio!.getAttribute('src') ?? '').toMatch(/^blob:/);
            // The blob itself fails (zero bytes cannot decode): the card
            // must name decoding, not the transport.
            blobAudio!.dispatchEvent(new Event('error'));
            await flush(200);
            expect(container.textContent).toContain('Decode failure');
            expect(container.textContent).not.toContain('Transport failure');
        } finally {
            cleanup();
        }
    });
});
