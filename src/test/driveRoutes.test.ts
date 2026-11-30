import { describe, expect, it } from 'vitest';
import {
    DRIVE_BASE,
    HOME_ROUTE,
    routeFromLocation,
    routeFromState,
    stateFromRoute,
    urlForRoute,
    type DriveRoute,
} from '@/pages/driveRoutes';

/**
 * Track B, feedback round 3, item 3 — URL slugs / deep links.
 *
 * The drive lives under /app/files (App.tsx: the only drive route). The slugs
 * in the brief are relative to that base:
 *
 *   Home     /app/files                  (also accepts /app/files/home)
 *   Files    /app/files/files
 *   Folder   /app/files/files/<folder-id>
 *   Starred  /app/files/starred
 *   Shared   /app/files/shared
 *   Trash    /app/files/trash
 *   Account  /app/files/account
 *   Open file  ?open=<file-id> on any of the above
 *
 * `?open=` is kept (not the brief's `?view=`) because it already exists:
 * shareView's openFromSearch parses it and FilesPage already restores a
 * viewer from it — a second param would mean two ways to say the same thing.
 * Folders move from the legacy `?folder=` query to a path segment; a legacy
 * `?folder=` URL still parses and is canonicalised on load.
 */

function route(view: DriveRoute['view'], over: Partial<DriveRoute> = {}): DriveRoute {
    return { view, folderId: null, openId: null, ...over };
}

describe('driveRoutes — urlForRoute builds one canonical URL per state', () => {
    it('Home is the bare drive base, with no /home segment', () => {
        expect(urlForRoute(HOME_ROUTE)).toBe('/app/files');
        expect(urlForRoute(route('home'))).toBe('/app/files');
    });

    it('Files root, Starred, Shared, Trash and Account each get their own path', () => {
        expect(urlForRoute(route('files'))).toBe('/app/files/files');
        expect(urlForRoute(route('starred'))).toBe('/app/files/starred');
        expect(urlForRoute(route('shared'))).toBe('/app/files/shared');
        expect(urlForRoute(route('trash'))).toBe('/app/files/trash');
        expect(urlForRoute(route('account'))).toBe('/app/files/account');
    });

    it('a folder is a path segment under /files, encoded', () => {
        expect(urlForRoute(route('files', { folderId: 'abc-123' }))).toBe('/app/files/files/abc-123');
        expect(urlForRoute(route('files', { folderId: 'a/b c' }))).toBe('/app/files/files/a%2Fb%20c');
    });

    it('an open file rides as ?open= on whatever view path it belongs to', () => {
        expect(urlForRoute(route('files', { folderId: 'f1', openId: 'e9' }))).toBe(
            '/app/files/files/f1?open=e9'
        );
        expect(urlForRoute(route('home', { openId: 'e9' }))).toBe('/app/files?open=e9');
        expect(urlForRoute(route('starred', { openId: 'e9' }))).toBe('/app/files/starred?open=e9');
    });

    it('a folder id is ignored off the Files view — Trash has no folder', () => {
        expect(urlForRoute(route('trash', { folderId: 'f1' }))).toBe('/app/files/trash');
        expect(urlForRoute(route('home', { folderId: 'f1' }))).toBe('/app/files');
    });

    it('DRIVE_BASE is the /app/files route App.tsx mounts the drive on', () => {
        expect(DRIVE_BASE).toBe('/app/files');
    });
});

