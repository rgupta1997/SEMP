// Locking a race and moving the event on: what a race needs before it locks, who
// qualifies from a finished round, the next round's start lists, and a final's points.
import type { AthleticsEventDef } from './catalogue.js';
import { rankHeat, toDistanceAttempts, toHeightRows, type HeatPlacing, type HeatRow, type RankHeatOptions } from './heat.js';
import { athleticsPlacePoints, type PointsRule } from './points.js';
import { rankHeight } from './rank.js';
import { drawLanes, serpentine, shuffle } from './seeding.js';
import type { StartSlot } from './startlists.js';
import { ATHLETICS_RELAY } from './catalogue.js';
import type { QualifierMark, Rng } from './types.js';

export interface NamedHeatRow extends HeatRow {
  name: string;
  /** Relays: runners picked for the legs. */
  legs?: number;
}

/** Why a race can't lock yet, one line each. Empty when it can. */
export function lockProblems(event: AthleticsEventDef, rows: NamedHeatRow[]): string[] {
  const missing = rows.filter((r) => !r.status && (event.group === 'track' ? r.value == null : r.attempts.length === 0));
  if (rows.length && missing.length === rows.length) return ['Nobody has a result yet, so there is nothing to make official.'];
  const list = (rs: NamedHeatRow[]) => rs.slice(0, 3).map((r) => r.name).join(', ') + (rs.length > 3 ? ` and ${rs.length - 3} more` : '');
  const out = missing.length ? [`No result for ${list(missing)}. Enter one, or mark them DNS or DQ.`] : [];
  // A relay's place is credited to its runners, so a team that ran needs all its legs named.
  if (event.scoringType === 'TIME_ASC_TEAM') {
    const short = rows.filter((r) => !r.status && r.value != null && (r.legs ?? 0) < ATHLETICS_RELAY.legs);
    if (short.length) out.push(`Pick all ${ATHLETICS_RELAY.legs} runners for ${list(short)}.`);
  }
  return out;
}

/** Places once the race is over: a jumper or thrower with no valid mark is NM. */
export function finalPlacings(event: AthleticsEventDef, rows: HeatRow[], opts: RankHeatOptions): Map<string, HeatPlacing> {
  return rankHeat(event, rows, { ...opts, final: true });
}

// ---------- Qualifiers ----------

export interface QualifyRule {
  /** Q: top K in each race. */
  byPlace: number;
  /** q: next M best across the round. With a qualifying mark: tops the mark-qualifiers up to this many. */
  byPerformance: number;
  /** Field qualifying: everyone reaching this goes through (Q). */
  markCm: number | null;
}

export interface RoundQualifiers {
  marks: Map<string, QualifierMark>;
  /** Best first: Q by their race place, then q by performance. Seeds the next round. */
  ordered: string[];
  /** Tied for the last place and there was no room for all: these got in by drawing lots. */
  byLots: string[];
  /** ...and these lost the draw. */
  lostLots: string[];
}

type Perf = { entryId: string; key: number[] };
const cmpKey = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? Infinity) - (b[i] ?? Infinity);
    if (d) return d;
  }
  return 0;
};

/**
 * Who goes through from a finished round. `room` is the most the next round can hold
 * (lanes x races); a tie for the last q place goes through whole if it fits, else by lots.
 */
