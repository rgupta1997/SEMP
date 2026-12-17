import { clockReading, type ClockReading } from './match-clock.js';
import { aggregateScore, foldRally, isAggregate, type RallyLog } from './rally-kernel.js';
import { readRallyLog } from './rally-rows.js';
import type { ScoringFormat } from './scoring-rules.js';
import { tieProgress, type TiePhase } from './tie-break.js';

/** Period labels that get the per-period view on match lists. Add 'Quarter' to cover basketball. */
export const PERIOD_VIEW_LABELS: readonly string[] = ['Half'];

export interface PeriodScore { label: string; score: [number, number] }

export interface PeriodView {
  /** Finished periods, home first. */
  periods: PeriodScore[];
  /** The period in progress ("2nd half"), null once the match has ended. */
  current: string | null;
  phase: TiePhase;
  ended: boolean;
  /** The current period's clock, read at `now`. */
  clock: ClockReading;
}

const ORDINAL = ['1st', '2nd', '3rd', '4th'];

/** "1st half" for regulation, "Extra time 1" after it. */
function periodName(i: number, regulation: number, label: string, extraLabel: string, extraTotal: number): string {
  if (i < regulation) return `${ORDINAL[i] ?? `${i + 1}th`} ${label.toLowerCase()}`;
  const n = i - regulation + 1;
  return extraTotal > 1 ? `${extraLabel} ${n}` : extraLabel;
}

/**
 * Per-half scores and the live half of a clock sport, read from the saved console log.
 * Null for any other sport, or a match without a log.
 */
export function periodView(liveState: unknown, now: number): PeriodView | null {
  const raw = (liveState as { format?: unknown } | null)?.format as ScoringFormat | undefined;
  const lv = raw && Array.isArray(raw.levels) ? raw.levels[0] : undefined;
  if (!raw || !lv || lv.terminator !== 'clock' || !raw.clock?.minutes || !isAggregate(raw)) return null;
  if (!PERIOD_VIEW_LABELS.includes(lv.label)) return null;
  const log: RallyLog = readRallyLog(liveState);
  if (!log.length) return null;

  try {
    const { state } = foldRally(raw, log, 'A');
    const regulation = raw.levels[raw.levels.length - 1]?.target ?? 1;
    const extraLabel = raw.tieBreak?.extraTime?.label ?? 'Extra time';
    const extraTotal = raw.tieBreak?.extraTime?.periods ?? 0;
    const name = (i: number) => periodName(i, regulation, lv.label, extraLabel, extraTotal);
    const done = state.finished.filter((u) => u.level === 0);
    const periods: PeriodScore[] = done.map((u, i) => ({ label: name(i), score: [u.score[0], u.score[1]] }));
    const open = state.score[0];
    // Stopped mid-half (abandoned, retired): that half as it stood.
    if (state.ended && (open[0] || open[1])) periods.push({ label: name(done.length), score: [open[0], open[1]] });
    const progress = tieProgress(raw, state, aggregateScore(state));
    return {
      periods,
      current: state.ended ? null : progress.phase === 'penalties' ? 'Penalties' : name(done.length),
      phase: progress.phase,
      ended: state.ended,
      clock: clockReading(log, progress.periodMs, now),
    };
  } catch {
    return null;
  }
}
