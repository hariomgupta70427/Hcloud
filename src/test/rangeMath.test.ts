import { describe, it, expect } from 'vitest';
import { HASH_BLOCK_SIZE } from '@/lib/contentHash';
import { LOGICAL_PART_SIZE } from '@/lib/fileManifest';
import {
    OPEN_ENDED_WINDOW,
    READ_CHUNK,
    nextWindow,
    planChunks,
    plannedBytes,
    resolveRange,
} from '@/lib/rangeMath';

/**
 * Range translation is where the streaming path is most likely to be silently wrong:
 * a byte off in a Content-Range makes a video play for ten seconds and then stall, in
 * one browser, and looks like a codec problem. These pin every shape a media element
 * actually sends, including the two that are easy to forget — the suffix range an MP4
 * with a trailing moov opens with, and the malformed range RFC 7233 says to IGNORE
 * rather than reject.
 */

const SIZE = 10 * READ_CHUNK + 1234; // deliberately not a whole number of chunks

describe('resolveRange', () => {
    it('serves the whole entity when there is no Range header', () => {
        const r = resolveRange(null, SIZE);
        expect(r.status).toBe(200);
        expect(r.start).toBe(0);
        expect(r.end).toBe(SIZE - 1);
        expect(r.length).toBe(SIZE);
    });

    it('handles a closed range', () => {
        const r = resolveRange('bytes=100-199', SIZE);
        expect(r.status).toBe(206);
        expect([r.start, r.end, r.length]).toEqual([100, 199, 100]);
        expect(r.contentRange).toBe(`bytes 100-199/${SIZE}`);
    });

    it('handles an open-ended range, which is how playback continues', () => {
        // Small file: the whole remainder fits inside the window, so nothing is capped.
        const r = resolveRange('bytes=1048576-', 2 * READ_CHUNK);
        expect(r.status).toBe(206);
        expect(r.start).toBe(1048576);
        expect(r.end).toBe(2 * READ_CHUNK - 1);
        expect(r.openEnded).toBe(true);
        expect(r.capped).toBe(false);
    });

    it('caps an open-ended range to the window instead of promising the whole file', () => {
        const huge = 2_499_363_605;
        const r = resolveRange('bytes=0-', huge);
        expect(r.status).toBe(206);
        expect(r.start).toBe(0);
        expect(r.length).toBe(OPEN_ENDED_WINDOW);
        expect(r.end).toBe(OPEN_ENDED_WINDOW - 1);
        expect(r.capped).toBe(true);
        // The Content-Range must describe what is actually sent, and the total must
        // still be the real file size or the player cannot seek.
        expect(r.contentRange).toBe(`bytes 0-${OPEN_ENDED_WINDOW - 1}/${huge}`);
    });

    it('caps an open-ended range from a mid-file position too', () => {
        const huge = 2_499_363_605;
        const r = resolveRange('bytes=905641984-', huge);
        expect(r.start).toBe(905641984);
        expect(r.length).toBe(OPEN_ENDED_WINDOW);
        expect(r.capped).toBe(true);
    });

    it('never caps a CLOSED range — the player named the extent it wants', () => {
        const huge = 2_499_363_605;
        const r = resolveRange(`bytes=0-${huge - 1}`, huge);
        expect(r.length).toBe(huge);
        expect(r.openEnded).toBe(false);
        expect(r.capped).toBe(false);
    });

    it('never caps a suffix range, so a trailing moov still arrives in one response', () => {
        const huge = 2_499_363_605;
        const r = resolveRange(`bytes=-${OPEN_ENDED_WINDOW * 3}`, huge);
        expect(r.length).toBe(OPEN_ENDED_WINDOW * 3);
        expect(r.capped).toBe(false);
    });

    it('leaves the tail of a file uncapped when it is shorter than the window', () => {
        const size = OPEN_ENDED_WINDOW + 1000;
        const r = resolveRange(`bytes=${OPEN_ENDED_WINDOW}-`, size);
        expect(r.length).toBe(1000);
        expect(r.capped).toBe(false);
        expect(r.end).toBe(size - 1);
    });

    it('honours an explicit window, so the cap is a policy and not a constant', () => {
        const r = resolveRange('bytes=0-', 100 * READ_CHUNK, 2 * READ_CHUNK);
        expect(r.length).toBe(2 * READ_CHUNK);
        expect(r.capped).toBe(true);
    });

    it('handles a suffix range, which is how a trailing-moov MP4 opens', () => {
        const r = resolveRange('bytes=-500', SIZE);
        expect(r.status).toBe(206);
        expect(r.start).toBe(SIZE - 500);
        expect(r.end).toBe(SIZE - 1);
        expect(r.length).toBe(500);
    });

    it('clamps a suffix longer than the file to the whole file', () => {
        const r = resolveRange(`bytes=-${SIZE * 2}`, SIZE);
        expect(r.status).toBe(206);
        expect(r.start).toBe(0);
        expect(r.end).toBe(SIZE - 1);
    });

    it('clamps an end past the last byte rather than rejecting it', () => {
        const r = resolveRange(`bytes=0-${SIZE + 999}`, SIZE);
        expect(r.status).toBe(206);
        expect(r.end).toBe(SIZE - 1);
        expect(r.length).toBe(SIZE);
    });

    it('returns 416 with bytes */size when the start is past the end', () => {
        const r = resolveRange(`bytes=${SIZE}-`, SIZE);
        expect(r.status).toBe(416);
        expect(r.contentRange).toBe(`bytes */${SIZE}`);
        expect(r.length).toBe(0);
    });

    it('returns 416 for a zero-length suffix', () => {
        expect(resolveRange('bytes=-0', SIZE).status).toBe(416);
    });

    it('returns 416 for any range against a zero-length entity', () => {
        expect(resolveRange('bytes=0-10', 0).status).toBe(416);
    });

    it('IGNORES a malformed range and serves the whole entity, per RFC 7233', () => {
        for (const bad of ['bytes=abc', 'items=0-1', 'bytes=5', 'bytes=-abc', 'bytes=9-3', '']) {
            const r = resolveRange(bad, SIZE);
            expect(r.status, `"${bad}" should be ignored, not rejected`).toBe(200);
            expect(r.length).toBe(SIZE);
        }
    });

    it('answers a multi-range request with the whole entity rather than a wrong multipart body', () => {
        const r = resolveRange('bytes=0-99,200-299', SIZE);
        expect(r.status).toBe(200);
        expect(r.length).toBe(SIZE);
    });

    it('serves a single byte', () => {
        const r = resolveRange('bytes=7-7', SIZE);
        expect([r.start, r.end, r.length]).toEqual([7, 7, 1]);
    });

    it('serves the very last byte', () => {
        const r = resolveRange(`bytes=${SIZE - 1}-`, SIZE);
        expect([r.start, r.end, r.length]).toEqual([SIZE - 1, SIZE - 1, 1]);
    });
});

