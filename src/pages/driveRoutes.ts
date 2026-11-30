import { folderFromSearch } from '@/pages/filesView';
import { openFromSearch } from '@/pages/shareView';

/**
 * Drive deep links (feedback round 3, item 3).
 *
 * Every tab and file has its own URL, so a reload — or a shared link —
 * opens right there instead of resetting to Home. The scheme, relative to
 * the drive base the router mounts the page on (`/app/files`, App.tsx):
 *
 *   Home     /app/files                  (`/app/files/home` is accepted too)
 *   Files    /app/files/files
 *   Folder   /app/files/files/<folder-id>
 *   Starred  /app/files/starred
 *   Shared   /app/files/shared
 *   Trash    /app/files/trash
 *   Account  /app/files/account
 *   Open file  ?open=<file-id> on any of the above
 *
 * Two deliberate choices, both fitting the model that already existed:
 *
 *  • The open-file param is `?open=`, not `?view=`: shareView already
 *    parses it (`openFromSearch`) and FilesPage already restored a viewer
 *    from it. A second param would be two ways to say the same thing.
 *
 *  • Folders moved from the legacy `?folder=` query to a path segment, so
 *    the URL reads as a location (`/files/<id>`) rather than a filter. A
 *    legacy `?folder=` URL still parses — the page canonicalises it to the
 *    path form on load with replaceState, so no old bookmark 404s and no
 *    extra history entry is minted for the rewrite.
 *
 * Trash is a route, not a mode: the page keeps its `navView` + `showTrash`
 * render state (a hundred render branches key off them), but the route is
 * what the address bar shows and what Back/Forward restores —
 * `routeFromState` maps showTrash to `/trash`, `stateFromRoute` maps
 * `/trash` back to Files + showTrash. Search (`?q=`) is deliberately NOT
 * synced: the brief asks for views, folders and open files at minimum, and
 * a name filter is session typing, not a location worth bookmarking.
 *
 * Pure on purpose: no window, no history, no React — every mapping is
 * unit-tested in driveRoutes.test.ts, including malformed input, which
 * always falls back to Home rather than a blank view.
 */

/** The path App.tsx mounts the drive on. All routes below hang off it. */
export const DRIVE_BASE = '/app/files';

/** The views the address bar can name. Trash is one of them now. */
export type DriveView = 'home' | 'starred' | 'shared' | 'files' | 'trash' | 'account';

/** Everything a drive URL says: which view, which folder, which open file. */
export interface DriveRoute {
    view: DriveView;
    /** The folder shown, Files view only; null is the Files root. */
    folderId: string | null;
    /** The file open in the viewer, if any; null means no viewer. */
    openId: string | null;
}

export const HOME_ROUTE: DriveRoute = { view: 'home', folderId: null, openId: null };

/** The page's navigation state, as the route module sees it. */
export interface DriveNavState {
    navView: 'home' | 'starred' | 'shared' | 'files' | 'account';
    showTrash: boolean;
    parentId: string | null;
    openId: string | null;
}

const VIEW_PATHS: Record<Exclude<DriveView, 'home'>, string> = {
    files: 'files',
    starred: 'starred',
    shared: 'shared',
    trash: 'trash',
    account: 'account',
};

function encodeSegment(id: string): string {
    return encodeURIComponent(id);
}

function decodeSegment(raw: string): string | null {
    try {
        const decoded = decodeURIComponent(raw);
        return decoded === '' ? null : decoded;
    } catch {
        return null;
    }
}

/** One canonical URL for a route. Home is the bare base — never `/home`. */
export function urlForRoute(route: DriveRoute): string {
    let path = DRIVE_BASE;
    if (route.view !== 'home') {
        path += `/${VIEW_PATHS[route.view]}`;
        if (route.view === 'files' && route.folderId !== null && route.folderId !== '') {
            path += `/${encodeSegment(route.folderId)}`;
        }
    }
    const open = route.openId !== null && route.openId !== '' ? `?open=${encodeURIComponent(route.openId)}` : '';
    return `${path}${open}`;
}

/**
 * The route a location says. Unknown, malformed and off-base paths fall
 * back to Home: a bad link must land somewhere useful, never on a view
 * that does not exist.
 */
export function routeFromLocation(pathname: string, search: string): DriveRoute {
    const openId = openFromSearch(search);
    const clean = pathname.replace(/\/+$/, '') || '/';
    if (!clean.startsWith(DRIVE_BASE)) return { ...HOME_ROUTE, openId };
    const rest = clean.slice(DRIVE_BASE.length).replace(/^\/+/, '');
    if (rest === '' || rest === 'home') {
        // Legacy `?folder=` on the old base still means "that folder".
        const folderId = folderFromSearch(search);
        return folderId === null ? { view: 'home', folderId: null, openId } : { view: 'files', folderId, openId };
    }
    const [head, ...tail] = rest.split('/');
    if (head === 'files') {
        if (tail.length === 0) {
            const folderId = folderFromSearch(search);
            return { view: 'files', folderId, openId };
        }
        if (tail.length === 1) {
            const folderId = decodeSegment(tail[0]!);
            // An undecodable segment is a broken link, not a folder: the
            // Files root is the safe landing, not Home (the user asked for
            // Files, and the root is where a folder link degrades to).
            return folderId === null ? { view: 'files', folderId: null, openId } : { view: 'files', folderId, openId };
        }
        return { ...HOME_ROUTE, openId };
    }
    if (head === 'starred' || head === 'shared' || head === 'trash' || head === 'account') {
        if (tail.length === 0) return { view: head, folderId: null, openId };
        return { ...HOME_ROUTE, openId };
    }
    return { ...HOME_ROUTE, openId };
}

/** The route the page's navigation state says. Trash wins over navView. */
export function routeFromState(state: DriveNavState): DriveRoute {
    // Batch 4I item 2: the open file survives in Trash too. Dropping
    // `?open=` here meant a viewer open in Trash lost its URL on the next
    // address-bar sync, so a reload could never restore it.
    if (state.showTrash) return { view: 'trash', folderId: null, openId: state.openId };
    if (state.navView === 'files') {
        return { view: 'files', folderId: state.parentId, openId: state.openId };
    }
    return { view: state.navView, folderId: null, openId: state.openId };
}

/** The navigation state a route restores. Trash is Files + showTrash. */
export function stateFromRoute(route: DriveRoute): {
    navView: DriveNavState['navView'];
    showTrash: boolean;
    parentId: string | null;
} {
    if (route.view === 'trash') return { navView: 'files', showTrash: true, parentId: null };
    if (route.view === 'files') return { navView: 'files', showTrash: false, parentId: route.folderId };
    return { navView: route.view, showTrash: false, parentId: null };
}
