// One heat or flight being scored: stored rows -> places, the field-event cut, and the save body.
import { z } from 'zod';
import { ATHLETICS_RELAY, type AthleticsEventDef } from './catalogue.js';
import { distanceFinalists, rankDistance, rankHeight, rankTimed, reverseStandingsOrder, summariseHeights, type HeightRow } from './rank.js';
import type { AthleticsSettings } from './settings.js';
import {
  ATHLETICS_ATTEMPT_OUTCOMES, ATHLETICS_DEFAULTS, ATHLETICS_STATUSES,
  type AthleticsAttemptOutcome, type AthleticsRoundStatus, type AthleticsRoundType, type AthleticsStatus, type DistanceAttempt, type HeightTry,
} from './types.js';

export interface StoredAttempt { seq: number; outcome: AthleticsAttemptOutcome; cm: number | null; height_cm: number | null; wind_tenths: number | null }

export interface HeatRow {
  entryId: string;
  /** Races: the time in ms. Field: derived from the attempts. */
  value: number | null;
  status: AthleticsStatus | null;
  attempts: StoredAttempt[];
  /** High jump and pole vault: place won in a jump-off for 1st (1 = won it). */
  jumpOffPlace?: number | null;
}

export interface HeatPlacing {
  entryId: string;
  place: number | null;
  tied: boolean;
  status: AthleticsStatus | null;
  /** Time shown (ms, rounded for the timing), best mark or best height (cm). */
  best: number | null;
  /** High jump / pole vault. */
  eliminated?: boolean;
  jumpOffDue?: boolean;
}

const bySeq = (a: StoredAttempt, b: StoredAttempt) => a.seq - b.seq;

export function toDistanceAttempts(attempts: StoredAttempt[]): DistanceAttempt[] {
  return [...attempts].sort(bySeq).map((a) => (a.outcome === 'mark' && a.cm ? { outcome: 'mark', cm: a.cm } : a.outcome === 'foul' ? { outcome: 'foul' } : { outcome: 'pass' }));
}

/** Tries in order, grouped by bar height. */
export function toHeightRows(attempts: StoredAttempt[]): HeightRow[] {
  const rows: HeightRow[] = [];
  for (const a of [...attempts].sort(bySeq)) {
    if (a.height_cm == null) continue;
    let row = rows.find((r) => r.cm === a.height_cm);
    if (!row) { row = { cm: a.height_cm, tries: [] }; rows.push(row); }
    row.tries.push(a.outcome as HeightTry);
  }
  return rows.sort((x, y) => x.cm - y.cm);
}

export interface RankHeatOptions { timing: AthleticsSettings['timing']; thousandths: boolean; jumpOff: boolean; final?: boolean }

/** Places within one heat or flight, by the event's scoring type. */
export function rankHeat(event: AthleticsEventDef, rows: HeatRow[], opts: RankHeatOptions): Map<string, HeatPlacing> {
  const out = new Map<string, HeatPlacing>();
  if (event.scoringType === 'TIME_ASC' || event.scoringType === 'TIME_ASC_TEAM') {
    for (const p of rankTimed(rows.map((r) => ({ entryId: r.entryId, ms: r.value, status: r.status })), { timing: opts.timing, thousandths: opts.thousandths })) {
      out.set(p.entryId, { entryId: p.entryId, place: p.place, tied: p.tied, status: p.status, best: p.shownMs });
    }
  } else if (event.scoringType === 'DISTANCE_BEST') {
    for (const p of rankDistance(rows.map((r) => ({ entryId: r.entryId, attempts: toDistanceAttempts(r.attempts), status: r.status })), { final: opts.final })) {
      out.set(p.entryId, { entryId: p.entryId, place: p.place, tied: p.tied, status: p.status, best: p.bestCm });
    }
  } else {
    const placings = rankHeight(rows.map((r) => ({ entryId: r.entryId, heights: toHeightRows(r.attempts), status: r.status, jumpOffPlace: r.jumpOffPlace })), { jumpOff: opts.jumpOff, final: opts.final });
    for (const p of placings) {
      out.set(p.entryId, { entryId: p.entryId, place: p.place, tied: p.tied, status: p.status, best: p.bestCm, eliminated: p.eliminated, jumpOffDue: p.jumpOffDue });
    }
  }
  return out;
}

