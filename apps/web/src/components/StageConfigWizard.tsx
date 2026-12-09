import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, Trash2, X } from 'lucide-react';
import {
  DEFAULT_LEAGUE_LABEL, KNOCKOUT_POOL_MAX_RANK, stagePoolName, LAST_ROUND_ENTRY, defaultGroupRanking, tiebreakerLabel, isReservedRoundLabel, markLastEntries, numberPoolMatches, planDraftPool, poolRoundNames,
  resolveLastEntries, suggestByes, type DraftPoolEntrant,
  type PoolPlan, type PoolSlot, type StandingsTiebreaker,
} from '@semp/shared';
import { api } from '../lib/api';
import { useApi, useApiMutation } from '../lib/hooks';
import { MatchPointsFields, TiebreakerPicker } from './TiebreakerPicker';
import { Button, Card, Checkbox, cn, Input, PILL_INPUT, PILL_PICK, Pills, Spinner, toast } from './ui';
import { PickList } from './PickList';

// The draw's sport, so pool rankings default to and are named in its own terms.
const SportContext = createContext<{ sport: string | null; entryType: string | null }>({ sport: null, entryType: null });

// Full wizard: configures an arbitrary-depth stage tree (a pool stage whose branches
// feed either a knockout or ANOTHER pool stage, recursively), with optional manual
// bracket seeding at any knockout node AND optional manual team allocation (pinning
// a specific team to a specific stage-1 slot before pools are even formed). Mirrors
// apps/api/.../stage-orchestrator.ts's model exactly - see
// packages/shared/src/stage-config.ts for the wire format this serializes to.

interface TokenEntrant { token: string; label: string }

interface KnockoutDraft {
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
}
/** entryRound may be LAST_ROUND_ENTRY: "plays the pool's last match", resolved when planned. */
interface PoolDraft { entrants: DraftPoolEntrant[] }
interface GroupDraft {
  type: 'group';
  numGroups: number;
  doubleRound: boolean;
  tiebreakers: StandingsTiebreaker[];
  /** Null = the discipline's ranking from the Point System, or the sport default. */
  points: { win: number; draw: number; loss: number } | null;
  branches: BranchDraft[];
}
interface BranchDraft {
  id: string;
  label: string;
  rankFrom: number;
  rankTo: number;
  childStage: StageNodeDraft;
}
type StageNodeDraft = GroupDraft | KnockoutDraft;

let nextLocalId = 1;
const newId = () => `n-${nextLocalId++}`;

const newKnockout = (): KnockoutDraft => ({ type: 'knockout', eliminationType: 'single', seeding: 'auto', thirdPlaceMatch: false, manualPairs: [], pools: null, roundNames: [], branches: [] });
const DEFAULT_KNOCKOUT_POOLS = 2;
const newKnockoutPools = (): KnockoutDraft => ({ ...newKnockout(), pools: Array.from({ length: DEFAULT_KNOCKOUT_POOLS }, () => ({ entrants: [] })) });
const poolLetterOf = (pool: number) => String.fromCharCode(64 + pool);
type PooledDraft = KnockoutDraft & { pools: PoolDraft[] };
const isPooled = (node: StageNodeDraft): node is PooledDraft => node.type === 'knockout' && !!node.pools;
const newGroup = (sport?: string | null): GroupDraft => ({
  type: 'group', numGroups: 2, doubleRound: false, tiebreakers: defaultGroupRanking(sport).tiebreakers, points: null, branches: [],
});
const newBranch = (label: string): BranchDraft => ({ id: newId(), label, rankFrom: 1, rankTo: 1, childStage: newKnockout() });

const isPow2 = (n: number) => n >= 2 && (n & (n - 1)) === 0;

// The qualifier tokens a branch feeds into its childStage: rank-major, pool-minor
// ("A1","B1","A2","B2",...) - the exact same order stage-orchestrator.ts's
// qualifierLabels produces, so labels shown here match what the generated draw
// actually resolves against.
// A stage's pool names: "Pool A" at the top; a later stage uses its branch name, as the server does.
const poolNamer = (stageName: string | undefined, numGroups: number) => (pool: number) =>
  stagePoolName(pool, stageName == null ? undefined : { name: stageName, numGroups });

const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

function qualifierEntrants(branch: BranchDraft, numGroups: number, knockoutPools = false, poolName = poolNamer(undefined, numGroups)): TokenEntrant[] {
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

// Rank overlap between sibling branches: two branches taking "1st in Pool A" would both get that team.
function branchOverlap(branches: BranchDraft[], label: string): string | null {
  for (let i = 0; i < branches.length; i++) {
    for (let j = i + 1; j < branches.length; j++) {
      const a = branches[i]; const b = branches[j];
      if (a.rankFrom <= b.rankTo && b.rankFrom <= a.rankTo) {
        return `${label}: "${a.label || 'a branch'}" (ranks ${a.rankFrom}-${a.rankTo}) overlaps "${b.label || 'another branch'}" (ranks ${b.rankFrom}-${b.rankTo}) - each rank can only feed one branch`;
      }
    }
  }
  return null;
}

// Mirrors the server: pools feeding on, or side by side, must not name a round Final / SF / QF.
const poolsFeedOn = (node: PooledDraft) => node.pools.length > 1 || node.branches.length > 0;

function validateKnockoutPools(node: PooledDraft, entrants: TokenEntrant[], label: string): string | null {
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
    if (b.rankTo < b.rankFrom) return `${label} → ${b.label || 'a branch'}: "to" rank must be ≥ "from" rank`;
    if (b.rankTo > KNOCKOUT_POOL_MAX_RANK) return `${label} → ${b.label || 'a branch'}: a knockout pool only sends on its winner (1) and runner-up (2)`;
    const err = validateNode(b.childStage, qualifierEntrants(b, node.pools.length, true), b.label || 'A branch');
    if (err) return err;
  }
  return null;
}

