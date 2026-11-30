import { Check, Link2, Lock, Upload, X } from 'lucide-react';
import {
    allChecklistDone,
    checklistDoneCount,
    type ChecklistState,
} from '@/lib/onboarding';

/**
 * First-run onboarding card (29 Nov 2026): the welcome + Get-started
 * checklist on Home.
 *
 * One in-flow card, never a modal, never blocking: a new user sees it at
 * the top of Home, a returning user never does (FilesPage gates rendering
 * on the sticky eligibility rule in `src/lib/onboarding.ts`). The welcome
 * block shows only while the account is still empty — once the first file
 * lands its job is done and only the checklist remains. Every item is
 * detected from real state (props) and deep-links to the exact screen
 * where the action happens; nothing here is ticked by hand.
 *
 * Trash is taught, not checked: a one-line tip under the list. There is
 * nothing to "complete" about Trash.
 */
export interface OnboardingCardProps extends ChecklistState {
    onUpload: () => void;
    onShare: () => void;
    onOpenSettings: () => void;
    onDismiss: () => void;
}

export function OnboardingCard({
    uploaded,
    shared,
    pinSet,
    onUpload,
    onShare,
    onOpenSettings,
    onDismiss,
}: OnboardingCardProps) {
    const done = checklistDoneCount({ uploaded, shared, pinSet });
    const allDone = allChecklistDone({ uploaded, shared, pinSet });

    const items = [
        {
            key: 'upload',
            title: 'Upload your first file',
            hint: 'Your first file lands in your drive.',
            done: uploaded,
            actionLabel: 'Upload',
            onAction: onUpload,
            glyph: <Upload size={14} aria-hidden />,
        },
        {
            key: 'share',
            title: 'Share a file with a link',
            hint: 'Anyone with the link can open it — no sign-in needed.',
            done: shared,
            actionLabel: 'Share',
            onAction: onShare,
            glyph: <Link2 size={14} aria-hidden />,
        },
        {
            key: 'pin',
            title: 'Lock this device with a PIN',
            hint: 'Your session stays locked until you enter your PIN.',
            done: pinSet,
            actionLabel: 'Set PIN',
            onAction: onOpenSettings,
            glyph: <Lock size={14} aria-hidden />,
        },
    ];

    return (
        <section className="hc-onboarding" aria-label="Welcome to HCloud">
            <button
                type="button"
                className="hc-onboarding-dismiss icon-btn"
                onClick={onDismiss}
                aria-label="Dismiss get started"
            >
                <X size={15} aria-hidden />
            </button>
            {!uploaded && (
                <div className="hc-onboarding-welcome">
                    <h2 className="hc-onboarding-title">Welcome to HCloud</h2>
                    <p className="hc-onboarding-lede">
                        Your own cloud drive — your files live in your storage, no
                        storage limit, no extra account.
                    </p>
                    <div className="hc-onboarding-actions">
                        <button type="button" className="btn-primary" onClick={onUpload}>
                            <Upload size={14} aria-hidden /> Upload your first file
                        </button>
                        <button type="button" className="btn-sm-ghost" onClick={onDismiss}>
                            Not now
                        </button>
                    </div>
                </div>
            )}
            <div className="hc-onboarding-checklist">
                <div className="hc-onboarding-checklist-head">
                    <h3 className="hc-onboarding-checklist-title">Get started</h3>
                    <span className="hc-onboarding-progress">
                        {`${done} of 3 done`}
                    </span>
                </div>
                <ol className="hc-onboarding-list">
                    {items.map((item) => (
                        <li key={item.key} className={`hc-onboarding-item${item.done ? ' is-done' : ''}`}>
                            <span className="hc-onboarding-check" aria-hidden>
                                {item.done ? <Check size={13} /> : null}
                            </span>
                            <span className="hc-onboarding-item-glyph" aria-hidden>
                                {item.glyph}
                            </span>
                            <span className="hc-onboarding-item-text">
                                <span className="hc-onboarding-item-title">{item.title}</span>
                                <span className="hc-onboarding-item-hint">{item.hint}</span>
                            </span>
                            {item.done ? (
                                <span className="hc-onboarding-done">Done</span>
                            ) : (
                                <button
                                    type="button"
                                    className="btn-sm-ghost hc-onboarding-item-action"
                                    onClick={item.onAction}
                                >
                                    {item.actionLabel}
                                </button>
                            )}
                        </li>
                    ))}
                </ol>
                <p className="hc-onboarding-tip">
                    Changed your mind about a file? Deleted files sit in Trash until you restore
                    them or delete them forever.
                </p>
                {allDone && (
                    <p className="hc-onboarding-complete">
                        You&rsquo;re all set — your drive is ready.{' '}
                        <button type="button" className="btn-sm-ghost" onClick={onDismiss}>
                            Start exploring
                        </button>
                    </p>
                )}
            </div>
        </section>
    );
}
