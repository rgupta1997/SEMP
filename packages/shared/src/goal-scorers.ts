import type { RallyLog } from './rally-kernel.js';
import type { Side } from './scoring-rules.js';
import type { StatEventSpec } from './stat-registry.js';
import { eventMinuteLabels, type periodLengthMs } from './match-clock.js';

/** How a goal that is not open play is marked: a short mark for the list, the full name for a tooltip. */
export interface GoalTag { short: string; label: string }
export const GOAL_TAG: Record<string, GoalTag> = {
  own_goal: { short: 'OG', label: 'Own goal' },
  pen_scored: { short: 'PEN', label: 'Penalty' },
  pc_goal: { short: 'PC', label: 'Penalty corner' },
  callahan: { short: 'CAL', label: 'Callahan' },
};
/** Where a sport names its set-piece goal differently. */
const SPORT_GOAL_TAG: Record<string, Record<string, GoalTag>> = {
  hockey: { pen_scored: { short: 'PS', label: 'Penalty stroke' } },
  handball: { pen_scored: { short: '7M', label: '7m throw' } },
};

/** One goal in match order. `side` is the team it counted for; `score` is the score straight after it. */
export interface GoalMoment {
  side: Side;
  playerId: string | null;
  /** Null when no scorer was recorded. */
  name: string | null;
  minute: string | null;
  tag: GoalTag | null;
  score: [number, number];
}

/**
 * Every goal in the match, in order, from the match log. A goal is any event that
 * counts goals or own goals; an own goal sits with the side it counted for.
 */
export function goalTimeline(
  format: Parameters<typeof periodLengthMs>[0] & { sport?: string | null }, log: RallyLog, events: StatEventSpec[],
  nameFor: (id: string) => string | undefined = () => undefined,
): GoalMoment[] {
  const goalKinds = new Set(events.filter((e) => e.metrics.goals || e.metrics.own_goals).map((e) => e.key));
  const minutes = eventMinuteLabels(format, log);
  const tags = { ...GOAL_TAG, ...SPORT_GOAL_TAG[(format.sport ?? '').toLowerCase()] };
  const score: [number, number] = [0, 0];
  const out: GoalMoment[] = [];
  log.forEach((ev, i) => {
    if (ev.t !== 'point' || !ev.kind || !goalKinds.has(ev.kind) || ev.rescinded) return;
    score[ev.side === 'A' ? 0 : 1] += 1;
    const id = ev.playerId ?? null;
    out.push({
      side: ev.side, playerId: id, name: ev.playerName ?? (id ? nameFor(id) ?? null : null),
      minute: minutes[i], tag: tags[ev.kind] ?? null, score: [score[0], score[1]],
    });
  });
  return out;
}

/** One scorer and their goals, in match order. */
export interface GoalScorer { playerId: string | null; name: string | null; goals: Array<{ minute: string | null; tag: GoalTag | null }> }

/** Who scored for each side, one entry per player, in the order they first scored. */
export function goalScorers(...args: Parameters<typeof goalTimeline>): Record<Side, GoalScorer[]> {
  const out: Record<Side, GoalScorer[]> = { A: [], B: [] };
  for (const g of goalTimeline(...args)) {
    let row = out[g.side].find((r) => r.playerId === g.playerId);
    if (!row) out[g.side].push(row = { playerId: g.playerId, name: g.name, goals: [] });
    row.goals.push({ minute: g.minute, tag: g.tag });
  }
  return out;
}
