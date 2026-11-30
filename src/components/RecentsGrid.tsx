import { RowThumb } from '@/components/RowThumb';
import { FileMenu, type FileMenuItem } from '@/components/FileMenu';
import { fmtDateShort, type ThumbCapture, type ThumbKind } from '@/pages/filesView';
import type { IndexEntry } from '@/index/index';

/**
 * Recents as a grid (feedback round 3, item 4). The horizontal-scrolling
 * strip is gone: these cards lay out in columns that fit the page width —
 * 2 on a phone, 3 on a small tablet, 4 on a laptop, 5 on a wide desktop —
 * so there is no horizontal scroll at any width and 8 cards land on two
 * rows at laptop/desktop widths.
 *
 * Each card keeps what the strip had and nothing it lost: the real thumbnail
 * (RowThumb — video poster / PDF first page / image stream), the name, and
 * the short-date line only (`fmtDateShort`, mono — the round-2 fix for the
 * date clipping; the full timestamp is one click away in Details). The
 * parent folder stays on the card tooltip, not in the date line.
 *
 * Batch 4I item 15: the card leads with a large 16:10 preview tile
 * (RowThumb `variant="card"`) instead of the 40px row tile — the old card
 * was mostly empty white space with a tiny icon at top-left, and image
 * thumbnails read as dark cropped squares. Generic files get an extension
 * badge on the tile, so an exe/pdf is not just a glyph.
 *
 * The card is an <article>, not a <button>: it now carries its own ⋯ menu
 * (item 8), and a button inside a button is invalid. The open target is the
 * inner `.hc-recent-open` button; the FileMenu trigger is its sibling, so
 * opening the menu can never open the file.
 *
 * "View all" appears only when more recents exist than the grid shows, and
 * lands in Files sorted by Modified descending — the same destination the
 * old "See all" had.
 */

export type RecentCardData = {
    entry: IndexEntry;
    /** 'My Files' at root, else the parent folder's name (tooltip only). */
    parentName: string;
    kind: ThumbKind;
    thumbUrl: string | null;
    capture?: ThumbCapture;
};

export function RecentsGrid({
    recents,
    hasMore,
    onViewAll,
    onOpen,
    menuItemsFor,
    vanishingIds,
}: {
    recents: readonly RecentCardData[];
    hasMore: boolean;
    onViewAll: () => void;
    onOpen: (entry: IndexEntry) => void;
    menuItemsFor: (entry: IndexEntry) => FileMenuItem[];
    /** Ids mid-vanish (Batch 4H): the card fades out instead of sitting still. */
    vanishingIds?: ReadonlySet<string>;
}) {
    if (recents.length === 0) return null;
    return (
        <section className="hc-recents" aria-label="Recent files">
            <div className="hc-recents-head">
                <h2>Recent</h2>
                {hasMore && (
                    <button type="button" className="hc-recents-all" onClick={onViewAll}>
                        View all
                    </button>
                )}
            </div>
            <div className="hc-recents-grid">
                {recents.map((recent) => (
                    <article
                        key={recent.entry.id}
                        className={`hc-recent-card${vanishingIds?.has(recent.entry.id) ? ' hc-vanishing' : ''}`}
                    >
                        <button
                            type="button"
                            className="hc-recent-open"
                            onClick={() => onOpen(recent.entry)}
                            title={`${recent.entry.name} — in ${recent.parentName}`}
                        >
                            <RowThumb
                                kind={recent.kind}
                                url={recent.thumbUrl}
                                capture={recent.capture}
                                name={recent.entry.name}
                                variant="card"
                            />
                            <span className="hc-recent-name">{recent.entry.name}</span>
                            <span className="hc-recent-date">
                                {fmtDateShort(recent.entry.updatedAt || recent.entry.createdAt)}
                            </span>
                        </button>
                        <FileMenu
                            label={`More actions for ${recent.entry.name}`}
                            items={menuItemsFor(recent.entry)}
                        />
                    </article>
                ))}
            </div>
        </section>
    );
}
