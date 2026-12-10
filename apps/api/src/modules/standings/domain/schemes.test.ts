import { describe, expect, it } from 'vitest';
import { DEFAULT_STANDINGS_RULE, type StandingsRule } from '@semp/shared';
import { rankGroup, runScheme, rankBy, accumulate, levelOn, shareRanks, type SchemeFixture, type EntityTally } from './schemes.js';

// One team per org for brevity: team_id === org_id.
function fx(home: string, away: string, hs: number, as: number, round: string | null = null): SchemeFixture {
  const winner = hs > as ? home : as > hs ? away : null;
  return {
    status: 'completed', round,
    home_team_id: home, away_team_id: away,
    home_entity_id: home, away_entity_id: away,
    home_score: hs, away_score: as, winner_team_id: winner,
  };
}

const byId = (rows: EntityTally[]) => Object.fromEntries(rows.map((r) => [r.entity_id, r]));

// A classic 3 / 1 / 0 league, independent of whatever the built-in default is.
const league310: StandingsRule = { scheme: 'league_points', win: 3, draw: 1, loss: 0, participation: 0, tiebreakers: ['points', 'wins', 'lost'] };

describe('the built-in default', () => {
  it('is 2 / 1 / 0 per match', () => {
    expect(DEFAULT_STANDINGS_RULE).toMatchObject({ scheme: 'league_points', win: 2, draw: 1, loss: 0, participation: 0 });
  });
});

describe('league_points scheme', () => {
  const rule = league310;

  it('awards win/draw/loss points and counts P/W/D/L', () => {
    const rows = byId(runScheme([fx('A', 'B', 2, 0), fx('A', 'C', 1, 1), fx('B', 'C', 3, 1)], rule));
    expect(rows.A).toMatchObject({ played: 2, won: 1, drawn: 1, lost: 0, points: 4 });
    expect(rows.B).toMatchObject({ played: 2, won: 1, drawn: 0, lost: 1, points: 3 });
    expect(rows.C).toMatchObject({ played: 2, won: 0, drawn: 1, lost: 1, points: 1 });
  });

  it('a walkover is a win and a loss with no score', () => {
    const wo = (home: string, away: string, winner: string, round: string | null = null): SchemeFixture =>
      ({ ...fx(home, away, 0, 0, round), status: 'walkover', home_score: null, away_score: null, winner_team_id: winner });
    const rows = byId(runScheme([wo('A', 'C', 'A'), fx('B', 'A', 2, 0), fx('B', 'C', 2, 1)], rule));
    expect(rows.A).toMatchObject({ played: 2, won: 1, lost: 1, points: 3, gf: 0, ga: 2 });
    expect(rows.C).toMatchObject({ played: 2, won: 0, lost: 2, points: 0 });
    // A walkover with no winner recorded is not a result.
    expect(runScheme([{ ...wo('A', 'C', 'A'), winner_team_id: null }], rule)).toHaveLength(0);
    // A Final won by walkover still crowns the champion.
    const placement: StandingsRule = { scheme: 'placement', points: { winner: 10, runner_up: 6 }, participation: 0 };
    expect(byId(runScheme([wo('A', 'B', 'A', 'Final')], placement)).A.points).toBe(10);
  });

  it('an abandoned no-result shares the draw points whatever the score', () => {
    const rows = byId(runScheme([{ ...fx('A', 'B', 1, 0), winner_team_id: null, no_result: true }], rule));
    expect(rows.A).toMatchObject({ played: 1, drawn: 1, points: 1 });
    expect(rows.B).toMatchObject({ played: 1, drawn: 1, points: 1 });
  });

  it('honours custom point values', () => {
    const custom: StandingsRule = { scheme: 'league_points', win: 2, draw: 0, loss: 0, participation: 0, tiebreakers: ['points'] };
    const rows = byId(runScheme([fx('A', 'B', 2, 0)], custom));
    expect(rows.A.points).toBe(2);
    expect(rows.B.points).toBe(0);
  });

  it('ranks by tiebreakers (points then score_diff)', () => {
    const rows = runScheme([fx('A', 'B', 2, 0), fx('A', 'C', 1, 1), fx('B', 'C', 3, 1)], rule);
    const ranked = rankBy(rows, ['points', 'wins', 'lost', 'score_diff']);
    expect(ranked.map((r) => r.entity_id)).toEqual(['A', 'B', 'C']);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
  });
});

