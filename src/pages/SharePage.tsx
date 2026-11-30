import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
    ArrowUpRight,
    Clock,
    Eye,
    Link2,
    Link2Off,
    Loader2,
    Lock,
    SearchX,
    ShieldCheck,
    type LucideIcon,
} from 'lucide-react';
import { getFileIndex, type IndexEntry } from '@/index/index';
import { useSession } from '@/lib/useSession';
import { fmtBytes, fmtDate, thumbKind } from '@/pages/filesView';
import { RowThumb } from '@/components/RowThumb';
import { Logo, ThemeToggle } from '@/components/Brand';
import {
    SHARE_PATH,
    SHARE_TOKEN_STORAGE_KEY,
    checkShare,
    parseShareHash,
    type ShareCheck,
} from '@/pages/shareView';
import type { ShareRecord } from '@/index/fileIndex';

/**
 * `/app/share#s=<token>` — the R4 same-account share link.
 *
 * The token rides in the fragment, so it is never sent to any host (we have none) and
 * never appears in server logs. Resolving it needs a signed-in session of the SAME
 * account, because the share record lives in that account's oplog: a signed-out
 * visitor is offered sign-in, and the token is parked in sessionStorage so the
 * post-sign-in redirect lands back here with the link intact.
 *
 * Every verdict (ok / not-found / revoked / expired) comes from checkShare in
 * shareView.ts — this component only renders it.
 */
