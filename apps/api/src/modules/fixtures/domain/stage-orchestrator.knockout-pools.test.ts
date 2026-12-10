import { parsePoolWinnerLabel, POOL_FINAL_ROUND, type GroupStage, type KnockoutStage, type PoolEntrant } from '@semp/shared';
import { describe, expect, it, vi } from 'vitest';
import { advanceInBracket } from '../bracket.js';
import type { TeamRef } from './generators/types.js';
import { generateAllStages } from './stage-orchestrator.js';
import { assignStageSequence, placingStageSequences } from './stage-tree.js';

const e = (token: string, entryRound = 1): PoolEntrant => ({ token, entryRound });
const league: GroupStage = { type: 'group', numGroups: 1, tiebreakers: ['points'], branches: [] };

// East Zone 2026: 57 teams, 4 knockout pools (15/14/14/14), one seed per pool at the Q.F, pool winners play a league.
function eastZone(): { root: KnockoutStage; teams: TeamRef[] } {
  let n = 0;
  const next = () => `t${++n}`;
  const pool = (size: number, byes: number[]) => {
    const seed = next();
    const rest = Array.from({ length: size - 1 }, (_, i) => e(next(), byes.includes(i) ? 2 : 1));
    return [...rest, e(seed, 5)];
  };
  const pools = [pool(15, [10, 13]), pool(14, [10, 11, 12]), pool(14, [10, 11, 12]), pool(14, [10, 11, 12])]
    .map((entrants, i) => ({ label: 'ABCD'[i], entrants }));
  const root: KnockoutStage = {
    type: 'knockout', eliminationType: 'single', seeding: 'auto', pools,
    roundNames: ['1st Rd', '2nd Rd', '3rd Rd', 'P.F', 'Q.F'],
    branches: [{ id: 'league', label: 'League', rankFrom: 1, rankTo: 1, childStage: league }],
  };
  return { root, teams: Array.from({ length: n }, (_, i) => ({ teamId: `t${i + 1}` })) };
}

