import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { OnboardingCard } from '@/components/OnboardingCard';

/**
 * First-run onboarding card (29 Nov 2026): a welcome block plus a
 * three-item Get-started checklist on Home. Rendered with renderToString
 * like the other component suites — the card is synchronous and takes its
 * completion state as props; the async PIN check lives in FilesPage.
 */
const noop = () => {};

function render(props: Partial<Parameters<typeof OnboardingCard>[0]> = {}) {
    return renderToString(
        createElement(OnboardingCard, {
            uploaded: false,
            shared: false,
            pinSet: false,
            onUpload: noop,
            onShare: noop,
            onOpenSettings: noop,
            onDismiss: noop,
            ...props,
        }),
    );
}

describe('OnboardingCard welcome', () => {
    it('welcomes a new user and offers the first upload in one tap', () => {
        const html = render();
        expect(html).toContain('Welcome to HCloud');
        expect(html).toContain('Upload your first file');
        expect(html).toContain('Not now');
    });

    it('hides the welcome block once the first file has landed — its job is done', () => {
        const html = render({ uploaded: true });
        // The section keeps its aria-label; the welcome block itself must be gone.
        expect(html).not.toContain('hc-onboarding-welcome');
        expect(html).not.toContain('hc-onboarding-title');
        expect(html).toContain('Get started');
    });

    it('is dismissable', () => {
        expect(render()).toContain('Dismiss');
    });
});

describe('OnboardingCard checklist', () => {
    it('lists the three things that matter: upload, share a link, lock with a PIN', () => {
        const html = render();
        expect(html).toContain('Upload your first file');
        expect(html).toContain('Share a file with a link');
        expect(html).toContain('Lock this device with a PIN');
    });

    it('shows progress as "0 of 3 done" before anything is done', () => {
        expect(render()).toContain('0 of 3 done');
    });

    it('shows progress as "1 of 3 done" after the first upload, and marks it done', () => {
        const html = render({ uploaded: true });
        expect(html).toContain('1 of 3 done');
        expect(html).toContain('Done');
    });

    it('marks a shared link done and counts it', () => {
        expect(render({ uploaded: true, shared: true })).toContain('2 of 3 done');
    });

    it('teaches Trash without making it a task — deleted files sit in Trash', () => {
        expect(render()).toContain('Trash');
        expect(render()).toMatch(/restore/i);
    });

    it('celebrates completion when all three are done', () => {
        const html = render({ uploaded: true, shared: true, pinSet: true });
        expect(html).toContain('3 of 3 done');
        expect(html).toContain('You\u2019re all set');
    });
});
