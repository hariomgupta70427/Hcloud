import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, MoreHorizontal } from 'lucide-react';

/**
 * The one ⋯ menu per file (feedback round 3, item 8). Every per-file action
 * that used to sit inline under a row — Open, Share, Resume upload,
 * Download, Star, Rename, Move to…, Details, Move to Trash — lives here and
 * nowhere else, so a row stays name + tile + size + date.
 *
 * The menu is portalled to document.body and positioned `fixed`: the list
 * container (`.hc-files`) has `overflow: hidden`, so a menu rendered inside
 * a row would be clipped by its own list. Positioning is measured from the
 * trigger's bounding rect and flips up when there is no room below, so it
 * never runs off the viewport edge. It closes on outside click, Escape,
 * resize, or selection — and never on a click inside itself. It deliberately
 * does NOT close on scroll (Batch 4H): in a real browser, opening the menu
 * focuses the first item and focusing can scroll the page, which used to
 * close the menu before the click on an item could land.
 *
 * Keyboard: the trigger is a real button (Tab-reachable); ArrowDown on it
 * opens the menu and focuses the first item; ArrowUp/Down move between
 * items, Home/End jump, Escape closes and returns focus to the trigger.
 * A toggle item (Star) is a `menuitemcheckbox` with `aria-checked`; a
 * destructive item (Move to Trash) carries `is-danger`.
 *
 * This component owns NO file operation: each item just calls the `onSelect`
 * the caller wired to the existing handler. The trash entry, for example,
 * still opens the existing confirm flow — Track A owns that operation.
 */

export type FileMenuItem = {
    id: string;
    /** Full label, e.g. `Download report.pdf` — shown truncated, read in full by AT. */
    label: string;
    /** Tooltip; defaults to the label. Shortcut hints live here, e.g. `(F2)`. */
    title?: string;
    icon?: ReactNode;
    /** Rendered as a danger action (Move to Trash). */
    danger?: boolean;
    /** Present only on toggle items (Star): renders menuitemcheckbox + aria-checked. */
    checked?: boolean;
    onSelect: () => void;
};

/* Batch 4I: 320px — 232px truncated long file names to "Open image_2026-10-25_0…", */
/* and the label wraps to a second line (see .hc-file-menu-label) instead of one. */
const MENU_WIDTH_PX = 320;
const ITEM_HEIGHT_PX = 36;
const PANEL_PADDING_PX = 12;
const EDGE_PX = 8;

