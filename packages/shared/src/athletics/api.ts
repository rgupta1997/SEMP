// Request bodies and the draw view shared by the API and the organiser screen.
import { z } from 'zod';
import type { AthleticsEventDef } from './catalogue.js';
import type { SuggestedRound } from './rounds.js';
import type { AthleticsEventOwnSettings, AthleticsEventSettingKey, AthleticsSettings } from './settings.js';
import { ATHLETICS_ENTRY_STATUSES, ATHLETICS_ROUND_TYPES, type AthleticsEntryStatus, type AthleticsRoundStatus, type AthleticsRoundType } from './types.js';

const count = z.number().int().min(0).max(500);

export const athleticsRoundsSchema = z.object({
  rounds: z.array(z.object({
    round_type: z.enum(ATHLETICS_ROUND_TYPES),
    races: z.number().int().min(1).max(60),
    capacity: z.number().int().min(1).max(2000),
    q_by_place: count,
    q_by_performance: count,
    qualifying_mark_cm: z.number().int().positive().max(100000).nullable().optional(),
  })).min(1).max(4),
});

export const athleticsEntryPatchSchema = z.object({
  /** ms for races, cm for field events. */
  seed_value: z.number().int().positive().max(100_000_000).nullable().optional(),
  bib: z.string().trim().max(12).nullable().optional(),
  status: z.enum(ATHLETICS_ENTRY_STATUSES).optional(),
});

export const athleticsDrawSchema = z.object({
  mode: z.enum(['auto', 'seeded', 'random']).default('auto'),
});

export const athleticsPublishSchema = z.object({ published: z.boolean() });

export const athleticsEventTypeSchema = z.object({ event_key: z.string().min(1).max(20) });

export interface AthleticsEntryView {
  id: string;
  user_id: string | null;
  /** Athlete, or the squad's name for a relay. */
  name: string;
  team_entry_id: string;
  team_name: string;
  org_name: string;
  seed_value: number | null;
  bib: string | null;
  status: AthleticsEntryStatus;
}

export interface AthleticsSlotView {
  result_id: string; entry_id: string; lane: number | null; start_order: number | null;
  /** Set once the race is locked. */
  place: number | null; status: string | null; qualified: 'Q' | 'q' | null;
  /** Official time (ms) or best mark (cm). */
  mark: number | null;
  /** Jumps: wind of the best jump (tenths of m/s), once official. */
  mark_wind: number | null;
  /** Field events, once official: every attempt in order (marks, fouls, passes, or tries at each height). */
  attempts: Array<{ seq: number; outcome: string; cm: number | null; height_cm: number | null; wind_tenths: number | null }>;
  /** Relays: once official, who ran each leg; before, the named runners and reserves (leg 5 on). */
  legs?: Array<{ leg_no: number; name: string; user_id?: string }>;
  /** Later rounds: this athlete's official result in the round before, which seeded this one. */
  prev: { mark: number | null; qualified: 'Q' | 'q' | null } | null;
}

export interface AthleticsHeatView {
  id: string;
  heat_no: number;
  fixture_id: string;
  label: string;
  scheduled_at: string | null;
  scorecard_status: string | null;
  status: string;
  /** Was official, reopened for a correction: its result is not shown as final. */
  under_review: boolean;
  /** Race wind (tenths of m/s), once official. */
  wind_tenths: number | null;
  /** High jump and pole vault: the bar heights, in order. */
  heights_cm: number[];
  slots: AthleticsSlotView[];
}

export interface AthleticsRoundView {
  id: string;
  sequence: number;
  round_type: AthleticsRoundType;
  races: number;
  capacity: number;
  q_by_place: number;
  q_by_performance: number;
  qualifying_mark_cm: number | null;
  seeding_mode: string | null;
  status: AthleticsRoundStatus;
  heats: AthleticsHeatView[];
}

export interface AthleticsDrawView {
  /** Null: the discipline isn't a known athletics event yet; pick one. */
  event: AthleticsEventDef | null;
  /** The event can be picked here (event-owned discipline). */
  canPickEvent: boolean;
  settings: AthleticsSettings;
  entries: AthleticsEntryView[];
  /** Squad athletes (or relay squads) not entered yet. */
  notEntered: number;
  rounds: AthleticsRoundView[];
  /** This event's own points settings (organisers only use it). */
  event_points: { counts: boolean; table: number[] | null };
  /** This event's own settings (missing keys: same as all events), and the keys that apply to it. */
  event_settings: { own: AthleticsEventOwnSettings; keys: AthleticsEventSettingKey[]; championship: Pick<AthleticsSettings, AthleticsEventSettingKey> };
  suggested: SuggestedRound[];
  /** Relays, organisers only: each team's squad by entry id, to name runners from. */
  squads?: Record<string, Array<{ user_id: string; name: string }>>;
}

/** One race in an athlete's own match lists (My matches, My Game). */
export interface MyRace {
  td_id: string;
  /** "Lane 4" or "Order 3", null before the start list has one. */
  lane: number | null; order: number | null;
  relay: boolean;
  /** Relays: whether this person ran a leg; null for individual events. */
  ran: boolean | null;
  /** Relays: the leg this person is named for (1-4), or a named reserve. */
  leg: number | null; reserve: boolean;
  official: boolean;
  /** Filled once official, and only for someone who took part (a relay reserve gets none). */
  place: number | null; mark: string | null; status: string | null; qualified: 'Q' | 'q' | null;
}
