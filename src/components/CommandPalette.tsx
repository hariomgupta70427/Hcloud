import { useMemo, useState } from 'react';
import { FileText, Folder, Search, X } from 'lucide-react';
import { globalSearch } from '@/pages/filesView';
import type { IndexEntry } from '@/index/index';

/**
 * CmdK palette (P6, research Top 10 #7 — Box-style search).
 *
 * Hand-rolled: no cmdk dependency (installing is broken as root in this VM
 * and the free-only rule holds). "Jump to folder" is the first group and the
 * point of the palette — folders are how a drive is navigated. Files come
 * second. Both groups filter on the same query via `globalSearch`; a blank
 * query shows folders first and the most recently changed files.
 *
 * The page owns the data (it passes the whole account's folders/files from
 * `listAll()`); this component only filters, orders and renders. It unmounts
 * on close, so the query resets every time it opens.
 */
type PaletteItem = { type: 'folder' | 'file'; entry: IndexEntry };

export function CommandPalette({
    open,
    folders,
    files,
    initialQuery = '',
    onClose,
    onNavigate,
    onOpenEntry,
}: {
    open: boolean;
    folders: readonly IndexEntry[];
    files: readonly IndexEntry[];
    /** Test hook: the query the palette opens with. The page always opens blank. */
    initialQuery?: string;
    onClose: () => void;
    onNavigate: (folderId: string | null) => void;
    onOpenEntry: (entry: IndexEntry) => void;
}) {
    const [query, setQuery] = useState(initialQuery);
    const [selected, setSelected] = useState(0);
    const q = query.trim();

    const items = useMemo<PaletteItem[]>(() => {
        const folderItems: PaletteItem[] = (
            q ? globalSearch([...folders], q) : [...folders].slice(0, 8)
        ).map((entry) => ({ type: 'folder' as const, entry }));
        const fileItems: PaletteItem[] = (
            q
                ? globalSearch([...files], q)
                : [...files].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 8)
        ).map((entry) => ({ type: 'file' as const, entry }));
        return [...folderItems, ...fileItems];
    }, [q, folders, files]);

    if (!open) return null;

    const active = items[Math.min(selected, Math.max(items.length - 1, 0))];
    const activate = (item: PaletteItem | undefined) => {
        if (!item) return;
        onClose();
        if (item.type === 'folder') onNavigate(item.entry.id);
        else onOpenEntry(item.entry);
    };

    return (
        <div className="modal-backdrop" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-label="Search files and folders"
                className="hc-dialog card-premium w-full max-w-lg p-0"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center gap-2 border-b px-4 py-3">
                    <Search size={15} className="shrink-0 text-muted-foreground" aria-hidden />
                    <input
                        type="search"
                        value={query}
                        autoFocus
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setSelected(0);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                e.preventDefault();
                                onClose();
                            } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                setSelected((v) => Math.min(v + 1, items.length - 1));
                            } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                setSelected((v) => Math.max(v - 1, 0));
                            } else if (e.key === 'Enter') {
                                e.preventDefault();
                                activate(active);
                            }
                        }}
                        placeholder="Search files and folders…"
                        aria-label="Search files and folders"
                        className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                    />
                    <button type="button" onClick={onClose} className="icon-btn" aria-label="Close search">
                        <X size={15} aria-hidden />
                    </button>
                </div>
                {items.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                        No matches for “{q}” — try a different spelling.
                    </p>
                ) : (
                    <ul className="max-h-[50vh] overflow-y-auto py-2" role="listbox" aria-label="Search results">
                        {items.map((item, i) => {
                            const isGroupStart =
                                i === 0 || items[i - 1].type !== item.type;
                            return (
                                <li key={item.entry.id}>
                                    {isGroupStart && (
                                        <p className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                            {item.type === 'folder' ? 'Jump to folder' : 'Files'}
                                        </p>
                                    )}
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected={i === selected}
                                        onMouseEnter={() => setSelected(i)}
                                        onClick={() => activate(item)}
                                        className={`flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm ${
                                            i === selected ? 'bg-accent/10' : ''
                                        }`}
                                    >
                                        {item.type === 'folder' ? (
                                            <Folder size={15} className="shrink-0 text-muted-foreground" aria-hidden />
                                        ) : (
                                            <FileText size={15} className="shrink-0 text-muted-foreground" aria-hidden />
                                        )}
                                        <span className="min-w-0 flex-1 truncate">{item.entry.name}</span>
                                        <span className="shrink-0 text-[11px] text-muted-foreground">
                                            {item.type === 'folder' ? 'Folder' : 'File'}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
                    ↑↓ to move · Enter to open · Esc to close
                </p>
            </div>
        </div>
    );
}