describe('placement scheme', () => {
  const rule: StandingsRule = { scheme: 'placement', points: { winner: 7, runner_up: 5, semi_finalist: 3, quarter_finalist: 1 }, participation: 0 };

  it('scores winner > runner-up > semi-finalists from a 4-team bracket', () => {
    // SF: A beat B, C beat D. Final: A beat C.
    const rows = byId(runScheme([
      fx('A', 'B', 2, 1, 'SF'),
      fx('C', 'D', 3, 0, 'SF'),
      fx('A', 'C', 1, 0, 'Final'),
    ], rule));
    expect(rows.A.points).toBe(7);
    expect(rows.C.points).toBe(5);
    expect(rows.B.points).toBe(3);
    expect(rows.D.points).toBe(3);
    expect(rows.A.detail).toEqual({ winner: 1 });
    expect(rows.C.detail).toEqual({ runner_up: 1 });
    // P/W/L still tallied from the knockout results.
    expect(rows.A).toMatchObject({ played: 2, won: 2, lost: 0 });
    expect(rows.C).toMatchObject({ played: 2, won: 1, lost: 1 });
  });

  it('lets a 3rd-place win outscore the semi-final loss', () => {
    const rows = byId(runScheme([
      fx('A', 'B', 2, 1, 'SF'),
      fx('C', 'D', 3, 0, 'SF'),
      fx('B', 'D', 1, 0, '3rd Place'), // B wins bronze match
      fx('A', 'C', 1, 0, 'Final'),
    ], { scheme: 'placement', points: { winner: 7, runner_up: 5, third_place: 4, fourth_place: 2, semi_finalist: 3 }, participation: 0 }));
    expect(rows.B.points).toBe(4); // third_place beats semi_finalist
    expect(rows.D.points).toBe(2); // fourth_place
  });
});

describe('medal scheme', () => {
  const rule: StandingsRule = { scheme: 'medal', gold: 5, silver: 3, bronze: 1, participation: 0 };

  it('awards gold/silver/bronze to the top three by win record', () => {
    // A 3-0, B 2-1, C 1-2, D 0-3 across a round robin.
    const rows = byId(runScheme([
      fx('A', 'B', 2, 0), fx('A', 'C', 2, 0), fx('A', 'D', 2, 0),
      fx('B', 'C', 2, 0), fx('B', 'D', 2, 0),
      fx('C', 'D', 2, 0),
    ], rule));
    expect(rows.A.points).toBe(5);
    expect(rows.B.points).toBe(3);
    expect(rows.C.points).toBe(1);
    expect(rows.D.points).toBe(0);
    expect(rows.A.detail).toEqual({ gold: 1 });
    expect(rows.D.detail).toEqual({});
  });
});

describe('participation points', () => {
  it('adds a flat point to every org that played, on top of the scheme', () => {
    const rule: StandingsRule = { scheme: 'league_points', win: 3, draw: 1, loss: 0, participation: 2, tiebreakers: ['points'] };
    const rows = byId(runScheme([fx('A', 'B', 2, 0)], rule));
    expect(rows.A.points).toBe(5); // win 3 + participation 2
    expect(rows.B.points).toBe(2); // loss 0 + participation 2
    expect(rows.A.detail.participation).toBe(1);
    expect(rows.B.detail.participation).toBe(1);
  });
});

