import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS } from './catalogue.js';
import { fieldCut, rankHeat, storedValue, toHeightRows, type HeatRow, type StoredAttempt } from './heat.js';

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
