import type { GroupStage, KnockoutStage, StageNode } from '@semp/shared';
import { describe, expect, it } from 'vitest';
import { assignStageSequence, findStageBySequence, poolNamesOf } from './stage-tree.js';

const knockout = (overrides: Partial<KnockoutStage> = {}): KnockoutStage => ({
  type: 'knockout', eliminationType: 'single', seeding: 'auto', ...overrides,
});

describe('assignStageSequence', () => {
  it('a single knockout stage gets sequence 1 and no other stages', () => {
    const tree = assignStageSequence(knockout());
    expect(tree.stages).toHaveLength(1);
    expect(tree.stages[0]).toMatchObject({ sequence: 1, parentSequence: null, producingBranch: null });
  });

  it('a group with one branch -> [1: group, 2: knockout], child parentSequence is 1', () => {
    const root: GroupStage = {
      type: 'group', numGroups: 2, tiebreakers: ['points', 'wins', 'lost'],
      branches: [{ id: 'b1', rankFrom: 1, rankTo: 2, childStage: knockout() }],
    };
    const tree = assignStageSequence(root);
    expect(tree.stages.map((s) => s.sequence)).toEqual([1, 2]);
    expect(tree.stages[1].parentSequence).toBe(1);
    expect(tree.stages[1].producingBranch?.id).toBe('b1');
  });

  it('a group with two branches -> [1: group, 2: cup, 3: plate], both parented at 1, distinct branchPath (BFS order)', () => {
    const root: GroupStage = {
      type: 'group', numGroups: 2, tiebreakers: ['points', 'wins', 'lost'],
      branches: [
        { id: 'cup', label: 'Cup', rankFrom: 1, rankTo: 1, childStage: knockout() },
        { id: 'plate', label: 'Plate', rankFrom: 2, rankTo: 2, childStage: knockout() },
      ],
    };
    const tree = assignStageSequence(root);
    expect(tree.stages.map((s) => s.sequence)).toEqual([1, 2, 3]);
    expect(tree.stages[1].parentSequence).toBe(1);
    expect(tree.stages[2].parentSequence).toBe(1);
    expect(tree.stages[1].branchPath).toEqual(['cup']);
    expect(tree.stages[2].branchPath).toEqual(['plate']);
  });

  it('group -> group -> knockout chain -> sequences [1,2,3] in depth order', () => {
    const inner: GroupStage = {
      type: 'group', numGroups: 1, tiebreakers: ['points', 'wins', 'lost'],
      branches: [{ id: 'b2', rankFrom: 1, rankTo: 4, childStage: knockout() }],
    };
    const root: GroupStage = {
      type: 'group', numGroups: 2, tiebreakers: ['points', 'wins', 'lost'],
      branches: [{ id: 'b1', rankFrom: 1, rankTo: 2, childStage: inner }],
    };
    const tree = assignStageSequence(root);
    expect(tree.stages.map((s) => s.sequence)).toEqual([1, 2, 3]);
    expect(tree.stages[1].node.type).toBe('group');
    expect(tree.stages[2].parentSequence).toBe(2);
  });

  it('findStageBySequence returns undefined for an out-of-range sequence', () => {
    const tree = assignStageSequence(knockout());
    expect(findStageBySequence(tree, 99)).toBeUndefined();
  });
});

describe('poolNamesOf', () => {
  const pools = (numGroups: number, branches: GroupStage['branches'] = []): GroupStage => ({ type: 'group', numGroups, tiebreakers: ['points'], branches });
  const ko: KnockoutStage = { type: 'knockout', eliminationType: 'single', seeding: 'auto', pools: [{ entrants: [{ token: 'a', entryRound: 1 }, { token: 'b', entryRound: 1 }] }, { entrants: [{ token: 'c', entryRound: 1 }, { token: 'd', entryRound: 1 }] }] };
  const config = (root: StageNode) => ({ root });

  it('first stage keeps Pool A; a later one takes its branch name', () => {
    const name = poolNamesOf(config({ ...ko, branches: [{ id: 'l', label: 'League', rankFrom: 1, rankTo: 1, childStage: pools(1) }] }));
    expect([name(1, 1), name(2, 1)]).toEqual(['Pool A', 'League']);
  });

  it('a split later stage is "<name> A/B"; a blank name falls back to League', () => {
    const name = poolNamesOf(config(pools(4, [
      { id: 's', label: 'Super league', rankFrom: 1, rankTo: 1, childStage: pools(2) },
      { id: 'p', label: '  ', rankFrom: 2, rankTo: 2, childStage: pools(1) },
    ])));
    expect([name(1, 3), name(2, 1), name(2, 2), name(3, 1)]).toEqual(['Pool C', 'Super league A', 'Super league B', 'League']);
  });

  it('no stage tree or no pool: plain names', () => {
    expect([poolNamesOf(null)(1, 2), poolNamesOf({})(2, 1), poolNamesOf(null)(1, null)]).toEqual(['Pool B', 'Pool A', 'Table']);
  });
});
