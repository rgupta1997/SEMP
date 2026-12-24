// Who runs in which heat, and in which lane.
import { ATHLETICS_DEFAULTS, type Rng } from './types.js';

export function shuffle<T>(items: T[], rng: Rng = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Deal best-first ids into heats in a snake: heats 1, 2, 3, then 3, 2, 1, and so on. */
export function serpentine<T>(bestFirst: T[], heats: number): T[][] {
  const out: T[][] = Array.from({ length: Math.max(1, heats) }, () => []);
  bestFirst.forEach((x, i) => {
    const pass = Math.floor(i / out.length);
    const pos = i % out.length;
    out[pass % 2 === 0 ? pos : out.length - 1 - pos].push(x);
  });
  return out;
}

export interface SeedEntry { entryId: string; /** Seed time (ms) or mark (cm); null when not given. */ seed: number | null }
export type SeedMode = 'seeded' | 'random';

/**
 * Round 1: seed by entry marks when at least half the entries gave one, else a random draw.
 * Unseeded entries take the remaining spots at random. `lowerIsBetter` for times.
 */
export function seedFirstRound(entries: SeedEntry[], heats: number, opts: { lowerIsBetter: boolean; rng?: Rng; mode?: SeedMode | 'auto' }): { heats: string[][]; mode: SeedMode } {
  const rng = opts.rng ?? Math.random;
  const seeded = entries.filter((e) => e.seed != null);
  const mode: SeedMode = opts.mode && opts.mode !== 'auto'
    ? opts.mode
    : seeded.length > 0 && seeded.length * 2 >= entries.length ? 'seeded' : 'random';
  if (mode === 'random') return { heats: serpentine(shuffle(entries, rng).map((e) => e.entryId), heats), mode };
  const sorted = shuffle(seeded, rng).sort((a, b) => (opts.lowerIsBetter ? a.seed! - b.seed! : b.seed! - a.seed!));
  const unseeded = shuffle(entries.filter((e) => e.seed == null), rng);
  return { heats: serpentine([...sorted, ...unseeded].map((e) => e.entryId), heats), mode };
}

/**
 * Lane groups, best seeds first. On 8 lanes: 3-6, then 7-8, then 1-2.
 * Generally: the middle four, then the outer lanes in pairs, outside before inside.
 */
export function laneGroups(lanes: number = ATHLETICS_DEFAULTS.lanes): number[][] {
  const all = Array.from({ length: lanes }, (_, i) => i + 1);
  const centre = (lanes + 1) / 2;
  const middle = [...all].sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre) || a - b).slice(0, Math.min(4, lanes)).sort((a, b) => a - b);
  const outer = all.filter((l) => !middle.includes(l) && l > centre);
  const inner = all.filter((l) => !middle.includes(l) && l < centre).reverse();
  const groups = [middle];
  for (let i = 0; i < Math.max(outer.length, inner.length); i += 2) {
    if (outer.slice(i, i + 2).length) groups.push(outer.slice(i, i + 2));
    if (inner.slice(i, i + 2).length) groups.push(inner.slice(i, i + 2).sort((a, b) => a - b));
  }
  return groups;
}

/** Later rounds: seeds draw lots within their lane group. Returns entryId -> lane. */
export function drawLanes(bestFirst: string[], lanes: number = ATHLETICS_DEFAULTS.lanes, rng: Rng = Math.random): Map<string, number> {
  if (bestFirst.length > lanes) throw new Error(`${bestFirst.length} athletes for ${lanes} lanes`);
  const out = new Map<string, number>();
  let i = 0;
  for (const group of laneGroups(lanes)) {
    const who = bestFirst.slice(i, i + group.length);
    const free = shuffle(group, rng);
    who.forEach((id, j) => out.set(id, free[j]));
    i += group.length;
    if (i >= bestFirst.length) break;
  }
  return out;
}

/** Round 1 without seeds: any lane, drawn at random. */
export function randomLanes(ids: string[], lanes: number = ATHLETICS_DEFAULTS.lanes, rng: Rng = Math.random): Map<string, number> {
  if (ids.length > lanes) throw new Error(`${ids.length} athletes for ${lanes} lanes`);
  const free = shuffle(Array.from({ length: lanes }, (_, i) => i + 1), rng);
  return new Map(ids.map((id, i) => [id, free[i]]));
}
