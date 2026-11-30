import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import type { TelegramClient } from '@mtcute/web';
import {
    resolveStorageChannel,
    forgetClearedChannels,
    clearedChannelIds,
    repairStorageChannelMarker,
    setStorageChannelId,
    storedChannelId,
    ChannelDiscoveryFailedError,
    ChannelRateLimitedError,
    StorageChannelMarkerMissingError,
    CHANNEL_SCHEMA_VERSION,
} from '@/lib/storageChannel';

/**
 * The invariant under test: a channel may enter the resume cache ONLY on a definite
 * negative — the marker read succeeded and there was no marker.
 *
 * Caching anything else turns "we could not check" into "checked, not ours". A retry
 * then skips the real channel and the scan reaches the create branch, producing a
 * second storage channel while the user's files sit invisible in the first. That is
 * the error-vs-no-match conflation this module exists to prevent, and the cache is a
 * second door into it.
 */

const MARKER =
    'HCLOUD-STORAGE-MARKER\n' +
    'This channel stores HCloud files. Do not delete or unpin this message.\n' +
    JSON.stringify({
        schemaVersion: CHANNEL_SCHEMA_VERSION,
        installationId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        createdAt: '2026-01-01T00:00:00.000Z',
    });

interface FakeChannel {
    id: number;
    title: string;
    /** null = read succeeds with no marker; Error = read throws. */
    pinned: string | null | Error;
    /**
     * Messages in the channel, oldest first, as the marker scan reads them.
     *
     * Added for §29: the marker read no longer trusts the top pin, so a channel whose
     * marker sits BELOW a newer pin has to be expressible. Defaults to "the pinned message
     * is the only message", which is what every pre-existing test assumes.
     */
    history?: string[];
    /** Called each time this channel's marker is read, to count attempts. */
    onRead?: () => void;
}

function rpc(text: string, code = 400, seconds?: number) {
    return Object.assign(new Error(`Telegram API error ${code}: ${text}`), { text, code, seconds });
}

/** A snapshot caption — what displaced the marker pin on 2026-09-13. */
const SNAPSHOT_CAPTION =
    'HCLOUD-INDEX-SNAPSHOT v1\n' +
    'This message is part of your HCloud file index.\n' +
    JSON.stringify({ v: 1, kind: 'snapshot-pointer', ts: '2026-09-13T00:00:00.000Z', throughMessageId: 0, origin: 'seed' });

/** Minimal client covering only the calls resolveStorageChannel makes. */
function fakeClient(channels: FakeChannel[], onCreate?: () => void) {
    const reads: number[] = [];
    const posted: string[] = [];
    const pins: number[] = [];
    const historyParams: unknown[] = [];
    /** History as the scan sees it: explicit `history`, else the pinned message alone. */
    const historyOf = (c: FakeChannel): string[] => {
        if (c.history) return c.history;
        return typeof c.pinned === 'string' ? [c.pinned] : [];
    };
    const tg = {
        async *iterDialogs() {
            for (const c of channels) {
                yield { peer: { chatType: 'channel', id: c.id, title: c.title, isCreator: true } };
            }
        },
        async getFullChat(id: number) {
            const c = channels.find((x) => x.id === id)!;
            if (c.pinned instanceof Error) {
                reads.push(id);
                c.onRead?.();
                throw c.pinned;
            }
            return { title: c.title, pinnedMsgId: c.pinned === null ? null : 1 };
        },
        async getMessages(id: number, ids: number[]) {
            reads.push(id);
            const c = channels.find((x) => x.id === id)!;
            c.onRead?.();
            if (c.pinned instanceof Error) throw c.pinned;
            const history = historyOf(c);
            // Message 1 is the top pin; the rest are addressed by their position.
            return (ids ?? [1]).map((mid) => {
                if (mid === 1) return { id: 1, text: c.pinned as string };
                const text = history[mid - 1];
                return text != null ? { id: mid, text } : null;
            });
        },
        // The marker read no longer trusts the pin (§29), so it falls back to scanning
        // the oldest messages.
        async *iterHistory(id: number, params?: unknown) {
            historyParams.push(params);
            const c = channels.find((x) => x.id === id)!;
            if (c.pinned instanceof Error) throw c.pinned;
            const history = historyOf(c);
            for (let i = 0; i < history.length; i++) yield { id: i + 1, text: history[i] };
        },
        async createChannel({ title }: { title: string }) {
            onCreate?.();
            return { id: -1009999, title };
        },
        async sendText(_id: number, text: string) {
            posted.push(text);
            return { id: 99 };
        },
        async pinMessage({ message }: { message: number }) {
            pins.push(message);
            return undefined;
        },
    };
    return { tg: tg as unknown as TelegramClient, reads, posted, pins, historyParams };
}

