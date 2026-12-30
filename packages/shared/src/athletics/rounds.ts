// Formats and qualification. The system suggests; the organiser can always override.
import { roundRaceTime } from './marks.js';
import type { DistancePlacing, TimedPlacing } from './rank.js';
import { ATHLETICS_DEFAULTS, type AthleticsRoundType, type AthleticsTiming, type QualifierMark } from './types.js';

/** How an event's races are capped: lanes, a field size, or finalists. */
export type CapacityKind = 'lanes' | 'field_size' | 'field_event';

export interface FormatInput {
  entries: number;
  /** Lanes, field size per race, or finalists. */
  capacity: number;
  kind: CapacityKind;
  /** 3000 m and longer: always one final, however many enter. */
  singleFinal?: boolean;
  /** Per championship. */
  heatsUpToTimes?: number;
  fieldQualifyingAbove?: number;
  finalistsAfterQualifying?: number;
}

export interface SuggestedRound { type: AthleticsRoundType; races: number; size: number }

const heatsFor = (n: number, c: number) => Math.ceil(n / c);

/**
 * N <= C: straight final. C < N <= 4C: heats then a final. Above: heats, semis, final.
 * Field: more than finalists + 4 adds a qualifying round in 2 groups.
 */
export function suggestFormat(input: FormatInput): SuggestedRound[] {
  const { entries: n, capacity: c } = input;
  if (n <= 0 || c <= 0) return [];
  if (input.kind === 'field_event') {
    const above = input.fieldQualifyingAbove ?? ATHLETICS_DEFAULTS.fieldQualifyingAbove;
    if (n <= c + above) return [{ type: 'final', races: 1, size: n }];
    const finalists = input.finalistsAfterQualifying ?? ATHLETICS_DEFAULTS.finalistsAfterQualifying;
    return [{ type: 'qualifying', races: 2, size: Math.ceil(n / 2) }, { type: 'final', races: 1, size: finalists }];
  }
  if (input.singleFinal || n <= c) return [{ type: 'final', races: 1, size: n }];
  const heats = heatsFor(n, c);
  const heatSize = Math.ceil(n / heats);
  if (n <= (input.heatsUpToTimes ?? ATHLETICS_DEFAULTS.heatsUpToTimes) * c) {
    return [{ type: 'heat', races: heats, size: heatSize }, { type: 'final', races: 1, size: c }];
  }
  // Enough semis that the heats can feed them; 2 is the usual minimum.
  const semis = Math.max(2, Math.ceil(heats / 3));
  return [
    { type: 'heat', races: heats, size: heatSize },
    { type: 'semi', races: semis, size: c },
    { type: 'final', races: 1, size: c },
  ];
}

// ---------- Qualification rule ----------

export interface QualificationRule {
  /** Q: top K in each race. */
  byPlace: number;
  /** q: next M best across all races. */
  byPerformance: number;
}

/** heats x K + M must fill the next round exactly. Null when the rule is fine. */
export function qualificationRuleError(rule: QualificationRule, races: number, nextCapacity: number): string | null {
  const { byPlace: k, byPerformance: m } = rule;
  if (![k, m, races, nextCapacity].every((x) => Number.isInteger(x) && x >= 0)) return 'Use whole numbers, 0 or more';
  if (races < 1) return 'There are no races to qualify from';
  const total = races * k + m;
  if (total !== nextCapacity) {
    return `${races} × ${k} by place + ${m} by performance = ${total}, but the next round has ${nextCapacity} places`;
  }
  return null;
}

export interface RaceResult { raceId: string; placings: Array<TimedPlacing | DistancePlacing> }

export interface Qualifiers {
  /** entryId -> how they got through. */
  marks: Map<string, QualifierMark>;
  /** Entries level for the last q spot: advance all if there's room, else draw lots. */
  tieForLast: string[];
  /** Places left for the tied group. */
  spotsForTie: number;
}

type Perf = { entryId: string; key: number[] };

/** Comparable key, lower is better: shown time then thousandths, or a distance series. */
function perfKey(p: TimedPlacing | DistancePlacing, timing: AthleticsTiming, thousandths: boolean): number[] {
  if ('ms' in p) return [roundRaceTime(p.ms!, timing), ...(thousandths ? [p.ms!] : [])];
  return p.series.map((cm) => -cm);
}
const cmpKey = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? Infinity) - (b[i] ?? Infinity);
    if (d) return d;
  }
  return 0;
};

/** Q for places 1..K in each race (ties at K included), then q for the next M best overall. */
export function pickQualifiers(races: RaceResult[], rule: QualificationRule, opts: { timing?: AthleticsTiming; thousandths?: boolean } = {}): Qualifiers {
  const timing = opts.timing ?? ATHLETICS_DEFAULTS.timing;
  const marks = new Map<string, QualifierMark>();
  for (const race of races) {
    for (const p of race.placings) if (p.place != null && p.place <= rule.byPlace) marks.set(p.entryId, 'Q');
  }
  const pool: Perf[] = races.flatMap((r) => r.placings)
    .filter((p) => p.place != null && !marks.has(p.entryId))
    .map((p) => ({ entryId: p.entryId, key: perfKey(p, timing, !!opts.thousandths) }))
    .sort((a, b) => cmpKey(a.key, b.key));

  let spots = rule.byPerformance;
  let tieForLast: string[] = [];
  let i = 0;
  while (spots > 0 && i < pool.length) {
    const group = pool.slice(i).filter((x) => cmpKey(x.key, pool[i].key) === 0);
    if (group.length <= spots) {
      group.forEach((x) => marks.set(x.entryId, 'q'));
      spots -= group.length;
      i += group.length;
    } else {
      tieForLast = group.map((x) => x.entryId);
      break;
    }
  }
  return { marks, tieForLast, spotsForTie: tieForLast.length ? spots : 0 };
}

/**
 * Field qualifying: everyone reaching the qualifying mark goes through (Q); if that's
 * fewer than the finalists, the best other marks top it up (q).
 */
export function pickFieldQualifiers(placings: DistancePlacing[], qualifyingCm: number | null, finalists: number): Qualifiers {
  const marks = new Map<string, QualifierMark>();
  if (qualifyingCm != null) for (const p of placings) if (p.bestCm != null && p.bestCm >= qualifyingCm) marks.set(p.entryId, 'Q');
  const topUp = Math.max(0, finalists - marks.size);
  const rest = pickQualifiers([{ raceId: 'all', placings: placings.filter((p) => !marks.has(p.entryId)) }], { byPlace: 0, byPerformance: topUp });
  rest.marks.forEach((v, k) => marks.set(k, v));
  return { marks, tieForLast: rest.tieForLast, spotsForTie: rest.spotsForTie };
}
