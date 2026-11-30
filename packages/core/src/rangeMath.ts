import { HASH_BLOCK_SIZE } from './contentHash';

/**
 * HTTP Range translation for the streaming read path.
 *
 * Pure functions, no MTProto and no DOM, because this is where the fiddly rules
 * live and they need to be tested rather than reasoned about:
 *
 *   • `upload.getFile` requires `offset % 4096 == 0` (or 1024 with `precise`),
 *     requires `limit` to divide 1 MiB, and refuses a request that crosses a
 *     1 MiB boundary (§7).
 *   • A browser sends four shapes of Range header, and a media element uses all
 *     of them: `bytes=a-b`, `bytes=a-` when it wants the rest, `bytes=-n` when it
 *     wants the tail (an MP4 with a trailing `moov` starts this way), and no
 *     header at all on the first request.
 *   • RFC 7233 says an unsatisfiable range is 416 and a *malformed* one must be
 *     IGNORED, not rejected. Those are different, and getting them backwards
 *     breaks playback in exactly one browser and looks like a codec problem.
 */

/**
 * Bytes per read request.
 *
 * 1 MiB is the maximum `upload.getFile` accepts, and it is the same number as the
 * hash block (§4.4) and the future AES-CTR cipher block (§4.3). Keeping all three
 * equal is what lets a range read decrypt and verify without straddling anything.
 */
export const READ_CHUNK = HASH_BLOCK_SIZE;

/**
 * Bytes served for an open-ended `bytes=N-` request.
 *
 * MEASURED REASON, from the 2.3d seek storm. Answering `bytes=0-` on a 2.5 GB file
 * with all 2 499 363 605 bytes is legal, but it made every position the player probed
 * start an unbounded read: one stream buffered 113 MB before a seek discarded it, and
 * 55 of 262 `upload.getFile` calls — 21% of the pool — were spent on bytes nobody
 * wanted. The two seeks that blew the 2 s budget (5.10 s and 3.62 s) both landed
 * inside windows where superseded streams were still draining, and the fastest of the
 * five (863 ms) was the one whose promised range happened to be smallest.
 *
 * 8 MiB is eight 1 MiB reads: enough for a faststart `moov` and a second or so of
 * playback, small enough that a probe the player abandons costs eight requests rather
 * than a hundred. A 206 may legally carry fewer bytes than were asked for, so the
 * player simply issues the next range — which is what makes the read-ahead bounded
 * without any guessing about what it wants next.
 */
export const OPEN_ENDED_WINDOW = 8 * 1024 * 1024;

/**
 * First window for a FRESH or DIVERGED offset.
 *
 * ARITHMETIC, from the 13a328d run. A full 8 MiB window averages 1494 ms to deliver,
 * and a first byte on a cold offset is 693-839 ms. That is ~2.2 s before anything has
 * gone wrong — the 2.00 s seek budget cannot be met by a fixed 8 MiB window at all.
 *
 * The earlier reasoning ("smaller means a second round trip, so neither helps")
 * conflated *finishing the buffer* with *reporting `seeked`*. The second round trip
 * happens after `seeked` has already fired, so it costs nothing the gate measures.
 * The evidence was already there: the fastest of the five seeks, 97% at 863 ms, was
 * the one whose promised range happened to be smallest.
 *
 * 1 MiB at the observed 3.8-6.7 MB/s is ~150-260 ms, so a cold seek becomes
 * ~840-1100 ms instead of ~2200 ms.
 */
export const FIRST_WINDOW = 1024 * 1024;

/**
 * Window for the Nth sequential continuation: double, up to the ceiling.
 *
 * Sequential continuations run on a warm read-ahead — every sequential first byte in
 * the sustained-playback run was 41-48 ms against 693 ms cold — so ramping costs
 * almost nothing there while cutting cold-seek latency by most of a second. Four
 * requests reach the 8 MiB ceiling (1, 2, 4, 8), which against 103 s of playback is
 * three extra round trips of ~45 ms.
 */