/** The value stored on the result row: the time as entered, or the best mark or height. */
export function storedValue(event: AthleticsEventDef, row: HeatRow): number | null {
  if (event.group === 'track') return row.value;
  if (event.scoringType === 'DISTANCE_BEST') {
    const marks = row.attempts.filter((a) => a.outcome === 'mark' && a.cm).map((a) => a.cm!);
    return marks.length ? Math.max(...marks) : null;
  }
  return summariseHeights(toHeightRows(row.attempts)).bestCm;
}

/** Wind (tenths of m/s) of the jump that gave the best mark, the first if two tie. Null when not read. */
export function bestMarkWind(attempts: StoredAttempt[]): number | null {
  const marks = attempts.filter((a) => a.outcome === 'mark' && a.cm != null);
  if (!marks.length) return null;
  const best = Math.max(...marks.map((a) => a.cm!));
  return [...marks].sort(bySeq).find((a) => a.cm === best)?.wind_tenths ?? null;
}

/**
 * The bar being jumped now: the lowest height someone still in hasn't finished. Finished at a
 * height means cleared (O), passed (-), out (three failures in a row), or a status. Null when done.
 */
export function currentBarIndex(heights: number[], rows: HeatRow[]): number | null {
  const outAt = (r: HeatRow): number => {
    let run = 0;
    for (const a of [...r.attempts].sort(bySeq)) {
      if (a.height_cm == null) continue;
      run = a.outcome === 'X' ? run + 1 : 0;
      if (run >= ATHLETICS_DEFAULTS.failuresToEliminate) return a.height_cm;
    }
    return Number.POSITIVE_INFINITY;
  };
  const doneAt = (r: HeatRow, h: number) =>
    !!r.status || outAt(r) <= h || r.attempts.some((a) => a.height_cm === h && (a.outcome === 'O' || a.outcome === '-'));
  const i = heights.findIndex((h) => rows.some((r) => !doneAt(r, h)));
  return i < 0 ? null : i;
}

/**
 * Why a status can't go with what is recorded: DNS means no result at all, DNF means no time.
 * DQ may keep a result (it happened, it just doesn't place). Null when it fits.
 */
export function statusConflict(status: AthleticsStatus | null, value: number | null, attempts: number): string | null {
  if (status === 'DNS' && (value != null || attempts > 0)) return 'has a result recorded. Remove it before marking DNS.';
  if (status === 'DNF' && value != null) return 'has a time entered. Clear it before marking DNF.';
  return null;
}

/** Why no more tries can be added for this athlete at this height, or null when they can. */
export function heightTryBlock(attempts: StoredAttempt[], cm: number): string | null {
  const sorted = [...attempts].sort(bySeq);
  let run = 0;
  for (const a of sorted) {
    if (a.height_cm == null) continue;
    run = a.outcome === 'X' ? run + 1 : 0;
    if (run >= ATHLETICS_DEFAULTS.failuresToEliminate) return a.height_cm < cm ? 'Out after three failures in a row' : 'Out: three failures in a row';
  }
  const here = sorted.filter((a) => a.height_cm === cm).map((a) => a.outcome);
  if (here.includes('O')) return 'Cleared. Waiting for the next bar';
  if (here.includes('-')) return 'Passed this height';
  if (here.length >= ATHLETICS_DEFAULTS.triesPerHeight) return `All ${ATHLETICS_DEFAULTS.triesPerHeight} tries used at this height`;
  return null;
}

// ---------- Jump-off (high jump and pole vault, 1st place only) ----------

export const JUMP_OFF_TRIES = ['O', 'X'] as const;
export type JumpOffTry = (typeof JUMP_OFF_TRIES)[number];

/** The jump-off: its bar heights in order, and each tied athlete's one try at each (null: not yet). */
export const jumpOffSchema = z.object({
  heights_cm: z.array(z.number().int().positive().max(1000)).max(30),
  tries: z.record(z.string().uuid(), z.array(z.enum(JUMP_OFF_TRIES).nullable()).max(30)),
});
export type JumpOff = z.infer<typeof jumpOffSchema>;

/** How far the bar moves between jump-off heights: up after all clear, down after all fail. */
export const jumpOffStepCm = (event: AthleticsEventDef) => (event.key === 'pv' ? 5 : 2);

