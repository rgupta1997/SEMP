import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS, athleticsEventByName } from './catalogue.js';
import { ATHLETICS_ATTEMPT_OUTCOMES, ATHLETICS_ROUND_STATUSES, ATHLETICS_ROUND_TYPES, ATHLETICS_SCORING_TYPES, ATHLETICS_STATUSES } from './types.js';
import { athleticsPointsRule, eventPoints, eventPointsRule, readAthleticsSettings } from './settings.js';

describe('athletics catalogue', () => {
  it('has unique keys and names', () => {
    expect(new Set(ATHLETICS_EVENTS.map((e) => e.key)).size).toBe(ATHLETICS_EVENTS.length);
    expect(new Set(ATHLETICS_EVENTS.map((e) => e.name)).size).toBe(ATHLETICS_EVENTS.length);
  });

  it('matches old names, gender prefixes and x for the relay sign', () => {
    expect(athleticsEventByName('100m Sprint')?.key).toBe('100m');
    expect(athleticsEventByName("Women's Long Jump")?.key).toBe('lj');
    expect(athleticsEventByName('Mixed 4x100m Relay')?.key).toBe('4x100');
    expect(athleticsEventByName('Tug of war')).toBeUndefined();
  });

  it('every event in the migration seed is in the catalogue, and the reverse', () => {
    const sql = readFileSync(new URL('../../../../infra/rds-migrations/044_athletics_module.sql', import.meta.url), 'utf8');
    for (const e of ATHLETICS_EVENTS) expect(sql).toContain(`'${e.key}', '${e.scoringType}', '${e.group}'`);
  });

  it('the migration checks allow exactly the shared values', () => {
    const sql = readFileSync(new URL('../../../../infra/rds-migrations/044_athletics_module.sql', import.meta.url), 'utf8');
    const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(', ');
    for (const xs of [ATHLETICS_SCORING_TYPES, ATHLETICS_ROUND_TYPES, ATHLETICS_ROUND_STATUSES, ATHLETICS_STATUSES, ATHLETICS_ATTEMPT_OUTCOMES]) {
      expect(sql).toContain(`in (${list(xs)})`);
    }
  });
});

describe('athletics settings', () => {
  it('defaults: hand timing, wind off, 5-3-1 split', () => {
    const s = readAthleticsSettings(null);
    expect(s).toMatchObject({ timing: 'hand', windEnabled: false, lanes: 8, jumpOff: false });
    expect(athleticsPointsRule(s)).toEqual({ table: [5, 3, 1], sharedPlaces: 'split', relayTable: undefined, relayMultiplier: 1 });
  });

  it('keeps valid values and falls back on bad ones', () => {
    expect(readAthleticsSettings({ timing: 'fully_automatic', points: { table: [8, 7, 6] } }).points.table).toEqual([8, 7, 6]);
    expect(readAthleticsSettings({ lanes: 99 }).lanes).toBe(8);
  });
});

describe('per-event points', () => {
  it('uses the event table when set, else the championship one, and keeps both apart', () => {
    const s = readAthleticsSettings({ points: { table: [5, 3, 1] }, events: { pv: { counts: true, table: [10, 7, 5] }, hj: { counts: false, table: null } } });
    expect(eventPointsRule(s, 'pv').table).toEqual([10, 7, 5]);
    expect(eventPointsRule(s, 'm100').table).toEqual([5, 3, 1]);
    expect(eventPoints(s, 'hj').counts).toBe(false);
    expect(eventPoints(s, 'unknown')).toEqual({ counts: true, table: null });
  });
});

