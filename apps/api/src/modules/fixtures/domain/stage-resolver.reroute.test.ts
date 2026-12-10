import { describe, expect, it } from 'vitest';
import { KNOCKOUT_ROUND, THIRD_PLACE_ROUND, poolWinnerLabel } from '@semp/shared';
import { isManualSlot, isUnplayed, loserHasNextMatch, reconcileSlot } from './stage-resolver.js';

const fx = (status: string, home_score: number | null = null, away_score: number | null = null) => ({ status, home_score, away_score });

describe('reconcileSlot: keeping a qualifier slot in line with its source', () => {
  it('fills an empty slot once the source is decided', () => {
    expect(reconcileSlot(null, 'b', true)).toEqual({ kind: 'set', teamId: 'b' });
  });
  it('swaps the team after a correction while the match is unplayed', () => {
    expect(reconcileSlot('a', 'b', true)).toEqual({ kind: 'set', teamId: 'b' });
  });
  it('never rewrites a started or played match: flags the expected team instead', () => {
    expect(reconcileSlot('a', 'b', false)).toEqual({ kind: 'warn', expected: 'b' });
  });
  it('a reopened source empties an unplayed slot, and leaves a played one alone', () => {
    expect(reconcileSlot('a', undefined, true)).toEqual({ kind: 'set', teamId: null });
    expect(reconcileSlot('a', undefined, false)).toEqual({ kind: 'none' });
    expect(reconcileSlot(null, undefined, true)).toEqual({ kind: 'none' });
  });
  it('nothing to do when the slot already holds the right team', () => {
    expect(reconcileSlot('b', 'b', false)).toEqual({ kind: 'none' });
  });
});

describe('isUnplayed', () => {
  it('scheduled, postponed and structural byes with no score', () => {
    expect([fx('scheduled'), fx('postponed'), fx('bye')].map(isUnplayed)).toEqual([true, true, true]);
  });
  it('live, completed, walkover, cancelled or any score: started', () => {
    expect([fx('live'), fx('completed'), fx('walkover'), fx('cancelled'), fx('scheduled', 0, 0)].map(isUnplayed)).toEqual([false, false, false, false, false]);
  });
});

describe('loserHasNextMatch: is the loser of a bracket match really out?', () => {
  const row = (stage: number, round: string | null, home: string | null = null, away: string | null = null) =>
    ({ stage_sequence: stage, round, home_slot_label: home, away_slot_label: away });
  const match = (o: Partial<{ stage_sequence: number; pool_number: number | null; bracket_position: number; round: string | null }>) =>
    ({ stage_sequence: 1, pool_number: null, bracket_position: 1, round: null, ...o });

  it('a semi-final loser with a 3rd-place play-off still plays, labelled or not', () => {
    const sf = match({ round: KNOCKOUT_ROUND.semiFinal, bracket_position: 5 });
    expect(loserHasNextMatch(sf, [row(1, THIRD_PLACE_ROUND)], [])).toBe(true);
    expect(loserHasNextMatch(sf, [row(1, THIRD_PLACE_ROUND, 'L5', 'L6')], [])).toBe(true);
    expect(loserHasNextMatch(sf, [row(1, KNOCKOUT_ROUND.final)], [])).toBe(false);
    // A play-off in another stage is not this semi's.
    expect(loserHasNextMatch(sf, [row(2, THIRD_PLACE_ROUND)], [])).toBe(false);
  });

  it('a knockout pool final loser goes on only when a later stage takes the runner-up', () => {
    const final = match({ pool_number: 1, bracket_position: 3 });
    const pool = [row(1, 'Round 1'), row(1, 'Round 1'), row(1, 'Pool final', poolWinnerLabel(1), poolWinnerLabel(2))];
    expect(loserHasNextMatch(final, [...pool, row(2, 'League', 'A1', 'A2')], [2])).toBe(true);
    expect(loserHasNextMatch(final, [...pool, row(2, 'League', 'A1', 'B1')], [2])).toBe(false);
    // "A2" in a stage this one doesn't feed (e.g. a later Super league A) doesn't count.
    expect(loserHasNextMatch(final, [...pool, row(3, 'Final', 'A1', 'A2')], [2])).toBe(false);
  });

  it('an earlier pool round loser is out, even when the runner-up goes on', () => {
    const r1 = match({ pool_number: 1, bracket_position: 1 });
    const pool = [row(1, 'Pool final', poolWinnerLabel(1), poolWinnerLabel(2))];
    expect(loserHasNextMatch(r1, [...pool, row(2, 'League', 'A1', 'A2')], [2])).toBe(false);
  });

  it('a plain bracket loss is out; a non-bracket match never asks', () => {
    expect(loserHasNextMatch(match({ round: KNOCKOUT_ROUND.quarterFinal }), [row(1, THIRD_PLACE_ROUND)], [])).toBe(false);
    expect(loserHasNextMatch({ ...match({}), bracket_position: null }, [row(1, THIRD_PLACE_ROUND, 'L1')], [])).toBe(false);
  });
});

describe('isManualSlot', () => {
  it('reads the side an organiser set by hand', () => {
    const live = { manual_slots: { away: true } };
    expect([isManualSlot(live, 'home'), isManualSlot(live, 'away'), isManualSlot(null, 'home')]).toEqual([false, true, false]);
  });
});
