import { describe, expect, it } from 'vitest';
import { goalScorers, goalTimeline } from './goal-scorers.js';
import { statSpecFor } from './stat-registry.js';
import type { RallyLog } from './rally-kernel.js';

const MIN = 60_000;
// Two 45-minute halves.
const format = { clock: { minutes: 90 }, levels: [{ target: 2 }] };

describe('goalTimeline', () => {
  it('lists goals in order with minute, tag and running score, skipping cards', () => {
    const log = [
      { t: 'point', side: 'A', pts: 1, kind: 'goal', playerId: 'p1', playerName: 'Ajit', clockMs: 11 * MIN + 5000 },
      { t: 'point', side: 'A', pts: 0, kind: 'yellow', playerId: 'p2', playerName: 'Ravi', clockMs: 20 * MIN },
      { t: 'point', side: 'B', pts: 1, kind: 'own_goal', playerId: 'p3', playerName: 'Sam', clockMs: 30 * MIN },
      { t: 'endPeriod' },
      { t: 'point', side: 'A', pts: 1, kind: 'pen_scored', playerId: 'p1', playerName: 'Ajit', clockMs: 10 * MIN },
      { t: 'point', side: 'A', pts: 1, kind: 'goal', clockMs: 46 * MIN },
    ] as unknown as RallyLog;
    expect(goalTimeline(format, log, statSpecFor('football')!.events)).toEqual([
      { side: 'A', playerId: 'p1', name: 'Ajit', minute: "12'", tag: null, score: [1, 0] },
      { side: 'B', playerId: 'p3', name: 'Sam', minute: "31'", tag: { short: 'OG', label: 'Own goal' }, score: [1, 1] },
      { side: 'A', playerId: 'p1', name: 'Ajit', minute: "56'", tag: { short: 'PEN', label: 'Penalty' }, score: [2, 1] },
      { side: 'A', playerId: null, name: null, minute: "90+2'", tag: null, score: [3, 1] },
    ]);
  });

  it('names set-piece goals the way each sport does', () => {
    const log = [{ t: 'point', side: 'A', pts: 1, kind: 'pen_scored', playerId: 'p1', playerName: 'Asha', clockMs: MIN }] as unknown as RallyLog;
    for (const [sport, tag] of [['hockey', 'PS'], ['handball', '7M'], ['futsal', 'PEN']]) {
      expect(goalTimeline({ ...format, sport }, log, statSpecFor(sport)!.events)[0].tag?.short).toBe(tag);
    }
  });

  it('lists nothing for a sport without goals', () => {
    const log = [{ t: 'point', side: 'A', pts: 3, kind: 'fg3', playerId: 'p1', clockMs: MIN }] as unknown as RallyLog;
    expect(goalTimeline(format, log, statSpecFor('basketball')!.events)).toEqual([]);
  });

  it('groups each scorer once per side, goals in order', () => {
    const log = [
      { t: 'point', side: 'A', pts: 1, kind: 'goal', playerId: 'p1', playerName: 'Ajit', clockMs: MIN },
      { t: 'point', side: 'B', pts: 1, kind: 'goal', playerId: 'p2', playerName: 'Sam', clockMs: 5 * MIN },
      { t: 'point', side: 'A', pts: 1, kind: 'pen_scored', playerId: 'p1', playerName: 'Ajit', clockMs: 9 * MIN },
    ] as unknown as RallyLog;
    const out = goalScorers(format, log, statSpecFor('football')!.events);
    expect(out.A).toEqual([{ playerId: 'p1', name: 'Ajit', goals: [{ minute: "2'", tag: null }, { minute: "10'", tag: { short: 'PEN', label: 'Penalty' } }] }]);
    expect(out.B.map((r) => r.name)).toEqual(['Sam']);
  });
});
