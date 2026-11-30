import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
    applyPhoneDefault,
    checkCode,
    checkPhone,
    codeDeliveryLine,
    DEFAULT_PHONE_PREFIX,
    DEFAULT_SIGN_IN_METHOD,
    explainAuthError,
    NO_SHARED_WORKER,
    passwordCheckingPhase,
    QR_INSTRUCTIONS,
    resendLine,
    TWO_FA_FLOOD_WARNING,
    TWO_FA_PROMISE,
    WHY_TELEGRAM,
    type AuthFailure,
    type PhoneStage,
    type SignInMethod,
} from '@/pages/signInView';
import { AlertTriangle, Loader2, Lock, Phone, QrCode, RefreshCw, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/Brand';
import { isCapacitorShell } from '@/lib/capacitorShell';
import { isTauriShell } from '@/lib/tauriShell';

/**
 * The product sign-in. Telegram QR, or Telegram phone + code, both on this device.
 *
 * 🔴 NO SERVER IS INVOLVED IN SIGNING IN. Every call here goes through the SharedWorker
 * to Telegram directly (invariant 1 and 3). There is no `/api` call on this page, no
 * session is ever POSTed anywhere, and the 2FA password computes its SRP proof inside
 * mtcute in this browser — Telegram receives a proof, never the password.
 *
 * The app this replaces did the opposite: the old BYOD service POSTed
 * `{ phone, code, phoneCodeHash, sessionString, password }` to a Vercel function, which
 * computed SRP server-side and stored the resulting full-account session in Firestore.
 * This page exists so that is gone, not merely discouraged.
 *
 * EVERY DECISION IS IN `signInView.ts`, WHICH IS TESTED. This component calls mtcute,
 * holds transient UI state, and renders; it chooses nothing — not the error wording, not
 * where to navigate, not whether a code is complete.
 *
 * No component from the old app is imported, deliberately: that is what lets the entire
 * old component tree be deleted without this page noticing.
 */

/**
 * mtcute, loaded on demand.
 *
 * 🔴 NOT A STATIC IMPORT, FOR A MEASURED REASON. The stack behind `getMtprotoClient` is
 * ~1.2 MB. A static import here puts all of it in the chunk that has to arrive before
 * the login screen can paint, so the user stares at a blank page while a megabyte
 * downloads — the same mistake as the old `App.tsx` pulling in Firebase, one layer down.
 * Deferring it lets the form render immediately and shows "Requesting a code…" while the
 * library arrives.
 */
async function client() {
    const { getMtprotoClient } = await import('@/lib/mtprotoPort');
    return getMtprotoClient();
}

type Phase =
    | { kind: 'idle' }
    | { kind: 'working'; note: string }
    | { kind: 'failed'; failure: AuthFailure };

interface CodeState {
    phone: string;
    phoneCodeHash: string;
    length: number;
    delivery: string;
    resend: string | null;
}

export default function SignInPage({
    onSignedIn,
    supported,
}: {
    onSignedIn: () => void;
    /**
     * Whether this browser can run MTProto at all, decided by `useSession` and passed
     * in. Passed rather than re-checked so this page needs no static mtcute import.
     */
    supported: boolean;
}) {
    const [method, setMethod] = useState<SignInMethod>(
        // Phone OTP is the default on every platform (DEFAULT_SIGN_IN_METHOD
        // in signInView.ts — the decisions module, so this page chooses
        // nothing). QR stays one tap away. Previously this branched on the
        // Capacitor shell: Android opened on phone while web and the
        // Windows app opened on QR.
        DEFAULT_SIGN_IN_METHOD,
    );
    const [phase, setPhase] = useState<Phase>({ kind: 'idle' });

    /* QR */
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [qrScanned, setQrScanned] = useState(false);

    /* Phone */
    const [stage, setStage] = useState<PhoneStage>('phone');
    // Prefilled with the default country code (+91, Track A): the user types their
    // 10-digit number after it. It is only an initial value — deleting it and
    // typing another code works exactly as before.
    const [phone, setPhone] = useState(`${DEFAULT_PHONE_PREFIX} `);
    const [code, setCode] = useState('');
    const [sent, setSent] = useState<CodeState | null>(null);

    /* 2FA, for both flows */
    const [pwOpen, setPwOpen] = useState(false);
    const [pwValue, setPwValue] = useState('');
    const [pwHint, setPwHint] = useState<string | null>(null);
    const [pwError, setPwError] = useState<string | null>(null);
    const [pwBusy, setPwBusy] = useState(false);
    /**
     * How the QR flow's password callback hands control to the form.
     *
     * `signInQr` asks for the password by awaiting a function we supply, so the promise
     * is resolved by the submit handler rather than returned by it.
     */
    const pwResolve = useRef<((value: string) => void) | null>(null);

    /** Cancels an in-flight sign-in when the user switches method or leaves. */
    const abort = useRef<AbortController | null>(null);

    const clearPassword = useCallback(() => {
        // Cleared from component state as soon as it has been used or abandoned. It is
        // never written to storage, never put in a URL, and never logged.
        setPwValue('');
        setPwOpen(false);
        setPwHint(null);
        setPwError(null);
        setPwBusy(false);
        pwResolve.current = null;
    }, []);

    useEffect(
        () => () => {
            abort.current?.abort();
        },
        []
    );

    const fail = useCallback((err: unknown) => {
        setPhase({ kind: 'failed', failure: explainAuthError(err) });
    }, []);

    /* ── QR ──────────────────────────────────────────────────────────────────── */

    const startQr = useCallback(async () => {
        abort.current?.abort();
        const controller = new AbortController();
        abort.current = controller;

        setQrDataUrl(null);
        setQrScanned(false);
        setPhase({ kind: 'working', note: 'Asking Telegram for a login code…' });

        try {
            const { tg } = await client();
            if (controller.signal.aborted) return;

            await tg.signInQr({
                onUrlUpdated: (url) => {
                    // The URL is a login token. It is rendered to an image in this tab by
                    // a bundled encoder and sent nowhere — an image API would hand a
                    // one-time credential to a third party.
                    QRCode.toDataURL(url, { width: 288, margin: 2 })
                        .then((data) => {
                            if (!controller.signal.aborted) setQrDataUrl(data);
                        })
                        .catch(() => setQrDataUrl(null));
                    setPhase({ kind: 'working', note: 'Waiting for you to scan…' });
                },
                onQrScanned: () => {
                    // Say something immediately: several seconds can pass between the scan
                    // and the next screen, and a frozen QR reads as a failed scan.
                    setQrScanned(true);
                    setQrDataUrl(null);
                    setPhase({ kind: 'working', note: 'Scan accepted — completing sign-in…' });
                },
                /**
                 * Passed as a FUNCTION on purpose. mtcute treats a function password as
                 * dynamic, so PASSWORD_HASH_INVALID re-prompts inside the SAME
                 * authorisation. A plain string throws instead, discarding the accepted
                 * login token and forcing a fresh scan for every typo.
                 */
                password: async () => {
                    setPhase({ kind: 'working', note: 'Two-step verification required.' });
                    setPwOpen(true);
                    setPwBusy(false);
                    setPwError(null);
                    // The hint is cosmetic and must never gate typing, so it is not awaited.
                    void client()
                        .then(({ tg: c }) => c.getPasswordHint())
                        .then((hint) => hint && setPwHint(hint))
                        .catch(() => {});
                    return new Promise<string>((resolve) => {
                        pwResolve.current = resolve;
                    });
                },
                invalidPasswordCallback: async () => {
                    setPwBusy(false);
                    setPwError('Incorrect password. Try again.');
                    // The "Checking…" line must go away with the answer: leaving the
                    // phase at "checking" under an error would read as still working.
                    setPhase({ kind: 'idle' });
                },
                abortSignal: controller.signal,
            });

            if (controller.signal.aborted) return;
            clearPassword();
            onSignedIn();
        } catch (err) {
            if (controller.signal.aborted) return;
            clearPassword();
            fail(err);
        }
    }, [clearPassword, fail, onSignedIn]);

    // Start the QR as soon as the tab is shown: a QR login with a "start" button is one
    // click of pure ceremony, and the token is short-lived anyway.
    useEffect(() => {
        if (!supported || method !== 'qr') return;
        void startQr();
        return () => abort.current?.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [supported, method]);

    /* ── Phone ───────────────────────────────────────────────────────────────── */

    const submitPhone = useCallback(async () => {
        const check = checkPhone(phone);
        if (check.kind !== 'ok') return;
        abort.current?.abort();
        const controller = new AbortController();
        abort.current = controller;

        setPhase({ kind: 'working', note: 'Asking Telegram to send a code…' });
        try {
            const { tg } = await client();
            const result = await tg.sendCode({
                phone: check.e164,
                abortSignal: controller.signal,
            });
            if (controller.signal.aborted) return;

            // `sendCode` returns a User when a future auth token let Telegram skip the
            // code entirely. That is a completed sign-in, not a step.
            if (!('phoneCodeHash' in result)) {
                onSignedIn();
                return;
            }

            setSent({
                phone: check.e164,
                phoneCodeHash: result.phoneCodeHash,
                length: result.length,
                delivery: codeDeliveryLine(result.type, check.e164),
                resend: resendLine(result.nextType, result.timeout),
            });
            setCode('');
            setStage('code');
            setPhase({ kind: 'idle' });
        } catch (err) {
            if (controller.signal.aborted) return;
            fail(err);
        }
    }, [phone, fail, onSignedIn]);

    const submitCode = useCallback(async () => {
        if (!sent) return;
        const check = checkCode(code, sent.length);
        if (check.kind !== 'ok') return;

        setPhase({ kind: 'working', note: 'Checking the code…' });
        try {
            const { tg } = await client();
            await tg.signIn({
                phone: sent.phone,
                phoneCodeHash: sent.phoneCodeHash,
                phoneCode: check.code,
            });
            clearPassword();
            onSignedIn();
        } catch (err) {
            const failure = explainAuthError(err);
            // 2FA is not a failure of the code — the code was right. Move to the password
            // step rather than reporting an error over a correct entry.
            if (failure.retry === 'retype-password') {
                setStage('password');
                setPwOpen(true);
                setPwError(null);
                setPwBusy(false);
                setPhase({ kind: 'idle' });
                void client()
                    .then(({ tg: c }) => c.getPasswordHint())
                    .then((hint) => hint && setPwHint(hint))
                    .catch(() => {});
                return;
            }
            setPhase({ kind: 'failed', failure });
        }
    }, [sent, code, clearPassword, onSignedIn]);

    const resend = useCallback(async () => {
        if (!sent) return;
        setPhase({ kind: 'working', note: 'Asking for a new code…' });
        try {
            const { tg } = await client();
            const result = await tg.resendCode({
                phone: sent.phone,
                phoneCodeHash: sent.phoneCodeHash,
            });
            setSent({
                phone: sent.phone,
                phoneCodeHash: result.phoneCodeHash,
                length: result.length,
                delivery: codeDeliveryLine(result.type, sent.phone),
                resend: resendLine(result.nextType, result.timeout),
            });
            setCode('');
            setPhase({ kind: 'idle' });
        } catch (err) {
            fail(err);
        }
    }, [sent, fail]);

    /* ── 2FA submit, shared by both flows ────────────────────────────────────── */

    const submitPassword = useCallback(async () => {
        if (pwValue.length === 0 || pwBusy) return;
        setPwBusy(true);
        setPwError(null);
        // Immediate feedback (Track A): the check is a network round trip — an SRP
        // proof computed and verified — and the phone flow used to leave the phase
        // `idle` while it ran, so the status line went dead and the wait read as a
        // frozen form. Say what is happening the moment the user submits.
        setPhase(passwordCheckingPhase());

        // The QR flow is waiting on a promise; hand it the value and let mtcute continue
        // inside the same authorisation.
        if (pwResolve.current) {
            const resolve = pwResolve.current;
            pwResolve.current = null;
            const value = pwValue;
            setPwValue('');
            resolve(value);
            return;
        }

        // The phone flow owns the call itself.
        try {
            const { tg } = await client();
            const value = pwValue;
            setPwValue('');
            await tg.checkPassword(value);
            clearPassword();
            onSignedIn();
        } catch (err) {
            const failure = explainAuthError(err);
            setPwBusy(false);
            if (failure.retry === 'retype-password') {
                setPwError(failure.headline);
                setPhase({ kind: 'idle' });
                return;
            }
            clearPassword();
            setPhase({ kind: 'failed', failure });
        }
    }, [pwValue, pwBusy, clearPassword, onSignedIn]);

    const restart = useCallback(() => {
        abort.current?.abort();
        clearPassword();
        setSent(null);
        setCode('');
        setStage('phone');
        setPhase({ kind: 'idle' });
        if (method === 'qr') void startQr();
    }, [clearPassword, method, startQr]);

    /* ── Render ──────────────────────────────────────────────────────────────── */

    if (!supported) {
        return (
            <Shell>
                <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
                    <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-500" />
                    <div>
                        <p className="text-sm font-semibold">This browser cannot run HCloud.</p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{NO_SHARED_WORKER}</p>
                    </div>
                </div>
            </Shell>
        );
    }

    // The default country code is applied before validation, so a bare Indian
    // mobile typed after clearing the prefill still just works (Track A).
    const phoneCheck = checkPhone(applyPhoneDefault(phone));
    /** The prefilled "+91 " alone is not a number the user typed — it must not be flagged as "too short" before they have typed anything. */
    const phoneIsPrefixOnly = phone.trim() === DEFAULT_PHONE_PREFIX;
    const codeState = sent ? checkCode(code, sent.length) : null;
    const working = phase.kind === 'working';

    return (
        <Shell>
            {/* Method picker. Two real tabs, phone first: it is the default
                on every platform, and a phone cannot scan its own screen. */}
            <div role="tablist" aria-label="Sign-in method" className="hc-auth-tabs">
                {(['phone', 'qr'] as const).map((m) => (
                    <button
                        key={m}
                        role="tab"
                        aria-selected={method === m}
                        onClick={() => {
                            if (method === m) return;
                            abort.current?.abort();
                            clearPassword();
                            setPhase({ kind: 'idle' });
                            setStage('phone');
                            setSent(null);
                            setCode('');
                            setMethod(m);
                        }}
                        className={`hc-auth-tab ${method === m ? 'is-active' : ''}`}
                    >
                        {m === 'qr' ? <><QrCode size={16} aria-hidden /> Scan QR code</> : <><Phone size={16} aria-hidden /> Phone number</>}
                    </button>
                ))}
            </div>

            {phase.kind === 'failed' && (
                <div role="alert" className="notice notice-danger mt-5">
                    <AlertTriangle size={17} className="mt-0.5 shrink-0 text-destructive" />
                    <div className="min-w-0">
                        <p className="text-sm font-semibold text-destructive">{phase.failure.headline}</p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{phase.failure.detail}</p>
                        {phase.failure.waitSeconds !== null && (
                            <p className="mt-1 text-xs font-medium tabular-nums">
                                Wait {phase.failure.waitSeconds}s.
                            </p>
                        )}
                        {!phase.failure.terminal && (
                            <button onClick={restart} className="btn-sm-ghost mt-3">
                                Start again
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* 2FA. Rendered for whichever flow asked for it. */}
            {pwOpen && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        void submitPassword();
                    }}
                    className="hc-inline-panel mt-5"
                >
                    <p className="flex items-center gap-2 text-sm font-semibold">
                        <Lock size={14} className="shrink-0 text-primary" aria-hidden /> Two-step verification
                    </p>
                    {pwHint && (
                        <p className="mt-1 text-xs text-muted-foreground">Hint: {pwHint}</p>
                    )}
                    <span className="hc-field mt-3">
                        <Lock size={15} className="hc-field-icon" aria-hidden />
                        <input
                            autoFocus
                            type="password"
                            autoComplete="current-password"
                            value={pwValue}
                            onChange={(e) => setPwValue(e.target.value)}
                            disabled={pwBusy}
                            aria-label="Telegram cloud password"
                            aria-invalid={pwError !== null}
                            placeholder="Cloud password"
                            className="input-premium"
                        />
                    </span>
                    {pwError && <p role="alert" className="mt-1.5 text-xs text-destructive">{pwError}</p>}
                    <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">{TWO_FA_PROMISE}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-amber-600">{TWO_FA_FLOOD_WARNING}</p>
                    <button
                        type="submit"
                        disabled={pwValue.length === 0 || pwBusy}
                        className="btn-primary mt-4 w-full !py-2.5 !text-xs"
                    >
                        {pwBusy ? (
                            <><Loader2 size={13} className="animate-spin" /> Checking…</>
                        ) : (
                            'Sign in'
                        )}
                    </button>
                </form>
            )}

            {/* QR */}
            {method === 'qr' && !pwOpen && phase.kind !== 'failed' && (
                <div className="mt-5">
                    <div className="relative mx-auto w-fit">
                        {!qrDataUrl && (
                            <span
                                aria-hidden
                                className="absolute -inset-2 rounded-3xl border-2 border-primary/40 animate-ping"
                                style={{ animationIterationCount: 'infinite', animationDuration: '2s' }}
                            />
                        )}
                        <div className="hc-qr-wrap">
                            {qrDataUrl ? (
                                <img src={qrDataUrl} alt="Telegram login QR code" width={264} height={264} className="h-auto max-w-full rounded-lg" />
                            ) : (
                                <p className="px-6 text-center text-xs leading-relaxed text-muted-foreground">
                                    {qrScanned ? 'Scan accepted — finishing…' : 'Requesting a code from Telegram…'}
                                </p>
                            )}
                        </div>
                    </div>
                    <ol className="hc-steps">
                        {QR_INSTRUCTIONS.map((line, i) => (
                            <li key={line} className="hc-step">
                                <span className="hc-step-num">{i + 1}</span>
                                <span>{line}</span>
                            </li>
                        ))}
                    </ol>
                </div>
            )}

            {/* Phone: number */}
            {method === 'phone' && stage === 'phone' && !pwOpen && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        void submitPhone();
                    }}
                    className="mt-5"
                >
                    <label htmlFor="phone" className="flex items-center gap-1.5 text-xs font-semibold">
                        <Phone size={12} className="shrink-0 text-primary" aria-hidden /> Phone number
                    </label>
                    <span className="hc-field mt-2">
                        <Phone size={15} className="hc-field-icon" aria-hidden />
                        <input
                            id="phone"
                            autoFocus
                            type="tel"
                            autoComplete="tel"
                            inputMode="tel"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            aria-invalid={!phoneIsPrefixOnly && phone.trim().length > 0 && phoneCheck.kind === 'invalid'}
                            placeholder="+91 98765 43210"
                            className="input-premium"
                        />
                    </span>
                    {!phoneIsPrefixOnly && phone.trim().length > 0 && phoneCheck.kind === 'invalid' && (
                        <p role="alert" className="mt-1.5 text-xs text-destructive">{phoneCheck.reason}</p>
                    )}
                    <button
                        type="submit"
                        disabled={phoneCheck.kind !== 'ok' || working}
                        className="btn-primary mt-4 w-full !py-2.5 !text-xs"
                    >
                        {working ? (
                            <><Loader2 size={13} className="animate-spin" /> Sending…</>
                        ) : (
                            'Send me a code'
                        )}
                    </button>
                </form>
            )}

            {/* Phone: code */}
            {method === 'phone' && stage === 'code' && sent && !pwOpen && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        void submitCode();
                    }}
                    className="mt-5"
                >
                    <p className="text-xs leading-relaxed text-muted-foreground">{sent.delivery}</p>
                    <label htmlFor="code" className="mt-3 flex items-center gap-1.5 text-xs font-semibold">
                        <QrCode size={12} className="shrink-0 text-primary" aria-hidden /> Confirmation code
                    </label>
                    <span className="hc-field mt-2">
                        <QrCode size={15} className="hc-field-icon" aria-hidden />
                        <input
                            id="code"
                            autoFocus
                            type="text"
                            autoComplete="one-time-code"
                            inputMode="numeric"
                            value={code}
                            onChange={(e) => setCode(e.target.value)}
                            aria-invalid={codeState?.kind === 'invalid'}
                            placeholder={sent.length > 0 ? '0'.repeat(sent.length) : 'Code'}
                            className="input-premium tracking-[0.3em] tabular-nums"
                        />
                    </span>
                    {codeState?.kind === 'invalid' && (
                        <p role="alert" className="mt-1.5 text-xs text-destructive">{codeState.reason}</p>
                    )}
                    <button
                        type="submit"
                        disabled={codeState?.kind !== 'ok' || working}
                        className="btn-primary mt-4 w-full !py-2.5 !text-xs"
                    >
                        {working ? (
                            <><Loader2 size={13} className="animate-spin" /> Checking…</>
                        ) : (
                            'Sign in'
                        )}
                    </button>
                    {sent.resend && (
                        <p className="mt-2 text-[11px] text-muted-foreground">
                            {sent.resend}{' '}
                            <button type="button" onClick={() => void resend()} className="underline">
                                Resend
                            </button>
                        </p>
                    )}
                    <button
                        type="button"
                        onClick={restart}
                        className="mt-2 text-[11px] text-muted-foreground underline"
                    >
                        Use a different number
                    </button>
                </form>
            )}

            {working && phase.kind === 'working' && (
                <p role="status" aria-live="polite" className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 size={12} className="animate-spin text-primary" /> {phase.note}
                </p>
            )}
        </Shell>
    );
}