describe('placement floors accrue progressively, round by round', () => {
  const rule: StandingsRule = { scheme: 'placement', points: { winner: 7, runner_up: 5, semi_finalist: 3, quarter_finalist: 1 }, participation: 1 };

  it('banks the semi-finalist floor as soon as a team wins through to the semis', () => {
    // Only the QFs are in: A/C/E/G reached the semis, B/D/F/H are out below them.
    const rows = byId(runScheme([
      fx('A', 'B', 2, 1, 'QF'), fx('C', 'D', 3, 0, 'QF'),
      fx('E', 'F', 1, 0, 'QF'), fx('G', 'H', 2, 0, 'QF'),
    ], rule));
    // Reached the semis → semi-finalist floor, credited immediately (no final yet).
    for (const t of ['A', 'C', 'E', 'G']) {
      expect(rows[t].points).toBe(3);
      expect(rows[t].detail).toMatchObject({ semi_finalist: 1 });
    }
    // Lost the QF → quarter-finalist points (configured), so no participation top-up.
    for (const t of ['B', 'D', 'F', 'H']) {
      expect(rows[t].points).toBe(1);
      expect(rows[t].detail).toMatchObject({ quarter_finalist: 1 });
      expect(rows[t].detail.participation).toBeUndefined();
    }
  });

  it('upgrades the floor to runner-up the moment a team reaches the final', () => {
    // QFs + SFs played, final still pending: A and E reached the final.
    const rows = byId(runScheme([
      fx('A', 'B', 2, 1, 'QF'), fx('C', 'D', 3, 0, 'QF'),
      fx('E', 'F', 1, 0, 'QF'), fx('G', 'H', 2, 0, 'QF'),
      fx('A', 'C', 1, 0, 'SF'), fx('E', 'G', 2, 1, 'SF'),
    ], rule));
    expect(rows.A.points).toBe(5); // reached final → runner-up floor
    expect(rows.E.points).toBe(5);
    expect(rows.C.points).toBe(3); // lost SF → stays at semi-finalist
    expect(rows.G.points).toBe(3);
    // Final unplayed: finalists, not runners-up, so no provisional silver for either.
    expect(rows.A.detail).toMatchObject({ finalist: 1 });
    expect(rows.E.detail).toMatchObject({ finalist: 1 });
    expect(rows.A.detail.runner_up).toBeUndefined();
    expect(rows.E.detail.runner_up).toBeUndefined();
  });

  it('makes the final loser runner-up only once the final is played', () => {
    const rows = byId(runScheme([
      fx('A', 'C', 1, 0, 'SF'), fx('E', 'G', 2, 1, 'SF'),
      fx('A', 'E', 2, 1, 'Final'),
    ], rule));
    expect(rows.A.detail).toMatchObject({ winner: 1 });
    expect(rows.E.points).toBe(5);
    expect(rows.E.detail).toMatchObject({ runner_up: 1 });
    expect(rows.E.detail.finalist).toBeUndefined();
  });
});

describe('placement participation is a sub-semis consolation only', () => {
  it('awards participation to a QF loser when no quarter-finalist points are configured', () => {
    const rule: StandingsRule = { scheme: 'placement', points: { winner: 7, runner_up: 5, semi_finalist: 3 }, participation: 1 };
    const rows = byId(runScheme([fx('A', 'B', 2, 1, 'QF')], rule));
    expect(rows.A.points).toBe(3); // reached the semis
    expect(rows.A.detail.participation).toBeUndefined();
    expect(rows.B.points).toBe(1); // no QF points → consolation participation
    expect(rows.B.detail).toMatchObject({ participation: 1 });
  });

  it('does not give participation to anyone who reached the semis', () => {
    const rule: StandingsRule = { scheme: 'placement', points: { winner: 7, runner_up: 5, semi_finalist: 3 }, participation: 1 };
    // 4-team bracket: everyone reaches at least the semis, so nobody gets participation.
    const rows = byId(runScheme([
      fx('A', 'B', 2, 1, 'SF'), fx('C', 'D', 3, 0, 'SF'), fx('A', 'C', 1, 0, 'Final'),
    ], rule));
    for (const t of ['A', 'B', 'C', 'D']) expect(rows[t].detail.participation).toBeUndefined();
    expect(rows.A.points).toBe(7);
    expect(rows.B.points).toBe(3);
  });
});