describe('knockout pools feeding a league', () => {
  it('builds 53 pool matches and a 6-match league (M-1..M-59)', () => {
    const { root, teams } = eastZone();
    const { inserts } = generateAllStages(root, teams);
    const pools = inserts.filter((f) => f.stage_sequence === 1);
    const leagueFx = inserts.filter((f) => f.stage_sequence === 2);
    expect(pools).toHaveLength(53);
    expect(leagueFx).toHaveLength(6);
    expect(new Set(leagueFx.flatMap((f) => [f.home_slot_label, f.away_slot_label]))).toEqual(new Set(['A1', 'B1', 'C1', 'D1']));
    expect(leagueFx.map((f) => f.round)).toEqual(Array.from({ length: 6 }, (_, i) => `League - Match ${i + 1}`));
    expect(pools.filter((f) => f.pool_number === 1).map((f) => f.round))
      .toEqual([...Array(6).fill('1st Rd'), ...Array(4).fill('2nd Rd'), '3rd Rd', '3rd Rd', 'P.F', 'Q.F']);
  });

  it('positions run round by round across pools, like the printed M-1..M-53', () => {
    const { root, teams } = eastZone();
    const pools = generateAllStages(root, teams).inserts.filter((f) => f.stage_sequence === 1);
    const at = (pos: number) => pools.find((f) => f.bracket_position === pos)!;
    expect([at(0), at(5)].map((f) => [f.pool_number, f.round])).toEqual([[1, '1st Rd'], [1, '1st Rd']]);
    expect([at(6).pool_number, at(20).pool_number]).toEqual([2, 4]); // M-7 opens pool B, M-21 closes 1st Rd
    expect([at(21).pool_number, at(21).round]).toEqual([1, '2nd Rd']); // M-22
    expect(pools.filter((f) => f.round === 'Q.F').map((f) => f.bracket_position)).toEqual([49, 50, 51, 52]); // M-50..M-53
  });

  it('positions are unique and every W: label points at an earlier match in the same pool', () => {
    const { root, teams } = eastZone();
    const pools = generateAllStages(root, teams).inserts.filter((f) => f.stage_sequence === 1);
    const byPos = new Map(pools.map((f) => [f.bracket_position!, f]));
    expect(byPos.size).toBe(53);
    for (const f of pools) {
      for (const label of [f.home_slot_label, f.away_slot_label]) {
        const src = parsePoolWinnerLabel(label);
        if (src == null) continue;
        expect(src).toBeLessThan(f.bracket_position!);
        expect(byPos.get(src)!.pool_number).toBe(f.pool_number);
      }
      // Every side is a real team or a winner label, never empty.
      expect(f.home_team_id ?? f.home_slot_label).toBeTruthy();
      expect(f.away_team_id ?? f.away_slot_label).toBeTruthy();
    }
    // Each pool's seed (t1, t16, t30, t44) only plays its Q.F, against the P.F winner.
    const qf = pools.filter((f) => f.round === 'Q.F');
    expect(qf.map((f) => f.away_team_id)).toEqual(['t1', 't16', 't30', 't44']);
    expect(qf.every((f) => byPos.get(parsePoolWinnerLabel(f.home_slot_label)!)!.round === 'P.F')).toBe(true);
  });

  it('default names never say Final when pools feed on', () => {
    const { root, teams } = eastZone();
    const rounds = new Set(generateAllStages({ ...root, roundNames: undefined }, teams).inserts.filter((f) => f.stage_sequence === 1).map((f) => f.round));
    expect(rounds).toEqual(new Set(['Round 1', 'Round 2', 'Round 3', 'Round 4', POOL_FINAL_ROUND]));
  });

  it('rejects pools that miss an entered team or list one that is not entered', () => {
    const { root, teams } = eastZone();
    expect(() => generateAllStages(root, teams.slice(1))).toThrow(/1 not entered/);
    expect(() => generateAllStages(root, [...teams, { teamId: 'extra' }])).toThrow(/1 missing/);
  });

  it('only the league decides placings: the pool stage crowns no one', () => {
    const tree = assignStageSequence(eastZone().root);
    expect(placingStageSequences(tree)).toEqual(new Set([2]));
  });

  it('a lone pool with no next stage keeps Final and stays the placing stage', () => {
    const root: KnockoutStage = {
      type: 'knockout', eliminationType: 'single', seeding: 'auto',
      pools: [{ entrants: [e('a'), e('b'), e('c'), e('d'), e('e', 2), e('f', 2)] }],
    };
    const { inserts, tree } = generateAllStages(root, ['a', 'b', 'c', 'd', 'e', 'f'].map((teamId) => ({ teamId })));
    expect(inserts.map((f) => f.round)).toEqual(['Round 1', 'Round 1', 'SF', 'SF', 'Final']) // round 1 has 2 matches but 6 teams are left;
    expect(placingStageSequences(tree)).toEqual(new Set([1]));
  });

  it('pool winners can go into 2 round-robin pools whose winners play a final', () => {
    const { root, teams } = eastZone();
    root.branches = [{
      id: 'groups', label: 'Super league', rankFrom: 1, rankTo: 1,
      childStage: {
        type: 'group', numGroups: 2, tiebreakers: ['points'],
        branches: [{ id: 'final', label: 'Final', rankFrom: 1, rankTo: 1, childStage: { type: 'knockout', eliminationType: 'single', seeding: 'auto' } }],
      },
    }];
    const { inserts, tree } = generateAllStages(root, teams);
    const stage = (s: number) => inserts.filter((f) => f.stage_sequence === s);
    expect(stage(1)).toHaveLength(53);
    expect(stage(2)).toHaveLength(2); // 4 winners, 2 pools of 2: one match each
    expect(new Set(stage(2).flatMap((f) => [f.home_slot_label, f.away_slot_label]))).toEqual(new Set(['A1', 'B1', 'C1', 'D1']));
    expect(stage(2).map((f) => f.round).sort()).toEqual(['Super league A - Match 1', 'Super league B - Match 1']);
    // Snake split, as the wizard lists it: A + D in the first pool, B + C in the second.
    const pair = (n: number) => stage(2).filter((f) => f.pool_number === n).flatMap((f) => [f.home_slot_label, f.away_slot_label]).sort();
    expect([pair(1), pair(2)]).toEqual([['A1', 'D1'], ['B1', 'C1']]);
    expect(stage(3)).toHaveLength(1);
    expect(stage(3)[0]).toMatchObject({ round: 'Final', home_team_id: null, away_team_id: null });
    expect(placingStageSequences(tree)).toEqual(new Set([2, 3])); // as in Groups + Knockout; the KO pools crown no one
  });

  it('knockout pools in a later stage take qualifier labels as entrants', () => {
    const root: GroupStage = {
      type: 'group', numGroups: 2, tiebreakers: ['points'],
      branches: [{
        id: 'ko', rankFrom: 1, rankTo: 2,
        childStage: { type: 'knockout', eliminationType: 'single', seeding: 'auto', pools: [{ entrants: [e('A1'), e('B2'), e('B1'), e('A2')] }] },
      }],
    };
    const stage2 = generateAllStages(root, Array.from({ length: 8 }, (_, i) => ({ teamId: `t${i}` }))).inserts.filter((f) => f.stage_sequence === 2);
    expect(stage2).toHaveLength(3);
    expect(stage2[0]).toMatchObject({ home_team_id: null, home_slot_label: 'A1', away_slot_label: 'B2' });
    expect(stage2[2]).toMatchObject({ home_slot_label: 'W:0', away_slot_label: 'W:1', round: 'Final' });
  });
});

