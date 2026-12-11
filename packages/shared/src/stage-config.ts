import { z } from 'zod';
import { DEFAULT_LEAGUE_LABEL, STAGE_DEFAULT_TIEBREAKERS, STANDINGS_TIEBREAKER, isReservedRoundLabel, type StandingsTiebreaker } from './enums.js';
import { planKnockoutPool, type PoolEntrant } from './knockout-pools.js';

// A tournament discipline's draw as an ordered, possibly-branching tree of stages.
// Stage 1 (the tree root) always has real entrants; every stage beyond that is
// generated with slot-label placeholders ("A1", "L3") that get resolved into real
// team ids automatically once the stage that produces them finishes. See
// apps/api/src/modules/fixtures/domain/stage-orchestrator.ts for how the tree is
// turned into fixtures, and stage-resolver.ts for how placeholders get resolved.

export const ELIMINATION_TYPE = ['single', 'double'] as const;
export type EliminationType = (typeof ELIMINATION_TYPE)[number];

export const SEEDING_MODE = ['auto', 'manual'] as const;
export type SeedingMode = (typeof SEEDING_MODE)[number];

// One organiser-specified pairing for a manually-seeded knockout's round 0. A pair
// with one side left null is an explicit bye - the other side auto-advances.
export const manualPairSchema = z.object({
  home: z.string().nullable(),
  away: z.string().nullable(),
}).refine((p) => p.home !== null || p.away !== null, {
  message: 'Each pair needs at least one side filled in',
});
export type ManualPair = z.infer<typeof manualPairSchema>;

export interface KnockoutStage {
  type: 'knockout';
  // Schema accepts 'double'; stage-orchestrator.ts's generateAllStages rejects it at
  // generation time with a clear BusinessRuleError - not implemented in v1.
  eliminationType: EliminationType;
  seeding: SeedingMode;
  // Required, and must cover exactly this stage's expected entrant count, when
  // seeding === 'manual' - enforced by stage-orchestrator.ts's validateStageTree
  // (not here, since the expected count depends on this stage's position in the tree).
  manualPairs?: ManualPair[];
  thirdPlaceMatch?: boolean;
  /**
   * Knockout pools: one bracket per pool, each an ordered entrant list with entry
   * rounds (see knockout-pools.ts). When set, `seeding` and `manualPairs` are unused.
   */
  pools?: KnockoutPool[];
  /** Names for rounds 1, 2, ... ("1st Rd", "P.F"). Unset ones get a default. */
  roundNames?: string[];
  /** What each pool sends on: rank 1 = pool winner, rank 2 = loser of the pool's last match. Pools only. */
  branches?: Branch[];
  /** Pools only: score this stage by the furthest round reached instead of per match won. */
  reachPoints?: PoolReachPoints;
}

/**
 * Points for reaching each pool round. rounds[r] = reached round r + 1 (round names line up
 * the same way); `winner` = won the pool. Only the furthest round counts, not each win.
 */
export interface PoolReachPoints { rounds: number[]; winner: number }

/** Upper bound on one reach value, matching the placing points' range. */
export const POOL_REACH_POINTS_MAX = 1000;
const reachValue = z.number().int().min(0).max(POOL_REACH_POINTS_MAX);
export const poolReachPointsSchema = z.object({ rounds: z.array(reachValue).max(32), winner: reachValue });
/** "Save points only": the wizard's tree; only each pool stage's reachPoints is read from it. */
export const saveStagePointsSchema = z.object({
  config: z.object({ root: z.record(z.unknown()) }),
  /** Only report what would change (matches already played), save nothing. */
  dry_run: z.boolean().optional(),
  /** The organiser agreed that played matches get the new points too. */
  confirm_played: z.boolean().optional(),
});

export interface KnockoutPool {
  label?: string;
  entrants: PoolEntrant[];
}

/** Ranks a knockout pool can send on: its winner and the loser of its last match. */
export const KNOCKOUT_POOL_MAX_RANK = 2;

/** live_state key: slot sides an organiser set by hand ({ home?: true }); never auto-swapped. */
export const MANUAL_SLOTS_KEY = 'manual_slots';
/** live_state key: a qualifier changed after the match started ({ home?: expected team id }). */
export const SLOT_CHANGED_KEY = 'slot_changed';
/** Whether a side's qualifier changed after the match started (see SLOT_CHANGED_KEY). */
export const slotChangedFor = (live: unknown, side: 'home' | 'away'): boolean =>
  !!(live && typeof live === 'object' && (live as Record<string, any>)[SLOT_CHANGED_KEY]?.[side]);

