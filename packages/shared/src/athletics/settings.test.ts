import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS } from './catalogue';
import { athleticsPointsRule, eventOwnSettings, eventPointsRule, eventSettingKeys, readAthleticsSettings, settingsForEvent } from './settings';

const ev = (key: string) => ATHLETICS_EVENTS.find((e) => e.key === key)!;
const TD = '00000000-0000-0000-0000-000000000001';

describe('per-event settings', () => {
  it('offers only the settings that apply to the event', () => {
    expect(eventSettingKeys(ev('100m'))).toEqual(['timing', 'windEnabled']);
    expect(eventSettingKeys(ev('1500m'))).toEqual(['timing']);
    expect(eventSettingKeys(ev('hj'))).toEqual(['jumpOff']);
    expect(eventSettingKeys(ev('sp'))).toEqual(['fieldAttempts', 'fieldFinalists']);
  });

  it('layers the event own values over the championship, ignoring ones that do not apply', () => {
    const s = readAthleticsSettings({ fieldAttempts: 6, timing: 'hand', events: { [TD]: { counts: true, table: null, settings: { fieldAttempts: 4, timing: 'fully_automatic' } } } });
    const shot = settingsForEvent(s, TD, ev('sp'));
    expect(shot.fieldAttempts).toBe(4);
    expect(shot.timing).toBe('hand');
    expect(eventOwnSettings(s, TD, ev('sp'))).toEqual({ fieldAttempts: 4 });
    expect(settingsForEvent(s, 'other', ev('sp')).fieldAttempts).toBe(6);
  });

  it('reads old configs without per-event settings', () => {
    const s = readAthleticsSettings({ events: { [TD]: { counts: false, table: [3, 1] } } });
    expect(s.events[TD].settings).toEqual({});
    expect(s.events[TD].counts).toBe(false);
  });
});

describe('relay points', () => {
  it('keeps a relay table and lets it win over the multiplier; a per-event table still wins over both', () => {
    const s = readAthleticsSettings({ points: { table: [5, 3, 1], relayTable: [10, 6, 2], relayMultiplier: 2 } });
    expect(athleticsPointsRule(s)).toMatchObject({ table: [5, 3, 1], relayTable: [10, 6, 2] });
    expect(readAthleticsSettings({ points: { table: [5, 3, 1], relayMultiplier: 2 } }).points.relayTable).toBeNull();
    const own = readAthleticsSettings({ points: { table: [5, 3, 1], relayTable: [10, 6, 2] }, events: { [TD]: { counts: true, table: [8, 4] } } });
    expect(eventPointsRule(own, TD)).toEqual({ table: [8, 4], sharedPlaces: 'split' });
  });
});