describe('advanceInBracket with knockout pools', () => {
  const fakeDb = (rows: Array<Record<string, unknown>>) => {
    const update = vi.fn(async () => ({}));
    const db = { fixtures: { findMany: vi.fn(async () => rows), update } };
    return { db: db as never, update };
  };

  it('follows the W: label, not the bracket arithmetic', async () => {
    // 3 siblings would make the arithmetic send position 0 into position 2; the label says 1.
    const { db, update } = fakeDb([
      { id: 'm0', bracket_position: 0, status: 'completed', pool_number: 1, home_slot_label: null, away_slot_label: null },
      { id: 'm1', bracket_position: 1, status: 'scheduled', pool_number: 1, home_slot_label: 'W:0', away_slot_label: null },
      { id: 'm2', bracket_position: 2, status: 'scheduled', pool_number: 2, home_slot_label: null, away_slot_label: null },
    ]);
    await advanceInBracket(db, 'draw', 0, 'team-x', 1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { home_team_id: 'team-x' } });
  });

  it('never rewrites a match already played', async () => {
    const { db, update } = fakeDb([
      { id: 'm0', bracket_position: 0, status: 'completed', pool_number: 1, home_slot_label: null, away_slot_label: null },
      { id: 'm1', bracket_position: 1, status: 'completed', pool_number: 1, home_slot_label: 'W:0', away_slot_label: null },
    ]);
    await advanceInBracket(db, 'draw', 0, 'team-x', 1);
    expect(update).not.toHaveBeenCalled();
  });

  it('only fills an empty side of an unstarted match; swaps are left to the stage resolver', async () => {
    const { db, update } = fakeDb([
      { id: 'm0', bracket_position: 0, status: 'completed', pool_number: 1, home_slot_label: null, away_slot_label: null },
      { id: 'filled', bracket_position: 1, status: 'scheduled', pool_number: 1, home_slot_label: 'W:0', away_slot_label: null, home_team_id: 'old' },
      { id: 'live', bracket_position: 2, status: 'live', pool_number: 1, home_slot_label: null, away_slot_label: 'W:0' },
    ]);
    await advanceInBracket(db, 'draw', 0, 'team-x', 1);
    expect(update).not.toHaveBeenCalled();
  });

  it('a plain bracket still uses the arithmetic', async () => {
    const { db, update } = fakeDb([
      { id: 'sf1', bracket_position: 0, status: 'completed', pool_number: null, home_slot_label: null, away_slot_label: null },
      { id: 'sf2', bracket_position: 1, status: 'scheduled', pool_number: null, home_slot_label: null, away_slot_label: null },
      { id: 'final', bracket_position: 2, status: 'scheduled', pool_number: null, home_slot_label: null, away_slot_label: null },
    ]);
    await advanceInBracket(db, 'draw', 1, 'team-y', 1);
    expect(update).toHaveBeenCalledWith({ where: { id: 'final' }, data: { away_team_id: 'team-y' } });
  });
});
