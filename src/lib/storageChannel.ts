import type { TelegramClient } from '@mtcute/web';
import { kvGet, kvSet } from '@/lib/accountState';

/**
 * Finding and creating the user's storage channel, WITHOUT relying on its title.
 *
 * A title is user-editable and not unique: resolving by
 * `iterDialogs()` + `title === 'HCloud Storage'` (the first version of this) breaks
 * the moment the user renames the channel, and would happily adopt an unrelated
 * channel that happens to share the name. Title must never be load-bearing.
 *
 * Resolution order:
 *   1. channel id from local session state — the fast path on a known device;
 *      validated against the marker before use, so a stale or wrong id is caught.
 *   2. pinned bootstrap marker scan — the new-device path. Enumerates dialogs,
 *      narrows to broadcast channels the user CREATED, then checks each one's
 *      pinned message.
 *   3. create, post the marker, pin it, store the id.
 *
 * THE DANGEROUS EDGE: step 3 must run only on a genuine no-match. If enumeration is
 * cut short — a FLOOD_WAIT, a dropped connection, an unreadable channel — falling
 * through to "create" gives the user a new empty channel while their files sit
 * invisible in the old one. That is silent data loss, so an incomplete scan is a
 * hard stop, and retries are bounded and resumable rather than open-ended.
 */

/** Bump when the marker payload shape changes. */
export const CHANNEL_SCHEMA_VERSION = 1;

/**
 * Deliberately not the channel title. This string identifies the channel's ROLE;
 * the title is cosmetic and may be anything.
 */
export const MARKER_PREFIX = 'HCLOUD-STORAGE-MARKER';

/** Attempts at a full resolution before giving up with a terminal error. */
const MAX_ATTEMPTS = 3;

/**
 * Longest FLOOD_WAIT we will sit through silently.
 *
 * Telegram can return waits measured in hours. "Honour it" inside a bounded loop
 * would then mean the UI sits silent for an hour — the same silent hang the bounded
 * retry exists to prevent, just wearing a different hat. Above this, stop and show
 * the real number so the user can decide.
 */
const FLOOD_WAIT_CEILING_SEC = 45;

export interface ChannelMarker {
    schemaVersion: number;
    installationId: string;
    createdAt: string;
}

export interface ResolvedChannel {
    id: number;
    title: string;
    marker: ChannelMarker;
    /** How this channel was found — surfaced so the gate transcript can show it. */
    origin: 'created' | 'reused-stored-id' | 'adopted-via-marker';
}

/**
 * One attempt could not complete. Internal: callers see either a resolution, a
 * ChannelRateLimitedError, or ChannelDiscoveryFailedError.
 */
class DiscoveryIncomplete extends Error {
    constructor(message: string, readonly cause?: unknown) {
        super(message);
        this.name = 'DiscoveryIncomplete';
    }
}

/** Rate-limited beyond the ceiling. Terminal for this run, retryable later. */
export class ChannelRateLimitedError extends Error {
    constructor(readonly seconds: number) {
        const mins = Math.ceil(seconds / 60);
        super(
            `Your account is being rate-limited for ${seconds}s (~${mins} min). ` +
            `Try again in ${mins} minute(s).`
        );
        this.name = 'ChannelRateLimitedError';
    }
}

/** Every bounded attempt failed. Terminal, and explicitly not a no-match. */
export class ChannelDiscoveryFailedError extends Error {
    constructor(readonly attempts: number, readonly cause?: unknown) {
        // The owner-facing message must say WHY the attempts failed, not just that
        // they did: "FLOOD_WAIT 30" needs "wait a minute", a cut-short enumeration
        // needs "try again", and a stored-id validation failure names the channel.
        // `cause` is the DiscoveryIncomplete, whose own `cause` is the raw RPC error.
        let detail = cause === undefined ? '' : ` Last attempt: ${describeErr(cause)}`;
        const root = (cause as { cause?: unknown } | undefined)?.cause;
        if (root !== undefined) detail += ` — ${describeErr(root)}`;
        super(
            `Could not determine your storage channel after ${attempts} attempts.${detail} ` +
            `Not creating a new one: your existing files could be in a channel these ` +
            `scans did not reach. Try again in a moment.`
        );
        this.name = 'ChannelDiscoveryFailedError';
    }
}

