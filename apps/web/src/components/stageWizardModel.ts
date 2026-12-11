import {
  DEFAULT_LEAGUE_LABEL, KNOCKOUT_POOL_MAX_RANK, stagePoolName, defaultGroupRanking, isReservedRoundLabel, markLastEntries, planDraftPool,
  resolveLastEntries, suggestByes, type DraftPoolEntrant, type PoolReachPoints, type StandingsTiebreaker,
} from '@semp/shared';

// The stage wizard's draft model: an arbitrary-depth stage tree (a pool stage whose branches feed a
// knockout or ANOTHER pool stage). Mirrors apps/api/.../stage-orchestrator.ts; the wire format is
// packages/shared/src/stage-config.ts. Pure, so the step list and checks are unit-tested.

export interface TokenEntrant { token: string; label: string }

export interface KnockoutDraft {
  type: 'knockout';
  eliminationType: 'single' | 'double'; // always 'single' in this UI - double isn't implemented server-side yet
  seeding: 'auto' | 'manual';
  thirdPlaceMatch: boolean;
  manualPairs: Array<{ home: string | null; away: string | null }>;
  /** Null = one bracket. Otherwise knockout pools: ordered teams, each with the round it starts in. */
  pools: PoolDraft[] | null;
  /** Names for rounds 1, 2, ...; blank = the default name. Pools only. */
  roundNames: string[];
  /** What the pools send on (rank 1 = pool winner, 2 = runner-up). Pools only. */
  branches: BranchDraft[];
  /** Null = pool matches count as any other match. Pools only. */
  reachPoints: PoolReachPoints | null;
}
/** entryRound may be LAST_ROUND_ENTRY: "plays the pool's last match", resolved when planned. */
export interface PoolDraft { entrants: DraftPoolEntrant[] }
export interface GroupDraft {
  type: 'group';
  numGroups: number;
  doubleRound: boolean;
  tiebreakers: StandingsTiebreaker[];
  /** Null = the discipline's ranking from the Point System, or the sport default. */
  points: { win: number; draw: number; loss: number } | null;
  branches: BranchDraft[];
}
export interface BranchDraft {
  id: string;
  label: string;
  rankFrom: number;
  rankTo: number;
  childStage: StageNodeDraft;
}
export type StageNodeDraft = GroupDraft | KnockoutDraft;
export type PooledDraft = KnockoutDraft & { pools: PoolDraft[] };

let nextLocalId = 1;
const newId = () => `n-${nextLocalId++}`;

export const DEFAULT_KNOCKOUT_POOLS = 2;
export const newKnockout = (): KnockoutDraft => ({ type: 'knockout', eliminationType: 'single', seeding: 'auto', thirdPlaceMatch: false, manualPairs: [], pools: null, roundNames: [], branches: [], reachPoints: null });
export const newKnockoutPools = (count = DEFAULT_KNOCKOUT_POOLS): KnockoutDraft => ({ ...newKnockout(), pools: Array.from({ length: count }, () => ({ entrants: [] })) });
export const newGroup = (sport?: string | null, numGroups = 2): GroupDraft => ({
  type: 'group', numGroups, doubleRound: false, tiebreakers: defaultGroupRanking(sport).tiebreakers, points: null, branches: [],
});
export const newBranch = (label: string, rankFrom = 1, rankTo = 1, childStage: StageNodeDraft = newKnockout()): BranchDraft =>
  ({ id: newId(), label, rankFrom, rankTo, childStage });

export const poolLetterOf = (pool: number) => String.fromCharCode(64 + pool);
export const isPooled = (node: StageNodeDraft): node is PooledDraft => node.type === 'knockout' && !!node.pools;
export const isPow2 = (n: number) => n >= 2 && (n & (n - 1)) === 0;
export const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
/** How many pools a stage has (a plain bracket is one). */
export const poolCountOf = (node: StageNodeDraft) => (node.type === 'group' ? Math.max(1, node.numGroups) : node.pools ? node.pools.length : 1);
/** Stages that send teams on: pools of either kind. */
export const canBranch = (node: StageNodeDraft): node is GroupDraft | PooledDraft => node.type === 'group' || isPooled(node);