/**
 * Places from a jump-off between `contenders`, or null until it has a winner. At each height
 * everyone still in tries once: if some clear and some fail, those who failed drop out
 * (later drop-outs rank higher); if all clear or all fail, all stay and the bar moves.
 */
export function jumpOffPlaces(jo: JumpOff | null | undefined, contenders: string[]): Map<string, number> | null {
  if (!jo || contenders.length < 2) return null;
  let left = [...contenders];
  const out: string[][] = [];
  for (let i = 0; i < jo.heights_cm.length && left.length > 1; i++) {
    const tries = left.map((id) => jo.tries[id]?.[i] ?? null);
    if (tries.some((t) => t == null)) return null;
    const cleared = left.filter((_, k) => tries[k] === 'O');
    if (cleared.length === 0 || cleared.length === left.length) continue;
    out.unshift(left.filter((id) => !cleared.includes(id)));
    left = cleared;
  }
  if (left.length !== 1) return null;
  const places = new Map<string, number>([[left[0], 1]]);
  let next = 2;
  for (const group of out) { group.forEach((id) => places.set(id, next)); next += group.length; }
  return places;
}

/** The athletes tied for 1st in a height final, before any jump-off. */
export function jumpOffContenders(event: AthleticsEventDef, rows: HeatRow[], opts: RankHeatOptions): string[] {
  if (event.scoringType !== 'HEIGHT_PROGRESSION' || !opts.jumpOff) return [];
  const p = rankHeat(event, rows.map((r) => ({ ...r, jumpOffPlace: null })), opts);
  const first = [...p.values()].filter((x) => x.place === 1);
  return first.length > 1 ? first.map((x) => x.entryId) : [];
}

/** Rows with their jump-off places attached, once the jump-off has a winner. */
export function applyJumpOff(event: AthleticsEventDef, rows: HeatRow[], jo: JumpOff | null | undefined, opts: RankHeatOptions): HeatRow[] {
  const places = jumpOffPlaces(jo, jumpOffContenders(event, rows, opts));
  return places ? rows.map((r) => (places.has(r.entryId) ? { ...r, jumpOffPlace: places.get(r.entryId)! } : r)) : rows;
}

/** A suggested next jump-off height: one step above the tied height first, then up or down by the step. */
export function nextJumpOffHeight(event: AthleticsEventDef, jo: JumpOff | null | undefined, contenders: string[], tiedCm: number): number {
  const step = jumpOffStepCm(event);
  const heights = jo?.heights_cm ?? [];
  if (!heights.length) return tiedCm + step;
  const i = heights.length - 1;
  const last = heights[i];
  const allFailed = contenders.every((id) => jo?.tries[id]?.[i] === 'X');
  return allFailed ? last - step : last + step;
}

export interface FieldCut {
  /** Everyone still competing has had the attempts before the cut. */
  reached: boolean;
  /** Who gets the extra attempts. */
  finalists: string[];
  /** Order for the extra attempts: reverse standings, leader last. */
  order: string[];
}

/** Jumps and throws final: after 3 attempts the top 8 (ties included) get 3 more. */
export function fieldCut(rows: HeatRow[], startOrder: string[], opts: { finalists?: number; attemptsBeforeCut?: number } = {}): FieldCut {
  const before = opts.attemptsBeforeCut ?? ATHLETICS_DEFAULTS.attemptsBeforeCut;
  const active = rows.filter((r) => !r.status);
  const reached = active.length > 0 && active.every((r) => r.attempts.length >= before);
  const early = rows.map((r) => ({ entryId: r.entryId, status: r.status, attempts: toDistanceAttempts(r.attempts).slice(0, before) }));
  const placings = rankDistance(early);
  const finalists = distanceFinalists(placings, opts.finalists ?? ATHLETICS_DEFAULTS.finalists);
  return { reached, finalists, order: reached ? reverseStandingsOrder(placings, finalists, startOrder) : [] };
}

/** How many attempts each athlete has in this round. */
/** How many attempts each athlete has in this round: a final per the settings, other rounds 3. */
export function attemptsAllowed(roundType: AthleticsRoundType, s?: Pick<AthleticsSettings, 'fieldAttempts'>): number {
  const before = ATHLETICS_DEFAULTS.attemptsBeforeCut;
  return roundType === 'final' ? (s?.fieldAttempts ?? ATHLETICS_DEFAULTS.attemptsTotal) : before;
}

