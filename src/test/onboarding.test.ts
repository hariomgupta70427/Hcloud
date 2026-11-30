import { describe, it, expect } from 'vitest';
import {
    ONBOARDING_STORAGE_KEY,
    readOnboardingFlag,
    writeOnboardingFlag,
    onboardingEligible,
    checklistDoneCount,
    allChecklistDone,
} from '@/lib/onboarding';

/**
 * First-run onboarding (29 Nov 2026): the persisted flag and the sticky
 * eligibility rule. The eligibility rule is the part that must never
 * misfire — a returning user must never see the welcome, and a syncing
 * account must never read as empty.
 */
function fakeStorage(initial: Record<string, string> = {}): Storage {
    const map = new Map(Object.entries(initial));
    return {
        get length() {
            return map.size;
        },
        clear: () => map.clear(),
        getItem: (k: string) => map.get(k) ?? null,
        key: (i: number) => [...map.keys()][i] ?? null,
        removeItem: (k: string) => {
            map.delete(k);
        },
        setItem: (k: string, v: string) => {
            map.set(k, v);
        },
    };
}

describe('onboarding flag (readOnboardingFlag / writeOnboardingFlag)', () => {
    it('reads unseen when nothing is stored', () => {
        expect(readOnboardingFlag(fakeStorage())).toBe('unseen');
    });

    it('reads unseen when storage is absent entirely', () => {
        expect(readOnboardingFlag(null)).toBe('unseen');
    });

    it('round-trips dismissed and done', () => {
        const storage = fakeStorage();
        writeOnboardingFlag('dismissed', storage);
        expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBe('dismissed');
        expect(readOnboardingFlag(storage)).toBe('dismissed');
        writeOnboardingFlag('done', storage);
        expect(readOnboardingFlag(storage)).toBe('done');
    });

    it('treats a corrupt or unknown stored value as unseen, never a throw', () => {
        expect(readOnboardingFlag(fakeStorage({ [ONBOARDING_STORAGE_KEY]: 'banana' }))).toBe('unseen');
        expect(readOnboardingFlag(fakeStorage({ [ONBOARDING_STORAGE_KEY]: '' }))).toBe('unseen');
    });

    it('a refused write never throws — the page must not break for a preference', () => {
        const throwing: Storage = {
            ...fakeStorage(),
            setItem: () => {
                throw new Error('denied');
            },
        };
        expect(() => writeOnboardingFlag('dismissed', throwing)).not.toThrow();
    });
});

describe('onboardingEligible', () => {
    const base = { flag: 'unseen' as const, files: 0, folders: 0, syncSettled: true };

    it('is eligible for a genuinely new account: unseen flag, settled sync, nothing stored', () => {
        expect(onboardingEligible(base)).toBe(true);
    });

    it('is not eligible once the account holds files', () => {
        expect(onboardingEligible({ ...base, files: 1 })).toBe(false);
    });

    it('is not eligible once the account holds folders', () => {
        expect(onboardingEligible({ ...base, folders: 1 })).toBe(false);
    });

    it('is not eligible while sync is still settling — all-zero totals are not facts yet', () => {
        expect(onboardingEligible({ ...base, syncSettled: false })).toBe(false);
    });

    it('is not eligible once the user dismissed it', () => {
        expect(onboardingEligible({ ...base, flag: 'dismissed' })).toBe(false);
    });

    it('is not eligible once it completed', () => {
        expect(onboardingEligible({ ...base, flag: 'done' })).toBe(false);
    });
});

describe('checklist progress', () => {
    it('counts done items', () => {
        expect(checklistDoneCount({ uploaded: false, shared: false, pinSet: false })).toBe(0);
        expect(checklistDoneCount({ uploaded: true, shared: false, pinSet: false })).toBe(1);
        expect(checklistDoneCount({ uploaded: true, shared: true, pinSet: false })).toBe(2);
        expect(checklistDoneCount({ uploaded: true, shared: true, pinSet: true })).toBe(3);
    });

    it('is all done only when all three are done', () => {
        expect(allChecklistDone({ uploaded: true, shared: true, pinSet: true })).toBe(true);
        expect(allChecklistDone({ uploaded: true, shared: true, pinSet: false })).toBe(false);
    });
});
