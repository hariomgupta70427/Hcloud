import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, Monitor, Moon, Sun, X } from 'lucide-react';
import { Logo } from '@/components/Brand';
import { useOptionalTheme } from '@/components/ThemeProvider';

/**
 * Track B — sticky landing nav (Phase 1).
 *
 * Minimal: brand left, four anchor links, one pine "Open Web App" button
 * right. Mobile gets a hamburger, never a mega-menu. Anchor clicks go
 * through `onNavigate` when the landing page supplies it (Lenis scrollTo
 * when smooth scroll is active, native smooth scroll otherwise); without
 * it they are plain anchors.
 *
 * Theme switcher (landing rework, 28 Nov 2026): a Sun/Moon/Monitor icon
 * button cycling Light → Dark → System, reusing the existing ThemeProvider
 * — no second theme system. It renders in the desktop nav actions and in
 * the mobile menu. `useOptionalTheme` is the non-throwing hook (same
 * reason as SettingsDialog: the nav also renders standalone in tests,
 * where there is no provider); without one it falls back to localStorage
 * + the document class so the button never crashes.
 */

const LINKS: Array<{ id: string; label: string }> = [
    { id: 'features', label: 'Features' },
    { id: 'how-it-works', label: 'How it works' },
    { id: 'platforms', label: 'Platforms' },
    { id: 'faq', label: 'FAQ' },
];

type ThemeChoice = 'light' | 'dark' | 'system';

const THEME_NEXT: Record<ThemeChoice, ThemeChoice> = {
    light: 'dark',
    dark: 'system',
    system: 'light',
};
const THEME_LABEL: Record<ThemeChoice, string> = {
    light: 'Light',
    dark: 'Dark',
    system: 'System',
};
const THEME_ICON = { light: Sun, dark: Moon, system: Monitor } as const;

const STORAGE_KEY = 'hcloud-theme';

/** Resolve a stored choice to the class the document carries. Mirrors ThemeProvider. */
function applyThemeChoice(choice: ThemeChoice) {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    const resolved =
        choice === 'system'
            ? window.matchMedia('(prefers-color-scheme: dark)').matches
                ? 'dark'
                : 'light'
            : choice;
    root.classList.add(resolved);
}

function ThemeSwitcher({ desktop }: { desktop?: boolean }) {
    const themeApi = useOptionalTheme();
    const [fallbackTheme, setFallbackTheme] = useState<ThemeChoice>(() => {
        if (typeof window === 'undefined') return 'light';
        return (localStorage.getItem(STORAGE_KEY) as ThemeChoice) || 'light';
    });
    const theme: ThemeChoice = themeApi?.theme ?? fallbackTheme;
    const Icon = THEME_ICON[theme];
    const next = THEME_NEXT[theme];

    const cycle = () => {
        if (themeApi) {
            themeApi.setTheme(next);
            return;
        }
        // No provider (standalone render): persist + apply directly.
        localStorage.setItem(STORAGE_KEY, next);
        setFallbackTheme(next);
        applyThemeChoice(next);
    };

    return (
        <button
            type="button"
            className={`landing-nav-theme${desktop ? ' landing-nav-theme-desktop' : ''}`}
            aria-label={`Theme: ${THEME_LABEL[theme]} — switch to ${THEME_LABEL[next]}`}
            title={`Theme: ${THEME_LABEL[theme]}`}
            onClick={cycle}
        >
            <Icon size={18} aria-hidden />
        </button>
    );
}

export function LandingNav({ onNavigate }: { onNavigate?: (id: string) => void }) {
    const [open, setOpen] = useState(false);

    const handleAnchor = (id: string) => (e: React.MouseEvent) => {
        setOpen(false);
        if (onNavigate) {
            e.preventDefault();
            onNavigate(id);
        }
        // Without onNavigate the anchor behaves natively.
    };

    return (
        <header className="landing-nav">
            <div className="landing-nav-inner">
                <Link to="/" className="landing-nav-brand" aria-label="HCloud home">
                    <Logo size={30} />
                </Link>
                <nav className="landing-nav-links" aria-label="Sections">
                    {LINKS.map(({ id, label }) => (
                        <a key={id} href={`#${id}`} onClick={handleAnchor(id)}>
                            {label}
                        </a>
                    ))}
                </nav>
                <div className="landing-nav-actions">
                    <ThemeSwitcher desktop />
                    <Link to="/app" className="btn-primary landing-nav-cta">
                        Open Web App
                    </Link>
                    <button
                        type="button"
                        className="landing-nav-toggle"
                        aria-label={open ? 'Close menu' : 'Open menu'}
                        aria-expanded={open}
                        onClick={() => setOpen((v) => !v)}
                    >
                        {open ? <X size={18} aria-hidden /> : <Menu size={18} aria-hidden />}
                    </button>
                </div>
            </div>
            {open && (
                <nav className="landing-nav-mobile" aria-label="Sections">
                    {LINKS.map(({ id, label }) => (
                        <a key={id} href={`#${id}`} onClick={handleAnchor(id)}>
                            {label}
                        </a>
                    ))}
                    <Link to="/app" className="btn-primary">
                        Open Web App
                    </Link>
                    <div className="landing-nav-mobile-theme">
                        <span>Theme</span>
                        <ThemeSwitcher />
                    </div>
                </nav>
            )}
        </header>
    );
}
