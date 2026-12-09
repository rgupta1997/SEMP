import { describe, expect, it } from 'vitest';
import { POOL_FINAL_ROUND, markLastEntries, parsePoolWinnerLabel, planDraftPool, planKnockoutPool, poolRoundNames, poolWinnerLabel, resolveLastEntries, suggestByes, type PoolEntrant } from './knockout-pools.js';
import { stageConfigSchema } from './stage-config.js';

const e = (token: string, entryRound = 1): PoolEntrant => ({ token, entryRound });

// East Zone 2026 Pool A: 14 teams in bracket order, two with a 1st-round bye, last year's winner waits for the Q.F.
const poolA = [
  ...['t2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11'].map((t) => e(t)),
  e('t12', 2), e('t13'), e('t14'), e('t15', 2), e('t1', 5),
];

describe('planKnockoutPool', () => {
  it('builds the PDF pool A shape: 6, 4, 2, 1, 1 matches', () => {
    const plan = planKnockoutPool(poolA);
    expect(plan.issues).toEqual([]);
    expect(plan.rounds.map((r) => r.length)).toEqual([6, 4, 2, 1, 1]);
    // A bye team meets the winner beside it; the seed meets the pool's P.F winner.
    expect(plan.rounds[1][2]).toEqual({ home: { winnerOf: { round: 0, match: 4 } }, away: { entrant: 't12' } });
    expect(plan.rounds[1][3]).toEqual({ home: { winnerOf: { round: 0, match: 5 } }, away: { entrant: 't15' } });
    expect(plan.rounds[4][0]).toEqual({ home: { winnerOf: { round: 3, match: 0 } }, away: { entrant: 't1' } });
  });

  it('a plain power-of-two pool is an ordinary bracket', () => {
    const plan = planKnockoutPool(['a', 'b', 'c', 'd'].map((t) => e(t)));
    expect(plan.rounds.map((r) => r.length)).toEqual([2, 1]);
    expect(plan.rounds[1][0]).toEqual({ home: { winnerOf: { round: 0, match: 0 } }, away: { winnerOf: { round: 0, match: 1 } } });
  });

  it('reports an odd round instead of guessing a bye', () => {
    const plan = planKnockoutPool(['a', 'b', 'c'].map((t) => e(t)));
    expect(plan.issues).toEqual(['Round 1 has 3 teams; it needs an even number']);
  });

  it('names a team set to join after the pool would end', () => {
    const plan = planKnockoutPool([...['a', 'b', 'c', 'd'].map((t) => e(t)), e('seed', 8)]);
    expect(plan.issues).toEqual(['Only one team is left in Round 3, but seed (Round 8) joins later. Set it to Round 3 or "Joins the last match"']);
  });

  it('reports a round left empty by a too-late entry', () => {
    const plan = planKnockoutPool([e('a', 3), e('b', 3)]);
    expect(plan.issues).toContain('A round has no matches: move a late entry earlier');
  });

  it('rejects duplicates and bad entry rounds', () => {
    expect(planKnockoutPool([e('a'), e('a')]).issues).toContain('A team is listed twice (a)');
    expect(planKnockoutPool([e('a', 0), e('b')]).issues).toContain('Entry round must be 1 or later (a)');
  });
});

describe('poolRoundNames', () => {
  it('feeding pools number their rounds and end on the pool final, never Final', () => {
    expect(poolRoundNames(3, [2, 1, 1], { feedsOn: true })).toEqual(['Round 1', 'Round 2', POOL_FINAL_ROUND]);
  });
  it('a lone bracket keeps Final / SF names where the size fits', () => {
    expect(poolRoundNames(3, [3, 2, 1], { feedsOn: false })).toEqual(['Round 1', 'SF', 'Final']);
    expect(poolRoundNames(4, [4, 2, 2, 1], { feedsOn: false })).toEqual(['Round 1', 'Round 2', 'SF', 'Final']);
  });
  it('custom names win', () => {
    expect(poolRoundNames(2, [2, 1], { feedsOn: true, custom: ['1st Rd', ''] })).toEqual(['1st Rd', POOL_FINAL_ROUND]);
  });
});