// A stage's pool names: "Pool A" at the top; a later stage uses its branch name, as the server does.
export const poolNamer = (stageName: string | undefined, numGroups: number) => (pool: number) =>
  stagePoolName(pool, stageName == null ? undefined : { name: stageName, numGroups });

// The qualifier tokens a branch feeds into its childStage: rank-major, pool-minor ("A1","B1","A2",...),
// the same order stage-orchestrator.ts's qualifierLabels produces, so labels match the generated draw.
export function qualifierEntrants(branch: BranchDraft, numGroups: number, knockoutPools = false, poolName = poolNamer(undefined, numGroups)): TokenEntrant[] {
  const out: TokenEntrant[] = [];
  for (let rank = branch.rankFrom; rank <= branch.rankTo; rank++) {
    for (let pool = 1; pool <= numGroups; pool++) {
      const token = `${poolLetterOf(pool)}${rank}`;
      const label = knockoutPools ? `${rank === 1 ? 'Winner' : 'Runner-up'} of ${poolName(pool)}` : `${ordinal(rank)} in ${poolName(pool)}`;
      out.push({ token, label });
    }
  }
  return out;
}

/** "Top 2 of each pool", "Pool winners", "3rd to 4th of each pool": who a branch takes, in words. */
export function describeQualifiers(branch: Pick<BranchDraft, 'rankFrom' | 'rankTo'>, parent: StageNodeDraft): string {
  const { rankFrom: a, rankTo: b } = branch;
  if (isPooled(parent)) {
    const each = parent.pools.length > 1;
    if (a <= 1 && b >= 2) return each ? 'Pool winners and runners-up' : 'The winner and runner-up';
    if (a >= 2) return each ? 'Pool runners-up' : 'The runner-up';
    return each ? 'Pool winners' : 'The winner';
  }
  const scope = poolCountOf(parent) > 1 ? ' of each pool' : '';
  if (a === 1 && b === 1) return poolCountOf(parent) > 1 ? 'Pool winners' : 'The winner';
  if (a === 1) return `Top ${b}${scope}`;
  if (a === b) return `${ordinal(a)} place${scope}`;
  return `${ordinal(a)} to ${ordinal(b)} place${scope}`;
}

// Rank overlap between sibling branches: two branches taking "1st in Pool A" would both get that team.
function branchOverlap(branches: BranchDraft[], label: string): string | null {
  for (let i = 0; i < branches.length; i++) {
    for (let j = i + 1; j < branches.length; j++) {
      const a = branches[i]; const b = branches[j];
      if (a.rankFrom <= b.rankTo && b.rankFrom <= a.rankTo) {
        return `${label}: "${a.label || 'a stage'}" and "${b.label || 'another stage'}" both take place ${Math.max(a.rankFrom, b.rankFrom)}; each place can only go to one next stage`;
      }
    }
  }
  return null;
}

// Mirrors the server: pools feeding on, or side by side, must not name a round Final / SF / QF.
export const poolsFeedOn = (node: PooledDraft) => node.pools.length > 1 || node.branches.length > 0;

// Planner warnings carry team ids; show the team's name instead.
export const nameTeams = (message: string, entrants: TokenEntrant[]) =>
  entrants.reduce((m, e) => (m.includes(e.token) ? m.split(e.token).join(e.label) : m), message);

function validateKnockoutPools(node: PooledDraft, entrants: TokenEntrant[], label: string, deep: boolean): string | null {
  const listed = node.pools.flatMap((p) => p.entrants.map((e) => e.token));
  const unplaced = entrants.filter((e) => !listed.includes(e.token));
  if (unplaced.length) return `${label}: ${unplaced.length} team${unplaced.length === 1 ? ' is' : 's are'} not in a pool yet (${unplaced.slice(0, 3).map((e) => e.label).join(', ')}${unplaced.length > 3 ? ', ...' : ''})`;
  for (let i = 0; i < node.pools.length; i++) {
    const issue = planDraftPool(node.pools[i].entrants).issues[0];
    if (issue) return `${label}, Pool ${poolLetterOf(i + 1)}: ${nameTeams(issue, entrants)}`;
  }
  if (poolsFeedOn(node)) {
    const reserved = node.roundNames.find((n) => isReservedRoundLabel(n));
    if (reserved) return `${label}: "${reserved.trim()}" is kept for the event's own knockout; name this round differently (e.g. "P.F")`;
  }
  const overlap = branchOverlap(node.branches, label);
  if (overlap) return overlap;
  for (const b of node.branches) {
    if (b.rankTo < b.rankFrom) return `${label} → ${b.label || 'a next stage'}: "to" place must be at least the "from" place`;
    if (b.rankTo > KNOCKOUT_POOL_MAX_RANK) return `${label} → ${b.label || 'a next stage'}: a knockout pool only sends on its winner and runner-up`;
    if (!deep) continue;
    const err = validateNode(b.childStage, qualifierEntrants(b, node.pools.length, true), b.label || 'A next stage');
    if (err) return err;
  }
  return null;
}

