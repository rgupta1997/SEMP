import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS } from './catalogue.js';
import type { HeatRow, StoredAttempt } from './heat.js';
import { drawLaterRound, finalEventStandings, finalPlacings, lockProblems, roundQualifiers } from './progression.js';

const ev = (key: string) => ATHLETICS_EVENTS.find((e) => e.key === key)!;
const opts = { timing: 'fully_automatic' as const, thousandths: false, jumpOff: false };
const mark = (seq: number, cm: number): StoredAttempt => ({ seq, outcome: 'mark', cm, height_cm: null, wind_tenths: null });
const foul = (seq: number): StoredAttempt => ({ seq, outcome: 'foul', cm: null, height_cm: null, wind_tenths: null });
const t = (entryId: string, ms: number | null, status: HeatRow['status'] = null): HeatRow => ({ entryId, value: ms, status, attempts: [] });
const f = (entryId: string, attempts: StoredAttempt[]): HeatRow => ({ entryId, value: null, status: null, attempts });
const fixed = () => 0.42;

describe('lockProblems', () => {
  it('needs a result or a status for everyone', () => {
    expect(lockProblems(ev('100m'), [{ ...t('a', 10500), name: 'A' }, { ...t('b', null, 'DNS'), name: 'B' }])).toEqual([]);
    expect(lockProblems(ev('100m'), [{ ...t('a', 10500), name: 'A' }, { ...t('b', null), name: 'B' }])[0]).toContain('No result for B');
    expect(lockProblems(ev('lj'), [{ ...f('a', []), name: 'A' }])[0]).toContain('Nobody has a result');
  });
  it('a relay with a time needs all 4 runners picked', () => {
    const relay = ev('4x100');
    expect(lockProblems(relay, [{ ...t('a', 42100), name: 'ASH', legs: 3 }])[0]).toContain('Pick all 4 runners for ASH');
    expect(lockProblems(relay, [{ ...t('a', 42100), name: 'ASH', legs: 4 }, { ...t('b', null, 'DQ'), name: 'KBC', legs: 0 }])).toEqual([]);
  });
  it('three fouls is a result: NM once locked', () => {
    expect(lockProblems(ev('lj'), [{ ...f('a', [foul(1), foul(2), foul(3)]), name: 'A' }])).toEqual([]);
    expect(finalPlacings(ev('lj'), [f('a', [foul(1), foul(2), foul(3)])], opts).get('a')!.status).toBe('NM');
  });
});

describe('roundQualifiers', () => {
  it('top 2 per heat (Q) plus the 2 fastest others (q), Q seeded by heat place', () => {
    const h1 = [t('a', 10500), t('b', 10600), t('c', 10700), t('d', 11000)];
    const h2 = [t('e', 10550), t('f', 10650), t('g', 10680), t('h', 10900, null)];
    const q = roundQualifiers(ev('100m'), [h1, h2], { byPlace: 2, byPerformance: 2, markCm: null }, { ...opts, room: 6 });
    expect(Object.fromEntries(q.marks)).toEqual({ a: 'Q', b: 'Q', e: 'Q', f: 'Q', g: 'q', c: 'q' });
    expect(q.ordered).toEqual(['a', 'e', 'b', 'f', 'g', 'c']);
  });
  it('a tie for the last q place goes through whole when there is room, else by lots', () => {
    const races = [[t('a', 10500), t('c', 10700)], [t('b', 10500), t('d', 10700)]];
    const rule = { byPlace: 1, byPerformance: 1, markCm: null };
    expect(roundQualifiers(ev('100m'), races, rule, { ...opts, room: 4 }).marks.size).toBe(4);
    const lots = roundQualifiers(ev('100m'), races, rule, { ...opts, room: 3, rng: fixed });
    expect(lots.marks.size).toBe(3);
    expect(lots.byLots).toHaveLength(1);
    expect(lots.lostLots).toHaveLength(1);
  });
  it('field qualifying: the mark puts people through, the best others top up to 12', () => {
    const a = Array.from({ length: 8 }, (_, i) => f(`a${i}`, [mark(1, 600 + i * 10)]));
    const b = Array.from({ length: 8 }, (_, i) => f(`b${i}`, [mark(1, 605 + i * 10)]));
    const q = roundQualifiers(ev('lj'), [a, b], { byPlace: 0, byPerformance: 12, markCm: 665 }, { ...opts, room: 16 });
    expect([...q.marks.values()].filter((m) => m === 'Q')).toHaveLength(3); // 670, 675, 665
    expect(q.marks.size).toBe(12);
    expect(q.marks.has('a0')).toBe(false);
  });
  it('DNS and DQ never qualify', () => {
    const q = roundQualifiers(ev('100m'), [[t('a', 10500), t('b', null, 'DQ')]], { byPlace: 2, byPerformance: 0, markCm: null }, { ...opts, room: 8 });
    expect([...q.marks.keys()]).toEqual(['a']);
  });
});

describe('drawLaterRound', () => {
  it('serpentine into races, seeds in the middle lanes', () => {
    const races = drawLaterRound(['1', '2', '3', '4', '5', '6', '7', '8'], { races: 2, laneBased: true, lanes: 8, rng: fixed });
    expect(races.map((r) => r.map((s) => s.entryId).sort())).toEqual([['1', '4', '5', '8'], ['2', '3', '6', '7']]);
    for (const r of races) expect(r.every((s) => s.lane! >= 3 && s.lane! <= 6)).toBe(true);
    expect(() => drawLaterRound(['1', '2', '3'], { races: 1, laneBased: true, lanes: 2 })).toThrow('Add a race');
  });
});

describe('finalEventStandings', () => {
  it('points and medals per contingent, NM scores nothing', () => {
    const rows = [t('a', 10500), t('b', 10600), t('c', 10700), t('d', null, 'DNF')];
    const placings = finalPlacings(ev('100m'), rows, opts);
    const units = [{ entryId: 'a', orgId: 'X', unitId: null }, { entryId: 'b', orgId: 'Y', unitId: null }, { entryId: 'c', orgId: 'X', unitId: null }, { entryId: 'd', orgId: 'Y', unitId: null }];
    expect(finalEventStandings(ev('100m'), placings, units, { table: [5, 3, 1] })).toEqual([
      { orgId: 'X', unitId: null, points: 6, gold: 1, silver: 0, bronze: 1 },
      { orgId: 'Y', unitId: null, points: 3, gold: 0, silver: 1, bronze: 0 },
    ]);
  });
});