describe('planChunks', () => {
    const PART = 4 * READ_CHUNK; // small logical part, so boundaries are reachable in a test

    it('aligns every request to a 1 MiB boundary', () => {
        for (const c of planChunks(12345, 5 * READ_CHUNK, PART)) {
            expect(c.partOffset % READ_CHUNK).toBe(0);
            // Alignment at 1 MiB satisfies both upload.getFile rules at once:
            // offset % 4096 == 0, and the request never crosses a 1 MiB boundary.
            expect(c.partOffset % 4096).toBe(0);
            expect(c.limit).toBe(READ_CHUNK);
        }
    });

    it('trims the first and last chunk so an unaligned range is exact', () => {
        const start = READ_CHUNK + 100;
        const end = 3 * READ_CHUNK - 1;
        const plan = planChunks(start, end, PART);
        expect(plan[0].from).toBe(100);
        expect(plan[0].to).toBe(READ_CHUNK - 1);
        expect(plan[plan.length - 1].to).toBe(READ_CHUNK - 1);
        expect(plannedBytes(plan)).toBe(end - start + 1);
    });

    it('emits exactly the requested byte count for many random ranges', () => {
        const size = 9 * READ_CHUNK + 777;
        for (let i = 0; i < 50; i++) {
            const a = Math.floor(Math.random() * size);
            const b = Math.min(size - 1, a + Math.floor(Math.random() * (3 * READ_CHUNK)));
            expect(plannedBytes(planChunks(a, b, PART))).toBe(b - a + 1);
        }
    });

    it('maps chunks onto the right logical part, and never straddles one', () => {
        const plan = planChunks(0, 6 * READ_CHUNK - 1, PART);
        for (const c of plan) {
            const globalStart = c.index * READ_CHUNK;
            expect(c.partIndex).toBe(Math.floor(globalStart / PART));
            expect(c.partOffset).toBe(globalStart - c.partIndex * PART);
            // The chunk's last byte must live in the same part as its first.
            expect(Math.floor((globalStart + READ_CHUNK - 1) / PART)).toBe(c.partIndex);
        }
        // The range spans two parts, so both appear.
        expect(new Set(plan.map((c) => c.partIndex))).toEqual(new Set([0, 1]));
    });

    it('handles a range that starts exactly on a logical part boundary', () => {
        const plan = planChunks(PART, PART + 10, PART);
        expect(plan).toHaveLength(1);
        expect(plan[0].partIndex).toBe(1);
        expect(plan[0].partOffset).toBe(0);
        expect(plan[0].from).toBe(0);
        expect(plan[0].to).toBe(10);
    });

    it('returns nothing for an empty range', () => {
        expect(planChunks(10, 9, PART)).toEqual([]);
    });

    it('refuses a logical part size that is not a multiple of the read chunk', () => {
        expect(() => planChunks(0, 10, READ_CHUNK + 1)).toThrow(/straddle/);
    });

    it('agrees with the production layout constants', () => {
        expect(READ_CHUNK).toBe(HASH_BLOCK_SIZE);
        expect(LOGICAL_PART_SIZE % READ_CHUNK).toBe(0);
        expect(() => planChunks(0, READ_CHUNK, LOGICAL_PART_SIZE)).not.toThrow();
    });
});

