import { describe, expect, it } from 'vitest';
import { innerScoreOf } from './tie-depth.js';

const spec = (n: number, segLabel = 'Game') => ({ rubbers: Array.from({ length: n }, () => ({ contest: { segLabel } })) });
const rub = (winner: 'A' | 'B' | null, segsA = 0, segsB = 0, extra: object = {}) =>
  ({ winner, status: winner ? 'completed' : 'dead', state: { segsA, segsB }, ...extra });

describe('innerScoreOf', () => {
  it('sums games over decided rubbers, skipping dead ones', () => {
    const ls = { tieSpec: spec(3), tie: { rubbers: [rub('A', 2, 0), rub('A', 2, 1), rub(null)] } };
    expect(innerScoreOf(ls)).toEqual({ score: [4, 1], unit: 'games' });
  });
  it('is null when a decided rubber kept only its winner', () => {
    const ls = { tieSpec: spec(2), tie: { rubbers: [rub('A', 2, 0), rub('B')] } };
    expect(innerScoreOf(ls)).toBeNull();
  });
  it('counts carrom boards, in a tie and in a single match', () => {
    const boards = [{ winner: 'A', coinsLeft: 3, queen: 'none' }, { winner: 'B', coinsLeft: 1, queen: 'none' }, { winner: 'A', coinsLeft: 0, queen: 'none' }];
    const carrom = { boards, firstBreak: 'A' };
    expect(innerScoreOf({ tieSpec: spec(1), tie: { rubbers: [rub('A', 0, 0, { carrom })] } })).toEqual({ score: [2, 1], unit: 'boards' });
    expect(innerScoreOf({ carrom })).toEqual({ score: [2, 1], unit: 'boards' });
  });
  it('is null for a plain match or an empty tie', () => {
    expect(innerScoreOf({ segsA: 2, segsB: 0 })).toBeNull();
    expect(innerScoreOf({ tieSpec: spec(1), tie: { rubbers: [rub(null)] } })).toBeNull();
    expect(innerScoreOf(null)).toBeNull();
  });
});
