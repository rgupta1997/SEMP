import { foldRally, resultEnvelope, type RallyLog } from './rally-kernel.js';
import { formatForPairing } from './serve-resolvers.js';
import { readCarromState, type CarromBoardsState } from './carrom.js';
import { poolRubber, readPoolState } from './pool.js';
import { readLineup } from './tie.js';
import type { ScoringFormat, Side } from './scoring-rules.js';

// ============================================================================
// The score one level below a tie's rubbers: games (racquet), boards (carrom) or
// frames (pool), summed over every decided rubber. Stats rank big wins and high
// scoring matches on it, and fall back to rubbers when a match kept no such detail.
// ============================================================================

export const INNER_UNIT = { boards: 'boards', frames: 'frames' } as const;

export interface InnerScore {
  /** Home first. */
  score: [number, number];
  /** Plural noun of what was counted: games, sets, boards, frames. */
  unit: string;
}

const boardsWon = (c: CarromBoardsState): [number, number] =>
  c.boards.reduce<[number, number]>((n, b) => (b.winner === 'A' ? [n[0] + 1, n[1]] : [n[0], n[1] + 1]), [0, 0]);

const plural = (label: unknown): string | null => {
  const l = typeof label === 'string' ? label.trim().toLowerCase() : '';
  return l ? (l.endsWith('s') ? l : `${l}s`) : null;
};

function rallyScore(format: unknown, log: unknown, firstServer: unknown, lineup: unknown): [number, number] | null {
  if (!format || typeof format !== 'object' || !Array.isArray(log) || !log.length) return null;
  try {
    const f = formatForPairing(format as ScoringFormat, readLineup(lineup) ?? null);
    const h = resultEnvelope(f, foldRally(f, log as RallyLog, (firstServer === 'B' ? 'B' : 'A') as Side).state).headline;
    return [h[0], h[1]];
  } catch {
    return null;
  }
}

/** One rubber's inner score, or null when only its winner was recorded. */
function rubberInner(r: any, segLabel: unknown): InnerScore | null {
  const pool = readPoolState(r?.pool);
  if (pool?.frames.length) return { score: poolRubber(pool, Number.MAX_SAFE_INTEGER).framesWon, unit: INNER_UNIT.frames };
  const carrom = readCarromState(r?.carrom);
  if (carrom?.boards.length) return { score: boardsWon(carrom), unit: INNER_UNIT.boards };
  const unit = plural(segLabel);
  if (!unit) return null;
  const rally = rallyScore(r?.format, r?.rally, r?.firstServer, r?.lineup);
  if (rally) return { score: rally, unit };
  const a = Number(r?.state?.segsA), b = Number(r?.state?.segsB);
  return Number.isFinite(a) && Number.isFinite(b) && a + b > 0 ? { score: [a, b], unit } : null;
}

/**
 * A fixture's inner score. A tie needs every decided rubber recorded in one unit; a single
 * carrom match counts its boards. Null when any of that is missing.
 */
export function innerScoreOf(liveState: unknown): InnerScore | null {
  const ls = (liveState ?? {}) as Record<string, any>;
  const rubbers: any[] | null = Array.isArray(ls.tie?.rubbers) ? ls.tie.rubbers : null;
  if (!rubbers) {
    const carrom = readCarromState(ls.carrom);
    return carrom?.boards.length ? { score: boardsWon(carrom), unit: INNER_UNIT.boards } : null;
  }
  const decided = rubbers.map((r, i) => ({ r, i })).filter(({ r }) => r?.status !== 'dead' && (r?.winner === 'A' || r?.winner === 'B' || r?.drawn === true));
  if (!decided.length) return null;
  let unit: string | null = null;
  const score: [number, number] = [0, 0];
  for (const { r, i } of decided) {
    const inner = rubberInner(r, ls.tieSpec?.rubbers?.[i]?.contest?.segLabel);
    if (!inner || (unit && inner.unit !== unit)) return null;
    unit = inner.unit;
    score[0] += inner.score[0]; score[1] += inner.score[1];
  }
  return { score, unit: unit! };
}