/**
 * The page frame: a split card. Left — the brand panel. Right — the sign-in pane.
 * All auth logic lives in the page component above; this frame only lays out.
 */
function Shell({ children }: { children: React.ReactNode }) {
    /* Presentation-only: the three reasons shown beside the sign-in form. */
    const benefits = [
        {
            title: 'Private by default',
            detail: 'Files stay in your own Telegram account. We never store them.',
            Icon: ShieldCheck,
        },
        {
            title: 'Resumes where it stopped',
            detail: '1 GiB chunks — no per-file size limit. Interrupted uploads pick up later.',
            Icon: RefreshCw,
        },
        {
            title: 'Nothing to maintain',
            // Finding 9c: in a native shell there is no browser — the key
            // lives in the app's own storage on this device.
            detail: isTauriShell() || isCapacitorShell()
                ? "The session key lives on this device, in the app's own storage — lock it with a PIN in Settings, or sign out on a shared device."
                : 'The session key lives in this browser, on this device only — lock it with a PIN in Settings, or sign out on a shared device.',
            Icon: Lock,
        },
    ];
    return (
        // Android follow-up: in the installed app the sign-in is the first
        // screen, not a page inside a website — the marketing brand panel
        // is dropped and the card goes full-bleed (see index.css
        // .hc-auth-stage[data-app-shell]). The web keeps the split card.
        <div className="hc-auth-stage" data-app-shell={isCapacitorShell() || undefined}>
            <div className="hc-auth-card">
                <aside className="hc-auth-brand" aria-label="Why HCloud">
                    <Logo size={34} />
                    <p className="hc-auth-promise">
                        Your files, on <span className="hc-accent-text">your own account</span>
                    </p>
                    <p className="hc-auth-brand-intro">{WHY_TELEGRAM}</p>
                    <ul className="hc-benefits">
                        {benefits.map(({ title, detail, Icon }) => (
                            <li key={title} className="hc-benefit">
                                <span className="hc-benefit-icon"><Icon aria-hidden="true" /></span>
                                <div>
                                    <b>{title}</b>
                                    <span>{detail}</span>
                                </div>
                            </li>
                        ))}
                    </ul>
                </aside>

                <div className="hc-auth-pane">
                    <div className="hc-auth-top">
                        <span>HCloud</span>
                        <Lock aria-hidden="true" />
                    </div>
                    <div className="hc-auth-body">
                        <h1 className="hc-page-title">Sign in to HCloud</h1>
                        {/* Finding 9b: a native shell signs in as its own
                            device, with its own session — sharing one
                            session between two live processes risks
                            AUTH_KEY_DUPLICATED and a killed session. */}
                        {(isTauriShell() || isCapacitorShell()) && (
                            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                                <b>Signed in as a separate device.</b>{' '}
                                {isCapacitorShell()
                                    ? 'This app keeps its own Telegram session on this device, separate from your browser session — sign in here, even if you are already signed in on the web.'
                                    : 'This desktop app keeps its own Telegram session on this device, separate from your browser session — sign in here with your phone number, even if you are already signed in on the web.'}
                            </p>
                        )}
                        <div className="mt-5">{children}</div>
                    </div>
                    <p className="hc-auth-foot">
                        build {__BUILD_SHA__} · built {__BUILD_TIME__}
                    </p>
                </div>
            </div>
        </div>
    );
}
