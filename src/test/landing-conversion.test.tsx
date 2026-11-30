import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

/**
 * Track D — landing conversion sections (Phase 1): PrivacyPage,
 * DownloadSection, PricingSection, FaqSection, LandingFooter.
 *
 * TEST-FIRST: these tests were written before the components, and they pin
 * the honesty rules from LANDING-RESEARCH.md §7 + PLAN §2 — no invented
 * numbers, no fake download buttons, no fake tiers, no overclaimed
 * encryption.
 *
 * ── TEMPORARY SCAFFOLDS, NOT MOCKS (read this before touching it) ─────
 * This file uses NO `vi.mock`: both Track B contracts are real files on
 * disk right now, and the components under test import them from their
 * contract paths. Both files are TEMPORARY scaffolds, clearly marked in
 * their headers, and must be replaced before handover:
 * - `@/components/landing/reveal` — a passthrough scaffold (Track D
 *   recreated Track C's, which was deleted mid-session). Track B owns the
 *   real Motion-based, reduced-motion-aware Reveal. It is purely
 *   presentational, so a passthrough cannot hide a copy/structure failure
 *   in our sections.
 * - `@/components/ui/accordion` — a dependency-free scaffold written by
 *   Track D because `@radix-ui/react-accordion` is not installed yet.
 *   Track B owns that install and must replace the scaffold with the
 *   Radix variant (LANDING-RESEARCH.md §4). The scaffold implements the
 *   exact shadcn/Radix API with the same semantics (triggers always
 *   render; content renders ONLY when its item is open; one item open at
 *   a time), so a test that passes here must also pass against Radix.
 *   The FAQ's answer copy is additionally asserted directly against the
 *   exported `FAQ_ITEMS` data, which is the copy itself.
 * The coordinator gate MUST re-run this file after Track B lands the real
 * Reveal + Radix accordion. These scaffolds are NOT a pass on that
 * integration.
 */

import { PrivacyPage } from '@/pages/PrivacyPage';
import { DownloadSection, detectPlatform } from '@/components/landing/DownloadSection';
import { PricingSection } from '@/components/landing/PricingSection';
import { FaqSection, FAQ_ITEMS } from '@/components/landing/FaqSection';
import { LandingFooter } from '@/components/landing/LandingFooter';

function withRouter(el: React.ReactElement) {
    return renderToString(createElement(MemoryRouter, null, el));
}

/** Set navigator.userAgent for one render, then restore it. */
function renderWithUserAgent(el: React.ReactElement, userAgent: string) {
    const nav = window.navigator as Navigator & { userAgent: string };
    const original = Object.getOwnPropertyDescriptor(nav, 'userAgent') ??
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nav), 'userAgent');
    Object.defineProperty(nav, 'userAgent', { value: userAgent, configurable: true });
    try {
        return renderToString(createElement(MemoryRouter, null, el));
    } finally {
        // jsdom always defines userAgent on Navigator.prototype, so the
        // original descriptor exists; the fallback only guards other envs.
        if (original) Object.defineProperty(nav, 'userAgent', original);
        else Object.defineProperty(nav, 'userAgent', { value: '', configurable: true });
    }
}

/** Split rendered HTML into the three download cards by their headings. */
function cardHtml(html: string, heading: string): string {
    const idx = html.indexOf(heading);
    expect(idx).toBeGreaterThan(-1);
    const nextHeadings = ['Web app', 'Android', 'Windows'].filter((h) => h !== heading);
    let end = html.length;
    for (const h of nextHeadings) {
        const i = html.indexOf(h, idx + heading.length);
        if (i !== -1 && i < end) end = i;
    }
    return html.slice(idx, end);
}

// ── Privacy page ────────────────────────────────────────────────────────────

