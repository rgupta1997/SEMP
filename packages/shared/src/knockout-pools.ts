import { knockoutRoundLabel } from './enums.js';

// Knockout pools: one or more single-elimination brackets in a stage, where a team
// can join at a later round (a bye, or a seed that waits for the pool final).
//
// A pool is an ordered list of entrants, each with the round it first plays in.
// Round 1 pairs neighbouring round-1 entrants; a match's winner takes the place of
// its pair in the list; each later round pairs the neighbours present then. So the
// list order IS the bracket, top to bottom, and a late entrant meets whoever sits
// next to it. Pure, so the wizard can preview exactly what the API will build.

export interface PoolEntrant {
  /** A team id (first stage) or a qualifier label ("A1") in a later stage. */
  token: string;
  /** 1-based round this entrant first plays in. 1 = no bye. */
  entryRound: number;
}

/** One side of a planned match: an entrant, or the winner of an earlier match in the same pool. */
export type PoolSlot = { entrant: string } | { winnerOf: { round: number; match: number } };

export interface PlannedPoolMatch { home: PoolSlot; away: PoolSlot }

export interface PoolPlan {
  /** rounds[r][m]: match m of round r (both 0-based). The last round holds the pool's one deciding match. */
  rounds: PlannedPoolMatch[][];
  /** Plain-language problems; empty when the pool can be played as listed. */
  issues: string[];
}