describe('placement byes earn the reached-stage floor', () => {
  const rule: StandingsRule = { scheme: 'placement', points: { winner: 7, runner_up: 5, semi_finalist: 3, quarter_finalist: 1 }, participation: 1 };
  const bye = (team: string, round: string): SchemeFixture => ({
    status: 'bye', round,
    home_team_id: team, away_team_id: null,
    home_entity_id: team, away_entity_id: null,
    home_score: null, away_score: null, winner_team_id: null,
  });

  it('a bye into the semis banks the semi-finalist floor with no match played', () => {
    const rows = byId(runScheme([bye('A', 'QF')], rule));
    expect(rows.A.points).toBe(3);
    expect(rows.A.detail).toMatchObject({ semi_finalist: 1 });
    expect(rows.A).toMatchObject({ played: 0 }); // a bye is not a played match
  });

  it('a bye into the final banks the runner-up floor', () => {
    const rows = byId(runScheme([bye('A', 'SF')], rule));
    expect(rows.A.points).toBe(5);
    expect(rows.A.detail).toMatchObject({ finalist: 1 }); // final still unplayed
  });

  it('does not double-count a bye followed by a loss at that stage', () => {
    // A byes into the semis, then loses the SF; B reaches the semis the normal way.
    const rows = byId(runScheme([
      bye('A', 'QF'),
      fx('B', 'C', 2, 0, 'QF'),
      fx('B', 'A', 2, 1, 'SF'),
    ], rule));
    expect(rows.A.points).toBe(3); // semi-finalist floor, credited once
    expect(rows.A.detail).toMatchObject({ semi_finalist: 1 });
    expect(rows.B.points).toBe(5); // B won through to the final → runner-up floor
    expect(rows.C.points).toBe(1); // lost the QF → quarter-finalist points
  });
});

describe('medal position points are withheld until the discipline is decided', () => {
  const bracket = [fx('A', 'B', 2, 1, 'SF'), fx('C', 'D', 3, 0, 'SF'), fx('A', 'C', 1, 0, 'Final')];

  it('medal awards no medals while undecided', () => {
    const rule: StandingsRule = { scheme: 'medal', gold: 5, silver: 3, bronze: 1, participation: 0 };
    const undecided = byId(runScheme(bracket, rule, false));
    expect(undecided.A.points).toBe(0);
    expect(undecided.A.detail.gold).toBeUndefined();
  });
});

describe('accumulate across draws', () => {
  it('sums points and merges medal/placement detail by org', () => {
    const acc = new Map<string, EntityTally>();
    accumulate(acc, runScheme([fx('A', 'B', 2, 0)], league310)); // A +3
    accumulate(acc, runScheme([fx('A', 'B', 1, 0)], { scheme: 'medal', gold: 5, silver: 3, bronze: 1, participation: 0 })); // A gold +5
    const a = acc.get('A')!;
    expect(a.points).toBe(8);
    expect(a.detail.gold).toBe(1);
    expect(a.played).toBe(2);
  });
});

describe('shared positions in a table', () => {
  it('rows level on every tie-breaker share the better rank: 1, 2, 2, 4', () => {
    const t = (id: string, points: number, won: number) => ({ entity_id: id, played: 3, won, drawn: 0, lost: 3 - won, points, gf: 0, ga: 0, wo: 0, detail: {} });
    const rows = shareRanks(rankBy([t('A', 9, 3), t('B', 6, 2), t('C', 6, 2), t('D', 0, 0)], ['points', 'wins', 'lost']), levelOn(['points', 'wins', 'lost']));
    expect(rows.map((r) => [r.entity_id, r.rank])).toEqual([['A', 1], ['B', 2], ['C', 2], ['D', 4]]);
  });
});

