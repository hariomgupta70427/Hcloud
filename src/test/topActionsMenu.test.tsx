import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { TopActionsMenu } from '@/components/TopActionsMenu';
import { ThemeProvider } from '@/components/ThemeProvider';

// jsdom + React 18: act() needs the environment flag, else it warns and
// state updates are not flushed synchronously.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(
            createElement(ThemeProvider, {
                defaultTheme: 'dark',
                storageKey: 'hcloud-theme-test',
                children: ui,
            })
        );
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

/**
 * The mobile header overflow menu (v1.2.2, issue 5).
 *
 * The phone top bar held seven controls (breadcrumb, search, view toggle,
 * Search ⌘K, Density, Settings, theme, avatar) in ~390px — the search
 * squeezed to "Se…". On a phone the bar is now one row (search + avatar +
 * this menu), and everything else lives here: view, Search all files,
 * density, Settings, theme. One menu, real actions, no dead entries.
 */
describe('TopActionsMenu', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('opens on tap and offers view, search, density, settings and theme', () => {
        const { container, unmount } = mount(
            createElement(TopActionsMenu, {
                viewMode: 'list',
                onViewMode: () => {},
                onSearchAll: () => {},
                density: 'comfortable',
                onDensity: () => {},
                onSettings: () => {},
            })
        );
        try {
            const button = container.querySelector('button[aria-label="More options"]') as HTMLButtonElement;
            expect(button).not.toBeNull();
            expect(container.querySelector('[role="menu"]')).toBeNull();
            click(button);
            const menu = container.querySelector('[role="menu"]') as HTMLElement;
            expect(menu).not.toBeNull();
            expect(menu.textContent).toContain('List view');
            expect(menu.textContent).toContain('Grid view');
            expect(menu.textContent).toContain('Search all files');
            expect(menu.textContent).toContain('Density');
            expect(menu.textContent).toContain('Settings');
            expect(menu.textContent).toContain('Switch to light theme');
        } finally {
            unmount();
        }
    });

    it('marks the current view and density, and calls back on each choice', () => {
        const onViewMode = vi.fn();
        const onSearchAll = vi.fn();
        const onDensity = vi.fn();
        const onSettings = vi.fn();
        const { container, unmount } = mount(
            createElement(TopActionsMenu, {
                viewMode: 'grid',
                onViewMode,
                onSearchAll,
                density: 'compact',
                onDensity,
                onSettings,
            })
        );
        try {
            click(container.querySelector('button[aria-label="More options"]') as HTMLButtonElement);
            const grid = [...container.querySelectorAll('[role="menuitem"]')].find((b) =>
                b.textContent?.includes('Grid view')
            ) as HTMLButtonElement;
            expect(grid.getAttribute('aria-pressed')).toBe('true');
            const list = [...container.querySelectorAll('[role="menuitem"]')].find((b) =>
                b.textContent?.includes('List view')
            ) as HTMLButtonElement;
            expect(list.getAttribute('aria-pressed')).toBe('false');
            click(list);
            expect(onViewMode).toHaveBeenCalledWith('list');
            expect(container.querySelector('[role="menu"]')).toBeNull();
            click(container.querySelector('button[aria-label="More options"]') as HTMLButtonElement);
            const search = [...container.querySelectorAll('[role="menuitem"]')].find((b) =>
                b.textContent?.includes('Search all files')
            ) as HTMLButtonElement;
            click(search);
            expect(onSearchAll).toHaveBeenCalledTimes(1);
            click(container.querySelector('button[aria-label="More options"]') as HTMLButtonElement);
            const density = [...container.querySelectorAll('[role="menuitem"]')].find((b) =>
                b.textContent?.includes('Density')
            ) as HTMLButtonElement;
            expect(density.textContent).toContain('Compact');
            click(density);
            expect(onDensity).toHaveBeenCalledTimes(1);
            click(container.querySelector('button[aria-label="More options"]') as HTMLButtonElement);
            const settings = [...container.querySelectorAll('[role="menuitem"]')].find((b) =>
                b.textContent?.includes('Settings')
            ) as HTMLButtonElement;
            click(settings);
            expect(onSettings).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
        }
    });

    it('closes on Escape and on a tap outside the menu', () => {
        const { container, unmount } = mount(
            createElement(TopActionsMenu, {
                viewMode: 'list',
                onViewMode: () => {},
                onSearchAll: () => {},
                density: 'comfortable',
                onDensity: () => {},
                onSettings: () => {},
            })
        );
        try {
            click(container.querySelector('button[aria-label="More options"]') as HTMLButtonElement);
            expect(container.querySelector('[role="menu"]')).not.toBeNull();
            act(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            });
            expect(container.querySelector('[role="menu"]')).toBeNull();
            click(container.querySelector('button[aria-label="More options"]') as HTMLButtonElement);
            expect(container.querySelector('[role="menu"]')).not.toBeNull();
            act(() => {
                document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            });
            expect(container.querySelector('[role="menu"]')).toBeNull();
        } finally {
            unmount();
        }
    });
});