/**
 * A stored channel is reachable but its marker could not be found.
 *
 * 🔴 THIS ERROR EXISTS INSTEAD OF A CREATE. Terminal on purpose, and repairable by an
 * explicit user action — never by this module deciding on its own.
 *
 * Creating a storage channel is the single most destructive thing this app can do: it
 * orphans everything the user has ever stored while reporting success. That is not a
 * hypothesis — it happened on 2026-09-13 and produced six channels (§29). So a marker that
 * cannot be read is an UNKNOWN, and an unknown must never be resolved in the direction of
 * abandoning data.
 *
 * The channel answered, which means it exists and the account can see it. Almost always it
 * IS the user's channel with its marker unpinned, deleted, or buried under a newer pin. The
 * repair is `repairStorageChannelMarker`, which re-pins or re-posts the marker in place.
 */
export class StorageChannelMarkerMissingError extends Error {
    constructor(
        readonly channelId: number,
        readonly detail: string,
        readonly documents: number | null = null
    ) {
        super(
            `Your storage channel ${channelId} is reachable, but its HCloud marker could not be ` +
            `found (${detail}). NOT creating a replacement — that would leave every file you have ` +
            `stored in a channel this app no longer looks at. Re-pin the marker on ${channelId} to ` +
            `continue, or pick a different channel explicitly.`
        );
        this.name = 'StorageChannelMarkerMissingError';
    }
}

function buildMarker(): { marker: ChannelMarker; text: string } {
    const marker: ChannelMarker = {
        schemaVersion: CHANNEL_SCHEMA_VERSION,
        installationId: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
    };
    const text =
        `${MARKER_PREFIX}\n` +
        `This channel stores HCloud files. Do not delete or unpin this message.\n` +
        JSON.stringify(marker);
    return { marker, text };
}

function parseMarker(text: string | null | undefined): ChannelMarker | null {
    if (!text || !text.startsWith(MARKER_PREFIX)) return null;
    // Take the last line that parses as our object, so extra prose can be added
    // later without breaking older clients.
    for (const line of text.split('\n').reverse()) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
            const parsed = JSON.parse(trimmed) as ChannelMarker;
            if (typeof parsed.schemaVersion === 'number' && typeof parsed.installationId === 'string') {
                return parsed;
            }
        } catch {
            /* keep looking */
        }
    }
    return null;
}

/**
 * How the marker was found, or why it was not.
 *
 * `absent` and `unreadable` are DIFFERENT and must never be collapsed. "I looked and there
 * is no marker" may justify treating a channel as not ours; "I could not look" never does.
 * Conflating them is what creates a second channel beside the user's data.
 */
export type MarkerRead =
    | { kind: 'found'; marker: ChannelMarker; via: 'pin' | 'early-ids' | 'scan'; messageId: number }
    | { kind: 'absent'; scanned: number }
    /**
     * `cause` carries the ORIGINAL error, not just its text.
     *
     * 🔴 A STRINGIFIED ERROR LOSES `seconds`, AND THAT BREAKS THE FLOOD-WAIT CEILING.
     * `floodWaitSeconds` reads `err.seconds` off the RPC error object; a `why` string alone
     * would make every flood wait look like a generic failure, so the bounded retry would
     * sit through an hour-long wait instead of stopping and showing the real number
     * (§17.6c). Caught by a pre-existing test when this type was first written without it.
     */
    | { kind: 'unreadable'; why: string; cause: unknown };

/** How many messages a marker scan will read before giving up. */
const MARKER_SCAN_LIMIT = 200;

