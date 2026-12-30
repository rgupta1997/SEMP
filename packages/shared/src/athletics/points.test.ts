import { describe, expect, it } from 'vitest';
import { ATHLETICS_POINTS_PRESETS, athleticsPlacePoints, athleticsStandings } from './points.js';
import type { Placing } from './rank.js';

const p = (entryId: string, place: number | null, status: Placing['status'] = null): Placing => ({ entryId, place, tied: false, status });
const table531 = ATHLETICS_POINTS_PRESETS['5-3-1'];

describe('points per place', () => {
  it('pays the table by place', () => {
    expect(Object.fromEntries(athleticsPlacePoints([p('a', 1), p('b', 2), p('c', 3), p('d', 4)], { table: table531 }))).toEqual({ a: 5, b: 3, c: 1, d: 0 });
  });

  it('two tied 2nd on 5-3-1 each get (3 + 1) / 2 = 2', () => {
    expect(Object.fromEntries(athleticsPlacePoints([p('a', 1), p('b', 2), p('c', 2)], { table: table531 }))).toEqual({ a: 5, b: 2, c: 2 });
  });

  it('a tie for the last paid place shares with the unpaid one', () => {
    expect(Object.fromEntries(athleticsPlacePoints([p('a', 1), p('b', 2), p('c', 3), p('d', 3)], { table: table531 }))).toEqual({ a: 5, b: 3, c: 0.5, d: 0.5 });
  });

  it('full mode gives every tied athlete the place\'s points', () => {
    expect(Object.fromEntries(athleticsPlacePoints([p('a', 1), p('b', 1)], { table: table531, sharedPlaces: 'full' }))).toEqual({ a: 5, b: 5 });
  });

  it('DNS, DNF, DQ and NM score 0', () => {
    const out = athleticsPlacePoints([p('a', 1), p('b', null, 'DNF'), p('c', null, 'NM'), p('d', null, 'DQ')], { table: table531 });
    expect(Object.fromEntries(out)).toEqual({ a: 5, b: 0, c: 0, d: 0 });
  });

  it('relays use their own table, or a multiplier', () => {
    const placings = [p('a', 1), p('b', 2)];
    expect(Object.fromEntries(athleticsPlacePoints(placings, { table: table531, relayMultiplier: 2 }, { relay: true }))).toEqual({ a: 10, b: 6 });
    expect(Object.fromEntries(athleticsPlacePoints(placings, { table: table531, relayTable: [10, 7, 4] }, { relay: true }))).toEqual({ a: 10, b: 7 });
    expect(Object.fromEntries(athleticsPlacePoints(placings, { table: table531, relayMultiplier: 2 }))).toEqual({ a: 5, b: 3 });
  });
});

describe('standings', () => {
  it('adds points across events and counts medals', () => {
    const rows = athleticsStandings([
      { unitId: 'X', place: 1, points: 5 }, { unitId: 'Y', place: 2, points: 3 },
      { unitId: 'Y', place: 1, points: 5 }, { unitId: 'X', place: 3, points: 1 },
    ]);
    expect(rows.map((r) => [r.unitId, r.points, r.golds, r.silvers, r.bronzes, r.rank])).toEqual([
      ['Y', 8, 1, 1, 0, 1], ['X', 6, 1, 0, 1, 2],
    ]);
  });

  it('level on points: most golds, then silvers, then bronzes', () => {
    const rows = athleticsStandings([
      { unitId: 'X', place: 2, points: 3 }, { unitId: 'X', place: 2, points: 3 },
      { unitId: 'Y', place: 1, points: 5 }, { unitId: 'Y', place: 3, points: 1 },
    ]);
    expect(rows.map((r) => r.unitId)).toEqual(['Y', 'X']);
  });

  it('still level: they share the rank', () => {
    const rows = athleticsStandings([{ unitId: 'X', place: 1, points: 5 }, { unitId: 'Y', place: 1, points: 5 }]);
    expect(rows.map((r) => [r.rank, r.tied])).toEqual([[1, true], [1, true]]);
  });

  it('a shared 1st is a gold for both', () => {
    const rows = athleticsStandings([{ unitId: 'X', place: 1, points: 4 }, { unitId: 'Y', place: 1, points: 4 }]);
    expect(rows.every((r) => r.golds === 1)).toBe(true);
  });
});
