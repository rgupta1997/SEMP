import { describe, expect, it } from 'vitest';
import { bestMetricsFor, matchBests, type BestLine } from './event-sport-stats.service.js';

const line = (name: string, team: string, day: number, opponent: string, bag: Record<string, number>): BestLine => ({
  user_id: name, name, team, bag, opponent, at: new Date(Date.UTC(2026, 10, day)),
});
const keys = (sport: string) => bestMetricsFor(sport).map((m) => m.key);

describe('matchBests', () => {
  it('credits the top figure to its holder, with that match', () => {
    const [aces] = matchBests('Throwball', [
      line('Asha', 'IIMK', 24, 'IIMN', { aces: 3 }),
      line('Bela', 'IIMI', 24, 'IIMK', { aces: 2 }),
    ]).filter((b) => b.key === 'aces');
    expect(aces).toMatchObject({ value: 3, name: 'Asha', team: 'IIMK', opponent: 'IIMN', date: '2026-11-24', level: [] });
  });

  it('lists everyone level on the top figure, each with their own match', () => {
    const [pts] = matchBests('Throwball', [
      line('Saanvi', 'IIMK', 24, 'IIMN', { points_scored: 6 }),
      line('Pooja', 'IIMI', 25, 'IIMB', { points_scored: 6 }),
      line('Diya', 'IIMI', 23, 'IIMN', { points_scored: 4 }),
    ]);
    expect(pts).toMatchObject({ key: 'points_scored', name: 'Saanvi', opponent: 'IIMN', date: '2026-11-24' });
    expect(pts.level).toEqual([{ user_id: 'Pooja', name: 'Pooja', team: 'IIMI', opponent: 'IIMB', date: '2026-11-25' }]);
  });

  it('orders a tie by earliest match, then name', () => {
    const [pts] = matchBests('Throwball', [
      line('Zoya', 'IIMK', 25, 'IIMN', { points_scored: 5 }),
      line('Bela', 'IIMI', 25, 'IIMB', { points_scored: 5 }),
      line('Mira', 'IIMV', 22, 'IIMK', { points_scored: 5 }),
    ]);
    expect([pts.name, ...pts.level.map((l) => l.name)]).toEqual(['Mira', 'Bela', 'Zoya']);
  });

  it('counts a player once, at the first match they hit the figure', () => {
    const [pts] = matchBests('Throwball', [
      line('Asha', 'IIMK', 26, 'IIMB', { points_scored: 6 }),
      line('Asha', 'IIMK', 24, 'IIMN', { points_scored: 6 }),
    ]);
    expect(pts).toMatchObject({ name: 'Asha', opponent: 'IIMN', date: '2026-11-24', level: [] });
  });

  it('skips a stat whose best is only 1', () => {
    expect(matchBests('Throwball', [line('Asha', 'IIMK', 24, 'IIMN', { aces: 1, catches: 1 })])).toEqual([]);
  });

  it('ignores side tallies, even when they are the biggest numbers', () => {
    const bests = matchBests('Volleyball', [line('Asha', 'IIMK', 24, 'IIMN', { points_won: 25, sets_won: 3, kills: 4 })]);
    expect(bests.map((b) => b.key)).toEqual(['kills']);
  });
});

describe('bestMetricsFor', () => {
  it('leaves out side tallies, wins and stats where less is better', () => {
    const net = keys('Volleyball');
    expect(net).toEqual(expect.arrayContaining(['points_scored', 'aces', 'kills', 'blocks', 'digs']));
    for (const k of ['points_won', 'sets_won', 'wins', 'service_errors', 'attack_errors']) expect(net).not.toContain(k);
  });

  it('has nothing for ranking meets, where one fixture holds every race', () => {
    for (const sport of ['Swimming', 'Powerlifting', 'Athletics']) expect(keys(sport)).toEqual([]);
    expect(matchBests('Swimming', [line('Aarav', 'HTU', 18, 'LSC', { podium: 2, firsts: 1 })])).toEqual([]);
  });

  it('keeps only per-player figures for racquet sports', () => {
    expect(keys('Badminton')).toEqual(['aces', 'service_points_won', 'return_points_won', 'winners']);
    expect(keys('Tennis')).toEqual(['aces', 'service_points_won', 'return_points_won', 'winners', 'love_holds']);
    for (const k of ['points_won', 'games_won', 'sets_won', 'break_points_won', 'match_points_saved', 'service_points_played']) {
      expect(keys('Tennis')).not.toContain(k);
    }
  });

  it('does not tie doubles partners on the pair scoreline', () => {
    const bests = matchBests('Badminton', [
      line('Asha', 'IIMK', 24, 'IIMN', { points_won: 42, games_won: 2, deuce_points_won: 3, aces: 3 }),
      line('Bela', 'IIMK', 24, 'IIMN', { points_won: 42, games_won: 2, deuce_points_won: 3, aces: 1 }),
    ]);
    expect(bests).toEqual([expect.objectContaining({ key: 'aces', name: 'Asha', level: [] })]);
  });

  it('has nothing for carrom, whose figures are all side tallies', () => {
    expect(keys('Carrom')).toEqual([]);
  });

  it('has nothing for a sport the registry does not know', () => {
    expect(keys('Underwater hockey')).toEqual([]);
  });
});
