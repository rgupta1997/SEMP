import { describe, expect, it } from 'vitest';
import { boardMetrics, pickStar, topOnStar, type StarCandidate } from './event-stats.service.js';
import { countable } from './event-sport-stats.service.js';
import { STAR_RECORDED_KEY, hasOwnAction, provenPlayed, starRecorded, withTypedGames, isSquadSport, ownResults, squadCopies } from '@semp/shared';

const p = (name: string, bag: Record<string, number>): StarCandidate => ({ user_id: name, name, team: null, bag });

describe('squadCopies', () => {
  const line = (fixture_id: string, team_id: string, rubber_key: string | null, user: string) => ({ fixture_id, team_id, rubber_key, user });
  it('flags a carrom tie copied onto the whole squad, not one played with a lineup', () => {
    const copied = ['a', 'b', 'c'].map((u) => line('f1', 't1', null, u));
    const lineup = [line('f2', 't1', 'r1', 'a'), line('f2', 't1', 'r3', 'b'), line('f2', 't1', 'r3', 'c')];
    const flagged = squadCopies('Carrom', [...copied, ...lineup]);
    expect([...flagged]).toEqual(copied);
  });
  it('flags the smaller side of the same tie too', () => {
    const tie = [...['a', 'b', 'c'].map((u) => line('f1', 't1', null, u)), line('f1', 't2', null, 'x'), line('f1', 't2', null, 'y')];
    expect(squadCopies('Chess', tie).size).toBe(5);
  });
  it('keeps a one-on-one or doubles match with no rubber', () => {
    expect(squadCopies('Badminton', [line('f1', 't1', null, 'a'), line('f1', 't1', null, 'b')]).size).toBe(0);
  });
  it('leaves team sports alone (handled by isIndividualMetric)', () => {
    expect(squadCopies('Football', ['a', 'b', 'c'].map((u) => line('f1', 't1', null, u))).size).toBe(0);
  });
});

describe('isSquadSport', () => {
  it('is true for sheet-based team sports, false for rubber and solo sports', () => {
    expect(['Football', 'Throwball', 'Kabaddi', 'Volleyball', 'Cricket'].map(isSquadSport)).toEqual([true, true, true, true, true]);
    expect(['Badminton', 'Carrom', 'Chess', 'Athletics', null].map(isSquadSport)).toEqual([false, false, false, false, false]);
  });
});

describe('hasOwnAction', () => {
  it('counts a goal, a raid point or a card as proof of playing', () => {
    expect(hasOwnAction('Football', { goals: 1 })).toBe(true);
    expect(hasOwnAction('Football', { yellows: 1 })).toBe(true);
    expect(hasOwnAction('Kabaddi', { raid_points: 2 })).toBe(true);
  });
  it('ignores a team score copied onto everyone and empty lines', () => {
    expect(hasOwnAction('Volleyball', { sets_won: 2, sets_lost: 1 })).toBe(false);
    expect(hasOwnAction('Football', { goals: 0 })).toBe(false);
    expect(hasOwnAction('Football', null)).toBe(false);
  });
});

describe('ownResults', () => {
  const ln = (fixture_id: string, team_id: string, rubber_key: string | null, user: string) => ({ fixture_id, team_id, rubber_key, user });
  it('keeps singles, a doubles pair and a rubber as the player’s own', () => {
    const lines = [ln('f1', 't1', null, 'a'), ln('f2', 't1', null, 'a'), ln('f2', 't1', null, 'b'), ln('f3', 't1', 'r1', 'a'), ln('f3', 't1', 'r1', 'b')];
    expect(ownResults('Tennis', lines).size).toBe(5);
  });
  it('drops a side of more than two (a tug of war eight, a relay)', () => {
    expect(ownResults('Tug of War', ['a', 'b', 'c', 'd'].map((u) => ln('f1', 't1', null, u))).size).toBe(0);
  });
  it('never counts a team sport, even a side of two', () => {
    expect(ownResults('Football', [ln('f1', 't1', null, 'a'), ln('f1', 't1', null, 'b')]).size).toBe(0);
  });
});

