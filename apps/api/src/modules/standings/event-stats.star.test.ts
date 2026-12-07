import { describe, expect, it } from 'vitest';
import { pickStar, topOnStar, type StarCandidate } from './event-stats.service.js';

const p = (name: string, bag: Record<string, number>): StarCandidate => ({ user_id: name, name, team: null, bag });

describe('pickStar', () => {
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