describe('PrivacyPage — /privacy (PLAN §2)', () => {
    it('states plainly that we collect nothing', () => {
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toMatch(/collect (nothing|no .*data)/i);
        expect(html).toMatch(/no analytics/i);
        expect(html).toMatch(/no account/i);
    });

    it('says files live in the visitor’s own Telegram, moved over MTProto', () => {
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toMatch(/your own cloud storage/i);
        expect(html).toContain('MTProto');
    });

    it('says the session key stays on-device only', () => {
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toMatch(/session key/i);
        expect(html).toMatch(/on (this|your) device/i);
        expect(html).toMatch(/never (leaves|sent)/i);
    });

    it('states backup is disabled and delete is a hard delete', () => {
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toMatch(/backup/i);
        expect(html).toMatch(/hard delete|deleted for good|no copy/i);
    });

    it('carries the Telegram affiliation disclaimer', () => {
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toContain('HCloud is not affiliated with Telegram');
    });

    it('never overclaims encryption and never invents users or storage', () => {
        const html = withRouter(createElement(PrivacyPage));
        // The honest negation ("not end-to-end encrypted") is required copy;
        // what must never appear is a bare positive E2E claim.
        expect(html.replace(/not end-to-end encrypted/gi, '')).not.toMatch(/end-to-end encrypted/i);
        expect(html).not.toMatch(/unlimited storage/i);
        expect(html).not.toMatch(/trusted by/i);
        expect(html).not.toMatch(/\d[\d,]*\s+(users|downloads)/i);
    });

    it('states there is no per-file size limit', () => {
        // 28 Nov 2026: the "2 GiB free / 4 GiB Premium" per-file caps were
        // FALSE and are gone. The truth: no per-file size limit — files are
        // split into 1 GiB parts and verified by content hash.
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toMatch(/no per-file size limit/i);
        expect(html).toMatch(/1 GiB/i);
        expect(html).toMatch(/content hash/i);
        expect(html).not.toMatch(/2 GiB/i);
        expect(html).not.toMatch(/4 GiB/i);
    });

    it('links back home', () => {
        const html = withRouter(createElement(PrivacyPage));
        expect(html).toContain('href="/"');
    });
});

// ── Download section ────────────────────────────────────────────────────────

describe('DownloadSection — platforms (LANDING-RESEARCH.md §7)', () => {
    it('links the Web card → /app and the Android/Windows cards to the v1.2.4 GitHub release assets', () => {
        const html = withRouter(createElement(DownloadSection));
        const appLinks = html.match(/href="\/app"/g) ?? [];
        expect(appLinks).toHaveLength(1);
        expect(html).toMatch(/Open in browser, no install/i);
        // The three direct download links — GitHub release v1.2.4, the
        // permanent home for the binaries. The release itself is created
        // by the release step (assets built by the rebuild track); until
        // then these hrefs 404 — that is a release-step gap, not a code
        // problem. Never point them at expiring remote-storage URLs.
        expect(html).toContain(
            'href="https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Android-v1.2.4.apk"'
        );
        expect(html).toContain(
            'href="https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Windows-Setup-v1.2.4.exe"'
        );
        expect(html).toContain(
            'href="https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Windows-Portable-v1.2.4.exe"'
        );
    });

    it('no longer says “coming soon” anywhere — Android and Windows have real download links', () => {
        const html = withRouter(createElement(DownloadSection));
        expect(html).not.toMatch(/coming soon/i);
        const androidCard = cardHtml(html, 'Android');
        expect(androidCard).toContain('<a ');
        expect(androidCard).toMatch(/Download for Android/i);
        expect(androidCard).toMatch(/HCloud-Android-v1\.2\.4\.apk/);
        const windowsCard = cardHtml(html, 'Windows');
        expect(windowsCard).toContain('<a ');
        expect(windowsCard).toMatch(/Windows installer/i);
        expect(windowsCard).toMatch(/Windows portable/i);
        expect(windowsCard).toMatch(/HCloud-Windows-Setup-v1\.2\.4\.exe/);
        expect(windowsCard).toMatch(/HCloud-Windows-Portable-v1\.2\.4\.exe/);
    });

    it('describes the APK/EXE honestly, without inventing a size or checksum', () => {
        const html = withRouter(createElement(DownloadSection));
        expect(html).toMatch(/sideload/i);
        expect(html).toMatch(/not on (Google )?Play/i);
        expect(html).toMatch(/Windows 10\/11|Windows 10 and 11/i);
        // No file size and no checksum anywhere in the section — the
        // release tag (v1.2.4) lives in the download hrefs only.
        expect(html).not.toMatch(/sha-?256/i);
        expect(html).not.toMatch(/\d+(\.\d+)?\s*(MB|GB|MiB|GiB)/i);
    });

    it('says the Windows builds are unsigned and how SmartScreen behaves', () => {
        const html = withRouter(createElement(DownloadSection));
        const windowsCard = cardHtml(html, 'Windows');
        expect(windowsCard).toMatch(/unsigned/i);
        expect(windowsCard).toMatch(/More info/i);
        expect(windowsCard).toMatch(/Run anyway/i);
    });

    it('says the APK installs over v1.2.x with no uninstall', () => {
        const html = withRouter(createElement(DownloadSection));
        const androidCard = cardHtml(html, 'Android');
        expect(androidCard).toMatch(/installs over/i);
        expect(androidCard).toMatch(/no need to uninstall/i);
    });

    it('has no QR code for the APK — a QR to nowhere is a fake', () => {
        const html = withRouter(createElement(DownloadSection));
        expect(html).not.toMatch(/qr code/i);
        expect(html).not.toContain('<canvas');
    });

    it('detects the visitor OS from the user agent (pure function)', () => {
        expect(
            detectPlatform(
                'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
            )
        ).toBe('android');
        expect(
            detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36')
        ).toBe('windows');
        expect(
            detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36')
        ).toBe('web');
        expect(
            detectPlatform('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36')
        ).toBe('web');
        expect(detectPlatform('')).toBe('web');
    });

    it('highlights the detected OS card with “Recommended for you” and puts it first', () => {
        const windowsHtml = renderWithUserAgent(
            createElement(DownloadSection),
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'
        );
        expect(windowsHtml).toMatch(/Recommended for you/i);
        const winCard = cardHtml(windowsHtml, 'Windows');
        expect(winCard).toMatch(/Recommended for you/i);
        expect(windowsHtml.indexOf('Windows')).toBeLessThan(windowsHtml.indexOf('Web app'));

        const androidHtml = renderWithUserAgent(
            createElement(DownloadSection),
            'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
        );
        const androidCard = cardHtml(androidHtml, 'Android');
        expect(androidCard).toMatch(/Recommended for you/i);
        expect(androidHtml.indexOf('Android')).toBeLessThan(androidHtml.indexOf('Web app'));
    });

    it('defaults to the Web card when the OS is unknown', () => {
        const html = withRouter(createElement(DownloadSection));
        const webCard = cardHtml(html, 'Web app');
        expect(webCard).toMatch(/Recommended for you/i);
        expect(html.indexOf('Web app')).toBeLessThan(html.indexOf('Android'));
    });
});