/**
 * The first problem in a stage, with its entrants computed from its ancestry (mirrors
 * stage-orchestrator.ts's validateStageTree). `deep: false` checks this stage only.
 */
export function validateNode(node: StageNodeDraft, entrants: TokenEntrant[], label: string, deep = true): string | null {
  if (node.type === 'group') {
    if (entrants.length < node.numGroups * 2) return `${label}: needs at least ${node.numGroups * 2} teams for ${node.numGroups} pool${node.numGroups === 1 ? '' : 's'} (has ${entrants.length})`;
    // No branches = this stage ends the draw (e.g. a final league).
    const poolSize = Math.floor(entrants.length / node.numGroups);
    const overlap = branchOverlap(node.branches, label);
    if (overlap) return overlap;
    for (const b of node.branches) {
      if (b.rankTo < b.rankFrom) return `${label} → ${b.label || 'a next stage'}: "to" place must be at least the "from" place`;
      if (b.rankTo > poolSize) return `${label} → ${b.label || 'a next stage'}: place ${b.rankTo} doesn't exist, pools have ${poolSize} teams`;
      if (!deep) continue;
      const err = validateNode(b.childStage, qualifierEntrants(b, node.numGroups), b.label || 'A next stage');
      if (err) return err;
    }
    return null;
  }
  if (entrants.length < 2) return `${label}: needs at least 2 teams (has ${entrants.length})`;
  if (isPooled(node)) return validateKnockoutPools(node, entrants, label, deep);
  if (node.seeding === 'manual') {
    if (!isPow2(entrants.length)) return `${label}: picking pairings needs 2, 4, 8 or 16... teams (has ${entrants.length}); switch to automatic pairings`;
    if (node.manualPairs.length * 2 !== entrants.length) return `${label}: pairing doesn't match the number of teams`;
    const used = new Set<string>();
    for (const p of node.manualPairs) {
      for (const tok of [p.home, p.away]) {
        if (!tok) continue;
        if (used.has(tok)) return `${label}: "${entrants.find((e) => e.token === tok)?.label ?? tok}" is in more than one pair`;
        used.add(tok);
      }
    }
    const missing = entrants.filter((e) => !used.has(e.token));
    if (missing.length > 0) return `${label}: ${missing.map((m) => m.label).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in a pair yet`;
  }
  return null;
}

/**
 * The saved stage tree (format_config.root) back into the form, so reconfiguring starts from
 * the last setup instead of a blank one. Null when there is nothing usable saved.
 */
