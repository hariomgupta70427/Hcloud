import { describe, expect, it } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SignInPage from '@/pages/SignInPage';

/**
 * Phase 1 polish — the /app footer build stamp.
 *
 * The browser check on the deployed landing page reported the sign-in
 * footer reading "buildunknown" (no space). That did NOT reproduce: the
 * footer text is on one JSX line, the deployed bundle renders it as
 * children ["build ", "unknown", " · built ", "<iso>"], and this test
 * renders "build test · built …" with the space. The report's own
 * sign-in notes quoted the same line WITH the space, so the nit was a
 * misread (like the earlier "body is all monospace" misread). No code
 * change is warranted; this test pins the correct rendering so a real
 * regression — e.g. someone splitting the line, which JSX WOULD eat —
 * fails loudly.
 *
 * In vitest __BUILD_SHA__ is 'test' (vitest.config.ts); live it is
 * 'unknown' (the extracted tree has no .git, so vite.config's
 * git rev-parse fallback applies) — either way the word and the id are
 * separate tokens with a space between them.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The sign-in page starts a QR login on mount, which dynamic-imports the
// MTProto stack. The footer is what this suite asserts, so the stack is
// stubbed out: the import fails fast and the page shows its error state.
vi.mock('@/lib/mtprotoPort', () => ({
    getMtprotoClient: () => {
        throw new Error('mtproto unavailable in tests');
    },
}));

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

describe('sign-in footer build stamp', () => {
    it('puts a space between "build" and the build id', async () => {
        const { container, unmount } = mount(
            createElement(SignInPage, { onSignedIn: () => {}, supported: true }),
        );
        // Let the failed QR start settle so no setState fires after unmount.
        await act(async () => {});
        const foot = container.querySelector('.hc-auth-foot');
        expect(foot, 'the sign-in page must render its build footer').not.toBeNull();
        const text = foot!.textContent ?? '';
        expect(text).toContain('build test');
        expect(text).not.toContain('buildtest');
        expect(text).toMatch(/built \d{4}-\d{2}-\d{2}T/);
        unmount();
    });
});
