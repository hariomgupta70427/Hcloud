import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ThemeProvider } from './components/ThemeProvider';
import { LogoMark } from './components/Brand';
import { LandingShell } from './components/landing/LandingShell';
import { PinUnlockDialog } from './components/PinUnlockDialog';
import { useSession } from '@/lib/useSession';
import { isCapacitorShell } from '@/lib/capacitorShell';
import { isTauriShell } from '@/lib/tauriShell';
import { nextAfterSignIn, searchForNext } from '@/pages/signInView';

/**
 * S0 — the full-screen PIN gate for a locked session.
 *
 * Rendered INSTEAD of the app (not as a modal over it) whenever the session
 * resolves to 'locked'. A successful unlock re-resolves the session via
 * refresh(), which lands on signed-in; forgetting the locked device deletes
 * the envelope and re-resolves to signed-out, i.e. the sign-in page.
 *
 * The page API is imported dynamically here, on purpose — see useSession:
 * mtprotoPort pulls mtcute (~1.2 MB) and must stay out of the entry chunk
 * that renders the login screen. The gate is unreachable until Track B
 * reports 'locked' anyway, so deferring the import costs nothing.
 */
function LockedGate() {
    const { refresh } = useSession();

    const onUnlock = useCallback(async (pin: string) => {
        const mt = await import('@/lib/mtprotoPort');
        await mt.unlockSession(pin);
        refresh();
    }, [refresh]);

    const onForget = useCallback(async () => {
        const mt = await import('@/lib/mtprotoPort');
        await mt.forgetLockedSession();
        refresh();
    }, [refresh]);

    return <PinUnlockDialog onUnlock={onUnlock} onForget={onForget} />;
}

/**
 * The whole shipped app.
 *
 * 🔴 THIS FILE IMPORTS NOTHING FROM THE OLD APP, AND THAT IS THE POINT OF IT. The
 * previous version statically imported `AuthPage`, `DashboardLayout`, eight dashboard
 * pages and `authStore` — and because those pull in `src/lib/firebase.ts`, every single
 * visitor downloaded the 556 kB Firebase SDK before they could see a login screen. A
 * static import is not lazy, so no amount of route-level code splitting helped; the
 * import had to go.
 *
 * It also means the old tree is now referenced by nothing, which is what makes deleting
 * it a deletion rather than a rewrite.
 *
 * Route shape (PLAN §2, Phase 1 — reverses the 2026-11-07 owner decision
 * "no landing page", confirmed by Hariom in the three-platform program):
 *   /          the landing page
 *   /app       sign-in (Telegram QR or phone), or a redirect to the drive when signed in
 *   /app/files the drive — behind the session guard
 *   /privacy   the privacy page (plain-language, no data collection by us)
 *   /lab/*     DEV ONLY. Statically excluded from the production build, see below.
 *   *          anything else renders the landing page
 *
 * Gone on purpose, and recorded here so it is not a surprise: `/auth`, `/login`,
 * `/register`, `/forgot-password`, `/dashboard/*` and the public share route `/s/:id`.
 * Every one belonged to the Firebase app. `/s/:id` is the only one with a user-visible
 * consequence — previously issued share links stop resolving — and it is listed in the
 * Phase 1 report rather than quietly dropped.
 */

/*
 * Lazy, because mtcute is ~1.2 MB and must not be in the chunk that renders the login.
 * The sign-in page needs it too, but only once the user acts.
 */
const SignInPage = lazy(() => import('./pages/SignInPage'));
const MyFilesPage = lazy(() => import('./pages/FilesPage'));
const SharePage = lazy(() => import('./pages/SharePage'));
/*
 * Track C (29 Nov 2026): the small tray status window loads /tray in the
 * same dist — lazy like the other pages so it never lands in the entry
 * chunk. The page itself renders null outside the Tauri shell.
 */
const TrayStatusPage = lazy(() => import('./pages/TrayStatusPage'));

/*
 * Landing + privacy are lazy too: the landing page pulls Motion/Lenis and
 * must never be in the chunk that renders the app at /app, just as mtcute
 * must never be in the chunk that renders the login.
 */
const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));

/*
 * 🔴 DEV-ONLY LAB ROUTES, EXCLUDED FROM THE PRODUCTION BUILD BY THE BUNDLER.
 *
 * `import.meta.env.DEV` is replaced with the literal `false` at build time, so Rollup
 * evaluates `false && ...` statically, drops this branch, and never emits the dynamic
 * imports — the lab chunks are not in `dist/` at all. That is a build-level exclusion,
 * not a runtime check: a production user cannot reach `/lab/account` by typing it,
 * because the code is not there to reach.
 *
 * The files stay in the repo and keep working under `npm run dev`, which is the whole
 * requirement — they are gate instruments, not product.
 */
