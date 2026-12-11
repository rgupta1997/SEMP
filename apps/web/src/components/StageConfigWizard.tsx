import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, ChevronRight, Trash2, X } from 'lucide-react';
import {
  KNOCKOUT_POOL_MAX_RANK, LAST_ROUND_ENTRY, defaultGroupRanking, tiebreakerLabel, isReservedRoundLabel, numberPoolMatches, planDraftPool, poolRoundNames,
  suggestByes, type DraftPoolEntrant, type PoolPlan, type PoolSlot,
} from '@semp/shared';
import { api } from '../lib/api';
import { useApi, useApiMutation } from '../lib/hooks';
import { MatchPointsFields, TiebreakerPicker } from './TiebreakerPicker';
import { Button, Card, Checkbox, cn, confirmDialog, Input, PILL_INPUT, PILL_PICK, Spinner, toast } from './ui';
import { PickList } from './PickList';
import {
  PRESETS, bracketRounds, canBranch, fillPools, fromStageNode, isPooled, isPow2, listStages, nameTeams, newBranch, newGroup, newKnockout,
  newKnockoutPools, nodeAt, autoPlaceTree, autoPlacePools, withByes, unplacedIn, pinsFromAllocation, poolCountOf, poolForSlot, poolLetterOf, poolsFeedOn, presetTree, rootStageName, setNodeAt, stageMatchCount, toStageNode, validateNode,
  type BranchDraft, type GroupDraft, type KnockoutDraft, type PooledDraft, type PoolDraft, type PresetKey, type StageNodeDraft, type TokenEntrant,
  type WizardStage,
} from './stageWizardModel';

// Re-exported for callers and tests that import them from here.
export { fillPools, fromStageNode, pinsFromAllocation } from './stageWizardModel';

// The draw's sport, so pool rankings default to and are named in its own terms.
const SportContext = createContext<{ sport: string | null; entryType: string | null }>({ sport: null, entryType: null });

// Step-by-step stage setup: pick a format, set up each stage on its own screen, review, generate.
// The draft tree and the saved shape live in stageWizardModel.ts; this file is only the screens.

// ---------------------------------------------------------------------------
// Small pieces, in the app's pill style
// ---------------------------------------------------------------------------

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

function CheckRow({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    // Checkbox brings its own label, so the row is a div (no nested labels); its click stops at the box.
    <div onClick={() => onChange(!checked)} className="flex w-fit cursor-pointer select-none items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
      <Checkbox checked={checked} onChange={onChange} aria-label={label} />
      {label}
    </div>
  );
}

function NumberInput({ value, onChange, min = 1, max, ariaLabel, qa, invalid, className }: {
  value: number; onChange: (n: number) => void; min?: number; max?: number; ariaLabel: string; qa?: string; invalid?: boolean; className?: string;
}) {
  return (
    <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value) || min)} aria-label={ariaLabel} aria-invalid={invalid || undefined}
      className={cn(PILL_INPUT, '!w-20 text-center font-semibold tabular-nums', invalid && '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500/20', className)} data-qa={qa} />
  );
}

/** A big choice: title, one line on what it means, ticked when chosen. */
function OptionCard({ selected, onClick, title, description, children, qa }: {
  selected: boolean; onClick: () => void; title: string; description: string; children?: ReactNode; qa?: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected} data-qa={qa}
      className={cn('relative flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-left transition',
        selected
          ? 'border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20 dark:border-brand-400 dark:bg-brand-500/10'
          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/60')}>
      {selected && <span className="absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-white"><Check size={12} aria-hidden /></span>}
      <span className="pr-6 text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</span>
      <span className="text-xs text-slate-500 dark:text-slate-400">{description}</span>
      {children}
    </button>
  );
}

/** "Pools → Knockout" as small chips. */
function FlowChips({ flow }: { flow: string[] }) {
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      {flow.map((f, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <ChevronRight size={12} className="text-slate-400" aria-hidden />}
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{f}</span>
        </span>
      ))}
    </span>
  );
}