/**
 * Find the channel's bootstrap marker.
 *
 * 🔴 THE PIN IS NOT THE MARKER, AND BELIEVING IT WAS COST THE USER SIX CHANNELS.
 *
 * 2026-09-13, build 0dd1d9c. The same channel was validated and adopted at 18:53:07 and
 * rejected as "not ours" at 18:53:22, fifteen seconds later, by this function. Then the
 * scan checked eight candidate channels, found a marker on NONE of them — including the one
 * just accepted — and created a new channel beside the user's data. Six channels named
 * "HCloud Storage" accumulated that way, one per run.
 *
 * The cause: `tg.pinMessage` has no unpin flag, so **pins STACK**, and
 * `getFullChat().pinnedMsgId` reports only the **top** pin. `writeSnapshot` pinned a
 * snapshot pointer (commit ecde0ed), which became the top pin. The old version of this
 * function read only `pinnedMsgId`, got the snapshot caption, failed `parseMarker` — which
 * correctly requires `MARKER_PREFIX` — and reported "no marker". Every seeded channel then
 * read as unmarked, so no candidate could ever match and CREATE was the only branch left.
 *
 * The marker message itself was never gone. It was one pin below.
 *
 * So the pin is now a FAST PATH and nothing more, exactly as §25.2 already required for the
 * snapshot. Three routes, cheapest first:
 *
 *   1. the top pin — one extra RPC saved when nothing has displaced it;
 *   2. the first few message ids — the marker is posted immediately after channel creation,
 *      so it is message 1, 2 or 3 in every channel this app has ever made;
 *   3. a bounded scan from the oldest message forward.
 *
 * Route 3 is the guarantee. If it is reached and finds nothing, the channel genuinely has
 * no marker in its first `MARKER_SCAN_LIMIT` messages.
 */
async function readMarkerDeep(tg: TelegramClient, peer: number): Promise<MarkerRead> {
    // 1. The top pin.
    try {
        const full = await tg.getFullChat(peer);
        const pinnedId = full.pinnedMsgId;
        if (pinnedId) {
            const [msg] = await tg.getMessages(peer, [pinnedId]);
            const marker = parseMarker(msg?.text);
            if (marker) return { kind: 'found', marker, via: 'pin', messageId: pinnedId };
        }
    } catch (err) {
        // Cannot even read the chat. That is UNREADABLE, not "no marker".
        return { kind: 'unreadable', why: describeErr(err), cause: err };
    }

    // 2. The first few ids. The marker is posted right after creation.
    try {
        const early = await tg.getMessages(peer, [1, 2, 3, 4, 5]);
        for (const msg of early) {
            const marker = parseMarker(msg?.text);
            if (marker) return { kind: 'found', marker, via: 'early-ids', messageId: msg!.id };
        }
    } catch {
        /* fall through to the scan — a failure here is not an answer either way */
    }

    // 3. Bounded scan from the oldest message forward, which is where the marker is.
    let scanned = 0;
    try {
        for await (const msg of tg.iterHistory(peer, {
            reverse: true,
            offset: { id: 0, date: 0 },
            limit: MARKER_SCAN_LIMIT,
        } as never)) {
            scanned++;
            const marker = parseMarker(typeof msg.text === 'string' ? msg.text : null);
            if (marker) return { kind: 'found', marker, via: 'scan', messageId: msg.id };
        }
    } catch (err) {
        return { kind: 'unreadable', why: describeErr(err), cause: err };
    }

    return { kind: 'absent', scanned };
}

function describeErr(err: unknown): string {
    if (err instanceof Error) return `${err.name}: ${err.message}`;
    const text = (err as { text?: unknown })?.text;
    return typeof text === 'string' ? text : String(err);
}

/** Back-compatible wrapper: the marker, or null. Prefer `readMarkerDeep`. */
async function readMarker(tg: TelegramClient, peer: number): Promise<ChannelMarker | null> {
    const read = await readMarkerDeep(tg, peer);
    if (read.kind === 'found') return read.marker;
    if (read.kind === 'unreadable') throw read.cause;
    return null;
}

const STORED_ID_KEY = 'storageChannelId';

/** FLOOD_WAIT seconds, or null if this is not a flood wait. */
function floodWaitSeconds(err: unknown): number | null {
    const e = err as { text?: unknown; seconds?: unknown };
    if (typeof e?.text === 'string' && e.text.startsWith('FLOOD_WAIT')) {
        return typeof e.seconds === 'number' ? e.seconds : 0;
    }
    return null;
}

