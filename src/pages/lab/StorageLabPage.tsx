import { useState, useEffect, useCallback, useRef } from 'react';
import {
    getMtprotoClient,
    supportsMtprotoWorker,
    isSessionRevoked,
    resetLocalSession,
    cachedSelfId,
} from '@/lib/mtprotoPort';
import { resolveStorageChannel, CHANNEL_SCHEMA_VERSION } from '@/lib/storageChannel';
import { compareHashes, type ContentHash } from '@/lib/contentHash';
import {
    MANIFEST_SCHEMA_VERSION,
    assertComparable,
    bitmapSummary,
    type FileManifest,
} from '@/lib/fileManifest';
import { listManifests, getManifest, deleteManifest } from '@/lib/manifestStore';
import {
    startUpload,
    resumeUpload,
    readBackFromChannel,
    resumePlan,
    percentOf,
    UPLOAD_SENDERS,
    type PhaseProgress,
    type TransferPhase,
} from '@/services/accountStorage';
import { probeManifest, type ProbeResult } from '@/lib/readProbe';

/**
 * /lab/storage — Stage 2.3a and 2.3b, operable.
 *
 * Pick a file, watch real byte-level progress, see it listed with its digest, then
 * RELOAD and verify. The reload is the point: after it the `File` handle is gone, so
 * a matching read-back digest can only have come from Telegram.
 *
 * 2.3b adds what the page has to show for a 2.5 GB file: logical parts above the
 * 1 GiB boundary, the acknowledged-part bitmap, and resume from an interruption. It
 * also carries the read-concurrency probe, because read throughput measured at
 * 1.52 MB/s against a 10.8 MB/s upload is the number that decides whether streaming
 * is viable at all.
 *
 * Every phase gets its own readout. An earlier version shared one bar between
 * hashing and uploading and showed "100%" next to "0 of 339078874 bytes" — the
 * percentage came from the hash offset while the byte count still described the
 * upload. Percentages here are computed from the byte counts beside them, so the two
 * cannot disagree.
 */

/* ── formatting ───────────────────────────────────────────────────────────────── */

function fmtBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
    }
    return `${v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
}

function fmtRate(bps: number): string {
    return bps <= 0 ? '—' : `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function fmtMs(ms: number): string {
    if (ms < 1000) return `${ms} ms`;
    const s = ms / 1000;
    if (s < 60) return `${s.toFixed(1)} s`;
    return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

// `percentOf` is imported, not defined here: it lives beside the PhaseProgress
// interface that deliberately carries no `percent` field, so there is one
// implementation of the rule that a percentage may only ever restate its byte counts.

/**
 * First line of every log here, same as the Task 2.0 page.
 *
 * A stale browser tab once produced a transcript from pre-fix code that looked valid,
 * and establishing that took a string-by-string diff of dist/. `__BUILD_TIME__` is
 * the build instant, so it identifies the build even when the tree is dirty.
 */
function buildFingerprint(): string {
    return `build ${__BUILD_SHA__} · built ${__BUILD_TIME__} · marker schemaVersion ${CHANNEL_SCHEMA_VERSION}`;
}

const PHASE_LABEL: Record<TransferPhase, string> = {
    hashing: 'Hashing (local, 1 MiB blocks)',
    uploading: 'Uploading to Telegram (512 KiB parts)',
    posting: 'Posting to the channel',
    reading: 'Reading back from Telegram',
    done: 'Done',
};

type Verdict =
    | { state: 'idle' }
    | { state: 'running' }
    | {
          state: 'done';
          match: boolean;
          sourceRoot: string;
          readRoot: string;
          sourceBytes: number;
          readBytes: number;
          elapsedMs: number;
          provenance: string;
          reason: string;
          firstDifferingOffset: number;
      }
    | { state: 'error'; message: string };

/**
 * Phases in the order they were first seen, one entry each, holding that phase's
 * latest sample.
 *
 * Kept as a list rather than collapsed into "current phase" so a finished phase
 * stays on screen with its real final numbers — "hashed 323.4 MB in 12.0 s at
 * 27 MB/s" is the answer to "why did nothing happen for twelve seconds", and it is
 * lost the moment the row is overwritten.
 */
function applyPhase(prev: PhaseProgress[], p: PhaseProgress): PhaseProgress[] {
    const i = prev.findIndex((x) => x.phase === p.phase);
    if (i === -1) return [...prev, p];
    const next = prev.slice();
    next[i] = p;
    return next;
}

/** One phase's honest readout: its own bytes, its own rate, its own clock. */
function PhaseRow({
    p,
    state,
}: {
    p: PhaseProgress;
    state: 'active' | 'ok' | 'fail';
}) {
    const pct = percentOf(p.bytes, p.total);
    const mark = state === 'ok' ? '✓' : state === 'fail' ? '✗' : '·';
    return (
        <div className="mt-3 first:mt-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className={state === 'fail' ? 'text-destructive font-medium' : 'font-medium'}>
                    <span aria-hidden className="inline-block w-4">{mark}</span>
                    {PHASE_LABEL[p.phase]}
                </span>
                <span className="tabular-nums text-muted-foreground">
                    {p.total > 0
                        ? `${fmtBytes(p.bytes)} / ${fmtBytes(p.total)} · ${fmtRate(p.bytesPerSecond)} · ${fmtMs(p.elapsedMs)}`
                        : fmtMs(p.elapsedMs)}
                </span>
            </div>
            {p.total > 0 && (
                <>
                    <div className="mt-1.5 h-2 rounded-full bg-muted overflow-hidden">
                        <div
                            className={`h-full transition-[width] duration-200 ${
                                state === 'fail' ? 'bg-destructive' : 'bg-primary'
                            }`}
                            style={{ width: `${pct}%` }}
                        />
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                        {pct}% · {p.bytes} of {p.total} bytes
                    </p>
                </>
            )}
        </div>
    );
}

export default function StorageLabPage() {
    const [ready, setReady] = useState(false);
    const [channel, setChannel] = useState<{ id: number; title: string; origin: string } | null>(null);
    const [files, setFiles] = useState<FileManifest[]>([]);
    const [phases, setPhases] = useState<PhaseProgress[]>([]);
    const [transfer, setTransfer] = useState<'idle' | 'running' | 'ok' | 'fail'>('idle');
    const [verdict, setVerdict] = useState<Verdict>({ state: 'idle' });
    const [verifyingId, setVerifyingId] = useState<string | null>(null);
    /** The last attempt, kept so Retry needs no fresh pick. */
    const [pending, setPending] = useState<{ file: File; manifestId: string | null } | null>(null);
    /** Which interrupted manifest the next file pick should resume. */
    const [resumeFor, setResumeFor] = useState<string | null>(null);
    const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
    const resumeInput = useRef<HTMLInputElement | null>(null);
    const [log, setLog] = useState<string[]>([buildFingerprint()]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const say = useCallback((line: string) => {
        setLog((prev) => [...prev, `${new Date().toISOString().slice(11, 23)}  ${line}`]);
    }, []);

    /**
     * Export the log as text. Hand-selecting the <pre> lost three of four runs on the
     * account page, so the transcript needs a deterministic way out.
     */
    const logText = useCallback(
        () => ['# HCloud Stage 2.3a storage transcript', `# captured ${new Date().toISOString()}`, '', ...log].join('\n'),
        [log]
    );

    const copyLog = async () => {
        try {
            await navigator.clipboard.writeText(logText());
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            say('clipboard blocked — use "Download .txt" instead');
        }
    };

    const downloadLog = () => {
        const blob = new Blob([logText()], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hcloud-2.3a-${__BUILD_SHA__}-${Date.now()}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const refreshList = useCallback(async () => {
        setFiles(await listManifests());
    }, []);

    useEffect(() => {
        void refreshList();
    }, [refreshList]);

    const onPhase = useCallback((p: PhaseProgress) => {
        // 'done' is a completion signal, not a row — it has no bytes of its own.
        if (p.phase === 'done') return;
        setPhases((prev) => applyPhase(prev, p));
    }, []);

    /**
     * Clear transfer state in place.
     *
     * Called at the START of every attempt, never on failure: after an error the rows
     * must stay on screen showing how far it got, with the phase that died marked ✗.
     */
    const resetTransfer = useCallback(() => {
        setPhases([]);
        setTransfer('idle');
        setVerdict({ state: 'idle' });
        setVerifyingId(null);
        setError(null);
    }, []);

    /** Handle a terminal session error the same way everywhere. */
    const handleError = useCallback(
        async (err: unknown) => {
            setTransfer('fail');
            if (isSessionRevoked(err)) {
                const text = (err as { text?: string }).text ?? 'revoked';
                say(`REVOKED: ${text} — clearing local session`);
                setError(`Session no longer valid (${text}). Sign in again at /lab/account.`);
                await resetLocalSession({ reload: false });
                setReady(false);
                setChannel(null);
                return;
            }
            const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
            say(`ERROR: ${msg}`);
            setError(msg);
        },
        [say]
    );

    const connect = async () => {
        setBusy(true);
        setError(null);
        try {
            if (!supportsMtprotoWorker()) {
                throw new Error('This browser cannot host the one Telegram connection account mode requires.');
            }
            // Awaited: readiness is part of getting the client. It connects the
            // worker's client AND populates this tab's current-user cache, without
            // which the first uploadFile throws "User info is not cached yet".
            const { tg } = await getMtprotoClient();
            const selfId = cachedSelfId();
            say(selfId === null
                ? 'client ready, but no current user cached — not signed in; sign in at /lab/account'
                : `client ready, current user cached (id ${selfId})`);
            say('resolving storage channel');
            const resolved = await resolveStorageChannel(tg, { log: say });
            setChannel({ id: resolved.id, title: resolved.title, origin: resolved.origin });
            setReady(true);
            say(`ready — channel ${resolved.id} (${resolved.origin})`);
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    /** One attempt at hashing + uploading `file`. Shared by the picker and Retry. */
    const runFresh = async (file: File) => {
        if (!channel) return;
        setPending({ file, manifestId: null });
        resetTransfer();
        setTransfer('running');
        setBusy(true);
        try {
            const { tg } = await getMtprotoClient();
            say(`selected ${file.name} — ${fmtBytes(file.size)} (${file.size} bytes)`);
            const { manifest } = await startUpload(tg, channel.id, file, onPhase, say);
            await refreshList();
            setTransfer('ok');
            say(`manifest ${manifest.id} complete — RELOAD the page, then Verify read-back`);
        } catch (err) {
            await handleError(err);
            await refreshList(); // the partial manifest is on disk and resumable
        } finally {
            setBusy(false);
        }
    };

    /** Continue an interrupted upload from its bitmaps. */
    const runResume = async (file: File, manifestId: string) => {
        setPending({ file, manifestId });
        resetTransfer();
        setTransfer('running');
        setBusy(true);
        try {
            const stored = await getManifest(manifestId);
            if (!stored) throw new Error(`manifest ${manifestId} is gone`);
            const { tg } = await getMtprotoClient();
            const { manifest } = await resumeUpload(tg, file, stored, onPhase, say);
            await refreshList();
            setTransfer('ok');
            say(`manifest ${manifest.id} complete after resume — RELOAD, then Verify read-back`);
        } catch (err) {
            await handleError(err);
            await refreshList();
        } finally {
            setBusy(false);
        }
    };

    /** Re-run whatever the last attempt was, fresh or resumed. */
    const retry = () => {
        const p = pending;
        if (!p) return;
        if (p.manifestId) void runResume(p.file, p.manifestId);
        else void runFresh(p.file);
    };

    const probe = async (id: string) => {
        resetTransfer();
        setBusy(true);
        setProbeResult(null);
        try {
            const manifest = await getManifest(id);
            if (!manifest) throw new Error('manifest not found');
            const { tg } = await getMtprotoClient();
            const result = await probeManifest(tg, manifest, { log: say });
            setProbeResult(result);
            const best = result.levels.reduce((a, b) => (b.bytesPerSecond > a.bytesPerSecond ? b : a));
            say(
                `probe done — best ${(best.bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s at ` +
                `N=${best.concurrency}`
            );
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    const onPick = (ev: React.ChangeEvent<HTMLInputElement>) => {
        const file = ev.target.files?.[0];
        // Reset the input so the SAME file can be picked again after a failure.
        ev.target.value = '';
        if (!file) return;
        void runFresh(file);
    };

    /**
     * Second picker, used only for resume.
     *
     * A resume needs the SAME bytes back, and a browser cannot re-open a File from a
     * previous page load — so the user has to hand it over again. `runResume` checks
     * size and lastModified before reading anything, so picking the wrong file is
     * refused rather than silently spliced.
     */
    const onPickResume = (ev: React.ChangeEvent<HTMLInputElement>) => {
        const file = ev.target.files?.[0];
        ev.target.value = '';
        const id = resumeFor;
        setResumeFor(null);
        if (!file || !id) return;
        void runResume(file, id);
    };

    const askForResumeFile = (id: string) => {
        setResumeFor(id);
        resumeInput.current?.click();
    };

    const verify = async (id: string) => {
        resetTransfer();
        setBusy(true);
        setVerifyingId(id);
        setTransfer('running');
        setVerdict({ state: 'running' });
        try {
            const manifest = await getManifest(id);
            if (!manifest) throw new Error('manifest not found');

            // Refuse to compare digests that were produced under a different format.
            assertComparable(manifest);

            const { tg } = await getMtprotoClient();
            const source: ContentHash = {
                root: manifest.contentRoot,
                blocks: manifest.contentBlocks,
                byteLength: manifest.size,
            };

            const { hash, provenance, elapsedMs } = await readBackFromChannel(tg, manifest, onPhase, say);

            const cmp = compareHashes(source, hash);
            setVerdict({
                state: 'done',
                match: cmp.match,
                sourceRoot: source.root,
                readRoot: hash.root,
                sourceBytes: source.byteLength,
                readBytes: hash.byteLength,
                elapsedMs,
                provenance,
                reason: cmp.reason,
                firstDifferingOffset: cmp.firstDifferingOffset,
            });
            setTransfer(cmp.match ? 'ok' : 'fail');
            say(cmp.match ? `VERDICT: MATCH — ${cmp.reason}` : `VERDICT: MISMATCH — ${cmp.reason}`);
        } catch (err) {
            await handleError(err);
            setVerdict({ state: 'error', message: err instanceof Error ? err.message : String(err) });
        } finally {
            setBusy(false);
        }
    };

    const forget = async (id: string) => {
        await deleteManifest(id);
        await refreshList();
        say(`forgot local manifest ${id} (the Telegram message is untouched)`);
    };

    // Retry re-runs the last upload with the File already in memory. Gated on `ready`
    // because a revoked session clears it — retrying against a dead session would
    // just fail again, more slowly.
    const canRetry = transfer === 'fail' && pending !== null && ready && !busy;

    return (
        <div className="min-h-screen bg-background text-foreground p-6 max-w-4xl mx-auto">
            <h1 className="text-2xl font-bold">Storage — Stage 2.3a / 2.3b</h1>
            <p className="text-sm text-muted-foreground mt-1">
                Upload straight from this browser into your Telegram storage channel over MTProto,
                then verify the bytes came back identical. Nothing passes through our servers.
            </p>
            <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                1 GiB logical parts · 512 KiB protocol parts · {UPLOAD_SENDERS} senders · hashed in
                the same pass, so the file is read once
            </p>

            {/* Resume picker: hidden, opened by a row's Resume button. */}
            <input ref={resumeInput} type="file" onChange={onPickResume} className="hidden" />

            {!ready ? (
                <button
                    onClick={connect}
                    disabled={busy}
                    className="mt-5 px-4 py-2 rounded-xl bg-primary text-primary-foreground font-medium disabled:opacity-50"
                >
                    {busy ? 'Connecting…' : 'Connect'}
                </button>
            ) : (
                <div className="mt-5 flex flex-wrap items-center gap-3">
                    <input type="file" onChange={onPick} disabled={busy} className="text-sm" />
                    {channel && (
                        <span className="text-xs text-muted-foreground">
                            channel <strong>{channel.id}</strong> · {channel.origin}
                        </span>
                    )}
                </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
                <button
                    onClick={copyLog}
                    className="px-3 py-1.5 rounded-lg border border-border text-xs"
                >
                    {copied ? 'Copied' : 'Copy log'}
                </button>
                <button
                    onClick={downloadLog}
                    className="px-3 py-1.5 rounded-lg border border-border text-xs"
                >
                    Download .txt
                </button>
            </div>

            {error && (
                <div role="alert" className="mt-4 p-3 rounded-xl bg-destructive/10 border border-destructive/30">
                    <p className="text-sm text-destructive">{error}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                        {canRetry && (
                            <button
                                onClick={retry}
                                className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium"
                            >
                                {pending?.manifestId ? 'Resume' : 'Retry'} {pending?.file.name}
                            </button>
                        )}
                        <button
                            onClick={resetTransfer}
                            className="px-3 py-1.5 rounded-lg border border-border text-xs"
                        >
                            Clear
                        </button>
                        {!ready && (
                            <a
                                href="/lab/account"
                                className="px-3 py-1.5 rounded-lg border border-border text-xs"
                            >
                                Sign in again
                            </a>
                        )}
                    </div>
                </div>
            )}

            {phases.length > 0 && (
                <div className="mt-5 p-4 rounded-2xl border border-border">
                    {phases.map((p, i) => (
                        <PhaseRow
                            key={p.phase}
                            p={p}
                            state={
                                i < phases.length - 1
                                    ? 'ok'
                                    : transfer === 'running'
                                      ? 'active'
                                      : transfer === 'fail'
                                        ? 'fail'
                                        : 'ok'
                            }
                        />
                    ))}
                </div>
            )}

            {files.length > 0 && (
                <div className="mt-6">
                    <h2 className="text-sm font-semibold">Uploaded files</h2>
                    <p className="text-xs text-muted-foreground mt-1">
                        Reload the page before verifying — after a reload the local File handle is
                        gone, so a matching digest can only have come from Telegram.
                    </p>
                    <ul className="mt-3 space-y-3">
                        {files.map((f) => {
                            // Checked FIRST. A v1 manifest has no `status` and its parts
                            // carry no bitmap, so testing `status !== 'complete'` before
                            // the version would classify it as interrupted and then crash
                            // in resumePlan on an undefined bitmap.
                            const stale = f.schemaVersion !== MANIFEST_SCHEMA_VERSION;
                            const inProgress = !stale && f.status !== 'complete';
                            const plan = stale ? null : resumePlan(f);
                            return (
                                <li
                                    key={f.id}
                                    className={`p-3 rounded-xl border ${
                                        inProgress ? 'border-amber-500/40 bg-amber-500/5' : 'border-border'
                                    }`}
                                >
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                        <span className="font-medium text-sm">
                                            {f.name}
                                            {inProgress && (
                                                <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-600">
                                                    interrupted
                                                </span>
                                            )}
                                        </span>
                                        <span className="text-xs text-muted-foreground tabular-nums">
                                            {fmtBytes(f.size)} · {f.size} bytes
                                            {f.uploadMs > 0 && ` · ${fmtMs(f.uploadMs)} uploading`}
                                        </span>
                                    </div>

                                    {inProgress && plan ? (
                                        <>
                                            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                                                {plan.ackedParts}/{plan.totalParts} protocol parts acknowledged ·
                                                {' '}durable to {fmtBytes(plan.durableBytes)} ({plan.durableBytes} bytes) ·
                                                {' '}{percentOf(plan.durableBytes, f.size)}%
                                            </p>
                                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                resuming re-reads from byte {plan.durableBytes} and skips
                                                {' '}{plan.skippableParts} already-acknowledged part(s) above it
                                            </p>
                                        </>
                                    ) : (
                                        <>
                                            <p className="mt-1 text-[11px] font-mono break-all text-muted-foreground">
                                                root {f.contentRoot}
                                            </p>
                                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                {f.contentBlocks.length} × {fmtBytes(f.hashBlockSize)} blocks ·
                                                {' '}{f.hashDomain} · schema v{f.schemaVersion}
                                            </p>
                                        </>
                                    )}

                                    {!stale && (
                                        <ul className="mt-1.5 space-y-0.5">
                                            {f.parts.map((p) => (
                                                <li key={p.index} className="text-[11px] text-muted-foreground tabular-nums">
                                                    part {p.index + 1}/{f.parts.length} · {fmtBytes(p.size)} ·
                                                    {' '}{bitmapSummary(p)} ·
                                                    {' '}{p.messageId === null ? 'not posted' : `msg ${p.messageId} in ${p.chatId}`}
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                    {stale && (
                                        <p className="mt-1.5 text-[11px] text-muted-foreground tabular-nums">
                                            msg {f.parts[0]?.messageId} in {f.parts[0]?.chatId}
                                        </p>
                                    )}

                                    <div className="mt-2 flex flex-wrap gap-2">
                                        {inProgress ? (
                                            <button
                                                onClick={() => askForResumeFile(f.id)}
                                                disabled={busy || !ready}
                                                className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                                            >
                                                Resume — pick {f.name} again
                                            </button>
                                        ) : (
                                            <>
                                                <button
                                                    onClick={() => verify(f.id)}
                                                    disabled={busy || !ready || stale}
                                                    title={stale ? `schema v${f.schemaVersion} digests are not comparable` : undefined}
                                                    className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                                                >
                                                    {verifyingId === f.id && verdict.state === 'running'
                                                        ? 'Verifying…'
                                                        : 'Verify read-back'}
                                                </button>
                                                <button
                                                    onClick={() => probe(f.id)}
                                                    disabled={busy || !ready}
                                                    className="px-3 py-1.5 rounded-lg border border-border text-xs disabled:opacity-50"
                                                >
                                                    Probe read speed
                                                </button>
                                            </>
                                        )}
                                        <button
                                            onClick={() => forget(f.id)}
                                            disabled={busy}
                                            className="px-3 py-1.5 rounded-lg border border-border text-xs disabled:opacity-50"
                                        >
                                            Forget locally
                                        </button>
                                    </div>
                                    {stale && !inProgress && (
                                        <p className="mt-1.5 text-[11px] text-muted-foreground">
                                            Written under manifest schema v{f.schemaVersion}; the current schema is
                                            {' '}v{MANIFEST_SCHEMA_VERSION}. The Telegram message is untouched, but the
                                            record carries no resume state, so it can only be forgotten.
                                        </p>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}

            {verdict.state === 'done' && (
                <div
                    className={`mt-5 p-4 rounded-2xl border ${
                        verdict.match
                            ? 'border-primary/40 bg-primary/10'
                            : 'border-destructive/40 bg-destructive/10'
                    }`}
                >
                    <p className={`text-sm font-bold ${verdict.match ? '' : 'text-destructive'}`}>
                        {verdict.match ? 'MATCH — bytes round-tripped identically' : 'MISMATCH'}
                    </p>
                    <dl className="mt-2 text-[11px] space-y-1">
                        <div>
                            <dt className="text-muted-foreground">source root</dt>
                            <dd className="font-mono break-all">{verdict.sourceRoot}</dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">read-back root</dt>
                            <dd className="font-mono break-all">{verdict.readRoot}</dd>
                        </div>
                        <div className="tabular-nums">
                            <dt className="text-muted-foreground">bytes</dt>
                            <dd>
                                source {verdict.sourceBytes} · read-back {verdict.readBytes} ·
                                {' '}elapsed {fmtMs(verdict.elapsedMs)}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">bytes came from</dt>
                            <dd className="font-mono break-all">{verdict.provenance}</dd>
                        </div>
                        {!verdict.match && (
                            <div>
                                <dt className="text-muted-foreground">diagnosis</dt>
                                <dd className="text-destructive">{verdict.reason}</dd>
                            </div>
                        )}
                    </dl>
                </div>
            )}

            {probeResult && (
                <div className="mt-5 p-4 rounded-2xl border border-border">
                    <p className="text-sm font-semibold">Read concurrency</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                        Raw <code>upload.getFile</code> at {fmtBytes(probeResult.chunkSize)} per request against
                        dc {probeResult.dcId}, N requests in flight, no hashing. Upload for comparison ran at
                        10.8 MB/s with 8 parts of 512 KiB in flight.
                    </p>
                    <table className="mt-2 w-full text-[11px] tabular-nums">
                        <thead className="text-muted-foreground">
                            <tr className="text-left">
                                <th className="py-1 pr-3">N</th>
                                <th className="py-1 pr-3">MB/s</th>
                                <th className="py-1 pr-3">mean req</th>
                                <th className="py-1 pr-3">requests</th>
                                <th className="py-1 pr-3">bytes</th>
                                <th className="py-1">note</th>
                            </tr>
                        </thead>
                        <tbody>
                            {probeResult.levels.map((l) => (
                                <tr key={l.concurrency} className="border-t border-border/50">
                                    <td className="py-1 pr-3">{l.concurrency}</td>
                                    <td className="py-1 pr-3 font-medium">
                                        {(l.bytesPerSecond / (1024 * 1024)).toFixed(2)}
                                    </td>
                                    <td className="py-1 pr-3">{l.meanRequestMs} ms</td>
                                    <td className="py-1 pr-3">{l.requests}</td>
                                    <td className="py-1 pr-3">{l.bytes}</td>
                                    <td className="py-1 text-muted-foreground">
                                        {l.floodWaits.length > 0
                                            ? `${l.floodWaits.length} FLOOD_WAIT (${l.floodWaits
                                                  .map((f) => `${f.seconds}s`)
                                                  .join(', ')})`
                                            : (l.error ?? '')}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {log.length > 0 && (
                <pre className="mt-6 p-4 rounded-xl bg-muted/50 text-xs overflow-x-auto whitespace-pre-wrap">
                    {log.join('\n')}
                </pre>
            )}
        </div>
    );
}