function Section({ title, hint, children, qa }: { title: string; hint?: ReactNode; children: ReactNode; qa?: string }) {
  return (
    <section className="space-y-2.5" data-qa={qa}>
      <div>
        <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h4>
        {hint && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Settings most people never change, folded away. */
function MoreOptions({ children, summary }: { children: ReactNode; summary?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800" data-qa="more-options">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">More options</span>
          {summary && !open && <span className="block truncate text-xs text-slate-400 dark:text-slate-500">{summary}</span>}
        </span>
        <ChevronDown size={16} className={cn('shrink-0 text-slate-400 transition', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <div className="space-y-5 border-t border-slate-200 p-3 dark:border-slate-800">{children}</div>}
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------------------
// Round-robin pools
// ---------------------------------------------------------------------------

function GroupSettings({ node, onChange, entrants, name }: { node: GroupDraft; onChange: (n: GroupDraft) => void; entrants: TokenEntrant[]; name?: string }) {
  const poolName = (pool: number) => (name ? `${node.numGroups === 1 ? name : `${name} ${poolLetterOf(pool)}`}` : `Pool ${poolLetterOf(pool)}`);
  const maxPools = Math.max(1, Math.floor(entrants.length / 2));
  const tooMany = entrants.length > 0 && node.numGroups > maxPools;
  const small = Math.floor(entrants.length / Math.max(1, node.numGroups));
  const big = Math.ceil(entrants.length / Math.max(1, node.numGroups));
  // Who lands where, by the server's snake split; listed when there are few teams.
  const split = !tooMany && entrants.length <= 16 && node.numGroups > 1
    ? Array.from({ length: node.numGroups }, (_, gi) => ({ name: poolName(gi + 1), teams: entrants.filter((_, i) => poolForSlot(i + 1, node.numGroups) === gi + 1).map((e) => e.label) }))
    : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
          Number of pools
          <NumberInput value={node.numGroups} onChange={(n) => onChange({ ...node, numGroups: Math.max(1, n) })} max={maxPools} invalid={tooMany} ariaLabel="Number of pools" qa="rr-pool-count" />
        </label>
        <CheckRow checked={node.doubleRound} onChange={(v) => onChange({ ...node, doubleRound: v })} label="Play each other twice" />
      </div>
      {tooMany ? (
        <p className="text-xs text-rose-600 dark:text-rose-400" data-qa="too-many-pools">
          {plural(entrants.length, 'team')} can make at most {plural(maxPools, 'pool')}: each pool needs at least 2 teams.
        </p>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400" data-qa="pool-summary">
          {node.numGroups === 1
            ? `All ${entrants.length} teams in one table${name ? ` (${name})` : ''}; everyone plays everyone.`
            : `${entrants.length} teams in ${node.numGroups} pools of ${small === big ? small : `${small}-${big}`}; everyone plays everyone in their pool.`}
        </p>
      )}
      {split && (
        <ul className="space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/40" data-qa="pool-split">
          {split.map((g) => (
            <li key={g.name} className="flex flex-wrap gap-x-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">{g.name}:</span>
              <span className="text-slate-600 dark:text-slate-300">{g.teams.join(g.teams.length === 2 ? ' vs ' : ', ') || '-'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RankingOptions({ node, onChange }: { node: GroupDraft; onChange: (n: GroupDraft) => void }) {
  const { sport, entryType } = useContext(SportContext);
  const sportPoints = defaultGroupRanking(sport);
  return (
    <div className="space-y-2" data-qa="ranking-editor">
      <Caption>How pools are ranked</Caption>
      <CheckRow checked={!!node.points} onChange={(v) => onChange({ ...node, points: v ? { ...sportPoints } : null })} label="Set match points for these pools" />
      {node.points
        ? <MatchPointsFields value={node.points} onChange={(p) => onChange({ ...node, points: p })} />
        : <p className="text-xs text-slate-400 dark:text-slate-500">Win / draw / loss: {sportPoints.win} / {sportPoints.draw} / {sportPoints.loss} (the Point System's group ranking, or the {sport ?? 'sport'} default).</p>}
      <div className="pt-1"><Caption>When teams are level, compare</Caption></div>
      <TiebreakerPicker sport={sport} entryType={entryType} value={node.tiebreakers} onChange={(t) => onChange({ ...node, tiebreakers: t })} />
    </div>
  );
}

const rankingSummary = (node: GroupDraft, sport: string | null, entryType: string | null) => {
  const p = node.points ?? defaultGroupRanking(sport);
  return `Points ${p.win}/${p.draw}/${p.loss}${node.tiebreakers.length ? `, then ${node.tiebreakers.map((t) => tiebreakerLabel(t, sport, entryType)).join(', ')}` : ''}`;
};

// ---------------------------------------------------------------------------
// One knockout bracket
// ---------------------------------------------------------------------------

function BracketSettings({ node, onChange, entrants }: { node: KnockoutDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[] }) {
  const n = entrants.length;
  const rounds = bracketRounds(n);
  const byes = n >= 2 ? 2 ** Math.ceil(Math.log2(n)) - n : 0;
  return (
    <div className="space-y-3">
      {n >= 2 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400" data-qa="bracket-rounds">
          {n} teams, lose and you're out:
          {rounds.map((r, i) => (
            <span key={r} className="flex items-center gap-1.5">
              {i > 0 && <ChevronRight size={12} className="text-slate-400" aria-hidden />}
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{r}</span>
            </span>
          ))}
        </p>
      )}
      {byes > 0 && <p className="text-xs text-slate-400 dark:text-slate-500">{plural(byes, 'team')} get a bye straight into the second round.</p>}
      {/* No semi-finals below 4 teams, so no play-off; still shown if it was ticked, to untick. */}
      {(n >= 4 || node.thirdPlaceMatch) && (
        <div className="space-y-1">
          <CheckRow checked={node.thirdPlaceMatch} onChange={(v) => onChange({ ...node, thirdPlaceMatch: v })} label="Play a 3rd place match" />
          {!node.thirdPlaceMatch && (
            <p className="pl-7 text-xs text-slate-400 dark:text-slate-500">
              Without it, both semi-final losers share 3rd (or turn on "rank the semi-final losers" in the Point System).
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function BracketPairings({ node, onChange, entrants }: { node: KnockoutDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[] }) {
  const n = entrants.length;
  const pow2 = isPow2(n);
  const setManual = (manual: boolean) => {
    if (!manual) { onChange({ ...node, seeding: 'auto' }); return; }
    const pairCount = Math.max(1, Math.floor(n / 2));
    onChange({ ...node, seeding: 'manual', manualPairs: node.manualPairs.length === pairCount ? node.manualPairs : Array.from({ length: pairCount }, () => ({ home: null, away: null })) });
  };
  const setPair = (i: number, side: 'home' | 'away', token: string) =>
    onChange({ ...node, manualPairs: node.manualPairs.map((p, idx) => (idx === i ? { ...p, [side]: token || null } : p)) });
  const options = [{ value: '', label: '- bye -' }, ...entrants.map((t) => ({ value: t.token, label: t.label }))];
  return (
    <div className="space-y-2">
      <Caption>First-round pairings</Caption>
      <CheckRow checked={node.seeding === 'manual'} onChange={setManual} label="Pick every first-round pairing myself" />
      <p className="text-xs text-slate-400 dark:text-slate-500">
        {pow2 ? 'Otherwise teams are paired automatically in draw order.' : `Picking pairings needs 2, 4, 8 or 16 teams; this bracket has ${n}, so it pairs automatically.`}
      </p>
      {node.seeding === 'manual' && pow2 && node.manualPairs.map((p, i) => (
        <div key={i} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <PickList className={PILL_PICK} ariaLabel={`Match ${i + 1} home`} value={p.home ?? ''} onChange={(v) => setPair(i, 'home', v)} options={options} searchPlaceholder="Search teams" />
          <span className="text-center text-xs text-slate-400 dark:text-slate-500">vs</span>
          <PickList className={PILL_PICK} ariaLabel={`Match ${i + 1} away`} value={p.away ?? ''} onChange={(v) => setPair(i, 'away', v)} options={options} searchPlaceholder="Search teams" />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Knockout pools
// ---------------------------------------------------------------------------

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

// Numbered rounds a team can pick: only rounds the pool really has, short of its last one
// (that is "Joins the last match"). Never a round the pool can't reach.
function lastReachableRound(entrants: DraftPoolEntrant[], index: number): number {
  const own = entrants.length >= 2 ? planDraftPool(entrants) : null;
  if (own && own.issues.length === 0) return Math.max(1, own.rounds.length - 1);
  const others = entrants.filter((_, i) => i !== index);
  const rest = others.length >= 2 ? planDraftPool(others) : null;
  if (rest && rest.issues.length === 0) return Math.max(1, rest.rounds.length);
  return Math.min(MAX_ENTRY_ROUND, Math.max(1, Math.ceil(Math.log2(Math.max(2, entrants.length))) - 1));
}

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

// The bracket line joining a round-1 pair in the team list, with the match number on the join.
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

/** Each round's name, as custom name or default. Names come from the pools as Generate will build them (unplaced teams added, byes suggested). */
function roundNaming(node: PooledDraft, entrants: TokenEntrant[]) {
  const plans: PoolPlan[] = node.pools.map((p) => planDraftPool(p.entrants));
  const preview = withByes(autoPlacePools(node, entrants).pools).map((p) => planDraftPool(p.entrants));
  const roundCount = Math.max(0, ...preview.map((p) => p.rounds.length));
  // Only a pool that plans out cleanly knows its last round; a half-built one must not call round 1 the pool final.
  const longest = preview.filter((p) => p.issues.length === 0).sort((a, b) => b.rounds.length - a.rounds.length)[0];
  const plannedRounds = longest?.rounds.length ?? 0;
  // Same names Generate will use, so the prefilled fields match the fixtures.
  const defaultNames = longest ? poolRoundNames(plannedRounds, longest.rounds.map((m) => m.length), { feedsOn: poolsFeedOn(node) }) : [];
  const defaultName = (round: number) => (round < plannedRounds ? defaultNames[round] : `Round ${round + 1}`);
  const nameOf = (round: number) => node.roundNames[round]?.trim() || defaultName(round);
  return { plans, roundCount, defaultName, nameOf };
}

function KnockoutPoolsEditor({ node, onChange, entrants }: { node: PooledDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[] }) {
  const labelOf = (token: string) => entrants.find((e) => e.token === token)?.label ?? token;
  const { plans, nameOf } = roundNaming(node, entrants);
  const positions = numberPoolMatches(plans);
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
    <div className="space-y-3" data-qa="knockout-pools">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
          Number of pools
          <NumberInput value={node.pools.length} max={26} onChange={setPoolCount} ariaLabel="Number of knockout pools" qa="ko-pool-count" />
        </label>
        <div className="flex items-center gap-3">
          <span className={cn('text-xs', unplaced.length ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500')} data-qa="ko-unplaced">
            {unplaced.length ? `${unplaced.length} of ${entrants.length} not placed yet` : `All ${entrants.length} placed`}
          </span>
          <Button size="sm" variant="outline" onClick={() => setPools(fillPools(node.pools, entrants))} disabled={unplaced.length === 0} data-qa="ko-fill-pools">
            Fill pools in order
          </Button>
        </div>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        List each pool in bracket order: neighbours meet in the first round (the lines show the pairs). A team that starts
        later (a bye or a seed) meets the winner beside it. Teams you don't place are added to the pools in order, with byes, when you generate.
      </p>

      {node.pools.map((pool, pi) => {
        const plan = plans[pi];
        const pairs = roundOnePairs(pool.entrants);
        return (
          <Card key={pi} className="space-y-2 p-3" data-qa={`ko-pool-${poolLetterOf(pi + 1)}`}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Pool {poolLetterOf(pi + 1)}</span>
              <span className="text-xs text-slate-400 dark:text-slate-500">{plural(pool.entrants.length, 'team')}</span>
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
                        <span className="block text-[11px] text-amber-600 dark:text-amber-400" data-qa="ko-alone">No first-round opponent: add a team below it, or let it start later</span>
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
                            { value: String(r + 1), label: r === 0 ? `Plays ${entryName(0)}` : `Starts in ${entryName(r)}` })),
                          { value: LAST_ROUND_ENTRY, label: `Starts in the last match${lastRoundName(pi) ? ` (${lastRoundName(pi)})` : ''}` },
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
                          <span className="text-[11px] text-slate-400">{plural(matches.length, 'match').replace('matchs', 'matches')}</span>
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
    </div>
  );
}

/** Shows the default name as real text; leaving it unchanged (or clearing it) keeps the default, which still tracks pool changes. */
function RoundNameInput({ stored, fallback, onChange, className, invalid, qa }: { stored: string; fallback: string; onChange: (v: string) => void; className: string; invalid: boolean; qa: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input className={className} aria-invalid={invalid || undefined} data-qa={qa}
      value={draft ?? (stored.trim() || fallback)}
      onFocus={() => setDraft(stored.trim() || fallback)}
      onBlur={() => setDraft(null)}
      onChange={(e) => { setDraft(e.target.value); onChange(e.target.value.trim() === fallback ? '' : e.target.value); }} />
  );
}

function KnockoutRoundNames({ node, onChange, entrants }: { node: PooledDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[] }) {
  const { roundCount, defaultName } = roundNaming(node, entrants);
  const feedsOn = poolsFeedOn(node);
  const setRoundName = (round: number, name: string) => {
    const names = [...node.roundNames];
    while (names.length <= round) names.push('');
    names[round] = name;
    onChange({ ...node, roundNames: names });
  };
  return roundCount === 0 ? <p className="text-xs text-slate-400 dark:text-slate-500">Round names can be set once the pools have teams.</p> : (
    <div className="space-y-2">
      <Caption>Round names</Caption>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {Array.from({ length: roundCount }, (_, r) => {
          // Flag a reserved name as it's typed, not only on Generate.
          const taken = feedsOn && isReservedRoundLabel(node.roundNames[r]);
          return (
            <WizField key={r} label={`Round ${r + 1}`}>
              <RoundNameInput className={cn(PILL_INPUT, taken && '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500/20')} invalid={taken}
                stored={node.roundNames[r] ?? ''} fallback={defaultName(r)} onChange={(v) => setRoundName(r, v)} qa={`ko-round-name-${r + 1}`} />
              {taken && <span className="mt-1 block px-2 text-[11px] text-rose-600 dark:text-rose-400" data-qa="ko-round-name-taken">"{node.roundNames[r]?.trim()}" is kept for the event's knockout</span>}
            </WizField>
          );
        })}
      </div>
      <p className="text-xs text-slate-400 dark:text-slate-500">These are the default names; type over any of them to rename the round.{feedsOn && " Final, SF and QF are kept for the event's own knockout, so pool rounds need other names (e.g. \"P.F\", \"Q.F\")."}</p>
    </div>
  );
}

// Starting values when switched on: 0, 2, 4... per round, and a clear jump for winning the pool.
const REACH_STEP = 2;
const defaultReach = (rounds: number) => ({ rounds: Array.from({ length: rounds }, (_, r) => r * REACH_STEP), winner: (rounds + 1) * REACH_STEP });

function PoolReachPoints({ node, onChange, entrants }: { node: PooledDraft; onChange: (n: KnockoutDraft) => void; entrants: TokenEntrant[] }) {
  const { roundCount, nameOf } = roundNaming(node, entrants);
  const reach = node.reachPoints;
  const setRound = (round: number, value: number) => {
    const rounds = Array.from({ length: Math.max(roundCount, reach!.rounds.length) }, (_, r) => reach!.rounds[r] ?? 0);
    rounds[round] = value;
    onChange({ ...node, reachPoints: { ...reach!, rounds } });
  };
  return (
    <div className="space-y-2" data-qa="pool-reach">
      <Caption>Points for this stage</Caption>
      <CheckRow checked={!!reach} onChange={(on) => onChange({ ...node, reachPoints: on ? defaultReach(roundCount) : null })} label="Score by the furthest round reached" />
      {!reach ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">Off: pool matches count like any other match in the Point System.</p>
      ) : roundCount === 0 ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">Points per round can be set once the pools have teams.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {Array.from({ length: roundCount }, (_, r) => (
              <WizField key={r} label={`Reached ${nameOf(r)}`}>
                <NumberInput min={0} value={reach.rounds[r] ?? 0} onChange={(n) => setRound(r, n)} ariaLabel={`Points for reaching ${nameOf(r)}`} qa={`pool-reach-${r + 1}`} />
              </WizField>
            ))}
            <WizField label="Won the pool">
              <NumberInput min={0} value={reach.winner} onChange={(n) => onChange({ ...node, reachPoints: { ...reach, winner: n } })} ariaLabel="Points for winning the pool" qa="pool-reach-winner" />
            </WizField>
          </div>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            A team gets the points of the furthest round it reaches, not points per win, so a team that joins in a later round gets that round's points once it plays.
            These replace match points for this stage; with Placings, the final stage's placing is added on top.
          </p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Who goes through: a stage's branches, as sentences
// ---------------------------------------------------------------------------

const KO_POOL_PICK = [
  { value: '1-1', label: 'Winners' },
  { value: '1-2', label: 'Winners and runners-up' },
  { value: '2-2', label: 'Runners-up' },
];

function WhoGoesThrough({ stage, stages, onChange, onOpen }: {
  stage: WizardStage; stages: WizardStage[]; onChange: (n: StageNodeDraft) => void; onOpen: (stageIndex: number) => void;
}) {
  const { sport } = useContext(SportContext);
  const node = stage.node as GroupDraft | PooledDraft;
  const pooled = isPooled(node);
  const pools = poolCountOf(node);
  const poolSize = pooled ? KNOCKOUT_POOL_MAX_RANK : Math.max(1, Math.floor(stage.entrants.length / pools));
  const each = pools > 1;
  const setBranches = (branches: BranchDraft[]) => onChange({ ...node, branches } as StageNodeDraft);
  const update = (i: number, patch: Partial<BranchDraft>) => setBranches(node.branches.map((b, bi) => (bi === i ? { ...b, ...patch } : b)));
  const used = node.branches.reduce((m, b) => Math.max(m, b.rankTo), 0);
  const canAdd = used < poolSize;
  const add = () => {
    const from = used + 1;
    if (pooled) {
      setBranches([...node.branches, from === 1 ? newBranch('League', 1, 1, newGroup(sport, 1)) : newBranch('Runners-up', 2, 2)]);
      return;
    }
    const to = Math.min(poolSize, from + 1);
    const label = node.branches.length === 0 ? 'Knockout' : node.branches.length === 1 ? 'Plate' : `Stage ${stages.length + 1}`;
    setBranches([...node.branches, newBranch(label, from, to)]);
  };
  const childIndex = (bi: number) => stages.findIndex((s) => s.from?.stageIndex === stages.indexOf(stage) && s.from.branchIndex === bi);
  const endNote = pooled
    ? 'Nobody goes on: each pool final decides that pool.'
    : pools === 1
      ? 'Nobody goes on: this table is the final result.'
      : 'Nobody goes on: final positions come from these pools (pool winners compared first, then the 2nds, and so on).';

  return (
    <Section title="Who goes through?" hint={pooled ? 'A knockout pool can send on its winner and the loser of its final.' : `Pick which places ${each ? 'in each pool ' : ''}move on, and to which next stage.`} qa="who-goes-through">
      {node.branches.length === 0 && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-800/40 dark:text-slate-400" data-qa="no-next-stage">{endNote}</p>}
      <div className="space-y-2">
        {node.branches.map((b, bi) => {
          const target = childIndex(bi);
          const teams = (b.rankTo - b.rankFrom + 1) * pools;
          return (
            <div key={b.id} className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-200" data-qa="branch-row">
              {pooled ? (
                <PickList className={cn(PILL_PICK, '!w-56')} ariaLabel="Who goes through" value={`${b.rankFrom}-${b.rankTo}`}
                  onChange={(v) => { const [f, t] = v.split('-').map(Number); update(bi, { rankFrom: f, rankTo: t }); }} options={KO_POOL_PICK} />
              ) : (
                <>
                  <span>Places</span>
                  <NumberInput value={b.rankFrom} max={poolSize} onChange={(n) => update(bi, { rankFrom: n })} ariaLabel="From place" className="!w-16" />
                  <span>to</span>
                  <NumberInput value={b.rankTo} max={poolSize} onChange={(n) => update(bi, { rankTo: n })} ariaLabel="To place" className="!w-16" />
                </>
              )}
              <span className="text-slate-500 dark:text-slate-400">{pooled ? `of ${each ? 'each pool' : 'the pool'} go to` : `${each ? 'of each pool ' : ''}go to`}</span>
              <button type="button" onClick={() => target >= 0 && onOpen(target)} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 font-semibold text-brand-700 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-300" data-qa="branch-open">
                {b.label.trim() || 'Next stage'} <ChevronRight size={14} aria-hidden />
              </button>
              <span className="text-xs text-slate-400 dark:text-slate-500">{plural(Math.max(0, teams), 'team')}</span>
              <Button size="sm" variant="ghost" className="ml-auto text-rose-600 dark:text-rose-400" onClick={() => setBranches(node.branches.filter((_, i) => i !== bi))} aria-label={`Remove ${b.label || 'next stage'}`} title="Remove this next stage">
                <Trash2 size={14} />
              </Button>
            </div>
          );
        })}
      </div>
      <Button size="sm" variant="outline" onClick={add} disabled={!canAdd} data-qa="add-branch"
        title={canAdd ? undefined : 'Every place already goes to a next stage'}>
        {node.branches.length === 0 ? '+ Send teams to a next stage' : '+ Send more places somewhere else'}
      </Button>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

type StageKind = 'group' | 'bracket' | 'pools';
const kindOf = (node: StageNodeDraft): StageKind => (node.type === 'group' ? 'group' : node.pools ? 'pools' : 'bracket');
const KIND_LOOK: Record<StageKind, { title: string; description: string }> = {
  group: { title: 'Round-robin pools', description: 'Everyone plays everyone in their pool; a table decides the order.' },
  bracket: { title: 'Knockout bracket', description: 'One bracket; lose and you are out.' },
  pools: { title: 'Knockout pools', description: 'Each pool is its own mini knockout, with byes and late seeds.' },
};
const typeLabel = (node: StageNodeDraft) => KIND_LOOK[kindOf(node)].title;

function StageStep({ stage, stages, index, onChange, onRename, onOpen, manualPlacement }: {
  stage: WizardStage; stages: WizardStage[]; index: number;
  onChange: (n: StageNodeDraft) => void; onRename: (label: string) => void; onOpen: (stageIndex: number) => void; manualPlacement?: ReactNode;
}) {
  const { sport, entryType } = useContext(SportContext);
  const node = stage.node;
  const isRoot = stage.from == null;
  const kinds: StageKind[] = isRoot ? ['group', 'pools'] : ['bracket', 'group', 'pools'];
  const setKind = (kind: StageKind) => {
    if (kind === kindOf(node)) return;
    // Pools of either kind keep their next stages; a knockout pool sends on 2 places at most.
    const keep = canBranch(node) ? node.branches : [];
    if (kind === 'bracket') { onChange(newKnockout()); return; }
    if (kind === 'group') { onChange({ ...newGroup(sport, isRoot ? Math.max(2, poolCountOf(node)) : 1), branches: keep }); return; }
    const pooled = newKnockoutPools(isRoot ? Math.max(2, poolCountOf(node)) : 1) as PooledDraft;
    onChange({ ...pooled, branches: keep.filter((b) => b.rankFrom <= KNOCKOUT_POOL_MAX_RANK).map((b) => ({ ...b, rankTo: Math.min(b.rankTo, KNOCKOUT_POOL_MAX_RANK) })) });
  };
  const issue = validateNode(isPooled(node) ? autoPlaceTree(node, stage.entrants) : node, stage.entrants, stage.name, false);
  const advanced = node.type === 'group'
    ? <><RankingOptions node={node} onChange={onChange} />{manualPlacement}</>
    : isPooled(node) ? <><KnockoutRoundNames node={node} onChange={onChange} entrants={stage.entrants} /><PoolReachPoints node={node} onChange={onChange} entrants={stage.entrants} /></>
      : stage.entrants.length >= 2 ? <BracketPairings node={node} onChange={onChange} entrants={stage.entrants} /> : null;

  return (
    <div className="space-y-6" data-qa={`stage-step-${index}`}>
      <div className="space-y-1">
        <Caption>Stage {index + 1} of {stages.length}</Caption>
        {isRoot ? (
          <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">How does the first stage work?</h3>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64 max-w-full"><WizField label="Stage name"><Input className={PILL_INPUT} value={nodeLabel(stages, stage)} onChange={(e) => onRename(e.target.value)} placeholder="e.g. Cup" data-qa="stage-name" /></WizField></div>
          </div>
        )}
        <p className="text-sm text-slate-500 dark:text-slate-400" data-qa="stage-who">
          {isRoot ? `All ${plural(stage.entrants.length, 'team')} registered to this draw.` : `${plural(stage.entrants.length, 'team')}: ${stage.from!.who.toLowerCase()} from ${stage.from!.name}.`}
        </p>
      </div>

      <Section title={isRoot ? 'Format' : 'How do they play?'}>
        <div className={cn('grid gap-2', kinds.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
          {kinds.map((k) => (
            <OptionCard key={k} selected={kindOf(node) === k} onClick={() => setKind(k)} title={KIND_LOOK[k].title} description={KIND_LOOK[k].description} qa={`stage-kind-${k}`} />
          ))}
        </div>
      </Section>

      <Section title={node.type === 'group' ? 'Pools' : isPooled(node) ? 'Pools and order' : 'Bracket'}>
        {node.type === 'group'
          ? <GroupSettings node={node} onChange={onChange} entrants={stage.entrants} name={isRoot ? undefined : stage.name} />
          : isPooled(node)
            ? <KnockoutPoolsEditor node={node} onChange={onChange} entrants={stage.entrants} />
            : <BracketSettings node={node} onChange={onChange} entrants={stage.entrants} />}
      </Section>

      {canBranch(node) && <WhoGoesThrough stage={stage} stages={stages} onChange={onChange} onOpen={onOpen} />}

      {advanced && <MoreOptions summary={node.type === 'group' ? rankingSummary(node, sport, entryType) : isPooled(node) ? (node.reachPoints ? 'Round names, points by round reached' : 'Round names, points') : 'First-round pairings'}>{advanced}</MoreOptions>}

      {issue && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" data-qa="stage-issue">To fix: {issue.replace(`${stage.name}: `, '').replace(`${stage.name}, `, '')}</p>}
    </div>
  );
}

/** A later stage's name as typed (blank allowed while editing). */
function nodeLabel(stages: WizardStage[], stage: WizardStage): string {
  const parent = stages[stage.from!.stageIndex].node;
  return canBranch(parent) ? parent.branches[stage.from!.branchIndex].label : stage.name;
}

function FormatStep({ chosen, onChoose, hasSaved }: { chosen: PresetKey | 'saved' | null; onChoose: (k: PresetKey | 'saved') => void; hasSaved: boolean }) {
  return (
    <div className="space-y-4" data-qa="format-step">
      <div>
        <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">How should this draw be played?</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">Pick the closest shape. You can change every detail in the next steps.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {hasSaved && (
          <OptionCard selected={chosen === 'saved'} onClick={() => onChoose('saved')} title="Your last setup" description="Start from the stages this draw was last generated with." qa="preset-saved" />
        )}
        {PRESETS.map((p) => (
          <OptionCard key={p.key} selected={chosen === p.key} onClick={() => onChoose(p.key)} title={p.title} description={p.description} qa={`preset-${p.key}`}>
            <FlowChips flow={p.flow} />
          </OptionCard>
        ))}
      </div>
    </div>
  );
}

function stageDetail(stage: WizardStage): string {
  const n = stage.node;
  if (n.type === 'group') return n.numGroups === 1 ? 'One table' : `${n.numGroups} pools`;
  if (n.pools) return `${plural(n.pools.length, 'knockout pool')}`;
  return bracketRounds(stage.entrants.length).join(' › ') || '-';
}

function ReviewStep({ stages, issues, notes, onOpen }: { stages: WizardStage[]; issues: (string | null)[]; notes: string[]; onOpen: (i: number) => void }) {
  const depth = (s: WizardStage) => s.path.length;
  const columns = Array.from({ length: Math.max(...stages.map(depth)) + 1 }, (_, d) => stages.map((s, i) => ({ s, i })).filter(({ s }) => depth(s) === d));
  const total = stages.reduce((sum, s) => sum + stageMatchCount(s.node, s.entrants.length), 0);
  const open = issues.filter(Boolean).length;
  return (
    <div className="space-y-5" data-qa="review-step">
      <div>
        <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Check and generate</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {plural(stages.length, 'stage')}, about {plural(total, 'match').replace('matchs', 'matches')}. Every stage is created now; later stages show
          placeholders such as "1st in Pool A" until the results are in.
        </p>
      </div>
      <div className="flex items-stretch gap-2 overflow-x-auto pb-1" data-qa="review-flow">
        {columns.map((col, ci) => (
          <div key={ci} className="flex items-center gap-2">
            {ci > 0 && <ArrowRight size={16} className="shrink-0 text-slate-300 dark:text-slate-600" aria-hidden />}
            <div className="flex flex-col gap-2">
              {col.map(({ s, i }) => (
                <button type="button" key={i} onClick={() => onOpen(i)} data-qa="review-stage"
                  className={cn('w-52 rounded-xl border p-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60',
                    issues[i] ? 'border-amber-300 dark:border-amber-500/40' : 'border-slate-200 dark:border-slate-700')}>
                  {s.from && <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">{s.from.who} from {s.from.name}</span>}
                  <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{s.name}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">{typeLabel(s.node)} · {plural(s.entrants.length, 'team')}</span>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{stageDetail(s)} · {plural(stageMatchCount(s.node, s.entrants.length), 'match').replace('matchs', 'matches')}</span>
                  {issues[i] && <span className="mt-1 block text-[11px] font-semibold text-amber-700 dark:text-amber-300">Needs attention</span>}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {notes.map((n) => <p key={n} className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600 dark:bg-slate-800/40 dark:text-slate-300" data-qa="review-note">{n}</p>)}
      {open > 0 && (
        <div className="space-y-1.5" data-qa="review-issues">
          {issues.map((msg, i) => msg && (
            <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" data-qa="review-issue">
              <span className="min-w-0">{msg}</span>
              <Button size="sm" variant="outline" onClick={() => onOpen(i)}>Fix</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Stepper({ labels, current, onGo, warn }: { labels: string[]; current: number; onGo: (i: number) => void; warn: boolean[] }) {
  return (
    <ol className="flex items-center gap-1 overflow-x-auto pb-1" data-qa="wizard-steps">
      {labels.map((l, i) => (
        <li key={i} className="flex shrink-0 items-center gap-1">
          {i > 0 && <ChevronRight size={14} className="text-slate-300 dark:text-slate-600" aria-hidden />}
          <button type="button" onClick={() => onGo(i)} aria-current={i === current ? 'step' : undefined} data-qa={`wizard-step-${i}`}
            className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition',
              i === current ? 'bg-brand-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800')}>
            <span className={cn('grid h-4 w-4 place-items-center rounded-full text-[10px] tabular-nums', i === current ? 'bg-white/25' : 'bg-slate-200 dark:bg-slate-700')}>{i + 1}</span>
            <span className="max-w-[9rem] truncate">{l}</span>
            {warn[i] && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-label="needs attention" />}
          </button>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// The wizard
// ---------------------------------------------------------------------------

export function StageConfigWizard({ tournamentDisciplineId, onGenerated }: { tournamentDisciplineId: string; onGenerated: () => void }) {
  const teamsPath = `/teams?tournament_discipline_id=${tournamentDisciplineId}`;
  const { data: teams = [], isLoading: teamsLoading } = useApi<any[]>(teamsPath);
  const { data: tables } = useApi<{ sport: string | null; entry_type: string | null }>(`/tournament-disciplines/${tournamentDisciplineId}/standings-tables`);
  const sport = tables?.sport ?? null;
  const entryType = tables?.entry_type ?? null;
  const [root, setRoot] = useState<StageNodeDraft>(() => newGroup());
  const [chosen, setChosen] = useState<PresetKey | 'saved' | null>(null);
  const [saved, setSaved] = useState<StageNodeDraft | null>(null);
  const [step, setStep] = useState(0);
  // Once the sport is known, start the pools from its tie-breaker order (until edited).
  const rootEdited = useRef(false);
  useEffect(() => {
    if (sport && !rootEdited.current) setRoot((r) => (r.type === 'group' ? { ...r, tiebreakers: defaultGroupRanking(sport).tiebreakers } : r));
  }, [sport]);
  const editRoot = (n: StageNodeDraft) => { rootEdited.current = true; setRoot(n); };
  // teamId -> pool (1-based). Converted to slot indexes only at submit.
  const [pins, setPins] = useState<Record<string, number>>({});
  // Reconfiguring starts from the last generated setup, not from scratch.
  const { data: draw } = useApi<{ format_config?: { root?: unknown; manualAllocation?: unknown } }>(`/tournament-disciplines/${tournamentDisciplineId}`);
  useEffect(() => {
    if (saved || rootEdited.current || !draw) return;
    const last = fromStageNode(draw.format_config?.root, sport);
    if (!last || (last.type !== 'group' && !isPooled(last))) return;
    rootEdited.current = true; // the sport default must not overwrite saved tie-breakers
    setSaved(last); setRoot(last); setChosen('saved'); setStep(1);
    if (last.type === 'group') setPins((p) => (Object.keys(p).length ? p : pinsFromAllocation(draw.format_config?.manualAllocation, Math.max(1, last.numGroups))));
  }, [draw]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pickTeam, setPickTeam] = useState('');
  const [pickPool, setPickPool] = useState('');
  const [error, setError] = useState<string | null>(null);

  const rootEntrants: TokenEntrant[] = useMemo(() => teams.map((t: any) => ({
    token: t.id,
    label: t.organizations?.short_name || t.organizations?.name ? `${t.name} - ${t.organizations.short_name || t.organizations.name}` : t.name,
  })), [teams]);
  const stages = useMemo(() => listStages(root, rootEntrants), [root, rootEntrants]);
  // What Generate will build: unplaced knockout-pool teams placed in order. Checks and counts use it.
  const planned = useMemo(() => autoPlaceTree(root, rootEntrants), [root, rootEntrants]);
  const plannedStages = useMemo(() => listStages(planned, rootEntrants), [planned, rootEntrants]);
  const issues = plannedStages.map((s) => validateNode(s.node, s.entrants, s.name, false));
  const autoPlaced = stages.flatMap((s) => (isPooled(s.node) && unplacedIn(s.node, s.entrants).length
    ? [`${s.name}: ${plural(unplacedIn(s.node, s.entrants).length, 'team')} not placed yet will be added to the pools in order, with byes.`] : []));
  const reviewIndex = stages.length + 1;
  const current = Math.min(step, reviewIndex);

  const choose = (k: PresetKey | 'saved') => {
    if (k === chosen) return;
    setChosen(k);
    editRoot(k === 'saved' && saved ? saved : presetTree(k as PresetKey, rootEntrants, sport));
  };
  const setStage = (s: WizardStage, n: StageNodeDraft) => editRoot(setNodeAt(root, s.path, n));
  const renameStage = (s: WizardStage, label: string) => {
    const parentPath = s.path.slice(0, -1);
    const parent = nodeAt(root, parentPath);
    if (!canBranch(parent)) return;
    const bi = s.path[s.path.length - 1];
    editRoot(setNodeAt(root, parentPath, { ...parent, branches: parent.branches.map((b, i) => (i === bi ? { ...b, label } : b)) } as StageNodeDraft));
  };

  // Manual placement: only for round-robin first stages.
  const numGroups = Math.max(1, (root.type === 'group' ? root.numGroups : 1) || 1);
  const teamLabel = (id: string) => rootEntrants.find((e) => e.token === id)?.label ?? id;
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
  const manualPlacement = root.type === 'group' && teams.length > 0 ? (
    <div className="space-y-2" data-qa="manual-placement">
      <Caption>Keep teams in a pool</Caption>
      <p className="text-xs text-slate-400 dark:text-slate-500">Put a team in a chosen pool before the rest are drawn, e.g. to keep two strong teams apart. Everyone else fills the remaining places in registration order.</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-64"><PickList className={PILL_PICK} ariaLabel="Team to pin" value={pickTeam} onChange={setPickTeam} placeholder="Choose a team…" searchPlaceholder="Search teams"
          options={teams.filter((t: any) => !activePins.some(([id]) => id === t.id)).map((t: any) => ({ value: t.id, label: teamLabel(t.id) }))} /></div>
        <div className="w-56"><PickList className={PILL_PICK} ariaLabel="Pool to pin to" value={pickPool} onChange={setPickPool} placeholder="Choose a pool…"
          options={slotsByPool.map((slots, i) => {
            const usedSlots = pinnedIn(i + 1).length;
            return { value: String(i + 1), label: `Pool ${poolLetterOf(i + 1)}`, hint: `${usedSlots}/${slots.length} placed`, disabled: usedSlots >= slots.length };
          })} /></div>
        <Button size="sm" variant="outline" onClick={addPin} disabled={!pickTeam || !pickPool || pinnedIn(Number(pickPool)).length >= (slotsByPool[Number(pickPool) - 1]?.length ?? 0)}>Place</Button>
      </div>
      {activePins.length > 0 && (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {slotsByPool.map((_, i) => {
            const ids = pinnedIn(i + 1);
            if (!ids.length) return null;
            return (
              <div key={i} className="flex items-start gap-1.5 py-2 first:pt-0 last:pb-0">
                <span className="w-14 shrink-0 text-xs font-medium leading-5 text-slate-500 dark:text-slate-400">Pool {poolLetterOf(i + 1)}</span>
                <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {ids.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-2.5 pr-1 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {teamLabel(id)}
                      <button type="button" aria-label={`Unpin ${teamLabel(id)}`} onClick={() => removePin(id)} className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-slate-700"><X size={12} /></button>
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  ) : undefined;

  const generateAll = useApiMutation(
    (body: any) => api('POST', `/tournament-disciplines/${tournamentDisciplineId}/fixtures/generate-all`, body),
    [`/tournament-disciplines/${tournamentDisciplineId}/fixtures`, teamsPath],
    () => { toast.success('Draw generated'); onGenerated(); },
  );

  // Points per round reached can be saved on their own: fixtures and results stay as they are.
  const reachOf = (n: StageNodeDraft) => JSON.stringify(listStages(n, rootEntrants).map((s) => (isPooled(s.node) ? s.node.reachPoints : null)));
  const hasPoolStage = stages.some((s) => isPooled(s.node));
  const pointsChanged = !!saved && reachOf(root) !== reachOf(saved);
  const savePoints = useApiMutation(
    (body: any) => api('PUT', `/tournament-disciplines/${tournamentDisciplineId}/stage-points`, body),
    [`/tournament-disciplines/${tournamentDisciplineId}`],
    () => { toast.success('Points saved. Fixtures and results are unchanged.'); setSaved(root); },
  );
  const [checkingPoints, setCheckingPoints] = useState(false);
  // Played matches get the new points too, which changes the standings: ask first.
  const saveOnlyPoints = async () => {
    setError(null);
    const config = { root: toStageNode(root) };
    setCheckingPoints(true);
    let played = 0;
    try { played = (await api<{ played: number }>('PUT', `/tournament-disciplines/${tournamentDisciplineId}/stage-points`, { config, dry_run: true })).played; }
    catch (e: any) { setError(e.message); return; }
    finally { setCheckingPoints(false); }
    if (played > 0) {
      const ok = await confirmDialog({
        title: 'Change points for matches already played?',
        message: `${played} ${played === 1 ? 'match' : 'matches'} in this stage ${played === 1 ? 'is' : 'are'} already played. The new points apply to ${played === 1 ? 'it' : 'them'} too, so team totals and the standings will change for teams that have already played. You can change the points back later.`,
        confirmLabel: 'Change points and standings',
        tone: 'danger',
      });
      if (!ok) return;
    }
    savePoints.mutate({ config, confirm_played: played > 0 }, { onError: (e: any) => setError(e.message) });
  };

  const submit = () => {
    setError(null);
    const err = validateNode(planned, rootEntrants, rootStageName(planned));
    if (err) { setError(err); return; }
    if (root.type !== 'group') {
      generateAll.mutate({ config: { root: toStageNode(planned), manualAllocation: [] } }, { onError: (e: any) => setError(e.message) });
      return;
    }
    // Each pinned team takes the next free slot of its pool.
    const nextSlot = slotsByPool.map(() => 0);
    const manualAllocation = activePins.flatMap(([teamId, pool]) => {
      const slotIndex = slotsByPool[pool - 1][nextSlot[pool - 1]++];
      return slotIndex ? [{ slotIndex, teamId }] : [];
    });
    generateAll.mutate({ config: { root: toStageNode(planned), manualAllocation } }, { onError: (e: any) => setError(e.message) });
  };

  const labels = ['Format', ...stages.map((s) => s.name), 'Review'];
  const warn = [false, ...issues.map(Boolean), false];
  const go = (i: number) => { setError(null); setStep(Math.max(0, Math.min(i, reviewIndex))); };

  if (teamsLoading) return <Spinner label="Loading teams…" />;
  return (
    <SportContext.Provider value={{ sport, entryType }}>
      <div className="space-y-5">
        <Stepper labels={labels} current={current} onGo={(i) => (chosen || i === 0 ? go(i) : undefined)} warn={warn} />
        {saved && current > 0 && (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-slate-600 dark:bg-brand-500/10 dark:text-slate-300" data-qa="stage-config-loaded">
            Showing your last setup. Change what you need and generate again{hasPoolStage ? ', or change only the points per round and save them on their own' : ''}.
          </p>
        )}

        {current === 0 && <FormatStep chosen={chosen} onChoose={choose} hasSaved={!!saved} />}
        {current > 0 && current < reviewIndex && (
          <StageStep key={stages[current - 1].path.join('.') || 'root'} stage={stages[current - 1]} stages={stages} index={current - 1}
            onChange={(n) => setStage(stages[current - 1], n)} onRename={(l) => renameStage(stages[current - 1], l)}
            onOpen={(i) => go(i + 1)} manualPlacement={current === 1 ? manualPlacement : undefined} />
        )}
        {current === reviewIndex && <ReviewStep stages={plannedStages} issues={issues} notes={autoPlaced} onOpen={(i) => go(i + 1)} />}

        {error && <p className="text-sm text-rose-600 dark:text-rose-400" data-qa="wizard-error">{error}</p>}
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <Button variant="outline" onClick={() => go(current - 1)} disabled={current === 0} data-qa="wizard-back"><ArrowLeft size={14} /> Back</Button>
          {pointsChanged && (
            <Button variant="outline" className="ml-auto" disabled={savePoints.isPending || checkingPoints} data-qa="wizard-save-points"
              title="Saves only the points per round reached. Fixtures and results are kept." onClick={saveOnlyPoints}>
              {savePoints.isPending || checkingPoints ? 'Saving…' : 'Save points only'}
            </Button>
          )}
          {current < reviewIndex
            ? <Button onClick={() => go(current + 1)} disabled={!chosen} data-qa="wizard-next">{current === reviewIndex - 1 ? 'Review' : 'Next'} <ArrowRight size={14} /></Button>
            : <Button onClick={submit} disabled={generateAll.isPending || issues.some(Boolean)} data-qa="wizard-generate">{generateAll.isPending ? 'Generating…' : 'Generate all stages'}</Button>}
        </div>
      </div>
    </SportContext.Provider>
  );
}