export function FileMenu({ label, items }: { label: string; items: FileMenuItem[] }) {
    const menuId = useId();
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const focusFirstRef = useRef(false);

    const estimateHeight = useCallback(
        () => items.length * ITEM_HEIGHT_PX + PANEL_PADDING_PX,
        [items.length],
    );

    /** Place the panel under the trigger, or above it when the bottom is too close. */
    const place = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const measured = menuRef.current?.offsetHeight ?? 0;
        const height = measured > 0 ? measured : estimateHeight();
        const spaceBelow = window.innerHeight - rect.bottom;
        const top =
            spaceBelow >= height + EDGE_PX
                ? rect.bottom + 4
                : Math.max(EDGE_PX, rect.top - height - 4);
        const left = Math.min(
            Math.max(EDGE_PX, rect.right - MENU_WIDTH_PX),
            Math.max(EDGE_PX, window.innerWidth - MENU_WIDTH_PX - EDGE_PX),
        );
        setPos({ top, left });
    }, [estimateHeight]);

    const closeMenu = useCallback((refocusTrigger: boolean) => {
        setOpen(false);
        setPos(null);
        if (refocusTrigger) triggerRef.current?.focus();
    }, []);

    const openMenu = useCallback(() => {
        focusFirstRef.current = true;
        // Position from the estimate first (the panel is not mounted yet);
        // the open effect re-measures once it is.
        const trigger = triggerRef.current;
        if (trigger) {
            const rect = trigger.getBoundingClientRect();
            const height = items.length * ITEM_HEIGHT_PX + PANEL_PADDING_PX;
            const spaceBelow = window.innerHeight - rect.bottom;
            const top =
                spaceBelow >= height + EDGE_PX
                    ? rect.bottom + 4
                    : Math.max(EDGE_PX, rect.top - height - 4);
            const left = Math.min(
                Math.max(EDGE_PX, rect.right - MENU_WIDTH_PX),
                Math.max(EDGE_PX, window.innerWidth - MENU_WIDTH_PX - EDGE_PX),
            );
            setPos({ top, left });
        }
        setOpen(true);
    }, [items.length]);

    useEffect(() => {
        if (!open) return;
        place();
        if (focusFirstRef.current) {
            focusFirstRef.current = false;
            itemRefs.current[0]?.focus();
        }
        const onMouseDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (target && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) {
                return;
            }
            closeMenu(false);
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeMenu(true);
            }
        };
        // Batch 4H: the menu used to close on ANY document scroll (capture).
        // In a real browser, opening the menu focuses the first item, and
        // focusing can scroll the page — so the menu closed itself before the
        // click on an item could land, and the click looked dead. jsdom never
        // fires that scroll, which is why no test ever caught it. Scroll no
        // longer closes the menu; Escape, outside click and resize still do.
        const onResize = () => closeMenu(false);
        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', onResize);
        };
    }, [open, place, closeMenu]);

    const focusItem = (index: number) => {
        const count = items.length;
        if (count === 0) return;
        const next = ((index % count) + count) % count;
        itemRefs.current[next]?.focus();
    };

    const onMenuKeyDown = (e: React.KeyboardEvent) => {
        const current = itemRefs.current.findIndex((el) => el === document.activeElement);
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            focusItem(current === -1 ? 0 : current + 1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            focusItem(current === -1 ? items.length - 1 : current - 1);
        } else if (e.key === 'Home') {
            e.preventDefault();
            focusItem(0);
        } else if (e.key === 'End') {
            e.preventDefault();
            focusItem(items.length - 1);
        } else if (e.key === 'Tab') {
            // Let focus leave naturally; the menu must not trap it.
            closeMenu(false);
        }
    };

    return (
        <span className="hc-file-menu">
            <button
                type="button"
                ref={triggerRef}
                className="hc-file-menu-trigger"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={menuId}
                aria-label={label}
                title={label}
                onClick={() => {
                    if (open) closeMenu(false);
                    else openMenu();
                }}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        if (!open) openMenu();
                    }
                }}
            >
                <MoreHorizontal size={16} aria-hidden />
            </button>
            {open &&
                createPortal(
                    <div
                        ref={menuRef}
                        id={menuId}
                        role="menu"
                        aria-label={label}
                        className="hc-file-menu-panel"
                        style={{ top: pos?.top ?? 0, left: pos?.left ?? 0 }}
                        onKeyDown={onMenuKeyDown}
                    >
                        {items.map((item, i) => (
                            <button
                                key={item.id}
                                type="button"
                                ref={(el) => {
                                    itemRefs.current[i] = el;
                                }}
                                role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                                aria-checked={item.checked !== undefined ? item.checked : undefined}
                                aria-label={item.label}
                                title={item.title ?? item.label}
                                className={`hc-file-menu-item${item.danger ? ' is-danger' : ''}`}
                                onClick={() => {
                                    item.onSelect();
                                    closeMenu(false);
                                }}
                            >
                                {item.icon ? (
                                    <span className="hc-file-menu-icon" aria-hidden>
                                        {item.icon}
                                    </span>
                                ) : null}
                                <span className="hc-file-menu-label">{item.label}</span>
                                {item.checked ? (
                                    <Check size={14} aria-hidden className="hc-file-menu-check" />
                                ) : null}
                            </button>
                        ))}
                    </div>,
                    document.body,
                )}
        </span>
    );
}
