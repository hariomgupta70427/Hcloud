import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SeamStatus, SeamStatusView } from '@/components/SeamStatus';
import type { SeamStatus as SeamStatusState } from '@/lib/seamProbe';

// jsdom + React 18: act() needs the environment flag, else it warns and
// state updates are not flushed synchronously.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAURI_KEY = '__TAURI_INTERNALS__';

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

function click(target: Element): void {
    act(() => {
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
}

afterEach(() => {
    delete (globalThis as Record<string, unknown>)[TAURI_KEY];
});

const okStatus: SeamStatusState = {
    state: 'ok',
    base: 'workaround',
    detail: 'Range seam answered (HTTP 401) via https://hcloud-range.localhost',
    reason: null,
    checkedAt: Date.now(),
};

const failedStatus: SeamStatusState = {
    state: 'failed',
    base: 'workaround',
    detail: 'Range seam produced no response — using bridge fallback',
    reason: 'TypeError: Failed to fetch',
    checkedAt: Date.now(),
};

describe('SeamStatusView — the seam state, stated honestly', () => {
    it('says OK when the seam answered', () => {
        const { container, unmount } = mount(
            createElement(SeamStatusView, { status: okStatus, onRecheck: () => {} })
        );
        try {
            expect(container.textContent).toMatch(/Range seam: OK/i);
            expect(container.textContent).not.toMatch(/bridge fallback/i);
        } finally {
            unmount();
        }
    });

    it('names the fallback and the real reason when the seam failed', () => {
        const { container, unmount } = mount(
            createElement(SeamStatusView, { status: failedStatus, onRecheck: () => {} })
        );
        try {
            expect(container.textContent).toMatch(/Range seam failed/i);
            expect(container.textContent).toMatch(/bridge fallback/i);
            expect(container.textContent).toMatch(/Failed to fetch/);
        } finally {
            unmount();
        }
    });

    it('the Re-check button re-probes instead of showing the same dead error', () => {
        const onRecheck = vi.fn();
        const { container, unmount } = mount(
            createElement(SeamStatusView, { status: failedStatus, onRecheck })
        );
        try {
            const button = container.querySelector('button');
            expect(button).not.toBeNull();
            click(button as Element);
            expect(onRecheck).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }
    });

    it('says it is checking while the probe is in flight', () => {
        const { container, unmount } = mount(
            createElement(SeamStatusView, {
                status: { ...okStatus, state: 'probing', detail: 'Checking the Range seam…', reason: null },
                onRecheck: () => {},
            })
        );
        try {
            expect(container.textContent).toMatch(/checking/i);
        } finally {
            unmount();
        }
    });
});

describe('SeamStatus — the standalone container', () => {
    it('renders nothing outside the desktop shell', () => {
        const { container, unmount } = mount(createElement(SeamStatus));
        try {
            expect(container.textContent).toBe('');
        } finally {
            unmount();
        }
    });
});