const LAB_ROUTES: Array<{ path: string; Component: React.LazyExoticComponent<() => JSX.Element> }> =
    import.meta.env.DEV
        ? [
              { path: '/lab/account', Component: lazy(() => import('./pages/lab/AccountLabPage')) },
              { path: '/lab/storage', Component: lazy(() => import('./pages/lab/StorageLabPage')) },
              { path: '/lab/files', Component: lazy(() => import('./pages/lab/FilesLabPage')) },
          ]
        : [];

function Loading({ what }: { what: string }) {
    // Batch 4I item 2: the session check is a real network connect (cold
    // SharedWorker + MTProto handshake + a live getMe), and on a slow
    // reload it can take 30–45 s. A blank page with one line for that long
    // reads as a hang. So the wait states itself: elapsed time, what is
    // still happening, and a reload affordance once it has clearly
    // overstayed. The check itself is not faked or skipped — the guard
    // below still waits for it.
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        const started = Date.now();
        const timer = window.setInterval(
            () => setElapsed(Math.floor((Date.now() - started) / 1000)),
            1000
        );
        return () => window.clearInterval(timer);
    }, []);
    const hint =
        elapsed < 8
            ? null
            : elapsed < 20
              ? 'This can take a while on a slow connection — your files are safe, the check just has not finished.'
              : 'Still checking after a while. If your connection is fine, reloading sometimes helps — your session is stored on this device, not in this tab.';
    return (
        <div
            role="status"
            aria-live="polite"
            className="grid min-h-screen place-items-center bg-background px-6 text-foreground"
        >
            <div className="flex flex-col items-center gap-4 text-center">
                <LogoMark size={44} />
                <Loader2 size={18} className="animate-spin text-muted-foreground" aria-hidden />
                <p className="text-sm text-muted-foreground">{what}</p>
                {elapsed > 0 && (
                    <p className="text-xs tabular-nums text-muted-foreground/70">{elapsed}s</p>
                )}
                {hint && <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{hint}</p>}
                {elapsed >= 20 && (
                    <button onClick={() => window.location.reload()} className="btn-sm-ghost">
                        Reload the page
                    </button>
                )}
            </div>
        </div>
    );
}

/**
 * The app root at `/app`. Decides between the login and the drive, and never
 * shows both.
 *
 * A signed-in visitor is sent to where they were going (`?next=`, validated by
 * `nextAfterSignIn` against open redirects) or to the drive.
 */
function Root() {
    const { session, refresh } = useSession();
    const location = useLocation();
    const navigate = useNavigate();

    const onSignedIn = useCallback(() => {
        // Re-resolve the session rather than assuming: `refresh` re-reads the worker's
        // storage, so the guard and the UI agree about what just happened.
        refresh();
        navigate(nextAfterSignIn(location.search), { replace: true });
    }, [refresh, navigate, location.search]);

    if (session.kind === 'checking') return <Loading what="Checking your session…" />;

    if (session.kind === 'locked') return <LockedGate />;

    if (session.kind === 'signed-in') {
        return <Navigate to={nextAfterSignIn(location.search)} replace />;
    }

    // 'unsupported' and 'error' both render the sign-in page, which states the problem
    // itself — an unsupported browser needs the explanation, not a blank screen.
    return (
        <Suspense fallback={<Loading what="Loading sign-in…" />}>
            <SignInPage onSignedIn={onSignedIn} supported={session.kind !== 'unsupported'} />
        </Suspense>
    );
}

/**
 * Everything that needs a Telegram session.
 *
 * Sends a signed-out visitor to the app root (`/app`) WITH where they were
 * going, so signing in returns them there instead of dumping them at the
 * drive root.
 */
function RequireSession({ children }: { children: React.ReactNode }) {
    const { session } = useSession();
    const location = useLocation();

    if (session.kind === 'checking') return <Loading what="Checking your session…" />;

    if (session.kind === 'locked') return <LockedGate />;

    if (session.kind === 'unsupported' || session.kind === 'signed-out') {
        return <Navigate to={`/app${searchForNext(`${location.pathname}${location.search}`)}`} replace />;
    }

    if (session.kind === 'error') {
        return (
            <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
                <div role="alert" className="notice notice-danger max-w-sm flex-col items-stretch gap-0">
                    <p className="flex items-center gap-2 text-sm font-semibold text-destructive">
                        <AlertTriangle size={14} className="shrink-0" aria-hidden />
                        Your session could not be checked.
                    </p>
                    <p className="mt-1 break-all text-[11px] text-muted-foreground">{session.message}</p>
                    <button
                        onClick={() => window.location.reload()}
                        className="btn-sm-ghost mt-3 self-start"
                    >
                        Reload and try again
                    </button>
                </div>
            </div>
        );
    }

    return <>{children}</>;
}

