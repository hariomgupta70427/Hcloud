import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Globe, Monitor, Smartphone } from 'lucide-react';
import { Reveal } from '@/components/landing/reveal';

/**
 * Platforms / Download — the conversion section (PLAN §2).
 *
 * Three equal cards: Web (live now), Android APK and Windows EXE, each
 * with a direct download link to the GitHub release assets (v1.2.4).
 * LANDING-RESEARCH.md §7 forbids printing a version, size or checksum
 * until the first binaries exist — so the visible copy carries none of
 * those; the release tag lives in the download hrefs only. The Windows
 * builds are unsigned, so the card says so plainly with the SmartScreen
 * path, and the APK note says it installs over v1.2.x with no uninstall.
 * The only working link in the whole section besides the downloads is
 * the Web card → /app.
 *
 * The visitor's OS is auto-detected from navigator.userAgent (Android /
 * Windows / anything else → Web) and that card is highlighted with a
 * "Recommended for you" tag and ordered first in the DOM, so on phones —
 * where the cards stack — the recommended one is on top.
 */

export type PlatformKey = 'web' | 'android' | 'windows';

export function detectPlatform(userAgent: string): PlatformKey {
    const ua = userAgent.toLowerCase();
    if (ua.includes('android')) return 'android';
    if (ua.includes('windows nt') || ua.includes('win32') || ua.includes('win64')) return 'windows';
    return 'web';
}

/** Direct download links — GitHub release v1.2.4, the permanent home for
 * the binaries. The release is created by the release step (assets built
 * by the rebuild track); until it exists these hrefs 404. Never point
 * them at expiring remote-storage URLs. */
export const DOWNLOAD_URLS = {
    androidApk:
        'https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Android-v1.2.4.apk',
    windowsSetup:
        'https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Windows-Setup-v1.2.4.exe',
    windowsPortable:
        'https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Windows-Portable-v1.2.4.exe',
} as const;

interface DownloadLink {
    label: string;
    href: string;
    primary?: boolean;
}

interface PlatformCard {
    key: PlatformKey;
    heading: string;
    icon: React.ReactNode;
    tagline: string;
    body: string;
    links?: DownloadLink[];
    note?: string;
}

const CARDS: PlatformCard[] = [
    {
        key: 'web',
        heading: 'Web app',
        icon: <Globe size={20} aria-hidden />,
        tagline: 'Open in browser, no install',
        body: 'The full drive, right in your browser. Nothing to install and nothing to set up — sign in with Telegram and your files are there.',
    },
    {
        key: 'android',
        heading: 'Android APK',
        icon: <Smartphone size={20} aria-hidden />,
        tagline: 'Direct .apk download, sideloaded',
        body: 'The same drive as an app on your phone, installed straight from here — not on Google Play. Sign in once with Telegram.',
        links: [{ label: 'Download for Android', href: DOWNLOAD_URLS.androidApk, primary: true }],
        note: 'Installs over v1.2.x — no need to uninstall first.',
    },
    {
        key: 'windows',
        heading: 'Windows',
        icon: <Monitor size={20} aria-hidden />,
        tagline: 'Windows 10 and 11, direct download',
        body: 'The same drive on your PC, plus a sync folder that keeps a copy of your files on your computer.',
        links: [
            { label: 'Download Windows installer', href: DOWNLOAD_URLS.windowsSetup, primary: true },
            { label: 'Download Windows portable', href: DOWNLOAD_URLS.windowsPortable },
        ],
        note: 'The Windows builds are unsigned, so SmartScreen may warn — choose “More info” → “Run anyway”.',
    },
];

export function DownloadSection() {
    const detected = useMemo(
        () => (typeof navigator === 'undefined' ? 'web' : detectPlatform(navigator.userAgent)),
        []
    );
    const ordered = useMemo(() => {
        const rest = CARDS.filter((c) => c.key !== detected);
        const first = CARDS.find((c) => c.key === detected) ?? CARDS[0];
        return [first, ...rest];
    }, [detected]);

    return (
        <section id="platforms" className="mx-auto w-full max-w-6xl px-6 py-20">
            <Reveal>
                <p className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                    Platforms
                </p>
                <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[var(--hc-text)] sm:text-4xl">
                    Get HCloud on every device
                </h2>
                <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[var(--hc-text-2)]">
                    One drive, three ways in. The web app works today, and
                    the phone and desktop apps are ready to download below.
                </p>
            </Reveal>
            <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
                {ordered.map((card) => {
                    const isRecommended = card.key === detected;
                    const isLive = card.key === 'web';
                    return (
                        <article
                            key={card.key}
                            className={`flex flex-col rounded-xl border bg-[var(--hc-surface)] p-6 ${
                                isRecommended
                                    ? 'border-[var(--hc-accent-border)] shadow-[var(--hc-shadow)]'
                                    : 'border-[var(--hc-border)]'
                            }`}
                        >
                            <div className="flex items-start justify-between gap-3">
                                <span className="grid size-10 place-items-center rounded-lg border border-[var(--hc-border)] bg-[var(--hc-surface-2)] text-[var(--hc-text)]">
                                    {card.icon}
                                </span>
                            </div>
                            <div className="mt-4 flex flex-wrap items-center gap-2">
                                <h3 className="font-display text-xl font-semibold tracking-tight text-[var(--hc-text)]">
                                    {card.heading}
                                </h3>
                                {isRecommended && (
                                    <span className="rounded-full bg-[var(--hc-accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--hc-accent)]">
                                        Recommended for you
                                    </span>
                                )}
                            </div>
                            <p className="mt-1 text-sm font-medium text-[var(--hc-text-2)]">
                                {card.tagline}
                            </p>
                            <p className="mt-3 flex-1 text-sm leading-relaxed text-[var(--hc-text-2)]">
                                {card.body}
                            </p>
                            {isLive ? (
                                <Link
                                    to="/app"
                                    className="mt-6 inline-flex items-center justify-center rounded-lg bg-[var(--hc-ink)] px-4 py-2.5 text-sm font-semibold text-[var(--hc-on-ink)] transition hover:brightness-110"
                                >
                                    Open web app
                                </Link>
                            ) : (
                                <div className="mt-6 flex flex-col gap-2">
                                    {card.links?.map((link) => (
                                        <a
                                            key={link.href}
                                            href={link.href}
                                            className={
                                                link.primary
                                                    ? 'inline-flex items-center justify-center rounded-lg bg-[var(--hc-ink)] px-4 py-2.5 text-sm font-semibold text-[var(--hc-on-ink)] transition hover:brightness-110'
                                                    : 'inline-flex items-center justify-center rounded-lg border border-[var(--hc-border)] bg-[var(--hc-surface-2)] px-4 py-2.5 text-sm font-semibold text-[var(--hc-text)] transition hover:brightness-105'
                                            }
                                        >
                                            {link.label}
                                        </a>
                                    ))}
                                    {card.note && (
                                        <p className="mt-1 text-xs leading-relaxed text-[var(--hc-text-3)]">
                                            {card.note}
                                        </p>
                                    )}
                                </div>
                            )}
                        </article>
                    );
                })}
            </div>
        </section>
    );
}
