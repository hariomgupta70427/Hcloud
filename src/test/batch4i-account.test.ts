import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { IndexTotals, TelegramIndexStatus } from '@/index/index';
import { maskPhone, profileFromUser } from '@/pages/accountView';
import { AccountPage, AccountView, type ProfileState } from '@/pages/AccountPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Batch 4I Track A — items 3, 5, 10, 11 on the Account page.
 *
 * The live audit (deployment e3cda60f, fresh signed-in session):
 *
 *   • Account showed "0 files · 0 B stored" and "nothing in Trash" while
 *     Home showed 13.2 GB / 15 files / Trash (1) — the page rendered
 *     all-zero stats as fact while the channel sync was still running.
 *   • The profile sat on "Loading your Telegram profile…" for a long time
 *     while signed in as Hariom, and showed "Anonymous / No username set";
 *     the phone number was shown in full, in plain text.
 *   • Storage read "13.2 GB · 100%" and "7.80 KB · 0%" — percentages of
 *     nothing, because there is no quota.
 *   • Status read "Local only — the channel is not reachable this session"
 *     while everything worked, and the "Syncing…" button stayed disabled.
 *
 * The rules: never render all-zero stats while the numbers are still
 * unconfirmed; show the real profile as soon as it is known (cached
 * from the last visit, then refreshed live); mask the phone; no fake
 * percentages; "not reachable" only when the channel genuinely is not.
 */

function totals(over: Partial<IndexTotals> = {}): IndexTotals {
    return {
        files: 15,
        folders: 2,
        bytes: 14_173_392_077, // renders as "13.2 GB" through fmtBytes
        trashedBytes: 7800,
        uploading: 0,
        trashedFiles: 1,
        trashedFolders: 0,
        ...over,
    };
}

function status(over: Partial<TelegramIndexStatus> = {}): TelegramIndexStatus {
    return {
        connected: true,
        syncing: false,
        pending: 0,
        route: 'oplog',
        unverifiable: 0,
        error: null,
        snapshotPresent: true,
        lastSyncAt: '2026-11-27T10:00:00.000Z',
        arrivedFromChannel: 0,
        lines: [],
        ...over,
    };
}

function mountView(
    props: Partial<React.ComponentProps<typeof AccountView>> & { profile: ProfileState }
): { container: HTMLDivElement; cleanup: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(
            createElement(AccountView, {
                sync: status(),
                syncing: false,
                onSyncNow: () => {},
                autoSync: true,
                onAutoSyncChange: () => {},
                totals: totals(),
                ...props,
            })
        );
    });
    return {
        container,
        cleanup: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

describe('maskPhone', () => {
    it('shows only the last four digits', () => {
        expect(maskPhone('+919876543210')).toBe('+••••••••3210');
        expect(maskPhone('9876543210')).toBe('••••••3210');
    });

    it('passes null through and never invents digits', () => {
        expect(maskPhone(null)).toBeNull();
        expect(maskPhone('')).toBe('');
    });
});

describe('profileFromUser never renders a nameless profile as "Anonymous"', () => {
    it('falls back to the username when there is no display name', () => {
        const p = profileFromUser({
            id: 7,
            displayName: '   ',
            username: 'hariomgupta70427',
            phoneNumber: null,
            isPremium: false,
            isVerified: false,
        });
        expect(p.displayName).toBe('@hariomgupta70427');
    });

    it('falls back to a plain "HCloud user" when there is neither name nor username', () => {
        const p = profileFromUser({
            id: 7,
            displayName: '',
            username: null,
            phoneNumber: null,
            isPremium: false,
            isVerified: false,
        });
        expect(p.displayName).toBe('HCloud user');
    });
});

describe('Account storage never shows a fake percentage', () => {
    it('shows stored bytes with no percent sign anywhere in the storage card', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
        });
        try {
            const card = container.querySelector('.hc-account-storage')!;
            expect(card.textContent).toContain('13.2 GB');
            expect(card.textContent).not.toContain('%');
            expect(card.textContent).toContain('No storage limit');
        } finally {
            cleanup();
        }
    });

    it('names the trashed count, so a 0 B trashed folder is not "nothing in Trash"', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            totals: totals({ trashedBytes: 0, trashedFiles: 0, trashedFolders: 1 }),
        });
        try {
            const card = container.querySelector('.hc-account-storage')!;
            expect(card.textContent).toContain('1 item in Trash');
            expect(card.textContent).not.toContain('nothing in Trash');
        } finally {
            cleanup();
        }
    });

    it('says "nothing in Trash" only when the trash really is empty', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            totals: totals({ trashedBytes: 0, trashedFiles: 0, trashedFolders: 0 }),
        });
        try {
            expect(container.querySelector('.hc-account-storage')!.textContent).toContain('nothing in Trash');
        } finally {
            cleanup();
        }
    });
});