export function fromStageNode(node: any, sport?: string | null): StageNodeDraft | null {
  const branches: BranchDraft[] = (Array.isArray(node?.branches) ? node.branches : []).flatMap((b: any) => {
    const child = fromStageNode(b?.childStage, sport);
    return child ? [{ id: newId(), label: b.label ?? '', rankFrom: Number(b.rankFrom) || 1, rankTo: Number(b.rankTo) || 1, childStage: child }] : [];
  });
  if (node?.type === 'knockout') {
    return {
      type: 'knockout',
      eliminationType: node.eliminationType === 'double' ? 'double' : 'single',
      seeding: node.seeding === 'manual' ? 'manual' : 'auto',
      thirdPlaceMatch: !!node.thirdPlaceMatch,
      manualPairs: Array.isArray(node.manualPairs)
        ? node.manualPairs.map((p: any) => ({ home: p?.home ?? null, away: p?.away ?? null }))
        : [],
      pools: Array.isArray(node.pools)
        ? node.pools.map((p: any) => ({
          entrants: markLastEntries((Array.isArray(p?.entrants) ? p.entrants : [])
            .filter((e: any) => typeof e?.token === 'string')
            .map((e: any) => ({ token: e.token, entryRound: Math.max(1, Number(e.entryRound) || 1) }))),
        }))
        : null,
      roundNames: Array.isArray(node.roundNames) ? node.roundNames.map((n: unknown) => String(n ?? '')) : [],
      branches,
      reachPoints: node.reachPoints && Array.isArray(node.reachPoints.rounds)
        ? { rounds: node.reachPoints.rounds.map((n: unknown) => Math.max(0, Number(n) || 0)), winner: Math.max(0, Number(node.reachPoints.winner) || 0) }
        : null,
    };
  }
  if (node?.type !== 'group') return null;
  return {
    type: 'group',
    numGroups: Number(node.numGroups) || 2,
    doubleRound: !!node.doubleRound,
    tiebreakers: Array.isArray(node.tiebreakers) && node.tiebreakers.length ? node.tiebreakers : defaultGroupRanking(sport).tiebreakers,
    points: node.points && typeof node.points === 'object' ? node.points : null,
    branches,
  };
}

// Mirrors generators/groups.ts's snake split, so "slot N" lands in the same pool the server puts it.
export function poolForSlot(slotIndex: number, numGroups: number): number {
  const i = slotIndex - 1;
  const cycle = i % (2 * numGroups);
  return (cycle < numGroups ? cycle : 2 * numGroups - 1 - cycle) + 1;
}

/** Saved pool pins (slot numbers) back into team -> pool. */
export function pinsFromAllocation(allocation: unknown, numGroups: number): Record<string, number> {
  const pins: Record<string, number> = {};
  if (!Array.isArray(allocation)) return pins;
  for (const a of allocation) {
    if (typeof a?.teamId === 'string' && Number(a?.slotIndex) >= 1) pins[a.teamId] = poolForSlot(Number(a.slotIndex), numGroups);
  }
  return pins;
}

/** A draft node in the wire shape stage-config.ts expects. */
export function toStageNode(draft: StageNodeDraft): any {
  const branches = (list: BranchDraft[]) => list.map((b) => ({
    id: b.id, label: b.label || undefined, rankFrom: b.rankFrom, rankTo: b.rankTo, childStage: toStageNode(b.childStage),
  }));
  if (draft.type === 'group') {
    return {
      type: 'group', numGroups: draft.numGroups, doubleRound: draft.doubleRound, tiebreakers: draft.tiebreakers,
      ...(draft.points ? { points: draft.points } : {}),
      branches: branches(draft.branches),
    };
  }
  if (draft.pools) {
    // Trailing blank names fall back to defaults; an inner blank is sent as '' (= default too).
    const names = draft.roundNames.map((n) => n.trim());
    while (names.length && !names[names.length - 1]) names.pop();
    return {
      type: 'knockout', eliminationType: 'single', seeding: 'auto',
      pools: draft.pools.map((p, i) => ({ label: poolLetterOf(i + 1), entrants: resolveLastEntries(p.entrants) })),
      ...(names.length ? { roundNames: names } : {}),
      ...(draft.reachPoints ? { reachPoints: draft.reachPoints } : {}),
      branches: branches(draft.branches),
    };
  }
  return {
    type: 'knockout', eliminationType: draft.eliminationType, seeding: draft.seeding, thirdPlaceMatch: draft.thirdPlaceMatch,
    ...(draft.seeding === 'manual' ? { manualPairs: draft.manualPairs } : {}),
  };
}

// Fills pools in list order: pool A takes the first share, then B, ... (bigger pools first).
export function fillPools(pools: PoolDraft[], entrants: TokenEntrant[]): PoolDraft[] {
  const placed = new Set(pools.flatMap((p) => p.entrants.map((e) => e.token)));
  const left = entrants.filter((e) => !placed.has(e.token));
  const total = placed.size + left.length;
  const out = pools.map((p) => ({ entrants: [...p.entrants] }));
  out.forEach((p, i) => {
    const target = Math.floor(total / out.length) + (i < total % out.length ? 1 : 0);
    while (p.entrants.length < target && left.length) p.entrants.push({ token: left.shift()!.token, entryRound: 1 });
  });
  return out;
}