export interface WindowState {
    start: number;
    end: number;
    window: number;
}

export function nextWindow(
    previous: WindowState | undefined,
    start: number,
    first: number = FIRST_WINDOW,
    ceiling: number = OPEN_ENDED_WINDOW
): number {
    if (!previous) return first;
    // Same notion of "sequential" as the supersede check: inside the window already
    // being served, or the byte immediately after it.
    const sequential = start >= previous.start && start <= previous.end + 1;
    if (!sequential) return first;
    return Math.min(previous.window * 2, ceiling);
}

export interface ResolvedRange {
    /** 200 for a whole-entity response, 206 for a partial one, 416 when unsatisfiable. */
    status: 200 | 206 | 416;
    /** First byte, inclusive. Meaningless when status is 416. */
    start: number;
    /** Last byte, inclusive. Meaningless when status is 416. */
    end: number;
    /** Bytes in the body. 0 when status is 416. */
    length: number;
    /** Value for the Content-Range header; always set, including for 416. */
    contentRange: string;
    /** The request asked for "the rest of the file" rather than a closed extent. */
    openEnded: boolean;
    /** An open-ended request was shortened to OPEN_ENDED_WINDOW. */
    capped: boolean;
    /** Why this resolution was chosen, for the transcript. */
    note: string;
}

/**
 * Resolve a Range header against a known file size.
 *
 * Returns 416 only for a range that cannot be satisfied — a start beyond the last
 * byte, or any range against a zero-length file. A header that does not parse is
 * ignored and the whole entity is returned, which is what RFC 7233 §3.1 requires.
 *
 * An open-ended range is capped at `window`; a CLOSED range is never capped, because
 * the player named an exact extent and shortening it would make it re-request the
 * same bytes for no gain.
 */
export function resolveRange(
    header: string | null | undefined,
    size: number,
    window: number = OPEN_ENDED_WINDOW
): ResolvedRange {
    const whole = (note: string): ResolvedRange => ({
        status: 200,
        start: 0,
        end: Math.max(0, size - 1),
        length: size,
        contentRange: `bytes 0-${Math.max(0, size - 1)}/${size}`,
        openEnded: false,
        capped: false,
        note,
    });

    if (!header) return whole('no Range header — whole entity');

    const match = /^bytes=(.+)$/i.exec(header.trim());
    if (!match) return whole(`unparseable Range "${header}" — ignored per RFC 7233 §3.1`);

    const specs = match[1].split(',').map((s) => s.trim());
    if (specs.length > 1) {
        // A multipart/byteranges response is legal but no media element asks for
        // one, and a wrong multipart body is far worse than a whole-entity 200 —
        // which RFC 7233 explicitly permits as a response to any Range request.
        return whole(`multi-range "${header}" not served as multipart — whole entity instead`);
    }

    const spec = specs[0];
    const dash = spec.indexOf('-');
    if (dash === -1) return whole(`Range "${header}" has no "-" — ignored`);

    const firstText = spec.slice(0, dash).trim();
    const lastText = spec.slice(dash + 1).trim();

    const unsatisfiable = (note: string): ResolvedRange => ({
        status: 416,
        start: 0,
        end: -1,
        length: 0,
        // A 416 MUST carry Content-Range: bytes */size, which is how a player
        // learns the real length after guessing wrong.
        contentRange: `bytes */${size}`,
        openEnded: false,
        capped: false,
        note,
    });

    if (size <= 0) return unsatisfiable(`zero-length entity cannot satisfy "${header}"`);

    let start: number;
    let end: number;
    let openEnded = false;

    if (firstText === '') {
        // Suffix range: the LAST n bytes. An MP4 with a trailing moov atom opens
        // with this, so it is not an edge case.
        const suffix = Number(lastText);
        if (!Number.isInteger(suffix) || suffix < 0) return whole(`bad suffix Range "${header}" — ignored`);
        if (suffix === 0) return unsatisfiable(`suffix length 0 in "${header}"`);
        start = Math.max(0, size - suffix);
        end = size - 1;
    } else {
        const first = Number(firstText);
        if (!Number.isInteger(first) || first < 0) return whole(`bad Range start in "${header}" — ignored`);
        if (first >= size) return unsatisfiable(`start ${first} is past the last byte (${size - 1})`);
        start = first;
        if (lastText === '') {
            openEnded = true;
            end = size - 1;
        } else {
            const last = Number(lastText);
            if (!Number.isInteger(last) || last < first) return whole(`bad Range end in "${header}" — ignored`);
            // Clamped rather than rejected: asking past the end is legal and common.
            end = Math.min(last, size - 1);
        }
    }

    // Cap only an open-ended request. A 206 carrying fewer bytes than were asked for
    // is legal, and the player answers by requesting the next range -- which is how
    // read-ahead stays bounded without guessing what it wants next.
    let capped = false;
    if (openEnded && window > 0 && end - start + 1 > window) {
        end = start + window - 1;
        capped = true;
    }

    return {
        status: 206,
        start,
        end,
        length: end - start + 1,
        contentRange: `bytes ${start}-${end}/${size}`,
        openEnded,
        capped,
        note:
            `Range "${header}" -> ${start}-${end} of ${size}` +
            (capped ? ` (open-ended, capped to ${window} bytes)` : ''),
    };
}