describe('pool team ties: frames won and net ball difference', () => {
  const pool = (home: string, away: string, hs: number, as: number, frames: [number, number], balls: [number, number]): SchemeFixture =>
    ({ ...fx(home, away, hs, as), home_frames: frames[0], away_frames: frames[1], home_balls: balls[0], away_balls: balls[1] });
  // A, B and C each win one tie 3-2: level on points and rubbers.
  const fixtures = [
    pool('A', 'B', 3, 2, [10, 8], [12, 9]),
    pool('B', 'C', 3, 2, [10, 9], [14, 6]),
    pool('C', 'A', 3, 2, [10, 9], [11, 11]),
  ];

  it('frames won separates teams level on points', () => {
    const { rows } = rankGroup(fixtures, { win: 2, draw: 1, loss: 0, tiebreakers: ['points', 'frames_won'] });
    // Frames: A 19, B 18, C 19 - A and C stay level.
    expect(rows.map((r) => [r.entity_id, r.frames])).toEqual([['A', 19], ['C', 19], ['B', 18]]);
  });

  it('net ball difference then splits what frames left level', () => {
    const { rows, ties } = rankGroup(fixtures, { win: 2, draw: 1, loss: 0, tiebreakers: ['points', 'frames_won', 'ball_diff'] });
    // Balls: A 23-20 (+3), C 17-25 (-8).
    expect(rows.map((r) => r.entity_id)).toEqual(['A', 'C', 'B']);
    expect(ties).toEqual([]);
  });

  it('a walkover adds no frames or balls', () => {
    const wo = { ...pool('A', 'B', 0, 0, [9, 0], [8, 0]), status: 'walkover', winner_team_id: 'A' };
    const { rows } = rankGroup([wo], { win: 2, draw: 1, loss: 0, tiebreakers: ['points'] });
    expect(rows.find((r) => r.entity_id === 'A')).toMatchObject({ frames: 0, balls_for: 0 });
  });
});

// Inter-IIM carrom: A beat B 2-1, B beat C 2-0, C beat A 2-0. All won one; B has most games won (3),
// A and C are level on 2 - the rulebook's tie-break game, so the table must flag them, not split on net games.
describe('carrom group order', () => {
  it('ranks by matches won, then games won, and leaves A and C tied', async () => {
    const { defaultGroupRanking } = await import('@semp/shared');
    const ranking = defaultGroupRanking('Carrom');
    const { rows, ties } = rankGroup([fx('A', 'B', 2, 1), fx('B', 'C', 2, 0), fx('C', 'A', 2, 0)], ranking);
    expect(rows[0].entity_id).toBe('B');
    expect(ties.map((t) => [...t].sort())).toEqual([['A', 'C']]);
  });
});

// Called off for rain as a draw: the official chooses shared points or none; never a loss.
describe('rain draws at an unequal score', () => {
  const ranking = { win: 3, draw: 1, loss: 0, tiebreakers: ['points'] as const };
  it('shared points: both drawn with the draw points, though it was 6-5', () => {
    const { rows } = rankGroup([{ ...fx('A', 'B', 6, 5), winner_team_id: null, no_result: true }], { ...ranking, tiebreakers: ['points'] });
    expect(rows.find((r) => r.entity_id === 'A')).toMatchObject({ drawn: 1, lost: 0, points: 1 });
    expect(rows.find((r) => r.entity_id === 'B')).toMatchObject({ drawn: 1, lost: 0, points: 1 });
  });
  it('no points: both drawn, nothing to either side', () => {
    const { rows } = rankGroup([{ ...fx('A', 'B', 6, 5), winner_team_id: null, draw_no_points: true }], { ...ranking, tiebreakers: ['points'] });
    for (const id of ['A', 'B']) expect(rows.find((r) => r.entity_id === id)).toMatchObject({ played: 1, drawn: 1, lost: 0, won: 0, points: 0 });
  });
});

// A walkover 2-0: counted in goal difference only when its format said so when recorded.
describe('walkover score in goal difference', () => {
  const wo = (counts?: boolean): SchemeFixture => ({ ...fx('A', 'B', 2, 0), status: 'walkover', ...(counts !== undefined ? { walkover_counts: counts } : {}) });
  const rank = (f: SchemeFixture) => rankGroup([f], { win: 3, draw: 1, loss: 0, tiebreakers: ['points'] }).rows;
  it('counts when the format counts it', () => {
    const rows = rank(wo(true));
    expect(rows.find((r) => r.entity_id === 'A')).toMatchObject({ won: 1, points: 3, gf: 2, ga: 0 });
    expect(rows.find((r) => r.entity_id === 'B')).toMatchObject({ lost: 1, gf: 0, ga: 2 });
  });
  it('left out otherwise (and for walkovers recorded before), the win still counts', () => {
    for (const f of [wo(false), wo()]) {
      expect(rank(f).find((r) => r.entity_id === 'A')).toMatchObject({ won: 1, points: 3, gf: 0, ga: 0 });
    }
  });
});