/** Each pool with the byes it needs to play out (left as is when none work). */
export const withByes = (pools: PoolDraft[]): PoolDraft[] =>
  pools.map((p) => (p.entrants.length >= 2 && planDraftPool(p.entrants).issues.length ? { entrants: suggestByes(p.entrants) ?? p.entrants } : p));

/** Pools the organiser didn't finish, filled in list order; only the pools that took teams get byes. */
export function autoPlacePools(node: PooledDraft, entrants: TokenEntrant[]): PooledDraft {
  const filled = fillPools(node.pools, entrants);
  return { ...node, pools: filled.map((p, i) => (p.entrants.length === node.pools[i].entrants.length ? node.pools[i] : withByes([p])[0])) };
}

/** Teams not yet placed in a knockout pool, in that stage. */
export const unplacedIn = (node: PooledDraft, entrants: TokenEntrant[]) => {
  const placed = new Set(node.pools.flatMap((p) => p.entrants.map((e) => e.token)));
  return entrants.filter((e) => !placed.has(e.token));
};

// ---- Steps: the tree as a flat list, one screen per stage ----

/** Branch indexes from the root: [] is the first stage, [0, 1] the 2nd branch of the 1st branch's stage. */
export type StagePath = number[];

export interface WizardStage {
  path: StagePath;
  node: StageNodeDraft;
  entrants: TokenEntrant[];
  /** "Pools" / "Knockout pools" for the first stage, else the branch name. */
  name: string;
  poolName: (pool: number) => string;
  /** The stage that sends teams here, and which places. Null for the first stage. */
  from: { name: string; stageIndex: number; branchIndex: number; who: string } | null;
}

export const rootStageName = (root: StageNodeDraft) => (root.type === 'group' ? 'Pools' : 'Knockout pools');
const branchName = (b: BranchDraft) => b.label.trim() || DEFAULT_LEAGUE_LABEL;

/** Every stage in play order (breadth first), each with the teams it receives. */
export function listStages(root: StageNodeDraft, rootEntrants: TokenEntrant[]): WizardStage[] {
  const out: WizardStage[] = [{ path: [], node: root, entrants: rootEntrants, name: rootStageName(root), poolName: poolNamer(undefined, poolCountOf(root)), from: null }];
  for (let i = 0; i < out.length; i++) {
    const parent = out[i];
    if (!canBranch(parent.node)) continue;
    parent.node.branches.forEach((b, bi) => {
      const name = branchName(b);
      out.push({
        path: [...parent.path, bi],
        node: b.childStage,
        entrants: qualifierEntrants(b, poolCountOf(parent.node), isPooled(parent.node), parent.poolName),
        name,
        poolName: poolNamer(name, poolCountOf(b.childStage)),
        from: { name: parent.name, stageIndex: i, branchIndex: bi, who: describeQualifiers(b, parent.node) },
      });
    });
  }
  return out;
}

/** The tree as it will be generated: every knockout pool stage with its unplaced teams placed in order. */
export function autoPlaceTree(root: StageNodeDraft, rootEntrants: TokenEntrant[]): StageNodeDraft {
  let out = root;
  for (const s of listStages(root, rootEntrants)) {
    if (isPooled(s.node) && unplacedIn(s.node, s.entrants).length) out = setNodeAt(out, s.path, autoPlacePools(s.node, s.entrants));
  }
  return out;
}

export function nodeAt(root: StageNodeDraft, path: StagePath): StageNodeDraft {
  return path.reduce<StageNodeDraft>((n, bi) => (canBranch(n) ? n.branches[bi].childStage : n), root);
}

/** A copy of the tree with the stage at `path` replaced. */
export function setNodeAt(root: StageNodeDraft, path: StagePath, next: StageNodeDraft): StageNodeDraft {
  if (path.length === 0) return next;
  if (!canBranch(root)) return root;
  const [bi, ...rest] = path;
  return { ...root, branches: root.branches.map((b, i) => (i === bi ? { ...b, childStage: setNodeAt(b.childStage, rest, next) } : b)) };
}

