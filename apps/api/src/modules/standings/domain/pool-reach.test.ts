import { describe, expect, it } from 'vitest';
import { POOL_REACH_DETAIL_KEY, type StandingsRule } from '@semp/shared';
import { runScheme, type EntityTally, type SchemeFixture } from './schemes.js';
import { schemeInput } from '../standings.service.js';

// Knockout pools (stage 1) feeding a one-table League (stage 2), scored by round reached.
// Pool A: A, B, C, D play round 1; S is a seed joining the pool final (round 3). Pool B: E v F.
// Bracket positions run round by round across pools: A-B 0, C-D 1, E-F 2, round 2 = 3, pool final = 4.
const config = (reachPoints: { rounds: number[]; winner: number } | null) => ({
  root: {
    type: 'knockout',
    pools: [
      { label: 'A', entrants: [{ token: 'A', entryRound: 1 }, { token: 'B', entryRound: 1 }, { token: 'C', entryRound: 1 }, { token: 'D', entryRound: 1 }, { token: 'S', entryRound: 3 }] },
      { label: 'B', entrants: [{ token: 'E', entryRound: 1 }, { token: 'F', entryRound: 1 }] },
    ],
    branches: [{ id: 'b1', label: 'League', rankFrom: 1, rankTo: 1, childStage: { type: 'group', numGroups: 1, tiebreakers: ['points'], branches: [] } }],
    ...(reachPoints ? { reachPoints } : {}),
  },
});
const REACH = { rounds: [0, 2, 4], winner: 10 };

function fx(home: string, away: string, winner: string, stage: number, position: number | null, status = 'completed'): SchemeFixture {
  return {
    status, round: stage === 1 ? 'Pool round' : 'League',
    home_team_id: home, away_team_id: away, home_entity_id: home, away_entity_id: away,
    home_score: status === 'walkover' ? null : winner === home ? 2 : 0, away_score: status === 'walkover' ? null : winner === away ? 2 : 0,
    winner_team_id: winner, stage_sequence: stage, bracket_position: position, pool_number: stage === 1 ? null : 1,
  };
}

const pools = [fx('A', 'B', 'A', 1, 0), fx('C', 'D', 'C', 1, 1), fx('E', 'F', 'E', 1, 2), fx('A', 'C', 'A', 1, 3), fx('A', 'S', 'S', 1, 4)];
const league = [fx('S', 'E', 'S', 2, null)];

const run = (rule: StandingsRule, all: SchemeFixture[], reach: typeof REACH | null = REACH, decided = true) => {
  const { fixtures, ctx } = schemeInput(config(reach), null, rule, all);
  return Object.fromEntries(runScheme(fixtures, rule, decided, ctx).map((r) => [r.entity_id, r])) as Record<string, EntityTally>;
};

describe('knockout pools scored by the round reached', () => {
  const placement: StandingsRule = { scheme: 'placement', points: { winner: 10, runner_up: 6 }, participation: 1, table_placings: true };

  it('gives the furthest round reached, so a late seed is not behind for the rounds it skipped', () => {
    const rows = run(placement, [...pools, ...league]);
    // S played once and won the pool: same pool points as E, who also won theirs.
    expect(rows.S.detail[POOL_REACH_DETAIL_KEY]).toBe(10);
    expect(rows.E.detail[POOL_REACH_DETAIL_KEY]).toBe(10);
    // A won two matches but lost the pool final: reached round 3 only.
    expect(rows.A.points).toBe(4);
    expect(rows.C.points).toBe(2);
  });

  it('adds the last stage placing on top, so totals follow the finishing order', () => {
    const rows = run(placement, [...pools, ...league]);
    expect(rows.S.points).toBe(20); // pool winner 10 + League 1st 10
    expect(rows.E.points).toBe(16); // pool winner 10 + League 2nd 6
  });

  it('reach points replace participation, which still goes to teams with nothing else', () => {
    const rows = run(placement, [...pools, ...league]);
    expect(rows.C.detail.participation).toBeUndefined();
    expect(rows.B.points).toBe(1);
    expect(rows.B.detail.participation).toBe(1);
  });

  it('a seed that gives a walkover earns nothing for the rounds it skipped', () => {
    const rows = run(placement, [...pools.slice(0, 4), fx('A', 'S', 'A', 1, 4, 'walkover')]);
    expect(rows.S.points).toBe(0);
    expect(rows.A.detail[POOL_REACH_DETAIL_KEY]).toBe(10);
  });

  it('off by default: no reach points without the stage setting', () => {
    const rows = run(placement, [...pools, ...league], null);
    expect(rows.A.detail[POOL_REACH_DETAIL_KEY]).toBeUndefined();
    expect(rows.S.points).toBe(10);
  });

  it('with match points, the pool stage swaps its match points for reach points', () => {
    const rule: StandingsRule = { scheme: 'league_points', win: 3, draw: 1, loss: 0, participation: 0, tiebreakers: ['points'] };
    const rows = run(rule, [...pools, ...league]);
    expect(rows.A.points).toBe(4); // not 2 wins x 3
    expect(rows.S.points).toBe(13); // pool winner 10 + League win 3
    expect(rows.A.won).toBe(2); // the record is unchanged
  });
});

describe('medals go to the last stage', () => {
  const medal: StandingsRule = { scheme: 'medal', gold: 5, silver: 3, bronze: 1, participation: 0 };

  it('gold to the League winner, not the team with the most wins overall', () => {
    // A wins 3 pool matches but is not in the League; S wins the League with 2 wins.
    const rows = run(medal, [...pools.slice(0, 4), fx('A', 'S', 'S', 1, 4), fx('S', 'E', 'S', 2, null)], null);
    expect(rows.S.detail.gold).toBe(1);
    expect(rows.E.detail.silver).toBe(1);
    expect(rows.A.detail.gold).toBeUndefined();
  });

  it('no 3rd-place match: both semi-final losers take bronze', () => {
    const ko = (h: string, a: string, w: string, round: string): SchemeFixture => ({ ...fx(h, a, w, 1, null), round, stage_sequence: null });
    const rows = Object.fromEntries(runScheme([ko('A', 'B', 'A', 'SF'), ko('C', 'D', 'C', 'SF'), ko('A', 'C', 'A', 'Final')], medal).map((r) => [r.entity_id, r]));
    expect(rows.A.detail.gold).toBe(1);
    expect(rows.C.detail.silver).toBe(1);
    expect(rows.B.detail.bronze).toBe(1);
    expect(rows.D.detail.bronze).toBe(1);
  });
});