/** The cut options a final uses: extra attempts after round 3 go to the top `fieldFinalists`. */
export const cutOptions = (s: Pick<AthleticsSettings, 'fieldAttempts' | 'fieldFinalists'>) =>
  ({ finalists: s.fieldFinalists, attemptsBeforeCut: Math.min(ATHLETICS_DEFAULTS.attemptsBeforeCut, s.fieldAttempts) });

// ---------- Save body ----------

const attemptSchema = z.object({
  outcome: z.enum(ATHLETICS_ATTEMPT_OUTCOMES),
  cm: z.number().int().positive().max(100000).nullable().optional(),
  height_cm: z.number().int().positive().max(1000).nullable().optional(),
  wind_tenths: z.number().int().min(-200).max(200).nullable().optional(),
});

/** A relay roster: who runs each leg, then the reserves. */
export const relayRosterSchema = z.array(z.object({
  leg_no: z.number().int().min(1).max(ATHLETICS_RELAY.legs + ATHLETICS_RELAY.maxReserves),
  user_id: z.string().uuid(),
})).max(ATHLETICS_RELAY.legs + ATHLETICS_RELAY.maxReserves);

export const heatSaveSchema = z.object({
  heat: z.object({
    wind_tenths: z.number().int().min(-200).max(200).nullable().optional(),
    heights_cm: z.array(z.number().int().positive().max(1000)).max(60).optional(),
    /** High jump and pole vault: the jump-off for 1st; null clears it. */
    jump_off: jumpOffSchema.nullable().optional(),
  }).optional(),
  rows: z.array(z.object({
    result_id: z.string().uuid(),
    /** Races only: ms. */
    value: z.number().int().positive().max(100_000_000).nullable().optional(),
    status: z.enum(ATHLETICS_STATUSES).nullable().optional(),
    status_note: z.string().trim().max(120).nullable().optional(),
    wind_tenths: z.number().int().min(-200).max(200).nullable().optional(),
    /** Replaces the row's attempts. */
    attempts: z.array(attemptSchema).max(80).optional(),
    /** Relays: the whole roster, runners (legs 1-4) and reserves (5 on). */
    legs: relayRosterSchema.optional(),
  })).max(200).default([]),
});
export type HeatSave = z.infer<typeof heatSaveSchema>;
export type HeatRowSave = HeatSave['rows'][number];

// ---------- What the scoring screen reads ----------

export interface HeatScoringRow {
  result_id: string;
  entry_id: string;
  name: string;
  org_name: string;
  bib: string | null;
  lane: number | null;
  start_order: number | null;
  value: number | null;
  status: AthleticsStatus | null;
  status_note: string | null;
  wind_tenths: number | null;
  attempts: StoredAttempt[];
  qualified: 'Q' | 'q' | null;
  /** Relays: runners (legs 1-4) and named reserves (5 on). */
  legs: Array<{ leg_no: number; user_id: string }>;
  /** Relays: who may run. The named runners and reserves once a roster is set, else the whole squad. */
  squad: Array<{ user_id: string; name: string }>;
  /** Relays: true when the organiser named a roster, so only those people can run. */
  named: boolean;
  placing: HeatPlacing;
}

export interface HeatScoringView {
  event: AthleticsEventDef;
  settings: AthleticsSettings;
  discipline_name: string;
  championship_id: string;
  td_id: string;
  round: { id: string; sequence: number; round_type: AthleticsRoundType; status: AthleticsRoundStatus; is_last: boolean };
  heat: { id: string; heat_no: number; label: string; wind_tenths: number | null; heights_cm: number[]; jump_off: JumpOff | null };
  fixture: { id: string; status: string; scorecard_status: string | null; scheduled_at: string | null; under_review: boolean };
  /** The viewer runs this sport: may reopen a locked race. */
  can_reopen: boolean;
  /** Why scoring is closed, if it is. */
  readonly_reason: string | null;
  rows: HeatScoringRow[];
  /** Jumps and throws final only. */
  cut: FieldCut | null;
}
