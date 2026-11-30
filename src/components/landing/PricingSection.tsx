import { Check } from 'lucide-react';
import { Reveal } from '@/components/landing/reveal';

/**
 * Pricing — one wide card, NOT a tier table (PLAN §2, LANDING-RESEARCH.md §7).
 *
 * There is no paid tier, no account to create, and no price — so there is
 * nothing to compare, no "most popular" badge, and no upgrade button.
 * There is no per-file size cap either: files are split into 1 GiB parts
 * and verified by content hash, so your Telegram storage is the limit.
 */

const INCLUDED = [
    'Every feature — files, previews, the media player, share links, Trash, search, and sync across devices',
    'Every platform — the web app today, Android and Windows when they ship',
    'No account to create, no password, no sign-up form',
    'No ads, no analytics, no tracking',
    'Your own storage is the limit — no per-file size cap: files are split into 1 GiB parts and verified by content hash',
    'Public share links up to 100 MB per file, expiring after 30 days, revocable any time',
];

export function PricingSection() {
    return (
        <section id="pricing" className="mx-auto w-full max-w-6xl px-6 py-20">
            <Reveal>
                <p className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                    Pricing
                </p>
                <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[var(--hc-text)] sm:text-4xl">
                    Free forever
                </h2>
            </Reveal>
            <div className="mt-8 rounded-xl border border-[var(--hc-border)] bg-[var(--hc-surface)] p-8 sm:p-10">
                <p className="font-display text-2xl font-semibold leading-snug tracking-tight text-[var(--hc-text)] sm:text-3xl">
                    Free forever — every feature, every platform, no storage
                    cap from us.
                </p>
                <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--hc-text-2)]">
                    There is no paid tier. Your files live in your own
                    storage, so there is no storage bill from us either — your
                    own storage is the limit.
                </p>
                <ul className="mt-8 grid gap-3 sm:grid-cols-2">
                    {INCLUDED.map((item) => (
                        <li key={item} className="flex items-start gap-2.5 text-sm leading-relaxed text-[var(--hc-text-2)]">
                            <Check
                                size={16}
                                className="mt-0.5 shrink-0 text-[var(--hc-accent)]"
                                aria-hidden
                            />
                            {item}
                        </li>
                    ))}
                </ul>
            </div>
        </section>
    );
}
