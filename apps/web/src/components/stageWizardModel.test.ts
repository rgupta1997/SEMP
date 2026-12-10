import { describe, expect, it } from 'vitest';
import {
  PRESETS, autoPlaceTree, bracketRounds, describeQualifiers, listStages, newBranch, newGroup, newKnockout, newKnockoutPools, nodeAt, presetTree, setNodeAt,
  stageMatchCount, suggestPoolCount, toStageNode, validateNode, type GroupDraft, type PooledDraft, type TokenEntrant,
} from './stageWizardModel';

const teams = (n: number): TokenEntrant[] => Array.from({ length: n }, (_, i) => ({ token: `t${i + 1}`, label: `Team ${i + 1}` }));

describe('presets: every ready-made format is valid as picked', () => {
  for (const n of [8, 16, 57]) {
    for (const p of PRESETS) {
      it(`${p.key} with ${n} teams`, () => {
        // As Generate builds it: teams nobody placed go in pool order.
        const tree = autoPlaceTree(presetTree(p.key, teams(n)), teams(n));
        expect(validateNode(tree, teams(n), 'Draw')).toBeNull();
        expect(() => toStageNode(tree)).not.toThrow();
      });
    }
  }
  it('knockout pools then a league: pools start empty and fill in order only on Generate', () => {
    const tree = presetTree('kopools-league', teams(57)) as PooledDraft;
    expect(tree.pools).toHaveLength(4);
    expect(tree.pools.every((p) => p.entrants.length === 0)).toBe(true);
    expect(tree.branches[0]).toMatchObject({ rankFrom: 1, rankTo: 1, childStage: { type: 'group', numGroups: 1 } });
    const planned = autoPlaceTree(tree, teams(57)) as PooledDraft;
    expect(planned.pools.map((p) => p.entrants.length)).toEqual([15, 14, 14, 14]);
    expect(planned.pools[0].entrants[0].token).toBe('t1');
  });
  it('a pool the organiser built is left exactly as it is', () => {
    const tree = presetTree('kopools-league', teams(8)) as PooledDraft;
    const mine = { entrants: [{ token: 't8', entryRound: 1 }, { token: 't7', entryRound: 1 }, { token: 't6', entryRound: 1 }, { token: 't5', entryRound: 1 }] };
    const planned = autoPlaceTree({ ...tree, pools: [mine, { entrants: [] }] }, teams(8)) as PooledDraft;
    expect(planned.pools[0]).toBe(mine);
    expect(planned.pools[1].entrants.map((e) => e.token)).toEqual(['t1', 't2', 't3', 't4']);
  });
  it('Cup and Plate take different places', () => {
    const tree = presetTree('pools-cup-plate', teams(16)) as GroupDraft;
    expect(tree.branches.map((b) => [b.label, b.rankFrom, b.rankTo])).toEqual([['Cup', 1, 2], ['Plate', 3, 4]]);
  });
});

describe('listStages: one step per stage, in play order', () => {
  it('names each stage and gives it the teams it receives', () => {
    const tree = presetTree('pools-cup-plate', teams(16));
    const stages = listStages(tree, teams(16));
    expect(stages.map((s) => [s.name, s.entrants.length])).toEqual([['Pools', 16], ['Cup', 8], ['Plate', 8]]);
    expect(stages[1].from).toMatchObject({ name: 'Pools', stageIndex: 0, branchIndex: 0, who: 'Top 2 of each pool' });
    expect(stages[2].entrants[0].label).toBe('3rd in Pool A');
  });
  it('a stage two levels down comes after its parent', () => {
    const league = { ...newGroup(null, 2), branches: [newBranch('Final', 1, 1)] };
    const tree = { ...newGroup(null, 4), branches: [newBranch('Super league', 1, 2, league)] };
    const stages = listStages(tree, teams(16));
    expect(stages.map((s) => s.name)).toEqual(['Pools', 'Super league', 'Final']);
    expect(stages[2].entrants.map((e) => e.label)).toEqual(['1st in Super league A', '1st in Super league B']);
  });
});

describe('setNodeAt / nodeAt', () => {
  it('replaces one stage and leaves the rest', () => {
    const tree = presetTree('pools-cup-plate', teams(16)) as GroupDraft;
    const next = setNodeAt(tree, [1], { ...newKnockout(), thirdPlaceMatch: true }) as GroupDraft;
    expect(nodeAt(next, [1])).toMatchObject({ thirdPlaceMatch: true });
    expect(next.branches[0]).toBe(tree.branches[0]);
    expect(tree.branches[1].childStage).toMatchObject({ thirdPlaceMatch: false });
  });
});

describe('describeQualifiers', () => {
  const pools = newGroup(null, 4);
  it('reads like a person would say it', () => {
    expect(describeQualifiers({ rankFrom: 1, rankTo: 2 }, pools)).toBe('Top 2 of each pool');
    expect(describeQualifiers({ rankFrom: 1, rankTo: 1 }, pools)).toBe('Pool winners');
    expect(describeQualifiers({ rankFrom: 3, rankTo: 4 }, pools)).toBe('3rd to 4th place of each pool');
    expect(describeQualifiers({ rankFrom: 1, rankTo: 2 }, newGroup(null, 1))).toBe('Top 2');
    expect(describeQualifiers({ rankFrom: 1, rankTo: 2 }, newKnockoutPools(4))).toBe('Pool winners and runners-up');
  });
});

describe('counts and rounds', () => {
  it('matches per stage', () => {
    expect(stageMatchCount(newGroup(null, 2), 8)).toBe(12);
    expect(stageMatchCount({ ...newGroup(null, 1), doubleRound: true }, 4)).toBe(12);
    expect(stageMatchCount(newKnockout(), 8)).toBe(7);
    expect(stageMatchCount({ ...newKnockout(), thirdPlaceMatch: true }, 8)).toBe(8);
    expect(stageMatchCount({ ...newKnockout(), thirdPlaceMatch: true }, 2)).toBe(1);
  });
  it('bracket round names', () => {
    expect(bracketRounds(2)).toEqual(['Final']);
    expect(bracketRounds(6)).toEqual(['Quarter-finals', 'Semi-finals', 'Final']);
    expect(bracketRounds(16)).toEqual(['Round of 16', 'Quarter-finals', 'Semi-finals', 'Final']);
  });
  it('suggested pool count keeps pools of a playable size', () => {
    expect(suggestPoolCount(57)).toBe(8);
    expect(suggestPoolCount(16)).toBe(4);
    expect(suggestPoolCount(8)).toBe(2);
    expect(suggestPoolCount(4)).toBe(1);
  });
});

describe('validateNode deep=false checks one stage only', () => {
  it('a broken later stage does not fail its parent', () => {
    const tree = { ...newGroup(null, 2), branches: [newBranch('Final', 1, 1, newGroup(null, 2))] };
    expect(validateNode(tree, teams(8), 'Pools', false)).toBeNull();
    expect(validateNode(tree, teams(8), 'Pools')).toMatch(/Final: needs at least 4 teams/);
  });
});