/** Placeholder for "winner of the match at this bracket position", kept on the slot so a corrected result can re-route. */
export const POOL_WINNER_PREFIX = 'W:';
export const poolWinnerLabel = (bracketPosition: number) => `${POOL_WINNER_PREFIX}${bracketPosition}`;
export function parsePoolWinnerLabel(label: string | null | undefined): number | null {
  if (!label?.startsWith(POOL_WINNER_PREFIX)) return null;
  const n = Number(label.slice(POOL_WINNER_PREFIX.length));
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** The last match of a pool that feeds a later stage. Never 'Final', so it crowns no one. */
export const POOL_FINAL_ROUND = 'Pool final';

type Unit = { slot: PoolSlot; from: number };

/** Builds a pool's matches from its ordered entrants. Never throws: problems come back as `issues`. */
export function planKnockoutPool(entrants: readonly PoolEntrant[]): PoolPlan {
  const issues: string[] = [];
  if (entrants.length < 2) return { rounds: [], issues: ['A pool needs at least 2 teams'] };
  const seen = new Set<string>();
  for (const e of entrants) {
    if (!Number.isInteger(e.entryRound) || e.entryRound < 1) issues.push(`Entry round must be 1 or later (${e.token})`);
    if (seen.has(e.token)) issues.push(`A team is listed twice (${e.token})`);
    seen.add(e.token);
  }
  if (issues.length) return { rounds: [], issues };

  // Units in bracket order; `from` is the 0-based round a unit is ready to play in.
  let units: Unit[] = entrants.map((e) => ({ slot: { entrant: e.token }, from: e.entryRound - 1 }));
  const rounds: PlannedPoolMatch[][] = [];
  const lastEntry = Math.max(...units.map((u) => u.from));
  for (let r = 0; units.length > 1; r++) {
    const ready = units.filter((u) => u.from <= r);
    if (ready.length % 2 !== 0) {
      // One team left and the rest still waiting: someone was set to join after the pool would end.
      const waiting = units.filter((u) => u.from > r).flatMap((u) => ('entrant' in u.slot ? [{ token: u.slot.entrant, round: u.from + 1 }] : []));
      issues.push(ready.length === 1 && waiting.length
        ? `Only one team is left in Round ${r + 1}, but ${waiting.map((w) => `${w.token} (Round ${w.round})`).join(' and ')} ${waiting.length === 1 ? 'joins' : 'join'} later. Set ${waiting.length === 1 ? 'it' : 'them'} to Round ${r + 1} or "Joins the last match"`
        : `Round ${r + 1} has ${ready.length} teams; it needs an even number`);
      return { rounds, issues };
    }
    if (ready.length === 0) { rounds.push([]); continue; }
    const matches: PlannedPoolMatch[] = [];
    const next: Unit[] = [];
    let pending: Unit | null = null;
    for (const u of units) {
      if (u.from > r) { next.push(u); continue; }
      if (!pending) { pending = u; next.push(u); continue; } // the winner takes the first one's place
      matches.push({ home: pending.slot, away: u.slot });
      next[next.indexOf(pending)] = { slot: { winnerOf: { round: r, match: matches.length - 1 } }, from: r + 1 };
      pending = null;
    }
    rounds.push(matches);
    units = next;
    if (r > lastEntry + entrants.length) break; // defensive: cannot loop forever
  }
  if (rounds.some((m) => m.length === 0)) issues.push('A round has no matches: move a late entry earlier');
  return { rounds, issues };
}

/** Bracket positions for several pools' plans: round by round across pools, as printed fixtures number them. */
export function numberPoolMatches(plans: readonly PoolPlan[]): number[][][] {
  const positions = plans.map((p) => p.rounds.map((): number[] => []));
  let position = 0;
  const rounds = Math.max(0, ...plans.map((p) => p.rounds.length));
  for (let r = 0; r < rounds; r++) {
    plans.forEach((p, i) => (p.rounds[r] ?? []).forEach(() => positions[i][r].push(position++)));
  }
  return positions;
}

/**
 * Round names for a pool's rounds. `custom` wins where given. Otherwise a pool that
 * feeds a later stage, or one of several pools, numbers its rounds and calls the last
 * one the pool final; a lone standalone bracket uses Final / SF / QF by matches left.
 */
export function poolRoundNames(roundCount: number, matchesPerRound: number[], opts: { feedsOn: boolean; custom?: readonly string[] }): string[] {
  return Array.from({ length: roundCount }, (_, r) => {
    const own = opts.custom?.[r]?.trim();
    if (own) return own;
    const last = r === roundCount - 1;
    if (opts.feedsOn) return last ? POOL_FINAL_ROUND : `Round ${r + 1}`;
    // SF / QF only where every round from here halves down to one match (nobody joins later).
    const halves = matchesPerRound.slice(r).every((m, i, rest) => (i === rest.length - 1 ? m === 1 : rest[i + 1] * 2 === m));
    return halves ? knockoutRoundLabel(matchesPerRound[r] * 2) : `Round ${r + 1}`;
  });
}

/** Wizard-only entry round: "plays the pool's last match", whatever round number that turns out to be. */
export const LAST_ROUND_ENTRY = 'last';
export interface DraftPoolEntrant { token: string; entryRound: number | typeof LAST_ROUND_ENTRY }

/** Turns "last match" entries into a round number: one round after the rest of the pool is down to one team. */
export function resolveLastEntries(entrants: readonly DraftPoolEntrant[]): PoolEntrant[] {
  const others = entrants.filter((e): e is PoolEntrant => e.entryRound !== LAST_ROUND_ENTRY);
  if (others.length === entrants.length) return others;
  const last = (others.length >= 2 ? planKnockoutPool(others).rounds.length : 0) + 1;
  return entrants.map((e) => (e.entryRound === LAST_ROUND_ENTRY ? { token: e.token, entryRound: last } : (e as PoolEntrant)));
}

/** Plans a wizard pool. A "last match" team waits until the rest of the pool plans cleanly, never filling a bye. */
export function planDraftPool(entrants: readonly DraftPoolEntrant[]): PoolPlan {
  const others = entrants.filter((e): e is PoolEntrant => e.entryRound !== LAST_ROUND_ENTRY);
  if (others.length < entrants.length && others.length >= 2) {
    const rest = planKnockoutPool(others);
    if (rest.issues.length) return rest;
  }
  return planKnockoutPool(resolveLastEntries(entrants));
}

/** The reverse, for a saved pool: a team that joins in its last round shows as "last match" again. */
export function markLastEntries(entrants: readonly PoolEntrant[]): DraftPoolEntrant[] {
  const plan = planKnockoutPool(entrants);
  const last = plan.rounds.length;
  if (plan.issues.length || last < 2) return [...entrants];
  return entrants.map((e) => (e.entryRound === last ? { token: e.token, entryRound: LAST_ROUND_ENTRY } : e));
}

// Later-round matches where both sides are teams: a bye team meeting another bye team (or a seed) instead of a winner.
const byeClashes = (plan: PoolPlan) => plan.rounds.slice(1).flat().filter((m) => 'entrant' in m.home && 'entrant' in m.away).length;

/**
 * The fewest round-2 byes that make every round even. Teams already set to round 3+
 * or the last match keep their place; byes go below a round-1 pair, from the bottom,
 * so each meets a winner. Null when no number of byes works.
 */
export function suggestByes(entrants: readonly DraftPoolEntrant[]): DraftPoolEntrant[] | null {
  const free = entrants.flatMap((e, i) => (e.entryRound === 1 || e.entryRound === 2 ? [i] : []));
  const build = (byes: Set<number>) => entrants.map((e, i) => (free.includes(i) ? { token: e.token, entryRound: byes.has(i) ? 2 : 1 } : e));
  // Candidate rows for byes, best first: every third row from the bottom (two variants), then the bottom rows.
  const orders = [0, 1].map((offset) => free.filter((_, k) => (free.length - 1 - offset - k) % 3 === 0 && free.length - 1 - offset - k >= 0).reverse())
    .concat([free.slice().reverse()]);
  for (let b = 0; b <= free.length; b++) {
    const options = orders.map((order) => {
      const picks = [...order, ...free.slice().reverse()].filter((v, i, a) => a.indexOf(v) === i).slice(0, b);
      const draft = build(new Set(picks));
      return { draft, plan: planDraftPool(draft) };
    }).filter((o) => o.plan.issues.length === 0);
    if (options.length) return options.sort((x, y) => byeClashes(x.plan) - byeClashes(y.plan))[0].draft;
  }
  return null;
}