describe('driveRoutes — routeFromLocation parses every URL the app can show', () => {
    it('parses each canonical path, including the /home alias', () => {
        expect(routeFromLocation('/app/files', '')).toEqual(route('home'));
        expect(routeFromLocation('/app/files/home', '')).toEqual(route('home'));
        expect(routeFromLocation('/app/files/', '')).toEqual(route('home'));
        expect(routeFromLocation('/app/files/files', '')).toEqual(route('files'));
        expect(routeFromLocation('/app/files/files/f1', '')).toEqual(route('files', { folderId: 'f1' }));
        expect(routeFromLocation('/app/files/starred', '')).toEqual(route('starred'));
        expect(routeFromLocation('/app/files/shared', '')).toEqual(route('shared'));
        expect(routeFromLocation('/app/files/trash', '')).toEqual(route('trash'));
        expect(routeFromLocation('/app/files/account', '')).toEqual(route('account'));
    });

    it('parses ?open= on any view', () => {
        expect(routeFromLocation('/app/files/files/f1', '?open=e9')).toEqual(
            route('files', { folderId: 'f1', openId: 'e9' })
        );
        expect(routeFromLocation('/app/files', '?open=e9')).toEqual(route('home', { openId: 'e9' }));
        expect(routeFromLocation('/app/files/starred', '?open=e9')).toEqual(
            route('starred', { openId: 'e9' })
        );
    });

    it('still honours the legacy ?folder= query, on the old and the new base', () => {
        expect(routeFromLocation('/app/files', '?folder=f1')).toEqual(route('files', { folderId: 'f1' }));
        expect(routeFromLocation('/app/files/files', '?folder=f1')).toEqual(
            route('files', { folderId: 'f1' })
        );
        expect(routeFromLocation('/app/files', '?folder=f1&open=e2')).toEqual(
            route('files', { folderId: 'f1', openId: 'e2' })
        );
    });

    it('a path folder wins over a stray ?folder= query', () => {
        expect(routeFromLocation('/app/files/files/f-path', '?folder=f-query')).toEqual(
            route('files', { folderId: 'f-path' })
        );
    });

    it('unknown, malformed and empty paths fall back to Home — never a blank view', () => {
        expect(routeFromLocation('/app/files/nope', '')).toEqual(route('home'));
        expect(routeFromLocation('/app/files/files/a/b', '')).toEqual(route('home'));
        expect(routeFromLocation('/app/files/starred/extra', '')).toEqual(route('home'));
        expect(routeFromLocation('/app/files/files/%ZZ', '')).toEqual(route('files'));
        expect(routeFromLocation('/app/files/files/', '')).toEqual(route('files'));
        expect(routeFromLocation('/other', '')).toEqual(route('home'));
        expect(routeFromLocation('', '')).toEqual(route('home'));
    });

    it('an empty ?folder= or ?open= means no folder and no open file', () => {
        expect(routeFromLocation('/app/files', '?folder=')).toEqual(route('home'));
        expect(routeFromLocation('/app/files', '?open=')).toEqual(route('home'));
    });

    it('every canonical URL round-trips through parse → build unchanged', () => {
        const urls = [
            '/app/files',
            '/app/files/files',
            '/app/files/files/f1',
            '/app/files/files/f1?open=e9',
            '/app/files/starred',
            '/app/files/shared?open=e9',
            '/app/files/trash',
            '/app/files/account',
        ];
        for (const url of urls) {
            const [pathname, search = ''] = url.split('?');
            expect(urlForRoute(routeFromLocation(pathname!, search ? `?${search}` : ''))).toBe(url);
        }
    });
});

describe('driveRoutes — state mapping folds Trash into the route model', () => {
    it('routeFromState maps navView + showTrash + folder + open file to a route', () => {
        expect(
            routeFromState({ navView: 'home', showTrash: false, parentId: null, openId: null })
        ).toEqual(route('home'));
        expect(
            routeFromState({ navView: 'files', showTrash: false, parentId: 'f1', openId: null })
        ).toEqual(route('files', { folderId: 'f1' }));
        expect(
            routeFromState({ navView: 'files', showTrash: false, parentId: 'f1', openId: 'e9' })
        ).toEqual(route('files', { folderId: 'f1', openId: 'e9' }));
        expect(
            routeFromState({ navView: 'files', showTrash: true, parentId: 'f1', openId: null })
        ).toEqual(route('trash'));
        expect(
            routeFromState({ navView: 'home', showTrash: true, parentId: null, openId: null })
        ).toEqual(route('trash'));
        expect(
            routeFromState({ navView: 'account', showTrash: false, parentId: null, openId: null })
        ).toEqual(route('account'));
    });

    it('stateFromRoute inverts it — Trash restores as Files + showTrash, never a new navView', () => {
        expect(stateFromRoute(route('trash'))).toEqual({
            navView: 'files',
            showTrash: true,
            parentId: null,
        });
        expect(stateFromRoute(route('files', { folderId: 'f1' }))).toEqual({
            navView: 'files',
            showTrash: false,
            parentId: 'f1',
        });
        expect(stateFromRoute(route('account'))).toEqual({
            navView: 'account',
            showTrash: false,
            parentId: null,
        });
        expect(stateFromRoute(route('home'))).toEqual({
            navView: 'home',
            showTrash: false,
            parentId: null,
        });
    });

    it('state survives a full state → URL → state round-trip', () => {
        const states = [
            { navView: 'home' as const, showTrash: false, parentId: null, openId: null },
            { navView: 'files' as const, showTrash: false, parentId: 'f1', openId: 'e9' },
            { navView: 'starred' as const, showTrash: false, parentId: null, openId: null },
            { navView: 'files' as const, showTrash: true, parentId: null, openId: null },
            { navView: 'account' as const, showTrash: false, parentId: null, openId: null },
        ];
        for (const s of states) {
            const url = urlForRoute(routeFromState(s));
            const [pathname, search = ''] = url.split('?');
            const parsed = routeFromLocation(pathname!, search ? `?${search}` : '');
            const back = stateFromRoute(parsed);
            expect(back).toEqual({ navView: s.navView, showTrash: s.showTrash, parentId: s.parentId });
            expect(parsed.openId).toBe(s.openId);
        }
    });
});
