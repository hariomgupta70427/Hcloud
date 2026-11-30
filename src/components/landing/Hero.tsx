import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion, useMotionValue, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform } from 'motion/react';
import { EASE, isReducedMotion } from './reveal';
import { HeroPoster } from './HeroPoster';
import {
    RITUAL_CHAPTERS,
    ritualChapter,
    ritualRuleFill,
    stripProgressFromSection,
    vaultDialPose,
    type RitualChapter,
} from './vaultRitual';

/**
 * Track B — hero (Phase 1, rebuilt 28 Nov 2026).
 *
 * One outcome headline, two CTAs, an honest trust line, and the honest
 * proof strip directly underneath. The 3D scene is plain three, lazy via
 * React.lazy + Suspense, desktop ≥768px only, IntersectionObserver-gated,
 * and never loaded under prefers-reduced-motion — the static poster is
 * the visual everywhere else. Nothing purple, no gradients-everywhere,
 * Ink & Pine tokens only.
 *
 * The headline uses the Motion split-text pattern from LANDING-RESEARCH
 * §2.4 — NOT React Bits SplitText, which runs on GSAP.
 *
 * Rebuild (28 Nov 2026 — the Phase 1 hero read as a static image):
 *  • Entrance is a sequence, not a single fade: eyebrow → headline words
 *    → subhead → CTAs → trust → the scene rising in → proof items.
 *  • Scroll-linked parallax (Motion useScroll/useTransform, the one
 *    engine; Lenis already smooths the scroll on this page, no second
 *    smooth-scroll): the copy rises and fades as the hero leaves, the
 *    scene sinks, scales down and fades, and the 3D vault itself turns,
 *    spreads its depth layers and pulls its camera back (VaultScene
 *    reads the same scroll from its host rect). A scroll cue under the
 *    hero tells the visitor the page moves.
 *  • Round 3 (28 Nov 2026) — the exit was still flat: the old scroll
 *    read as "quick flatten-and-leave" because the whole exit happened
 *    over ~1 viewport. The hero is now PINNED: the section is ~250vh
 *    tall with a sticky 100vh inner, so the exit spans ~150vh of
 *    scrolling and re-choreographs in phases (heroScrollState): the
 *    copy rises/fades out by p~0.35, the vault performs p 0.3–0.75
 *    (door opens, driven inside VaultScene from the progress ref),
 *    the camera dollies through p 0.7–0.92, and at p=1 the pin
 *    releases and the whole hero scrolls away — the visual never
 *    fades (scale fix, 29 Nov 2026: the old 0.92→1 fade washed the
 *    inside view out to pale cream). The scroll cue fades by p 0.1. No pinning under reduced motion or on mobile ≤900px — a
 *    pinned section there would trap the user / crowd the small
 *    screen; both render the poster in normal flow instead.
 *  • Ritual follow-up (28 Nov 2026) — the door works only as a ritual,
 *    not a rotating panel: the scroll is phased (vaultRitual.ts) —
 *    dial 0–0.3, bolts 0.3–0.4, swing 0.4–0.7, dolly 0.7–1 — and the
 *    mono chapter strip in the sticky inner (01 / dial — 02 / bolts —
 *    03 / open — 04 / inside, dial readout ticking 24 → 07 → 61, thin
 *    pine progress rule) tracks it. Same pure state as the scene.
 *  • Reduced motion renders everything plain: no entrance, no parallax,
 *    no scroll cue, poster instead of WebGL.
 */

const VaultScene = lazy(() =>
    import('./VaultScene').then((m) => ({ default: m.VaultScene })),
);

/**
 * Round 3 — the scroll-progress contract with VaultScene. A mutable ref
 * so the scene can read the smoothed progress inside its own RAF loop
 * without re-rendering React every frame. The prop is optional on
 * VaultScene's side (it falls back to the host-rect computation without
 * it) — which matters here, because a pinned/sticky hero's rect does
 * not move while pinned, so the rect would report 0 for the whole pin.
 */
