// Ranking per scoring type: rank(results) -> places + tie flags. Runs on every save;
// places only become official when the heat is locked.
import { formatMetres, roundRaceTime } from './marks.js';
import { ATHLETICS_DEFAULTS, type AthleticsStatus, type AthleticsTiming, type DistanceAttempt, type HeightTry } from './types.js';

export interface Placing {
  entryId: string;
  /** Null: no place (a status, or no result yet). */
  place: number | null;
  /** Shares its place with another entry. */
  tied: boolean;
  status: AthleticsStatus | null;
}

/**
 * Competition ranking ("1-2-2-4") over entries already sorted best first.
 * `cmp` returns 0 when two entries can't be split.
 */
function placesInOrder<T>(sorted: T[], cmp: (a: T, b: T) => number): Array<{ item: T; place: number; tied: boolean }> {
  const out: Array<{ item: T; place: number; tied: boolean }> = [];
  sorted.forEach((item, i) => {
    const prev = out[i - 1];
    const place = prev && cmp(prev.item, item) === 0 ? prev.place : i + 1;
    out.push({ item, place, tied: false });
  });
  for (let i = 0; i < out.length; i++) {
    out[i].tied = (out[i - 1]?.place === out[i].place) || (out[i + 1]?.place === out[i].place);
  }
  return out;
}

// ---------- Timed: individual races and relays ----------

export interface TimedResult { entryId: string; ms: number | null; status?: AthleticsStatus | null }
export interface TimedOptions {
  timing?: AthleticsTiming;
  /** The timing gives thousandths: they split times that round to the same figure. */
  thousandths?: boolean;
}
export interface TimedPlacing extends Placing { ms: number | null; shownMs: number | null }

/** Lowest time first. Statuses rank below every time and get no place. */
export function rankTimed(results: TimedResult[], opts: TimedOptions = {}): TimedPlacing[] {
  const timing = opts.timing ?? ATHLETICS_DEFAULTS.timing;
  const shown = (r: TimedResult) => roundRaceTime(r.ms!, timing);
  const valid = results.filter((r) => !r.status && r.ms != null);
  const cmp = (a: TimedResult, b: TimedResult) => shown(a) - shown(b) || (opts.thousandths ? a.ms! - b.ms! : 0);
  const placed = placesInOrder([...valid].sort(cmp), cmp).map(({ item, place, tied }): TimedPlacing => (
    { entryId: item.entryId, place, tied, status: null, ms: item.ms, shownMs: shown(item) }));
  const rest = results.filter((r) => !valid.includes(r)).map((r): TimedPlacing => (
    { entryId: r.entryId, place: null, tied: false, status: r.status ?? null, ms: r.ms, shownMs: r.ms == null ? null : roundRaceTime(r.ms, timing) }));
  return [...placed, ...rest];
}

// ---------- Distance: horizontal jumps and throws ----------

export interface DistanceResult { entryId: string; attempts: Array<DistanceAttempt | null>; status?: AthleticsStatus | null }
export interface DistancePlacing extends Placing {
  bestCm: number | null;
  /** Valid marks, best first: what ties are split on. */
  series: number[];
}

const validMarks = (attempts: Array<DistanceAttempt | null>): number[] =>
  attempts.flatMap((a) => (a?.outcome === 'mark' ? [a.cm] : [])).sort((x, y) => y - x);

