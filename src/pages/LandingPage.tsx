import { useCallback, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { LandingNav } from '@/components/landing/LandingNav';
import { Hero } from '@/components/landing/Hero';
import { Showcase } from '@/components/landing/Showcase';
import { FeaturesBento } from '@/components/landing/FeaturesBento';
import { HowItWorks } from '@/components/landing/HowItWorks';
import { DownloadSection } from '@/components/landing/DownloadSection';
import { PricingSection } from '@/components/landing/PricingSection';
import { FaqSection } from '@/components/landing/FaqSection';
import { LandingFooter } from '@/components/landing/LandingFooter';
import { useOptionalTheme } from '@/components/ThemeProvider';

/**
 * Track B — landing page shell (Phase 1).
 *
 * Section order is PLAN §2: nav → hero → showcase → features bento →
 * how-it-works → platforms/download → pricing → FAQ → final CTA → footer.
 * The Track C/D sections render their own <section id="…"> anchors
 * (features, how-it-works, platforms, faq), so the nav targets exist
 * without duplicate-id wrappers here.
 *
 * Lenis lives on the landing page ONLY, never the app: desktop ≥768px,
 * deferred until after first paint, disabled under prefers-reduced-motion,
 * destroyed on unmount (route change away from /). Anchor clicks go
 * through lenis.scrollTo when it is active, native smooth scroll otherwise.
 */

type LenisInstance = import('lenis').default;

function FinalCta() {
    return (
        <section className="landing-final" data-testid="final-cta" aria-labelledby="final-cta-heading">
            <h2 id="final-cta-heading" className="landing-final-title">
                Your files are already in your drive.
            </h2>
            <p className="landing-final-sub">Open the web app and they are your drive — no install, no sign-up.</p>
            <Link to="/app" className="btn-primary landing-cta-primary">
                Open Web App
            </Link>
        </section>
    );
}

export function LandingPage() {
    const lenisRef = useRef<LenisInstance | null>(null);

    // VaultScene reads the document theme class once on mount (isLightTheme)
    // and Hero.tsx / VaultScene.tsx belong to the hero rebuild track, so the
    // hero remounts here when the resolved theme changes: the scene is
    // rebuilt with the right palette instead of going stale when the user
    // toggles theme while it is mounted. The entrance animation replays
    // once per toggle; the hero track may move this key inside Hero onto
    // VaultScene itself when it rebuilds the scene (research direction A).
    const themeApi = useOptionalTheme();

    useEffect(() => {
        if (window.innerWidth < 768) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        let lenis: LenisInstance | undefined;
        let raf = 0;
        let cancelled = false;
        const start = () => {
            if (cancelled) return;
            void import('lenis').then(({ default: Lenis }) => {
                if (cancelled) return;
                lenis = new Lenis({
                    duration: 1.1,
                    easing: (t: number) => 1 - Math.pow(1 - t, 3),
                    smoothWheel: true,
                    respectReducedMotion: true,
                });
                lenisRef.current = lenis;
                const loop = (time: number) => {
                    lenis?.raf(time);
                    raf = requestAnimationFrame(loop);
                };
                raf = requestAnimationFrame(loop);
            });
        };
        // After first paint, not before: hero text + poster must paint first.
        // (Read through a cast, not `'requestIdleCallback' in window`: the
        // `in` form narrows `window` to `never` in the else branch under
        // this lib.dom, which declares the API.)
        const w = window as unknown as {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
            cancelIdleCallback?: (id: number) => void;
        };
        if (w.requestIdleCallback) {
            const id = w.requestIdleCallback(start, { timeout: 2000 });
            return () => {
                cancelled = true;
                cancelAnimationFrame(raf);
                lenis?.destroy();
                lenisRef.current = null;
                w.cancelIdleCallback?.(id);
            };
        }
        const t = window.setTimeout(start, 800);
        return () => {
            cancelled = true;
            cancelAnimationFrame(raf);
            lenis?.destroy();
            lenisRef.current = null;
            window.clearTimeout(t);
        };
    }, []);

    const scrollToSection = useCallback((id: string) => {
        const lenis = lenisRef.current;
        if (lenis) {
            lenis.scrollTo(`#${id}`, { offset: -72 });
            return;
        }
        const el = document.getElementById(id);
        if (!el) return;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
    }, []);

    return (
        <div className="landing">
            <LandingNav onNavigate={scrollToSection} />
            <main>
                <Hero key={themeApi?.resolvedTheme ?? 'light'} onNavigate={scrollToSection} />
                <Showcase />
                <FeaturesBento />
                <HowItWorks />
                <DownloadSection />
                <PricingSection />
                <FaqSection />
                <FinalCta />
            </main>
            <LandingFooter />
        </div>
    );
}