/** Matches a stage will create (teams placed so far, for knockout pools). */
export function stageMatchCount(node: StageNodeDraft, entrants: number): number {
  if (node.type === 'group') {
    const g = Math.max(1, node.numGroups);
    let total = 0;
    for (let i = 0; i < g; i++) {
      const size = Math.floor(entrants / g) + (i < entrants % g ? 1 : 0);
      total += (size * (size - 1)) / 2;
    }
    return total * (node.doubleRound ? 2 : 1);
  }
  if (node.pools) return node.pools.reduce((s, p) => s + Math.max(0, p.entrants.length - 1), 0);
  return Math.max(0, entrants - 1) + (node.thirdPlaceMatch && entrants >= 4 ? 1 : 0);
}

/** A one-bracket knockout's rounds by name, first round first ("Quarter-finals", "Semi-finals", "Final"). */
export function bracketRounds(entrants: number): string[] {
  if (entrants < 2) return [];
  const out: string[] = [];
  for (let size = 2 ** Math.ceil(Math.log2(entrants)); size >= 2; size /= 2) {
    out.push(size === 2 ? 'Final' : size === 4 ? 'Semi-finals' : size === 8 ? 'Quarter-finals' : `Round of ${size}`);
  }
  return out;
}

// ---- Ready-made formats for the first step ----

export type PresetKey = 'pools-knockout' | 'pools-cup-plate' | 'kopools-league' | 'pools-league' | 'custom';

export const PRESETS: ReadonlyArray<{ key: PresetKey; title: string; description: string; flow: string[] }> = [
  { key: 'pools-knockout', title: 'Pools, then a knockout', description: 'Round-robin pools; the top teams play a knockout bracket.', flow: ['Pools', 'Knockout'] },
  { key: 'pools-cup-plate', title: 'Pools, then Cup and Plate', description: 'Top teams play the Cup, the next ones a Plate, so everyone plays on.', flow: ['Pools', 'Cup + Plate'] },
  { key: 'kopools-league', title: 'Knockout pools, then a league', description: 'Each pool is a mini knockout; the pool winners play a final league.', flow: ['Knockout pools', 'League'] },
  { key: 'pools-league', title: 'Pools, then a final league', description: 'Round-robin pools; the pool winners play each other in one table.', flow: ['Pools', 'Final league'] },
  { key: 'custom', title: 'Start from scratch', description: 'One set of pools; add every next stage yourself.', flow: ['Pools', '...'] },
];

/** A sensible pool count: pools of about 4 or more, at most 8. */
export function suggestPoolCount(teams: number, minPoolSize = 3): number {
  for (const g of [8, 4, 2]) if (teams / g >= Math.max(minPoolSize, 2) && teams >= g * 4) return g;
  return teams >= 4 ? (teams >= 2 * minPoolSize ? 2 : 1) : 1;
}

export function presetTree(key: PresetKey, entrants: TokenEntrant[], sport?: string | null): StageNodeDraft {
  const n = entrants.length;
  switch (key) {
    case 'pools-knockout': {
      const g = suggestPoolCount(n);
      return { ...newGroup(sport, g), branches: [newBranch('Knockout', 1, Math.min(2, Math.max(1, Math.floor(n / g))))] };
    }
    case 'pools-cup-plate': {
      const g = suggestPoolCount(n, 4);
      const size = Math.floor(n / Math.max(1, g));
      const plate = size >= 4 ? [newBranch('Plate', 3, 4)] : size >= 3 ? [newBranch('Plate', 3, 3)] : [];
      return { ...newGroup(sport, g), branches: [newBranch('Cup', 1, Math.min(2, size)), ...plate] };
    }
    case 'kopools-league': {
      // Pools start empty: teams the organiser leaves out are placed in order on Generate.
      const count = n >= 16 ? 4 : 2;
      const pooled = newKnockoutPools(count) as PooledDraft;
      return { ...pooled, branches: [newBranch(DEFAULT_LEAGUE_LABEL, 1, 1, newGroup(sport, 1))] };
    }
    case 'pools-league': {
      const g = suggestPoolCount(n);
      return { ...newGroup(sport, g), branches: [newBranch('Final league', 1, 1, newGroup(sport, 1))] };
    }
    default:
      return newGroup(sport, suggestPoolCount(n));
  }
}
