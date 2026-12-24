// One heat or flight being scored: stored rows -> places, the field-event cut, and the save body.
import { z } from 'zod';
import type { AthleticsEventDef } from './catalogue.js';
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
    const placings = rankHeight(rows.map((r) => ({ entryId: r.entryId, heights: toHeightRows(r.attempts), status: r.status })), { jumpOff: opts.jumpOff, final: opts.final });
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
export function attemptsAllowed(roundType: AthleticsRoundType): number {
  return roundType === 'final' ? ATHLETICS_DEFAULTS.attemptsTotal : ATHLETICS_DEFAULTS.attemptsBeforeCut;
}

// ---------- Save body ----------

const attemptSchema = z.object({
  outcome: z.enum(ATHLETICS_ATTEMPT_OUTCOMES),
  cm: z.number().int().positive().max(100000).nullable().optional(),
  height_cm: z.number().int().positive().max(1000).nullable().optional(),
  wind_tenths: z.number().int().min(-200).max(200).nullable().optional(),
});

export const heatSaveSchema = z.object({
  heat: z.object({
    wind_tenths: z.number().int().min(-200).max(200).nullable().optional(),
    heights_cm: z.array(z.number().int().positive().max(1000)).max(60).optional(),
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
    /** Relays: who ran which leg. */
    legs: z.array(z.object({ leg_no: z.number().int().min(1).max(4), user_id: z.string().uuid() })).max(4).optional(),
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
  legs: Array<{ leg_no: number; user_id: string }>;
  /** Relays: the squad to pick legs from. */
  squad: Array<{ user_id: string; name: string }>;
  placing: HeatPlacing;
}

export interface HeatScoringView {
  event: AthleticsEventDef;
  settings: AthleticsSettings;
  discipline_name: string;
  championship_id: string;
  td_id: string;
  round: { id: string; sequence: number; round_type: AthleticsRoundType; status: AthleticsRoundStatus; is_last: boolean };
  heat: { id: string; heat_no: number; label: string; wind_tenths: number | null; heights_cm: number[] };
  fixture: { id: string; status: string; scorecard_status: string | null; scheduled_at: string | null; under_review: boolean };
  /** The viewer runs this sport: may reopen a locked race. */
  can_reopen: boolean;
  /** Why scoring is closed, if it is. */
  readonly_reason: string | null;
  rows: HeatScoringRow[];
  /** Jumps and throws final only. */
  cut: FieldCut | null;
}