/**
 * A pool's display name. The first stage keeps "Pool A"; a later stage takes its branch's
 * name so it never reads as the first stage's pool: "League" alone, "Super league A" when split.
 */
export function stagePoolName(pool: number, later?: { name?: string | null; numGroups: number }): string {
  const letter = String.fromCharCode(64 + pool);
  if (!later) return `Pool ${letter}`;
  const name = later.name?.trim() || DEFAULT_LEAGUE_LABEL;
  return later.numGroups === 1 ? name : `${name} ${letter}`;
}

export interface Branch {
  // Client-generated, persisted verbatim - only needs to be unique within the tree.
  id: string;
  label?: string; // display only, e.g. "Cup" / "Plate"
  rankFrom: number; // 1-based inclusive
  rankTo: number; // 1-based inclusive, >= rankFrom (checked in stageConfigSchema below)
  childStage: StageNode;
}

export interface GroupStage {
  type: 'group';
  numGroups: number; // >= 1
  doubleRound?: boolean;
  // This stage's own qualification tiebreak order - independent of the
  // championship-level StandingsRule.tiebreakers used for the points table.
  tiebreakers: StandingsTiebreaker[];
  /** Match points for this stage's tables. Unset = the discipline's ranking or the sport default. */
  points?: { win: number; draw: number; loss: number };
  branches: Branch[]; // empty when this stage ends the draw (a final league)
}

export type StageNode = GroupStage | KnockoutStage;

const poolEntrantSchema = z.object({ token: z.string().min(1), entryRound: z.number().int().min(1) });
const knockoutPoolSchema = z.object({ label: z.string().optional(), entrants: z.array(poolEntrantSchema).min(2) });

// Lazy for the same reason as the group schema below: a knockout pool stage can branch.
const knockoutStageSchema: z.ZodType<KnockoutStage, z.ZodTypeDef, unknown> = z.lazy(() => z.object({
  type: z.literal('knockout'),
  eliminationType: z.enum(ELIMINATION_TYPE).default('single'),
  seeding: z.enum(SEEDING_MODE).default('auto'),
  manualPairs: z.array(manualPairSchema).optional(),
  thirdPlaceMatch: z.boolean().optional(),
  pools: z.array(knockoutPoolSchema).min(1).optional(),
  roundNames: z.array(z.string()).optional(),
  branches: z.array(branchSchema).optional(),
  reachPoints: poolReachPointsSchema.optional(),
}).refine((k) => !!k.pools || k.seeding !== 'manual' || !!(k.manualPairs && k.manualPairs.length > 0), {
  message: 'manualPairs is required when seeding is manual',
}).refine((k) => !k.reachPoints || !!k.pools, { message: 'Points per round reached are for knockout pools only' }));

// Recursive schemas (StageNode <-> Branch <-> GroupStage) need z.lazy - the arrow
// functions aren't evaluated until parse() runs, by which point every const below
// has been initialized, so declaration order here doesn't matter. Kept as plain
// z.object() (no .refine()) so each assigns cleanly to its explicit z.ZodType<T>
// annotation; the rankFrom/rankTo ordering check lives in stageConfigSchema's
// superRefine below instead, where a single recursive walk covers the whole tree.
// Input generic is loosened to `unknown` (rather than defaulting to the output type)
// because every field with a zod .default() makes that field OPTIONAL on the input
// side but required on the output side - a plain z.ZodType<T> annotation demands
// input === output and would reject exactly that, which is the standard gotcha with
// recursive zod schemas that also carry defaults.
export const stageNodeSchema: z.ZodType<StageNode, z.ZodTypeDef, unknown> = z.lazy(() => z.union([groupStageSchema, knockoutStageSchema]));

export const branchSchema: z.ZodType<Branch, z.ZodTypeDef, unknown> = z.lazy(() => z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  rankFrom: z.number().int().min(1),
  rankTo: z.number().int().min(1),
  childStage: stageNodeSchema,
}));

export const groupStageSchema: z.ZodType<GroupStage, z.ZodTypeDef, unknown> = z.lazy(() => z.object({
  type: z.literal('group'),
  numGroups: z.number().int().min(1),
  doubleRound: z.boolean().optional(),
  tiebreakers: z.array(z.enum(STANDINGS_TIEBREAKER)).min(1).default(STAGE_DEFAULT_TIEBREAKERS),
  points: z.object({ win: z.number().min(0).max(100), draw: z.number().min(0).max(100), loss: z.number().min(0).max(100) }).optional(),
  branches: z.array(branchSchema),
}));

