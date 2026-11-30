import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { SettingsDialog, formatBuildTime } from '@/components/SettingsDialog';

/**
 * Batch 4I Track C item 12 — Settings is almost empty and its build line
 * reads like debug text ("Build unknown · built 2026-11-28T04:31:13.112Z").
 * The dialog must surface the preferences that already exist (density,
 * theme, auto-sync), say plainly what has no setting, and show the build
 * date in a readable form (full ISO kept in the title for version checks).
 *
 * NOTE (S0, 28 Nov 2026): the last test below changed with the PIN lock
 * shipping — the "stored unencrypted … PIN encryption is not built yet"
 * warning became the session lock section, so the assertion now passes a
 * controlled no-lock status and checks the new copy. The no-lock state
 * still states plainly that the session key is stored unencrypted.
 */
describe('formatBuildTime', () => {
    it('renders a readable UTC date, never a raw ISO stamp', () => {
        expect(formatBuildTime('2026-11-28T04:31:13.112Z')).toBe('28 Nov 2026, 04:31 UTC');
        expect(formatBuildTime('1970-01-01T00:00:00.000Z')).toBe('1 Jan 1970, 00:00 UTC');
    });

    it('returns an unparseable stamp unchanged instead of inventing a date', () => {
        expect(formatBuildTime('not-a-date')).toBe('not-a-date');
        expect(formatBuildTime('')).toBe('');
    });
});

describe('SettingsDialog preferences (Batch 4I item 12)', () => {
    const props = {
        onClose: () => {},
        onSignOut: () => {},
        signingOut: false,
    };

    beforeEach(() => {
        window.localStorage.clear();
    });
    afterEach(() => {
        window.localStorage.clear();
    });

    it('shows the build date readably, with the raw ISO only in the title', () => {
        const html = renderToString(createElement(SettingsDialog, props));
        // Test env build time is the epoch; the visible line must be human.
        expect(html).toContain('1 Jan 1970, 00:00 UTC');
        expect(html).not.toContain('>1970-01-01T00:00:00.000Z<');
        expect(html).toContain('title="Built 1970-01-01T00:00:00.000Z');
    });

    it('offers the real preferences: appearance, row density and auto-sync', () => {
        const html = renderToString(createElement(SettingsDialog, props));
        expect(html).toMatch(/Preferences/);
        expect(html).toMatch(/Appearance/);
        expect(html).toMatch(/System/);
        expect(html).toMatch(/Row density/);
        expect(html).toMatch(/Comfortable/);
        expect(html).toMatch(/Compact/);
        expect(html).toMatch(/Auto-sync/);
        expect(html).toContain('role="switch"');
    });

    it('reflects a controlled density value', () => {
        const html = renderToString(
            createElement(SettingsDialog, { ...props, density: 'compact' as const, onDensityChange: () => {} })
        );
        // The Compact button is the pressed one; Comfortable is not.
        expect(html).toMatch(/aria-pressed="true"[^>]*>\s*Compact/);
        expect(html).toMatch(/aria-pressed="false"[^>]*>\s*Comfortable/);
    });

    it('reads the stored density when uncontrolled', () => {
        window.localStorage.setItem('hcloud-density-v1', 'compact');
        const html = renderToString(createElement(SettingsDialog, props));
        expect(html).toContain('Compact');
        // The compact choice is the pressed one.
        expect(html).toMatch(/aria-pressed="true"[^>]*>\s*Compact/);
    });

    it('reads the stored auto-sync value when uncontrolled (off means off)', () => {
        window.localStorage.setItem('hcloud:auto-sync-v1', 'off');
        const html = renderToString(createElement(SettingsDialog, props));
        expect(html).toMatch(/aria-checked="false"/);
    });

    it('says plainly what has no setting instead of pretending everything is configurable', () => {
        const html = renderToString(createElement(SettingsDialog, props));
        expect(html).toMatch(/no settings yet/i);
        expect(html).toMatch(/share a file from its Details pane or the viewer/i);
    });

    it('still states the unencrypted session honestly and keeps both sign-out choices', () => {
        const html = renderToString(
            createElement(SettingsDialog, {
                ...props,
                lockStatus: { hasEnvelope: false, locked: false },
            })
        );
        expect(html).toMatch(/stored unencrypted on this device/i);
        expect(html).toMatch(/Lock session with a PIN/);
        expect(html).toMatch(/Your files, thumbnails and file list stay unencrypted/i);
        expect(html).not.toMatch(/encrypted at rest|fully encrypted/i);
        expect(html).toContain('data-signout="keep"');
        expect(html).toContain('data-signout="wipe"');
    });
});