describe('pickStar', () => {
  it('never ranks throwball players on the team score copied onto each of them', () => {
    const team = { points_won: 29, points_lost: 4, sets_won: 1, matches: 1 };
    expect(pickStar('Throwball', [p('Asha', team), p('Bela', team)])).toBeNull();
    // Points they scored themselves still count.
    expect(pickStar('Throwball', [p('Asha', { ...team, points_scored: 3 }), p('Bela', team)])).toMatchObject({ name: 'Asha', value: 3 });
    for (const sport of ['Throwball', 'Volleyball']) {
      const keys = [...boardMetrics(sport), ...countable(sport)].map((m) => m.key);
      expect(keys).not.toContain('points_won');
      expect(keys).not.toContain('sets_won');
    }
  });

  it('keeps points won as a racquet player figure', () => {
    expect(countable('Badminton').map((m) => m.key)).toContain('points_won');
  });

  it('ranks racquet sports on games won, then fewer games lost', () => {
    const star = pickStar('Badminton', [
      p('Asha', { wins: 3, games_won: 6, games_lost: 4, matches: 3 }),
      p('Bela', { wins: 3, games_won: 6, games_lost: 2, matches: 3 }),
      p('Chen', { wins: 4, games_won: 5, games_lost: 1, matches: 4 }),
    ]);
    expect(star).toMatchObject({ name: 'Bela', label: 'Games won', value: 6, level: [] });
  });

  it('falls back to the main stat when the star stat was never recorded', () => {
    const star = pickStar('Squash', [p('Asha', { wins: 2, matches: 3 }), p('Bela', { wins: 3, matches: 3 })]);
    expect(star).toMatchObject({ name: 'Bela', label: 'Wins', value: 3 });
  });

  it('ranks on match wins when any match is missing its games', () => {
    const star = pickStar('Squash', [
      p('Asha', { wins: 1, games_won: 3, matches: 1, [STAR_RECORDED_KEY]: 1 }),
      p('Bela', { wins: 3, matches: 3, [STAR_RECORDED_KEY]: 0 }),
    ]);
    expect(star).toMatchObject({ name: 'Bela', label: 'Wins', value: 3 });
  });

  it('credits games from a typed score, never from a tie or tennis sets', () => {
    const line = { team_id: 'h', rubber_key: null, stats: {}, home_team_id: 'h', home_score: 3, away_score: 1, status: 'completed', tie: false, team_entry: false };
    expect(withTypedGames('Table Tennis', line)).toMatchObject({ games_won: 3, games_lost: 1 });
    expect(withTypedGames('Table Tennis', { ...line, team_id: 'a' })).toMatchObject({ games_won: 1, games_lost: 3 });
    expect(withTypedGames('Squash', { ...line, tie: true })).toEqual({});
    expect(withTypedGames('Tennis', line)).toEqual({});
    expect(withTypedGames('Table Tennis', { ...line, team_entry: true })).toEqual({});
    expect(withTypedGames('Badminton', { ...line, stats: { games_won: 2, games_lost: 0 } })).toEqual({ games_won: 2, games_lost: 0 });
    expect(starRecorded('Squash', [withTypedGames('Squash', line), {}])).toBe(1);
  });

  it('shares the star when players are level on every tie-break', () => {
    const star = pickStar('Carrom', [
      p('Dev', { boards_won: 2, boards_lost: 5, matches: 3 }),
      p('Aisha', { boards_won: 2, boards_lost: 5, matches: 3 }),
      p('Kavya', { boards_won: 2, boards_lost: 6, matches: 3 }),
    ]);
    expect(star).toMatchObject({ name: 'Aisha', label: 'Boards won', level: [{ name: 'Dev' }] });
  });

  it('shows chess points halved, so a draw is half a point', () => {
    const star = pickStar('Chess', [p('Asha', { chess_points_x2: 7, matches: 4 }), p('Bela', { chess_points_x2: 6, matches: 3 })]);
    expect(star).toMatchObject({ name: 'Asha', label: 'Points', value: 3.5 });
  });

  it('breaks a pool tie on fewer frames lost', () => {
    const star = pickStar('Pool/Snooker', [
      p('Asha', { frames_won: 5, frames_lost: 3, matches: 3 }),
      p('Bela', { frames_won: 5, frames_lost: 1, matches: 3 }),
    ]);
    expect(star).toMatchObject({ name: 'Bela', label: 'Frames won' });
  });

  it('ranks a ranking sport like a medal table: podiums, then 1st places, then 2nd places', () => {
    const top = topOnStar('Swimming', [
      p('Bronze', { podium_finishes: 1, third_places: 1, matches: 1 }),
      p('Gold', { podium_finishes: 1, first_places: 1, matches: 1 }),
      p('Double', { podium_finishes: 2, first_places: 1, third_places: 1, matches: 1 }),
      p('Silver', { podium_finishes: 1, second_places: 1, matches: 1 }),
    ], 4);
    expect(top?.label).toBe('Podium finishes');
    expect(top?.rows.map((r) => [r.name, r.rank])).toEqual([['Double', 1], ['Gold', 2], ['Silver', 3], ['Bronze', 4]]);
  });

  it('keeps everyone level at the cut-off, and shares a rank only when level on every tie-break', () => {
    const top = topOnStar('Carrom', [
      p('Asha', { boards_won: 8, boards_lost: 2, matches: 4 }),
      p('Bela', { boards_won: 6, boards_lost: 4, matches: 4 }),
      p('Chen', { boards_won: 6, boards_lost: 4, matches: 4 }),
      p('Dev', { boards_won: 6, boards_lost: 4, matches: 4 }),
      p('Esha', { boards_won: 6, boards_lost: 5, matches: 4 }),
    ]);
    expect(top?.label).toBe('Boards won');
    expect(top?.rows.map((r) => [r.name, r.rank])).toEqual([['Asha', 1], ['Bela', 2], ['Chen', 2], ['Dev', 2]]);
  });
});

describe('provenPlayed', () => {
  it('counts a no-sheet squad line only with an action of their own', () => {
    expect(provenPlayed('Football', { sheeted: false, stats: {} })).toBe(false);
    expect(provenPlayed('Football', { sheeted: false, stats: { goals: 1 } })).toBe(true);
    expect(provenPlayed('Football', { sheeted: true, stats: {} })).toBe(true);
    expect(provenPlayed('Badminton', { sheeted: false, stats: {} })).toBe(true);
  });
});
