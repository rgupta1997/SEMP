import { describe, it, expect } from 'vitest';
import { appearancesFrom, defaultSideSheet, duplicateJerseys, matchJerseys, matchdaySquad, readTeamSheet, sheetOrder, substitute, usualSide } from './team-sheet.js';

const squad = Array.from({ length: 20 }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, jersey: i + 1, role: 'player' }));

describe('team sheet', () => {
  it('knows the usual side for team sports, and none for others', () => {
    expect(usualSide('Football')).toEqual({ onField: 11, bench: 7 });
    expect(usualSide('soccer')?.onField).toBe(11);
    expect(usualSide('Netball')?.onField).toBe(7);
    expect(usualSide('Boxing')).toBeNull();
    expect(usualSide('Chess')).toBeNull();
  });

  it('pre-fills 11 playing, 7 on the bench, the rest out', () => {
    const s = defaultSideSheet(squad, usualSide('football')!);
    expect(s.playing).toHaveLength(11);
    expect(s.bench).toHaveLength(7);
    expect(s.playing[0]).toBe('p1');
    expect(s.bench[0]).toBe('p12');
  });

  it('puts the captain and vice first, then shirt numbers', () => {
    const order = sheetOrder([
      { id: 'a', name: 'A', jersey: 9, role: 'player' },
      { id: 'b', name: 'B', jersey: 30, role: 'captain' },
      { id: 'c', name: 'C', jersey: null, role: 'player' },
      { id: 'd', name: 'D', jersey: 4, role: 'vice_captain' },
    ]).map((p) => p.id);
    expect(order).toEqual(['b', 'd', 'a', 'c']);
  });

  it('a short squad just plays who it has', () => {
    const s = defaultSideSheet(squad.slice(0, 8), usualSide('football')!);
    expect(s.playing).toHaveLength(8);
    expect(s.bench).toEqual([]);
  });

  it('the pickers offer playing then bench; the whole squad with no sheet', () => {
    expect(matchdaySquad(squad, null)).toHaveLength(20);
    const picked = matchdaySquad(squad, { playing: ['p3', 'p1'], bench: ['p9', 'gone'] }).map((p) => p.id);
    expect(picked).toEqual(['p3', 'p1', 'p9']);
  });

  it('a substitution swaps a sub onto the field, in the same slot, and the other to the bench', () => {
    const s = substitute({ playing: ['p1', 'p2', 'p3'], bench: ['s1', 's2'] }, 's1', 'p2');
    expect(s).toEqual({ playing: ['p1', 's1', 'p3'], bench: ['s2', 'p2'] });
  });

  it('reads a stored sheet defensively', () => {
    expect(readTeamSheet({})).toBeNull();
    expect(readTeamSheet({ teamSheet: { A: { playing: ['x', 3], bench: null }, B: {} } }))
      .toEqual({ A: { playing: ['x'], bench: [] }, B: { playing: [], bench: [] } });
  });
});

describe('match shirt numbers', () => {
  const squad = [
    { id: 'a', name: 'Aarav', jersey: 10 },
    { id: 'b', name: 'Bilal', jersey: 7 },
    { id: 'c', name: 'Chirag', jersey: null },
  ];

  it('starts each match from the profile numbers', () => {
    expect(defaultSideSheet(squad, { onField: 2, bench: 1 }).jerseys).toEqual({ a: 10, b: 7 });
  });

  it('reads stored numbers, drops bad ones, and leaves old sheets without the field', () => {
    const sheet = readTeamSheet({ teamSheet: {
      A: { playing: ['a'], bench: [], jerseys: { a: 99, b: -1, c: 1000, d: 2.5, e: '4' } },
      B: { playing: ['x'], bench: [] },
    } });
    expect(sheet?.A.jerseys).toEqual({ a: 99 });
    expect(sheet?.B.jerseys).toBeUndefined();
  });

  it('keeps the numbers through a substitution', () => {
    const side = { playing: ['a'], bench: ['b'], jerseys: { a: 10, b: 7 } };
    expect(substitute(side, 'b', 'a').jerseys).toEqual({ a: 10, b: 7 });
  });

  it('collects every match number by player across both sides', () => {
    const live = { teamSheet: { A: { playing: ['a'], bench: [], jerseys: { a: 9 } }, B: { playing: ['x'], bench: [], jerseys: { x: 4 } } } };
    expect([...matchJerseys(live)]).toEqual([['a', 9], ['x', 4]]);
    expect(matchJerseys({}).size).toBe(0);
  });

  it('flags a number worn twice on the named players only', () => {
    expect(duplicateJerseys({ playing: ['a', 'b'], bench: [], jerseys: { a: 5, b: 5 } })).toEqual([5]);
    // Left out of the sheet: their number cannot clash.
    expect(duplicateJerseys({ playing: ['a'], bench: [], jerseys: { a: 5, b: 5 } })).toEqual([]);
  });
});

describe('appearancesFrom', () => {
  const sheet = { teamSheet: { A: { playing: ['a1', 'a2'], bench: ['a3', 'a4', 'a5'] }, B: { playing: ['b1'], bench: ['b2'] } } };

  it('counts the starters, and no one left on the bench', () => {
    const r = appearancesFrom('Football', sheet, []);
    expect(r.hasSheet).toEqual({ A: true, B: true });
    expect([...r.appeared].sort()).toEqual(['a1', 'a2', 'b1']);
  });

  it('counts a substitute who came on through the Sub button, and the player they replaced', () => {
    // The sheet ends with the swap applied: a3 on, a2 off.
    const after = { teamSheet: { ...sheet.teamSheet, A: { playing: ['a1', 'a3'], bench: ['a4', 'a5', 'a2'] } } };
    const r = appearancesFrom('Football', after, [{ t: 'sub', side: 'A', onId: 'a3', offId: 'a2' }]);
    expect(r.appeared.has('a2')).toBe(true);
    expect(r.appeared.has('a3')).toBe(true);
    expect(r.appeared.has('a4')).toBe(false);
  });

  it('counts a substitute who scored or assisted', () => {
    const r = appearancesFrom('Football', sheet, [{ t: 'point', side: 'A', kind: 'goal', playerId: 'a4', secondId: 'a5' }]);
    expect(r.appeared.has('a4')).toBe(true);
    expect(r.appeared.has('a5')).toBe(true);
  });

  it('does not count a card shown to someone on the bench', () => {
    const r = appearancesFrom('Football', sheet, [
      { t: 'point', side: 'A', kind: 'yellow', playerId: 'a4' },
      { t: 'point', side: 'A', kind: 'red', playerId: 'a5' },
    ]);
    expect(r.appeared.has('a4')).toBe(false);
    expect(r.appeared.has('a5')).toBe(false);
  });

  it('marks a side with no sheet, so the caller falls back to the whole squad', () => {
    expect(appearancesFrom('Football', {}, []).hasSheet).toEqual({ A: false, B: false });
    expect(appearancesFrom('Football', { teamSheet: { A: { playing: ['a1'], bench: [] }, B: { playing: [], bench: [] } } }, []).hasSheet)
      .toEqual({ A: true, B: false });
  });
});
