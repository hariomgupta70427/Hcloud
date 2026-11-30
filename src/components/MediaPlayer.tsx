import React, {
    forwardRef,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react';
import {
    ARROW_SEEK_SECONDS,
    CONTROLS_IDLE_MS,
    SKIP_SECONDS,
    bufferedEnd as bufferedEndOf,
    fmtTime,
    hitPct,
    nextRate,
    pctOf,
    rateLabel,
    shouldHideControls,
    skipTarget,
    volumeIcon,
} from '@/components/playerView';

/**
 * HCloud's own media player.
 *
 * The native `controls` attribute is replaced by an overlay built from the same
 * tokens as the rest of the app, with the behaviours a cloud-drive viewer needs:
 * buffered indicator on the seek bar (so a stall reads as "buffering", not
 * "broken"), skip buttons, playback rate, picture-in-picture and fullscreen on
 * video, keyboard shortcuts, and controls that fade away while playing and come
 * back on any movement. Every decision (skip math, rate cycle, hide rule, hit
 * testing) lives in playerView.ts and is unit-tested there; this file only wires
 * DOM events to those decisions.
 *
 * The forwarded ref is the underlying <video>/<audio> element, because the
 * failure classifier (mediaFailure.ts) probes THAT element -- a wrapper object
 * would make every failure look identical.
 */

export interface MediaPlayerProps {
    src: string;
    kind: 'video' | 'audio';
    fileName?: string;
    /**
     * Start playback as soon as the bytes allow. The page passes this only when the
     * open came from the user (double-click / tap), which IS a gesture, so the browser
     * allows it — a panel that opens paused every time reads as "the file did not open".
     */
    autoPlay?: boolean;
    onError?: () => void;
    className?: string;
    /**
     * Keep the playhead across `src` swaps (Track A, 29 Nov 2026). The
     * progressive bridge blob mints a longer blob URL per chunk, and a new
     * `src` resets the element to 0 — without this the viewer jumps back to
     * the start on every growth step. When set, the last known playhead is
     * saved and restored once the new source reports metadata. Off by
     * default: a fresh file must start at 0, never at a stale position.
     */
    preserveTimeOnSrcChange?: boolean;
}

/* ── icons (inline SVG, stroke = currentColor) ─────────────────────────── */

function Icon({ d, className }: { d: string; className?: string }) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
            strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
            <path d={d} />
        </svg>
    );
}
const IconPlay = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
);
const IconPause = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
);
const paths = {
    skipBack: 'M11 18V6l-8.5 6L11 18zm.5-6l8.5 6V6l-8.5 6z',
    skipFwd: 'M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z',
    volMuted: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3l2.5-2.5-1.4-1.4-2.6 2.4-2.5-2.4-1.4 1.4L11.6 12l-2.5 2.5 1.4 1.4 2.5-2.4 2.6 2.4 1.4-1.4-2.5-2.5z',
    volLow: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z',
    volHigh: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z',
    full: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
    exitFull: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h3v-3h2v5h-5v-2zm3-11V5h-2v5h5V8h-3z',
    pip: 'M19 7h-8v6h8V7zm2-4H3v16h18V3zm-2 14H5V5h14v12z',
};

/* ── the player ────────────────────────────────────────────────────────── */

