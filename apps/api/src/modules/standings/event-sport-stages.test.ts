import { describe, expect, it } from 'vitest';
import { POOL_FINAL_ROUND } from '@semp/shared';
import { laterLeaguesOf, poolRoundLabel, poolStagesOf, rankDeep, splitBySide } from './event-sport-stats.service.js';

const pools = { type: 'knockout', eliminationType: 'single', seeding: 'auto', pools: [{ entrants: [{ token: 'A', entryRound: 1 }, { token: 'B', entryRound: 1 }] }] };

describe('knockout pool stages', () => {
  it('finds the pool stage and nothing else', () => {
    expect([...poolStagesOf({ root: pools }).keys()]).toEqual([1]);
    expect(poolStagesOf({ root: { type: 'knockout', eliminationType: 'single', seeding: 'auto' } }).size).toBe(0);
    expect(poolStagesOf({}).size).toBe(0);
  });
  it('labels pool rounds apart from the main knockout', () => {
    expect(poolRoundLabel('Round 1')).toBe('Pool Round 1');
    expect(poolRoundLabel('Quarter-final')).toBe('Pool Quarter-final');
    expect(poolRoundLabel(POOL_FINAL_ROUND)).toBe(POOL_FINAL_ROUND);
  });
  it('names a league reached through a branch, not the first stage', () => {
    const later = { type: 'group', numGroups: 1, tiebreakers: ['points'], branches: [] };
    const root = { ...pools, branches: [{ id: 'b', label: 'Super league', rankFrom: 1, rankTo: 1, childStage: later }] };
    expect([...laterLeaguesOf({ root }).entries()]).toEqual([[2, 'Super league']]);
    expect(laterLeaguesOf({ root: later }).size).toBe(0);
  });
});

describe('rankDeep', () => {
  const m = (id: string, outer: number, inner: number | null, at = 0) => ({ id, outer, inner, at });
  const keys = { outer: (x: ReturnType<typeof m>) => x.outer, inner: (x: ReturnType<typeof m>) => x.inner, at: (x: ReturnType<typeof m>) => x.at, id: (x: ReturnType<typeof m>) => x.id };
  it('ranks on the inner score when every match kept it', () => {
    expect(rankDeep([m('a', 3, 6), m('b', 3, 9), m('c', 2, 8)], keys).map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });
  it('falls back to the outer score, inner breaking ties, then the earlier match', () => {
    expect(rankDeep([m('a', 3, 6), m('b', 3, null), m('c', 3, 9), m('d', 2, 20), m('e', 3, null, -1)], keys).map((x) => x.id)).toEqual(['c', 'a', 'e', 'b', 'd']);
  });
});

describe('splitBySide', () => {
  const line = (fx: string, rubber: string, team: string, user: string, pts: number) =>
    ({ l: { fixture_id: fx, rubber_key: rubber, team_id: team, user_id: user, name: user.toUpperCase(), team }, bag: { points_won: pts } });
  const order = (a: { value: number; name: string }, b: { value: number; name: string }) => b.value - a.value || a.name.localeCompare(b.name);
  it('credits singles to the player and doubles to the pair, once per rubber', () => {
    const r = splitBySide([
      line('f1', 'r1', 't1', 'a', 42), line('f1', 'r3', 't1', 'a', 64), line('f1', 'r3', 't1', 'b', 64),
      line('f2', 'r3', 't1', 'b', 30), line('f2', 'r3', 't1', 'a', 30), line('f2', 'r2', 't1', 'c', 10),
    ], 'points_won', () => 'in', order)!;
    expect(r.singles.map((x) => [x.name, x.value, x.matches])).toEqual([['A', 42, 1], ['C', 10, 1]]);
    expect(r.doubles.map((x) => [x.name, x.value, x.matches, x.per_match])).toEqual([['A & B', 94, 2, 47]]);
  });
  it('is null when nobody played doubles', () => {
    expect(splitBySide([line('f1', 'r1', 't1', 'a', 5)], 'points_won', () => 'out', order)).toBeNull();
  });
});