export type HeroScrollProgressRef = { current: number };

/**
 * Round 3 — the pinned hero's scroll choreography, as a pure function
 * of progress `p` (0 = hero fully in view, 1 = hero scrolled away).
 * The Motion transforms below use the same phase boundaries; this
 * helper is the unit-testable form of them, so a phase regression
 * fails a test instead of needing a browser to spot it.
 *
 *  • p 0–0.35: the copy rises and fades out (exit complete by 0.35).
 *  • p 0.3–0.75: the vault performs — driven inside VaultScene from
 *    the progress ref; the DOM visual does not move in this phase.
 *  • p 0.7–0.92: the camera dollies through the doorway (vaultRitual).
 *  • p 0.92–1: the pin releases and the whole hero scrolls away — the
 *    visual NEVER fades (scale fix, 29 Nov 2026): the old 0.92→1 fade
 *    washed the inside view out to pale cream and left a dead empty
 *    gap before the facts section. The doorway stays at full size
 *    until the release. The scroll cue fades by p 0.1.
 */
export const HERO_SCROLL_PHASES = {
    COPY_EXIT_END: 0.35,
    HINT_FADE_END: 0.1,
    /** The chapter strip leaves with the pin, fading over the last 8% (round 5). */
    STRIP_FADE_START: 0.92,
} as const;

export function heroScrollState(p: number): {
    copyOpacity: number;
    visualOpacity: number;
    hintOpacity: number;
    stripOpacity: number;
} {
    const q = Math.min(1, Math.max(0, p));
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    return {
        copyOpacity: 1 - clamp01(q / HERO_SCROLL_PHASES.COPY_EXIT_END),
        // SCALE FIX (29 Nov 2026) — the visual NEVER fades: the old
        // 0.92→1 fade washed the inside view out to pale cream and left
        // a dead empty gap before the facts section (browser check 29
        // Nov ~02:10 IST). The exit is the pin release — the whole hero
        // scrolls away — so the doorway stays at full size until the
        // release. The field stays (API stability) and is always 1.
        visualOpacity: 1,
        hintOpacity: 1 - clamp01(q / HERO_SCROLL_PHASES.HINT_FADE_END),
        // ROUND 5 (29 Nov 2026, bug 4) — the chapter strip is a DOM
        // element, not the scene: it leaves with the pin like the copy
        // does, fading out over the last 8% so it never floats over
        // the facts section as the hero scrolls away. (The visual
        // itself still never fades — see above.)
        stripOpacity: 1 - clamp01((q - HERO_SCROLL_PHASES.STRIP_FADE_START) / (1 - HERO_SCROLL_PHASES.STRIP_FADE_START)),
    };
}

const HEADLINE = 'Your files, your own cloud drive.';

/**
 * One entrance step: rises 16px and fades in on the shared easing.
 * Reduced motion renders the children plainly — never hidden behind an
 * animation that will not run.
 */
function HeroEnter({
    delay,
    children,
    className,
    as = 'div',
}: {
    delay: number;
    children: ReactNode;
    className?: string;
    /** 'li' keeps the proof strip's grid children as <li>s. */
    as?: 'div' | 'li';
}) {
    const reduce = useReducedMotion() || isReducedMotion();
    if (reduce) {
        return as === 'li' ? (
            <li className={className}>{children}</li>
        ) : (
            <div className={className}>{children}</div>
        );
    }
    const M = as === 'li' ? motion.li : motion.div;
    return (
        <M
            className={className}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease: [...EASE], delay }}
        >
            {children}
        </M>
    );
}

function HeroHeadline({ text, className }: { text: string; className?: string }) {
    const reduce = useReducedMotion() || isReducedMotion();
    const words = text.split(' ');
    if (reduce) return <h1 className={className}>{text}</h1>;
    return (
        <h1 className={className} aria-label={text}>
            {words.map((w, i) => (
                <span key={i} className="inline-block overflow-hidden pb-[0.08em] -mb-[0.08em]" aria-hidden>
                    <motion.span
                        className="inline-block will-change-transform"
                        initial={{ y: '110%', opacity: 0 }}
                        animate={{ y: '0%', opacity: 1 }}
                        transition={{ duration: 0.7, ease: [...EASE], delay: 0.14 + i * 0.06 }}
                    >
                        {w}
                        {i < words.length - 1 ? '\u00A0' : ''}
                    </motion.span>
                </span>
            ))}
        </h1>
    );
}