export const MediaPlayer = forwardRef<HTMLVideoElement | HTMLAudioElement, MediaPlayerProps>(
    function MediaPlayer({ src, kind, fileName, autoPlay, onError, className, preserveTimeOnSrcChange }, forwardedRef) {
        const innerRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
        const boxRef = useRef<HTMLDivElement | null>(null);
        const barRef = useRef<HTMLDivElement | null>(null);

        const [playing, setPlaying] = useState(false);
        const [waiting, setWaiting] = useState(false);
        /** True from mount until metadata arrives, so an opening long file never looks dead. */
        const [loading, setLoading] = useState(true);
        const [current, setCurrent] = useState(0);
        const [duration, setDuration] = useState(0);
        const [buffered, setBuffered] = useState(0);
        const [volume, setVolume] = useState(1);
        const [muted, setMuted] = useState(false);
        const [rate, setRate] = useState(1);
        const [hidden, setHidden] = useState(false);
        const [hovering, setHovering] = useState(false);
        const [isFull, setIsFull] = useState(false);
        const [scrubbing, setScrubbing] = useState(false);

        /** Last playhead the element reported — the restore point for a src swap. */
        const lastKnownTime = useRef(0);
        /** The src the effect below has already seen, so first mount never restores. */
        const prevSrcRef = useRef(src);

        /* ── keep the playhead across src swaps (progressive bridge blob) ── */

        useEffect(() => {
            if (!preserveTimeOnSrcChange) return;
            if (prevSrcRef.current === src) return;
            prevSrcRef.current = src;
            const target = lastKnownTime.current;
            if (target <= 0) return;
            const m = innerRef.current;
            if (!m) return;
            const restore = () => {
                // A growing blob's duration grows too; never seek past it.
                const d = m.duration;
                if (Number.isFinite(d) && d > 0 && target >= d) return;
                try {
                    m.currentTime = target;
                } catch {
                    /* the element refused the seek — play from 0 */
                }
            };
            // Metadata may already be there (cached blob); try now, and on the event.
            restore();
            m.addEventListener('loadedmetadata', restore);
            return () => m.removeEventListener('loadedmetadata', restore);
        }, [src, preserveTimeOnSrcChange]);

        const lastInteract = useRef<number>(Date.now());
        const touch = useCallback(() => {
            lastInteract.current = Date.now();
            setHidden(false);
        }, []);

        const setRefs = useCallback(
            (el: HTMLVideoElement | HTMLAudioElement | null) => {
                innerRef.current = el;
                if (typeof forwardedRef === 'function') forwardedRef(el);
                else if (forwardedRef) (forwardedRef as React.MutableRefObject<unknown>).current = el;
            },
            [forwardedRef]
        );

        const el = () => innerRef.current;

        /* ── transport ── */

        const toggle = useCallback(() => {
            const m = el();
            if (!m) return;
            if (m.paused) void m.play();
            else m.pause();
            touch();
        }, [touch]);

        const seekTo = useCallback((t: number) => {
            const m = el();
            if (!m) return;
            m.currentTime = t;
            setCurrent(t);
        }, []);

        const skip = useCallback((delta: number) => {
            const m = el();
            if (!m) return;
            seekTo(skipTarget(m.currentTime, delta, m.duration));
            touch();
        }, [seekTo, touch]);

        const cycleRate = useCallback(() => {
            setRate((r) => {
                const n = nextRate(r);
                const m = el();
                if (m) m.playbackRate = n;
                return n;
            });
            touch();
        }, [touch]);

        const toggleMute = useCallback(() => {
            setMuted((mu) => {
                const m = el();
                if (m) m.muted = !mu;
                return !mu;
            });
            touch();
        }, [touch]);

        const changeVolume = useCallback((v: number) => {
            const m = el();
            const nv = Math.min(1, Math.max(0, v));
            if (m) {
                m.volume = nv;
                m.muted = nv === 0;
            }
            setVolume(nv);
            setMuted(nv === 0);
            touch();
        }, [touch]);

        const toggleFull = useCallback(() => {
            const box = boxRef.current;
            if (!box) return;
            if (document.fullscreenElement) {
                void document.exitFullscreen();
                // Best-effort: release the orientation lock the player took
                // on the way in (below). A missing API is not an error.
                try {
                    void (screen.orientation as unknown as { unlock?: () => void } | undefined)?.unlock?.();
                } catch {
                    /* older browsers: no orientation API */
                }
            } else {
                void box.requestFullscreen?.();
                // Best-effort (v1.2.2, issue 3): a video fills a phone
                // screen in landscape. The lock needs a user gesture (this
                // click is one) and may be refused — no fullscreen yet, or
                // the browser disallows it — so a refusal is swallowed, not
                // surfaced. Audio never locks: its fullscreen is a card,
                // not a picture.
                if (kind === 'video') {
                    try {
                        const p = (
                            screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined
                        )?.lock?.('landscape');
                        void p?.catch(() => {});
                    } catch {
                        /* older browsers: no orientation API */
                    }
                }
            }
            touch();
        }, [touch, kind]);

        const togglePip = useCallback(async () => {
            const m = el();
            if (!m || m.tagName !== 'VIDEO' || !document.pictureInPictureEnabled) return;
            try {
                if (document.pictureInPictureElement) await document.exitPictureInPicture();
                else await (m as HTMLVideoElement).requestPictureInPicture();
            } catch {
                // PiP can be refused (e.g. no user gesture on some browsers); the
                // button is an affordance, not a promise.
            }
            touch();
        }, [touch]);

        /* ── fullscreen tracking ── */

        useEffect(() => {
            const onFs = () => setIsFull(document.fullscreenElement === boxRef.current);
            document.addEventListener('fullscreenchange', onFs);
            return () => document.removeEventListener('fullscreenchange', onFs);
        }, []);

        /* ── auto-hide controls while playing ── */

        useEffect(() => {
            const iv = setInterval(() => {
                setHidden(shouldHideControls(Date.now() - lastInteract.current, hovering, !playing));
            }, 200);
            return () => clearInterval(iv);
        }, [hovering, playing]);

        /* ── keyboard ── */

        const onKeyDown = (e: React.KeyboardEvent) => {
            switch (e.key) {
                case ' ':
                case 'k': e.preventDefault(); toggle(); break;
                case 'ArrowLeft': e.preventDefault(); skip(-ARROW_SEEK_SECONDS); break;
                case 'ArrowRight': e.preventDefault(); skip(ARROW_SEEK_SECONDS); break;
                case 'j': skip(-SKIP_SECONDS); break;
                case 'l': skip(SKIP_SECONDS); break;
                case 'm': toggleMute(); break;
                case 'f': if (kind === 'video') toggleFull(); break;
                case 'ArrowUp': e.preventDefault(); changeVolume(volume + 0.05); break;
                case 'ArrowDown': e.preventDefault(); changeVolume(volume - 0.05); break;
                default: return;
            }
        };

        /* ── seek bar drag ── */

        const barSeek = useCallback((clientX: number) => {
            const bar = barRef.current;
            const m = el();
            if (!bar || !m || !Number.isFinite(m.duration) || m.duration <= 0) return;
            const rect = bar.getBoundingClientRect();
            seekTo(hitPct(clientX, rect.left, rect.width) * m.duration);
        }, [seekTo]);

        useEffect(() => {
            if (!scrubbing) return;
            const move = (e: PointerEvent) => barSeek(e.clientX);
            const up = () => { setScrubbing(false); touch(); };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            return () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
            };
        }, [scrubbing, barSeek, touch]);

        /* ── element events ── */

        const syncFromElement = () => {
            const m = el();
            if (!m) return;
            setCurrent(m.currentTime);
            lastKnownTime.current = m.currentTime;
            setDuration(Number.isFinite(m.duration) ? m.duration : 0);
            setBuffered(bufferedEndOf(m.buffered, m.currentTime, m.duration));
        };

        const vol = volumeIcon(volume, muted);
        const playedPct = pctOf(current, duration);
        const bufferedPct = pctOf(buffered, duration);
        const isVideo = kind === 'video';
        const showSurface = isVideo;

        const controlsCls = [
            'transition-all duration-300',
            hidden && playing ? 'opacity-0 translate-y-1 pointer-events-none' : 'opacity-100',
        ].join(' ');

        const btnCls = 'hc-video-btn';
        const smallBtnCls = 'hc-video-btn-small';

        return (
            <div
                ref={boxRef}
                tabIndex={0}
                onKeyDown={onKeyDown}
                onMouseMove={touch}
                onMouseEnter={() => setHovering(true)}
                onMouseLeave={() => setHovering(false)}
                className={[
                    'hc-video-shell select-none',
                    isFull ? 'h-full' : '',
                    // Windows round 2 item 1: audio is a compact card, not a
                    // video surface — the modifier class puts the controls
                    // in-flow below the audio head (see index.css) instead of
                    // overlaying the shell's bottom over the vinyl disc.
                    isVideo ? '' : 'hc-video-shell--audio',
                    className ?? '',
                ].join(' ')}
                style={isFull || !isVideo ? undefined : { maxHeight: '60vh' }}
                role="region"
                aria-label={fileName ? `Player for ${fileName}` : 'Media player'}
            >
                {showSurface ? (
                    <video
                        ref={setRefs as React.Ref<HTMLVideoElement>}
                        src={src}
                        autoPlay={autoPlay}
                        preload="metadata"
                        onError={onError}
                        onClick={toggle}
                        onDoubleClick={toggleFull}
                        onLoadStart={() => setLoading(true)}
                        onLoadedMetadata={() => { setLoading(false); syncFromElement(); }}
                        onCanPlay={() => setLoading(false)}
                        onTimeUpdate={syncFromElement}
                        onProgress={syncFromElement}
                        onPlay={() => { setPlaying(true); touch(); }}
                        onPause={() => { setPlaying(false); setHidden(false); }}
                        onWaiting={() => setWaiting(true)}
                        onPlaying={() => setWaiting(false)}
                        onEnded={() => { setPlaying(false); setHidden(false); }}
                        className={`hc-video-media ${isFull ? 'h-full object-contain' : ''} ${hidden && playing ? 'cursor-none' : ''}`}
                    />
                ) : (
                    <audio
                        ref={setRefs as React.Ref<HTMLAudioElement>}
                        src={src}
                        autoPlay={autoPlay}
                        preload="metadata"
                        onError={onError}
                        onLoadStart={() => setLoading(true)}
                        onLoadedMetadata={() => { setLoading(false); syncFromElement(); }}
                        onCanPlay={() => setLoading(false)}
                        onTimeUpdate={syncFromElement}
                        onProgress={syncFromElement}
                        onPlay={() => { setPlaying(true); touch(); }}
                        onPause={() => { setPlaying(false); setHidden(false); }}
                        onWaiting={() => setWaiting(true)}
                        onPlaying={() => setWaiting(false)}
                        onEnded={() => { setPlaying(false); setHidden(false); }}
                    />
                )}

                {/*
                 * Audio cover: a vinyl disc, Spotify-vinyl-view style. The
                 * file has no embedded artwork to show (Telegram audio rarely
                 * carries any, and reading ID3 art would mean a second fetch
                 * per file), so the label is a crafted monogram — the file's
                 * first letter on the pine label — never a broken <img>. The
                 * disc spins while playing and stops on pause, and the spin
                 * is switched off entirely under prefers-reduced-motion (CSS).
                 * The disc itself is the play/pause button: the big, obvious
                 * target a real player gives you, next to the transport row.
                 */}
                {!isVideo && (
                    <div className="hc-audio-head">
                        <button
                            onClick={toggle}
                            aria-label={playing ? 'Pause' : 'Play'}
                            title={playing ? 'Pause' : 'Play'}
                            className={`hc-audio-disc${playing ? ' hc-audio-disc--spinning' : ''}`}
                        >
                            <span className="hc-audio-disc-label" aria-hidden="true">
                                {monogram(fileName)}
                            </span>
                            {!playing && (
                                <span className="hc-audio-disc-play" aria-hidden="true">
                                    <IconPlay className="h-5 w-5" />
                                </span>
                            )}
                        </button>
                        <div className="hc-audio-info min-w-0">
                            <p className="hc-audio-title">{fileName ?? 'Audio'}</p>
                            <p className="hc-audio-status">
                                {playing ? 'Playing' : loading ? 'Loading…' : waiting ? 'Buffering…' : pausedText(playing, current, duration)}
                            </p>
                            <div className="hc-audio-eq" aria-hidden="true">
                                {[0, 1, 2, 3, 4].map((i) => (
                                    <span
                                        key={i}
                                        className={`w-1.5 rounded-full bg-primary ${playing ? 'animate-[player-eq_0.9s_ease-in-out_infinite]' : 'h-2 opacity-40'}`}
                                        style={playing ? { animationDelay: `${i * 0.13}s`, height: '40%' } : undefined}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {/* center overlay: big play when paused, spinner while buffering */}
                {isVideo && !playing && (
                    <button
                        onClick={toggle}
                        aria-label="Play"
                        className="hc-video-center-play animate-[player-pop_0.18s_ease-out]"
                    >
                        <IconPlay className="h-8 w-8 translate-x-0.5" />
                    </button>
                )}
                {waiting && playing && (
                    <div className="absolute inset-0 grid place-items-center pointer-events-none" aria-hidden="true">
                        <svg className="hc-video-spinner h-10 w-10 animate-spin" viewBox="0 0 24 24" fill="none">
                            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
                            <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                        </svg>
                    </div>
                )}
                {isVideo && loading && !playing && (
                    <p role="status" className="hc-video-loading">
                        Loading file…
                    </p>
                )}

                {/* controls */}
                <div className={`hc-video-controls ${controlsCls}`}>
                    {/* seek bar */}
                    <div
                        ref={barRef}
                        role="slider"
                        aria-label="Seek"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(playedPct)}
                        tabIndex={0}
                        onKeyDown={(e) => {
                            // The wrapper div handles ArrowLeft/Right too; without
                            // stopPropagation a focused seek bar would skip TWICE
                            // (2 x ARROW_SEEK_SECONDS) per press.
                            if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); skip(-ARROW_SEEK_SECONDS); }
                            if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); skip(ARROW_SEEK_SECONDS); }
                        }}
                        onPointerDown={(e) => {
                            e.preventDefault();
                            setScrubbing(true);
                            barSeek(e.clientX);
                            touch();
                        }}
                        className="hc-video-seek"
                    >
                        <div className="hc-video-seek-buffered" style={{ width: `${bufferedPct}%` }} />
                        <div className="hc-video-seek-played" style={{ width: `${playedPct}%` }} />
                        <div className="hc-video-seek-knob" style={{ left: `${playedPct}%` }} />
                    </div>

                    {/* buttons row */}
                    <div className="mt-1 flex items-center gap-1">
                        <button onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className={btnCls}>
                            {playing ? <IconPause className="h-5 w-5" /> : <IconPlay className="h-5 w-5" />}
                        </button>
                        <button onClick={() => skip(-SKIP_SECONDS)} aria-label={`Back ${SKIP_SECONDS} seconds`} className={btnCls}>
                            <Icon d={paths.skipBack} className="h-5 w-5" />
                        </button>
                        <button onClick={() => skip(SKIP_SECONDS)} aria-label={`Forward ${SKIP_SECONDS} seconds`} className={btnCls}>
                            <Icon d={paths.skipFwd} className="h-5 w-5" />
                        </button>
                        <span className="hc-video-time">
                            {fmtTime(current)} / {fmtTime(duration)}
                        </span>

                        <div className="flex-1" />

                        <button onClick={cycleRate} aria-label="Playback speed" className={smallBtnCls}>
                            {rateLabel(rate)}
                        </button>
                        <button onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className={btnCls}>
                            <Icon
                                d={vol === 'muted' ? paths.volMuted : vol === 'low' ? paths.volLow : paths.volHigh}
                                className="h-5 w-5"
                            />
                        </button>
                        <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={muted ? 0 : volume}
                            aria-label="Volume"
                            onChange={(e) => changeVolume(Number(e.target.value))}
                            className="hc-video-volume"
                        />
                        {isVideo && document.pictureInPictureEnabled && (
                            <button onClick={togglePip} aria-label="Picture in picture" className={btnCls}>
                                <Icon d={paths.pip} className="h-5 w-5" />
                            </button>
                        )}
                        {isVideo && (
                            <button onClick={toggleFull} aria-label={isFull ? 'Exit fullscreen' : 'Fullscreen'} className={btnCls}>
                                <Icon d={isFull ? paths.exitFull : paths.full} className="h-5 w-5" />
                            </button>
                        )}
                    </div>
                </div>
            </div>
        );
    }
);

function pausedText(playing: boolean, current: number, duration: number): string {
    if (playing) return 'Playing';
    if (current > 0 && Number.isFinite(duration) && current < duration) return 'Paused';
    return 'Ready';
}

/**
 * The disc label's monogram: the first letter or digit of the file name,
 * upper-cased. A crafted placeholder — audio files on Telegram almost never
 * carry embedded art, and a letter can never 404 the way an <img> can.
 */
function monogram(fileName?: string): string {
    const m = /[A-Za-z0-9]/.exec(fileName ?? '');
    return m ? m[0].toUpperCase() : '#';
}
