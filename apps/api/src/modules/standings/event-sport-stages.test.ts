import { describe, expect, it } from 'vitest';
import { POOL_FINAL_ROUND } from '@semp/shared';
import { laterLeaguesOf, poolRoundLabel, poolStagesOf } from './event-sport-stats.service.js';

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
