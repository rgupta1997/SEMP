import { describe, expect, it } from 'vitest';
import { resultWinner } from './result-winner.js';

const base = { home: 2, away: 0, draw: false, picked: null, homeTeamId: 'h', awayTeamId: 'a' };

describe('resultWinner: who a saved result names as winner', () => {
  it('a match kept live, still to play or postponed has no winner, even with a lead or a pick', () => {
    for (const status of ['live', 'scheduled', 'postponed']) {
      expect(resultWinner({ ...base, status })).toBeNull();
      expect(resultWinner({ ...base, status, picked: 'a' })).toBeNull();
    }
  });
  it('a completed match takes the higher score, or the side picked', () => {
    expect(resultWinner({ ...base, status: 'completed' })).toBe('h');
    expect(resultWinner({ ...base, status: 'completed', home: 1, away: 3 })).toBe('a');
    // Level on the score, won on penalties: the pick decides.
    expect(resultWinner({ ...base, status: 'completed', home: 1, away: 1, picked: 'a' })).toBe('a');
  });
  it('a draw, a level score or a missing score names nobody', () => {
    expect(resultWinner({ ...base, status: 'completed', draw: true, picked: 'h' })).toBeNull();
    expect(resultWinner({ ...base, status: 'completed', home: 1, away: 1 })).toBeNull();
    expect(resultWinner({ ...base, status: 'completed', home: null })).toBeNull();
  });
  it('a walkover keeps the side it was awarded to', () => {
    expect(resultWinner({ ...base, status: 'walkover', home: null, away: null, picked: 'a' })).toBe('a');
  });
});
