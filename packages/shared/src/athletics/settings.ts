// Per-championship athletics settings, stored as athletics_settings.config. Every field
// has a default, so an event with no row behaves exactly like the defaults.
import { z } from 'zod';
import { ATHLETICS_DEFAULTS, ATHLETICS_TIMING } from './types.js';
import { ATHLETICS_DEFAULT_POINTS, ATHLETICS_POINTS_PRESETS, SHARED_PLACE_POINTS, STANDINGS_TIE_BREAKS, type PointsRule } from './points.js';

const placeTable = z.array(z.number().min(0).max(1000)).min(1).max(20);

export const athleticsSettingsSchema = z.object({
  timing: z.enum(ATHLETICS_TIMING).default(ATHLETICS_DEFAULTS.timing),
  /** Show times to the thousandth instead of sharing the place. */
  thousandths: z.boolean().default(false),
  /** Wind readings are off unless the organiser turns them on. */
  windEnabled: z.boolean().default(false),
  lanes: z.number().int().min(4).max(10).default(ATHLETICS_DEFAULTS.lanes),
  /** A jump-off decides 1st in high jump and pole vault when tied. */
  jumpOff: z.boolean().default(false),
  points: z.object({
    table: placeTable.default([...ATHLETICS_POINTS_PRESETS[ATHLETICS_DEFAULT_POINTS]]),
    sharedPlaces: z.enum(SHARED_PLACE_POINTS).default('split'),
    relayTable: placeTable.nullable().default(null),
    relayMultiplier: z.number().min(0).max(10).default(1),
  }).default({}),
  tieBreaks: z.array(z.enum(STANDINGS_TIE_BREAKS)).max(3).default([...STANDINGS_TIE_BREAKS]),
});
export type AthleticsSettings = z.infer<typeof athleticsSettingsSchema>;

/** Stored config (possibly null or partial) -> full settings. Bad values fall back to the defaults. */
export function readAthleticsSettings(config: unknown): AthleticsSettings {
  const parsed = athleticsSettingsSchema.safeParse(config ?? {});
  return parsed.success ? parsed.data : athleticsSettingsSchema.parse({});
}

export function athleticsPointsRule(s: AthleticsSettings): PointsRule {
  return {
    table: s.points.table,
    sharedPlaces: s.points.sharedPlaces,
    relayTable: s.points.relayTable ?? undefined,
    relayMultiplier: s.points.relayMultiplier,
  };
}
