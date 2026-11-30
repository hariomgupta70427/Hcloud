import { useState, useEffect, useCallback, useRef } from 'react';
import {
    getMtprotoClient,
    supportsMtprotoWorker,
    isSessionRevoked,
    resetLocalSession,
} from '@/lib/mtprotoPort';
import { CHANNEL_SCHEMA_VERSION, resolveStorageChannel } from '@/lib/storageChannel';
import { MANIFEST_SCHEMA_VERSION, type FileManifest } from '@/lib/fileManifest';
import { listManifests } from '@/lib/manifestStore';
import { getFileIndex, indexStatus, resyncIndexFromChannel, flushIndexOps, seedIndexToChannel, type TelegramIndexStatus } from '@/index/index';
import { inspectChannel, rebuildFromChannel, type RebuildSummary } from '@/services/rebuildChannel';
import { decideOpenMode, TEXT_PREVIEW_LIMIT, type OpenDecision } from '@/lib/openMode';
import {
    attachRangeHandler,
    isStreamWorker,
    registerStreamWorker,
    streamUrl,
    readerFor,
    selfTestBridge,
    type StreamActivity,
    type BridgeSelfTest,
} from '@/lib/streamBridge';
import { classifyMediaFailure, type ClassifiedFailure } from '@/lib/mediaFailure';
import { READ_CONCURRENCY } from '@/services/fileReader';

/**
 * /lab/files — Stage 2.3c and 2.3d, operable.
 *
 * A generic file-opening path rather than a video player. The Service Worker serves
 * any stored file with the right Content-Type and full Range support, so video,
 * audio, images, PDF and text all open through the same code — and anything the
 * browser cannot handle offers a download with the reason in plain language (§19).
 *
 * The seek storm is here rather than in a checklist because 2.3d's gate is five
 * seeks under two seconds each, and a number you have to time by hand is a number
 * nobody re-measures.
 */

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

function fmtMs(ms: number): string {
    if (ms < 1000) return `${Math.round(ms)} ms`;
    return `${(ms / 1000).toFixed(2)} s`;
}

const KIND_LABEL: Record<OpenDecision['mode']['kind'], string> = {
    video: 'Video',
    audio: 'Audio',
    image: 'Image',
    pdf: 'PDF',
    text: 'Text',
    download: 'Download only',
};

interface Seek {
    to: number;
    ms: number;
}

