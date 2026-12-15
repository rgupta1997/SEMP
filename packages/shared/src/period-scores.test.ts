import { describe, expect, it } from 'vitest';
import { periodView } from './period-scores.js';
import type { RallyEvent } from './rally-kernel.js';
import { TEAM_PRESETS } from './team-presets.js';

const preset = (key: string) => {
  const f = TEAM_PRESETS.find((p) => p.presetKey === key);
  if (!f) throw new Error(`no preset ${key}`);
  return f;
};
const goal = (side: 'A' | 'B'): RallyEvent => ({ t: 'point', side, pts: 1, kind: 'goal', label: 'Goal' });
const T0 = Date.parse('2026-12-14T10:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

describe('periodView', () => {
  const format = preset('fifa_2x45');

  it('reads the live half and its running clock', () => {
    const rally: RallyEvent[] = [
      { t: 'clockStart', at: at(0) }, goal('A'), { t: 'clockPause', at: at(2700) }, { t: 'endPeriod' },
      { t: 'clockStart', at: at(3600) }, goal('B'),
    ];
    const v = periodView({ format, rally }, T0 + 3600_000 + 125_000)!;
    expect(v.periods).toEqual([{ label: '1st half', score: [1, 0] }]);
    expect(v.current).toBe('2nd half');
    expect(v.clock).toMatchObject({ running: true, elapsedMs: 125_000 });
  });

  it('gives each half once the match is over', () => {
    const rally: RallyEvent[] = [goal('A'), { t: 'endPeriod' }, goal('B'), goal('B'), { t: 'endPeriod' }];
    const v = periodView({ format, rally }, T0)!;
    expect(v.ended).toBe(true);
    expect(v.current).toBeNull();
    expect(v.periods).toEqual([{ label: '1st half', score: [1, 0] }, { label: '2nd half', score: [0, 2] }]);
  });

  it('skips sports without timed halves and matches without a log', () => {
    expect(periodView({ format, rally: [] }, T0)).toBeNull();
    const quarters = TEAM_PRESETS.find((p) => p.levels[0]?.label === 'Quarter')!;
    expect(periodView({ format: quarters, rally: [goal('A')] }, T0)).toBeNull();
    expect(periodView(null, T0)).toBeNull();
  });
});
