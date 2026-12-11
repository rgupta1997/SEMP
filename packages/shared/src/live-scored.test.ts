import { describe, expect, it } from 'vitest';
import { deriveRacquetStats, isLiveScored, LIVE_TAP_MEDIAN_GAP_MS, ORDER_FREE_RACQUET_KEYS } from './stat-registry.js';
import { presetByKey } from './racquet-presets.js';
import type { ScoringFormat } from './scoring-rules.js';
import type { RallyLog } from './rally-kernel.js';

const start = Date.parse('2026-11-08T10:00:00Z');
// A 21-15 game, tapped `gapMs` apart.
const game = (gapMs: number): RallyLog => Array.from({ length: 36 }, (_, i) => ({
  t: 'point' as const, side: (i % 12 < 7 ? 'A' : 'B') as 'A' | 'B', at: new Date(start + i * gapMs).toISOString(),
}));
const badminton = presetByKey('bwf_official_3x21') as ScoringFormat;

describe('isLiveScored', () => {
  it('accepts taps a rally apart', () => {
    expect(isLiveScored(game(15_000))).toBe(true);
  });
  it('refuses a score keyed in about a second a point', () => {
    expect(isLiveScored(game(900))).toBe(false);
  });
  it('sits exactly on the threshold', () => {
    expect(isLiveScored(game(LIVE_TAP_MEDIAN_GAP_MS))).toBe(true);
    expect(isLiveScored(game(LIVE_TAP_MEDIAN_GAP_MS - 1))).toBe(false);
  });
  it('proves nothing without tap times', () => {
    expect(isLiveScored(game(15_000).map(({ at: _at, ...e }) => e))).toBe(false);
  });
});

describe('deriveRacquetStats on a keyed-in log', () => {
  const pairing = { A: ['a1'], B: ['b1'] };
  it('keeps only figures that hold whatever the point order', () => {
    const { sides, players } = deriveRacquetStats(badminton, game(900), { pairing });
    for (const bag of [sides.A, sides.B, ...players.map((p) => p.stats)]) {
      expect(Object.keys(bag).every((k) => ORDER_FREE_RACQUET_KEYS.has(k))).toBe(true);
    }
    expect(sides.A.points_won).toBeGreaterThan(0);
    expect(sides.A.longest_streak).toBeUndefined();
  });
  it('keeps everything when the match was tapped live', () => {
    const { sides } = deriveRacquetStats(badminton, game(15_000), { pairing });
    expect(sides.A.longest_streak).toBeGreaterThan(0);
  });
  it('trusts the caller when the log has lost its times', () => {
    const { sides } = deriveRacquetStats(badminton, game(900), { pairing, orderTrusted: true });
    expect(sides.A.longest_streak).toBeGreaterThan(0);
  });
});
