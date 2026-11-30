import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { AccountView } from '@/pages/AccountPage';
import type { IndexTotals, TelegramIndexStatus } from '@/index/index';

/**
 * Track B, feedback round 3 — wiring pins for items 2, 3, 10 + the sign-in
 * footer duplicate. FilesPage is a 4,200-line page behind a Telegram
 * session, so the wiring (which state seeds the URL, which effect syncs it,
 * which component owns the header menu) is pinned by reading the source,
 * following trackC-shell.test.ts — while the new extracted pieces
 * (driveRoutes, HeaderProfileMenu, AccountView) are rendered / unit-tested
 * directly in their own suites.
 */

const FILES = 'src/pages/FilesPage.tsx';
const CSS = 'src/index.css';
const SIGNIN = 'src/pages/SignInPage.tsx';
const files = () => readFileSync(FILES, 'utf8');
const css = () => readFileSync(CSS, 'utf8');

function cssRule(src: string, selector: string): string {
    const m = src.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\}`));
    return m ? m[1]! : '';
}

const syncOk: TelegramIndexStatus = {
    connected: true,
    pending: 0,
    route: 'oplog',
    unverifiable: 0,
    error: null,
    snapshotPresent: true,
    lastSyncAt: '2026-11-27T10:00:00.000Z',
    arrivedFromChannel: 3,
    syncing: false,
    lines: [],
};

const totals: IndexTotals = {
    files: 11,
    folders: 2,
    bytes: 9_400_000_000,
    trashedBytes: 245_760,
    uploading: 0,
};

function accountHtml(): string {
    return renderToString(
        createElement(AccountView, {
            profile: {
                kind: 'ready',
                profile: {
                    id: 123,
                    displayName: 'Hariom Gupta',
                    username: 'hariomgupta70427',
                    phone: '+919999999999',
                    isPremium: true,
                    isVerified: false,
                    photoUrl: null,
                },
            },
            sync: syncOk,
            syncing: false,
            onSyncNow: () => {},
            autoSync: true,
            onAutoSyncChange: () => {},
            totals,
        })
    );
}

describe('Round 3 item 3 — deep links: FilesPage is driven by the route, not by bare state', () => {
    it('the first render is seeded from the URL, so a cold deep link never flashes Home', () => {
        const src = files();
        expect(src).toContain('routeFromLocation(window.location.pathname, window.location.search)');
        expect(src).toContain("import {");
        expect(src).toMatch(/from '@\/pages\/driveRoutes'/);
        // The old seed — folder only, view always Home — is gone.
        expect(src).not.toContain('folderFromSearch(window.location.search)');
    });

    it('folder navigation no longer pushStates the legacy ?folder= URL', () => {
        const src = files();
        expect(src).not.toContain('pushState({ folder }');
        expect(src).not.toContain('searchForFolder(folder)');
        // One sync effect owns the address bar: push for a new view, replace
        // when only the open-file param drops away.
        expect(src).toContain('urlForRoute(');
        expect(src).toContain('window.history.pushState');
        expect(src).toContain('window.history.replaceState');
    });

    it('Back/Forward restores the route — view, folder and open file — from the URL', () => {
        const src = files();
        const pop = src.slice(src.indexOf('const onPop = () => {'), src.indexOf('const onPop = () => {') + 1200);
        expect(pop).toContain('routeFromLocation(');
        expect(pop).toContain('stateFromRoute(');
        expect(pop).toContain('setRouteOpenId(');
    });

    it('closing the viewer clears the open-file id, so Back never re-opens a closed file', () => {
        const src = files();
        const dismiss = src.slice(src.indexOf('const dismiss = useCallback'), src.indexOf('const dismiss = useCallback') + 400);
        expect(dismiss).toContain('setRouteOpenId(null)');
        // The old once-per-param guard is replaced by the route id: the open
        // effect keys off routeOpenId, not a ref that could go stale.
        expect(src).toContain('routeOpenId');
        expect(src).not.toContain('openedRef');
        expect(src).not.toContain('openFromSearch(window.location.search)');
    });

    it('Trash is a route, not a mode the URL forgets — the sync maps showTrash to /trash', () => {
        const src = files();
        expect(src).toMatch(/routeFromState\(\{\s*navView,\s*showTrash,\s*parentId,/s);
    });
});

describe('Round 3 item 2 — header profile menu: the static avatar is a real menu', () => {
    it('the header renders HeaderProfileMenu, wired to Account / Settings / sign-out', () => {
        const src = files();
        expect(src).toContain('<HeaderProfileMenu');
        expect(src).toMatch(/onAccount=\{\(\) => \{[^}]*setNavView\('account'\)/s);
        expect(src).toMatch(/onSettings=\{\(\) => setShowSettings\(true\)\}/);
        expect(src).toMatch(/onSignOut=\{\(\) => setShowSettings\(true\)\}/);
        // The display-only "H" chip with its honest comment is gone — the menu
        // shows the real Telegram name/photo, with initials as the fallback.
        expect(src).not.toContain('title="Signed in on this device"');
    });
});

describe('Round 3 item 10 — Account page uses the full content width', () => {
    it('AccountView is a three-card grid (profile + sync + full-width storage), not a centred column', () => {
        const html = accountHtml();
        expect(html).toContain('hc-account-profile');
        expect(html).toContain('hc-account-sync');
        expect(html).toContain('hc-account-storage');
        const rule = cssRule(css(), '.hc-account');
        expect(rule).toMatch(/display:\s*grid/);
        expect(rule).toMatch(/repeat\(12/);
        expect(rule).not.toMatch(/max-width:\s*640px/);
    });

    it('the rebuild keeps every piece of real content — and still invents no email', () => {
        const html = accountHtml();
        expect(html).toContain('Hariom Gupta');
        expect(html).toContain('@hariomgupta70427');
        // Batch 4I integration (Track A item 5): the phone is masked on the
        // Account page — only the last four digits ever render.
        expect(html).toContain('+••••••••9999');
        expect(html).not.toContain('999999999999');
        expect(html).toContain('Auto-sync');
        expect(html).toContain('Last synced');
        expect(html).toContain('Sync now');
        expect(html).toContain('Stored');
        expect(html).toContain('Trash');
        expect(html).toContain('Files');
        expect(html).toContain('no email address');
        expect(html).not.toContain('Email</dt>');
        expect(html).not.toContain('type="email"');
    });

    it('the grid collapses to one column on small screens', () => {
        const src = css();
        expect(src).toMatch(/@media \(max-width: 900px\)[\s\S]{0,1200}?\.hc-account-profile/);
    });
});

describe('Round 3 footer — the sign-in build line renders exactly once', () => {
    it('SignInPage prints "build … · built …" on one panel only', () => {
        const src = readFileSync(SIGNIN, 'utf8');
        const hits = src.match(/build \{__BUILD_SHA__\} · built \{__BUILD_TIME__\}/g) ?? [];
        expect(hits.length).toBe(1);
    });
});