// Kho-kho: teams level on points ranked by ADT over their group matches (higher first).
describe('kho-kho ADT tie-breaker', () => {
  const t = (defendMs: number, defendOuts: number, attackMs: number, attackOuts: number) => ({ defendMs, defendOuts, attackMs, attackOuts, estimated: false });
  const kho = (home: string, away: string, hs: number, as: number, h: ReturnType<typeof t>, a: ReturnType<typeof t>): SchemeFixture =>
    ({ ...fx(home, away, hs, as), home_adt: h, away_adt: a });
  const ranking = { win: 2, draw: 0, loss: 0, tiebreakers: ['points', 'adt'] as ('points' | 'adt')[] };

  it('A, B and C each win once: ADT orders them, with no tie left', () => {
    // A: defends 840 s for 4 outs, chases 840 s for 6 -> 210 - 140 = +70 (one match each way summed).
    const fixtures = [
      kho('A', 'B', 10, 8, t(420_000, 2, 420_000, 3), t(420_000, 3, 420_000, 2)),
      kho('B', 'C', 9, 7, t(420_000, 3, 420_000, 3), t(420_000, 3, 420_000, 3)),
      kho('C', 'A', 9, 6, t(420_000, 2, 420_000, 2), t(420_000, 2, 420_000, 3)),
    ];
    const { rows, ties } = rankGroup(fixtures, ranking);
    expect(rows.every((r) => r.points === 2)).toBe(true);
    // A: (840/4) - (840/6) = 70. B: (840/6) - (840/5) = -28. C: (840/5) - (840/5) = 0.
    expect(rows.map((r) => r.entity_id)).toEqual(['A', 'C', 'B']);
    expect(ties).toEqual([]);
  });

  it('teams with no timed match yet stay level with each other, below the rest', () => {
    const { rows, ties } = rankGroup([fx('A', 'B', 10, 8), fx('B', 'A', 10, 8)], ranking);
    expect(rows.map((r) => r.points)).toEqual([2, 2]);
    expect(ties.length).toBe(1);
  });
});

// A no-show is a team whose every match was a walkover loss - even where the walkover score counts.
describe('no-show with counted walkovers', () => {
  it('a team that lost every match by a counted walkover is still a no-show', () => {
    const wo = (h: string, a: string): SchemeFixture => ({ ...fx(h, a, 2, 0), status: 'walkover', walkover_counts: true });
    const { rows } = rankGroup([wo('A', 'C'), wo('B', 'C'), fx('A', 'B', 1, 0)], { win: 3, draw: 1, loss: 0, tiebreakers: ['points'] });
    const c = rows.find((r) => r.entity_id === 'C')!;
    expect(c).toMatchObject({ played: 2, lost: 2, wo: 2, ga: 4 });
  });
});

// The table says what separated teams level on points, so identical-looking rows are explained.
describe('what separated each pair in a group table', () => {
  const ranking = { win: 2, draw: 1, loss: 0, tiebreakers: ['points', 'score_diff', 'head_to_head'] as const };
  // TT Pool A shape: K wins all; C, L, U one win each. C and L level on points and net; C beat L.
  const pool = [
    fx('K', 'C', 3, 2), fx('K', 'L', 3, 2), fx('K', 'U', 4, 1),
    fx('C', 'L', 3, 2), fx('L', 'U', 3, 2), fx('U', 'C', 3, 2),
  ];

  it('names the tie-breaker between each pair, head-to-head included', () => {
    const g = rankGroup(pool, { ...ranking, tiebreakers: [...ranking.tiebreakers] });
    expect(g.rows.map((r) => r.entity_id)).toEqual(['K', 'C', 'L', 'U']);
    expect(g.decidedBy).toEqual(['points', 'head_to_head', 'score_diff']);
    expect(g.ties).toEqual([]);
  });

  it('a pair still level is null, a hand-picked one is "resolution"', () => {
    const level = [fx('A', 'B', 3, 2), fx('B', 'A', 3, 2)];
    const r = { ...ranking, tiebreakers: ['points', 'score_diff'] as Array<'points' | 'score_diff'> };
    expect(rankGroup(level, r).decidedBy).toEqual([null]);
    expect(rankGroup(level, r, () => ['B', 'A']).decidedBy).toEqual(['resolution']);
  });
});

