// Championship points from final placings, and the standings they add up to.
import type { Placing } from './rank.js';

export const ATHLETICS_POINTS_PRESETS = {
  '5-3-1': [5, 3, 1],
  '8-to-1': [8, 7, 6, 5, 4, 3, 2, 1],
} as const satisfies Record<string, readonly number[]>;
export type AthleticsPointsPreset = keyof typeof ATHLETICS_POINTS_PRESETS;
export const ATHLETICS_DEFAULT_POINTS: AthleticsPointsPreset = '5-3-1';

/** split: tied athletes share the points of the places they cover. full: each gets the place's points. */
export const SHARED_PLACE_POINTS = ['split', 'full'] as const;
export type SharedPlacePoints = (typeof SHARED_PLACE_POINTS)[number];

export interface PointsRule {
  table: readonly number[];
  sharedPlaces?: SharedPlacePoints;
  /** Relays: their own table, or the individual table times a multiplier. */
  relayTable?: readonly number[];
  relayMultiplier?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Points per entry. Statuses and unplaced entries score 0. Two tied 2nd on 5-3-1
 * share places 2 and 3: (3 + 1) / 2 = 2 each.
 */
export function athleticsPlacePoints(placings: Placing[], rule: PointsRule, opts: { relay?: boolean } = {}): Map<string, number> {
  const relay = !!opts.relay;
  const table = relay && rule.relayTable ? rule.relayTable : rule.table;
  const times = relay && !rule.relayTable ? (rule.relayMultiplier ?? 1) : 1;
  const at = (place: number) => table[place - 1] ?? 0;
  const counts = new Map<number, number>();
  for (const p of placings) if (p.place != null && !p.status) counts.set(p.place, (counts.get(p.place) ?? 0) + 1);

  const out = new Map<string, number>();
  for (const p of placings) {
    if (p.place == null || p.status) { out.set(p.entryId, 0); continue; }
    const k = counts.get(p.place)!;
    let pts = at(p.place);
    if (k > 1 && (rule.sharedPlaces ?? 'split') === 'split') {
      pts = Array.from({ length: k }, (_, i) => at(p.place! + i)).reduce((a, b) => a + b, 0) / k;
    }
    out.set(p.entryId, round2(pts * times));
  }
  return out;
}

// ---------- Standings ----------

export interface UnitResult {
  /** The scoring unit: team, college, house or department. */
  unitId: string;
  place: number | null;
  points: number;
}

export interface StandingRow { unitId: string; points: number; golds: number; silvers: number; bronzes: number; rank: number; tied: boolean }

export const STANDINGS_TIE_BREAKS = ['golds', 'silvers', 'bronzes'] as const;
export type StandingsTieBreak = (typeof STANDINGS_TIE_BREAKS)[number];

/** Adds every counted final's results per unit. Medals by place, so a shared 1st is two golds. */
export function athleticsStandings(results: UnitResult[], tieBreaks: readonly StandingsTieBreak[] = STANDINGS_TIE_BREAKS): StandingRow[] {
  const rows = new Map<string, Omit<StandingRow, 'rank' | 'tied'>>();
  for (const r of results) {
    const row = rows.get(r.unitId) ?? { unitId: r.unitId, points: 0, golds: 0, silvers: 0, bronzes: 0 };
    row.points = round2(row.points + r.points);
    if (r.place === 1) row.golds++;
    else if (r.place === 2) row.silvers++;
    else if (r.place === 3) row.bronzes++;
    rows.set(r.unitId, row);
  }
  type Row = Omit<StandingRow, 'rank' | 'tied'>;
  const cmp = (a: Row, b: Row) => b.points - a.points || tieBreaks.reduce((d, k) => d || b[k] - a[k], 0);
  const sorted = [...rows.values()].sort(cmp);
  const ranked = sorted.map((r, i) => ({ ...r, rank: i + 1, tied: false }));
  for (let i = 1; i < ranked.length; i++) {
    if (cmp(sorted[i - 1], sorted[i]) === 0) { ranked[i].rank = ranked[i - 1].rank; ranked[i].tied = ranked[i - 1].tied = true; }
  }
  return ranked;
}
