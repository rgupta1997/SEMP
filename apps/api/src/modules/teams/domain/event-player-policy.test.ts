import { describe, expect, it } from 'vitest';
import { eventSquadFullReason, readPlayerQuery } from './event-player-policy.js';

const team = (max: number, draw = 'Men') => ({ draw, rules: { entry_type: 'team' as const, squad_min: 1, squad_max: max } });

describe('eventSquadFullReason', () => {
  it('allows a player while every draw has room', () => {
    expect(eventSquadFullReason([team(15)], 14, 'NFI')).toBeNull();
  });
  it('refuses at the cap and names the draw to raise', () => {
    expect(eventSquadFullReason([team(15)], 15, 'NFI')).toBe('NFI already has 15 players, and Men allows at most 15. Raise Squad max on that draw first.');
  });
  it('is held to the tightest draw the team plays', () => {
    expect(eventSquadFullReason([team(18, 'Open'), team(15, 'Men')], 15, 'NFI')).toContain('Men allows at most 15');
  });
});

describe('readPlayerQuery', () => {
  it('reads a full phone number in any format', () => {
    expect(readPlayerQuery('+91 98765-43210', 3)).toEqual({ kind: 'phone', value: '919876543210' });
  });
  it('asks for the whole number when it is partial', () => {
    expect(readPlayerQuery('98765', 3).kind).toBe('too_short');
  });
  it('reads an email, lower-cased', () => {
    expect(readPlayerQuery(' Rahul@Example.com ', 3)).toEqual({ kind: 'email', value: 'rahul@example.com' });
  });
  it('reads a name once it is long enough', () => {
    expect(readPlayerQuery('Rah', 3)).toEqual({ kind: 'name', value: 'Rah' });
    expect(readPlayerQuery('Ra', 3).kind).toBe('too_short');
  });
  it('treats a name with a number in it as a name', () => {
    expect(readPlayerQuery('Rahul 2', 3).kind).toBe('name');
  });
});
