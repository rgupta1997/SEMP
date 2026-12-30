import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS } from './catalogue.js';
import { applyJumpOff, bestMarkWind, currentBarIndex, fieldCut, heightTryBlock, jumpOffContenders, jumpOffPlaces, statusConflict, type JumpOff, rankHeat, storedValue, toHeightRows, type HeatRow, type StoredAttempt } from './heat.js';

const ev = (key: string) => ATHLETICS_EVENTS.find((e) => e.key === key)!;
const opts = { timing: 'hand' as const, thousandths: false, jumpOff: false };
const mark = (seq: number, cm: number): StoredAttempt => ({ seq, outcome: 'mark', cm, height_cm: null, wind_tenths: null });
const foul = (seq: number): StoredAttempt => ({ seq, outcome: 'foul', cm: null, height_cm: null, wind_tenths: null });
const tryAt = (seq: number, h: number, o: 'O' | 'X' | '-'): StoredAttempt => ({ seq, outcome: o, cm: null, height_cm: h, wind_tenths: null });
const row = (entryId: string, attempts: StoredAttempt[] = [], value: number | null = null, status: HeatRow['status'] = null): HeatRow => ({ entryId, value, status, attempts });

describe('rankHeat', () => {
  it('race: hand timing shares a place for the same tenth, DNF unplaced', () => {
    const r = rankHeat(ev('100m'), [row('a', [], 10910), row('b', [], 10950), row('c', [], 10800), row('d', [], null, 'DNF')], opts);
    expect([r.get('c')!.place, r.get('a')!.place, r.get('b')!.place, r.get('d')!.place]).toEqual([1, 2, 2, null]);
    expect(r.get('a')!.best).toBe(11000);
    expect(r.get('d')!.status).toBe('DNF');
  });

  it('long jump: best mark, countback on the second best', () => {
    const r = rankHeat(ev('lj'), [row('a', [mark(1, 650), mark(2, 600)]), row('b', [foul(1), mark(2, 650), mark(3, 620)]), row('c', [foul(1)])], opts);
    expect([r.get('b')!.place, r.get('a')!.place, r.get('c')!.place]).toEqual([1, 2, null]);
    expect(r.get('c')!.status).toBeNull();
    expect(rankHeat(ev('lj'), [row('c', [foul(1)])], { ...opts, final: true }).get('c')!.status).toBe('NM');
  });

  it('high jump: groups tries by height and ranks on the best cleared', () => {
    const tries = [tryAt(1, 150, 'O'), tryAt(2, 155, 'X'), tryAt(3, 155, 'O'), tryAt(4, 160, 'X'), tryAt(5, 160, 'X'), tryAt(6, 160, 'X')];
    expect(toHeightRows(tries)).toEqual([{ cm: 150, tries: ['O'] }, { cm: 155, tries: ['X', 'O'] }, { cm: 160, tries: ['X', 'X', 'X'] }]);
    const r = rankHeat(ev('hj'), [row('a', tries), row('b', [tryAt(1, 150, 'O'), tryAt(2, 155, 'O')])], opts);
    expect(r.get('b')!.place).toBe(1); // same height, fewer tries
    expect(r.get('a')!).toMatchObject({ place: 2, best: 155, eliminated: true });
    expect(storedValue(ev('hj'), row('a', tries))).toBe(155);
  });
});

describe('jump-off', () => {
  const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b', C = '00000000-0000-4000-8000-00000000000c';
  it('needs a height where one clears and the other fails', () => {
    expect(jumpOffPlaces({ heights_cm: [182], tries: { [A]: ['O'], [B]: ['O'] } }, [A, B])).toBeNull(); // both cleared: bar up
    expect(jumpOffPlaces({ heights_cm: [182, 184], tries: { [A]: ['O', 'X'], [B]: ['O', 'O'] } }, [A, B])).toEqual(new Map([[B, 1], [A, 2]]));
    expect(jumpOffPlaces({ heights_cm: [182, 180], tries: { [A]: ['X', 'O'], [B]: ['X', null] } }, [A, B])).toBeNull(); // not finished
  });
  it('ranks later drop-outs above earlier ones', () => {
    const jo = { heights_cm: [182, 184], tries: { [A]: ['O', 'O'], [B]: ['O', 'X'], [C]: ['X'] } } as JumpOff;
    expect(jumpOffPlaces(jo, [A, B, C])).toEqual(new Map([[A, 1], [B, 2], [C, 3]]));
  });
  it('splits a tie for 1st in the ranking once decided', () => {
    const same = [tryAt(1, 180, 'O'), tryAt(2, 185, 'X'), tryAt(3, 185, 'X'), tryAt(4, 185, 'X')];
    const rows = [row(A, same), row(B, same)];
    const opts = { timing: 'hand' as const, thousandths: false, jumpOff: true, final: true };
    expect(jumpOffContenders(ev('hj'), rows, opts)).toEqual([A, B]);
    expect(rankHeat(ev('hj'), rows, opts).get(A)!.jumpOffDue).toBe(true);
    const decided = applyJumpOff(ev('hj'), rows, { heights_cm: [182], tries: { [A]: ['X'], [B]: ['O'] } }, opts);
    const r = rankHeat(ev('hj'), decided, opts);
    expect([r.get(B)!.place, r.get(A)!.place]).toEqual([1, 2]);
  });
});

