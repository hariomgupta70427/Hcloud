import { Link } from 'react-router-dom';
import { Logo } from '@/components/Brand';

/**
 * Landing footer.
 *
 * Every link resolves to a real route or a real on-page anchor — there is
 * no dead link anywhere. Changelog has no page yet, so it is plain text
 * with a "Soon" note, not a link to nowhere.
 *
 * The legal line is the honest privacy note in one sentence: files live
 * in your Telegram, we run no servers — plus the required affiliation
 * disclaimer.
 */

export function LandingFooter() {
    return (
        <footer className="border-t border-[var(--hc-border)] bg-[var(--hc-surface)]">
            <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-14 sm:grid-cols-[1.4fr_1fr_1fr_1.4fr]">
                <div>
                    <Link to="/" aria-label="HCloud home">
                        <Logo size={30} />
                    </Link>
                    <p className="mt-4 max-w-xs text-sm leading-relaxed text-[var(--hc-text-2)]">
                        Your own cloud. A personal drive with no
                        account, no password, and no storage bill.
                    </p>
                </div>
                <nav aria-label="Product">
                    <h3 className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                        Product
                    </h3>
                    <ul className="mt-4 space-y-2.5 text-sm">
                        <li>
                            <Link to="/app" className="text-[var(--hc-text-2)] hover:text-[var(--hc-text)] hover:underline underline-offset-4">
                                Web app
                            </Link>
                        </li>
                        <li>
                            <a href="#platforms" className="text-[var(--hc-text-2)] hover:text-[var(--hc-text)] hover:underline underline-offset-4">
                                Android
                            </a>
                        </li>
                        <li>
                            <a href="#platforms" className="text-[var(--hc-text-2)] hover:text-[var(--hc-text)] hover:underline underline-offset-4">
                                Windows
                            </a>
                        </li>
                        <li className="flex items-center gap-2 text-[var(--hc-text-2)]">
                            Changelog
                            <span className="rounded-full border border-[var(--hc-border)] bg-[var(--hc-surface-2)] px-2 py-0.5 text-[11px] text-[var(--hc-text-3)]">
                                Soon
                            </span>
                        </li>
                    </ul>
                </nav>
                <nav aria-label="Resources">
                    <h3 className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                        Resources
                    </h3>
                    <ul className="mt-4 space-y-2.5 text-sm">
                        <li>
                            <a href="#faq" className="text-[var(--hc-text-2)] hover:text-[var(--hc-text)] hover:underline underline-offset-4">
                                Help / FAQ
                            </a>
                        </li>
                        <li>
                            <Link to="/privacy" className="text-[var(--hc-text-2)] hover:text-[var(--hc-text)] hover:underline underline-offset-4">
                                Privacy
                            </Link>
                        </li>
                        <li>
                            <a href="#pricing" className="text-[var(--hc-text-2)] hover:text-[var(--hc-text)] hover:underline underline-offset-4">
                                Pricing
                            </a>
                        </li>
                    </ul>
                </nav>
                <div>
                    <h3 className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                        Legal
                    </h3>
                    <p className="mt-4 text-sm leading-relaxed text-[var(--hc-text-2)]">
                        We run no servers of our own. Your files live in your
                        own storage, and we collect no data about you.{' '}
                        <Link to="/privacy" className="text-[var(--hc-accent)] hover:underline underline-offset-4">
                            Read the full privacy page
                        </Link>
                        .
                    </p>
                </div>
            </div>
            <div className="border-t border-[var(--hc-border)]">
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-6 py-5 text-xs text-[var(--hc-text-3)] sm:flex-row sm:items-center sm:justify-between">
                    <p>© 2026 HCloud. Free forever — every feature, every platform.</p>
                    <p>HCloud is not affiliated with Telegram.</p>
                </div>
            </div>
        </footer>
    );
}