export default function SharePage() {
    const location = useLocation();
    const navigate = useNavigate();
    const { session } = useSession();

    const [token, setToken] = useState<string | null>(() => {
        const fromHash = parseShareHash(location.hash);
        if (fromHash) return fromHash;
        // Returning from sign-in: the redirect drops the fragment, so the token was
        // parked in sessionStorage on the way out.
        try {
            return sessionStorage.getItem(SHARE_TOKEN_STORAGE_KEY);
        } catch {
            return null;
        }
    });

    const [state, setState] = useState<
        | { kind: 'resolving' }
        | { kind: 'verdict'; check: ShareCheck }
        | { kind: 'ok'; record: ShareRecord; entry: IndexEntry }
        | { kind: 'error'; message: string }
    >({ kind: 'resolving' });

    const counted = useRef(false);

    /**
     * A share link opened from another share link changes only the fragment — no
     * navigation, no remount. Re-read the token on hashchange so the page follows
     * the link instead of showing the previous one's verdict.
     */
    useEffect(() => {
        const onHash = () => {
            const t = parseShareHash(window.location.hash);
            if (t) {
                try {
                    sessionStorage.setItem(SHARE_TOKEN_STORAGE_KEY, t);
                } catch { /* private mode: link still works in-page */ }
            }
            setToken(t);
            counted.current = false;
            setState({ kind: 'resolving' });
        };
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    useEffect(() => {
        if (!token) {
            setState({ kind: 'verdict', check: { kind: 'not-found', reason: 'This link has no share token in it.' } });
            return;
        }
        if (session.kind === 'signed-out' || session.kind === 'unsupported') {
            // Park the token so the sign-in redirect brings us back to the same link.
            try {
                sessionStorage.setItem(SHARE_TOKEN_STORAGE_KEY, token);
            } catch {
                // sessionStorage can be unavailable (private mode); the link still works
                // when opened directly while signed in.
            }
            return; // render branch below offers sign-in
        }
        if (session.kind !== 'signed-in') return; // still checking

        let cancelled = false;
        (async () => {
            try {
                const index = await getFileIndex();
                const record = await index.getShare(token);
                const check = checkShare(record, Date.now());
                if (cancelled) return;
                if (check.kind !== 'ok' || !record) {
                    setState({ kind: 'verdict', check });
                    return;
                }
                const entry = await index.get(record.entryId);
                if (!entry) {
                    setState({
                        kind: 'verdict',
                        check: { kind: 'not-found', reason: 'The shared file is no longer in the drive (it may have been deleted).' },
                    });
                    return;
                }
                if (entry.trashedAt !== null) {
                    // Trash disables the link (MEGA rule, audit #6): even if the
                    // revoke write at trash time failed, a trashed file refuses
                    // here. Restore does not revive the link — a fresh one is needed.
                    setState({
                        kind: 'verdict',
                        check: { kind: 'not-found', reason: 'This file was moved to Trash, so its share links no longer work. Restore it to share it again.' },
                    });
                    return;
                }
                // Count the view once per mount per token, and persist it through the
                // same oplog the record lives in.
                if (!counted.current) {
                    counted.current = true;
                    const updated: ShareRecord = { ...record, views: record.views + 1 };
                    await index.putShare(updated).catch(() => {});
                }
                setState({ kind: 'ok', record, entry });
            } catch (err) {
                if (!cancelled) {
                    setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [token, session.kind]);

    const revoke = useCallback(async () => {
        if (state.kind !== 'ok') return;
        try {
            const index = await getFileIndex();
            await index.putShare({ ...state.record, revokedAt: new Date().toISOString() });
            setState({ kind: 'verdict', check: { kind: 'revoked', reason: 'This link was just revoked. It stops working on every device now.' } });
        } catch (err) {
            setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
        }
    }, [state]);

    const openInDrive = useCallback(() => {
        if (state.kind !== 'ok') return;
        const folder = state.entry.parentId === null ? '' : `?folder=${encodeURIComponent(state.entry.parentId)}`;
        const sep = folder === '' ? '?' : '&';
        navigate(`/app/files${folder}${sep}open=${encodeURIComponent(state.entry.id)}`);
    }, [state, navigate]);

    const signedOut = session.kind === 'signed-out' || session.kind === 'unsupported';

    return (
        <div className="hc-share-stage">
            <div className="hc-share-card">
                <div className="hc-share-logo">
                    <Logo size={30} />
                    <ThemeToggle />
                </div>

                <div className="flex items-center gap-3">
                    <span className="icon-tile">
                        <Link2 />
                    </span>
                    <div>
                        <h1 className="hc-page-title">Shared file</h1>
                        <p className="hc-share-label">An HCloud share link</p>
                    </div>
                </div>

                    {!token && (
                        <div className="notice notice-info mt-5">
                            <Link2Off size={15} className="mt-px shrink-0 text-muted-foreground" aria-hidden />
                            <p>
                                This link does not carry a share token. Ask the owner for the full link — the part
                                after the <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px]">#</code> matters.
                            </p>
                        </div>
                    )}

                    {token && signedOut && (
                        <div className="mt-5">
                            <div className="notice notice-info">
                                <Lock size={15} className="mt-px shrink-0 text-primary" aria-hidden />
                                <p>
                                    Shared files live in the owner's HCloud drive, so opening one needs you to sign in
                                    with the same account.
                                </p>
                            </div>
                            <Link
                                to={`/app?next=${encodeURIComponent(SHARE_PATH)}`}
                                className="btn-primary mt-4 w-full !py-2.5 !text-xs"
                            >
                                Sign in to open this file <ArrowUpRight size={14} aria-hidden />
                            </Link>
                        </div>
                    )}

                    {token && !signedOut && session.kind === 'checking' && (
                        <p className="mt-5 flex items-center gap-2 text-xs text-muted-foreground" role="status">
                            <Loader2 size={13} className="animate-spin text-primary" aria-hidden /> Checking your session…
                        </p>
                    )}

                    {token && !signedOut && state.kind === 'resolving' && session.kind === 'signed-in' && (
                        <div className="mt-5" role="status" aria-live="polite">
                            <div className="space-y-2">
                                <div className="skeleton h-4 w-2/3" />
                                <div className="skeleton h-4 w-1/2" />
                            </div>
                            <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                                <Loader2 size={13} className="animate-spin text-primary" aria-hidden /> Resolving the link…
                            </p>
                        </div>
                    )}

                    {/* Without a token the notice above already says why; a second
                        "does not match a shared file" verdict would just repeat it. */}
                    {token && state.kind === 'verdict' && (
                        <div className="notice notice-warn mt-5" role="alert">
                            {(() => {
                                const Icon = verdictIcon(state.check);
                                return <Icon size={15} className="mt-px shrink-0 text-amber-600" aria-hidden />;
                            })()}
                            <div className="min-w-0">
                                <p className="text-xs font-semibold">{verdictTitle(state.check)}</p>
                                {state.check.kind !== 'ok' && (
                                    <p className="mt-1 text-muted-foreground">{state.check.reason}</p>
                                )}
                            </div>
                        </div>
                    )}

                    {state.kind === 'error' && (
                        <div className="notice notice-danger mt-5" role="alert">
                            <SearchX size={15} className="mt-px shrink-0 text-destructive" aria-hidden />
                            <div className="min-w-0">
                                <p className="text-xs font-semibold text-destructive">The link could not be resolved.</p>
                                <p className="mt-1 break-all text-[11px] text-muted-foreground">{state.message}</p>
                            </div>
                        </div>
                    )}

                    {state.kind === 'ok' && (
                        <div className="hc-share-ok mt-5">
                            <div className="hc-share-file">
                                <RowThumb
                                    kind={thumbKind(state.entry)}
                                    url={null}
                                    name={state.entry.name}
                                />
                                <div className="hc-share-facts">
                                    <p className="hc-share-file-name">{state.entry.name}</p>
                                    <p className="hc-share-file-meta tabular-nums">
                                        <span>{fmtBytes(state.entry.size)}</span>
                                        <span aria-hidden className="hc-meta-dot" />
                                        <span>shared {fmtDate(state.record.createdAt)}</span>
                                        <span aria-hidden className="hc-meta-dot" />
                                        <span className="hc-meta-item">
                                            <Eye size={11} aria-hidden />
                                            {state.record.views} view{state.record.views === 1 ? '' : 's'}
                                        </span>
                                        {state.record.expiresAt && (
                                            <>
                                                <span aria-hidden className="hc-meta-dot" />
                                                <span className="hc-meta-item">
                                                    <Clock size={11} aria-hidden />
                                                    expires {fmtDate(state.record.expiresAt)}
                                                </span>
                                            </>
                                        )}
                                        {!state.record.expiresAt && (
                                            <>
                                                <span aria-hidden className="hc-meta-dot" />
                                                <span>no expiry</span>
                                            </>
                                        )}
                                    </p>
                                </div>
                            </div>
                            <div className="hc-share-actions mt-4 flex flex-wrap gap-2">
                                <button onClick={openInDrive} className="btn-primary !px-4 !py-2.5 !text-xs">
                                    Open in My Files <ArrowUpRight size={14} aria-hidden />
                                </button>
                                <button
                                    onClick={revoke}
                                    className="btn-sm-ghost !border-destructive/40 !text-destructive hover:!bg-destructive/10"
                                >
                                    <Link2Off size={13} aria-hidden /> Revoke this link
                                </button>
                            </div>
                        </div>
                    )}
                <p className="hc-share-footer">
                    <ShieldCheck size={12} className="inline-block shrink-0 text-success" aria-hidden />{' '}
                    The link token never leaves your browser — it sits after the <code className="kbd">#</code> and is
                    checked against your own drive, not a server.
                </p>
            </div>
        </div>
    );
}

function verdictTitle(check: ShareCheck): string {
    switch (check.kind) {
        case 'not-found': return 'This link does not match a shared file.';
        case 'revoked': return 'This link was revoked.';
        case 'expired': return 'This link has expired.';
        default: return '';
    }
}

function verdictIcon(check: ShareCheck): LucideIcon {
    switch (check.kind) {
        case 'not-found': return SearchX;
        case 'revoked': return Link2Off;
        case 'expired': return Clock;
        default: return Link2;
    }
}