describe('Account never renders all-zero stats while the sync is still running', () => {
    const zero = totals({ files: 0, folders: 0, bytes: 0, trashedBytes: 0, trashedFiles: 0, trashedFolders: 0 });

    it('shows a loading state for zero totals while the channel sync is in flight', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            totals: zero,
            sync: status({ connected: false, syncing: true, lastSyncAt: null }),
        });
        try {
            const card = container.querySelector('.hc-account-storage')!;
            expect(card.textContent).toContain('still loading');
            expect(card.textContent).not.toContain('0 files');
            expect(card.textContent).not.toContain('0 B');
        } finally {
            cleanup();
        }
    });

    it('shows the honest zeros once the sync has settled on a genuinely empty drive', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            totals: zero,
            sync: status({ connected: true, syncing: false }),
        });
        try {
            const card = container.querySelector('.hc-account-storage')!;
            expect(card.textContent).toContain('0 files');
        } finally {
            cleanup();
        }
    });
});

describe('Account sync status only claims "not reachable" when it is true', () => {
    it('says syncing — not "Local only" — while the background reconcile is running', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            sync: status({ connected: false, syncing: true, lastSyncAt: null }),
        });
        try {
            const card = container.querySelector('.hc-account-sync')!;
            expect(card.textContent).toMatch(/Syncing/);
            expect(card.textContent).not.toContain('not reachable');
        } finally {
            cleanup();
        }
    });

    it('says local-only once the reconcile has finished without reaching the channel', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            sync: status({ connected: false, syncing: false, error: 'connection refused', lastSyncAt: null }),
        });
        try {
            expect(container.querySelector('.hc-account-sync')!.textContent).toContain('Local only');
        } finally {
            cleanup();
        }
    });

    it('lets the user retry Sync now from local-only instead of a dead disabled button', () => {
        const { container, cleanup } = mountView({
            profile: { kind: 'loading' },
            sync: status({ connected: false, syncing: false, error: 'connection refused', lastSyncAt: null }),
            syncing: false,
        });
        try {
            const button = [...container.querySelectorAll('button')].find((b) =>
                b.textContent?.includes('Sync now')
            )!;
            expect(button.disabled).toBe(false);
        } finally {
            cleanup();
        }
    });
});

describe('the profile masks the phone number', () => {
    it('never renders the full phone number in plain text', () => {
        const { container, cleanup } = mountView({
            profile: {
                kind: 'ready',
                profile: {
                    id: 123,
                    displayName: 'Hariom Gupta',
                    username: 'hariomgupta70427',
                    phone: '+919876543210',
                    isPremium: false,
                    isVerified: false,
                    photoUrl: null,
                },
            },
        });
        try {
            expect(container.textContent).toContain('3210');
            expect(container.textContent).not.toContain('9876543210');
        } finally {
            cleanup();
        }
    });
});

// ── The cached profile: AccountPage renders last visit's profile at once ──

const getMtprotoClientMock = vi.fn();
vi.mock('@/lib/mtprotoPort', () => ({
    getMtprotoClient: (...args: unknown[]) => getMtprotoClientMock(...args),
}));

const PROFILE_CACHE_KEY = 'hcloud-account-profile-v1';

describe('AccountPage shows the cached profile immediately, then refreshes it live', () => {
    beforeEach(() => {
        window.localStorage.clear();
        getMtprotoClientMock.mockReset();
    });

    afterEach(() => {
        window.localStorage.clear();
    });

    it('renders the cached profile before getMe returns, then the live one', async () => {
        window.localStorage.setItem(
            PROFILE_CACHE_KEY,
            JSON.stringify({
                id: 123,
                displayName: 'Hariom Gupta',
                username: 'hariomgupta70427',
                phone: '+••••••••3210',
                isPremium: false,
                isVerified: false,
                photoUrl: null,
            })
        );
        let resolveClient!: (value: unknown) => void;
        getMtprotoClientMock.mockImplementation(
            () => new Promise((resolve) => (resolveClient = resolve))
        );

        const container = document.createElement('div');
        document.body.appendChild(container);
        const root: Root = createRoot(container);
        act(() => {
            root.render(
                createElement(AccountPage, {
                    sync: status(),
                    syncing: false,
                    onSyncNow: () => {},
                    autoSync: true,
                    onAutoSyncChange: () => {},
                    totals: totals(),
                })
            );
        });
        try {
            // The cached profile is there on the first paint — no long
            // "Loading your Telegram profile…" while signed in.
            expect(container.textContent).toContain('Hariom Gupta');
            expect(container.textContent).not.toContain('Loading your profile');

            // Let the effect's dynamic import reach getMtprotoClient.
            const importStarted = Date.now();
            while (getMtprotoClientMock.mock.calls.length === 0 && Date.now() - importStarted < 5000) {
                await act(async () => {
                    await new Promise((r) => setTimeout(r, 25));
                });
            }
            expect(getMtprotoClientMock).toHaveBeenCalled();

            // The live fetch lands later and replaces it.
            await act(async () => {
                resolveClient({
                    tg: {
                        getMe: async () => ({
                            id: 123,
                            displayName: 'Hariom Live',
                            username: 'hariomgupta70427',
                            phoneNumber: '+919876543210',
                            isPremium: false,
                            isVerified: false,
                        }),
                        getProfilePhotos: async () => [],
                    },
                });
                await new Promise((r) => setTimeout(r, 0));
            });
            expect(container.textContent).toContain('Hariom Live');
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });
});