describe('pool winner labels', () => {
  it('round-trip', () => {
    expect(parsePoolWinnerLabel(poolWinnerLabel(0))).toBe(0);
    expect(parsePoolWinnerLabel(poolWinnerLabel(46))).toBe(46);
    expect(parsePoolWinnerLabel('A1')).toBeNull();
    expect(parsePoolWinnerLabel('W:x')).toBeNull();
  });
});

describe('stageConfigSchema with knockout pools', () => {
  const league = { type: 'group', numGroups: 1, tiebreakers: ['points'], branches: [] };
  const pools = (entrants: PoolEntrant[][]) => entrants.map((list, i) => ({ label: 'ABCD'[i], entrants: list }));

  it('accepts pools feeding a final league', () => {
    const r = stageConfigSchema.safeParse({
      root: { type: 'knockout', pools: pools([[e('a'), e('b')], [e('c'), e('d')]]), branches: [{ id: 'league', rankFrom: 1, rankTo: 1, childStage: league }] },
    });
    expect(r.success).toBe(true);
  });

  it('flags an unplayable pool, Final as a pool round name and a rank-3 branch', () => {
    const r = stageConfigSchema.safeParse({
      root: {
        type: 'knockout', pools: pools([[e('a'), e('b'), e('c')], [e('d'), e('e')]]), roundNames: ['Final'],
        branches: [{ id: 'x', rankFrom: 1, rankTo: 3, childStage: league }],
      },
    });
    expect(r.success).toBe(false);
    const messages = r.success ? [] : r.error.issues.map((i) => i.message);
    expect(messages).toContain('Pool A: Round 1 has 3 teams; it needs an even number');
    expect(messages.some((m) => m.includes('"Final" is kept'))).toBe(true);
    expect(messages.some((m) => m.includes('winner (1) and runner-up (2)'))).toBe(true);
  });

  it('a plain knockout still cannot branch', () => {
    const r = stageConfigSchema.safeParse({ root: { type: 'knockout', branches: [{ id: 'x', rankFrom: 1, rankTo: 1, childStage: league }] } });
    expect(r.success).toBe(false);
  });
});

describe('last-match entries and suggested byes', () => {
  const teams = (n: number) => Array.from({ length: n }, (_, i) => ({ token: `t${i + 1}`, entryRound: 1 as number | 'last' }));
  const roundSizes = (d: Parameters<typeof resolveLastEntries>[0]) => planDraftPool(d).rounds.map((r) => r.length);

  it('"last match" resolves to one round after the rest of the pool is decided', () => {
    const pool = [...teams(4), { token: 'seed', entryRound: 'last' as const }];
    expect(resolveLastEntries(pool).at(-1)).toEqual({ token: 'seed', entryRound: 3 });
    expect(markLastEntries(resolveLastEntries(pool)).at(-1)).toEqual({ token: 'seed', entryRound: 'last' });
  });

  it('suggests the PDF shape for pool A: 14 teams + a seed -> 2 byes, 6/4/2/1/1', () => {
    const draft = suggestByes([...teams(14), { token: 'seed', entryRound: 'last' }])!;
    expect(draft.filter((e) => e.entryRound === 2).map((e) => e.token)).toEqual(['t11', 't14']);
    expect(roundSizes(draft)).toEqual([6, 4, 2, 1, 1]);
  });

  it('13 teams + a seed -> 3 byes, each meeting a round-1 winner', () => {
    const draft = suggestByes([...teams(13), { token: 'seed', entryRound: 'last' }])!;
    expect(draft.filter((e) => e.entryRound === 2)).toHaveLength(3);
    const plan = planKnockoutPool(resolveLastEntries(draft));
    expect(plan.rounds.map((r) => r.length)).toEqual([5, 4, 2, 1, 1]);
    expect(plan.rounds[1].every((m) => 'winnerOf' in m.home || 'winnerOf' in m.away)).toBe(true);
  });

  it('a "last match" seed never stands in for a bye', () => {
    expect(planDraftPool([...teams(14), { token: 'seed', entryRound: 'last' }]).issues).toEqual(['Round 2 has 7 teams; it needs an even number']);
  });

  it('a clean power of two needs no byes, and old byes are cleared', () => {
    const draft = suggestByes(teams(8).map((t, i) => (i === 3 ? { ...t, entryRound: 2 } : t)))!;
    expect(draft.every((e) => e.entryRound === 1)).toBe(true);
  });
});
