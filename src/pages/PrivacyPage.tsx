import { Link } from 'react-router-dom';
import { Logo } from '@/components/Brand';

/**
 * Privacy page — the /privacy route (PLAN §2).
 *
 * Plain language, no invented claims. The honest facts:
 * - We collect nothing: no analytics, no ads, no account, no tracking.
 * - Files live in the visitor's own Telegram cloud storage; HCloud runs
 *   no servers of its own.
 * - Files travel over MTProto (encrypted in transit) but are NOT
 *   end-to-end encrypted — Telegram stores them as it stores any file.
 * - The Telegram session key stays on this device only. It is encrypted
 *   at rest when a PIN is set in Settings (AES-256-GCM, PBKDF2 600,000
 *   iterations, shipped 28 Nov 2026); without a PIN it is stored in the
 *   clear, and the page says so instead of implying otherwise.
 * - No backups by us; deleting a file and emptying Trash is a hard delete.
 * - HCloud is not affiliated with Telegram.
 */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mt-10">
            <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--hc-text)]">
                {title}
            </h2>
            <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-[var(--hc-text-2)]">
                {children}
            </div>
        </section>
    );
}

export function PrivacyPage() {
    return (
        <div className="min-h-screen bg-[var(--hc-bg)]">
            <header className="border-b border-[var(--hc-border)]">
                <div className="mx-auto flex max-w-2xl items-center justify-between px-6 py-4">
                    <Link to="/" aria-label="HCloud home">
                        <Logo size={30} />
                    </Link>
                    <Link
                        to="/"
                        className="text-sm text-[var(--hc-text-2)] underline-offset-4 hover:text-[var(--hc-text)] hover:underline"
                    >
                        Back to home
                    </Link>
                </div>
            </header>
            <main className="mx-auto max-w-2xl px-6 pb-20 pt-12">
                <p className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                    Privacy
                </p>
                <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight text-[var(--hc-text)]">
                    Your files are yours. We collect nothing.
                </h1>
                <p className="mt-4 text-[15px] leading-relaxed text-[var(--hc-text-2)]">
                    HCloud is a personal cloud drive that uses your own cloud
                    storage. There is no HCloud account, no password, and no
                    server of ours holding your files. This page says plainly
                    what happens to your data — and what does not.
                </p>
                <p className="mt-2 font-mono text-xs text-[var(--hc-text-3)]">
                    Last updated 28 November 2026.
                </p>

                <Section title="What we collect">
                    <p>
                        Nothing. HCloud collects no personal data, runs no
                        analytics, shows no ads, and sets no tracking cookies.
                        There is no account to create and no sign-up form, so
                        there is nothing for us to store about you — not your
                        name, not your email, not your usage.
                    </p>
                </Section>

                <Section title="Where your files live">
                    <p>
                        In your own cloud storage. When you upload a
                        file in HCloud, it is stored in your storage, and
                        HCloud reads it back for you. HCloud adds no second
                        copy anywhere else.
                    </p>
                    <p>
                        We run no servers of our own. The website is static
                        hosting; there is no database, no file store and no
                        backup of yours on our side, because there is no
                        &ldquo;our side&rdquo; that holds files.
                    </p>
                </Section>

                <Section title="How your files travel">
                    <p>
                        Between your device and your storage, files travel over
                        MTProto, an encrypted protocol. Your files
                        are not end-to-end encrypted: your storage provider
                        stores them as it stores any file you send, and holds
                        the keys. Anyone who can open your account can
                        open your files — protect your account
                        accordingly.
                    </p>
                </Section>

                <Section title="Your session key">
                    <p>
                        Signing in creates a session key. That
                        key is stored only on this device, and it never leaves
                        this device — it is never sent to us, because there is
                        nowhere to send it to.
                    </p>
                    <p>
                        PIN protection is available now. Set a PIN in
                        Settings and the session key is encrypted where it
                        is stored on this device (AES-256-GCM, PBKDF2
                        600,000 iterations). A reload asks for the PIN, a
                        wrong PIN stays locked, and if you lose the PIN you
                        sign in again with the QR code. Until you set a
                        PIN, anyone who can read your device&rsquo;s stored
                        data could reuse your session — so keep your device
                        locked, and sign out on any device you stop using.
                    </p>
                </Section>

                <Section title="Backups and deleting">
                    <p>
                        We make no backups of your files or your session. If
                        you delete a file in HCloud and empty the Trash, it is
                        deleted from your storage too — a hard delete,
                        for good, with no copy kept by us. There is no way for
                        us to recover it afterwards, because we never had it.
                    </p>
                </Section>

                <Section title="Share links">
                    <p>
                        If you share a file with a public link, anyone with
                        that link can open the file — up to 100 MB per file —
                        until the link expires after 30 days or you revoke it.
                        Only share links to files you are happy for strangers
                        to see if the link leaks.
                    </p>
                </Section>

                <Section title="Telegram">
                    <p>
                        HCloud is not affiliated with Telegram. Telegram is a
                        separate service with its own privacy policy. There
                        is no per-file size limit here: HCloud splits every
                        file into 1 GiB parts and verifies each part by
                        content hash. If the service is unreachable, HCloud
                        cannot reach your files either — they stay safe in
                        your storage until it is back.
                    </p>
                </Section>

                <footer className="mt-14 border-t border-[var(--hc-border)] pt-6">
                    <p className="text-sm leading-relaxed text-[var(--hc-text-3)]">
                        HCloud is not affiliated with Telegram. Questions
                        about this page? There is no support inbox to write
                        to — that, too, is on purpose: no inbox means no
                        personal data collected.
                    </p>
                    <Link
                        to="/"
                        className="mt-4 inline-block text-sm font-medium text-[var(--hc-accent)] underline-offset-4 hover:underline"
                    >
                        Back to home
                    </Link>
                </footer>
            </main>
        </div>
    );
}