export function roundQualifiers(
  event: AthleticsEventDef, races: HeatRow[][], rule: QualifyRule,
  opts: RankHeatOptions & { room: number; rng?: Rng },
): RoundQualifiers {
  const rng = opts.rng ?? Math.random;
  const raced = races.map((rows) => ({ rows, placings: finalPlacings(event, rows, opts) }));
  const all = raced.flatMap((r) => r.rows);
  // Comparable performance across races, lower is better.
  let keyOf: (entryId: string) => number[];
  if (event.group === 'track') {
    const shown = new Map(raced.flatMap((r) => [...r.placings.values()]).map((p) => [p.entryId, p.best]));
    const raw = new Map(all.map((r) => [r.entryId, r.value]));
    keyOf = (id) => [shown.get(id) ?? Infinity, ...(opts.thousandths ? [raw.get(id) ?? Infinity] : [])];
  } else if (event.scoringType === 'DISTANCE_BEST') {
    const series = new Map(all.map((r) => [r.entryId, toDistanceAttempts(r.attempts).flatMap((a) => (a.outcome === 'mark' ? [-a.cm] : [])).sort((x, y) => x - y)]));
    keyOf = (id) => series.get(id) ?? [];
  } else {
    // Heights across groups: one combined ranking (height, then tries, then failures).
    const combined = new Map(rankHeight(all.map((r) => ({ entryId: r.entryId, heights: toHeightRows(r.attempts), status: r.status }))).map((p) => [p.entryId, p.place]));
    keyOf = (id) => [combined.get(id) ?? Infinity];
  }
  const placed = (p: HeatPlacing) => p.place != null && !p.status;

  const marks = new Map<string, QualifierMark>();
  const raceOf = new Map<string, number>();
  raced.forEach((r) => {
    for (const p of r.placings.values()) {
      raceOf.set(p.entryId, p.place ?? Infinity);
      if (!placed(p)) continue;
      if (p.place! <= rule.byPlace) marks.set(p.entryId, 'Q');
      if (rule.markCm != null && event.group === 'field' && (p.best ?? 0) >= rule.markCm) marks.set(p.entryId, 'Q');
    }
  });

  const pool: Perf[] = raced.flatMap((r) => [...r.placings.values()]).filter((p) => placed(p) && !marks.has(p.entryId))
    .map((p) => ({ entryId: p.entryId, key: keyOf(p.entryId) })).sort((a, b) => cmpKey(a.key, b.key));
  let spots = rule.markCm != null && event.group === 'field' ? Math.max(0, rule.byPerformance - marks.size) : rule.byPerformance;
  const byLots: string[] = [];
  const lostLots: string[] = [];
  let i = 0;
  while (spots > 0 && i < pool.length) {
    const group = pool.slice(i).filter((x) => cmpKey(x.key, pool[i].key) === 0);
    if (group.length <= spots || marks.size + group.length <= opts.room) {
      group.forEach((x) => marks.set(x.entryId, 'q'));
      spots -= Math.min(spots, group.length);
      i += group.length;
    } else {
      const drawn = shuffle(group.map((x) => x.entryId), rng);
      drawn.slice(0, spots).forEach((id) => { marks.set(id, 'q'); byLots.push(id); });
      lostLots.push(...drawn.slice(spots));
      spots = 0;
    }
  }

  const Qs = [...marks].filter(([, m]) => m === 'Q').map(([id]) => id)
    .sort((a, b) => (raceOf.get(a)! - raceOf.get(b)!) || cmpKey(keyOf(a), keyOf(b)));
  const qs = [...marks].filter(([, m]) => m === 'q').map(([id]) => id).sort((a, b) => cmpKey(keyOf(a), keyOf(b)));
  return { marks, ordered: [...Qs, ...qs], byLots, lostLots };
}

// ---------- Next round ----------

/**
 * Later rounds: qualifiers dealt serpentine into the races (best first), then lanes by
 * seed group (3-6, 7-8, 1-2 on 8). Without lanes, and in field finals, the order is drawn.
 */
export function drawLaterRound(bestFirst: string[], opts: { races: number; laneBased: boolean; lanes: number; rng?: Rng }): StartSlot[][] {
  const rng = opts.rng ?? Math.random;
  const races = serpentine(bestFirst, Math.max(1, Math.min(opts.races, bestFirst.length)));
  const biggest = Math.max(0, ...races.map((r) => r.length));
  if (opts.laneBased && biggest > opts.lanes) throw new Error(`${biggest} qualifiers in one race but only ${opts.lanes} lanes. Add a race to this round.`);
  return races.map((ids) => {
    if (!opts.laneBased) return shuffle(ids, rng).map((entryId, i) => ({ entryId, lane: null, order: i + 1 }));
    const lanes = drawLanes(ids, opts.lanes, rng);
    return ids.map((entryId) => ({ entryId, lane: lanes.get(entryId)!, order: 0 }))
      .sort((a, b) => a.lane! - b.lane!).map((s, i) => ({ ...s, order: i + 1 }));
  });
}

// ---------- A final's points ----------

export interface FinalUnit { entryId: string; orgId: string; unitId: string | null }

/** One row per contingent, the shape every ranking event writes to live_state.eventStandings. */
export interface EventStandingRow { orgId: string; unitId: string | null; points: number; gold: number; silver: number; bronze: number }

export function finalEventStandings(event: AthleticsEventDef, placings: Map<string, HeatPlacing>, units: FinalUnit[], rule: PointsRule): EventStandingRow[] {
  const list = [...placings.values()];
  const points = athleticsPlacePoints(list, rule, { relay: event.scoringType === 'TIME_ASC_TEAM' });
  const rows = new Map<string, EventStandingRow>();
  for (const u of units) {
    const p = placings.get(u.entryId);
    if (!p || p.place == null || p.status) continue;
    const key = `${u.orgId}|${u.unitId ?? ''}`;
    const row = rows.get(key) ?? { orgId: u.orgId, unitId: u.unitId, points: 0, gold: 0, silver: 0, bronze: 0 };
    row.points = Math.round((row.points + (points.get(u.entryId) ?? 0)) * 100) / 100;
    if (p.place === 1) row.gold++;
    else if (p.place === 2) row.silver++;
    else if (p.place === 3) row.bronze++;
    rows.set(key, row);
  }
  return [...rows.values()].filter((r) => r.points > 0 || r.gold || r.silver || r.bronze);
}