// Recursive validation: walks the tree computing each node's own entrant list from
// its ancestry (mirrors stage-orchestrator.ts's validateStageTree), returning the
// first problem found so the wizard can fail fast with one clear message.
function validateNode(node: StageNodeDraft, entrants: TokenEntrant[], label: string): string | null {
  if (node.type === 'group') {
    if (entrants.length < node.numGroups * 2) return `${label}: needs at least ${node.numGroups * 2} entrants for ${node.numGroups} pool${node.numGroups === 1 ? '' : 's'} (has ${entrants.length})`;
    // No branches = this stage ends the draw (e.g. a final league).
    const poolSize = Math.floor(entrants.length / node.numGroups);
    const overlap = branchOverlap(node.branches, label);
    if (overlap) return overlap;
    for (const b of node.branches) {
      if (b.rankTo < b.rankFrom) return `${label} → ${b.label || 'a branch'}: "to" rank must be ≥ "from" rank`;
      if (b.rankTo > poolSize) return `${label} → ${b.label || 'a branch'}: rank ${b.rankTo} exceeds this pool's size (${poolSize})`;
      const err = validateNode(b.childStage, qualifierEntrants(b, node.numGroups), b.label || 'A branch');
      if (err) return err;
    }
    return null;
  }
  if (entrants.length < 2) return `${label}: needs at least 2 entrants (has ${entrants.length})`;
  if (isPooled(node)) return validateKnockoutPools(node, entrants, label);
  if (node.seeding === 'manual') {
    if (!isPow2(entrants.length)) return `${label}: manual seeding needs a power-of-two entrant count (has ${entrants.length}) - switch to auto seeding or adjust the rank range`;
    if (node.manualPairs.length * 2 !== entrants.length) return `${label}: pairing doesn't match the entrant count`;
    const used = new Set<string>();
    for (const p of node.manualPairs) {
      for (const tok of [p.home, p.away]) {
        if (!tok) continue;
        if (used.has(tok)) return `${label}: "${entrants.find((e) => e.token === tok)?.label ?? tok}" is assigned to more than one pair`;
        used.add(tok);
      }
    }
    const missing = entrants.filter((e) => !used.has(e.token));
    if (missing.length > 0) return `${label}: ${missing.map((m) => m.label).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not assigned to a pair yet`;
  }
  return null;
}

// Serializes a draft node to the wire shape stage-config.ts expects.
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

/** Saved pool pins (slot numbers) back into team -> pool. */
export function pinsFromAllocation(allocation: unknown, numGroups: number): Record<string, number> {
  const pins: Record<string, number> = {};
  if (!Array.isArray(allocation)) return pins;
  for (const a of allocation) {
    if (typeof a?.teamId === 'string' && Number(a?.slotIndex) >= 1) pins[a.teamId] = poolForSlot(Number(a.slotIndex), numGroups);
  }
  return pins;
}

function toStageNode(draft: StageNodeDraft): any {
  if (draft.type === 'group') {
    return {
      type: 'group',
      numGroups: draft.numGroups,
      doubleRound: draft.doubleRound,
      tiebreakers: draft.tiebreakers,
      ...(draft.points ? { points: draft.points } : {}),
      branches: draft.branches.map((b) => ({
        id: b.id, label: b.label || undefined, rankFrom: b.rankFrom, rankTo: b.rankTo,
        childStage: toStageNode(b.childStage),
      })),
    };
  }
  if (draft.pools) {
    // Trailing blank names fall back to defaults; an inner blank is sent as '' (= default too).
    const names = draft.roundNames.map((n) => n.trim());
    while (names.length && !names[names.length - 1]) names.pop();
    return {
      type: 'knockout',
      eliminationType: 'single',
      seeding: 'auto',
      pools: draft.pools.map((p, i) => ({ label: poolLetterOf(i + 1), entrants: resolveLastEntries(p.entrants) })),
      ...(names.length ? { roundNames: names } : {}),
      branches: draft.branches.map((b) => ({
        id: b.id, label: b.label || undefined, rankFrom: b.rankFrom, rankTo: b.rankTo,
        childStage: toStageNode(b.childStage),
      })),
    };
  }
  return {
    type: 'knockout',
    eliminationType: draft.eliminationType,
    seeding: draft.seeding,
    thirdPlaceMatch: draft.thirdPlaceMatch,
    ...(draft.seeding === 'manual' ? { manualPairs: draft.manualPairs } : {}),
  };
}

function KnockoutEditor({ node, onChange, entrants, depth }: { node: KnockoutDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[]; depth: number }) {
  return isPooled(node)
    ? <KnockoutPoolsEditor node={node} onChange={onChange} entrants={entrants} depth={depth} />
    : <BracketEditor node={node} onChange={onChange} entrants={entrants} />;
}

function BracketEditor({ node, onChange, entrants }: { node: KnockoutDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[] }) {
  const n = entrants.length;
  const pow2 = isPow2(n);

  const setSeeding = (seeding: 'auto' | 'manual') => {
    if (seeding === 'manual') {
      const pairCount = Math.max(1, Math.floor(n / 2));
      onChange({ ...node, seeding, manualPairs: node.manualPairs.length === pairCount ? node.manualPairs : Array.from({ length: pairCount }, () => ({ home: null, away: null })) });
    } else {
      onChange({ ...node, seeding });
    }
  };
  const setPair = (i: number, side: 'home' | 'away', token: string) =>
    onChange({ ...node, manualPairs: node.manualPairs.map((p, idx) => (idx === i ? { ...p, [side]: token || null } : p)) });

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <p className="text-xs text-slate-400 dark:text-slate-500">
        {n} entrant{n === 1 ? '' : 's'} · single elimination{node.thirdPlaceMatch ? ' + 3rd place' : ''} (double elimination isn't supported yet).
      </p>

      <CheckRow checked={node.thirdPlaceMatch} onChange={(v) => onChange({ ...node, thirdPlaceMatch: v })} label="Play a 3rd place match" />
      {!node.thirdPlaceMatch && (
        <p className="text-xs text-slate-400 dark:text-slate-500">
          Without it, both semi-final losers get the semi-finalist points, or turn on "rank the semi-final losers" in the Point System to split them by group record.
        </p>
      )}

      <div className="space-y-1.5">
        <Caption>Seeding</Caption>
        <Choice value={node.seeding} onChange={setSeeding} ariaLabel="Seeding"
          options={[{ value: 'auto', label: 'Auto' }, { value: 'manual', label: 'Manual' }]} />
        <p className="text-xs text-slate-400 dark:text-slate-500">{pow2 ? 'Auto seeds by draw order; manual lets you pick every first-round pairing.' : `Manual seeding needs a power-of-two entrant count (2, 4, 8, …) - this bracket has ${n}, so it will auto-seed.`}</p>
      </div>

      {node.seeding === 'manual' && pow2 && (
        <div className="space-y-2">
          {node.manualPairs.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <PickList className={PILL_PICK} ariaLabel={`Match ${i + 1} home`} value={p.home ?? ''} onChange={(v) => setPair(i, 'home', v)}
                options={[{ value: '', label: '- bye -' }, ...entrants.map((t) => ({ value: t.token, label: t.label }))]} searchPlaceholder="Search teams" />
              <span className="text-center text-xs text-slate-400 dark:text-slate-500">vs</span>
              <PickList className={PILL_PICK} ariaLabel={`Match ${i + 1} away`} value={p.away ?? ''} onChange={(v) => setPair(i, 'away', v)}
                options={[{ value: '', label: '- bye -' }, ...entrants.map((t) => ({ value: t.token, label: t.label }))]} searchPlaceholder="Search teams" />
            </div>
          ))}
        </div>
      )}
      {node.seeding === 'manual' && !pow2 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">Adjust the branch's rank range above (or the pool count) so this bracket has a power-of-two entrant count before pairing manually.</p>
      )}
    </div>
  );
}