/** A failure after which the scan must not be trusted. */
function isTransient(err: unknown): boolean {
    const text = (err as { text?: unknown })?.text;
    if (typeof text !== 'string') {
        // A non-RPC failure (network, aborted) is transient by default. Being
        // pessimistic is correct: a false "transient" costs one bounded retry, a
        // false "permanent" costs a duplicate channel.
        return true;
    }
    if (text.startsWith('FLOOD_WAIT')) return true;
    if (text.startsWith('TIMEOUT')) return true;
    if (text.includes('MIGRATE')) return true;
    // CHANNEL_PRIVATE / CHAT_FORBIDDEN etc. mean "not ours, and never will be".
    return false;
}

/**
 * Channels checked this session and confirmed NOT ours.
 *
 * This is what makes a retry resume rather than restart. Each marker read is two
 * RPCs, so re-checking every channel on attempt 2 would multiply exactly the call
 * volume that provoked the FLOOD_WAIT being recovered from. Dialog enumeration
 * itself is re-run — it is paginated and roughly one RPC per 100 dialogs, so it is
 * cheap by comparison and cannot be resumed mid-cursor.
 *
 * Session-scoped on purpose: "no marker" can stop being true if the user pins one,
 * so this must not outlive the page.
 */
const clearedChannels = new Set<number>();

/** Drop the resume cache. Called by session reset so a fresh login rescans. */
export function forgetClearedChannels(): void {
    clearedChannels.clear();
}

/**
 * Read-only view of the resume cache, for tests.
 *
 * Exported because the invariant worth testing is "a failed marker read leaves the
 * channel uncleared", and that is only observable through this set.
 */
export function clearedChannelIds(): number[] {
    return [...clearedChannels];
}

export interface ResolveOpts {
    /** Title used ONLY when creating. Never used to find an existing channel. */
    title?: string;
    /** Progress reporting for the gate transcript. */
    log?: (line: string) => void;
}

type Log = (line: string) => void;

