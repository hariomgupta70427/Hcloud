import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { routeFromLocation, urlForRoute } from '@/pages/driveRoutes';

/**
 * The native shell (Capacitor on Android, Tauri on Windows) needs four things the
 * web page cannot do for itself, all through official plugins - no Kotlin, no Rust
 * of ours:
 *
 *   1. the status bar must follow the theme, or light mode gets light-on-light icons;
 *   2. Android's back gesture must pop a route, not kill the app mid-upload;
 *   3. an open dialog or a playing video owns back first, so the app never navigates
 *      out from under a surface the user is interacting with;
 *   4. a tapped https://hcloud.pages.dev/app/share/* or /app/files/* link must open
 *      the app on that in-app route (deep links), not in a browser tab.
 *
 * Loaded only when Capacitor injected its bridge, so the web build never downloads
 * the plugin chunks (see App.tsx).
 */

const THEME_COLOR = { light: '#f7f9fa', dark: '#070b16' } as const;

export function isNativeShell(): boolean {
    return Capacitor.isNativePlatform();
}

function isDark(): boolean {
    return document.documentElement.classList.contains('dark');
}

function syncStatusBar(): void {
    const dark = isDark();
    // Style.Dark = light glyphs (for dark backgrounds).
    void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
    void StatusBar.setBackgroundColor({ color: dark ? THEME_COLOR.dark : THEME_COLOR.light }).catch(
        () => {}
    );
}

/** Is a dialog or a playing media element currently the user's focus? */
function surfaceOwnsBack(): boolean {
    if (document.querySelector('.modal-backdrop, [role="alertdialog"], [role="dialog"]')) {
        return true;
    }
    return Array.from(document.querySelectorAll<HTMLMediaElement>('video, audio')).some(
        (el) => !el.paused
    );
}

/* ── deep links ─────────────────────────────────────────────────────────── */

/** The only host whose links the app will open itself. Anything else is ignored. */
export const HCLOUD_WEB_HOST = 'hcloud.pages.dev';

/**
 * Map an incoming web URL to the in-app path the router should show, or null
 * when the app must ignore it.
 *
 * Only the two link families the app itself mints are honoured:
 * `/app/share/*` (a share link — the fragment token passes through
 * untouched, because that IS the share) and `/app/files/*` (a drive link —
 * parsed through the same `routeFromLocation` a cold browser deep link
 * uses, so a malformed link degrades to Home exactly as it does on the
 * web, never to a dead view). A landing-page path, a wrong host, plain
 * http, or an unparseable string all read as "ignore".
 */
export function appUrlToInAppPath(rawUrl: string): string | null {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' || url.host !== HCLOUD_WEB_HOST) return null;
    if (url.pathname === '/app/share' || url.pathname.startsWith('/app/share/')) {
        return `${url.pathname}${url.search}${url.hash}`;
    }
    if (url.pathname === '/app/files' || url.pathname.startsWith('/app/files/')) {
        return urlForRoute(routeFromLocation(url.pathname, url.search));
    }
    return null;
}

/**
 * Navigate without a reload: React Router listens to popstate, and the
 * drive page reads the route from the location on mount — so a link that
 * arrives while the app is on the landing page still lands on the right
 * view when the drive mounts. A no-op when already on that route.
 */
export function navigateToInAppPath(path: string): void {
    if (
        window.location.pathname + window.location.search + window.location.hash ===
        path
    ) {
        return;
    }
    window.history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * Returns a disposer. Safe to call twice: the listener handle and observer are both
 * torn down, and no plugin call rejects into the page.
 */
export function initNativeShell(): () => void {
    if (!isNativeShell()) return () => {};

    syncStatusBar();
    const themeObserver = new MutationObserver(syncStatusBar);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    const backListener = CapacitorApp.addListener('backButton', ({ canGoBack }) => {
        // Fullscreen owns back first: a synthetic Escape does NOT exit
        // fullscreen (only a real key does), and neither the viewer (which
        // ignores Escape while fullscreen) nor the player handles one — so
        // without this, back is dead for the whole fullscreen video. A
        // second back then reaches whatever is under it.
        if (document.fullscreenElement) {
            void document.exitFullscreen?.();
            return;
        }
        if (surfaceOwnsBack()) {
            // Let the owning surface close on its own terms instead of yanking the
            // route out from under it; a dialog that ignores Escape simply stays.
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            return;
        }
        if (canGoBack) {
            window.history.back();
            return;
        }
        void CapacitorApp.exitApp();
    });

    // Deep links: a tapped hcloud.pages.dev/app/share/* or /app/files/*
    // link opens the app on that in-app route (see appUrlToInAppPath). The
    // listener covers warm starts; getLaunchUrl covers the cold start, when
    // the app was launched BY the link. Both go through the same mapping,
    // and both no-op for anything that is not our link.
    const openDeepLink = (url: string | undefined | null) => {
        if (!url) return;
        const target = appUrlToInAppPath(url);
        if (target) navigateToInAppPath(target);
    };
    const urlOpenListener = CapacitorApp.addListener('appUrlOpen', ({ url }) => openDeepLink(url));
    void CapacitorApp.getLaunchUrl()
        .then(({ url }) => openDeepLink(url))
        .catch(() => {});

    return () => {
        themeObserver.disconnect();
        void backListener.then((handle) => handle.remove()).catch(() => {});
        void urlOpenListener.then((handle) => handle.remove()).catch(() => {});
    };
}
