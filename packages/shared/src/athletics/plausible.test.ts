import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS } from './catalogue.js';
import { barWarning, markWarning, timeWarning } from './plausible.js';

const ev = (key: string) => ATHLETICS_EVENTS.find((e) => e.key === key)!;

describe('plausibility warnings', () => {
  it('times: seconds typed for a 1500m, a normal 100m, a slow 100m', () => {
    expect(timeWarning(ev('1500m'), 11_430)).toContain('type it like 4:15.00');
    expect(timeWarning(ev('100m'), 10_850)).toBeNull();
    expect(timeWarning(ev('100m'), 9_000)).toContain('world record');
    expect(timeWarning(ev('100m'), 25_000)).toContain('very slow');
  });
  it('marks: an impossible long jump, a normal one', () => {
    expect(markWarning(ev('lj'), 950)).toContain('beyond the Long Jump world record');
    expect(markWarning(ev('lj'), 645)).toBeNull();
  });
  it('bar: a 3 m rise, a normal rise, above the record', () => {
    expect(barWarning(ev('pv'), 300, 600)).toContain('raises the bar by 3.00 m');
    expect(barWarning(ev('pv'), 300, 320)).toBeNull();
    expect(barWarning(ev('pv'), 600, 800)).toContain('above the Pole Vault world record');
  });
  it('custom events have no checks', () => {
    expect(timeWarning({ ...ev('100m'), key: 'custom' }, 1)).toBeNull();
  });
});
