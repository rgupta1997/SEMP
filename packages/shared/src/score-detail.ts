import { cricketSideTotals, foldCricket, type CricketEvent, type CricketLog } from './cricket-engine.js';
import { defaultCricketFormat, isCricketSport, parseCricketFormat } from './cricket-rules.js';
import { foldRally, formatResultUnit, isAggregate, resultEnvelope, setResultUnits } from './rally-kernel.js';
import { readRallyLog, shootoutLabel, shootoutOf } from './rally-rows.js';
import { resultSummary } from './result-summary.js';
import type { ScoringFormat } from './scoring-rules.js';

/**
 * How a match list should show a result beyond the bare headline, per sport.
 *
 *   sides  replaces each side's number: cricket "189/6 (20.0)"
 *   line   one line under the teams: games "21–15, 18–21, 21–17", carrom boards, chess endings
 *   pens   the shoot-out, "4–3 pens"
 *
 * Every field is optional; null when the sport has nothing beyond the score.
 */
export interface ScoreDetail {
  sides?: { home: string; away: string };
  line?: string;
  pens?: string;
}

const overs = (balls: number, perOver: number) => `${Math.floor(balls / perOver)}.${balls % perOver}`;

function cricketSides(liveState: unknown, sport: string | null | undefined): ScoreDetail['sides'] | null {
  const ls = (liveState ?? {}) as Record<string, unknown>;
  const format = parseCricketFormat(ls.format) ?? defaultCricketFormat(sport ?? 'cricket') ?? null;
  const perOver = format?.ballsPerOver ?? 6;
  const raw = Array.isArray(ls.cricket) ? ls.cricket : [];
  const log = raw.filter((e): e is CricketEvent => !!e && typeof e === 'object' && typeof (e as CricketEvent).t === 'string') as CricketLog;
  if (log.length && format) {
    const t = cricketSideTotals(foldCricket(format, log).state);
    return { home: `${t.A.runs}/${t.A.wickets} (${overs(t.A.balls, perOver)})`, away: `${t.B.runs}/${t.B.wickets} (${overs(t.B.balls, perOver)})` };
  }
  // A summary-entered match: the manual form's runs, wickets and balls.
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : null);
  if (n(ls.runsA) == null && n(ls.runsB) == null) return null;
  const side = (r: unknown, w: unknown, b: unknown) => `${n(r) ?? 0}/${n(w) ?? 0}${n(b) != null ? ` (${overs(n(b)!, perOver)})` : ''}`;
  return { home: side(ls.runsA, ls.wktA, ls.ballsA), away: side(ls.runsB, ls.wktB, ls.ballsB) };
}

/** Each game or set of a units-decided match, home first: "21–15, 18–21, 21–17". */
function gamesLine(liveState: unknown): string | null {
  const format = (liveState as { format?: unknown } | null)?.format as ScoringFormat | undefined;
  if (!format || !Array.isArray(format.levels) || format.levels.length < 2 || isAggregate(format)) return null;
  const log = readRallyLog(liveState);
  if (!log.length) return null;
  try {
    const { state } = foldRally(format, log, 'A');
    const units = setResultUnits(format, state) ?? resultEnvelope(format, state).unitScores.map((score) => ({ score }));
    return units.length ? units.map((u) => formatResultUnit(u, '–')).join(', ') : null;
  } catch {
    return null;
  }
}

export function scoreDetail(sport: string | null | undefined, liveState: unknown): ScoreDetail | null {
  const out: ScoreDetail = {};
  if (isCricketSport(sport)) {
    const sides = cricketSides(liveState, sport);
    if (sides) out.sides = sides;
  } else {
    const line = resultSummary(sport, liveState) ?? gamesLine(liveState);
    if (line) out.line = line;
    const pens = shootoutOf(liveState);
    if (pens) out.pens = shootoutLabel(pens.home, pens.away, sport);
  }
  return out.sides || out.line || out.pens ? out : null;
}
