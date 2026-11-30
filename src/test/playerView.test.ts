import { describe, it, expect } from 'vitest';
import {
    ARROW_SEEK_SECONDS,
    CONTROLS_IDLE_MS,
    RATE_STEPS,
    SKIP_SECONDS,
    bufferedEnd,
    clamp,
    fmtTime,
    hitPct,
    nextRate,
    pctOf,
    rateLabel,
    shouldHideControls,
    skipTarget,
    volumeIcon,
} from '@/components/playerView';

describe('fmtTime', () => {
    it('formats m:ss under an hour', () => {
        expect(fmtTime(0)).toBe('0:00');
        expect(fmtTime(65)).toBe('1:05');
        expect(fmtTime(599)).toBe('9:59');
        expect(fmtTime(3599)).toBe('59:59');
    });

    it('adds hours only when they exist', () => {
        expect(fmtTime(3600)).toBe('1:00:00');
        expect(fmtTime(3661)).toBe('1:01:01');
    });

    it('floors fractional seconds', () => {
        expect(fmtTime(65.9)).toBe('1:05');
    });

    it('renders NaN, Infinity and negatives as 0:00, never "NaN:NaN"', () => {
        expect(fmtTime(NaN)).toBe('0:00');
        expect(fmtTime(Infinity)).toBe('0:00');
        expect(fmtTime(-5)).toBe('0:00');
    });
});

describe('skipTarget', () => {
    it('clamps into [0, duration]', () => {
        expect(skipTarget(50, SKIP_SECONDS, 100)).toBe(60);
        expect(skipTarget(95, SKIP_SECONDS, 100)).toBe(100);
        expect(skipTarget(5, -SKIP_SECONDS, 100)).toBe(0);
    });

    it('treats an unknown duration as no ceiling (metadata not loaded yet)', () => {
        expect(skipTarget(50, SKIP_SECONDS, NaN)).toBe(60);
        expect(skipTarget(50, -SKIP_SECONDS, NaN)).toBe(40);
    });

    it('survives a NaN current time', () => {
        expect(skipTarget(NaN, ARROW_SEEK_SECONDS, 100)).toBe(ARROW_SEEK_SECONDS);
    });
});

describe('pctOf', () => {
    it('is 0..100 and never NaN', () => {
        expect(pctOf(50, 100)).toBe(50);
        expect(pctOf(150, 100)).toBe(100);
        expect(pctOf(-5, 100)).toBe(0);
        expect(pctOf(10, 0)).toBe(0);
        expect(pctOf(10, NaN)).toBe(0);
        expect(pctOf(NaN, 100)).toBe(0);
    });
});

describe('bufferedEnd', () => {
    const ranges = (...ends: number[]) => ({
        length: ends.length,
        end: (i: number) => ends[i],
    });

    it('returns the end of the range containing currentTime', () => {
        // buffered 0-30 and 40-80, playing at 45 -> 80
        expect(bufferedEnd(ranges(30, 80), 45, 100)).toBe(80);
        // playing at 10 -> 30
        expect(bufferedEnd(ranges(30, 80), 10, 100)).toBe(30);
    });

    it('falls back to the last end when currentTime is past every range', () => {
        expect(bufferedEnd(ranges(30, 80), 90, 100)).toBe(80);
    });

    it('is 0 when nothing is buffered', () => {
        expect(bufferedEnd(ranges(), 10, 100)).toBe(0);
        expect(bufferedEnd(null, 10, 100)).toBe(0);
    });
});

describe('nextRate', () => {
    it('cycles through the ladder and wraps', () => {
        expect(nextRate(1)).toBe(1.25);
        expect(nextRate(2)).toBe(RATE_STEPS[0]); // top of the ladder wraps to the bottom
        let r = 1;
        for (let i = 0; i < RATE_STEPS.length; i++) r = nextRate(r);
        expect(r).toBe(1); // a full cycle returns to the starting rate
    });

    it('snaps an off-ladder rate to the next step above', () => {
        expect(nextRate(1.1)).toBe(1.25);
        expect(nextRate(3)).toBe(RATE_STEPS[0]);
    });

    it('treats 0/NaN as 1', () => {
        expect(nextRate(0)).toBe(nextRate(1));
        expect(nextRate(NaN)).toBe(nextRate(1));
    });

    it('rateLabel renders 1 as "1x" and 1.25 as "1.25x"', () => {
        expect(rateLabel(1)).toBe('1x');
        expect(rateLabel(1.25)).toBe('1.25x');
        expect(rateLabel(NaN)).toBe('1x');
    });
});

describe('hitPct', () => {
    it('maps pixel position to 0..1', () => {
        expect(hitPct(50, 0, 100)).toBe(0.5);
        expect(hitPct(-10, 0, 100)).toBe(0);
        expect(hitPct(150, 0, 100)).toBe(1);
        expect(hitPct(60, 10, 100)).toBe(0.5);
    });

    it('is 0 for a zero-width bar, never NaN', () => {
        expect(hitPct(50, 0, 0)).toBe(0);
        expect(hitPct(50, 0, NaN)).toBe(0);
    });
});

describe('shouldHideControls', () => {
    it('hides only while playing, not hovered, and idle past the threshold', () => {
        expect(shouldHideControls(CONTROLS_IDLE_MS + 1, false, false)).toBe(true);
        expect(shouldHideControls(CONTROLS_IDLE_MS - 1, false, false)).toBe(false);
        expect(shouldHideControls(CONTROLS_IDLE_MS + 1, true, false)).toBe(false);
        // paused always keeps controls: a paused frame with no resume affordance is a trap
        expect(shouldHideControls(CONTROLS_IDLE_MS + 1, false, true)).toBe(false);
    });
});

describe('volumeIcon', () => {
    it('buckets by level and mute', () => {
        expect(volumeIcon(0, false)).toBe('muted');
        expect(volumeIcon(0.8, true)).toBe('muted');
        expect(volumeIcon(0.3, false)).toBe('low');
        expect(volumeIcon(0.8, false)).toBe('high');
    });
});

describe('clamp', () => {
    it('bounds both sides', () => {
        expect(clamp(5, 0, 10)).toBe(5);
        expect(clamp(-1, 0, 10)).toBe(0);
        expect(clamp(11, 0, 10)).toBe(10);
    });
});