export interface ChunkPlan {
    /** Chunk index over the WHOLE file: its first byte is index * READ_CHUNK. */
    index: number;
    /** Which logical part holds it. */
    partIndex: number;
    /** Offset to pass to `upload.getFile`, relative to that part's document. */
    partOffset: number;
    /** Bytes to request. Always READ_CHUNK; a short tail comes back short. */
    limit: number;
    /** First byte of this chunk to emit, relative to the chunk. */
    from: number;
    /** Last byte of this chunk to emit, inclusive, relative to the chunk. */
    to: number;
}

/**
 * Split a byte range into aligned per-part read requests.
 *
 * Every request lands on a 1 MiB boundary, which satisfies the offset alignment and
 * the "never cross a 1 MiB boundary" rule at once, and the first and last chunks are
 * trimmed with `from`/`to` so an unaligned Range is served exactly.
 *
 * `logicalPartSize` must be a multiple of READ_CHUNK, and is asserted rather than
 * assumed: if it were not, a chunk could straddle two Telegram documents and would
 * need splitting — silently reading the wrong bytes instead.
 */
export function planChunks(
    start: number,
    end: number,
    logicalPartSize: number
): ChunkPlan[] {
    if (logicalPartSize % READ_CHUNK !== 0) {
        throw new Error(
            `logicalPartSize ${logicalPartSize} is not a multiple of the ${READ_CHUNK}-byte read ` +
            `chunk, so a chunk could straddle two Telegram documents`
        );
    }
    if (end < start) return [];

    const out: ChunkPlan[] = [];
    const firstIndex = Math.floor(start / READ_CHUNK);
    const lastIndex = Math.floor(end / READ_CHUNK);

    for (let index = firstIndex; index <= lastIndex; index++) {
        const chunkStart = index * READ_CHUNK;
        const partIndex = Math.floor(chunkStart / logicalPartSize);
        out.push({
            index,
            partIndex,
            partOffset: chunkStart - partIndex * logicalPartSize,
            limit: READ_CHUNK,
            from: Math.max(0, start - chunkStart),
            to: Math.min(READ_CHUNK - 1, end - chunkStart),
        });
    }
    return out;
}

/** Total bytes a plan will emit — the Content-Length the plan can actually honour. */
export function plannedBytes(plan: ChunkPlan[]): number {
    return plan.reduce((n, c) => n + (c.to - c.from + 1), 0);
}
