import { describe, expect, it } from 'vitest';
import { distanceFinalists, heightEntryErrors, rankDistance, rankHeight, rankTimed, reverseStandingsOrder, summariseHeights, type HeightRow } from './rank.js';
import type { DistanceAttempt, HeightTry } from './types.js';

const placeOf = (ps: Array<{ entryId: string; place: number | null }>) => Object.fromEntries(ps.map((p) => [p.entryId, p.place]));

describe('timed races', () => {
  it('ranks lowest time first; statuses get no place', () => {
    const out = rankTimed([
      { entryId: 'a', ms: 12100 }, { entryId: 'b', ms: 11800 }, { entryId: 'c', ms: null, status: 'DNF' },
      { entryId: 'd', ms: 11950, status: 'DQ' }, { entryId: 'e', ms: 12050 },
    ], { timing: 'fully_automatic' });
    expect(placeOf(out)).toEqual({ b: 1, e: 2, a: 3, c: null, d: null });
    expect(out.find((p) => p.entryId === 'd')?.status).toBe('DQ');
  });

  it('shares a place when times are equal: two 3rds, next is 5th', () => {
    const out = rankTimed([
      { entryId: 'a', ms: 11000 }, { entryId: 'b', ms: 11100 }, { entryId: 'c', ms: 11200 },
      { entryId: 'd', ms: 11200 }, { entryId: 'e', ms: 11300 },
    ], { timing: 'fully_automatic' });
    expect(placeOf(out)).toEqual({ a: 1, b: 2, c: 3, d: 3, e: 5 });
    expect(out.filter((p) => p.tied).map((p) => p.entryId).sort()).toEqual(['c', 'd']);
  });

  it('splits equal hundredths on thousandths only when timing gives them', () => {
    const results = [{ entryId: 'a', ms: 11203 }, { entryId: 'b', ms: 11201 }];
    expect(placeOf(rankTimed(results, { timing: 'fully_automatic', thousandths: true }))).toEqual({ b: 1, a: 2 });
    expect(placeOf(rankTimed(results, { timing: 'fully_automatic' }))).toEqual({ a: 1, b: 1 });
  });

  it('ranks hand times on the rounded-up tenth', () => {
    // 11.91 and 12.00 both show as 12.0 by hand.
    expect(placeOf(rankTimed([{ entryId: 'a', ms: 11910 }, { entryId: 'b', ms: 12000 }], { timing: 'hand' }))).toEqual({ a: 1, b: 1 });
  });
});

const m = (cm: number): DistanceAttempt => ({ outcome: 'mark', cm });
const X: DistanceAttempt = { outcome: 'foul' };
const P: DistanceAttempt = { outcome: 'pass' };

describe('jumps and throws', () => {
  it('ranks on the best valid mark', () => {
    const out = rankDistance([
      { entryId: 'a', attempts: [m(600), X, m(612)] },
      { entryId: 'b', attempts: [m(630), P, X] },
      { entryId: 'c', attempts: [X, X, m(590)] },
    ]);
    expect(placeOf(out)).toEqual({ b: 1, a: 2, c: 3 });
    expect(out[0].bestCm).toBe(630);
  });

  it('splits an equal best mark on the second-best, then the third-best', () => {
    const out = rankDistance([
      { entryId: 'a', attempts: [m(650), m(600), m(580)] },
      { entryId: 'b', attempts: [m(650), m(600), m(590)] },
      { entryId: 'c', attempts: [m(650), m(610), X] },
    ]);
    expect(placeOf(out)).toEqual({ c: 1, b: 2, a: 3 });
  });

  it('a longer series of valid marks wins over fouls', () => {
    expect(placeOf(rankDistance([
      { entryId: 'a', attempts: [m(650), X, X] },
      { entryId: 'b', attempts: [m(650), m(500), X] },
    ]))).toEqual({ b: 1, a: 2 });
  });

  it('shares the place when every mark is equal', () => {
    const out = rankDistance([
      { entryId: 'a', attempts: [m(650), m(600)] },
      { entryId: 'b', attempts: [m(600), m(650)] },
    ]);
    expect(placeOf(out)).toEqual({ a: 1, b: 1 });
    expect(out.every((p) => p.tied)).toBe(true);
  });

  it('no valid mark is NM once all attempts are done, and pending before', () => {
    const fouls = [{ entryId: 'a', attempts: [X, X, X] }, { entryId: 'b', attempts: [m(500)] }];
    expect(rankDistance(fouls).find((p) => p.entryId === 'a')?.status).toBeNull();
    expect(rankDistance(fouls, { final: true }).find((p) => p.entryId === 'a')?.status).toBe('NM');
  });

  it('the top 8 get the extra attempts, ties for 8th included, in reverse order', () => {
    const results = Array.from({ length: 10 }, (_, i) => ({ entryId: `e${i + 1}`, attempts: [m(700 - i * 10)] }));
    results[8].attempts = [m(630)]; // e9 ties e8 at 6.30
    const placings = rankDistance(results);
    const finalists = distanceFinalists(placings, 8);
    expect(finalists).toHaveLength(9);
    expect(finalists).toContain('e9');
    const order = reverseStandingsOrder(placings, finalists, results.map((r) => r.entryId));
    expect(order[0]).toBe('e8'); // tied last two keep their earlier order: e8 before e9
    expect(order[1]).toBe('e9');
    expect(order.at(-1)).toBe('e1');
  });
});

