import { useState } from 'react';
import { Check, Copy, Download, Eye, Link2, X } from 'lucide-react';
import { RowThumb } from '@/components/RowThumb';
import { fmtBytes, fmtDate, type ActivityEvent, type ThumbCapture, type ThumbKind } from '@/pages/filesView';
import { isActiveShare } from '@/pages/shareView';
import type { IndexEntry } from '@/index/index';
import type { ShareRecord } from '@/index/fileIndex';

/**
 * Whether the Activity tab has anything worth showing. `detailsActivity`
 * always records Created (and Modified when it differs), so an activity
 * list of only those two events repeats the Details tab word for word —
 * the tab is then dropped instead of shown as a duplicate. An empty list
 * still gets its tab: "no activity recorded" is a real answer, not a
 * repeat. Anything else (a share created or revoked, …) keeps the tab.
 */
export function hasSubstantiveActivity(activity: readonly ActivityEvent[]): boolean {
    return activity.some((event) => !/^(File|Folder) (created|modified)$/.test(event.label));
}

/**
 * Details pane (P5, research Top 10 #6 — Dropbox two-tab pane).
 *
 * A docked right-hand panel, not a modal: the list stays visible and usable
 * behind it, and double-clicking a row still opens the file (the pane never
 * wraps the rows). Two tabs when the second earns its place:
 *  - Details: size, kind, parent folder, created/modified, the full content
 *    hash with a copy button, and the entry's share links with their expiry
 *    — facts the app knows.
 *  - Activity: only dated events the app recorded (created, modified, share
 *    created/revoked — built by `detailsActivity` in filesView.ts). Nothing
 *    is invented; an entry with no recorded activity says so. When the only
 *    recorded events are Created/Modified, the tab is dropped outright —
 *    it would repeat the Details tab word for word (Batch 4I item 13).
 *
 * The PDF TOC rail and transcript search (research Top 10 #3) are NOT here:
 * there is no pdf.js dependency and no transcription pipeline, so shipping a
 * fake rail would be a lie. Recorded as open in the worklog.
 *
 * An image with a ready thumbnail gets a real preview hero at the top — the
 * old pane's lower half was empty white space. A file with no stored
 * checksum says "Not available" for its content hash, never a bare ellipsis.
 */