const App = () => {
    /*
     * Native shell wiring is loaded only when Capacitor injected its bridge. A plain
     * browser never requests these plugin chunks, and the effect has nothing to undo.
     */
    useEffect(() => {
        if (!('Capacitor' in window)) return;
        let dispose: (() => void) | undefined;
        let cancelled = false;
        void import('@/lib/nativeShell').then((m) => {
            if (!cancelled && m.isNativeShell()) dispose = m.initNativeShell();
        });
        return () => {
            cancelled = true;
            dispose?.();
        };
    }, []);

    /*
     * Track A (29 Nov 2026): the startup Range-seam probe. A real fetch,
     * once, in the desktop shell only — the verdict is cached in
     * seamProbe, so resolveStreamUrl and the bridge fallback never spend
     * a click discovering the seam is dead. Dynamically imported so the
     * probe stays out of the entry chunk; probeSeam() is a no-op (no
     * fetch) outside the shell.
     */
    useEffect(() => {
        if (!isTauriShell()) return;
        void import('@/lib/seamProbe').then((m) => void m.probeSeam());
    }, []);

    return (
    <ThemeProvider defaultTheme="dark" storageKey="hcloud-theme">
        <BrowserRouter>
            <Routes>
                {/* PLAN §2: the site root is the landing page; the app lives at /app.
                  * Round 3: the Suspense fallback is the instant static hero
                  * shell, not the "Loading HCloud…" spinner — the old
                  * fallback hid the whole hero entrance behind a 2–3 s
                  * wait. First paint IS the hero; the entrance plays over
                  * the shell when the lazy page mounts. */}
                <Route
                    path="/"
                    element={
                        // Finding 9a: the desktop app has no landing page to
                        // show — it opens at /app directly (sign-in when
                        // signed out, the drive when signed in). The web
                        // keeps the landing page at /.
                        //
                        // Android follow-up (the installed APK opened on the
                        // landing page — a website in a box): the Capacitor
                        // shell is the same case. An installed app starts at
                        // the app, never at the marketing page.
                        isTauriShell() || isCapacitorShell() ? (
                            <Navigate to="/app" replace />
                        ) : (
                            <Suspense fallback={<LandingShell />}>
                                <LandingPage />
                            </Suspense>
                        )
                    }
                />
                <Route
                    path="/privacy"
                    element={
                        <Suspense fallback={<Loading what="Loading privacy…" />}>
                            <PrivacyPage />
                        </Suspense>
                    }
                />
                <Route path="/app" element={<Root />} />
                {/*
                  * Share links are NOT behind RequireSession: a signed-out visitor must see
                  * the "sign in to open this file" state, and SharePage parks the fragment
                  * token in sessionStorage so the post-sign-in redirect returns here.
                  */}
                <Route
                    path="/app/share"
                    element={
                        <Suspense fallback={<Loading what="Loading shared file…" />}>
                            <SharePage />
                        </Suspense>
                    }
                />
                {/*
                  * Batch 4I item 2: the drive route is `/app/files/*`, not
                  * `/app/files`. The exact path matched only the bare base,
                  * so every deep link — /app/files/trash, /app/files/account,
                  * /app/files/files/<id> — fell through to the catch-all
                  * below, bounced to /app, and the signed-in redirect sent
                  * the user to Home. That is why a reload from Trash landed
                  * on Home after the session check: the route was lost
                  * before FilesPage ever mounted to restore it.
                  */}
                <Route
                    path="/app/files/*"
                    element={
                        <RequireSession>
                            <Suspense fallback={<Loading what="Loading your files…" />}>
                                <MyFilesPage />
                            </Suspense>
                        </RequireSession>
                    }
                />
                {LAB_ROUTES.map(({ path, Component }) => (
                    <Route
                        key={path}
                        path={path}
                        element={
                            <Suspense fallback={<Loading what="Loading lab…" />}>
                                <Component />
                            </Suspense>
                        }
                    />
                ))}
                {/*
                 * Track C (29 Nov 2026): the small tray status window. The
                 * `tray` window in tauri.conf.json loads /tray in the same
                 * dist; the main window never does. NOT behind
                 * RequireSession: the window shows device-level folder-sync
                 * state, and gating it would Navigate to /app inside the
                 * tiny window when signed out. The page renders null
                 * outside the Tauri shell.
                 */}
                <Route
                    path="/tray"
                    element={
                        <Suspense fallback={<Loading what="Loading sync status…" />}>
                            <TrayStatusPage />
                        </Suspense>
                    }
                />
                {/*
                 * Unknown paths render the landing page, so a stale
                 * bookmark to /dashboard or /auth still lands somewhere useful.
                 * Same instant shell fallback as `/` (round 3).
                 */}
                <Route
                    path="*"
                    element={
                        // A native shell has no landing page to fall back to:
                        // an unknown path is a stale deep link, and the app
                        // root is where it lands. The web keeps the landing
                        // page for stale bookmarks.
                        isTauriShell() || isCapacitorShell() ? (
                            <Navigate to="/app" replace />
                        ) : (
                            <Suspense fallback={<LandingShell />}>
                                <LandingPage />
                            </Suspense>
                        )
                    }
                />
            </Routes>
        </BrowserRouter>
    </ThemeProvider>
    );
};

export default App;