const PROOF: Array<{ title: string; detail: string }> = [
    { title: 'Free forever', detail: 'every feature, every platform' },
    { title: 'No account', detail: 'no password, no sign-up' },
    // Corrected 28 Nov 2026: the old "2 GiB per file free / 4 GiB with
    // Telegram Premium" was FALSE. The engine splits every file into
    // 1 GiB logical parts (LOGICAL_PART_SIZE in
    // packages/core/src/fileManifest.ts, count uncapped), each into
    // 512 KiB protocol parts, content hashes verify integrity — there is
    // no per-file size limit and multi-GB files work.
    { title: 'No per-file size limit', detail: 'files split into 1 GiB parts · hash-verified' },
    { title: 'Public shares', detail: '100 MB per file · 30-day expiry · revocable' },
    { title: 'Session key stays on your device', detail: 'files travel over MTProto' },
];

export function Hero({ onNavigate }: { onNavigate?: (id: string) => void }) {
    const reduce = useReducedMotion() || isReducedMotion();
    const sectionRef = useRef<HTMLElement | null>(null);
    const visualRef = useRef<HTMLDivElement>(null);
    const [showScene, setShowScene] = useState(false);

    // Round 3 — pinning is desktop-only (>900px) and never under
    // reduced motion. Tracked in state so a resize/orientation change
    // re-evaluates it instead of freezing the first paint's width.
    const [isDesktop, setIsDesktop] = useState(
        () => typeof window === 'undefined' || window.innerWidth > 900,
    );
    useEffect(() => {
        const onResize = () => setIsDesktop(window.innerWidth > 900);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    const pinned = !reduce && isDesktop;

    // Scroll-linked parallax: progress of the hero through the viewport.
    // The section is ~250vh tall on desktop with a sticky 100vh inner,
    // so with offset ['start start', 'end end'] progress 0→1 spans
    // exactly the ~150vh pin (the section's end meeting the viewport's
    // end IS pin release: 250vh − 100vh). Hooks run unconditionally;
    // under reduced motion / mobile the values are simply unused.
    //
    // FINAL FIX (28 Nov 2026) — the offset IS the dolly. The old
    // ['start start', 'end start'] mapped progress 0→1 over the
    // section's full 250vh (motion resolves 'end start' to the section's
    // bottom edge meeting the viewport's TOP), but the pin only lasts
    // 150vh — so at pin release progress was 0.6, the dolly window
    // (0.7–0.92) and 04/inside were unreachable while pinned, and the
    // vault only shrank on screen (door swinging edge-on, camera never
    // moving). 'end end' ends the progress exactly at pin release.
    const { scrollYProgress } = useScroll({
        target: sectionRef as React.RefObject<HTMLElement>,
        offset: ['start start', 'end end'],
    });
    const smoothProgress = useSpring(scrollYProgress, { stiffness: 120, damping: 30, mass: 0.4 });
    // ROUND 5 (29 Nov 2026) — the scene ref reads the RAW
    // scrollYProgress, NOT the spring-smoothed progress. The strip
    // (chapter + readout + rule) already reads RAW, so with the scene
    // on the spring the scene lagged the strip by up to ~0.1 in p
    // during continuous scrolling — the strip could say "inside" while
    // the scene was still mid-dolly, which is part of why the doorway
    // looked smaller than the model predicted. Lenis already smooths
    // wheel input and the scene's own rotation lerp smooths the turn,
    // so the raw value is not jerky. smoothProgress still drives the
    // DOM copy/hint transforms, where the spring's softness belongs.
    const scrollProgressRef = useRef(0);
    useMotionValueEvent(scrollYProgress, 'change', (v) => {
        scrollProgressRef.current = v;
    });
    // Ritual strip (28 Nov 2026 follow-up): the chapter + readout are
    // a pure function of the RAW scroll position, never the spring
    // (see the comment on the handler below). The scene reads the same
    // RAW value now, so strip and scene can never disagree.
    const [ritualChapterId, setRitualChapterId] = useState<RitualChapter>('dial');
    const [dialReadout, setDialReadout] = useState(0);
    // ROUND 5 (29 Nov 2026, bug 5) — the rule fill is piecewise,
    // keyed to the chapters' own right edges. The old linear fill
    // (useTransform [0,1] → ['0%','100%']) lagged the bold chapter
    // by 0.1–0.3 page because the chapters switch at uneven
    // p-boundaries (0.3/0.4/0.7). The stops are measured from the
    // rendered <li>s (right edge / <ol> width) on mount, when the
    // fonts arrive, on resize, and when the chapter changes (the
    // active chapter goes bold, which can shift its width); the
    // fallback is the design-time estimate, used only until the first
    // measurement lands. The fill itself is driven by a MotionValue
    // (no React re-render per scroll frame).
    const stripRef = useRef<HTMLDivElement>(null);
    const ruleStopsRef = useRef<readonly [number, number, number]>([0.3, 0.55, 0.78]);
    const ruleFill = useMotionValue(0);
    const ritualRuleWidth = useTransform(ruleFill, (v) => `${(v * 100).toFixed(2)}%`);
    const measureRuleStops = () => {
        const strip = stripRef.current;
        const ol = strip?.querySelector('.landing-ritual-chapters') as HTMLOListElement | null;
        if (!ol || ol.offsetWidth === 0) return;
        const items = Array.from(ol.querySelectorAll('li'));
        if (items.length < 3) return;
        const stops = items.slice(0, 3).map((li) => {
            const el = li as HTMLElement;
            return (el.offsetLeft + el.offsetWidth) / ol.offsetWidth;
        }) as [number, number, number];
        // Only accept sane, increasing stops — a 0-width layout (jsdom,
        // not yet laid out) would give 0s and must not overwrite the fallback.
        if (stops[0] > 0 && stops[0] < stops[1] && stops[1] < stops[2] && stops[2] < 1) {
            ruleStopsRef.current = stops;
        }
    };
    useEffect(() => {
        if (!pinned) return;
        // ROUND 8 (29 Nov 2026, item d) — the flip-time fill re-set
        // reads the TRUE progress from the section rect, not from
        // Motion's scrollYProgress. The probe16 sweep proved the fill
        // is ~3px accurate at every settled position EXCEPT just past
        // the 03 flip, where it read 218.8px (the p=0.438 value) at a
        // true p of 0.403 (settled scrollY 669) and stayed there for
        // 3s: the wiring fed ritualRuleFill a stale Motion value at
        // the flip. The section rect is ground truth — it can never
        // be ahead of the real scroll position. Falls back to the
        // Motion value when the rect is degenerate (jsdom: no layout).
        const syncFill = () => {
            const rect = sectionRef.current?.getBoundingClientRect();
            const p =
                rect != null
                    ? stripProgressFromSection(rect.top, rect.height, window.innerHeight)
                    : null;
            ruleFill.set(ritualRuleFill(p ?? scrollYProgress.get(), ruleStopsRef.current));
        };
        measureRuleStops();
        // Keep the fill correct on mount / reload-mid-hero too: the
        // scroll handler only fires on change, so a reloaded page
        // sitting mid-pin would otherwise show a 0% fill.
        syncFill();
        const onResize = () => {
            measureRuleStops();
            syncFill();
        };
        window.addEventListener('resize', onResize);
        // The mono font can arrive after first paint and shift the
        // chapter widths — re-measure once it is ready.
        if (typeof document !== 'undefined' && document.fonts?.ready) {
            document.fonts.ready.then(() => {
                measureRuleStops();
                syncFill();
            });
        }
        return () => window.removeEventListener('resize', onResize);
        // Re-measure when the chapter changes: the stops are stable
        // across flips (the active chapter is opacity + colour only —
        // there is no bold weight in the CSS, and the rig's measured
        // stops are identical to ±0.001 whichever chapter is active),
        // but the flip is when the fill must be re-synced from the
        // true scroll position (see syncFill above).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pinned, ritualChapterId]);
    // VISIBILITY FIX (28 Nov 2026) — the readout ticked 45 → 47 at the
    // SAME scroll position, and three scroll passes never reached
    // 04/inside: the strip was driven by the spring-smoothed progress,
    // which keeps settling (and re-emitting) after the scroll stops and
    // lags the real position during fast scrolls, so the chapter flipped
    // after the pin had already released. The chapter + readout are now
    // a pure function of the RAW scroll position: they move only when
    // the visitor actually scrolls, and 04/inside lights while the hero
    // is still pinned.
    useMotionValueEvent(scrollYProgress, 'change', (v) => {
        setRitualChapterId((prev) => {
            const next = ritualChapter(v);
            return prev === next ? prev : next;
        });
        setDialReadout((prev) => {
            const next = vaultDialPose(v).readout;
            return prev === next ? prev : next;
        });
        // The rule fill tracks the same RAW progress, through the
        // piecewise keyframes — so it reaches each chapter's right
        // edge exactly when that chapter activates (bug 5).
        ruleFill.set(ritualRuleFill(v, ruleStopsRef.current));
    });
    // Phased choreography (heroScrollState is the testable form):
    // copy rises/fades out by p 0.35; the visual never moves or fades
    // — the pin release is the exit; the cue fades by p 0.1; the strip
    // fades out over the last 8% of the pin (round 5).
    const copyY = useTransform(smoothProgress, [0, HERO_SCROLL_PHASES.COPY_EXIT_END], [0, -56]);
    const copyOpacity = useTransform(smoothProgress, [0, HERO_SCROLL_PHASES.COPY_EXIT_END], [1, 0]);
    const hintOpacity = useTransform(smoothProgress, [0, HERO_SCROLL_PHASES.HINT_FADE_END], [1, 0]);
    const stripOpacity = useTransform(
        scrollYProgress,
        [HERO_SCROLL_PHASES.STRIP_FADE_START, 1],
        [1, 0],
    );

    useEffect(() => {
        if (reduce) return;
        if (!isDesktop) return;
        if (!('IntersectionObserver' in window)) return;
        const el = visualRef.current;
        if (!el) return;
        const io = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setShowScene(true);
                    io.disconnect();
                }
            },
            { rootMargin: '200px' },
        );
        io.observe(el);
        return () => io.disconnect();
    }, [reduce, isDesktop]);

    return (
        <>
            <section
                ref={sectionRef}
                className="landing-hero"
                data-pinned={pinned}
                aria-labelledby="hero-heading"
            >
                <div className="landing-hero-inner">
                    <motion.div
                        data-testid="hero-copy"
                        className="landing-hero-copy"
                        style={pinned ? { y: copyY, opacity: copyOpacity } : undefined}
                    >
                        <HeroEnter delay={0.05}>
                            <p className="landing-eyebrow">Free forever · No account · Your files, your drive</p>
                        </HeroEnter>
                        <HeroHeadline text={HEADLINE} className="landing-headline" />
                        <HeroEnter delay={0.55}>
                            <p className="landing-subhead">
                                HCloud turns your own storage into a real drive — files, folders,
                                previews and share links on the web, Android and Windows. No account,
                                no password, no storage bill.
                            </p>
                        </HeroEnter>
                        <HeroEnter delay={0.68}>
                            <div className="landing-ctas">
                                <Link to="/app" className="btn-primary landing-cta-primary">
                                    Open Web App
                                </Link>
                                <a
                                    href="#platforms"
                                    className="btn-sm-ghost landing-cta-secondary"
                                    onClick={(e) => {
                                        if (onNavigate) {
                                            e.preventDefault();
                                            onNavigate('platforms');
                                        }
                                    }}
                                >
                                    Download for Windows / Android
                                </a>
                            </div>
                        </HeroEnter>
                        <HeroEnter delay={0.8}>
                            <p className="landing-trust">Free · No credit card · Sign in with Telegram</p>
                        </HeroEnter>
                    </motion.div>
                    <div ref={visualRef} data-testid="hero-visual" className="landing-hero-visual">
                        <div className="landing-hero-visual-motion">
                            <HeroEnter delay={0.3} className="landing-hero-visual-enter">
                                {showScene ? (
                                    <Suspense fallback={<HeroPoster />}>
                                        <VaultScene scrollProgressRef={scrollProgressRef} />
                                    </Suspense>
                                ) : (
                                    <HeroPoster />
                                )}
                            </HeroEnter>
                        </div>
                    </div>
                    {/* Round 3 — the cue lives INSIDE the sticky inner,
                        absolutely positioned at its foot: in the old
                        layout it sat below the inner in flow, which
                        would put it a viewport down once the inner
                        pins. Desktop only, fades by p 0.1. */}
                    {pinned && (
                        <motion.p
                            data-testid="hero-scroll-hint"
                            className="landing-scroll-hint"
                            style={{ opacity: hintOpacity }}
                            aria-hidden="true"
                        >
                            <span className="landing-scroll-hint-track">
                                <span className="landing-scroll-hint-dot" />
                            </span>
                            Scroll
                        </motion.p>
                    )}
                    {/* Ritual follow-up (28 Nov 2026) — the mono chapter
                        instrument: the pinned scroll's four beats
                        (01 / dial — 02 / bolts — 03 / open — 04 / inside)
                        with the dial readout ticking 24 → 07 → 61 and a
                        thin pine progress rule. It is the pin's visible
                        progress signal: it stays through the whole pin
                        (unlike the copy, which leaves by p 0.35) and
                        never renders where there is no pin — no strip
                        under reduced motion or on mobile. The chapter +
                        readout come from the same pure vaultRitual state
                        the 3D scene applies, so strip and scene agree. */}
                    {pinned && (
                        <motion.div
                            ref={stripRef}
                            data-testid="hero-ritual-strip"
                            className="landing-ritual-strip"
                            aria-label="Vault opening: dial, bolts, open, inside"
                            style={{ opacity: stripOpacity }}
                        >
                            <ol className="landing-ritual-chapters">
                                {RITUAL_CHAPTERS.map((c) => (
                                    <li
                                        key={c.id}
                                        data-chapter={c.id}
                                        aria-current={ritualChapterId === c.id ? 'step' : undefined}
                                        className={ritualChapterId === c.id ? 'is-active' : undefined}
                                    >
                                        <span className="landing-ritual-num">{c.num}</span>
                                        <span className="landing-ritual-label">/ {c.label}</span>
                                        {c.id === 'dial' && (
                                            <span className="landing-ritual-readout">
                                                {String(dialReadout).padStart(2, '0')}
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ol>
                            <div className="landing-ritual-rule" aria-hidden="true">
                                <motion.span style={{ width: ritualRuleWidth }} />
                            </div>
                        </motion.div>
                    )}
                </div>
            </section>
            {/* Round 3 — the proof strip is a sibling of the pinned
                section, not a child of it: inside the 250vh section it
                would slide up over the sticky hero mid-pin. After the
                section it arrives exactly as the pin releases. Copy
                unchanged. */}
            <div className="landing-proof" data-testid="proof-strip" aria-label="Facts about HCloud">
                <ul className="landing-proof-list">
                    {PROOF.map(({ title, detail }, i) => (
                        <HeroEnter key={title} as="li" delay={0.9 + i * 0.07} className="landing-proof-item">
                            <span className="landing-proof-title">{title}</span>
                            <span className="landing-proof-detail">{detail}</span>
                        </HeroEnter>
                    ))}
                </ul>
            </div>
        </>
    );
}
