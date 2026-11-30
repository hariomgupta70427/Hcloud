import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { accountInitials, profileFromUser } from '@/pages/accountView';
import { AccountView } from '@/pages/AccountPage';
import { TrashList } from '@/components/TrashList';
import type { IndexEntry, IndexTotals, TelegramIndexStatus } from '@/index/index';

/**
 * Track C — shell (feedback round 27 Nov 2026): upload entry points,
 * collapsible sidebar, Account page, Trash fix (items 4, 5, 8, 9).
 *
 * The shell assertions are source-level on purpose, following uiShell.test.ts:
 * FilesPage is a 3,800-line page behind a Telegram session, so the wiring
 * (which button calls which trigger, which view renders which section) is
 * pinned by reading the source, while the new extracted pieces (AccountView,
 * TrashList, accountView helpers) are rendered / unit-tested directly.
 */

const FILES = 'src/pages/FilesPage.tsx';
const CSS = 'src/index.css';
const files = () => readFileSync(FILES, 'utf8');
const css = () => readFileSync(CSS, 'utf8');

function trashEntry(over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry {
    return {
        parentId: null,
        kind: 'file',
        size: 245760,
        mimeType: 'application/pdf',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        trashedAt: '2026-11-25T10:00:00.000Z',
        status: 'complete',
        durableBytes: 245760,
        contentRoot: 'b'.repeat(64),
        manifest: null,
        ...over,
    };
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
    trashedBytes: 245760,
    uploading: 0,
};

describe('Track C (4) — upload entry points share one flow', () => {
    it('the sidebar has a solid-ink Upload button that opens the same file picker', () => {
        const src = files();
        const aside = src.slice(src.indexOf('className="hc-sidebar"'), src.indexOf('</aside>'));
        expect(aside).toContain('hc-upload-btn');
        expect(aside).toMatch(/hc-upload-btn[\s\S]{0,200}?pickRef\.current\?\.\s*click\(\)/);
    });

    it('the Home dashboard shows the same Upload button in the page head', () => {
        const src = files();
        const head = src.slice(src.indexOf('className="hc-page-head"'), src.indexOf('className="hc-inline-panel"'));
        expect(head).toContain('hc-upload-btn');
        expect(head).toMatch(/navView === 'files' \|\| navView === 'home'/);
    });

    it('every upload entry point triggers the one picker, never a second flow', () => {
        const src = files();
        // Sidebar + page head + empty state + FAB sheet call the hidden
        // input directly; the fifth is the shared triggerUpload the
        // first-run onboarding card uses for its Upload CTA and its share
        // fallback. All five land on the same picker; none of them invents
        // its own upload path.
        expect(src.match(/pickRef\.current\?\.\s*click\(\)/g)?.length ?? 0).toBe(5);
        expect(src).not.toMatch(/hc-upload-btn[^>]*onClick=\{\(\) => \{[^}]*planUpload/);
    });
});

describe('Track C (8) — collapsible sidebar', () => {
    it('the collapsed choice is remembered in localStorage like density/starred', () => {
        const src = files();
        expect(src).toContain("const SIDEBAR_COLLAPSED_STORAGE_KEY = 'hcloud:sidebar-collapsed-v1';");
        expect(src).toMatch(/localStorage\.getItem\(SIDEBAR_COLLAPSED_STORAGE_KEY\)/);
        expect(src).toMatch(/localStorage\.setItem\(\s*SIDEBAR_COLLAPSED_STORAGE_KEY,/);
    });

    it('a toggle in the sidebar flips an is-collapsed class on the app shell', () => {
        const src = files();
        expect(src).toMatch(/aria-label=\{sidebarCollapsed \? 'Expand sidebar' : 'Collapse sidebar'\}/);
        expect(src).toMatch(/hc-app\$\{detailsEntry \? ' has-details' : ''\}\$\{sidebarCollapsed \? ' is-collapsed' : ''\}/);
        expect(src).toContain('setSidebarCollapsed');
    });

    it('the collapsed shell is a 68 px icon rail at desktop widths, labels hidden', () => {
        const rule = css();
        expect(rule).toMatch(/\.hc-app\.is-collapsed\s*\{[^}]*grid-template-columns:\s*68px\s+minmax\(0,\s*1fr\)/);
        expect(rule).toMatch(/\.hc-app\.is-collapsed \.hc-nav-btn span/);
        expect(rule).toMatch(/\.hc-app\.is-collapsed \.hc-storage/);
        expect(rule).toMatch(/\.hc-app\.is-collapsed \.hc-toasts\s*\{[^}]*left:\s*calc\(68px/);
    });

    it('the collapse toggle is not offered where the sidebar is already a rail or hidden', () => {
        const rule = css();
        expect(rule).toMatch(/@media \(max-width: 1100px\) \{[^}]*\.hc-sidebar-collapse\s*\{\s*display:\s*none;/);
    });
});

describe('Track C (5) — Account page', () => {
    it('Account is a navView like home/starred/shared, reachable from the sidebar', () => {
        const src = files();
        expect(src).toMatch(/type NavView = 'home' \| 'starred' \| 'shared' \| 'files' \| 'account';/);
        const aside = src.slice(src.indexOf('className="hc-sidebar"'), src.indexOf('</aside>'));
        expect(aside).toMatch(/setNavView\('account'\)/);
        expect(src).toContain('<AccountPage');
        expect(src).toMatch(/navView === 'account' && !showTrash && \(/);
    });

    it('the dashboard no longer carries the sync line — it lives on Account', () => {
        expect(files()).not.toContain('hc-status-line');
        const account = readFileSync('src/pages/AccountPage.tsx', 'utf8');
        expect(account).toMatch(/syncLine\(/);
    });

    it('profileFromUser keeps only what Telegram actually knows — never an email', () => {
        const profile = profileFromUser({
            id: 123,
            displayName: 'Hariom Gupta',
            username: 'hariomgupta70427',
            phoneNumber: '+919999999999',
            isPremium: true,
            isVerified: false,
        });
        expect(profile).toEqual({
            id: 123,
            displayName: 'Hariom Gupta',
            username: 'hariomgupta70427',
            phone: '+919999999999',
            isPremium: true,
            isVerified: false,
        });
        expect(Object.keys(profile)).not.toContain('email');
        expect(accountInitials('Hariom Gupta')).toBe('HG');
        expect(accountInitials('Hariom')).toBe('H');
    });

    it('AccountView renders the real profile, sync controls and storage — and no email field', () => {
        const html = renderToString(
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
        expect(html).toContain('Hariom Gupta');
        expect(html).toContain('@hariomgupta70427');
        // Batch 4I integration (Track A item 5): the phone is masked on the
        // Account page — only the last four digits ever render.
        expect(html).toContain('+••••••••9999');
        expect(html).not.toContain('999999999999');
        expect(html).toContain('Sync now');
        expect(html).toContain('Auto-sync');
        expect(html).toContain('Last synced');
        expect(html).toContain('Stored');
        expect(html).toContain('Trash');
        // No email FIELD anywhere — the page only says, in words, that Telegram
        // accounts have no email address. A field or an input would be invented data.
        expect(html).not.toContain('Email</dt>');
        expect(html).not.toContain('type="email"');
        expect(html).toContain('no email address');
    });

    it('AccountView says plainly when nothing has synced yet', () => {
        const html = renderToString(
            createElement(AccountView, {
                profile: { kind: 'loading' },
                sync: { ...syncOk, lastSyncAt: null, arrivedFromChannel: 0 },
                syncing: false,
                onSyncNow: () => {},
                autoSync: false,
                onAutoSyncChange: () => {},
                totals: null,
            })
        );
        expect(html).toContain('Not synced yet');
        expect(html).toContain('Loading your profile');
    });

    it('auto-sync is a persisted preference with a background re-read, off means manual only', () => {
        const src = files();
        expect(src).toContain("const AUTO_SYNC_STORAGE_KEY = 'hcloud:auto-sync-v1';");
        expect(src).toMatch(/setInterval\(\(\) => \{[^}]*resyncRef\.current\(true\)/s);
        expect(src).toMatch(/visibilitychange/);
    });
});

describe('Track C (9) — Trash view', () => {
    it('Trash renders through its own list, never the file-list container', () => {
        const src = files();
        expect(src).toContain('<TrashList');
        expect(src).not.toMatch(/<ul className="hc-files">[\s\S]{0,400}?trashRows\.map/);
        const trash = readFileSync('src/components/TrashList.tsx', 'utf8');
        expect(trash).toContain('hc-trash-list');
        // The list must never be the file-list container (the comment above the
        // component may name it while explaining the defect — that is not markup).
        expect(trash).not.toContain('className="hc-files"');
    });

    it('the trash list is a real list in every view mode — grid view cannot restyle it', () => {
        const rule = css();
        expect(rule).toMatch(/\.hc-trash-list\s*\{[^}]*border:\s*1px solid var\(--hc-border\)/);
        expect(rule).toMatch(/\.hc-trash-row\s*\{[^}]*border-bottom:\s*1px solid var\(--hc-border\)/);
        expect(rule).not.toContain('.hc-app[data-view="grid"] .hc-trash-list');
        expect(rule).not.toContain('.hc-app[data-view="grid"] .hc-trash-row');
    });

    it('TrashList renders items with names, dates and both actions', () => {
        const html = renderToString(
            createElement(TrashList, {
                rows: [
                    trashEntry({ id: 't1', name: 'budget-2026.pdf' }),
                    trashEntry({ id: 't2', name: 'old-notes', kind: 'folder', size: 0 }),
                ],
                thumbUrls: new Map(),
                onRestoreAll: () => {},
                onEmptyTrash: () => {},
                onRestoreOne: () => {},
                onPurgeOne: () => {},
                onBack: () => {},
            })
        );
        expect(html).toContain('budget-2026.pdf');
        expect(html).toContain('old-notes');
        expect(html).toContain('Restore everything');
        expect(html).toContain('Empty Trash');
        expect(html).toContain('Restore');
        expect(html).toContain('Delete forever');
        expect(html).toContain('removed');
    });

    it('TrashList renders the empty state cleanly', () => {
        const html = renderToString(
            createElement(TrashList, {
                rows: [],
                thumbUrls: new Map(),
                onRestoreAll: () => {},
                onEmptyTrash: () => {},
                onRestoreOne: () => {},
                onPurgeOne: () => {},
                onBack: () => {},
            })
        );
        expect(html).toContain('Trash is empty');
        expect(html).toContain('Items you move to Trash appear here');
        expect(html).toContain('Back to files');
    });
});
