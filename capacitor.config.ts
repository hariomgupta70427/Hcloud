import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor shell for Android. The web build is the app: there is no server, no
 * bridge API of our own, and no Kotlin we maintain. Everything HCloud does is
 * ordinary web platform code (IndexedDB, WebCrypto, workers, MTProto over WSS),
 * so the shell only has to host a secure-context WebView.
 *
 * `androidScheme: 'https'` is not cosmetic: it gives the WebView the
 * `https://localhost` origin, which Android treats as a secure context. WebCrypto,
 * workers and SharedWorker (WebView 148+) are all gated on that.
 */
const config: CapacitorConfig = {
    appId: 'com.hcloud.app',
    appName: 'HCloud',
    webDir: 'dist',
    android: {
        // Our stream URLs are same-origin and served by the app's own service
        // worker; mixed content would mean a real security regression.
        allowMixedContent: false,
        // S1 spike (Phase 0): explicit so the WebView's service worker
        // resolves Range requests for streams instead of the bridge.
        resolveServiceWorkerRequests: true,
        backgroundColor: '#070b16',
    },
    server: {
        androidScheme: 'https',
    },
    plugins: {
        SplashScreen: {
            // Auto-hide once the first frame is up; the branded app shell takes
            // over immediately (no spinner, because nothing is being fetched).
            launchShowDuration: 500,
            launchAutoHide: true,
            backgroundColor: '#070b16',
            androidScaleType: 'CENTER_CROP',
            showSpinner: false,
            splashFullScreen: false,
            splashImmersive: false,
        },
        StatusBar: {
            // The web layer re-applies this on every theme flip (nativeShell.ts);
            // dark is the default the splash also uses.
            style: 'DARK',
            backgroundColor: '#070b16',
            overlaysWebView: false,
        },
    },
};

export default config;