export function DetailsPane({
    entry,
    parentName,
    kind,
    kindLabel,
    shares,
    activity,
    thumbUrl,
    thumbCapture,
    onClose,
    onOpen,
    onShare,
    onDownload,
    publicShare,
    onCreatePublicLink,
    onRevokePublicLink,
    onCopyPublicLink,
    publicShareBusy,
    publicShareError,
    initialTab = 'details',
}: {
    entry: IndexEntry;
    parentName: string;
    kind: ThumbKind;
    kindLabel: string;
    /** null = the share list could not be loaded; the pane says so. */
    shares: readonly ShareRecord[] | null;
    activity: readonly ActivityEvent[];
    thumbUrl: string | null;
    /** Video-poster / PDF-first-page capture request; forwarded to the tile. */
    thumbCapture?: ThumbCapture;
    onClose: () => void;
    onOpen: () => void;
    onShare: () => void;
    /** Files only: a Download action so the pane's lower half is useful. */
    onDownload?: () => void;
    /**
     * The file's live public link (R2 + Worker), or null when none exists.
     * Undefined when the pane is rendered without public-share wiring: the
     * section is then omitted rather than shown half-wired.
     */
    publicShare?: { url: string; expiresAt: string } | null;
    /** Create a public link for this file. */
    onCreatePublicLink?: () => void;
    /** Revoke the live public link. */
    onRevokePublicLink?: () => void;
    /** Copy the live public link; falls back to the clipboard API when absent. */
    onCopyPublicLink?: () => void;
    /** True while a public link is being created. */
    publicShareBusy?: boolean;
    /** Creation failure to show plainly, or null. */
    publicShareError?: string | null;
    /** Test hook (and a future "reopen on the last tab" hook): which tab is first. */
    initialTab?: 'details' | 'activity';
}) {
    // The Activity tab exists only when it adds something the Details tab
    // does not already say (see hasSubstantiveActivity above).
    const showActivityTab = activity.length === 0 || hasSubstantiveActivity(activity);
    const [tab, setTab] = useState<'details' | 'activity'>(
        initialTab === 'activity' && showActivityTab ? 'activity' : 'details'
    );
    const [hashCopied, setHashCopied] = useState(false);
    const now = Date.now();
    const isFolder = entry.kind === 'folder';
    const rows: Array<[string, string, string?]> = [
        ['Type', isFolder ? 'Folder' : kindLabel],
        ...(isFolder ? [] : ([['Size', fmtBytes(entry.size)]] as Array<[string, string, string?]>)),
        ['Location', parentName],
        ['Created', fmtDate(entry.createdAt)],
        ['Modified', fmtDate(entry.updatedAt)],
    ];

    /**
     * Copy the full content hash. The hash is shown in full below, so the
     * button is a convenience, not the only way to get it — if the
     * clipboard API is unavailable the copy silently does nothing and the
     * visible hash can still be selected by hand.
     */
    const copyHash = () => {
        if (!entry.contentRoot) return;
        const done = () => {
            setHashCopied(true);
            window.setTimeout(() => setHashCopied(false), 2000);
        };
        try {
            const pending = navigator.clipboard?.writeText(entry.contentRoot);
            if (pending && typeof pending.then === 'function') {
                void pending.then(done, () => setHashCopied(false));
            } else {
                done();
            }
        } catch {
            /* clipboard unavailable — the full hash stays visible below */
        }
    };
    return (
        <aside className="hc-details-pane" aria-label={`Details for ${entry.name}`}>
            {kind === 'image' && thumbUrl && (
                <div className="hc-details-hero">
                    <img src={thumbUrl} alt="" />
                </div>
            )}
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                    <RowThumb kind={kind} url={thumbUrl} name={entry.name} capture={thumbCapture} />
                    <div className="min-w-0">
                        <h2 className="truncate text-sm font-semibold">{entry.name}</h2>
                        <p className="text-[11px] text-muted-foreground">
                            {isFolder ? 'Folder' : `${fmtBytes(entry.size)} · ${kindLabel}`}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    className="icon-btn"
                    aria-label="Close details"
                    title="Close details (Esc)"
                >
                    <X size={15} aria-hidden />
                </button>
            </div>

            {showActivityTab && (
                <div role="tablist" aria-label="Details sections" className="mt-4 flex gap-1 border-b pb-0">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'details'}
                        onClick={() => setTab('details')}
                        className={`hc-details-tab${tab === 'details' ? ' is-active' : ''}`}
                    >
                        Details
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'activity'}
                        onClick={() => setTab('activity')}
                        className={`hc-details-tab${tab === 'activity' ? ' is-active' : ''}`}
                    >
                        Activity
                    </button>
                </div>
            )}

            {tab === 'details' ? (
                <dl className="mt-4 space-y-3">
                    {rows.map(([label, value, title]) => (
                        <div key={label} className="flex items-baseline justify-between gap-4">
                            <dt className="text-[11px] text-muted-foreground">{label}</dt>
                            <dd className="min-w-0 truncate text-right text-xs" title={title ?? value}>
                                {value}
                            </dd>
                        </div>
                    ))}
                    {!isFolder && (
                        <div className="border-t pt-3">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-[11px] font-semibold text-muted-foreground">Content hash</p>
                                {entry.contentRoot && (
                                    <button
                                        type="button"
                                        onClick={copyHash}
                                        className="btn-sm-ghost"
                                        aria-label="Copy content hash"
                                    >
                                        {hashCopied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                                        {hashCopied ? 'Copied' : 'Copy'}
                                    </button>
                                )}
                            </div>
                            {entry.contentRoot ? (
                                <p className="mt-1 break-all font-mono text-[11px]">{entry.contentRoot}</p>
                            ) : (
                                <p className="mt-1 text-xs text-muted-foreground">
                                    Not available — this file has no stored checksum, so its
                                    contents cannot be verified.
                                </p>
                            )}
                        </div>
                    )}
                    {!isFolder && (
                        <div className="border-t pt-3">
                            <p className="text-[11px] font-semibold text-muted-foreground">Share links</p>
                            {shares === null ? (
                                <p className="mt-1 text-xs text-muted-foreground">
                                    Share links could not be loaded — close and reopen details to try again.
                                </p>
                            ) : shares.length === 0 ? (
                                <p className="mt-1 text-xs text-muted-foreground">
                                    No share links for this file yet.
                                </p>
                            ) : (
                                <ul className="mt-2 space-y-2">
                                    {shares.map((share) => {
                                        const active = isActiveShare(share, now);
                                        return (
                                            <li key={share.token} className="text-xs">
                                                <span className="flex items-center gap-1.5">
                                                    <Link2 size={12} aria-hidden className="shrink-0" />
                                                    {active ? 'Active link' : 'Expired or revoked link'}
                                                    {share.expiresAt && (
                                                        <span className="text-muted-foreground">
                                                            · expires {fmtDate(share.expiresAt)}
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="text-muted-foreground">
                                                    {`${share.views} view${share.views === 1 ? '' : 's'}`}
                                                </span>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </div>
                    )}
                    {!isFolder && publicShare !== undefined && (
                        <div className="hc-details-public border-t pt-3 pr-2">
                            <p className="text-[11px] font-semibold text-muted-foreground">Public link</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Anyone with the link can open this file — no HCloud account
                                needed. The link expires after 30 days and can be revoked at any
                                time.
                            </p>
                            {publicShare ? (
                                <>
                                    <p className="mt-2 break-all font-mono text-[11px]">{publicShare.url}</p>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        Expires {fmtDate(publicShare.expiresAt)}
                                    </p>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (onCopyPublicLink) {
                                                    onCopyPublicLink();
                                                    return;
                                                }
                                                void navigator.clipboard?.writeText(publicShare.url);
                                            }}
                                            className="btn-sm-ghost"
                                        >
                                            Copy public link
                                        </button>
                                        {onRevokePublicLink && (
                                            <button
                                                type="button"
                                                onClick={onRevokePublicLink}
                                                className="btn-sm-ghost !border-destructive/40 !text-destructive hover:!bg-destructive/10"
                                            >
                                                Revoke public link
                                            </button>
                                        )}
                                    </div>
                                </>
                            ) : (
                                <>
                                    {onCreatePublicLink && (
                                        <button
                                            type="button"
                                            onClick={onCreatePublicLink}
                                            disabled={publicShareBusy}
                                            className="btn-sm-ghost mt-2"
                                        >
                                            {publicShareBusy ? 'Creating public link…' : 'Create public link'}
                                        </button>
                                    )}
                                    {publicShareError && (
                                        <p className="mt-1 text-xs text-destructive" role="alert">
                                            {publicShareError}
                                        </p>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </dl>
            ) : (
                <ul className="mt-4 space-y-3">
                    {activity.length === 0 ? (
                        <li className="text-xs text-muted-foreground">
                            No activity recorded for this file yet.
                        </li>
                    ) : (
                        activity.map((event) => (
                            <li key={`${event.at}-${event.label}`} className="text-xs">
                                <span className="block font-medium">{event.label}</span>
                                <span className="text-muted-foreground">{fmtDate(event.at)}</span>
                            </li>
                        ))
                    )}
                </ul>
            )}

            <div className="mt-6 flex gap-2">
                <button type="button" onClick={onOpen} className="btn-sm-ghost">
                    <Eye size={13} aria-hidden /> Open
                </button>
                {!isFolder && onDownload && (
                    <button
                        type="button"
                        onClick={onDownload}
                        className="btn-sm-ghost"
                        aria-label={`Download ${entry.name}`}
                    >
                        <Download size={13} aria-hidden /> Download
                    </button>
                )}
                {!isFolder && (
                    <button type="button" onClick={onShare} className="btn-sm-ghost">
                        <Link2 size={13} aria-hidden /> Share
                    </button>
                )}
            </div>
        </aside>
    );
}