export const manualAllocationEntrySchema = z.object({
  slotIndex: z.number().int().min(1),
  teamId: z.string(),
});
export type ManualAllocationEntry = z.infer<typeof manualAllocationEntrySchema>;

// Walks a StageNode tree checking invariants that span the whole tree rather than
// one node in isolation (a single-node zod .refine() can't see sibling/ancestor
// context). Returns every violation found rather than stopping at the first, so the
// wizard can surface them all at once.
function collectStageTreeIssues(node: StageNode, path: (string | number)[]): Array<{ path: (string | number)[]; message: string }> {
  const issues: Array<{ path: (string | number)[]; message: string }> = [];
  if (node.type === 'knockout') {
    if (!node.pools) {
      if (node.branches?.length) issues.push({ path: [...path, 'branches'], message: 'Only a knockout with pools can send teams to a next stage' });
      return issues;
    }
    if (node.thirdPlaceMatch) issues.push({ path: [...path, 'thirdPlaceMatch'], message: 'Knockout pools have no 3rd-place match' });
    node.pools.forEach((pool, i) => {
      for (const message of planKnockoutPool(pool.entrants).issues) issues.push({ path: [...path, 'pools', i], message: `Pool ${pool.label || i + 1}: ${message}` });
    });
    // A pool's last match must not be read as the event's Final when the pools feed on or stand side by side.
    if (node.pools.length > 1 || node.branches?.length) {
      (node.roundNames ?? []).forEach((name, i) => {
        if (isReservedRoundLabel(name)) issues.push({ path: [...path, 'roundNames', i], message: `"${name}" is kept for the event's own knockout; name this round differently` });
      });
    }
    (node.branches ?? []).forEach((branch, i) => {
      if (branch.rankTo > KNOCKOUT_POOL_MAX_RANK) issues.push({ path: [...path, 'branches', i, 'rankTo'], message: 'A knockout pool can only send on its winner (1) and runner-up (2)' });
    });
  }
  const branches = node.branches ?? [];
  branches.forEach((branch, i) => {
    if (branch.rankTo < branch.rankFrom) {
      issues.push({ path: [...path, 'branches', i, 'rankTo'], message: 'rankTo must be >= rankFrom' });
    }
    issues.push(...collectStageTreeIssues(branch.childStage, [...path, 'branches', i, 'childStage']));
  });
  // Sibling branches off the same group stage must not claim overlapping ranks - two
  // branches both resolving e.g. "1st in Pool A" would both receive that same real
  // team once the pool finishes (stage-resolver.ts matches purely by label string,
  // with no awareness of which branch "should" own a given rank).
  for (let i = 0; i < branches.length; i++) {
    for (let j = i + 1; j < branches.length; j++) {
      const a = branches[i];
      const b = branches[j];
      if (a.rankFrom <= b.rankTo && b.rankFrom <= a.rankTo) {
        issues.push({
          path: [...path, 'branches', j, 'rankFrom'],
          message: `Branch "${b.label || b.id}" (ranks ${b.rankFrom}-${b.rankTo}) overlaps "${a.label || a.id}" (ranks ${a.rankFrom}-${a.rankTo}) - each rank can only feed one branch`,
        });
      }
    }
  }
  return issues;
}

export const stageConfigSchema = z.object({
  root: stageNodeSchema,
  manualAllocation: z.array(manualAllocationEntrySchema).optional(),
}).superRefine((cfg, ctx) => {
  for (const issue of collectStageTreeIssues(cfg.root, ['root'])) {
    ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path });
  }
  // Reject duplicate slotIndex or duplicate teamId within manualAllocation - a
  // duplicate teamId would otherwise silently drop one real entrant from the draw
  // while another loses its slot (see stage-orchestrator.ts's applyManualAllocation).
  if (!cfg.manualAllocation) return;
  const slots = new Set<number>();
  const usedTeams = new Set<string>();
  cfg.manualAllocation.forEach((a, i) => {
    if (slots.has(a.slotIndex)) ctx.addIssue({ code: 'custom', message: `Duplicate slotIndex ${a.slotIndex}`, path: ['manualAllocation', i, 'slotIndex'] });
    if (usedTeams.has(a.teamId)) ctx.addIssue({ code: 'custom', message: `Duplicate teamId ${a.teamId}`, path: ['manualAllocation', i, 'teamId'] });
    slots.add(a.slotIndex);
    usedTeams.add(a.teamId);
  });
});
export type StageConfig = z.infer<typeof stageConfigSchema>;