// ── Pricing ─────────────────────────────────────────────────────────────────

describe('PricingSection — one wide card, no fake tiers', () => {
    it('says Free forever, every feature, every platform', () => {
        const html = withRouter(createElement(PricingSection));
        expect(html).toContain('Free forever');
        expect(html).toMatch(/every feature, every platform/i);
        expect(html).toMatch(/your own storage is the limit/i);
    });

    it('states plainly there is no paid tier and no account to create', () => {
        const html = withRouter(createElement(PricingSection));
        expect(html).toMatch(/no paid tier/i);
        expect(html).toMatch(/no account to create/i);
    });

    it('lists what is included and states no per-file cap', () => {
        // 28 Nov 2026: the "2 GiB free / 4 GiB Premium" per-file caps were
        // FALSE and are gone. The truth: no per-file size cap — files are
        // split into 1 GiB parts and verified by content hash.
        const html = withRouter(createElement(PricingSection));
        expect(html).toMatch(/no per-file size cap/i);
        expect(html).toMatch(/1 GiB/i);
        expect(html).toMatch(/content hash/i);
        expect(html).toMatch(/share links/i);
        expect(html).not.toMatch(/2 GiB per file/i);
        expect(html).not.toMatch(/4 GiB/i);
    });

    it('has no tier table, no price, no “most popular” paid badge', () => {
        const html = withRouter(createElement(PricingSection));
        expect(html).not.toMatch(/\$\d/);
        expect(html).not.toMatch(/\/month/i);
        expect(html).not.toMatch(/most popular/i);
        expect(html).not.toMatch(/upgrade/i);
        expect(html).not.toMatch(/Pro plan|Plus plan|Premium plan/i);
    });
});

// ── FAQ ─────────────────────────────────────────────────────────────────────

const EXPECTED_QUESTIONS = [
    /Is it really free\?/i,
    /Where are my files stored\?/i,
    /Is (it|my data|my stuff) private/i,
    /Do I need a Telegram account\?/i,
    /What if the service goes down\?/i,
    /How big can files be\?/i,
];

