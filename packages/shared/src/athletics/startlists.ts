// Round plans and start lists: what the organiser saves, and the first-round draw.
import { qualificationRuleError, type SuggestedRound } from './rounds.js';
import { drawLanes, randomLanes, seedFirstRound, shuffle, type SeedEntry, type SeedMode } from './seeding.js';
import { ATHLETICS_ROUND_TYPES, type AthleticsRoundType, type Rng } from './types.js';

export interface RoundPlan {
  round_type: AthleticsRoundType;
  races: number;
  /** Athletes the whole round takes (all its races together). */
  capacity: number;
  q_by_place: number;
  q_by_performance: number;
  qualifying_mark_cm?: number | null;
}

/** Suggested rounds -> a plan, with a Q/q rule that fills each next round. */
export function planFromSuggestion(rounds: SuggestedRound[], entries: number): RoundPlan[] {
  return rounds.map((r, i) => {
    const capacity = i === 0 ? Math.max(entries, 1) : r.races * r.size;
    const next = rounds[i + 1];
    if (!next) return { round_type: r.type, races: r.races, capacity, q_by_place: 0, q_by_performance: 0 };
    const nextCap = next.races * next.size;
    // Field qualifying goes through on the mark plus the best others; races fill by place first.
    // An even split of 3+ per race keeps one back for q, e.g. 2 heats into 8: 3 + 2 fastest.
    const even = Math.floor(nextCap / r.races);
    const byPlace = r.type === 'qualifying' ? 0 : nextCap % r.races === 0 && even >= 3 ? even - 1 : even;
    return { round_type: r.type, races: r.races, capacity, q_by_place: byPlace, q_by_performance: nextCap - byPlace * r.races };
  });
}

/** Problems with a plan, one per line. Empty when it can be saved. */
export function roundPlanErrors(plan: RoundPlan[]): string[] {
  const errors: string[] = [];
  if (plan.length === 0) return ['Add at least one round'];
  const last = plan[plan.length - 1];
  if (last.round_type !== 'final') errors.push('The last round must be the final');
  if (last.races !== 1) errors.push('The final is one race');
  plan.forEach((r, i) => {
    const name = ROUND_LABEL[r.round_type];
    if (i > 0 && ATHLETICS_ROUND_TYPES.indexOf(r.round_type) <= ATHLETICS_ROUND_TYPES.indexOf(plan[i - 1].round_type)) {
      errors.push(`${name} can't come after ${ROUND_LABEL[plan[i - 1].round_type].toLowerCase()}`);
    }
    if (r.races < 1 || r.capacity < 1) errors.push(`${name}: needs at least one race and one place`);
    const next = plan[i + 1];
    if (next) {
      const err = r.round_type === 'qualifying' && r.qualifying_mark_cm
        // A qualifying mark can put through any number, so only the top-up is fixed.
        ? (r.q_by_performance <= next.capacity ? null : `${name}: more qualifiers than the ${ROUND_LABEL[next.round_type].toLowerCase()} has places`)
        : qualificationRuleError({ byPlace: r.q_by_place, byPerformance: r.q_by_performance }, r.races, next.capacity);
      if (err) errors.push(`${name}: ${err}`);
    }
  });
  return errors;
}

export const ROUND_LABEL: Record<AthleticsRoundType, string> = {
  qualifying: 'Qualifying', heat: 'Heats', semi: 'Semi-finals', final: 'Final',
};

/** Fixture label for one race of a round: "Heat 2", "Semi-final 1", "Group A", "Final". */
export function raceLabel(type: AthleticsRoundType, raceNo: number, races: number): string {
  if (type === 'final') return 'Final';
  if (type === 'qualifying') return `Group ${String.fromCharCode(64 + raceNo)}`;
  const one = type === 'heat' ? 'Heat' : 'Semi-final';
  return races === 1 ? one : `${one} ${raceNo}`;
}

export interface StartSlot { entryId: string; lane: number | null; order: number }

export interface DrawOptions {
  races: number;
  lowerIsBetter: boolean;
  /** Lane races get lanes; everything else gets a start or jump order. */
  laneBased: boolean;
  lanes: number;
  mode?: SeedMode | 'auto';
  rng?: Rng;
}

/**
 * First round: deal entries into races (serpentine by seed, or at random), then give each
 * race its lanes (seeds take the middle lanes) or a random order.
 */
export function drawFirstRound(entries: SeedEntry[], opts: DrawOptions): { mode: SeedMode; races: StartSlot[][] } {
  const rng = opts.rng ?? Math.random;
  const { heats, mode } = seedFirstRound(entries, opts.races, { lowerIsBetter: opts.lowerIsBetter, rng, mode: opts.mode });
  const biggest = Math.max(0, ...heats.map((h) => h.length));
  if (opts.laneBased && biggest > opts.lanes) {
    throw new Error(`${biggest} athletes in one race but only ${opts.lanes} lanes. Add a race.`);
  }
  const races = heats.map((ids) => {
    if (!opts.laneBased) return shuffle(ids, rng).map((entryId, i) => ({ entryId, lane: null, order: i + 1 }));
    const lanes = mode === 'seeded' ? drawLanes(ids, opts.lanes, rng) : randomLanes(ids, opts.lanes, rng);
    return ids.map((entryId) => ({ entryId, lane: lanes.get(entryId)!, order: 0 }))
      .sort((a, b) => a.lane! - b.lane!)
      .map((s, i) => ({ ...s, order: i + 1 }));
  });
  return { mode, races };
}