describe('statusConflict', () => {
  it('DNS takes no result, DNF no time, DQ may keep one', () => {
    expect(statusConflict('DNS', null, 1)).toContain('DNS');
    expect(statusConflict('DNS', 10_500, 0)).toContain('DNS');
    expect(statusConflict('DNF', 10_500, 0)).toContain('DNF');
    expect(statusConflict('DQ', 10_500, 3)).toBeNull();
    expect(statusConflict('DNS', null, 0)).toBeNull();
  });
});

describe('heightTryBlock', () => {
  it('stops tries after a clear, a pass, three tries, or going out', () => {
    expect(heightTryBlock([tryAt(1, 300, 'O')], 300)).toContain('Cleared');
    expect(heightTryBlock([tryAt(1, 300, 'X'), tryAt(2, 300, '-')], 300)).toContain('Passed');
    expect(heightTryBlock([tryAt(1, 300, 'X'), tryAt(2, 300, 'X')], 300)).toBeNull();
    expect(heightTryBlock([tryAt(1, 300, 'X'), tryAt(2, 300, 'X'), tryAt(3, 300, 'X')], 320)).toContain('Out after');
    expect(heightTryBlock([tryAt(1, 300, 'O')], 320)).toBeNull();
  });
});

describe('currentBarIndex', () => {
  it('is the lowest height not finished by everyone still in', () => {
    const hs = [150, 155, 160];
    expect(currentBarIndex(hs, [row('a'), row('b')])).toBe(0);
    expect(currentBarIndex(hs, [row('a', [tryAt(1, 150, 'O')]), row('b', [tryAt(1, 150, 'X')])])).toBe(0);
    expect(currentBarIndex(hs, [row('a', [tryAt(1, 150, 'O')]), row('b', [tryAt(1, 150, '-')])])).toBe(1);
    const out = [tryAt(1, 150, 'X'), tryAt(2, 150, 'X'), tryAt(3, 150, 'X')];
    expect(currentBarIndex(hs, [row('a', [tryAt(1, 150, 'O'), tryAt(2, 155, 'O')]), row('b', out)])).toBe(2);
    expect(currentBarIndex(hs, [row('b', out)])).toBeNull();
  });
});

describe('bestMarkWind', () => {
  it('is the wind of the best jump', () => {
    const w = (seq: number, cm: number, wind: number | null): StoredAttempt => ({ seq, outcome: 'mark', cm, height_cm: null, wind_tenths: wind });
    expect(bestMarkWind([w(1, 640, 12), w(2, 660, 24), foul(3)])).toBe(24);
    expect(bestMarkWind([w(1, 660, null)])).toBeNull();
    expect(bestMarkWind([foul(1)])).toBeNull();
  });
});

describe('fieldCut', () => {
  it('after 3 attempts the top 8 go on, in reverse order', () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`e${i}`, [mark(1, 500 + i * 10), foul(2), foul(3)]));
    const cut = fieldCut(rows, rows.map((r) => r.entryId));
    expect(cut.reached).toBe(true);
    expect(cut.finalists).toHaveLength(8);
    expect(cut.finalists).not.toContain('e0');
    expect(cut.order[0]).toBe('e2'); // 8th after three, goes first
    expect(cut.order.at(-1)).toBe('e9'); // leader last
  });

  it('not reached while someone still has attempts to take', () => {
    expect(fieldCut([row('a', [mark(1, 500)]), row('b', [mark(1, 400), foul(2), foul(3)])], ['a', 'b']).reached).toBe(false);
  });
});
