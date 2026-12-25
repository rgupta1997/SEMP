// Sanity checks for typed results: warnings, never blocks, so an unusual real result still saves.
// Ranges are generous (school to elite); world records sit inside the top end.
import type { AthleticsEventDef } from './catalogue.js';
import { formatMetres, formatRaceTime } from './marks.js';

interface Range { min: number; max: number; /** A typical mark, for the "type it like" hint. */ typical: number }

/** Races, in ms. */
const TIME_RANGE: Record<string, Range> = {
  '100m': { min: 9_500, max: 20_000, typical: 11_500 },
  '200m': { min: 19_000, max: 45_000, typical: 23_500 },
  '400m': { min: 43_000, max: 100_000, typical: 52_000 },
  '800m': { min: 100_000, max: 300_000, typical: 125_000 },
  '1500m': { min: 205_000, max: 600_000, typical: 255_000 },
  '3000m': { min: 440_000, max: 1_200_000, typical: 560_000 },
  '5000m': { min: 750_000, max: 2_100_000, typical: 990_000 },
  '10000m': { min: 1_570_000, max: 4_200_000, typical: 2_100_000 },
  '3000m_sc': { min: 470_000, max: 1_300_000, typical: 620_000 },
  '100mh': { min: 12_000, max: 25_000, typical: 15_500 },
  '110mh': { min: 12_800, max: 26_000, typical: 16_000 },
  '400mh': { min: 45_000, max: 110_000, typical: 60_000 },
  '4x100': { min: 36_000, max: 75_000, typical: 46_000 },
  '4x400': { min: 170_000, max: 420_000, typical: 225_000 },
};

/** Jumps and throws, and bar heights, in cm. */
const MARK_RANGE: Record<string, Range> = {
  lj: { min: 300, max: 900, typical: 620 },
  tj: { min: 800, max: 1_830, typical: 1_300 },
  sp: { min: 400, max: 2_350, typical: 1_200 },
  dt: { min: 1_000, max: 7_500, typical: 3_800 },
  jt: { min: 1_500, max: 9_900, typical: 5_000 },
  ht: { min: 1_000, max: 8_700, typical: 4_500 },
  hj: { min: 80, max: 246, typical: 160 },
  pv: { min: 150, max: 630, typical: 340 },
};

/** Largest normal rise of the bar between heights, cm. */
const BAR_STEP: Record<string, number> = { hj: 20, pv: 50 };

/** A warning for a race time that can't be right, or null. */
export function timeWarning(event: AthleticsEventDef, ms: number | null): string | null {
  const r = TIME_RANGE[event.key];
  if (!r || ms == null) return null;
  if (ms < r.min) {
    return r.min >= 60_000
      ? `That's faster than anyone has run a ${event.name}. For minutes, type it like ${formatRaceTime(r.typical, 'fully_automatic')}.`
      : `That's faster than the ${event.name} world record. Check the time.`;
  }
  if (ms > r.max) return `That's very slow for a ${event.name}. Check the time.`;
  return null;
}

/** A warning for a jump or throw that can't be right, or null. */
export function markWarning(event: AthleticsEventDef, cm: number | null): string | null {
  const r = MARK_RANGE[event.key];
  if (!r || cm == null || event.scoringType !== 'DISTANCE_BEST') return null;
  if (cm > r.max) return `${formatMetres(cm)} m is beyond the ${event.name} world record. Check the distance.`;
  if (cm < r.min) return `${formatMetres(cm)} m is very short for a ${event.name}. Check the distance.`;
  return null;
}

/** A warning for a new bar height: out of range, or a much bigger rise than usual. */
export function barWarning(event: AthleticsEventDef, previousCm: number | null, cm: number): string | null {
  const r = MARK_RANGE[event.key];
  if (!r || event.scoringType !== 'HEIGHT_PROGRESSION') return null;
  if (cm > r.max) return `${formatMetres(cm)} m is above the ${event.name} world record.`;
  if (cm < r.min) return `${formatMetres(cm)} m is very low for a ${event.name}.`;
  const step = BAR_STEP[event.key];
  if (previousCm != null && step && cm - previousCm > step) {
    return `That raises the bar by ${formatMetres(cm - previousCm)} m in one go. It usually goes up by ${formatMetres(step)} m or less.`;
  }
  return null;
}

/** A typical time (ms) or mark (cm) for the event, for a box's example text; null for custom events. */
export const typicalMark = (event: AthleticsEventDef): number | null => (TIME_RANGE[event.key] ?? MARK_RANGE[event.key])?.typical ?? null;

/** A typical starting height, for the bar height box's example. */
export const typicalStartHeight = (event: AthleticsEventDef): number => (event.key === 'pv' ? 300 : 150);
