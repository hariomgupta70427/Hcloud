import type { IndexEntry } from '@/index/index';
import type { ClickPlan } from '@/pages/filesView';
import { fmtBytes } from '@/pages/filesView';
import {
    getPublicShare,
    isPublicShareable,
    PUBLIC_SHARE_MAX_BYTES,
    PUBLIC_SHARE_WORKER_ORIGIN,
    savePublicShare,
    uploadPublicShare,
    type PublicShareResult,
} from '@/lib/publicShare';

/**
 * Shared public-link creation for one entry (Round 3) — the Details pane
 * and the viewer both call this. The viewer previously had no way to
 * create a public link at all, so the only link a Windows user could copy
 * was the same-account one (login required); and creating one from Details
 * failed on native shells anyway (Worker CORS — see shareWorker.test.ts).
 *
 * Everything is injectable so the flow is unit-testable without mounting
 * FilesPage: `plan` builds the click plan (planClick + the stream gate),
 * `readBlob` reads the file's bytes through the stream bridge
 * (downloadViaWorkingPath on Tauri, fetch(plan.downloadUrl) on the web).
 * Callers map a `refused` outcome onto their own refusal UI
 * (setRefused / setNotReady) and an exception onto their error state.
 */
export type CreatePublicLinkOutcome =
    | { kind: 'ready'; url: string; expiresAt: string; reused: boolean }
    | { kind: 'refused'; plan: Extract<ClickPlan, { kind: 'blocked' | 'not-ready' }> };

export interface CreatePublicLinkDeps {
    plan: (entry: IndexEntry) => ClickPlan;
    readBlob: (plan: Extract<ClickPlan, { kind: 'view' | 'download' }>) => Promise<Blob>;
    upload?: (origin: string, blob: Blob, filename: string) => Promise<PublicShareResult>;
    storage?: Storage | null;
    origin?: string;
}

/** Callers must only pass files — folders have no bytes to share publicly. */
export async function createPublicLinkForEntry(
    entry: IndexEntry,
    deps: CreatePublicLinkDeps
): Promise<CreatePublicLinkOutcome> {
    if (entry.kind === 'folder') {
        throw new Error('Folders cannot be shared with a public link — share the files inside instead.');
    }
    if (!isPublicShareable(entry.size)) {
        throw new Error(
            `Public links are capped at ${fmtBytes(PUBLIC_SHARE_MAX_BYTES)} — this file is ${fmtBytes(entry.size)}. Use the same-account share link instead.`
        );
    }
    const stored = getPublicShare(deps.storage, entry.id);
    if (stored && Date.parse(stored.expiresAt) > Date.now()) {
        return { kind: 'ready', url: stored.url, expiresAt: stored.expiresAt, reused: true };
    }
    const plan = deps.plan(entry);
    if (plan.kind === 'blocked' || plan.kind === 'not-ready') {
        return { kind: 'refused', plan };
    }
    if (plan.kind === 'open-folder') {
        throw new Error('Folders cannot be shared with a public link — share the files inside instead.');
    }
    const blob = await deps.readBlob(plan);
    // Defence against a truncated read: a short blob would pass the cap
    // and upload as a corrupt file.
    if (!isPublicShareable(blob.size)) {
        throw new Error(`Public links are capped at ${fmtBytes(PUBLIC_SHARE_MAX_BYTES)}.`);
    }
    const upload = deps.upload ?? uploadPublicShare;
    const result = await upload(deps.origin ?? PUBLIC_SHARE_WORKER_ORIGIN, blob, entry.name);
    savePublicShare(deps.storage, {
        ...result,
        entryId: entry.id,
        createdAt: new Date().toISOString(),
    });
    return { kind: 'ready', url: result.url, expiresAt: result.expiresAt, reused: false };
}