const h = (cm: number, tries: string): HeightRow => ({ cm, tries: tries.split('') as HeightTry[] });

describe('high jump and pole vault', () => {
  it('summarises tries at the best height and failures up to it', () => {
    const s = summariseHeights([h(170, 'O'), h(175, 'XO'), h(180, 'XXO'), h(185, 'XXX')]);
    expect(s).toEqual({ bestCm: 180, triesAtBest: 3, failures: 3, eliminated: true });
  });

  it('counts consecutive failures across heights; a pass does not reset them', () => {
    expect(summariseHeights([h(170, 'O'), h(175, 'X-'), h(180, 'XX')]).eliminated).toBe(true);
    expect(summariseHeights([h(170, 'XX'), h(175, 'O'), h(180, 'X')]).eliminated).toBe(false);
  });

  it('ranks the highest bar cleared first', () => {
    expect(placeOf(rankHeight([
      { entryId: 'a', heights: [h(170, 'O'), h(175, 'O'), h(180, 'XXX')] },
      { entryId: 'b', heights: [h(170, 'O'), h(175, 'O'), h(180, 'O'), h(185, 'XXX')] },
    ]))).toEqual({ b: 1, a: 2 });
  });

  it('tie: fewest tries at the height last cleared', () => {
    expect(placeOf(rankHeight([
      { entryId: 'a', heights: [h(170, 'O'), h(175, 'XO'), h(180, 'XXX')] },
      { entryId: 'b', heights: [h(170, 'XO'), h(175, 'O'), h(180, 'XXX')] },
    ]))).toEqual({ b: 1, a: 2 });
  });

  it('then fewest failures in the competition', () => {
    expect(placeOf(rankHeight([
      { entryId: 'a', heights: [h(170, 'XO'), h(175, 'O'), h(180, 'XXX')] },
      { entryId: 'b', heights: [h(170, 'O'), h(175, 'O'), h(180, 'XXX')] },
    ]))).toEqual({ b: 1, a: 2 });
  });

  it('still tied: shared place, or a jump-off for 1st when enabled', () => {
    const tied = [
      { entryId: 'a', heights: [h(170, 'O'), h(175, 'XXX')] },
      { entryId: 'b', heights: [h(170, 'O'), h(175, 'XXX')] },
      { entryId: 'c', heights: [h(165, 'O'), h(170, 'XXX')] },
    ];
    expect(placeOf(rankHeight(tied))).toEqual({ a: 1, b: 1, c: 3 });
    const due = rankHeight(tied, { jumpOff: true });
    expect(due.filter((p) => p.jumpOffDue).map((p) => p.entryId).sort()).toEqual(['a', 'b']);
    const decided = rankHeight(tied.map((t) => ({ ...t, jumpOffPlace: t.entryId === 'b' ? 1 : t.entryId === 'a' ? 2 : null })), { jumpOff: true });
    expect(placeOf(decided)).toEqual({ b: 1, a: 2, c: 3 });
    expect(decided.some((p) => p.jumpOffDue)).toBe(false);
  });

  it('a jump-off never splits places other than 1st', () => {
    const out = rankHeight([
      { entryId: 'w', heights: [h(170, 'O'), h(175, 'O')] },
      { entryId: 'a', heights: [h(170, 'O'), h(175, 'XXX')] },
      { entryId: 'b', heights: [h(170, 'O'), h(175, 'XXX')] },
    ], { jumpOff: true });
    expect(placeOf(out)).toEqual({ w: 1, a: 2, b: 2 });
    expect(out.some((p) => p.jumpOffDue)).toBe(false);
  });

  it('no clearance is NM once the event is over', () => {
    const r = [{ entryId: 'a', heights: [h(170, 'XXX')] }];
    expect(rankHeight(r)[0].status).toBeNull();
    expect(rankHeight(r, { final: true })[0].status).toBe('NM');
  });

  it('flags impossible entries', () => {
    expect(heightEntryErrors([h(170, 'XXXX')])).toContain('More than 3 tries at 1.70 m');
    expect(heightEntryErrors([h(170, 'OX')])).toEqual(['A try after clearing 1.70 m']);
    expect(heightEntryErrors([h(170, 'XXX'), h(175, 'O')])).toEqual(['A try at 1.75 m after being eliminated']);
    expect(heightEntryErrors([h(170, 'X-'), h(175, 'XO')])).toEqual([]);
  });
});