// Recursive: a branch's target is either a knockout (leaf) or another pool stage
// (which itself has branches, each recursing again) - this is what makes
// group → group → knockout chains possible.
function StageNodeEditor({ node, onChange, entrants, depth, name }: { node: StageNodeDraft; onChange: (n: StageNodeDraft) => void; entrants: TokenEntrant[]; depth: number; name: string }) {
  const { sport } = useContext(SportContext);
  const setType = (type: 'group' | 'knockout') => { if (type !== node.type) onChange(type === 'group' ? newGroup(sport) : newKnockout()); };

  const setLayout = (mode: 'bracket' | 'pools') => {
    if (node.type !== 'knockout') return;
    if (mode === 'pools' && !node.pools) onChange(newKnockoutPools());
    if (mode === 'bracket' && node.pools) onChange(newKnockout());
  };

  return (
    <div className="space-y-2">
      {/* Knockout's layout sits in a tray hanging off the Knockout pill, so it reads as part of that choice. */}
      <div className="flex flex-wrap items-center gap-2">
        <Choice value={node.type} onChange={setType} ariaLabel="Next stage type" options={[{ value: 'group', label: 'Pools' }, { value: 'knockout', label: 'Knockout' }]} />
        {node.type === 'knockout' && (
          <div className="flex items-center gap-2 rounded-full border border-brand-200 bg-brand-50/70 py-1 pl-3 pr-1 dark:border-brand-500/30 dark:bg-brand-500/10" data-qa="knockout-layout">
            <ChevronRight size={14} className="-ml-1 text-brand-400" aria-hidden />
            <span className="text-xs font-medium text-brand-700 dark:text-brand-300">as</span>
            <Choice value={node.pools ? 'pools' : 'bracket'} onChange={setLayout} ariaLabel="Knockout layout"
              options={[{ value: 'bracket', label: 'One bracket' }, { value: 'pools', label: 'Knockout pools' }]} />
          </div>
        )}
      </div>
      {node.type === 'group'
        ? <GroupEditor node={node} onChange={onChange as (n: GroupDraft) => void} entrants={entrants} depth={depth} name={name} />
        : <KnockoutEditor node={node} onChange={onChange as (n: KnockoutDraft) => void} entrants={entrants} depth={depth} />}
    </div>
  );
}

