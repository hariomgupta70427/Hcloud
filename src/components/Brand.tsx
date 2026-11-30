import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/components/ThemeProvider';

/**
 * Shared brand primitives for the marketing + auth surfaces.
 *
 * The logo mark is a vector conversion of the file Hariom supplied on
 * 27 Nov 2026 (`Glossy_Gradient_Cloud_H_Logo.webp`): a glossy blue ->
 * purple gradient cloud with a bold white H cut through it and a purple
 * lightning bolt below. He ended the logo rounds with "forget it, convert
 * that file into svg and use that as logo" — so this is his file, redrawn
 * as vectors, gradients included. The earlier "no purple gradient" rule
 * does NOT apply to the logo any more; it still applies to the rest of
 * the UI (see designIdentity.test.ts).
 *
 * Geometry was traced from the file itself (sharp pixel scans): the cloud
 * outline row by row, the white H runs inside the cloud, the purple bolt
 * runs inside and below the cloud. Gradient stops were sampled from the
 * file: top dome #29B0FE / #41BBFD, mid #0085FD / #018BFE, deep bottom
 * #0332CC / #0D1DC8, right violet #5A2DFC / #603CF7; bolt #3A1CBE ->
 * #6920E2. The white background is removed — the mark is transparent, so
 * it sits on light paper and dark ink alike. The viewBox (0 0 120 100)
 * holds the whole mark with padding on every side: the bolt tip
 * (22.7, 95.6) is inside it, nothing is clipped at any size.
 *
 * The mark is 6:5 wide, so the svg element is too (height = size * 5/6),
 * not square — the old 48x48 square box would letterbox it.
 */

const CLOUD_PATH =
    'M 60 2 C 70 2, 78 3.5, 83 7 C 88 10.5, 92 15, 95 20 C 97 23, 98 25, 97 27 C 95 29, 90 28, 87 29.5 C 88 31, 94 31, 100 33 C 107 35, 112 39, 114.5 44 C 117 49, 117.8 53, 117.5 57 C 117 63, 115 68, 110.5 71 C 107 73.5, 104 74, 100 74 L 20 74 C 15 74, 11 72.5, 8.5 69 C 5.5 65.5, 3.5 61, 2.8 56 C 2 51, 2.5 45, 5 40 C 7.5 35.5, 12 32.5, 17 31.5 C 21 30.5, 25 29.5, 27.5 28 C 29 26.5, 30 24.5, 31 22 C 32.5 18.5, 35 15, 38.5 12 C 41 9, 45 5.5, 49.5 4 C 53 3, 56.5 2, 60 2 Z';

const BOLT_PATH =
    'M 63.3 57.3 C 48 61, 38.5 67.5, 34.5 74.7 C 30.5 80.5, 26.5 88, 22.7 95.6 C 30 87, 40 80, 47.5 74.7 C 54 68.5, 60.5 62, 63.3 57.3 Z';

const H_PATH =
    'M 57 24.4 L 55 32.3 L 53.5 35.3 L 51.8 38.4 L 50.3 41.4 L 49.1 43.7 L 73.1 43.7 L 75.9 38.4 L 79.4 32.3 L 87 30 L 94.7 32.3 L 92.3 35.3 L 90.7 38.4 L 89.1 41.4 L 87.7 43.7 L 82.8 53.5 L 79.4 59.6 L 76.8 62.6 L 73 65.7 L 67.1 68.7 L 54.2 72.4 L 56.4 65.7 L 59.8 62.6 L 63.3 59.6 L 66.8 56.5 L 68.4 53.5 L 43.9 53.5 L 43.8 56.5 L 42.1 59.6 L 41.2 56.5 L 40.6 53.5 L 38 47.5 L 36 44.4 L 38.5 41.4 L 41 38.4 L 43.9 35.3 L 47.1 32.3 Z';

export function LogoMark({ size = 34 }: { size?: number }) {
    return (
        <svg
            width={size}
            height={Math.round((size * 100) / 120)}
            viewBox="0 0 120 100"
            fill="none"
            aria-hidden="true"
            className="hc-logo-mark shrink-0"
        >
            <defs>
                <linearGradient id="hc-cloud" x1="0.15" y1="0" x2="0.35" y2="1">
                    <stop offset="0" stopColor="#41BCFE" />
                    <stop offset="0.32" stopColor="#0085FD" />
                    <stop offset="0.6" stopColor="#0B4BE8" />
                    <stop offset="1" stopColor="#0D1DC8" />
                </linearGradient>
                <radialGradient id="hc-violet" cx="0.95" cy="0.6" r="0.62">
                    <stop offset="0" stopColor="#6A3DF8" stopOpacity="0.9" />
                    <stop offset="0.55" stopColor="#5A2DFC" stopOpacity="0.5" />
                    <stop offset="1" stopColor="#5A2DFC" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="hc-sheen" cx="0.52" cy="0.06" r="0.55">
                    <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.38" />
                    <stop offset="0.6" stopColor="#FFFFFF" stopOpacity="0.12" />
                    <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="hc-bolt" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#3A1CBE" />
                    <stop offset="0.55" stopColor="#6920E2" />
                    <stop offset="1" stopColor="#7E22E8" />
                </linearGradient>
                <clipPath id="hc-cloud-clip">
                    <path d={CLOUD_PATH} />
                </clipPath>
            </defs>
            <path d={CLOUD_PATH} fill="url(#hc-cloud)" />
            <path d={CLOUD_PATH} fill="url(#hc-violet)" />
            <path d={CLOUD_PATH} fill="url(#hc-sheen)" />
            <ellipse cx="58" cy="12" rx="32" ry="11" fill="#FFFFFF" opacity="0.16" clipPath="url(#hc-cloud-clip)" />
            <path d={BOLT_PATH} fill="url(#hc-bolt)" />
            <path d={H_PATH} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="0.5" strokeLinejoin="round" />
        </svg>
    );
}

export function Logo({ size = 34, wordmark = true }: { size?: number; wordmark?: boolean }) {
    return (
        <span className="hc-logo inline-flex items-center gap-2.5">
            <LogoMark size={size} />
            {wordmark && <span className="hc-wordmark">HCloud</span>}
        </span>
    );
}

/** Light/dark toggle — cycles light -> dark -> system is overkill; a two-state toggle. */
export function ThemeToggle({ className = '' }: { className?: string }) {
    const { resolvedTheme, setTheme, theme } = useTheme();
    const isDark = resolvedTheme === 'dark';
    return (
        <button
            type="button"
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'system' ? 'Theme follows your system' : `Theme: ${theme}`}
            onClick={() => setTheme(isDark ? 'light' : 'dark')}
            className={`icon-btn hc-theme-toggle ${className}`}
        >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
    );
}
