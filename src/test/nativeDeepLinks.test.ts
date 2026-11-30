import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appUrlToInAppPath, navigateToInAppPath } from '@/lib/nativeShell';

/**
 * Track A (Phase 2) — deep links.
 *
 * An https://hcloud.pages.dev/app/share/* or /app/files/* link tapped
 * outside the app must open the app on that in-app route — through the
 * same route parsing a cold browser deep link already uses
 * (driveRoutes.routeFromLocation), never a second router. Anything else
 * (wrong host, plain http, a landing-page path) is ignored, never navigated.
 */
describe('appUrlToInAppPath — share links', () => {
    it('passes a share link through with its fragment token intact', () => {
        expect(
            appUrlToInAppPath('https://hcloud.pages.dev/app/share#s=AAAAAAAAAAAAAAAAAAAAAA')
        ).toBe('/app/share#s=AAAAAAAAAAAAAAAAAAAAAA');
    });

    it('keeps a share link query string as well as the fragment', () => {
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/share?open=x#s=AAAAAAAAAAAAAAAAAAAAAA')).toBe(
            '/app/share?open=x#s=AAAAAAAAAAAAAAAAAAAAAA'
        );
    });
});

describe('appUrlToInAppPath — drive links', () => {
    it('maps Trash, Starred and folder links to their drive routes', () => {
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/files/trash')).toBe('/app/files/trash');
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/files/starred')).toBe('/app/files/starred');
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/files/files/abc123')).toBe(
            '/app/files/files/abc123'
        );
    });

    it('keeps the open-file param on a drive link', () => {
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/files/starred?open=file-9')).toBe(
            '/app/files/starred?open=file-9'
        );
    });

    it('the drive base itself maps to Home', () => {
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/files')).toBe('/app/files');
    });

    it('a malformed drive link degrades to Home, never to a dead view', () => {
        expect(appUrlToInAppPath('https://hcloud.pages.dev/app/files/bogus-view')).toBe('/app/files');
    });
});

describe('appUrlToInAppPath — ignored URLs', () => {
    it.each([
        'https://hcloud.pages.dev/privacy',
        'https://hcloud.pages.dev/',
        'https://hcloud.pages.dev/app',
        'https://evil.example.com/app/files/trash',
        'http://hcloud.pages.dev/app/files/trash',
        'not a url',
        '',
    ])('ignores %s', (url) => {
        expect(appUrlToInAppPath(url)).toBeNull();
    });
});

describe('navigateToInAppPath', () => {
    it('pushes the route and notifies the router without a reload', () => {
        window.history.pushState(null, '', '/app/files');
        let popstates = 0;
        const onPop = () => {
            popstates += 1;
        };
        window.addEventListener('popstate', onPop);
        try {
            navigateToInAppPath('/app/files/trash');
            expect(window.location.pathname).toBe('/app/files/trash');
            expect(popstates).toBe(1);
        } finally {
            window.removeEventListener('popstate', onPop);
            window.history.pushState(null, '', '/');
        }
    });

    it('is a no-op when already on that route', () => {
        window.history.pushState(null, '', '/app/files/trash');
        let popstates = 0;
        const onPop = () => {
            popstates += 1;
        };
        window.addEventListener('popstate', onPop);
        try {
            navigateToInAppPath('/app/files/trash');
            expect(popstates).toBe(0);
        } finally {
            window.removeEventListener('popstate', onPop);
            window.history.pushState(null, '', '/');
        }
    });
});

describe('deep-link wiring (source-level)', () => {
    const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
    const shell = readFileSync('src/lib/nativeShell.ts', 'utf8');

    it('the manifest opens hcloud.pages.dev share and drive links in the app', () => {
        expect(manifest).toContain('android.intent.action.VIEW');
        expect(manifest).toContain('android.intent.category.BROWSABLE');
        expect(manifest).toContain('android:host="hcloud.pages.dev"');
        expect(manifest).toContain('android:pathPrefix="/app/share"');
        expect(manifest).toContain('android:pathPrefix="/app/files"');
    });

    it('the shell listens for appUrlOpen and checks the cold-start launch URL', () => {
        expect(shell).toContain("addListener('appUrlOpen'");
        expect(shell).toContain('getLaunchUrl');
        expect(shell).toContain('appUrlToInAppPath');
    });

    it('the listener handle is torn down with the rest of the shell', () => {
        // The disposer already removes the back-button handle; the deep-link
        // handle must be removed the same way, not left listening.
        expect(shell).toMatch(/urlOpenListener[\s\S]{0,400}?\.remove\(\)/);
    });
});

describe('native share + haptics wiring in FilesPage (source-level)', () => {
    const files = readFileSync('src/pages/FilesPage.tsx', 'utf8');

    it('the viewer offers a native "Share via…" action next to Share', () => {
        expect(files).toContain('Share via…');
        expect(files).toContain('shareViewingViaNative');
        // Shell-only: the web never sees the button.
        expect(files).toMatch(/'Capacitor' in window/);
    });

    it('the native share falls back to the copy-link flow when the sheet is unavailable', () => {
        const fn = files.slice(files.indexOf('shareViewingViaNative'));
        expect(fn).toContain("shareLinkViaNative");
        expect(fn).toMatch(/'unavailable'[\s\S]{0,300}?shareViewing\(\)/);
    });

    it('upload complete buzzes, and trash confirm taps — both through the one haptics module', () => {
        expect(files).toContain('m.hapticSuccess()');
        expect(files).toContain('m.hapticConfirm()');
        // Upload-complete buzz sits at the done-row site, not in a random handler.
        const doneAt = files.indexOf("kind: 'done',");
        const buzzAt = files.indexOf('m.hapticSuccess()');
        expect(buzzAt).toBeGreaterThan(doneAt);
        expect(buzzAt - doneAt).toBeLessThan(800);
        // Trash-confirm tap sits in the confirm dialog, before the op runs.
        const dialogAt = files.indexOf('confirming.plan.confirmLabel');
        const tapAt = files.indexOf('m.hapticConfirm()');
        expect(tapAt).toBeGreaterThan(0);
        expect(tapAt).toBeLessThan(dialogAt);
        expect(dialogAt - tapAt).toBeLessThan(800);
    });
});
