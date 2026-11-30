import { Link } from 'react-router-dom';
import { HeroPoster } from './HeroPoster';
import { LandingNav } from './LandingNav';

/**
 * Round 3 (28 Nov 2026) — the instant static hero shell.
 *
 * The old landing route showed a ~2–3 s "Loading HCloud…" Suspense
 * fallback while the lazy LandingPage chunk loaded, and the hero's 0.7 s
 * entrance (delays to ~1.25 s) was already over by the time the screen
 * lifted — the visitor never saw the entrance at all. This shell is the
 * Suspense fallback for the `/` and `*` routes instead: it renders the
 * real hero first paint — logo + wordmark, the real headline, the real
 * subhead, the real CTAs, the poster — in Ink & Pine tokens only, with
 * no animation, no spinner, no "Loading" text and no three import.
 *
 * When the real LandingPage mounts, the entrance choreography plays OVER
 * this shell — that is the point: first paint IS the hero, the entrance
 * is the transition from shell to live hero.
 *
 * Import budget: HeroPoster only (small inline SVG) plus LandingNav —
 * the nav carries no Motion/three, so the shell still never pulls the
 * lazy LandingPage chunk. (LandingNav is the one exception to "no
 * imports beyond poster + brand": the reload flash showed a flat poster
 * with a logo-only nav, so the shell renders the real nav on first
 * paint.) Brand is already in the entry chunk (App.tsx imports it for
 * its own Loading screen). It must stay that way: no VaultScene, no
 * Hero, no LandingPage, no Motion import here.
 *
 * SCALE FIX (29 Nov 2026) — the shell matches the live hero's LAYOUT
 * on desktop (data-pinned selects the full-bleed visual + the poster
 * framed like the scene), so first paint is the real hero. It never
 * scroll-pins: the section stays height auto and the inner is relative,
 * never sticky.
 */
export function LandingShell() {
    const pinned =
        typeof window !== 'undefined' &&
        window.innerWidth > 900 &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return (
        <div className="landing landing-shell" data-testid="landing-shell">
            <LandingNav />
            <main>
                <section className="landing-hero" data-pinned={pinned} aria-labelledby="hero-heading">
                    <div className="landing-hero-inner">
                        <div className="landing-hero-copy">
                            <p className="landing-eyebrow">Free forever · No account · Your files, your drive</p>
                            <h1 className="landing-headline">Your files, your own cloud drive.</h1>
                            <p className="landing-subhead">
                                HCloud turns your own storage into a real drive — files, folders,
                                previews and share links on the web, Android and Windows. No account,
                                no password, no storage bill.
                            </p>
                            <div className="landing-ctas">
                                <Link to="/app" className="btn-primary landing-cta-primary">
                                    Open Web App
                                </Link>
                                <a href="#platforms" className="btn-sm-ghost landing-cta-secondary">
                                    Download for Windows / Android
                                </a>
                            </div>
                            <p className="landing-trust">Free · No credit card · Sign in with Telegram</p>
                        </div>
                        <div className="landing-hero-visual">
                            <HeroPoster />
                        </div>
                    </div>
                </section>
            </main>
        </div>
    );
}