/** One resolution attempt. Throws DiscoveryIncomplete if it could not finish. */
async function attemptResolve(
    tg: TelegramClient,
    title: string,
    log: Log
): Promise<ResolvedChannel> {
    // 1. Fast path: an id we already stored, validated by its marker.
    //
    // 🔴 THIS BRANCH IS TERMINAL. Every outcome returns or throws; NONE falls through to
    // discovery or creation. Before 2026-09-13 a stored id whose marker did not validate
    // fell through to a scan and then to CREATE, which is how the user's channel was
    // abandoned and six replacements accumulated (§29). A stored id means the user has
    // storage; the only question is whether we can confirm it, and "no" is an error, never
    // a licence to start again somewhere else.
    const storedId = await kvGet<number>(STORED_ID_KEY);
    if (typeof storedId === 'number') {
        const read = await readMarkerDeep(tg, storedId);

        if (read.kind === 'found') {
            const full = await tg.getFullChat(storedId);
            log(
                `PATH=stored-id  reused existing channel ${storedId} ` +
                `(marker v${read.marker.schemaVersion} validated via ${read.via}, message ${read.messageId})`
            );
            if (read.via !== 'pin') {
                // Worth saying out loud: the marker is there but no longer the top pin,
                // which is exactly the state that used to read as "not ours".
                log(
                    `NOTE: the marker on ${storedId} is not the top pinned message — found via ` +
                    `${read.via}. Something else was pinned after it. The channel is correct and ` +
                    `nothing is wrong with your data; re-pin the marker to restore the fast path.`
                );
            }
            return { id: storedId, title: full.title ?? title, marker: read.marker, origin: 'reused-stored-id' };
        }

        if (read.kind === 'unreadable') {
            // Could not look. Bounded retry, and never a create.
            throw new DiscoveryIncomplete(`could not validate known channel ${storedId}`, read.cause);
        }

        // Looked, and there is no marker in the channel's first messages. The channel is
        // reachable, so this is a repairable state — not a reason to create another.
        throw new StorageChannelMarkerMissingError(
            storedId,
            `scanned ${read.scanned} message(s) and found no ${MARKER_PREFIX}`
        );
    }

    // 2. New-device path: find OUR channel by its pinned marker.
    //
    // Narrowed to broadcast channels the user CREATED before any marker read.
    // readMarker is two RPCs per channel, so checking every dialog would issue
    // hundreds of calls on an account with hundreds of chats - precisely what
    // provokes the FLOOD_WAIT that turns this into the data-loss path. isCreator
    // comes free from the dialog already in hand.
    const candidates: Array<{ id: number; title: string }> = [];
    try {
        for await (const dialog of tg.iterDialogs({ archived: 'keep' })) {
            const peer = dialog.peer;
            if (!('chatType' in peer)) continue;        // a User, not a chat
            if (peer.chatType !== 'channel') continue;  // broadcast channels only
            if (!peer.isCreator) continue;              // we always create our own
            candidates.push({ id: peer.id, title: peer.title });
        }
    } catch (err) {
        // Treating a cut-short enumeration as "no match" is what creates a second
        // channel and orphans the user's files.
        throw new DiscoveryIncomplete('channel enumeration was cut short', err);
    }

    const fresh = candidates.filter((c) => !clearedChannels.has(c.id));
    const skipped = candidates.length - fresh.length;
    log(
        `enumerated ${candidates.length} broadcast channel(s) created by this account` +
        (skipped > 0 ? ` - skipping ${skipped} already checked this session` : '')
    );

    const matches: Array<{ id: number; title: string; marker: ChannelMarker }> = [];
    // Candidates we could not definitively check. A scan that leaves any of these
    // behind is NOT a no-match, so it must not reach the create branch.
    const unchecked: number[] = [];

    for (const c of fresh) {
        let marker: ChannelMarker | null;
        try {
            marker = await readMarker(tg, c.id);
        } catch (err) {
            if (isTransient(err)) {
                // Fail fast so the bounded retry resumes past whatever WAS cleared.
                throw new DiscoveryIncomplete(`could not read pinned message of channel ${c.id}`, err);
            }
            // Permanently unreadable (private, forbidden). Deliberately NOT cleared:
            // "we could not check" is not "checked, not ours". Caching it would let a
            // retry skip the real channel and create a duplicate — the exact
            // error-vs-no-match conflation this file exists to prevent, re-entering
            // through the cache.
            log(`WARNING: channel ${c.id} "${c.title}" is unreadable — cannot rule it out`);
            unchecked.push(c.id);
            continue;
        }

        if (marker) {
            matches.push({ ...c, marker });
        } else {
            // The ONLY definite negative: the read succeeded and there was no marker.
            clearedChannels.add(c.id);
        }
    }

    if (matches.length > 0) {
        // Tie-break on the marker's own createdAt rather than id ordering, which
        // would rely on Telegram's id allocation staying monotonic.
        matches.sort((a, b) => {
            const ta = Date.parse(a.marker.createdAt);
            const tb = Date.parse(b.marker.createdAt);
            if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
            return a.id - b.id;
        });
        const chosen = matches[0];

        if (matches.length > 1) {
            // Loud: more than one means an earlier bug or a manual copy split the
            // user's files across channels.
            log(`WARNING: ${matches.length} marked channels found - adopting the OLDEST, ignoring the rest.`);
            for (const m of matches.slice(1)) {
                log(`WARNING: IGNORED marked channel ${m.id} "${m.title}" (created ${m.marker.createdAt}, installation ${m.marker.installationId.slice(0, 8)}) - it may contain files.`);
            }
        }

        await kvSet(STORED_ID_KEY, chosen.id);
        log(`PATH=adopted-via-marker  reused existing channel ${chosen.id} (pinned marker v${chosen.marker.schemaVersion}, installation ${chosen.marker.installationId.slice(0, 8)})`);
        return { id: chosen.id, title: chosen.title, marker: chosen.marker, origin: 'adopted-via-marker' };
    }

    // 3. Create - reached only after a COMPLETE scan definitively found nothing.
    if (unchecked.length > 0) {
        throw new DiscoveryIncomplete(
            `${unchecked.length} candidate channel(s) could not be checked (${unchecked.join(', ')})`
        );
    }
    log(`no marked channel among ${candidates.length} candidate(s) - creating one`);
    const { marker, text } = buildMarker();
    const created = await tg.createChannel({
        title,
        description: 'HCloud file storage. Managed automatically - do not delete.',
    });
    const msg = await tg.sendText(created.id, text);
    await tg.pinMessage({ chatId: created.id, message: msg.id });
    await kvSet(STORED_ID_KEY, created.id);
    log(`PATH=created  created channel ${created.id} (marker v${marker.schemaVersion} pinned, installation ${marker.installationId.slice(0, 8)})`);
    return { id: created.id, title: created.title, marker, origin: 'created' };
}

