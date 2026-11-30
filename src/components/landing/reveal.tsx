import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';

/**
 * Track B — shared landing motion primitives (Phase 1).
 *
 * Imported by Tracks C and D from this exact path. One animation engine
 * (Motion) for the whole landing page, one easing token — LANDING-RESEARCH
 * §5. No GSAP anywhere.
 *
 * Replaces the temporary passthrough scaffold Track C left here so its
 * section tests could run before Track B landed.
 */

/** The single easing token: cubic-bezier(0.22, 1, 0.36, 1). */
export const EASE = [0.22, 1, 0.36, 1] as const;

/** CSS form of the same token, for Lenis and plain CSS transitions. */
export const EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * Direct media-query read — the source of truth Motion's singleton mirrors.
 * Motion caches the preference in a module-level singleton, initialised on
 * first use and updated only via the query's `change` event, so a live
 * read is the deterministic check at render time (and the one unit tests
 * can control). `useReducedMotion() || isReducedMotion()` is the gate
 * everywhere on this page.
 */
export function isReducedMotion(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function Reveal({
    children,
    className,
    delay = 0,
}: {
    children: ReactNode;
    className?: string;
    /** Stagger delay in seconds. */
    delay?: number;
}) {
    const reduce = useReducedMotion() || isReducedMotion();
    const ref = useRef<HTMLDivElement>(null);
    const [inView, setInView] = useState(false);

    useEffect(() => {
        if (reduce) return;
        const el = ref.current;
        if (!el) return;
        if (!('IntersectionObserver' in window)) {
            setInView(true);
            return;
        }
        const io = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setInView(true);
                    io.disconnect();
                }
            },
            { threshold: 0.1, rootMargin: '0px 0px -40px 0px' },
        );
        io.observe(el);
        return () => io.disconnect();
    }, [reduce]);

    // Reduced motion: render plainly, never hidden behind an animation
    // that will not run.
    if (reduce) {
        return <div className={className}>{children}</div>;
    }

    return (
        <motion.div
            ref={ref}
            className={className}
            initial={{ opacity: 0, y: 18 }}
            animate={inView ? { opacity: 1, y: 0 } : {}}
            transition={{ duration: 0.6, ease: [...EASE], delay }}
        >
            {children}
        </motion.div>
    );
}