describe('nextWindow — ramp, not a fixed size', () => {
    const FIRST = 1024 * 1024;
    const CEIL = 8 * 1024 * 1024;

    it('gives a cold offset the small first window', () => {
        // The arithmetic the ramp exists for: a fixed 8 MiB window averaged 1494 ms to
        // deliver on top of a 693-839 ms cold first byte, which is ~2.2 s against a
        // 2.00 s budget. 1 MiB is ~150-260 ms at the observed rates.
        expect(nextWindow(undefined, 0)).toBe(FIRST);
    });

    it('doubles on each sequential continuation, up to the ceiling', () => {
        let state = { start: 0, end: FIRST - 1, window: FIRST };
        const sizes: number[] = [];
        for (let i = 0; i < 6; i++) {
            const w = nextWindow(state, state.end + 1);
            sizes.push(w);
            state = { start: state.end + 1, end: state.end + w, window: w };
        }
        expect(sizes).toEqual([
            2 * FIRST, 4 * FIRST, CEIL, CEIL, CEIL, CEIL,
        ]);
    });

    it('treats a restart INSIDE the previous window as sequential', () => {
        // The player re-requesting slightly ahead of where it was: read-ahead is warm,
        // first byte was 50 ms in the real run, so this must keep ramping.
        const prev = { start: 4587520, end: 12976127, window: CEIL };
        expect(nextWindow(prev, 4718592)).toBe(CEIL);
    });

    it('resets to the first window when the player diverges', () => {
        const prev = { start: 0, end: 4 * FIRST - 1, window: 4 * FIRST };
        // A jump 1.2 GB away is a cold offset again, whatever came before it.
        expect(nextWindow(prev, 1_585_774_592)).toBe(FIRST);
    });

    it('resets when the player seeks BACKWARDS before the previous window', () => {
        const prev = { start: 100 * FIRST, end: 108 * FIRST - 1, window: CEIL };
        expect(nextWindow(prev, 2 * FIRST)).toBe(FIRST);
    });

    it('never exceeds the ceiling', () => {
        const prev = { start: 0, end: CEIL - 1, window: CEIL };
        expect(nextWindow(prev, CEIL)).toBe(CEIL);
    });

    it('honours injected bounds, so the policy is not the constants', () => {
        expect(nextWindow(undefined, 0, 512, 4096)).toBe(512);
        expect(nextWindow({ start: 0, end: 511, window: 512 }, 512, 512, 4096)).toBe(1024);
        expect(nextWindow({ start: 0, end: 4095, window: 4096 }, 4096, 512, 4096)).toBe(4096);
    });

    it('a ramped cold seek fits the budget where a fixed 8 MiB one did not', () => {
        // Observed: cold first byte 693-839 ms, delivery 3.78-8.84 MB/s.
        const coldFirstByteMs = 839;
        const slowestBytesPerMs = (3.78 * 1024 * 1024) / 1000;
        const fixed = coldFirstByteMs + OPEN_ENDED_WINDOW / slowestBytesPerMs;
        const ramped = coldFirstByteMs + nextWindow(undefined, 0) / slowestBytesPerMs;
        expect(fixed).toBeGreaterThan(2000);
        expect(ramped).toBeLessThan(2000);
    });
});
