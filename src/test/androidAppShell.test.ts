import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isCapacitorShell } from '@/lib/capacitorShell';

/**
 * Android app shell (Phase 2 follow-up — the user installed the APK and
 * reported it opens on the landing page: "a pwa version of the web app,
 * nothing different"). He is right: App.tsx only redirected `/` to /app
 * for the Tauri shell, so the Capacitor shell served the landing page,
 * then the same browser sign-in, then the same mobile-web drive.
 *
 * Written test-first, before the fix existed. Routing is pinned at source
 * level (the pattern landing-shell.test.tsx / trackC-shell.test.ts use):
 * App.tsx mounts the whole app behind a Telegram session, so rendering it
 * in jsdom is not a routing test. The shell detection itself is unit-tested
 * for real; everything downstream is a source pin.
 */

const APP = 'src/App.tsx';
const SIGN_IN = 'src/pages/SignInPage.tsx';
const FILES_PAGE = 'src/pages/FilesPage.tsx';
const CSS = 'src/index.css';
const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const CAP_CONFIG = 'capacitor.config.ts';

const app = () => readFileSync(APP, 'utf8');
const signIn = () => readFileSync(SIGN_IN, 'utf8');
const filesPage = () => readFileSync(FILES_PAGE, 'utf8');
const css = () => readFileSync(CSS, 'utf8');
const manifest = () => readFileSync(MANIFEST, 'utf8');
const capConfig = () => readFileSync(CAP_CONFIG, 'utf8');

describe('isCapacitorShell — dependency-free shell detection', () => {
    const KEY = 'Capacitor';

    afterEach(() => {
        // jsdom has no Capacitor bridge; delete whatever a test set.
        delete (globalThis as Record<string, unknown>)[KEY];
    });

    it('is false on the web (no Capacitor bridge on window)', () => {
        expect(isCapacitorShell()).toBe(false);
    });

    it('is true when the Capacitor bridge is present', () => {
        (globalThis as Record<string, unknown>)[KEY] = {};
        expect(isCapacitorShell()).toBe(true);
    });

    it('is false again once the bridge is gone', () => {
        (globalThis as Record<string, unknown>)[KEY] = {};
        expect(isCapacitorShell()).toBe(true);
        delete (globalThis as Record<string, unknown>)[KEY];
        expect(isCapacitorShell()).toBe(false);
    });
});

describe('App.tsx — the installed app never shows the landing page', () => {
    it('imports the Capacitor shell check', () => {
        expect(app()).toContain("from '@/lib/capacitorShell'");
        expect(app()).toContain('isCapacitorShell');
    });

    it('redirects the root route to /app in a native shell (Capacitor or Tauri)', () => {
        // The root route's element must branch on both shells before ever
        // rendering the landing page.
        expect(app()).toMatch(/isTauriShell\(\)\s*\|\|\s*isCapacitorShell\(\)/);
        const rootRoute = app().split('path="/"')[1]?.split('path="/privacy"')[0] ?? '';
        expect(rootRoute).toContain('<Navigate to="/app" replace />');
    });

    it('redirects unknown paths to /app in a native shell too — no landing fallback', () => {
        const catchAll = app().split('path="*"')[1] ?? '';
        expect(catchAll).toMatch(/isTauriShell\(\)\s*\|\|\s*isCapacitorShell\(\)/);
        expect(catchAll).toContain('<Navigate to="/app" replace />');
    });

    it('still renders the landing page at / for a plain browser', () => {
        expect(app()).toContain('<LandingPage />');
    });
});

describe('SignInPage — auth feels in-app, not in a browser', () => {
    it('imports the Capacitor shell check', () => {
        expect(signIn()).toContain("from '@/lib/capacitorShell'");
    });

    it('defaults to the phone method on every platform — T5 supersedes the old Capacitor-only default', () => {
        // Superseded 30 Nov 2026 (T5): the old pin asserted
        // `isCapacitorShell() ? 'phone' : 'qr'` — Android on phone, web and
        // the Windows app on QR. Phone OTP is now the default everywhere:
        // one auth screen, one default (`DEFAULT_SIGN_IN_METHOD` in
        // signInView.ts), QR one tap away. The render proof is
        // signInDefaultMethod.test.tsx (real page, all three shells).
        expect(signIn()).toContain('DEFAULT_SIGN_IN_METHOD');
        expect(signIn()).not.toContain("isCapacitorShell() ? 'phone' : 'qr'");
    });

    it('marks the auth stage as the app shell in Capacitor, so the layout goes full-screen', () => {
        expect(signIn()).toContain('data-app-shell');
        expect(signIn()).toMatch(/data-app-shell=\{[^}]*isCapacitorShell\(\)[^}]*\}/);
    });

    it('tells the Capacitor user the app keeps its own separate-device session', () => {
        expect(signIn()).toContain('This app keeps its own Telegram session on this device');
    });

    it('states the session key lives in the app storage in either native shell, not "this browser"', () => {
        expect(signIn()).toMatch(/isTauriShell\(\)\s*\|\|\s*isCapacitorShell\(\)/);
    });
});

describe('FilesPage — the bottom tab bar is the app navigation', () => {
    it('renders one bottom nav with exactly the five drive tabs', () => {
        const nav = filesPage().match(/<nav className="hc-bottom-nav"[\s\S]*?<\/nav>/);
        expect(nav).not.toBeNull();
        const buttons = nav![0].match(/<button/g) ?? [];
        expect(buttons).toHaveLength(5);
        for (const label of ['Home', 'Starred', 'Shared', 'Files', 'Account']) {
            expect(nav![0]).toContain(`<span>${label}</span>`);
        }
    });

    it('fires a haptic on every tab switch', () => {
        const nav = filesPage().match(/<nav className="hc-bottom-nav"[\s\S]*?<\/nav>/)![0];
        const taps = nav.match(/hapticSelection\(\)/g) ?? [];
        expect(taps).toHaveLength(5);
    });
});

describe('index.css — the app-shell auth layout and touch targets', () => {
    it('hides the marketing brand panel and goes full-bleed in the app shell', () => {
        expect(css()).toContain('.hc-auth-stage[data-app-shell] .hc-auth-brand { display: none; }');
        expect(css()).toContain('.hc-auth-stage[data-app-shell] .hc-auth-card');
        expect(css()).toContain('.hc-auth-stage[data-app-shell] { padding: 0; }');
    });

    it('gives auth controls a 44 px touch target on coarse pointers', () => {
        expect(css()).toContain('.hc-auth-tab { height: 44px; }');
    });

    it('gives auth buttons and fields a 44 px minimum in the app shell', () => {
        expect(css()).toContain('.hc-auth-stage[data-app-shell] .btn-primary { min-height: 44px; }');
        expect(css()).toContain('.hc-auth-stage[data-app-shell] .hc-field .input-premium { min-height: 44px; }');
    });
});

describe('AndroidManifest.xml — the keyboard resizes the app instead of covering the form', () => {
    it('sets adjustResize on MainActivity', () => {
        expect(manifest()).toContain('android:windowSoftInputMode="adjustResize"');
    });
});

describe('capacitor.config.ts — the shell starts from the bundled app, never a URL', () => {
    it('bundles the web build as the start page (no server.url to load)', () => {
        expect(capConfig()).toContain("webDir: 'dist'");
        expect(capConfig()).not.toMatch(/\burl\s*:/);
    });
});
