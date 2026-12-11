import { describe, expect, it } from 'vitest';
import { fillPools, fromStageNode, pinsFromAllocation } from './StageConfigWizard';

// What generate-all saved on the draw (format_config.root): pools feeding a cup and a plate.
const SAVED = {
  type: 'group', numGroups: 3, doubleRound: true,
  tiebreakers: ['points', 'goal_difference', 'head_to_head'],
  points: { win: 3, draw: 1, loss: 0 },
  branches: [
    { id: 'b1', label: 'Cup', rankFrom: 1, rankTo: 2, childStage: { type: 'knockout', eliminationType: 'single', seeding: 'manual', thirdPlaceMatch: true, manualPairs: [{ home: 'A1', away: 'B2' }] } },
    { id: 'b2', label: 'Plate', rankFrom: 3, rankTo: 3, childStage: { type: 'group', numGroups: 1, doubleRound: false, tiebreakers: ['points'], branches: [] } },
  ],
};

describe('reconfiguring a staged draw starts from its saved setup', () => {
  it('reads every setting back into the form', () => {
    const draft = fromStageNode(SAVED, 'Football') as any;
    expect(draft).toMatchObject({ type: 'group', numGroups: 3, doubleRound: true, tiebreakers: SAVED.tiebreakers, points: SAVED.points });
    expect(draft.branches.map((b: any) => [b.label, b.rankFrom, b.rankTo, b.childStage.type])).toEqual([['Cup', 1, 2, 'knockout'], ['Plate', 3, 3, 'group']]);
    expect(draft.branches[0].childStage).toMatchObject({ seeding: 'manual', thirdPlaceMatch: true, manualPairs: [{ home: 'A1', away: 'B2' }] });
  });

  it('returns nothing when there is no saved setup, so the blank form stays', () => {
    expect(fromStageNode(undefined)).toBeNull();
    expect(fromStageNode({ type: 'nonsense' })).toBeNull();
  });

  it('turns saved pool pins (slot numbers) back into team -> pool', () => {
    // Snake seeding over 2 pools: slots 1,4 -> pool A; 2,3 -> pool B.
    expect(pinsFromAllocation([{ slotIndex: 1, teamId: 't1' }, { slotIndex: 2, teamId: 't2' }, { bad: true }], 2)).toEqual({ t1: 1, t2: 2 });
    expect(pinsFromAllocation(null, 2)).toEqual({});
  });
});

describe('knockout pools in the wizard', () => {
  const SAVED_POOLS = {
    type: 'knockout', eliminationType: 'single', seeding: 'auto',
    pools: [{ label: 'A', entrants: [{ token: 't1', entryRound: 1 }, { token: 't2', entryRound: 1 }, { token: 't3', entryRound: 2 }] }],
    roundNames: ['1st Rd', 'P.F'],
    branches: [{ id: 'l', label: 'League', rankFrom: 1, rankTo: 1, childStage: { type: 'group', numGroups: 1, tiebreakers: ['points'], branches: [] } }],
  };

  it('reads a saved pools setup back, next stage included', () => {
    const draft = fromStageNode(SAVED_POOLS, 'Football') as any;
    // t3 joins in the pool's last round, so it reads back as "Joins the last match".
    expect(draft.pools).toEqual([{ entrants: [{ token: 't1', entryRound: 1 }, { token: 't2', entryRound: 1 }, { token: 't3', entryRound: 'last' }] }]);
    expect(draft.roundNames).toEqual(['1st Rd', 'P.F']);
    expect(draft.branches.map((b: any) => [b.label, b.childStage.type, b.childStage.branches.length])).toEqual([['League', 'group', 0]]);
  });

  it('keeps points per round reached through a save and reload, and leaves them off when unset', async () => {
    const { toStageNode } = await import('./stageWizardModel');
    const { stageConfigSchema } = await import('@semp/shared');
    const reachPoints = { rounds: [0, 2], winner: 10 };
    const draft = fromStageNode({ ...SAVED_POOLS, reachPoints }, 'Football') as any;
    expect(draft.reachPoints).toEqual(reachPoints);
    const saved = toStageNode(draft);
    expect(saved.reachPoints).toEqual(reachPoints);
    expect(stageConfigSchema.safeParse({ root: saved }).success).toBe(true);
    expect(toStageNode(fromStageNode(SAVED_POOLS, 'Football') as any).reachPoints).toBeUndefined();
  });

  it('a plain saved knockout stays one bracket', () => {
    expect((fromStageNode({ type: 'knockout', seeding: 'auto' }) as any).pools).toBeNull();
  });

  it('fills pools in list order, bigger pools first, keeping teams already placed', () => {
    const teams = Array.from({ length: 7 }, (_, i) => ({ token: `t${i + 1}`, label: `T${i + 1}` }));
    const filled = fillPools([{ entrants: [{ token: 't7', entryRound: 3 }] }, { entrants: [] }], teams);
    expect(filled.map((p) => p.entrants.map((e) => e.token))).toEqual([['t7', 't1', 't2', 't3'], ['t4', 't5', 't6']]);
    expect(filled[0].entrants[0].entryRound).toBe(3);
  });
});
