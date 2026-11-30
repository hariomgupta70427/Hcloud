import { useMemo } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { RowThumb } from '@/components/RowThumb';
import { emptyState, fmtBytes, fmtDate, thumbKind } from '@/pages/filesView';
import type { IndexEntry } from '@/index/index';

/**
 * A trashed folder's total size, from the trash rows themselves.
 *
 * A folder is trashed recursively, so its whole subtree is trashed with
 * it and its descendants are in the same listing — no index call is
 * needed to weigh it. Sums file bytes under each folder id (nested
 * folders included). Cycle-safe: a corrupted parent chain cannot loop
 * forever. Folders with nothing countable under them are absent from
 * the map, and the row renders "—" for those.
 */
export function trashFolderSizes(rows: readonly IndexEntry[]): ReadonlyMap<string, number> {
    const byParent = new Map<string | null, IndexEntry[]>();
    for (const row of rows) {
        const list = byParent.get(row.parentId) ?? [];
        list.push(row);
        byParent.set(row.parentId, list);
    }
    const sizes = new Map<string, number>();
    const weigh = (id: string, seen: ReadonlySet<string>): number => {
        if (seen.has(id)) return 0;
        const next = new Set(seen);
        next.add(id);
        let total = 0;
        for (const child of byParent.get(id) ?? []) {
            total += child.kind === 'folder' ? weigh(child.id, next) : child.size;
        }
        return total;
    };
    for (const row of rows) {
        if (row.kind === 'folder') sizes.set(row.id, weigh(row.id, new Set()));
    }
    return sizes;
}

/**
 * Trash view (Track C item 9, feedback 27 Nov 2026).
 *
 * Extracted from FilesPage so it can be render-tested, and so the fix has one
 * home. The rendering itself is unchanged apart from the two defects below.
 *
 * ROOT CAUSE of the broken Trash tab: the list reused `.hc-files` — the
 * file-list container. In grid view that container becomes a card grid
 * (`.hc-app[data-view="grid"] .hc-files { display: grid; … minmax(216px,
 * 1fr) }`), and every trash row became a grid item — but `.hc-trash-row`
 * had no grid-view card treatment at all (no border, no background, no
 * min-height; only `.hc-file-row` gets one), so rows rendered as borderless
 * flex fragments squeezed into 216 px cells, the 160 px `basis-40` name
 * span and the two buttons wrapping chaotically under it. In list view the
 * rows only had padding, so they ran together with no separators either.
 * The fix: Trash owns its list (`.hc-trash-list`), a real bordered list in
 * every view mode that no `[data-view="grid"]` rule touches, rows get a
 * border and a min-height, and the name span is `min-w-0 flex-1` instead of
 * a fixed 160 px basis.
 */

export interface TrashListProps {
    rows: IndexEntry[];
    thumbUrls: ReadonlyMap<string, string>;
    onRestoreAll: () => void;
    onEmptyTrash: () => void;
    onRestoreOne: (entry: IndexEntry) => void;
    onPurgeOne: (entry: IndexEntry) => void;
    onBack: () => void;
    /** Ids mid-vanish (Batch 4H): the row fades out instead of sitting still. */
    vanishingIds?: ReadonlySet<string>;
}

export function TrashList({
    rows,
    thumbUrls,
    onRestoreAll,
    onEmptyTrash,
    onRestoreOne,
    onPurgeOne,
    onBack,
    vanishingIds,
}: TrashListProps) {
    // Batch 4I item 18: a folder row shows its total size (its subtree is
    // in these same rows), or "—" when there is nothing to weigh.
    const folderSizes = useMemo(() => trashFolderSizes(rows), [rows]);
    return (
        <>
            <div className="notice notice-info mt-4">
                <Trash2 size={15} className="mt-px shrink-0 text-muted-foreground" aria-hidden />
                <p>
                    Everything here is hidden from your file list. The bytes are still in your
                    private storage — Trash has freed no storage; &quot;Delete forever&quot; below
                    removes them for real.
                </p>
            </div>
            {rows.length === 0 ? (
                (() => {
                    const empty = emptyState('trash');
                    return (
                        <div className="hc-empty">
                            <span className="hc-empty-icon" aria-hidden>
                                <Trash2 size={26} />
                            </span>
                            <p className="hc-empty-title">{empty.title}</p>
                            <p className="hc-empty-detail">{empty.detail}</p>
                            <button
                                onClick={onBack}
                                className="btn-ghost mt-6 !px-5 !py-2.5 !text-xs"
                            >
                                Back to files
                            </button>
                        </div>
                    );
                })()
            ) : (
                <>
                    {/* Empty the whole thing, through the same purge confirmation.
                        `purgePlan` counts what is going and says the bytes are deleted. */}
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                        <button onClick={onRestoreAll} className="btn-sm-ghost">
                            <RotateCcw size={13} aria-hidden /> Restore everything
                        </button>
                        <button
                            onClick={onEmptyTrash}
                            className="btn-sm-ghost !border-destructive/40 !text-destructive hover:!bg-destructive/10"
                        >
                            <Trash2 size={13} aria-hidden /> Empty Trash
                        </button>
                    </div>
                    <ul className="hc-trash-list">
                        {rows.map((entry) => (
                            <li
                                key={entry.id}
                                className={`hc-trash-row flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3${vanishingIds?.has(entry.id) ? ' hc-vanishing' : ''}`}
                            >
                                <RowThumb
                                    kind={thumbKind(entry)}
                                    url={thumbUrls.get(entry.id) ?? null}
                                    name={entry.name}
                                />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[13px] font-medium">
                                        {entry.name}
                                    </span>
                                    <span className="mt-0.5 block text-[11px] text-muted-foreground tabular-nums">
                                        {entry.kind === 'folder'
                                            ? (() => {
                                                  const total = folderSizes.get(entry.id) ?? 0;
                                                  return `Folder · ${total > 0 ? fmtBytes(total) : '—'}`;
                                              })()
                                            : fmtBytes(entry.size)}{' '}
                                        · removed {fmtDate(entry.trashedAt ?? entry.updatedAt)}
                                    </span>
                                </span>
                                <span className="flex items-center gap-1.5">
                                    <button
                                        onClick={() => onRestoreOne(entry)}
                                        className="btn-sm-ghost !px-2.5 !py-1.5"
                                        title={`Restore ${entry.name}`}
                                    >
                                        <RotateCcw size={12} aria-hidden /> Restore
                                    </button>
                                    <button
                                        onClick={() => onPurgeOne(entry)}
                                        className="btn-sm-ghost !border-destructive/40 !px-2.5 !py-1.5 !text-destructive hover:!bg-destructive/10"
                                        title={`Delete ${entry.name} forever`}
                                    >
                                        <Trash2 size={12} aria-hidden /> Delete forever
                                    </button>
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {/*
             * "Delete forever" deletes the part documents from the channel AND the
             * record, so the confirmation says the bytes genuinely go — a user
             * deleting to make room is told the truth.
             */}
            <p className="hc-trash-note">
                “Delete forever” deletes the stored data from your storage permanently and
                frees the storage; it cannot be undone.
            </p>
        </>
    );
}