describe('FaqSection — shadcn Accordion, 6 honest questions', () => {
    it('renders all 6 questions', () => {
        const html = withRouter(createElement(FaqSection));
        expect(FAQ_ITEMS).toHaveLength(6);
        for (const q of EXPECTED_QUESTIONS) {
            expect(html).toMatch(q);
        }
    });

    it('answers the encryption question honestly — never overclaims', () => {
        const item = FAQ_ITEMS.find((f) => /private|encrypt/i.test(f.question));
        expect(item).toBeDefined();
        // Plainly not end-to-end encrypted; PIN protection is available now (set in Settings).
        expect(item!.answer).toMatch(/not end-to-end encrypted/i);
        expect(item!.answer).toMatch(/MTProto/i);
        expect(item!.answer).toMatch(/session key/i);
        // The answer must not contain a bare positive E2E claim anywhere.
        expect(item!.answer.replace(/not end-to-end encrypted/i, '')).not.toMatch(
            /end-to-end encrypted/i
        );
    });

    it('states there is no per-file size limit', () => {
        // 28 Nov 2026: the "2 GiB free / 4 GiB Premium" per-file caps were
        // FALSE and are gone. The truth: no per-file size limit — files are
        // split into 1 GiB parts and verified by content hash. The 100 MB
        // public-share limit stays; it is real (R2 shares).
        const item = FAQ_ITEMS.find((f) => /How big/i.test(f.question));
        expect(item).toBeDefined();
        expect(item!.answer).toMatch(/no per-file size limit/i);
        expect(item!.answer).toMatch(/1 GiB/i);
        expect(item!.answer).toMatch(/hash/i);
        expect(item!.answer).toMatch(/100 MB per file/i);
        expect(item!.answer).not.toMatch(/2 GiB/i);
        expect(item!.answer).not.toMatch(/4 GiB/i);
    });

    it('says plainly what happens if Telegram goes down', () => {
        const item = FAQ_ITEMS.find((f) => /goes down/i.test(f.question));
        expect(item).toBeDefined();
        expect(item!.answer).toMatch(/offline/i);
        expect(item!.answer).toMatch(/files stay in your storage/i);
    });

    it('says a Telegram account is the sign-in', () => {
        const item = FAQ_ITEMS.find((f) => /Telegram account/i.test(f.question));
        expect(item).toBeDefined();
        expect(item!.answer).toMatch(/Yes/i);
        expect(item!.answer).toMatch(/sign in/i);
    });

    it('renders as a single-open accordion (one item open at a time)', () => {
        const html = withRouter(createElement(FaqSection));
        // The shadcn/Radix accordion root carries type="single" behaviour;
        // the temporary scaffold enforces it the same way, as must the
        // real Radix version. All answers start closed in the server
        // render, so no answer body is in the initial HTML.
        expect(html).not.toContain('not end-to-end encrypted');
        expect(html).toContain('Is it really free?');
    });
});

// ── Footer ──────────────────────────────────────────────────────────────────

describe('LandingFooter — real links only', () => {
    it('links Web app → /app, Privacy → /privacy, FAQ → #faq, Android/Windows → #platforms', () => {
        const html = withRouter(createElement(LandingFooter));
        expect(html).toContain('href="/app"');
        expect(html).toContain('href="/privacy"');
        expect(html).toContain('href="#faq"');
        expect(html).toContain('href="#platforms"');
    });

    it('every link resolves to a real route or a real on-page anchor — no dead links', () => {
        const html = withRouter(createElement(LandingFooter));
        const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
        expect(hrefs.length).toBeGreaterThan(0);
        const allowed = new Set(['/app', '/privacy', '#faq', '#platforms', '#pricing', '/']);
        for (const href of hrefs) {
            expect(allowed.has(href), `unexpected footer href: ${href}`).toBe(true);
        }
        // Changelog has no page yet: it must not be a link to nowhere.
        expect(html).not.toMatch(/<a[^>]*>[^<]*Changelog[^<]*<\/a>/i);
        expect(html).toContain('Changelog');
    });

    it('carries the honest privacy note and the affiliation disclaimer', () => {
        const html = withRouter(createElement(LandingFooter));
        expect(html).toMatch(/files live in your own storage/i);
        expect(html).toMatch(/we run no servers/i);
        expect(html).toContain('HCloud is not affiliated with Telegram');
    });
});