/**
 * Reset BOTH pieces of cross-test state.
 *
 * 🔴 THE STORED ID IS REAL IN THIS FILE NOW, and it was not before. These tests previously
 * ran without `fake-indexeddb`, so `kvSet` hit the `catch {}` in `accountState` and silently
 * did nothing — there was never a stored channel id, and every test exercised the discovery
 * path by accident rather than by arrangement. Now that the P0 tests need a stored id to
 * exist, it persists between tests unless it is cleared here.
 *
 * That matters more than a tidy-up: with the §29 fix, a stored id makes the resolve path
 * TERMINAL before discovery is reached. A leaked id would silently turn every discovery
 * test into a stored-id test that happens to pass or fail for unrelated reasons.
 */
beforeEach(async () => {
    forgetClearedChannels();
    await setStorageChannelId(undefined as unknown as number);
});

describe('resume cache admits only definite negatives', () => {
    it('caches a channel whose read SUCCEEDED with no marker', async () => {
        const { tg } = fakeClient([{ id: -1001, title: 'Notes', pinned: null }]);
        await resolveStorageChannel(tg, { title: 'HCloud Storage' });
        expect(clearedChannelIds()).toEqual([-1001]);
    });

    it('does NOT cache a channel whose read failed with FLOOD_WAIT', async () => {
        const { tg } = fakeClient([{ id: -1002, title: 'Maybe ours', pinned: rpc('FLOOD_WAIT_%d', 420, 0) }]);
        await expect(resolveStorageChannel(tg)).rejects.toBeInstanceOf(ChannelDiscoveryFailedError);
        // The whole point: it must stay checkable.
        expect(clearedChannelIds()).not.toContain(-1002);
        expect(clearedChannelIds()).toEqual([]);
    });

    it('does NOT cache a channel whose read failed permanently', async () => {
        const { tg } = fakeClient([{ id: -1003, title: 'Private', pinned: rpc('CHANNEL_PRIVATE', 400) }]);
        await expect(resolveStorageChannel(tg)).rejects.toBeInstanceOf(ChannelDiscoveryFailedError);
        expect(clearedChannelIds()).not.toContain(-1003);
    }, 15000);

    it('keeps definite negatives found BEFORE a failure, so the retry resumes', async () => {
        const { tg } = fakeClient([
            { id: -1010, title: 'Cleared', pinned: null },
            { id: -1011, title: 'Blew up', pinned: rpc('FLOOD_WAIT_%d', 420, 0) },
        ]);
        await expect(resolveStorageChannel(tg)).rejects.toBeInstanceOf(ChannelDiscoveryFailedError);
        expect(clearedChannelIds()).toEqual([-1010]);
    });
});