export default function FilesLabPage() {
    const [files, setFiles] = useState<FileManifest[]>([]);
    const [open, setOpen] = useState<{ manifest: FileManifest; decision: OpenDecision } | null>(null);
    const [swReady, setSwReady] = useState(false);
    const [controlled, setControlled] = useState(false);
    const [mtReady, setMtReady] = useState(false);
    const [activity, setActivity] = useState<StreamActivity[]>([]);
    const [seeks, setSeeks] = useState<Seek[]>([]);
    const [textPreview, setTextPreview] = useState<{ text: string; truncated: boolean } | null>(null);
    const [failure, setFailure] = useState<ClassifiedFailure | null>(null);
    const [selfTest, setSelfTest] = useState<{ name: string; result: BridgeSelfTest } | null>(null);
    const [log, setLog] = useState<string[]>([
        `build ${__BUILD_SHA__} · built ${__BUILD_TIME__} · marker schemaVersion ${CHANNEL_SCHEMA_VERSION}`,
    ]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [report, setReport] = useState<string[] | null>(null);
    const [summary, setSummary] = useState<RebuildSummary | null>(null);
    const [idxStatus, setIdxStatus] = useState<TelegramIndexStatus | null>(null);
    const [repairId, setRepairId] = useState('');
    const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
    const seekStart = useRef<number>(0);

    const say = useCallback((line: string) => {
        setLog((prev) => [...prev, `${new Date().toISOString().slice(11, 23)}  ${line}`]);
    }, []);

    const onActivity = useCallback((a: StreamActivity) => {
        setActivity((prev) => [...prev.slice(-40), a]);
    }, []);

    const refresh = useCallback(async () => {
        setFiles(await listManifests());
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    /**
     * Attach the range handler at MOUNT, before any button is pressed.
     *
     * A Service Worker registered in an earlier session is already controlling this
     * page on load, so it can be asked for bytes immediately. With the handler behind
     * the Connect button, such a request went unanswered until the worker's timeout —
     * and the first version reported that silence as a codec failure.
     */
    useEffect(() => {
        attachRangeHandler({ log: say, onActivity });
        const script = navigator.serviceWorker?.controller?.scriptURL;
        if (script) {
            // Only OUR script counts as controlling. This page reported "already
            // controlling" for `sw.js` too, which is the same wrong answer /files acted
            // on — it just happened to survive because Connect re-registers afterwards.
            const ours = isStreamWorker(script);
            setControlled(ours);
            setSwReady(ours);
            say(
                ours
                    ? 'our service worker from an earlier session is already controlling this page'
                    : `a DIFFERENT service worker is controlling this page: ${script} — Connect will replace it`
            );
        }
    }, [say, onActivity]);

    const logText = useCallback(
        () =>
            [
                '# HCloud Stage 2.3c/2.3d streaming transcript',
                `# captured ${new Date().toISOString()}`,
                '',
                ...log,
            ].join('\n'),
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
        a.download = `hcloud-2.3cd-${__BUILD_SHA__}-${Date.now()}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const handleError = useCallback(
        async (err: unknown) => {
            if (isSessionRevoked(err)) {
                const text = (err as { text?: string }).text ?? 'revoked';
                say(`REVOKED: ${text} — clearing local session`);
                setError(`Session no longer valid (${text}). Sign in again at /lab/account.`);
                await resetLocalSession({ reload: false });
                setMtReady(false);
                return;
            }
            const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
            say(`ERROR: ${msg}`);
            setError(msg);
        },
        [say]
    );

    /**
     * Connect the MTProto client and install the Service Worker.
     *
     * Both are needed before anything can open: the worker intercepts the range
     * requests, and the page answers them from Telegram. A registered-but-not-yet
     * controlling worker is reported rather than glossed over — until it controls the
     * page, a media element's fetch is not intercepted and playback simply 404s.
     */
    const connect = async () => {
        setBusy(true);
        setError(null);
        try {
            if (!supportsMtprotoWorker()) {
                throw new Error('This browser cannot host the one Telegram connection account mode requires.');
            }
            await getMtprotoClient();
            setMtReady(true);
            say('MTProto client ready');

            await registerStreamWorker(say);
            setSwReady(true);

            // `registerStreamWorker` returns whether OUR script is the controller — a
            // non-null `navigator.serviceWorker.controller` was never that question, and
            // answering it wrong is what made every /files click 404 on d3a32ea (§21.13).
            if (isStreamWorker(navigator.serviceWorker.controller?.scriptURL)) {
                setControlled(true);
                say('service worker is controlling this page — range requests will be intercepted');
            } else {
                say(
                    `service worker registered but the controller is ` +
                    `${navigator.serviceWorker.controller?.scriptURL ?? 'absent'} — waiting`
                );
                navigator.serviceWorker.addEventListener(
                    'controllerchange',
                    () => {
                        setControlled(isStreamWorker(navigator.serviceWorker.controller?.scriptURL));
                        say(`controller changed to ${navigator.serviceWorker.controller?.scriptURL ?? 'none'}`);
                    },
                    { once: true }
                );
            }
            await refresh();
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    /**
     * Read the storage channel and report what is in it. Writes nothing.
     *
     * Separate from the rebuild, and first, because "what is actually recoverable" is a
     * question that must be answerable WITHOUT mutating the index. The channel is
     * resolved by its pinned marker (never by title, §17.6d), so this also confirms
     * which channel is being read.
     */
    const inspect = async () => {
        setBusy(true);
        setError(null);
        setReport(null);
        setSummary(null);
        try {
            const { tg } = await getMtprotoClient();
            const channel = await resolveStorageChannel(tg, { log: say });
            say(`inspecting channel ${channel.id} ("${channel.title}", ${channel.origin})`);
            const { report: lines } = await inspectChannel(tg, channel.id, say);
            setReport(lines);
            // Into the log too, so "Copy log" carries the inventory as one artifact.
            for (const line of lines) say(line);
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    /**
     * Rebuild the local index from the channel.
     *
     * Idempotent: the manifest id is derived from the channel coordinates, so a second
     * run adds nothing. Rebuilt entries carry no Merkle digest and land at the root —
     * `summary.limitation` says so on screen rather than only in a comment.
     */
    const rebuild = async () => {
        setBusy(true);
        setError(null);
        try {
            const { tg } = await getMtprotoClient();
            const index = await getFileIndex();
            const channel = await resolveStorageChannel(tg, { log: say });
            say(`rebuilding the index from channel ${channel.id} ("${channel.title}")`);
            const result = await rebuildFromChannel(tg, channel.id, index, say);
            setSummary(result);
            setReport(result.report);
            say(
                `rebuild done: ${result.added.length} added, ${result.alreadyPresent.length} already present, ` +
                `${result.refused.length} refused, ${result.failed.length} failed`
            );
            await refresh();
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    /**
     * Task 2.4 controls.
     *
     * `getFileIndex()` is awaited in each of these because the index opens lazily, and
     * `indexStatus()` returns null until it has. Reading the status after the action is
     * what puts the route, the queue depth and the unverifiable count on screen rather
     * than only in the console.
     */
    /**
     * Point this device at a specific channel and repair its marker.
     *
     * 🔴 THE RECOVERY PATH FOR §29, and the id comes from the USER. On 2026-09-13 this app
     * decided for itself which channel to use and got it wrong six times, so the one thing
     * this control must not do is choose. It re-pins an existing marker rather than posting
     * a second, never creates a channel, and never deletes anything.
     */
    const repairChannel = async () => {
        const raw = repairId.trim();
        const id = Number(raw);
        if (!Number.isInteger(id) || id === 0) {
            setError(`"${raw}" is not a channel id. It looks like -1004332910998.`);
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const { repairStorageChannel } = await import('@/index/index');
            const result = await repairStorageChannel(id, say);
            say(`repair complete: ${result.action} on ${result.channelId}`);
            say('reload the page so the index reopens against this channel');
            await refreshIndexStatus();
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    const refreshIndexStatus = async () => {
        await getFileIndex();
        setIdxStatus(indexStatus());
    };

    /**
     * Write the first snapshot from this device.
     *
     * THE ORDER MATTERS AND IS ENFORCED HERE: queued ops are posted first, so the snapshot
     * describes a state the channel already agrees with rather than one it is behind.
     */
    const seedIndex = async () => {
        setBusy(true);
        setError(null);
        try {
            await getFileIndex();
            await flushIndexOps();
            const outcome = await seedIndexToChannel();
            // Three outcomes, not one ambiguous refusal: `already-has-index` is a success,
            // `nothing-to-seed` is a warning. The old message said both at once (§30.5).
            say(`SEED ${outcome.kind}: ${outcome.detail}`);
            if (outcome.kind === 'nothing-to-seed') {
                setError(outcome.detail);
            }
            await refreshIndexStatus();
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    const flushOps = async () => {
        setBusy(true);
        setError(null);
        try {
            await getFileIndex();
            await flushIndexOps();
            say('queued ops posted');
            await refreshIndexStatus();
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    /**
     * Re-read the channel over the local mirror.
     *
     * This is the §25.5 gate WITHOUT clearing site data: it discards the local list and
     * rebuilds it from the channel alone. A tree that survives this survives a wipe.
     */
    const resync = async () => {
        setBusy(true);
        setError(null);
        try {
            await getFileIndex();
            const report = await resyncIndexFromChannel();
            // 🔴 PRINT THE REPORT. This action used to log nothing at all, so an empty
            // channel and a successful rebuild looked identical (§29).
            say(
                `re-read channel ${report.channelId}: route ${report.route}, ` +
                `${report.entriesRead} entr${report.entriesRead === 1 ? 'y' : 'ies'} read, ` +
                `snapshot ${report.snapshotPresent ? `present (${report.snapshotRecords} record(s))` : 'ABSENT'}, ` +
                `${report.oplogMessages} oplog message(s) carrying ${report.ops} op(s), ` +
                `${report.documents} document(s), ${report.orphans} orphan(s). ` +
                `Mirror held ${report.mirrorBefore} before` +
                (report.repaired > 0 ? `, ${report.repaired} repaired` : '') +
                `, ${report.openable}.`
            );
            if (report.refusedReason) {
                say(`REFUSED: ${report.refusedReason}`);
                setError(report.refusedReason);
            } else if (report.entriesRead === 0) {
                say('THE CHANNEL RETURNED NOTHING. This is not a pass — there is no index there to read.');
            } else {
                say(`re-read replaced the local list with ${report.entriesRead} entr${report.entriesRead === 1 ? 'y' : 'ies'} from Telegram`);
            }
            await refreshIndexStatus();
            await refresh();
        } catch (err) {
            await handleError(err);
        } finally {
            setBusy(false);
        }
    };

    const openFile = async (manifest: FileManifest) => {
        const decision = decideOpenMode(manifest.name, manifest.mimeType);
        setOpen({ manifest, decision });
        setSeeks([]);
        setTextPreview(null);
        setFailure(null);
        setSelfTest(null);
        setError(null);
        say(
            `open ${manifest.name} — ${decision.mode.kind} (${decision.mode.mime}), ` +
            `${decision.mode.note}`
        );
        if (decision.userMessage) say(`user-facing: ${decision.userMessage}`);

        if (decision.mode.kind === 'text') {
            // Fetched through the Service Worker with a Range header, deliberately:
            // it is the same path the player uses, so a text preview is also a live
            // test that range serving works for a non-media consumer.
            setBusy(true);
            try {
                const end = Math.min(TEXT_PREVIEW_LIMIT, manifest.size) - 1;
                const res = await fetch(streamUrl(manifest), {
                    headers: { Range: `bytes=0-${end}` },
                });
                say(`text preview: HTTP ${res.status} ${res.headers.get('content-range') ?? ''}`);
                const buf = new Uint8Array(await res.arrayBuffer());
                setTextPreview({
                    text: new TextDecoder('utf-8', { fatal: false }).decode(buf),
                    truncated: manifest.size > TEXT_PREVIEW_LIMIT,
                });
            } catch (err) {
                await handleError(err);
            } finally {
                setBusy(false);
            }
        }
    };

    /**
     * A media element failed. Find out WHAT failed before saying anything.
     *
     * Never assume a codec problem: the element reports "unsupported source" for a
     * missing response, an error status, an empty body and a real decode failure with
     * the same code. The classifier probes the same URL and reports what actually
     * happened.
     */
    const onMediaError = async () => {
        const el = mediaRef.current;
        const target = open?.manifest;
        if (!el || !target) return;
        const classified = await classifyMediaFailure(el, target, selfTestBridge);
        setFailure(classified);
        say(`media failure [${classified.kind}] ${classified.headline}`);
        say(`  evidence: ${classified.detail}`);
    };

    /** Ask the bridge for 16 bytes and print everything that comes back. */
    const runSelfTest = async (manifest: FileManifest) => {
        setBusy(true);
        try {
            const result = await selfTestBridge(manifest);
            setSelfTest({ name: manifest.name, result });
            say(
                `bridge self-test on ${manifest.name}: ` +
                (result.networkError
                    ? `NO RESPONSE (${result.networkError})`
                    : `HTTP ${result.status} ${result.statusText}, ${result.bytes}/${result.expectedBytes} bytes, ` +
                      `Content-Range ${result.contentRange ?? 'absent'}, Content-Type ${result.contentType ?? 'absent'}, ` +
                      `stage ${result.stage ?? 'absent'}, sw v${result.swVersion ?? '?'}, ` +
                      `bridge ${result.bridgeMs ?? '?'} ms`) +
                ` — ${result.elapsedMs} ms total`
            );
            if (result.error) say(`  X-HCloud-Error: ${result.error}`);
        } finally {
            setBusy(false);
        }
    };

    /** Time one seek, from the request to the `seeked` event. */
    const onSeeking = () => {
        seekStart.current = performance.now();
    };
    const onSeeked = () => {
        const el = mediaRef.current;
        if (!el || seekStart.current === 0) return;
        const ms = performance.now() - seekStart.current;
        seekStart.current = 0;
        const to = el.currentTime;
        setSeeks((prev) => [...prev.slice(-9), { to, ms }]);
        say(`seek to ${to.toFixed(1)}s completed in ${fmtMs(ms)}`);
    };

    /**
     * Five seeks, spread across the file, timed.
     *
     * 2.3d's gate is five seeks under two seconds each with aborts visible. Doing it
     * from a button rather than by hand means the number is reproducible and the
     * abort count in the activity panel lines up with the seeks that caused it.
     */
    const seekStorm = async () => {
        const el = mediaRef.current;
        if (!el) return;
        if (!Number.isFinite(el.duration) || el.duration <= 0) {
            say('cannot run the seek storm: duration is not known yet, let it load first');
            return;
        }
        setBusy(true);
        setSeeks([]);
        say(`seek storm: 5 seeks across ${el.duration.toFixed(1)}s`);
        try {
            // Deliberately out of order and far apart, so each one has to discard the
            // read-ahead the previous seek started.
            const fractions = [0.85, 0.12, 0.62, 0.31, 0.97];
            for (const f of fractions) {
                const target = Math.min(el.duration - 0.5, Math.max(0, el.duration * f));
                const started = performance.now();
                await new Promise<void>((resolve) => {
                    const done = () => {
                        el.removeEventListener('seeked', done);
                        el.removeEventListener('error', done);
                        resolve();
                    };
                    el.addEventListener('seeked', done, { once: true });
                    el.addEventListener('error', done, { once: true });
                    el.currentTime = target;
                    // A seek that never completes must not hang the storm.
                    setTimeout(done, 10000);
                });
                const ms = performance.now() - started;
                setSeeks((prev) => [...prev, { to: target, ms }]);
                say(`seek ${(f * 100).toFixed(0)}% → ${target.toFixed(1)}s in ${fmtMs(ms)}`);
            }
            const reader = readerFor(open?.manifest.id ?? '');
            if (reader) {
                const s = reader.stats;
                say(
                    `after the storm: ${s.requests} upload.getFile, ${s.cacheHits} cache hits, ` +
                    `${s.aborted} aborted, ${s.settled} settled away, ${s.refreshedReferences} reference refreshes, ` +
                    `${s.migrations} DC migrations, ${reader.cachedChunks} chunks cached`
                );
                say(
                    `concurrency: peak ${s.maxInFlight} upload.getFile in flight ` +
                    `(scheduler limit ${READ_CONCURRENCY}), download pool ` +
                    `${s.downloadPoolSize < 0 ? 'unknown' : s.downloadPoolSize} connection(s)`
                );
            }
        } finally {
            setBusy(false);
        }
    };

    const activeReader = open ? readerFor(open.manifest.id) : undefined;
    const inFlight = activity.length > 0 ? activity[activity.length - 1].inFlight : 0;
    const worstSeek = seeks.reduce((m, s) => Math.max(m, s.ms), 0);

    return (
        <div className="min-h-screen bg-background text-foreground p-6 max-w-4xl mx-auto">
            <h1 className="text-2xl font-bold">Files — Stage 2.3c / 2.3d</h1>
            <p className="text-sm text-muted-foreground mt-1">
                Every file is served from Telegram through a Service Worker with real byte ranges, so
                video, audio, images, PDF and text all open with the same code. Anything the browser
                cannot handle offers a download and says why.
            </p>
            <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                1 MiB range reads · {READ_CONCURRENCY} in flight (measured plateau) · in-flight reads
                abort on seek
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2">
                {!mtReady || !swReady ? (
                    <button
                        onClick={connect}
                        disabled={busy}
                        className="px-4 py-2 rounded-xl bg-primary text-primary-foreground font-medium disabled:opacity-50"
                    >
                        {busy ? 'Connecting…' : 'Connect and install the worker'}
                    </button>
                ) : (
                    <span className="text-xs text-muted-foreground">
                        MTProto ready · service worker {controlled ? 'controlling' : 'registered, not controlling'}
                    </span>
                )}
                <button onClick={copyLog} className="px-3 py-1.5 rounded-lg border border-border text-xs">
                    {copied ? 'Copied' : 'Copy log'}
                </button>
                <button onClick={downloadLog} className="px-3 py-1.5 rounded-lg border border-border text-xs">
                    Download .txt
                </button>
            </div>

            {swReady && !controlled && (
                <div className="mt-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
                    <p className="text-sm">
                        The service worker is registered but is not controlling this page yet, so range
                        requests are not being intercepted. Reload once.
                    </p>
                    <button
                        onClick={() => window.location.reload()}
                        className="mt-2 px-3 py-1.5 rounded-lg border border-border text-xs"
                    >
                        Reload
                    </button>
                </div>
            )}

            {error && (
                <div role="alert" className="mt-4 p-3 rounded-xl bg-destructive/10 border border-destructive/30">
                    <p className="text-sm text-destructive">{error}</p>
                </div>
            )}

            {/*
              * Recovery from the channel.
              *
              * This is here because the index was ACTUALLY LOST: a browser data wipe
              * emptied the manifest store while every byte stayed in the storage
              * channel. Inspect answers what is recoverable without writing anything;
              * Rebuild repopulates the index from the documents alone.
              */}
            <div className="mt-6 p-4 rounded-xl border border-border">
                <h2 className="text-sm font-semibold">Recover the index from Telegram</h2>
                <p className="text-xs text-muted-foreground mt-1">
                    The file list lives in this browser. Clearing site data loses it while the bytes
                    stay in the storage channel, so it can be rebuilt from the channel — without the
                    Merkle digests, the folder tree, or any rename, none of which the channel carries.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                    <button
                        onClick={() => void inspect()}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium disabled:opacity-50"
                    >
                        {busy ? 'Working…' : 'Inspect channel (read-only)'}
                    </button>
                    <button
                        onClick={() => void rebuild()}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                    >
                        Rebuild index from channel
                    </button>
                </div>

                {summary && (
                    <div className="mt-3 text-xs space-y-1">
                        <p className="tabular-nums">
                            {summary.messages} message(s) · {summary.documents} document(s) ·{' '}
                            {summary.files.length} file(s) grouped · {summary.added.length} added ·{' '}
                            {summary.alreadyPresent.length} already present
                        </p>
                        {!summary.markerFound && (
                            <p className="text-amber-600">
                                No pinned marker was found in this channel — check it is the right one.
                            </p>
                        )}
                        {summary.renamed.length > 0 && (
                            <div className="text-muted-foreground">
                                {summary.renamed.map((r) => (
                                    <p key={r.from}>
                                        renamed for the index: {r.from} → {r.to} ({r.why})
                                    </p>
                                ))}
                            </div>
                        )}
                        {summary.refused.length > 0 && (
                            <div className="text-destructive">
                                {summary.refused.map((r) => (
                                    <p key={r.name}>refused {r.name}: {r.reason}</p>
                                ))}
                            </div>
                        )}
                        {summary.failed.length > 0 && (
                            <div className="text-destructive">
                                {summary.failed.map((f) => (
                                    <p key={f.name}>failed {f.name}: {f.reason}</p>
                                ))}
                            </div>
                        )}
                        <p className="text-muted-foreground">{summary.limitation}</p>
                    </div>
                )}

                {report && (
                    <pre className="mt-3 p-3 rounded-lg bg-muted text-[10px] leading-relaxed overflow-x-auto max-h-96 whitespace-pre-wrap">
                        {report.join('\n')}
                    </pre>
                )}
            </div>

            <div className="mt-6 p-4 rounded-xl border border-amber-600/40">
                <h2 className="text-sm font-semibold">Point HCloud at the right channel</h2>
                <p className="text-xs text-muted-foreground mt-1">
                    Use this if HCloud has created a duplicate storage channel. Enter the channel
                    that holds your files — it re-pins the existing marker if there is one, posts a
                    marker only if there is none, and makes this device use that channel. It never
                    creates a channel and never deletes a message. <strong>Reload the page
                    afterwards.</strong>
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                        value={repairId}
                        onChange={(e) => setRepairId(e.target.value)}
                        placeholder="-1004332910998"
                        spellCheck={false}
                        className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-mono min-w-56"
                    />
                    <button
                        onClick={() => void repairChannel()}
                        disabled={busy || repairId.trim() === ''}
                        className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                    >
                        {busy ? 'Working…' : 'Use this channel and repair its marker'}
                    </button>
                </div>
            </div>

            {/*
              * The DURABLE index — Task 2.4.
              *
              * Distinct from recovery above, and the distinction is the point. Recovery
              * reads bytes back out of the channel and produces a flat list. This writes
              * the index itself INTO the channel, so a rebuild replays the folder tree and
              * every rename instead of losing them.
              *
              * Seed must be run BEFORE clearing site data. Until a snapshot exists in the
              * channel, clearing site data loses the tree for a second time — the channel
              * has nothing to replay.
              */}
            <div className="mt-6 p-4 rounded-xl border border-border">
                <h2 className="text-sm font-semibold">Durable index in the channel (2.4)</h2>
                <p className="text-xs text-muted-foreground mt-1">
                    Every folder, rename, move and trash is written to the storage channel as an
                    oplog message, with a compacted snapshot pinned in front of it. Seed writes the
                    first snapshot from what this device knows — run it before clearing site data,
                    or the folder tree is lost again.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                    <button
                        onClick={() => void seedIndex()}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                    >
                        {busy ? 'Working…' : 'Seed the channel from this device'}
                    </button>
                    <button
                        onClick={() => void flushOps()}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium disabled:opacity-50"
                    >
                        Post queued ops now
                    </button>
                    <button
                        onClick={() => void resync()}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium disabled:opacity-50"
                    >
                        Re-read the index from the channel
                    </button>
                    <button
                        onClick={() => void refreshIndexStatus()}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium disabled:opacity-50"
                    >
                        Refresh status
                    </button>
                </div>

                {idxStatus && (
                    <div className="mt-3 text-xs space-y-1">
                        <p className="tabular-nums">
                            route <span className="font-medium">{idxStatus.route}</span> ·{' '}
                            {idxStatus.connected ? 'channel reachable' : 'LOCAL ONLY'} ·{' '}
                            {idxStatus.pending} op(s) queued ·{' '}
                            snapshot {idxStatus.snapshotPresent ? 'present' : 'ABSENT'}
                        </p>
                        {!idxStatus.snapshotPresent && (
                            <p className="text-amber-600">
                                No snapshot in the channel yet. Do NOT clear site data — the folder
                                tree and every rename exist only on this device until you seed.
                            </p>
                        )}
                        {idxStatus.unverifiable > 0 && (
                            <p className="text-muted-foreground">
                                {idxStatus.unverifiable} entr{idxStatus.unverifiable === 1 ? 'y' : 'ies'} have
                                no Merkle digest and are recorded as unverifiable. Those files predate the
                                oplog; no digest was invented for them, so read-back verification is not
                                possible for them.
                            </p>
                        )}
                        {idxStatus.error && <p className="text-destructive">{idxStatus.error}</p>}
                        {idxStatus.lines.map((line, i) => (
                            <p key={i} className="text-muted-foreground font-mono text-[11px]">
                                {line}
                            </p>
                        ))}
                    </div>
                )}
            </div>

            <div className="mt-6">
                <h2 className="text-sm font-semibold">Your files</h2>
                {files.length === 0 && (
                    <p className="text-xs text-muted-foreground mt-1">
                        Nothing stored on this device yet — upload something at{' '}
                        <a href="/lab/storage" className="underline">/lab/storage</a>, or rebuild the
                        index from the channel above if you had files before.
                    </p>
                )}
                <ul className="mt-3 space-y-2">
                    {files.map((f) => {
                        const stale = f.schemaVersion !== MANIFEST_SCHEMA_VERSION;
                        const incomplete = !stale && f.status !== 'complete';
                        const decision = decideOpenMode(f.name, f.mimeType);
                        const openable = !stale && !incomplete;
                        return (
                            <li
                                key={f.id}
                                className={`p-3 rounded-xl border ${
                                    open?.manifest.id === f.id ? 'border-primary/50 bg-primary/5' : 'border-border'
                                }`}
                            >
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <span className="font-medium text-sm break-all">{f.name}</span>
                                    <span className="text-xs text-muted-foreground tabular-nums">
                                        {fmtBytes(f.size)} · {f.parts.length} part(s)
                                    </span>
                                </div>
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                    <span
                                        className={`inline-block px-1.5 py-0.5 rounded mr-2 ${
                                            decision.mode.kind === 'download'
                                                ? 'bg-muted text-muted-foreground'
                                                : 'bg-primary/15 text-primary'
                                        }`}
                                    >
                                        {KIND_LABEL[decision.mode.kind]}
                                    </span>
                                    {decision.mode.mime} · {decision.mode.note}
                                </p>
                                {decision.userMessage && (
                                    <p className="mt-1 text-[11px] text-muted-foreground">{decision.userMessage}</p>
                                )}
                                <div className="mt-2 flex flex-wrap gap-2">
                                    {openable && decision.mode.kind !== 'download' && (
                                        <button
                                            onClick={() => void openFile(f)}
                                            disabled={busy || !controlled}
                                            className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                                        >
                                            Open
                                        </button>
                                    )}
                                    {openable && (
                                        <a
                                            href={streamUrl(f, 'attachment')}
                                            download={f.name}
                                            className={`px-3 py-1.5 rounded-lg border border-border text-xs ${
                                                controlled ? '' : 'pointer-events-none opacity-50'
                                            }`}
                                        >
                                            Download
                                        </a>
                                    )}
                                    {openable && (
                                        <button
                                            onClick={() => void runSelfTest(f)}
                                            disabled={busy}
                                            title="Ask the bridge for 16 bytes and print the status, headers and byte count"
                                            className="px-3 py-1.5 rounded-lg border border-border text-xs disabled:opacity-50"
                                        >
                                            Test the bridge
                                        </button>
                                    )}
                                    {incomplete && (
                                        <span className="text-[11px] text-amber-600">
                                            still uploading — resume it at /lab/storage
                                        </span>
                                    )}
                                    {stale && (
                                        <span className="text-[11px] text-muted-foreground">
                                            manifest schema v{f.schemaVersion}; needs v{MANIFEST_SCHEMA_VERSION}
                                        </span>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>

            {open && (
                <div className="mt-6 p-4 rounded-2xl border border-border">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-sm font-semibold break-all">{open.manifest.name}</h2>
                        <button
                            onClick={() => setOpen(null)}
                            className="px-3 py-1.5 rounded-lg border border-border text-xs"
                        >
                            Close
                        </button>
                    </div>

                    {failure && (
                        <div
                            className={`mt-3 p-3 rounded-xl border ${
                                failure.kind === 'decode'
                                    ? 'bg-amber-500/10 border-amber-500/30'
                                    : 'bg-destructive/10 border-destructive/30'
                            }`}
                        >
                            <p className="text-xs uppercase tracking-wide text-muted-foreground">
                                {failure.kind === 'decode'
                                    ? 'Decode failure — bytes were delivered'
                                    : `Transport failure — ${failure.kind}`}
                            </p>
                            <p
                                className={`text-sm mt-1 ${
                                    failure.kind === 'decode' ? '' : 'text-destructive font-medium'
                                }`}
                            >
                                {failure.headline}
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground break-all">{failure.detail}</p>
                            {failure.downloadHelps ? (
                                <a
                                    href={streamUrl(open.manifest, 'attachment')}
                                    download={open.manifest.name}
                                    className="inline-block mt-2 px-3 py-1.5 rounded-lg border border-border text-xs"
                                >
                                    Download instead
                                </a>
                            ) : (
                                // Deliberately no download button: the transport is what
                                // failed, so offering a download would be offering the same
                                // broken path and calling it a workaround.
                                <p className="mt-2 text-[11px] text-muted-foreground">
                                    Downloading would use the same broken path, so it is not offered.
                                    Fix the bridge first — the stage above says where it broke.
                                </p>
                            )}
                        </div>
                    )}

                    {(open.decision.mode.kind === 'video' || open.decision.mode.kind === 'audio') && (
                        <>
                            {open.decision.mode.kind === 'video' ? (
                                <video
                                    ref={mediaRef as React.RefObject<HTMLVideoElement>}
                                    src={streamUrl(open.manifest)}
                                    controls
                                    preload="metadata"
                                    onSeeking={onSeeking}
                                    onSeeked={onSeeked}
                                    onError={() => void onMediaError()}
                                    className="mt-3 w-full rounded-xl bg-black max-h-[60vh]"
                                />
                            ) : (
                                <audio
                                    ref={mediaRef as React.RefObject<HTMLAudioElement>}
                                    src={streamUrl(open.manifest)}
                                    controls
                                    preload="metadata"
                                    onSeeking={onSeeking}
                                    onSeeked={onSeeked}
                                    onError={() => void onMediaError()}
                                    className="mt-3 w-full"
                                />
                            )}
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <button
                                    onClick={() => void seekStorm()}
                                    disabled={busy}
                                    className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                                >
                                    Seek storm — 5 seeks
                                </button>
                                {seeks.length > 0 && (
                                    <span
                                        className={`text-xs tabular-nums ${
                                            worstSeek > 2000 ? 'text-destructive font-medium' : ''
                                        }`}
                                    >
                                        worst {fmtMs(worstSeek)} · budget 2.00 s
                                    </span>
                                )}
                            </div>
                            {seeks.length > 0 && (
                                <ul className="mt-2 space-y-0.5">
                                    {seeks.map((s, i) => (
                                        <li key={i} className="text-[11px] text-muted-foreground tabular-nums">
                                            seek {i + 1} → {s.to.toFixed(1)}s in {fmtMs(s.ms)}
                                            {s.ms > 2000 ? ' — OVER BUDGET' : ''}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </>
                    )}

                    {open.decision.mode.kind === 'image' && (
                        <img
                            src={streamUrl(open.manifest)}
                            alt={open.manifest.name}
                            className="mt-3 max-w-full max-h-[60vh] rounded-xl"
                        />
                    )}

                    {open.decision.mode.kind === 'pdf' && (
                        <>
                            {/* An iframe, not <object>/<embed>: our CSP sets object-src 'none'. */}
                            <iframe
                                src={streamUrl(open.manifest)}
                                title={open.manifest.name}
                                className="mt-3 w-full h-[70vh] rounded-xl border border-border bg-white"
                            />
                            <p className="mt-1 text-[11px] text-muted-foreground">
                                Some browsers download a PDF rather than framing it. If the frame stays
                                blank, use Download.
                            </p>
                        </>
                    )}

                    {open.decision.mode.kind === 'text' && (
                        <>
                            {textPreview ? (
                                <>
                                    <pre className="mt-3 p-3 rounded-xl bg-muted/50 text-xs overflow-auto max-h-[60vh] whitespace-pre-wrap">
                                        {textPreview.text}
                                    </pre>
                                    {textPreview.truncated && (
                                        <p className="mt-1 text-[11px] text-muted-foreground">
                                            First {fmtBytes(TEXT_PREVIEW_LIMIT)} of {fmtBytes(open.manifest.size)} —
                                            served as a byte range, not a whole-file download.
                                        </p>
                                    )}
                                </>
                            ) : (
                                <p className="mt-3 text-xs text-muted-foreground">Reading the first bytes…</p>
                            )}
                        </>
                    )}

                    <p className="mt-3 text-[11px] text-muted-foreground break-all">
                        served from <code>{streamUrl(open.manifest)}</code> · root{' '}
                        {open.manifest.contentRoot.slice(0, 24)}…
                    </p>
                </div>
            )}

            {selfTest && (
                <div
                    className={`mt-5 p-4 rounded-2xl border ${
                        selfTest.result.ok
                            ? 'border-primary/40 bg-primary/10'
                            : 'border-destructive/40 bg-destructive/10'
                    }`}
                >
                    <p className={`text-sm font-semibold ${selfTest.result.ok ? '' : 'text-destructive'}`}>
                        Bridge self-test — {selfTest.result.ok ? 'PASS' : 'FAIL'} · {selfTest.name}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                        16 bytes requested through the Service Worker, so a broken bridge cannot be
                        mistaken for a codec problem.
                    </p>
                    <dl className="mt-2 text-[11px] space-y-0.5 tabular-nums">
                        {selfTest.result.networkError ? (
                            <div>
                                <dt className="text-muted-foreground">result</dt>
                                <dd className="text-destructive break-all">
                                    no response at all — {selfTest.result.networkError}. The worker is not
                                    controlling this page, or it threw out of respondWith.
                                </dd>
                            </div>
                        ) : (
                            <>
                                <div>
                                    <dt className="text-muted-foreground">status</dt>
                                    <dd>
                                        {selfTest.result.status} {selfTest.result.statusText}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">bytes</dt>
                                    <dd>
                                        {selfTest.result.bytes} of {selfTest.result.expectedBytes} requested
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">Content-Range</dt>
                                    <dd className="break-all">{selfTest.result.contentRange ?? 'absent'}</dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">Content-Type</dt>
                                    <dd className="break-all">{selfTest.result.contentType ?? 'absent'}</dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">stage · sw · bridge</dt>
                                    <dd>
                                        {selfTest.result.stage ?? 'absent'} · v{selfTest.result.swVersion ?? '?'} ·{' '}
                                        {selfTest.result.bridgeMs ?? '?'} ms
                                    </dd>
                                </div>
                                {selfTest.result.error && (
                                    <div>
                                        <dt className="text-muted-foreground">X-HCloud-Error</dt>
                                        <dd className="text-destructive break-all">{selfTest.result.error}</dd>
                                    </div>
                                )}
                            </>
                        )}
                        <div>
                            <dt className="text-muted-foreground">elapsed</dt>
                            <dd>{selfTest.result.elapsedMs} ms</dd>
                        </div>
                    </dl>
                </div>
            )}

            {(activity.length > 0 || activeReader) && (
                <div className="mt-5 p-4 rounded-2xl border border-border">
                    <p className="text-sm font-semibold">Range activity</p>
                    <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                        {inFlight} range(s) in flight
                        {activeReader &&
                            ` · ${activeReader.stats.requests} upload.getFile · peak ${activeReader.stats.maxInFlight} in flight ` +
                            `(limit ${READ_CONCURRENCY}) · pool ${activeReader.stats.downloadPoolSize < 0 ? '?' : activeReader.stats.downloadPoolSize} · ` +
                            `${activeReader.stats.cacheHits} cache hits · ${activeReader.stats.aborted} aborted · ` +
                            `${activeReader.stats.settled} settled · ${activeReader.stats.refreshedReferences} reference refreshes · ` +
                            `${activeReader.stats.migrations} DC migrations · ${activeReader.cachedChunks} chunks cached`}
                    </p>
                    <ul className="mt-2 space-y-0.5 max-h-40 overflow-auto">
                        {activity.slice().reverse().map((a, i) => (
                            <li key={i} className="text-[11px] text-muted-foreground break-all">
                                <span
                                    className={
                                        a.kind === 'error'
                                            ? 'text-destructive'
                                            : a.kind === 'cancelled'
                                              ? 'text-amber-600'
                                              : ''
                                    }
                                >
                                    {a.kind}
                                </span>{' '}
                                {a.detail}
                            </li>
                        ))}
                    </ul>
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