/**
 * Resolve the storage channel. Bounded, resumable, and never silent.
 *
 * Outcomes are exactly four, all visible:
 *   - resolved (created / stored-id / adopted-via-marker)
 *   - ChannelRateLimitedError     flood wait above the ceiling, with the real number
 *   - ChannelDiscoveryFailedError attempts exhausted, terminal
 *   - a permanent non-transient error, propagated
 *
 * There is deliberately no path that waits indefinitely, and none that creates a
 * channel after an incomplete scan.
 */
export async function resolveStorageChannel(
    tg: TelegramClient,
    opts: ResolveOpts = {}
): Promise<ResolvedChannel> {
    const title = opts.title ?? 'HCloud Storage';
    const log = opts.log ?? (() => {});
    let last: unknown;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            return await attemptResolve(tg, title, log);
        } catch (err) {
            // A reachable stored channel with no findable marker is TERMINAL and repairable.
            // Retrying cannot change the answer, and the one thing that must never happen
            // next is a create.
            if (err instanceof StorageChannelMarkerMissingError) throw err;
            if (!(err instanceof DiscoveryIncomplete)) throw err; // permanent - surface it
            // Keep the DiscoveryIncomplete itself (not just its cause): its message says
            // WHICH step failed (stored-id validation vs enumeration vs a marker read),
            // and ChannelDiscoveryFailedError renders both levels.
            last = err;

            const flood = floodWaitSeconds(err.cause);
            if (flood !== null && flood > FLOOD_WAIT_CEILING_SEC) {
                // Do not sit silent for minutes or hours. Show the number.
                log(`attempt ${attempt}/${MAX_ATTEMPTS} hit FLOOD_WAIT ${flood}s - above the ${FLOOD_WAIT_CEILING_SEC}s ceiling, stopping`);
                throw new ChannelRateLimitedError(flood);
            }

            if (attempt === MAX_ATTEMPTS) {
                log(`attempt ${attempt}/${MAX_ATTEMPTS} failed (${err.message}) - no attempts left`);
                break;
            }

            // Honour a short flood wait exactly; otherwise back off.
            const waitMs = flood !== null ? flood * 1000 : Math.min(1000 * 2 ** (attempt - 1), 8000);
            log(`attempt ${attempt}/${MAX_ATTEMPTS} incomplete (${err.message}) - retrying in ${Math.round(waitMs / 1000)}s, resuming past ${clearedChannels.size} cleared channel(s)`);
            await new Promise((r) => setTimeout(r, waitMs));
        }
    }

    throw new ChannelDiscoveryFailedError(MAX_ATTEMPTS, last);
}

/** Forget the cached channel id. Used by session reset and revocation. */
export async function forgetStorageChannel(): Promise<void> {
    await kvSet(STORED_ID_KEY, undefined);
    forgetClearedChannels();
}

export interface RepairResult {
    channelId: number;
    /** What had to be done: the marker was re-pinned, or re-posted and pinned. */
    action: 'repinned-existing' | 'posted-new-marker' | 'already-top-pin';
    marker: ChannelMarker;
    messageId: number;
    lines: string[];
}

