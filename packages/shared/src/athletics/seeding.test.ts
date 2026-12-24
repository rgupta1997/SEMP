import { describe, expect, it } from 'vitest';
import { drawLanes, laneGroups, randomLanes, seedFirstRound, serpentine } from './seeding.js';
import type { Rng } from './types.js';

/** Repeatable random numbers for the draws. */
function seededRng(seed = 7): Rng {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

describe('serpentine', () => {
  it('deals 9 seeds into 3 heats as 1-6-7, 2-5-8, 3-4-9', () => {
    expect(serpentine([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([[1, 6, 7], [2, 5, 8], [3, 4, 9]]);
  });

  it('keeps heat sizes within one of each other', () => {
    const sizes = serpentine(Array.from({ length: 20 }, (_, i) => i), 3).map((h) => h.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });
});

describe('first round seeding', () => {
  const entries = (seeds: Array<number | null>) => seeds.map((seed, i) => ({ entryId: `e${i + 1}`, seed }));

  it('seeds by entry time, fastest spread across heats', () => {
    const { heats, mode } = seedFirstRound(entries([12000, 11000, 13000, 11500, 12500, 11800]), 2, { lowerIsBetter: true, rng: seededRng() });
    expect(mode).toBe('seeded');
    // Best first: e2 11.0, e4 11.5, e6 11.8, e1 12.0, e5 12.5, e3 13.0 -> snake over 2 heats.
    expect(heats).toEqual([['e2', 'e1', 'e5'], ['e4', 'e6', 'e3']]);
  });

  it('a field event seeds the longest mark first', () => {
    const { heats } = seedFirstRound(entries([600, 650, 620, 640]), 2, { lowerIsBetter: false, rng: seededRng() });
    expect(heats[0][0]).toBe('e2');
    expect(heats[1][0]).toBe('e4');
  });

  it('draws at random when fewer than half gave a seed', () => {
    const { heats, mode } = seedFirstRound(entries([12000, null, null, null, null]), 2, { lowerIsBetter: true, rng: seededRng() });
    expect(mode).toBe('random');
    expect(heats.flat().sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
  });

  it('places unseeded entries after the seeded ones', () => {
    const { heats } = seedFirstRound(entries([12000, 11000, 11500, null]), 2, { lowerIsBetter: true, rng: seededRng() });
    expect(heats).toEqual([['e2', 'e4'], ['e3', 'e1']]);
  });
});

describe('lanes', () => {
  it('8 lanes: 3-6, then 7-8, then 1-2', () => {
    expect(laneGroups(8)).toEqual([[3, 4, 5, 6], [7, 8], [1, 2]]);
  });

  it('6 lanes: 2-5, then 6, then 1', () => {
    expect(laneGroups(6)).toEqual([[2, 3, 4, 5], [6], [1]]);
  });

  it('the best 4 draw the middle lanes, the next 2 lanes 7-8, the last 2 lanes 1-2', () => {
    const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
    const lanes = drawLanes(ids, 8, seededRng(3));
    expect(ids.slice(0, 4).map((id) => lanes.get(id)).sort()).toEqual([3, 4, 5, 6]);
    expect(ids.slice(4, 6).map((id) => lanes.get(id)).sort()).toEqual([7, 8]);
    expect(ids.slice(6).map((id) => lanes.get(id)).sort()).toEqual([1, 2]);
  });

  it('with fewer runners, the best still get the middle lanes', () => {
    const lanes = drawLanes(['s1', 's2', 's3'], 8, seededRng());
    expect([...lanes.values()].every((l) => l >= 3 && l <= 6)).toBe(true);
  });

  it('refuses more runners than lanes', () => {
    expect(() => drawLanes(Array.from({ length: 9 }, (_, i) => `s${i}`), 8)).toThrow(/9 athletes for 8 lanes/);
    expect(() => randomLanes(Array.from({ length: 9 }, (_, i) => `s${i}`), 8)).toThrow();
  });

  it('a random draw gives everyone a different lane', () => {
    const lanes = randomLanes(['a', 'b', 'c', 'd', 'e'], 8, seededRng());
    expect(new Set(lanes.values()).size).toBe(5);
  });
});