// IIMK volleyball / throwball: matches won, then sets quotient, then points quotient.
describe('volleyball quotients', () => {
  const vb = { win: 2, draw: 1, loss: 0 };
  // X 5-4 in sets (diff +1, quotient 1.25), Y 4-3 (diff +1, quotient 1.333): level on difference, not on quotient.
  const sets = [
    fx('X', 'P', 2, 1), fx('X', 'Q', 2, 1), fx('X', 'R', 1, 2),
    fx('Y', 'P', 2, 0), fx('Y', 'Q', 2, 1), fx('Y', 'R', 0, 2),
  ];
  const order = (tbs: Parameters<typeof rankGroup>[1]['tiebreakers']) => rankGroup(sets, { ...vb, tiebreakers: tbs });

  it('set difference leaves X and Y level; the sets quotient puts Y above X', () => {
    expect(order(['points', 'score_diff']).ties.map((t) => [...t].sort())).toContainEqual(['X', 'Y']);
    const g = order(['points', 'set_quotient']);
    const ids = g.rows.map((r) => r.entity_id);
    expect(ids.indexOf('Y')).toBeLessThan(ids.indexOf('X'));
    expect(g.ties.flat()).not.toContain('X');
  });

  const rally = (f: SchemeFixture, h: number, a: number): SchemeFixture => ({ ...f, home_rally: h, away_rally: a });
  it('two teams that lost no sets are level on MAX, and the points quotient splits them', () => {
    const fixtures = [rally(fx('A', 'C', 2, 0), 50, 30), rally(fx('B', 'D', 2, 0), 50, 40)];
    const g = rankGroup(fixtures, { ...vb, tiebreakers: ['points', 'set_quotient', 'point_quotient'] });
    expect(g.rows.slice(0, 2).map((r) => r.entity_id)).toEqual(['A', 'B']);
    expect(g.decidedBy[0]).toBe('point_quotient');
  });

  it('counts a final-score-only result as missing from the points quotient', () => {
    const g = rankGroup([rally(fx('A', 'B', 2, 1), 70, 60), fx('A', 'C', 2, 0)], { ...vb, tiebreakers: ['points'] });
    expect(byId(g.rows).A).toMatchObject({ rally_for: 70, rally_against: 60, rally_missing: 1 });
  });

  it('a walkover is not counted as missing rally points', () => {
    const wo: SchemeFixture = { ...fx('A', 'B', 2, 0), status: 'walkover' };
    expect(byId(rankGroup([wo], { ...vb, tiebreakers: ['points'] }).rows).A.rally_missing ?? 0).toBe(0);
  });
});

describe('knockout pool matches with their own round names', () => {
  it('are not table matches: an unplayed pool round does not hold the league open', async () => {
    const { drawContext } = await import('./schemes.js');
    const leagueDone = { ...fx('A', 'B', 2, 0, 'Round 1 - Match 1'), stage_sequence: 2 };
    const poolKo = { ...fx('C', 'D', 0, 0, '1st Rd'), status: 'scheduled', winner_team_id: null, bracket_position: 0, pool_number: 1, stage_sequence: 1 };
    const ctx = drawContext([leagueDone, poolKo], () => ({ win: 2, draw: 1, loss: 0, tiebreakers: ['points'] }) as never, []);
    expect(ctx.tablesComplete).toBe(true);
  });
});
