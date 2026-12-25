// Per-championship athletics settings, stored as athletics_settings.config. Every field
// has a default, so an event with no row behaves exactly like the defaults.
import { z } from 'zod';
import { ATHLETICS_DEFAULTS, ATHLETICS_TIMING } from './types.js';
import { ATHLETICS_RELAY, type AthleticsEventDef } from './catalogue.js';
import { ATHLETICS_DEFAULT_POINTS, ATHLETICS_POINTS_PRESETS, SHARED_PLACE_POINTS, STANDINGS_TIE_BREAKS, type PointsRule } from './points.js';

const placeTable = z.array(z.number().min(0).max(1000)).min(1).max(20);
const fieldAttempts = z.number().int().min(1).max(ATHLETICS_DEFAULTS.attemptsMax);
const fieldFinalists = z.number().int().min(2).max(16);

/** Settings one event may set for itself; a missing key means "same as all events". */
export const ATHLETICS_EVENT_SETTING_KEYS = ['timing', 'windEnabled', 'jumpOff', 'fieldAttempts', 'fieldFinalists'] as const;
export type AthleticsEventSettingKey = typeof ATHLETICS_EVENT_SETTING_KEYS[number];
export const athleticsEventOwnSettingsSchema = z.object({
  timing: z.enum(ATHLETICS_TIMING).optional(),
  windEnabled: z.boolean().optional(),
  jumpOff: z.boolean().optional(),
  fieldAttempts: fieldAttempts.optional(),
  fieldFinalists: fieldFinalists.optional(),
});
export type AthleticsEventOwnSettings = z.infer<typeof athleticsEventOwnSettingsSchema>;

/** One event's own points: whether it counts, and its table (null: the championship's). */
export const athleticsEventPointsSchema = z.object({
  counts: z.boolean().default(true),
  table: placeTable.nullable().default(null),
});
export type AthleticsEventPoints = z.infer<typeof athleticsEventPointsSchema>;
/** What the settings keep per event: its points, and any settings it sets for itself. */
const athleticsEventEntrySchema = athleticsEventPointsSchema.extend({ settings: athleticsEventOwnSettingsSchema.default({}) });
export type AthleticsEventEntry = z.infer<typeof athleticsEventEntrySchema>;

export const athleticsSettingsSchema = z.object({
  timing: z.enum(ATHLETICS_TIMING).default(ATHLETICS_DEFAULTS.timing),
  /** Show times to the thousandth instead of sharing the place. */
  thousandths: z.boolean().default(false),
  /** Wind readings are off unless the organiser turns them on. */
  windEnabled: z.boolean().default(false),
  lanes: z.number().int().min(4).max(10).default(ATHLETICS_DEFAULTS.lanes),
  /** A jump-off decides 1st in high jump and pole vault when tied. */
  jumpOff: z.boolean().default(false),
  /** Jumps and throws finals: attempts in all (3: no cut; 4 or 6: the top athletes get more after round 3). */
  fieldAttempts: fieldAttempts.default(ATHLETICS_DEFAULTS.attemptsTotal),
  /** ...and how many athletes get those extra attempts. */
  fieldFinalists: fieldFinalists.default(ATHLETICS_DEFAULTS.finalists),
  /** Relays: reserves each team may name besides its 4 runners. */
  relayReserves: z.number().int().min(0).max(ATHLETICS_RELAY.maxReserves).default(ATHLETICS_RELAY.reserves),
  points: z.object({
    table: placeTable.default([...ATHLETICS_POINTS_PRESETS[ATHLETICS_DEFAULT_POINTS]]),
    sharedPlaces: z.enum(SHARED_PLACE_POINTS).default('split'),
    relayTable: placeTable.nullable().default(null),
    relayMultiplier: z.number().min(0).max(10).default(1),
  }).default({}),
  tieBreaks: z.array(z.enum(STANDINGS_TIE_BREAKS)).max(3).default([...STANDINGS_TIE_BREAKS]),
  /** Per event (tournament discipline id): its own points and settings. Missing: the values above. */
  events: z.record(z.string(), athleticsEventEntrySchema).default({}),
});
export type AthleticsSettings = z.infer<typeof athleticsSettingsSchema>;

/** Stored config (possibly null or partial) -> full settings. Bad values fall back to the defaults. */
export function readAthleticsSettings(config: unknown): AthleticsSettings {
  const parsed = athleticsSettingsSchema.safeParse(config ?? {});
  return parsed.success ? parsed.data : athleticsSettingsSchema.parse({});
}

/** This event's points settings, falling back to the championship's. */
export function eventPoints(s: AthleticsSettings, tdId: string): AthleticsEventPoints {
  const e = s.events[tdId];
  return e ? { counts: e.counts, table: e.table } : { counts: true, table: null };
}

/** The settings that mean something for this kind of event (lanes and points stay championship-wide). */
export function eventSettingKeys(event: Pick<AthleticsEventDef, 'group' | 'scoringType' | 'windApplicable'>): AthleticsEventSettingKey[] {
  const wind: AthleticsEventSettingKey[] = event.windApplicable ? ['windEnabled'] : [];
  if (event.group === 'track') return ['timing', ...wind];
  if (event.scoringType === 'HEIGHT_PROGRESSION') return ['jumpOff'];
  return ['fieldAttempts', 'fieldFinalists', ...wind];
}

/** This event's own settings, limited to the ones that apply to it. */
export function eventOwnSettings(s: AthleticsSettings, tdId: string, event?: Pick<AthleticsEventDef, 'group' | 'scoringType' | 'windApplicable'> | null): AthleticsEventOwnSettings {
  const own = s.events[tdId]?.settings ?? {};
  if (!event) return own;
  const keys = eventSettingKeys(event);
  return Object.fromEntries(Object.entries(own).filter(([k, v]) => v !== undefined && keys.includes(k as AthleticsEventSettingKey)));
}

/** The settings one event runs on: the championship's, with the event's own on top. */
export function settingsForEvent(s: AthleticsSettings, tdId: string, event?: Pick<AthleticsEventDef, 'group' | 'scoringType' | 'windApplicable'> | null): AthleticsSettings {
  return { ...s, ...eventOwnSettings(s, tdId, event) };
}

/** The rule a final of this event scores by: its own table if set, else the championship's. */
export function eventPointsRule(s: AthleticsSettings, tdId: string): PointsRule {
  const own = eventPoints(s, tdId).table;
  return own ? { table: own, sharedPlaces: s.points.sharedPlaces } : athleticsPointsRule(s);
}

export function athleticsPointsRule(s: AthleticsSettings): PointsRule {
  return {
    table: s.points.table,
    sharedPlaces: s.points.sharedPlaces,
    relayTable: s.points.relayTable ?? undefined,
    relayMultiplier: s.points.relayMultiplier,
  };
}
