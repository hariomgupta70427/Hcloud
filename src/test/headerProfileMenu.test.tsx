import { describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HeaderProfileMenu } from '@/components/HeaderProfileMenu';

// jsdom + React 18: act() needs the environment flag, else it warns and
// state updates are not flushed synchronously.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function mousedown(target: Element): void {
    act(() => {
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
}

function keydown(target: Element, key: string): void {
    act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
}

async function flush(): Promise<void> {
    await act(async () => {
        await Promise.resolve();
    });
}

const profile = {
    displayName: 'Hariom Gupta',
    username: 'hariomgupta70427',
    photoUrl: null as string | null,
};

function menuProps(over: Partial<Parameters<typeof HeaderProfileMenu>[0]> = {}) {
    return {
        onAccount: vi.fn(),
        onSettings: vi.fn(),
        onSignOut: vi.fn(),
        loadProfile: async () => profile,
        ...over,
    };
}

describe('HeaderProfileMenu (Track B, round 3, item 2)', () => {
    it('shows the real name and initials once the profile loads — never an invented email', async () => {
        const props = menuProps();
        const { container, unmount } = mount(createElement(HeaderProfileMenu, props));
        await flush();
        const button = container.querySelector('button[aria-haspopup="menu"]');
        expect(button).not.toBeNull();
        expect(button!.textContent).toContain('HG');
        click(button!);
        expect(container.textContent).toContain('Hariom Gupta');
        expect(container.textContent).toContain('@hariomgupta70427');
        expect(container.textContent).not.toContain('@gmail');
        expect(container.textContent).not.toContain('Email');
        unmount();
    });

    it('renders the Telegram photo when one is available', async () => {
        const props = menuProps({
            loadProfile: async () => ({ ...profile, photoUrl: 'blob:fake-photo' }),
        });
        const { container, unmount } = mount(createElement(HeaderProfileMenu, props));
        await flush();
        const img = container.querySelector('button[aria-haspopup="menu"] img');
        expect(img).not.toBeNull();
        expect(img!.getAttribute('src')).toBe('blob:fake-photo');
        unmount();
    });

    it('falls back to the brand letter when the profile cannot be read', async () => {
        const props = menuProps({ loadProfile: async () => null });
        const { container, unmount } = mount(createElement(HeaderProfileMenu, props));
        await flush();
        const button = container.querySelector('button[aria-haspopup="menu"]');
        expect(button!.textContent).toContain('H');
        unmount();
    });

    it('Account opens the Account view and closes the menu; Settings and Sign out do the same for their actions', async () => {
        const props = menuProps();
        const { container, unmount } = mount(createElement(HeaderProfileMenu, props));
        await flush();
        const button = container.querySelector('button[aria-haspopup="menu"]')!;
        click(button);
        const account = [...container.querySelectorAll('[role="menuitem"]')].find((el) =>
            el.textContent?.includes('Account')
        )!;
        click(account);
        expect(props.onAccount).toHaveBeenCalledTimes(1);
        expect(container.querySelector('[role="menu"]')).toBeNull();

        click(button);
        const settings = [...container.querySelectorAll('[role="menuitem"]')].find((el) =>
            el.textContent?.includes('Settings')
        )!;
        click(settings);
        expect(props.onSettings).toHaveBeenCalledTimes(1);
        expect(container.querySelector('[role="menu"]')).toBeNull();

        click(button);
        const signOut = [...container.querySelectorAll('[role="menuitem"]')].find((el) =>
            el.textContent?.includes('Sign out')
        )!;
        click(signOut);
        expect(props.onSignOut).toHaveBeenCalledTimes(1);
        expect(container.querySelector('[role="menu"]')).toBeNull();
        unmount();
    });

    it('closes on Escape and on an outside click — and only has real actions, no dead entries', async () => {
        const props = menuProps();
        const { container, unmount } = mount(createElement(HeaderProfileMenu, props));
        await flush();
        const button = container.querySelector('button[aria-haspopup="menu"]')!;
        click(button);
        expect(container.querySelector('[role="menu"]')).not.toBeNull();
        // Exactly three entries, each wired to a callback — nothing decorative.
        expect(container.querySelectorAll('[role="menuitem"]').length).toBe(3);

        keydown(button, 'Escape');
        expect(container.querySelector('[role="menu"]')).toBeNull();

        click(button);
        expect(container.querySelector('[role="menu"]')).not.toBeNull();
        mousedown(document.body);
        expect(container.querySelector('[role="menu"]')).toBeNull();
        unmount();
    });

    it('the menu button reports its open state for assistive tech', async () => {
        const props = menuProps();
        const { container, unmount } = mount(createElement(HeaderProfileMenu, props));
        await flush();
        const button = container.querySelector('button[aria-haspopup="menu"]')!;
        expect(button.getAttribute('aria-expanded')).toBe('false');
        click(button);
        expect(button.getAttribute('aria-expanded')).toBe('true');
        unmount();
    });
});
