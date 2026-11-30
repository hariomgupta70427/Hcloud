/**
 * First-run onboarding (29 Nov 2026): the persisted flag and the sticky
 * eligibility rule for the welcome + Get-started checklist on Home.
 *
 * The flag is device-scoped localStorage. That is effectively per-account
 * here: one session = one MTProto client per device (house rule), so a
 * second Telegram account on the same device does not exist to be
 * confused with the first.
 *
 * Eligibility is decided ONCE, when the drive's totals settle (the Batch
 * 4I rule: all-zero totals are only facts once sync has settled — a
 * syncing account reads as empty and would wrongly qualify a returning
 * user). Eligible iff the account holds nothing at that moment and the
 * flag is still unseen. Once eligible it stays eligible until dismissed
 * or completed, even after the first upload — the checklist's remaining
 * items (share, PIN) still need teaching.
 *
 * Everything here is pure or injectable, and unit-tested. A refused
 * storage write never throws: a preference must not break the page.
 */

/** localStorage key for the first-run flag. */
export const ONBOARDING_STORAGE_KEY = 'hcloud-onboarding-v1';

export type OnboardingFlag = 'unseen' | 'dismissed' | 'done';

/** The three checklist signals, all detected from real state — never ticked by hand. */
export interface ChecklistState {
    /** Any file exists in the account. */
    uploaded: boolean;
    /** The user has created a public share link (owner's records in localStorage). */
    shared: boolean;
    /** A PIN lock record exists on this device. */
    pinSet: boolean;
}

function defaultStorage(): Storage | null {
    try {
        if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
            return globalThis.localStorage;
        }
    } catch {
        /* private mode: no storage at all */
    }
    return null;
}

/**
 * The stored first-run flag. A missing key, a corrupt value, or no
 * storage at all reads as 'unseen' — a new user must never be locked out
 * of the welcome by damaged storage, and a returning user is protected
 * by the eligibility rule, not by the flag alone.
 */
export function readOnboardingFlag(storage: Storage | null = defaultStorage()): OnboardingFlag {
    try {
        const raw = storage?.getItem(ONBOARDING_STORAGE_KEY);
        if (raw === 'dismissed' || raw === 'done') return raw;
        return 'unseen';
    } catch {
        return 'unseen';
    }
}

/** Persist the flag. A refused write is swallowed — the page must not break for a preference. */
export function writeOnboardingFlag(
    flag: OnboardingFlag,
    storage: Storage | null = defaultStorage(),
): void {
    try {
        storage?.setItem(ONBOARDING_STORAGE_KEY, flag);
    } catch {
        /* a refused write loses the flag on reload, never the page */
    }
}

/**
 * Whether the welcome + checklist may appear at all. Evaluated once,
 * when the drive's totals have settled: `syncSettled` false means the
 * zeros are not facts yet (Batch 4I rule), so a syncing account never
 * qualifies.
 */
export function onboardingEligible(input: {
    flag: OnboardingFlag;
    files: number;
    folders: number;
    syncSettled: boolean;
}): boolean {
    return input.flag === 'unseen' && input.syncSettled && input.files === 0 && input.folders === 0;
}

/** How many of the three checklist items are done. */
export function checklistDoneCount(state: ChecklistState): number {
    return (state.uploaded ? 1 : 0) + (state.shared ? 1 : 0) + (state.pinSet ? 1 : 0);
}

/** True once all three are done — the card may retire itself. */
export function allChecklistDone(state: ChecklistState): boolean {
    return state.uploaded && state.shared && state.pinSet;
}
