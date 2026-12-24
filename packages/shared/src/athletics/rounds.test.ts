import { describe, expect, it } from 'vitest';
import { rankDistance, rankTimed } from './rank.js';
import { pickFieldQualifiers, pickQualifiers, qualificationRuleError, suggestFormat } from './rounds.js';

describe('format suggestion', () => {
  it('7 runners on 8 lanes: one final', () => {
    expect(suggestFormat({ entries: 7, capacity: 8, kind: 'lanes' })).toEqual([{ type: 'final', races: 1, size: 7 }]);
  });

  it('20 runners on 8 lanes: 3 heats then a final of 8', () => {
    expect(suggestFormat({ entries: 20, capacity: 8, kind: 'lanes' })).toEqual([
      { type: 'heat', races: 3, size: 7 }, { type: 'final', races: 1, size: 8 },
    ]);
  });

  it('40 runners on 8 lanes: 5 heats, 2 semis, final', () => {
    expect(suggestFormat({ entries: 40, capacity: 8, kind: 'lanes' }).map((r) => [r.type, r.races])).toEqual([
      ['heat', 5], ['semi', 2], ['final', 1],
    ]);
  });

  it('3000 m and longer stay a single final', () => {
    expect(suggestFormat({ entries: 30, capacity: 15, kind: 'field_size', singleFinal: true })).toEqual([{ type: 'final', races: 1, size: 30 }]);
  });

  it('22 throwers: qualifying in 2 groups, then a final of 12', () => {
    expect(suggestFormat({ entries: 22, capacity: 8, kind: 'field_event' })).toEqual([
      { type: 'qualifying', races: 2, size: 11 }, { type: 'final', races: 1, size: 12 },
    ]);
  });

  it('a small field event goes straight to the final', () => {
    expect(suggestFormat({ entries: 12, capacity: 8, kind: 'field_event' })).toEqual([{ type: 'final', races: 1, size: 12 }]);
  });

  it('the thresholds are per championship', () => {
    expect(suggestFormat({ entries: 20, capacity: 8, kind: 'lanes', heatsUpToTimes: 2 }).map((r) => r.type)).toEqual(['heat', 'semi', 'final']);
  });
});

describe('qualification rule', () => {
  it('Q top 2 + q 2 on 3 heats fills a final of 8', () => {
    expect(qualificationRuleError({ byPlace: 2, byPerformance: 2 }, 3, 8)).toBeNull();
  });

  it('blocks a rule that over- or under-fills the next round', () => {
    expect(qualificationRuleError({ byPlace: 3, byPerformance: 2 }, 3, 8)).toMatch(/= 11, but the next round has 8/);
    expect(qualificationRuleError({ byPlace: 2, byPerformance: 1 }, 3, 8)).toMatch(/= 7/);
    expect(qualificationRuleError({ byPlace: -1, byPerformance: 2 }, 3, 8)).toMatch(/whole numbers/);
  });
});

const heat = (raceId: string, times: Array<[string, number]>) => ({
  raceId, placings: rankTimed(times.map(([entryId, ms]) => ({ entryId, ms })), { timing: 'fully_automatic' }),
});

describe('picking qualifiers', () => {
  it('Q by place in each heat, then q for the fastest of the rest', () => {
    const q = pickQualifiers([
      heat('h1', [['a1', 12100], ['a2', 12300], ['a3', 12550], ['a4', 12900]]),
      heat('h2', [['b1', 11800], ['b2', 11950], ['b3', 12050], ['b4', 12200]]),
      heat('h3', [['c1', 12000], ['c2', 12400], ['c3', 12600], ['c4', 12750]]),
    ], { byPlace: 2, byPerformance: 2 }, { timing: 'fully_automatic' });
    expect(Object.fromEntries(q.marks)).toEqual({ a1: 'Q', a2: 'Q', b1: 'Q', b2: 'Q', c1: 'Q', c2: 'Q', b3: 'q', b4: 'q' });
    expect(q.tieForLast).toEqual([]);
  });

  it('a tie for the last q spot is reported, not decided', () => {
    const q = pickQualifiers([
      heat('h1', [['a1', 12000], ['a2', 12500]]),
      heat('h2', [['b1', 12100], ['b2', 12500]]),
    ], { byPlace: 1, byPerformance: 1 }, { timing: 'fully_automatic' });
    expect([...q.marks.keys()].sort()).toEqual(['a1', 'b1']);
    expect(q.tieForLast.sort()).toEqual(['a2', 'b2']);
    expect(q.spotsForTie).toBe(1);
  });

  it('thousandths break a tie for the last spot when available', () => {
    const races = [
      { raceId: 'h1', placings: rankTimed([{ entryId: 'a1', ms: 12000 }, { entryId: 'a2', ms: 12503 }], { thousandths: true, timing: 'fully_automatic' }) },
      { raceId: 'h2', placings: rankTimed([{ entryId: 'b1', ms: 12100 }, { entryId: 'b2', ms: 12501 }], { thousandths: true, timing: 'fully_automatic' }) },
    ];
    const q = pickQualifiers(races, { byPlace: 1, byPerformance: 1 }, { timing: 'fully_automatic', thousandths: true });
    expect(q.marks.get('b2')).toBe('q');
    expect(q.tieForLast).toEqual([]);
  });

  it('field qualifying: the mark, topped up to the finalists by best marks', () => {
    const placings = rankDistance(['a:4200', 'b:4050', 'c:3990', 'd:3900', 'e:3800'].map((s) => {
      const [entryId, cm] = s.split(':');
      return { entryId, attempts: [{ outcome: 'mark' as const, cm: Number(cm) }] };
    }));
    const q = pickFieldQualifiers(placings, 4000, 4);
    expect(Object.fromEntries(q.marks)).toEqual({ a: 'Q', b: 'Q', c: 'q', d: 'q' });
  });
});