describe('an unchecked candidate blocks the create branch', () => {
    it('never creates a channel when a candidate could not be read', async () => {
        let created = false;
        const { tg } = fakeClient(
            [{ id: -1004, title: 'Unreadable', pinned: rpc('CHANNEL_PRIVATE', 400) }],
            () => {
                created = true;
            }
        );
        await expect(resolveStorageChannel(tg)).rejects.toBeInstanceOf(ChannelDiscoveryFailedError);
        // A duplicate channel here is silent data loss.
        expect(created).toBe(false);
    }, 15000);

    it('creates only when every candidate was definitively checked', async () => {
        let created = false;
        const { tg } = fakeClient([{ id: -1005, title: 'Not ours', pinned: null }], () => {
            created = true;
        });
        const r = await resolveStorageChannel(tg);
        expect(created).toBe(true);
        expect(r.origin).toBe('created');
    });
});

describe('flood-wait ceiling', () => {
    it('stops with the real number instead of waiting for hours', async () => {
        const { tg } = fakeClient([{ id: -1006, title: 'x', pinned: rpc('FLOOD_WAIT_%d', 420, 3600) }]);
        const err = await resolveStorageChannel(tg).catch((e) => e);
        expect(err).toBeInstanceOf(ChannelRateLimitedError);
        expect((err as ChannelRateLimitedError).seconds).toBe(3600);
        expect(String(err)).toMatch(/60 minute/);
    });
});

describe('adoption', () => {
    it('adopts a marked channel rather than creating', async () => {
        let created = false;
        const { tg } = fakeClient([{ id: -1007, title: 'Renamed by user', pinned: MARKER }], () => {
            created = true;
        });
        const r = await resolveStorageChannel(tg);
        expect(r.origin).toBe('adopted-via-marker');
        expect(r.id).toBe(-1007);
        expect(created).toBe(false);
        // A match is not a negative, so it must not be cached.
        expect(clearedChannelIds()).not.toContain(-1007);
    });
});

/**
 * 🔴 THE P0 OF 2026-09-13: THE APP ABANDONED THE USER'S CHANNEL AND CREATED A NEW ONE.
 *
 * From the browser log on 0dd1d9c, fifteen seconds apart in one session:
 *
 *     18:53:07  PATH=adopted-via-marker  reused existing channel -1004332910998
 *     18:53:22  stored channel id -1004332910998 has NO valid pinned marker - rediscovering
 *     18:53:26  no marked channel among 8 candidate(s) - creating one
 *     18:53:26  PATH=created  created channel -1004359743736
 *
 * Six channels named "HCloud Storage" accumulated this way, one per run. The cause was a
 * snapshot pin displacing the marker pin, so `readMarker` — which looked only at the top
 * pin — reported no marker on a channel that had one.
 *
 * These tests encode the rule that makes the outcome impossible REGARDLESS of that cause:
 * while a reachable stored id exists, no path may reach channel creation.
 */