// A stage's branches: which ranks go on, and into what. Shared by group pools and knockout pools.
function BranchesEditor({ branches, onChange, poolCount, depth, knockoutPools = false, endNote, poolName }: {
  branches: BranchDraft[]; onChange: (b: BranchDraft[]) => void; poolCount: number; depth: number; knockoutPools?: boolean; endNote: string;
  poolName?: (pool: number) => string;
}) {
  const addBranch = () => onChange([...branches, newBranch(branches.length === 0 ? (knockoutPools ? 'League' : 'Cup') : `Branch ${branches.length + 1}`)]);
  const removeBranch = (id: string) => onChange(branches.filter((b) => b.id !== id));
  const updateBranch = (id: string, patch: Partial<BranchDraft>) => onChange(branches.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const maxRank = knockoutPools ? KNOCKOUT_POOL_MAX_RANK : undefined;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <Caption>Then</Caption>
        <Button size="sm" variant="outline" onClick={addBranch} data-qa="add-branch">+ Add next stage</Button>
      </div>
      {branches.length === 0 && <p className="text-xs text-slate-400 dark:text-slate-500">{endNote}</p>}
      {knockoutPools && branches.length > 0 && (
        <p className="mb-2 text-xs text-slate-400 dark:text-slate-500">Rank 1 is each pool's winner, rank 2 the loser of its last match.</p>
      )}
      <div className="space-y-3">
        {branches.map((b) => {
          const childEntrants = qualifierEntrants(b, poolCount, knockoutPools, poolName);
          return (
            <Card key={b.id} className="p-3">
              <div className="grid grid-cols-[1fr_88px_88px_auto] items-end gap-2">
                <WizField label="Name"><Input className={PILL_INPUT} value={b.label} onChange={(e) => updateBranch(b.id, { label: e.target.value })} placeholder={knockoutPools ? 'e.g. League' : 'e.g. Cup'} /></WizField>
                <WizField label="From rank"><Input className={cn(PILL_INPUT, "text-center tabular-nums")} type="number" min={1} max={maxRank} value={b.rankFrom} onChange={(e) => updateBranch(b.id, { rankFrom: Number(e.target.value) || 1 })} /></WizField>
                <WizField label="To rank"><Input className={cn(PILL_INPUT, "text-center tabular-nums")} type="number" min={1} max={maxRank} value={b.rankTo} onChange={(e) => updateBranch(b.id, { rankTo: Number(e.target.value) || 1 })} /></WizField>
                <Button size="sm" variant="ghost" className="text-rose-600 dark:text-rose-400" onClick={() => removeBranch(b.id)} aria-label="Remove branch" title="Remove branch">
                  <Trash2 size={14} />
                </Button>
              </div>
              <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="mb-2 text-xs text-slate-400 dark:text-slate-500">
                  Feeds into ({childEntrants.length} qualifier{childEntrants.length === 1 ? '' : 's'}: {childEntrants.map((e) => e.label).join(', ') || '-'}):
                </div>
                <StageNodeEditor node={b.childStage} onChange={(n) => updateBranch(b.id, { childStage: n })} entrants={childEntrants} depth={depth + 1} name={b.label.trim() || DEFAULT_LEAGUE_LABEL} />
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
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

const MAX_ENTRY_ROUND = 8;

type PairPart = 'top' | 'mid' | 'bottom' | 'alone';
// Round 1 pairs, by row: neighbouring round-1 teams, late joiners skipped (the planner's own rule).
function roundOnePairs(entrants: DraftPoolEntrant[]): Map<number, { match: number; part: PairPart }> {
  const out = new Map<number, { match: number; part: PairPart }>();
  const r1 = entrants.flatMap((e, i) => (e.entryRound === 1 ? [i] : []));
  for (let k = 0; k < r1.length; k += 2) {
    const [a, b] = [r1[k], r1[k + 1]];
    const match = k / 2;
    if (b == null) { out.set(a, { match, part: 'alone' }); break; }
    out.set(a, { match, part: 'top' });
    out.set(b, { match, part: 'bottom' });
    for (let i = a + 1; i < b; i++) out.set(i, { match, part: 'mid' });
  }
  return out;
}

// Planner warnings carry team ids; show the team's name instead.
const nameTeams = (message: string, entrants: TokenEntrant[]) =>
  entrants.reduce((m, e) => (m.includes(e.token) ? m.split(e.token).join(e.label) : m), message);

// Numbered rounds a team can pick: only rounds the pool really has, short of its last one
// (that is "Joins the last match"). Never a round the pool can't reach.
function lastReachableRound(entrants: DraftPoolEntrant[], index: number): number {
  const own = entrants.length >= 2 ? planDraftPool(entrants) : null;
  if (own && own.issues.length === 0) return Math.max(1, own.rounds.length - 1);
  const others = entrants.filter((_, i) => i !== index);
  const rest = others.length >= 2 ? planDraftPool(others) : null;
  if (rest && rest.issues.length === 0) return Math.max(1, rest.rounds.length);
  // Pool doesn't plan yet: the rounds a bracket of this size has.
  return Math.min(MAX_ENTRY_ROUND, Math.max(1, Math.ceil(Math.log2(Math.max(2, entrants.length))) - 1));
}

// The bracket line joining a round-1 pair in the team list, with the match number on the join.
// A real team reads strong; a "Winner of M-n" placeholder stays muted.
function MatchSide({ text, className }: { text: string; className?: string }) {
  const pending = text.startsWith('Winner of');
  return (
    // px-1: italics lean past the box and truncate's overflow-hidden would clip them.
    <span title={text} className={cn('truncate px-1 text-xs', className, pending ? 'italic text-slate-400 dark:text-slate-500' : 'font-medium text-slate-700 dark:text-slate-200')}>
      {text}
    </span>
  );
}

function PairMark({ pair, matchNo }: { pair?: { part: PairPart }; matchNo?: number }) {
  if (!pair || pair.part === 'alone') return null;
  const line = 'pointer-events-none absolute left-1 w-2.5 border-brand-300 dark:border-brand-500/60';
  return (
    <>
      <span aria-hidden data-qa="ko-pair-line" className={cn(line,
        pair.part === 'top' && 'bottom-0 top-1/2 rounded-tl-md border-l-2 border-t-2',
        pair.part === 'mid' && 'inset-y-0 border-l-2',
        pair.part === 'bottom' && 'bottom-1/2 top-0 rounded-bl-md border-b-2 border-l-2')} />
      {pair.part === 'bottom' && matchNo != null && (
        <span data-qa="ko-pair-tag" className="pointer-events-none absolute left-0 top-0 z-10 -translate-y-1/2 rounded bg-brand-50 px-1 text-[10px] font-semibold tabular-nums text-brand-700 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-300 dark:ring-brand-500/30">
          M-{matchNo + 1}
        </span>
      )}
    </>
  );
}

function KnockoutPoolsEditor({ node, onChange, entrants, depth }: {
  node: PooledDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[]; depth: number;
}) {
  const labelOf = (token: string) => entrants.find((e) => e.token === token)?.label ?? token;
  const plans: PoolPlan[] = node.pools.map((p) => planDraftPool(p.entrants));
  const positions = numberPoolMatches(plans);
  const roundCount = Math.max(0, ...plans.map((p) => p.rounds.length));
  // Only a pool that plans out cleanly knows its last round; a half-built one must not call round 1 the pool final.
  const plannedRounds = Math.max(0, ...plans.filter((p) => p.issues.length === 0).map((p) => p.rounds.length));
  const feedsOn = poolsFeedOn(node);
  const defaultNames = poolRoundNames(plannedRounds, Array(plannedRounds).fill(0), { feedsOn: true });
  const defaultName = (round: number) => (round < plannedRounds ? defaultNames[round] : `Round ${round + 1}`);
  const nameOf = (round: number) => node.roundNames[round]?.trim() || defaultName(round);
  // Entry choices stay put while teams are added: custom name or "Round N", never the preview's guess.
  const entryName = (round: number) => node.roundNames[round]?.trim() || `Round ${round + 1}`;
  const placed = new Set(node.pools.flatMap((p) => p.entrants.map((e) => e.token)));
  const unplaced = entrants.filter((e) => !placed.has(e.token));
  const [showMatches, setShowMatches] = useState<number | null>(null);

  const setPools = (pools: PoolDraft[]) => onChange({ ...node, pools });
  const setPool = (i: number, list: PoolDraft['entrants']) => setPools(node.pools.map((p, idx) => (idx === i ? { entrants: list } : p)));
  const setPoolCount = (count: number) => {
    const n = Math.max(1, Math.min(26, count));
    // Teams in a dropped pool go back to "not in a pool".
    setPools(n > node.pools.length ? [...node.pools, ...Array.from({ length: n - node.pools.length }, () => ({ entrants: [] }))] : node.pools.slice(0, n));
  };
  const move = (pool: number, from: number, to: number) => {
    const list = [...node.pools[pool].entrants];
    if (to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    setPool(pool, list);
  };
  const setRoundName = (round: number, name: string) => {
    const names = [...node.roundNames];
    while (names.length <= round) names.push('');
    names[round] = name;
    onChange({ ...node, roundNames: names });
  };
  // "Winner of M-5" for a later-round side, the team otherwise.
  const describe = (pool: number, slot: PoolSlot) =>
    ('winnerOf' in slot ? `Winner of M-${positions[pool][slot.winnerOf.round][slot.winnerOf.match] + 1}` : labelOf(slot.entrant));
  // Under a team that joins late: who it meets first, and in which round.
  const firstMeeting = (pool: number, token: string): string | null => {
    const plan = plans[pool];
    if (plan.issues.length) return null;
    for (let r = 1; r < plan.rounds.length; r++) {
      for (const m of plan.rounds[r]) {
        const mine = [m.home, m.away].findIndex((x) => 'entrant' in x && x.entrant === token);
        if (mine >= 0) return `Meets ${describe(pool, mine === 0 ? m.away : m.home).replace(/^Winner/, 'winner')} in ${nameOf(r)}`;
      }
    }
    return null;
  };
  const lastRoundName = (pool: number) => {
    const plan = plans[pool];
    return plan.issues.length === 0 && plan.rounds.length ? nameOf(plan.rounds.length - 1) : null;
  };
  const suggest = (pool: number) => {
    const next = suggestByes(node.pools[pool].entrants);
    if (!next) { toast.error('No set of byes works with the late entries in this pool. Move a late team earlier.'); return; }
    const byes = next.filter((e) => e.entryRound === 2).length;
    setPool(pool, next);
    toast.success(byes ? `${byes} team${byes === 1 ? '' : 's'} given a bye to ${entryName(1)}` : 'No byes needed');
  };

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800" data-qa="knockout-pools">
      <p className="text-xs text-slate-400 dark:text-slate-500">
        Each pool is its own knockout, in list order. The brackets on the left show who meets whom in round 1; a team that joins
        later (a bye, or a seed waiting for a later round) meets the winner beside it.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PoolCountInput value={node.pools.length} max={26} onChange={setPoolCount} qa="ko-pool-count" />
        <div className="flex items-center gap-3">
          <span className={cn('text-xs', unplaced.length ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500')} data-qa="ko-unplaced">
            {unplaced.length ? `${unplaced.length} of ${entrants.length} not in a pool yet` : `All ${entrants.length} placed`}
          </span>
          <Button size="sm" variant="outline" onClick={() => setPools(fillPools(node.pools, entrants))} disabled={unplaced.length === 0} data-qa="ko-fill-pools">
            Fill pools in order
          </Button>
        </div>
      </div>

      {node.pools.map((pool, pi) => {
        const plan = plans[pi];
        const pairs = roundOnePairs(pool.entrants);
        return (
          <Card key={pi} className="space-y-2 p-3" data-qa={`ko-pool-${poolLetterOf(pi + 1)}`}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Pool {poolLetterOf(pi + 1)}</span>
              <span className="text-xs text-slate-400 dark:text-slate-500">{pool.entrants.length} team{pool.entrants.length === 1 ? '' : 's'}</span>
            </div>
            {pool.entrants.length > 0 && (
              <ol className="divide-y divide-slate-100 dark:divide-slate-800">
                {pool.entrants.map((e, ei) => (
                  // Narrow screens: the dropdown drops to its own line under the name.
                  <li key={e.token} className="relative grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-1 pl-4 sm:grid-cols-[1.5rem_minmax(0,1fr)_13rem_auto]" data-qa="ko-pool-entrant">
                    <PairMark pair={pairs.get(ei)} matchNo={positions[pi]?.[0]?.[pairs.get(ei)?.match ?? -1]} />
                    <span className="text-xs tabular-nums text-slate-400">{ei + 1}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-slate-700 dark:text-slate-200" title={labelOf(e.token)}>{labelOf(e.token)}</span>
                      {pairs.get(ei)?.part === 'alone' && (
                        <span className="block text-[11px] text-amber-600 dark:text-amber-400" data-qa="ko-alone">No Round 1 opponent: add a team below it, or let it join later</span>
                      )}
                      {e.entryRound !== 1 && firstMeeting(pi, e.token) && (
                        <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500" data-qa="ko-meets">{firstMeeting(pi, e.token)}</span>
                      )}
                    </span>
                    <div className="col-span-2 col-start-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-3 sm:row-start-1">
                    <PickList className={PILL_PICK} ariaLabel={`Round ${labelOf(e.token)} starts in`} value={String(e.entryRound)}
                      onChange={(v) => setPool(pi, pool.entrants.map((x, xi) => (xi === ei
                        ? { ...x, entryRound: v === LAST_ROUND_ENTRY ? LAST_ROUND_ENTRY : Number(v) } : x)))}
                      options={[
                        ...Array.from({ length: Math.max(lastReachableRound(pool.entrants, ei), typeof e.entryRound === 'number' ? e.entryRound : 1) }, (_, r) => (
                          { value: String(r + 1), label: r === 0 ? `Plays ${entryName(0)}` : `Joins in ${entryName(r)}` })),
                        { value: LAST_ROUND_ENTRY, label: `Joins the last match${lastRoundName(pi) ? ` (${lastRoundName(pi)})` : ''}` },
                      ]} />
                    </div>
                    <span className="col-start-3 row-start-1 flex sm:col-start-4">
                      <Button size="sm" variant="ghost" aria-label="Move up" onClick={() => move(pi, ei, ei - 1)} disabled={ei === 0}><ArrowUp size={14} /></Button>
                      <Button size="sm" variant="ghost" aria-label="Move down" onClick={() => move(pi, ei, ei + 1)} disabled={ei === pool.entrants.length - 1}><ArrowDown size={14} /></Button>
                      <Button size="sm" variant="ghost" className="text-rose-600 dark:text-rose-400" aria-label={`Remove ${labelOf(e.token)}`}
                        onClick={() => setPool(pi, pool.entrants.filter((_, xi) => xi !== ei))}><X size={14} /></Button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {unplaced.length > 0 && (
              <PickList className={PILL_PICK} ariaLabel={`Add a team to Pool ${poolLetterOf(pi + 1)}`} value="" placeholder="Add a team…" searchPlaceholder="Search teams"
                onChange={(v) => { if (v) setPool(pi, [...pool.entrants, { token: v, entryRound: 1 }]); }}
                options={unplaced.map((t) => ({ value: t.token, label: t.label }))} />
            )}
            {pool.entrants.length >= 2 && (
              <div className="text-xs" data-qa="ko-pool-preview">
                {plan.issues.length > 0
                  ? (
                    <p className="flex flex-wrap items-center gap-2 text-amber-600 dark:text-amber-400">
                      {nameTeams(plan.issues[0], entrants)}
                      <button type="button" className="font-medium text-brand-600 dark:text-brand-400" onClick={() => suggest(pi)} data-qa="ko-suggest-byes">Suggest byes</button>
                    </p>
                  )
                  : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {plan.rounds.map((m, r) => (
                        <span key={r} className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {nameOf(r)} <span className="font-semibold tabular-nums">{m.length}</span>
                        </span>
                      ))}
                      <button type="button" className="ml-auto font-medium text-brand-600 hover:underline dark:text-brand-400" onClick={() => setShowMatches(showMatches === pi ? null : pi)}>
                        {showMatches === pi ? 'Hide matches' : 'Show matches'}
                      </button>
                    </div>
                  )}
                {showMatches === pi && plan.issues.length === 0 && (
                  <div className="mt-3 space-y-3" data-qa="ko-pool-matches">
                    {plan.rounds.map((matches, r) => (
                      <section key={r}>
                        <h4 className="mb-1 flex items-baseline gap-2 border-b border-slate-100 pb-1 dark:border-slate-800">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{nameOf(r)}</span>
                          <span className="text-[11px] text-slate-400">{matches.length} match{matches.length === 1 ? '' : 'es'}</span>
                        </h4>
                        <ul className="divide-y divide-slate-50 dark:divide-slate-800/60">
                          {matches.map((m, mi) => (
                            <li key={mi} className="grid grid-cols-[3rem_minmax(0,1fr)_1.25rem_minmax(0,1fr)] items-center gap-2 py-1.5">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                M-{positions[pi][r][mi] + 1}
                              </span>
                              <MatchSide text={describe(pi, m.home)} className="text-right" />
                              <span className="text-center text-[11px] text-slate-400">vs</span>
                              <MatchSide text={describe(pi, m.away)} />
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>
        );
      })}

      {roundCount > 0 && (
        <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/40">
          <Caption>Round names</Caption>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {Array.from({ length: roundCount }, (_, r) => {
              // Flag a reserved name as it's typed, not only on Generate.
              const taken = feedsOn && isReservedRoundLabel(node.roundNames[r]);
              return (
                <WizField key={r} label={`Round ${r + 1}`}>
                  <Input className={cn(PILL_INPUT, taken && '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500/20')} aria-invalid={taken || undefined}
                    value={node.roundNames[r] ?? ''} placeholder={feedsOn ? defaultName(r) : 'Default'} onChange={(e) => setRoundName(r, e.target.value)} data-qa={`ko-round-name-${r + 1}`} />
                  {taken && <span className="mt-1 block px-2 text-[11px] text-rose-600 dark:text-rose-400" data-qa="ko-round-name-taken">"{node.roundNames[r]?.trim()}" is kept for the event's knockout</span>}
                </WizField>
              );
            })}
          </div>
          {feedsOn && (
            <p className={cn('text-xs', node.roundNames.some((n) => isReservedRoundLabel(n)) ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500')}>
              Final, SF and QF are kept for the event's own knockout, so pool rounds need other names (e.g. "P.F", "Q.F").
            </p>
          )}
        </div>
      )}

      <BranchesEditor branches={node.branches} onChange={(branches) => onChange({ ...node, branches })} poolCount={node.pools.length} depth={depth} knockoutPools
        endNote="No next stage: each pool's last match decides it." />
    </div>
  );
}

// The wizard's form pieces, in the app's pill style (see AddPlayersModal).
function Caption({ children }: { children: ReactNode }) {
  return <span className="block text-[10px] font-black uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">{children}</span>;
}

function WizField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">{label}</span>
      {children}
    </label>
  );
}

function Choice<T extends string>({ value, onChange, options, ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; ariaLabel: string }) {
  return <Pills value={value} onChange={(v) => onChange(v as T)} options={options} ariaLabel={ariaLabel} />;
}

// Shared look for the wizard's toggles and pool count, built on the app's Checkbox and Input.
function CheckRow({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    // Checkbox brings its own label, so the row is a div (no nested labels); its click stops at the box.
    <div onClick={() => onChange(!checked)} className="flex w-fit cursor-pointer select-none items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
      <Checkbox checked={checked} onChange={onChange} aria-label={label} />
      {label}
    </div>
  );
}

function PoolCountInput({ value, onChange, max, qa, invalid }: { value: number; onChange: (n: number) => void; max?: number; qa?: string; invalid?: boolean }) {
  return (
    <label className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-sm font-medium text-slate-700 dark:text-slate-200">
      Number of pools
      <Input type="number" min={1} max={max} value={value} onChange={(e) => onChange(Number(e.target.value) || 1)} aria-invalid={invalid || undefined}
        className={cn(PILL_INPUT, '!w-20 text-center font-semibold tabular-nums', invalid && '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500/20')} data-qa={qa} />
    </label>
  );
}

// name: the branch this stage hangs off; its pools take that name ("Super league A"). None at the top.
function GroupEditor({ node, onChange, entrants, depth, name }: { node: GroupDraft; onChange: (n: GroupDraft) => void; entrants: TokenEntrant[]; depth: number; name?: string }) {
  const poolSize = entrants.length ? Math.floor(entrants.length / node.numGroups) : null;
  const { sport, entryType } = useContext(SportContext);
  const sportPoints = defaultGroupRanking(sport);
  const [showRanking, setShowRanking] = useState(false);
  const poolName = poolNamer(name, node.numGroups);
  const poolNames = Array.from({ length: node.numGroups }, (_, i) => poolName(i + 1));
  // Every pool needs 2 teams to play a match (the server's rule too).
  const maxPools = Math.max(1, Math.floor(entrants.length / 2));
  const tooMany = entrants.length > 0 && node.numGroups > maxPools;
  const points = node.points ?? sportPoints;
  const endNote = node.numGroups === 1
    ? 'No next stage: this table is the final result.'
    : 'No next stage: final positions come from these tables. Pool winners are compared across pools first, then the 2nds, and so on (points, then the tie-breakers except head-to-head).';
  // Who lands where, by the server's snake split; listed for a later stage, where the entrants are few.
  const split = name && !tooMany && entrants.length <= 16
    ? poolNames.map((pn, gi) => ({ name: pn, teams: entrants.filter((_, i) => poolForSlot(i + 1, node.numGroups) === gi + 1).map((e) => e.label) }))
    : null;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <PoolCountInput value={node.numGroups} onChange={(n) => onChange({ ...node, numGroups: Math.max(1, n) })} max={maxPools} invalid={tooMany} qa="rr-pool-count" />
        <CheckRow checked={node.doubleRound} onChange={(v) => onChange({ ...node, doubleRound: v })} label="Double round-robin" />
      </div>
      {tooMany ? (
        <p className="text-xs text-rose-600 dark:text-rose-400" data-qa="too-many-pools">
          {entrants.length} team{entrants.length === 1 ? '' : 's'} can make at most {maxPools} pool{maxPools === 1 ? '' : 's'}: each pool needs at least 2 teams to play a match.
        </p>
      ) : <p className="text-xs text-slate-400 dark:text-slate-500">
        {entrants.length} entrant{entrants.length === 1 ? '' : 's'} into {node.numGroups === 1 ? `one table${name ? ` (${name})` : ''}` : `${node.numGroups} pools: ${poolNames.join(', ')}`}{node.numGroups > 1 && poolSize != null ? ` (~${poolSize} each)` : ''}.
      </p>}

      {split && node.numGroups > 1 && (
        <ul className="space-y-1 rounded-lg border border-slate-100 px-3 py-2 text-xs dark:border-slate-800" data-qa="pool-split">
          {split.map((g) => (
            <li key={g.name} className="flex flex-wrap gap-x-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">{g.name}:</span>
              <span className="text-slate-600 dark:text-slate-300">{g.teams.join(g.teams.length === 2 ? ' vs ' : ', ') || '-'}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Ranking folds to one line so "Then" sits right under the pool count. */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/40" data-qa="ranking-summary">
        <span className="min-w-0 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-600 dark:text-slate-300">Ranking:</span> {points.win} / {points.draw} / {points.loss} points{node.points ? '' : ' (default)'}
          {node.tiebreakers.length > 0 && <>, then {node.tiebreakers.map((t) => tiebreakerLabel(t, sport, entryType)).join(' › ')}</>}
        </span>
        <button type="button" className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400" onClick={() => setShowRanking((v) => !v)} data-qa="ranking-toggle">
          {showRanking ? 'Done' : 'Edit ranking'}
        </button>
      </div>

      <BranchesEditor branches={node.branches} onChange={(branches) => onChange({ ...node, branches })} poolCount={node.numGroups} depth={depth}
        endNote={endNote} poolName={poolName} />

      {showRanking && <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/40">
        <Caption>Pool ranking</Caption>
        <CheckRow checked={!!node.points} onChange={(v) => onChange({ ...node, points: v ? { win: sportPoints.win, draw: sportPoints.draw, loss: sportPoints.loss } : null })} label="Set match points for these pools" />
        {node.points
          ? <MatchPointsFields value={node.points} onChange={(p) => onChange({ ...node, points: p })} />
          : <p className="text-xs text-slate-400 dark:text-slate-500">Uses the discipline's group ranking from the Point System, or the {sport ?? 'sport'} default ({sportPoints.win} / {sportPoints.draw} / {sportPoints.loss}).</p>}
        <div className="pt-1"><Caption>Tie-breakers, in order</Caption></div>
        <TiebreakerPicker sport={sport} entryType={entryType} value={node.tiebreakers} onChange={(t) => onChange({ ...node, tiebreakers: t })} />
      </div>}
    </div>
  );
}

// Mirrors generators/groups.ts's snake-seeding formula exactly, so "slot N" in the
// manual-placement UI shows the same pool a team dropped into that slot would
// actually land in once generateAllStages runs.
function poolForSlot(slotIndex: number, numGroups: number): number {
  const i = slotIndex - 1;
  const cycle = i % (2 * numGroups);
  return (cycle < numGroups ? cycle : 2 * numGroups - 1 - cycle) + 1;
}

export function StageConfigWizard({ tournamentDisciplineId, onGenerated }: { tournamentDisciplineId: string; onGenerated: () => void }) {
  const teamsPath = `/teams?tournament_discipline_id=${tournamentDisciplineId}`;
  const { data: teams = [], isLoading: teamsLoading } = useApi<any[]>(teamsPath);
  const { data: tables } = useApi<{ sport: string | null; entry_type: string | null }>(`/tournament-disciplines/${tournamentDisciplineId}/standings-tables`);
  const sport = tables?.sport ?? null;
  const entryType = tables?.entry_type ?? null;
  const [root, setRoot] = useState<StageNodeDraft>(() => ({ ...newGroup(), branches: [newBranch('Cup')] }));
  // Once the sport is known, start the pools from its tie-breaker order (until edited).
  const rootEdited = useRef(false);
  useEffect(() => {
    if (sport && !rootEdited.current) setRoot((r) => (r.type === 'group' ? { ...r, tiebreakers: defaultGroupRanking(sport).tiebreakers } : r));
  }, [sport]);
  const editRoot = (n: StageNodeDraft) => { rootEdited.current = true; setRoot(n); };
  const setRootKind = (kind: 'group' | 'knockout') => {
    if (kind === root.type) return;
    editRoot(kind === 'group' ? { ...newGroup(sport), branches: [newBranch('Cup')] } : newKnockoutPools());
  };
  // teamId -> pool (1-based). Converted to slot indexes only at submit, so the UI
  // stays one picker row however many teams/pools there are.
  const [pins, setPins] = useState<Record<string, number>>({});
  // Reconfiguring starts from the last generated setup, not from scratch.
  const { data: draw } = useApi<{ format_config?: { root?: unknown; manualAllocation?: unknown } }>(`/tournament-disciplines/${tournamentDisciplineId}`);
  const [loadedSaved, setLoadedSaved] = useState(false);
  useEffect(() => {
    if (loadedSaved || rootEdited.current || !draw) return;
    const saved = fromStageNode(draw.format_config?.root, sport);
    if (!saved || (saved.type !== 'group' && !isPooled(saved))) return;
    rootEdited.current = true; // the sport default must not overwrite saved tie-breakers
    setRoot(saved);
    if (saved.type === 'group') setPins(pinsFromAllocation(draw.format_config?.manualAllocation, Math.max(1, saved.numGroups)));
    setLoadedSaved(true);
  }, [draw]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pickTeam, setPickTeam] = useState('');
  const [pickPool, setPickPool] = useState('');
  const [showManualAllocation, setShowManualAllocation] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rootEntrants: TokenEntrant[] = teams.map((t) => ({
    token: t.id,
    label: t.organizations?.short_name || t.organizations?.name ? `${t.name} - ${t.organizations.short_name || t.organizations.name}` : t.name,
  }));

  const numGroups = Math.max(1, (root.type === 'group' ? root.numGroups : 1) || 1);
  const poolLetter = (pool: number) => String.fromCharCode(64 + pool);
  const teamLabel = (id: string) => rootEntrants.find((e) => e.token === id)?.label ?? id;
  // Slots each pool owns under snake seeding = how many teams can be pinned there.
  const slotsByPool: number[][] = Array.from({ length: numGroups }, () => []);
  for (let s = 1; s <= teams.length; s++) slotsByPool[poolForSlot(s, numGroups) - 1].push(s);
  // Pins to a pool that no longer exists (pool count lowered) are ignored, not lost.
  const activePins = Object.entries(pins).filter(([id, pool]) => pool <= numGroups && teams.some((t: any) => t.id === id));
  const pinnedIn = (pool: number) => activePins.filter(([, p]) => p === pool).map(([id]) => id);
  const addPin = () => {
    if (!pickTeam || !pickPool) return;
    setPins((m) => ({ ...m, [pickTeam]: Number(pickPool) }));
    setPickTeam('');
  };
  const removePin = (teamId: string) => setPins((m) => { const next = { ...m }; delete next[teamId]; return next; });

  const generateAll = useApiMutation(
    (body: any) => api('POST', `/tournament-disciplines/${tournamentDisciplineId}/fixtures/generate-all`, body),
    [`/tournament-disciplines/${tournamentDisciplineId}/fixtures`, teamsPath],
    () => { toast.success('Draw generated'); onGenerated(); },
  );

  const submit = () => {
    setError(null);
    const err = validateNode(root, rootEntrants, root.type === 'group' ? 'Pools' : 'Knockout pools');
    if (err) { setError(err); return; }
    if (root.type !== 'group') {
      generateAll.mutate({ config: { root: toStageNode(root), manualAllocation: [] } }, { onError: (e: any) => setError(e.message) });
      return;
    }
    // Each pinned team takes the next free slot of its pool.
    const nextSlot = slotsByPool.map(() => 0);
    const manualAllocationEntries = activePins.flatMap(([teamId, pool]) => {
      const slotIndex = slotsByPool[pool - 1][nextSlot[pool - 1]++];
      return slotIndex ? [{ slotIndex, teamId }] : [];
    });
    generateAll.mutate({ config: { root: toStageNode(root), manualAllocation: manualAllocationEntries } }, { onError: (e: any) => setError(e.message) });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        Start with round-robin pools or knockout pools, then choose what each sends on: a knockout bracket,
        more pools, or a final league. Every stage generates up front; placeholder slots fill in as each pool finishes.
      </p>
      {/* A div, not a label: a label would make a click on the caption press a pill. */}
      <div className="space-y-1">
        <Caption>First stage</Caption>
        <Choice value={root.type} onChange={setRootKind} ariaLabel="First stage"
          options={[{ value: 'group', label: 'Round-robin pools' }, { value: 'knockout', label: 'Knockout pools' }]} />
      </div>

      {teamsLoading ? <Spinner label="Loading teams…" /> : (
        <p className="text-xs text-slate-400 dark:text-slate-500">{teams.length} team{teams.length === 1 ? '' : 's'} registered to this draw.</p>
      )}
      {loadedSaved && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-slate-600 dark:bg-brand-500/10 dark:text-slate-300" data-qa="stage-config-loaded">
          Showing your last setup. Change what you need and generate again.
        </p>
      )}

      {/* Held until teams load, or pools would list raw ids and "0 placed". */}
      {!teamsLoading && <SportContext.Provider value={{ sport, entryType }}>
        {root.type === 'group'
          ? <GroupEditor node={root} onChange={editRoot} entrants={rootEntrants} depth={0} />
          : <KnockoutPoolsEditor node={root as PooledDraft} onChange={editRoot} entrants={rootEntrants} depth={0} />}
      </SportContext.Provider>}

      {teams.length > 0 && root.type === 'group' && (
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <button type="button" className="flex w-full items-center justify-between text-left" onClick={() => setShowManualAllocation((v) => !v)}>
            <Caption>Manual team placement (optional)</Caption>
            <span className="text-xs font-medium text-brand-600 dark:text-brand-400">{showManualAllocation ? 'Hide' : 'Show'}</span>
          </button>
          {showManualAllocation && (
            <div className="mt-3 space-y-2">
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Pin specific teams to a pool before pools are drawn - e.g. keep two strong
                teams apart. Every unpinned team fills the remaining places
                automatically, in registration order.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-64"><PickList className={PILL_PICK} ariaLabel="Team to pin" value={pickTeam} onChange={setPickTeam} placeholder="Choose a team…" searchPlaceholder="Search teams"
                  options={teams.filter((t: any) => !activePins.some(([id]) => id === t.id)).map((t: any) => ({ value: t.id, label: teamLabel(t.id) }))} /></div>
                <div className="w-56"><PickList className={PILL_PICK} ariaLabel="Pool to pin to" value={pickPool} onChange={setPickPool} placeholder="Choose a pool…"
                  options={slotsByPool.map((slots, i) => {
                    const used = pinnedIn(i + 1).length;
                    return { value: String(i + 1), label: `Pool ${poolLetter(i + 1)}`, hint: `${used}/${slots.length} pinned`, disabled: used >= slots.length };
                  })} /></div>
                <Button size="sm" variant="outline" onClick={addPin}
                  disabled={!pickTeam || !pickPool || pinnedIn(Number(pickPool)).length >= (slotsByPool[Number(pickPool) - 1]?.length ?? 0)}>
                  Pin
                </Button>
              </div>
              {activePins.length > 0 && (
                <div className="!mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                  {slotsByPool.map((_, i) => {
                    const ids = pinnedIn(i + 1);
                    if (!ids.length) return null;
                    return (
                      // Label in its own column so wrapped chips line up under the first chip.
                      <div key={i} className="flex items-start gap-1.5 py-2 first:pt-0 last:pb-0">
                        <span className="w-14 shrink-0 text-xs font-medium leading-5 text-slate-500 dark:text-slate-400">Pool {poolLetter(i + 1)}</span>
                        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                          {ids.map((id) => (
                            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-2.5 pr-1 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              {teamLabel(id)}
                              <button type="button" aria-label={`Unpin ${teamLabel(id)}`} onClick={() => removePin(id)}
                                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-slate-700">
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex justify-end">
        <Button onClick={submit} disabled={generateAll.isPending}>{generateAll.isPending ? 'Generating…' : 'Generate all stages'}</Button>
      </div>
    </div>
  );
}