/** Best mark first; a tie goes to the better second-best, then third-best, and so on. */
function compareSeries(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? -1) - (a[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

/** `final`: every attempt is done, so an athlete with no valid mark is NM. */
export function rankDistance(results: DistanceResult[], opts: { final?: boolean } = {}): DistancePlacing[] {
  const rows = results.map((r) => ({ r, series: validMarks(r.attempts) }));
  const valid = rows.filter((x) => !x.r.status && x.series.length);
  const cmp = (a: (typeof rows)[number], b: (typeof rows)[number]) => compareSeries(a.series, b.series);
  const placed = placesInOrder([...valid].sort(cmp), cmp).map(({ item, place, tied }): DistancePlacing => (
    { entryId: item.r.entryId, place, tied, status: null, bestCm: item.series[0], series: item.series }));
  const rest = rows.filter((x) => !valid.includes(x)).map(({ r, series }): DistancePlacing => ({
    entryId: r.entryId, place: null, tied: false, bestCm: null, series,
    status: r.status ?? (opts.final ? 'NM' : null),
  }));
  return [...placed, ...rest];
}

/** Who gets the extra attempts after round 3: places 1 to `finalists`, plus anyone tied for the last spot. */
export function distanceFinalists(placings: DistancePlacing[], finalists: number = ATHLETICS_DEFAULTS.finalists): string[] {
  return placings.filter((p) => p.place != null && p.place <= finalists).map((p) => p.entryId);
}

/** Order for the extra attempts: reverse of the standings, leader last. Ties keep their earlier order. */
export function reverseStandingsOrder(placings: DistancePlacing[], finalists: string[], earlierOrder: string[]): string[] {
  const place = new Map(placings.map((p) => [p.entryId, p.place ?? Infinity]));
  const pos = (id: string) => earlierOrder.indexOf(id);
  return [...finalists].sort((a, b) => place.get(b)! - place.get(a)! || pos(a) - pos(b));
}

// ---------- Height: high jump and pole vault ----------

export interface HeightRow { cm: number; tries: HeightTry[] }
export interface HeightResult {
  entryId: string;
  heights: HeightRow[];
  status?: AthleticsStatus | null;
  /** Jump-off outcome for a tie on 1st (1 = won it). */
  jumpOffPlace?: number | null;
}
export interface HeightPlacing extends Placing {
  bestCm: number | null;
  /** Tries taken at the height last cleared (passes don't count). */
  triesAtBest: number | null;
  /** Failures up to and including the height last cleared. */
  failures: number;
  eliminated: boolean;
  /** Tied for 1st and a jump-off is due but not yet recorded. */
  jumpOffDue: boolean;
}

export interface HeightSummary { bestCm: number | null; triesAtBest: number | null; failures: number; eliminated: boolean }

export function summariseHeights(rows: HeightRow[], failuresToEliminate: number = ATHLETICS_DEFAULTS.failuresToEliminate): HeightSummary {
  const sorted = [...rows].sort((a, b) => a.cm - b.cm);
  const cleared = sorted.filter((h) => h.tries.includes('O'));
  const best = cleared.at(-1) ?? null;
  const triesAtBest = best ? best.tries.slice(0, best.tries.indexOf('O') + 1).filter((t) => t !== '-').length : null;
  const failures = best ? sorted.filter((h) => h.cm <= best.cm).reduce((n, h) => n + h.tries.filter((t) => t === 'X').length, 0) : 0;
  // Consecutive failures count across heights; a pass doesn't reset them, a clearance does.
  let run = 0;
  let eliminated = false;
  for (const t of sorted.flatMap((h) => h.tries)) {
    if (t === 'O') run = 0;
    else if (t === 'X' && ++run >= failuresToEliminate) eliminated = true;
  }
  return { bestCm: best?.cm ?? null, triesAtBest, failures, eliminated };
}

/** Problems with what was entered: too many tries, a try after clearing, a try after elimination. */
export function heightEntryErrors(rows: HeightRow[], opts: { triesPerHeight?: number; failuresToEliminate?: number } = {}): string[] {
  const per = opts.triesPerHeight ?? ATHLETICS_DEFAULTS.triesPerHeight;
  const limit = opts.failuresToEliminate ?? ATHLETICS_DEFAULTS.failuresToEliminate;
  const errors: string[] = [];
  let run = 0;
  let out = false;
  for (const h of [...rows].sort((a, b) => a.cm - b.cm)) {
    const at = `${formatMetres(h.cm)} m`;
    if (h.tries.length > per) errors.push(`More than ${per} tries at ${at}`);
    const o = h.tries.indexOf('O');
    if (o >= 0 && o < h.tries.length - 1) errors.push(`A try after clearing ${at}`);
    const pass = h.tries.indexOf('-');
    if (pass >= 0 && pass < h.tries.length - 1) errors.push(`A try after passing ${at}`);
    for (const t of h.tries) {
      if (out && t !== '-') { errors.push(`A try at ${at} after being eliminated`); break; }
      if (t === 'O') run = 0;
      else if (t === 'X' && ++run >= limit) out = true;
    }
  }
  return errors;
}

/**
 * Highest bar cleared. Ties: fewest tries at that height, then fewest failures.
 * Still tied for 1st: a jump-off when enabled, else shared 1st. Other places stay shared.
 */
export function rankHeight(results: HeightResult[], opts: { jumpOff?: boolean; final?: boolean; failuresToEliminate?: number } = {}): HeightPlacing[] {
  const rows = results.map((r) => ({ r, s: summariseHeights(r.heights, opts.failuresToEliminate) }));
  const valid = rows.filter((x) => !x.r.status && x.s.bestCm != null);
  type Row = (typeof rows)[number];
  const cmp = (a: Row, b: Row) => b.s.bestCm! - a.s.bestCm! || a.s.triesAtBest! - b.s.triesAtBest! || a.s.failures - b.s.failures;
  const ranked = placesInOrder([...valid].sort(cmp), cmp);

  // A jump-off splits only a tie for 1st, using the order it produced.
  const first = ranked.filter((x) => x.place === 1);
  let jumpOffDue = false;
  if (opts.jumpOff && first.length > 1) {
    if (first.every((x) => x.item.r.jumpOffPlace != null)) {
      const byJo = (a: Row, b: Row) => a.r.jumpOffPlace! - b.r.jumpOffPlace!;
      const order = placesInOrder(first.map((x) => x.item).sort(byJo), byJo);
      order.forEach((o, i) => { first[i].item = o.item; first[i].place = o.place; first[i].tied = o.tied; });
    } else jumpOffDue = true;
  }

  const placed = ranked.map(({ item, place, tied }): HeightPlacing => ({
    entryId: item.r.entryId, place, tied, status: null, ...item.s,
    jumpOffDue: jumpOffDue && place === 1,
  }));
  const rest = rows.filter((x) => !valid.includes(x)).map(({ r, s }): HeightPlacing => ({
    entryId: r.entryId, place: null, tied: false, ...s, jumpOffDue: false,
    status: r.status ?? (opts.final ? 'NM' : null),
  }));
  return [...placed, ...rest];
}
