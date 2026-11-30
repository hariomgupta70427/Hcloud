import { useEffect, useRef, useState } from 'react';
import { LayoutGrid, List, Moon, Rows3, Search, Settings, Sun, MoreVertical } from 'lucide-react';
import { useTheme } from '@/components/ThemeProvider';
import type { Density } from '@/pages/filesView';

/**
 * The mobile header overflow menu (v1.2.2, issue 5).
 *
 * The phone top bar held seven controls (breadcrumb, search, view toggle,
 * Search ⌘K, Density, Settings, theme, avatar) in ~390px — the search
 * squeezed to "Se…". On a phone the bar is now one row (search + avatar +
 * this menu), and everything else lives here: view, Search all files,
 * density, Settings, theme. One menu, real actions, no dead entries.
 *
 * The pattern is HeaderProfileMenu's (outside mousedown + Escape close,
 * `role="menu"` popup, `aria-expanded` on the trigger); the popup reuses
 * the profile menu's item styling so the two menus are one look. The menu
 * is rendered by FilesPage only where the desktop controls hide (≤640px,
 * via CSS) — on desktop the controls stay inline and this trigger is
 * hidden.
 */
export interface TopActionsMenuProps {
    viewMode: 'list' | 'grid';
    onViewMode: (mode: 'list' | 'grid') => void;
    onSearchAll: () => void;
    density: Density;
    onDensity: () => void;
    onSettings: () => void;
}

export function TopActionsMenu({
    viewMode,
    onViewMode,
    onSearchAll,
    density,
    onDensity,
    onSettings,
}: TopActionsMenuProps) {
    const { resolvedTheme, setTheme } = useTheme();
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (target && menuRef.current?.contains(target)) return;
            if (target && buttonRef.current?.contains(target)) return;
            setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setOpen(false);
                buttonRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const closeAnd = (fn: () => void) => () => {
        setOpen(false);
        fn();
    };

    const isDark = resolvedTheme === 'dark';

    return (
        <div className="hc-top-menu" ref={menuRef}>
            <button
                type="button"
                ref={buttonRef}
                className="icon-btn hc-top-menu-btn"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={open ? 'Close options menu' : 'More options'}
                title="More options"
                onClick={() => setOpen((v) => !v)}
            >
                <MoreVertical size={15} aria-hidden />
            </button>
            {open && (
                <div className="hc-profile-pop hc-top-menu-pop" role="menu" aria-label="Options">
                    <button
                        type="button"
                        role="menuitem"
                        className="hc-profile-item"
                        aria-pressed={viewMode === 'list'}
                        onClick={closeAnd(() => onViewMode('list'))}
                    >
                        <List size={14} aria-hidden /> List view
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="hc-profile-item"
                        aria-pressed={viewMode === 'grid'}
                        onClick={closeAnd(() => onViewMode('grid'))}
                    >
                        <LayoutGrid size={14} aria-hidden /> Grid view
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="hc-profile-item"
                        onClick={closeAnd(onSearchAll)}
                    >
                        <Search size={14} aria-hidden /> Search all files
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="hc-profile-item"
                        onClick={closeAnd(onDensity)}
                    >
                        <Rows3 size={14} aria-hidden /> Density: {density === 'compact' ? 'Compact' : 'Comfortable'}
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="hc-profile-item"
                        onClick={closeAnd(onSettings)}
                    >
                        <Settings size={14} aria-hidden /> Settings
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="hc-profile-item"
                        onClick={closeAnd(() => setTheme(isDark ? 'light' : 'dark'))}
                    >
                        {isDark ? <Sun size={14} aria-hidden /> : <Moon size={14} aria-hidden />}{' '}
                        {isDark ? 'Switch to light theme' : 'Switch to dark theme'}
                    </button>
                </div>
            )}
        </div>
    );
}
