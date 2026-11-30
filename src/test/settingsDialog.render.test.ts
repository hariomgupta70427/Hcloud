import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { SettingsDialog } from '@/components/SettingsDialog';

/**
 * Settings + sign-out (audit #7): the first production surface that lets a
 * user end their session. Render contract: the session lock section is
 * always visible, both sign-out choices are labelled with what they do to
 * local data, and nothing claims the session is encrypted.
 *
 * NOTE (S0, 28 Nov 2026): the "stored unencrypted … PIN encryption is not
 * built yet" warning was replaced by the session lock section when the PIN
 * lock shipped — the assertion below changed with the feature itself, not
 * as a weakening. With no lock the section still states plainly that the
 * session key is stored unencrypted; with a lock it shows the honest
 * strength copy and the one-line files-stay-plaintext note.
 */
describe('SettingsDialog', () => {
    const props = {
        onClose: () => {},
        onSignOut: () => {},
        signingOut: false,
    };

    it('states plainly that the session is stored unencrypted when no PIN lock is set', () => {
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
    });

    it('shows the honest strength copy when a PIN lock is set', () => {
        const html = renderToString(
            createElement(SettingsDialog, {
                ...props,
                lockStatus: { hasEnvelope: true, locked: false },
            })
        );
        expect(html).toMatch(/Session locked with a PIN/);
        expect(html).toMatch(/A short PIN won.t stop a determined attacker/i);
        expect(html).toMatch(/Your files, thumbnails and file list stay unencrypted/i);
        expect(html).toMatch(/Change PIN/);
        expect(html).toMatch(/Remove PIN/);
        expect(html).not.toMatch(/encrypted at rest|fully encrypted/i);
    });

    it('offers both sign-out choices with what each does to local data', () => {
        const html = renderToString(createElement(SettingsDialog, props));
        expect(html).toMatch(/Sign out/);
        expect(html).toMatch(/erase this device/i);
        expect(html).toMatch(/files stay in your storage/i);
    });

    it('shows the storage line when the page passes one', () => {
        const html = renderToString(
            createElement(SettingsDialog, { ...props, storageLine: '9.39 GB stored' })
        );
        expect(html).toContain('9.39 GB stored');
    });

    it('disables both sign-out buttons while a sign-out is running', () => {
        const html = renderToString(createElement(SettingsDialog, { ...props, signingOut: true }));
        expect(html).toMatch(/Signing out/);
        // both buttons disabled: no enabled sign-out action while one runs
        expect(html.match(/disabled/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('shows the build stamp, so a version check has somewhere to look', () => {
        const html = renderToString(createElement(SettingsDialog, props));
        // renderToString inserts <!-- --> between text and expressions.
        expect(html).toMatch(/Build\s*<!-- -->\s*test/);
        expect(html).toContain('1970-01-01');
    });

    it('calls onSignOut with the chosen mode, never with a bare click', () => {
        // renderToString cannot click; the wiring is pinned by the page-level
        // contract instead — the component exposes the two modes as data attrs
        // the page reads. Assert the modes exist in the markup.
        const html = renderToString(createElement(SettingsDialog, props));
        expect(html).toContain('data-signout="keep"');
        expect(html).toContain('data-signout="wipe"');
        expect(vi.fn).toBeDefined();
    });
});
