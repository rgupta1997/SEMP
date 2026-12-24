import { describe, expect, it } from 'vitest';
import { suggestFormat } from './rounds.js';
import { drawFirstRound, planFromSuggestion, raceLabel, roundPlanErrors } from './startlists.js';

const lcg = (seed = 7) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const entries = (n: number, seeded = true) => Array.from({ length: n }, (_, i) => ({ entryId: `e${i + 1}`, seed: seeded ? 10_000 + i * 10 : null }));

describe('round plans', () => {
  it('suggested 20 sprinters: 3 heats, then a final of 8 by 2 + 2 fastest', () => {
    const plan = planFromSuggestion(suggestFormat({ entries: 20, capacity: 8, kind: 'lanes' }), 20);
    expect(plan.map((r) => [r.round_type, r.races, r.capacity, r.q_by_place, r.q_by_performance]))
      .toEqual([['heat', 3, 20, 2, 2], ['final', 1, 8, 0, 0]]);
    expect(roundPlanErrors(plan)).toEqual([]);
  });

  it('2 heats into 8 keeps one back: 3 + 2', () => {
    const plan = planFromSuggestion(suggestFormat({ entries: 14, capacity: 8, kind: 'lanes' }), 14);
    expect(plan[0]).toMatchObject({ q_by_place: 3, q_by_performance: 2 });
  });

  it('every suggestion is a valid plan', () => {
    for (const n of [1, 8, 9, 30, 33, 64, 100]) {
      expect(roundPlanErrors(planFromSuggestion(suggestFormat({ entries: n, capacity: 8, kind: 'lanes' }), n))).toEqual([]);
      expect(roundPlanErrors(planFromSuggestion(suggestFormat({ entries: n, capacity: 8, kind: 'field_event' }), n))).toEqual([]);
    }
  });

  it('blocks a rule that does not fill the next round, and a missing final', () => {
    expect(roundPlanErrors([
      { round_type: 'heat', races: 3, capacity: 20, q_by_place: 2, q_by_performance: 1 },
      { round_type: 'final', races: 1, capacity: 8, q_by_place: 0, q_by_performance: 0 },
    ])).toEqual(['Heats: 3 × 2 by place + 1 by performance = 7, but the next round has 8 places']);
    expect(roundPlanErrors([{ round_type: 'heat', races: 2, capacity: 10, q_by_place: 0, q_by_performance: 0 }]))
      .toContain('The last round must be the final');
  });

  it('race labels', () => {
    expect([raceLabel('heat', 2, 3), raceLabel('heat', 1, 1), raceLabel('qualifying', 2, 2), raceLabel('final', 1, 1)])
      .toEqual(['Heat 2', 'Heat', 'Group B', 'Final']);
  });
});

describe('first-round draw', () => {
  it('seeded sprint: serpentine heats, best seeds in the middle lanes', () => {
    const { mode, races } = drawFirstRound(entries(16), { races: 2, lowerIsBetter: true, laneBased: true, lanes: 8, rng: lcg() });
    expect(mode).toBe('seeded');
    expect(races.map((r) => r.length)).toEqual([8, 8]);
    const heat1 = new Map(races[0].map((s) => [s.entryId, s.lane]));
    expect([3, 4, 5, 6]).toContain(heat1.get('e1'));
    expect(races[0].map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(races.flat().map((s) => s.entryId)).size).toBe(16);
  });

  it('too many for the lanes is refused', () => {
    expect(() => drawFirstRound(entries(10), { races: 1, lowerIsBetter: true, laneBased: true, lanes: 8 }))
      .toThrow('10 athletes in one race but only 8 lanes. Add a race.');
  });

  it('field event: no lanes, a random order', () => {
    const { mode, races } = drawFirstRound(entries(5, false), { races: 1, lowerIsBetter: false, laneBased: false, lanes: 8, rng: lcg(3) });
    expect(mode).toBe('random');
    expect(races[0].every((s) => s.lane === null)).toBe(true);
    expect(races[0].map((s) => s.order).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});