/**
 * Make a channel's marker findable and pinned again, in place.
 *
 * 🔴 THE RECOVERY PATH FOR §29, and deliberately the only way out of
 * `StorageChannelMarkerMissingError`. It takes an EXPLICIT channel id from the user because
 * the whole failure was this app choosing a channel on its own.
 *
 * It never creates a channel, never deletes a message, and never unpins anything the user
 * pinned — it only adds a pin, or posts a marker when there is genuinely none. If a marker
 * already exists one pin down, this re-pins that same message rather than posting a second
 * one, because two markers in a channel would make its `createdAt` tie-break ambiguous.
 */
export async function repairStorageChannelMarker(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void = () => {}
): Promise<RepairResult> {
    const lines: string[] = [];
    const say = (line: string) => {
        lines.push(line);
        log(line);
    };

    // Confirm the channel is reachable and ours before writing anything to it.
    const full = await tg.getFullChat(channelId);
    say(`channel ${channelId} ("${full.title ?? '?'}") is reachable`);

    const read = await readMarkerDeep(tg, channelId);

    if (read.kind === 'unreadable') {
        throw new Error(
            `Cannot repair ${channelId}: its messages could not be read (${read.why}). ` +
            `Nothing was written.`
        );
    }

    if (read.kind === 'found') {
        if (read.via === 'pin') {
            await kvSet(STORED_ID_KEY, channelId);
            say(`marker v${read.marker.schemaVersion} is already the top pin (message ${read.messageId}) — nothing to repair`);
            say(`this device now points at ${channelId}`);
            return { channelId, action: 'already-top-pin', marker: read.marker, messageId: read.messageId, lines };
        }
        // The marker exists but something was pinned over it. Re-pin the ORIGINAL message.
        await tg.pinMessage({ chatId: channelId, message: read.messageId });
        await kvSet(STORED_ID_KEY, channelId);
        say(
            `re-pinned the EXISTING marker (message ${read.messageId}, installation ` +
            `${read.marker.installationId.slice(0, 8)}, found via ${read.via}) — no new marker was posted`
        );
        say(`this device now points at ${channelId}`);
        return { channelId, action: 'repinned-existing', marker: read.marker, messageId: read.messageId, lines };
    }

    // Genuinely no marker in the channel. Post one and pin it.
    const { marker, text } = buildMarker();
    const msg = await tg.sendText(channelId, text);
    await tg.pinMessage({ chatId: channelId, message: msg.id });
    await kvSet(STORED_ID_KEY, channelId);
    say(
        `no marker found in ${read.scanned} message(s) — posted a new marker (message ${msg.id}, ` +
        `installation ${marker.installationId.slice(0, 8)}) and pinned it`
    );
    say(`this device now points at ${channelId}`);
    return { channelId, action: 'posted-new-marker', marker, messageId: msg.id, lines };
}

/**
 * Re-pin the marker if something has been pinned over it. Safe to call repeatedly.
 *
 * Called after a snapshot is written, so the marker keeps the top pin even though the
 * snapshot no longer takes it. Best-effort by design: a failure here costs the fast path,
 * never correctness, because `readMarkerDeep` finds the marker without any pin at all.
 */
export async function ensureMarkerPinned(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void = () => {}
): Promise<boolean> {
    try {
        const read = await readMarkerDeep(tg, channelId);
        if (read.kind !== 'found' || read.via === 'pin') return false;
        await tg.pinMessage({ chatId: channelId, message: read.messageId });
        log(`re-pinned the channel marker (message ${read.messageId}) so it stays the top pin`);
        return true;
    } catch {
        return false;
    }
}

/** The stored channel id, or null. Read-only; does not validate. */
export async function storedChannelId(): Promise<number | null> {
    return await kvGet<number>(STORED_ID_KEY);
}

/** Point this device at a channel explicitly. Used only by the repair path. */
export async function setStorageChannelId(channelId: number): Promise<void> {
    await kvSet(STORED_ID_KEY, channelId);
}

export { readMarkerDeep };
