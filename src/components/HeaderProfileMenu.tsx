import { useEffect, useRef, useState } from 'react';
import { LogOut, Settings, User } from 'lucide-react';
import { accountInitials } from '@/pages/accountView';

/**
 * Header profile menu (feedback round 3, item 2).
 *
 * The header avatar used to be a display-only "H" chip — the codebase was
 * honest about it ("no profile is read anywhere in the app"). The Account
 * page now reads the real profile, so the avatar can too: this menu fetches
 * the same Telegram identity (`getMe()` + profile photo) and shows the real
 * name and photo, with initials as the fallback and the brand letter only
 * while the profile is still loading (or unreadable — a missing photo is
 * not a failed header).
 *
 * Only real actions, no dead entries: Account opens the Account view,
 * Settings opens the Settings dialog, Sign out opens the same dialog —
 * that dialog is the app's only sign-out surface, and it carries the
 * unencrypted-session warning the user must see before signing out, so the
 * menu does not sign out directly past it.
 *
 * The fetch is a prop (`loadProfile`) so tests can stub it; the default is
 * the live loader below. It runs once per mount — the menu lives as long as
 * the drive page does — and a late result after unmount is dropped.
 */

export interface SelfProfileLike {
    displayName: string;
    username: string | null;
    photoUrl: string | null;
}

async function loadSelfProfile(): Promise<SelfProfileLike | null> {
    try {
        const { getMtprotoClient } = await import('@/lib/mtprotoPort');
        const { tg } = await getMtprotoClient();
        const me = await tg.getMe();
        const base = { displayName: me.displayName, username: me.username ?? null };
        try {
            const photos = await tg.getProfilePhotos('self', { limit: 1 });
            const first = photos[0];
            if (!first) return { ...base, photoUrl: null };
            const bytes = await tg.downloadAsBuffer(first);
            return { ...base, photoUrl: URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) };
        } catch {
            return { ...base, photoUrl: null };
        }
    } catch {
        return null;
    }
}

export interface HeaderProfileMenuProps {
    onAccount: () => void;
    onSettings: () => void;
    onSignOut: () => void;
    /** Test seam: the live loader above is the default. */
    loadProfile?: () => Promise<SelfProfileLike | null>;
}

export function HeaderProfileMenu({ onAccount, onSettings, onSignOut, loadProfile }: HeaderProfileMenuProps) {
    const [profile, setProfile] = useState<SelfProfileLike | null>(null);
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        let cancelled = false;
        void (loadProfile ?? loadSelfProfile)().then((p) => {
            if (!cancelled) setProfile(p);
        });
        return () => {
            cancelled = true;
        };
    }, [loadProfile]);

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
    }, [open ]);

    const closeAnd = (fn: () => void) => () => {
        setOpen(false);
        fn();
    };

    const label = profile ? profile.displayName : 'Your profile';
    const sub = profile ? (profile.username ? `@${profile.username}` : 'Telegram account') : 'Signed in on this device';

    return (
        <div className="hc-profile-menu" ref={menuRef}>
            <button
                type="button"
                ref={buttonRef}
                className="hc-avatar hc-profile-btn"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={open ? 'Close profile menu' : 'Open profile menu'}
                title={label}
                onClick={() => setOpen((v) => !v)}
            >
                {profile?.photoUrl ? (
                    <img src={profile.photoUrl} alt="" aria-hidden />
                ) : profile ? (
                    accountInitials(profile.displayName)
                ) : (
                    'H'
                )}
            </button>
            {open && (
                <div className="hc-profile-pop" role="menu" aria-label="Profile">
                    <div className="hc-profile-head">
                        <span className="hc-profile-head-avatar" aria-hidden>
                            {profile?.photoUrl ? (
                                <img src={profile.photoUrl} alt="" />
                            ) : profile ? (
                                accountInitials(profile.displayName)
                            ) : (
                                'H'
                            )}
                        </span>
                        <div className="min-w-0">
                            <p className="hc-profile-name">{label}</p>
                            <p className="hc-profile-sub">{sub}</p>
                        </div>
                    </div>
                    <button type="button" role="menuitem" className="hc-profile-item" onClick={closeAnd(onAccount)}>
                        <User size={14} aria-hidden /> Account
                    </button>
                    <button type="button" role="menuitem" className="hc-profile-item" onClick={closeAnd(onSettings)}>
                        <Settings size={14} aria-hidden /> Settings
                    </button>
                    <button type="button" role="menuitem" className="hc-profile-item" onClick={closeAnd(onSignOut)}>
                        <LogOut size={14} aria-hidden /> Sign out
                    </button>
                </div>
            )}
        </div>
    );
}