describe('a reachable stored id makes channel creation impossible', () => {
    it('reuses the stored channel when the marker is NOT the top pin', async () => {
        // Exactly the §29 state: a snapshot was pinned over the marker. The marker message
        // is still there, one pin down.
        let created = false;
        const { tg } = fakeClient(
            [{ id: -1004332910998, title: 'HCloud Storage', pinned: SNAPSHOT_CAPTION, history: [MARKER] }],
            () => {
                created = true;
            }
        );
        await setStorageChannelId(-1004332910998);

        const r = await resolveStorageChannel(tg);

        expect(created).toBe(false);
        expect(r.id).toBe(-1004332910998);
        expect(r.origin).toBe('reused-stored-id');
    });

    it('passes a complete reverse-history offset when the marker is not the top pin', async () => {
        const { tg, historyParams } = fakeClient([
            { id: -1004332910998, title: 'HCloud Storage', pinned: SNAPSHOT_CAPTION, history: [MARKER] },
        ]);
        await setStorageChannelId(-1004332910998);

        await resolveStorageChannel(tg);

        expect(historyParams).toEqual([
            expect.objectContaining({ reverse: true, offset: { id: 0, date: 0 } }),
        ]);
    });

    it('refuses to create when the stored channel is reachable but has no marker at all', async () => {
        let created = false;
        const { tg } = fakeClient(
            [
                { id: -1004332910998, title: 'HCloud Storage', pinned: null, history: [] },
                // A perfectly good decoy: creation would otherwise be reachable via the scan.
                { id: -1002, title: 'Something else', pinned: null, history: [] },
            ],
            () => {
                created = true;
            }
        );
        await setStorageChannelId(-1004332910998);

        const err = await resolveStorageChannel(tg).catch((e) => e);

        expect(err).toBeInstanceOf(StorageChannelMarkerMissingError);
        expect((err as StorageChannelMarkerMissingError).channelId).toBe(-1004332910998);
        // The single most important assertion in this file.
        expect(created).toBe(false);
        // And it must say what to do rather than just failing.
        expect(String(err)).toMatch(/NOT creating a replacement/);
        expect(String(err)).toMatch(/Re-pin the marker/);
    });

    it('refuses to create when the stored channel cannot be read', async () => {
        let created = false;
        const { tg } = fakeClient(
            [{ id: -1004332910998, title: 'HCloud Storage', pinned: rpc('FLOOD_WAIT_%d', 420, 0), history: [] }],
            () => {
                created = true;
            }
        );
        await setStorageChannelId(-1004332910998);

        await expect(resolveStorageChannel(tg)).rejects.toBeInstanceOf(ChannelDiscoveryFailedError);
        expect(created).toBe(false);
    });

    it('does not retry a marker-missing error — it is terminal and repairable', async () => {
        let reads = 0;
        const { tg } = fakeClient([
            { id: -1004332910998, title: 'HCloud Storage', pinned: null, history: [], onRead: () => reads++ },
        ]);
        await setStorageChannelId(-1004332910998);

        await expect(resolveStorageChannel(tg)).rejects.toBeInstanceOf(StorageChannelMarkerMissingError);
        // One attempt, not MAX_ATTEMPTS: retrying cannot change the answer, and each retry
        // is another chance for a bug to reach the create branch.
        expect(reads).toBe(1);
    });

    it('still creates when there is NO stored id and no marked candidate', async () => {
        // The legitimate first-run path must keep working — the rule is about abandoning
        // known storage, not about never creating anything.
        let created = false;
        const { tg } = fakeClient([{ id: -1002, title: 'Unrelated', pinned: null, history: [] }], () => {
            created = true;
        });

        const r = await resolveStorageChannel(tg);
        expect(created).toBe(true);
        expect(r.origin).toBe('created');
    });
});

describe('repairing a channel whose marker lost the pin', () => {
    it('re-pins the EXISTING marker rather than posting a second one', async () => {
        const { tg, posted, pins } = fakeClient([
            { id: -1004332910998, title: 'HCloud Storage', pinned: SNAPSHOT_CAPTION, history: [MARKER] },
        ]);

        const result = await repairStorageChannelMarker(tg, -1004332910998);

        expect(result.action).toBe('repinned-existing');
        // Never a second marker: two would make the createdAt tie-break ambiguous.
        expect(posted).toHaveLength(0);
        expect(pins).toContain(1);
        expect(await storedChannelId()).toBe(-1004332910998);
    });

    it('posts a marker only when the channel genuinely has none', async () => {
        const { tg, posted } = fakeClient([
            { id: -1005, title: 'Bare channel', pinned: null, history: [] },
        ]);

        const result = await repairStorageChannelMarker(tg, -1005);

        expect(result.action).toBe('posted-new-marker');
        expect(posted).toHaveLength(1);
        expect(posted[0]).toMatch(/HCLOUD-STORAGE-MARKER/);
    });

    it('writes nothing when the channel cannot be read', async () => {
        const { tg, posted, pins } = fakeClient([
            { id: -1006, title: 'Unreadable', pinned: rpc('FLOOD_WAIT_%d', 420, 0), history: [] },
        ]);

        await expect(repairStorageChannelMarker(tg, -1006)).rejects.toThrow();
        expect(posted).toHaveLength(0);
        expect(pins).toHaveLength(0);
    });
});
