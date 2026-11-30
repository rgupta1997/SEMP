import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, Crown, Medal, Trophy, User, Users, ArrowUpRight } from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { usePageTitle } from '../../lib/pageTitle';
import { EmptyState, cn } from '../../components/ui';
import { useSportIcon } from '../../features/personal/SportFilter';
import { ORG_CARD, ORG_PINSTRIPE, OrgCardHead, OrgHero, OrgHeroStat, OrgSportFilter } from '../../features/organization/OrgParts';

// The institution's Hall of Fame (J4-E9).
//
// Two scopes, never merged. A squad medal already fanned out to a row per player, so a
// single combined list would count the same honour once for the team and again for
// every member of it - and an honours board that cannot be counted is decoration.

interface Row {
  id: string; date: string; kind: string; medal: string | null; title: string;
  recipient: string | null; sport: string | null; championship_id: string | null;
}
interface Leader { user_id: string; name: string; gold: number; silver: number; bronze: number; awards: number; total_medals: number }
interface Board { scope: string; rows: Row[]; leaderboard: Leader[]; sports: Array<{ id: string; name: string }> }

type MedalKey = 'gold' | 'silver' | 'bronze';
/** Medal look: the disc beside a row and the chip in the top list. */
const MEDAL_LOOK: Record<MedalKey, { disc: string; chip: string; label: string }> = {
  gold: { disc: 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 ring-amber-200', chip: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300', label: 'Gold' },
  silver: { disc: 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800 ring-slate-200', chip: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200', label: 'Silver' },
  bronze: { disc: 'bg-gradient-to-br from-orange-300 to-orange-500 text-orange-950 ring-orange-200', chip: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300', label: 'Bronze' },
};
const isMedal = (m: string | null): m is MedalKey => m === 'gold' || m === 'silver' || m === 'bronze';
const SCOPES = [
  { key: 'teams', label: 'Teams', Icon: Users },
  { key: 'individuals', label: 'Individuals', Icon: User },
] as const;
const PAGE = 20;
type Tally = { name: string; gold: number; silver: number; bronze: number; other: number; userId?: string };

/** Titles read "Label - Event - Sport"; split them so the event leads and the label is a chip. */
function splitTitle(r: Row) {
  const parts = r.title.split(' - ').map((p) => p.trim()).filter(Boolean);
  const label = parts.length > 1 ? parts[0] : (isMedal(r.medal) ? MEDAL_LOOK[r.medal].label : r.kind);
  let rest = parts.length > 1 ? parts.slice(1) : parts;
  if (r.sport && rest.length > 1 && rest[rest.length - 1].toLowerCase() === r.sport.toLowerCase()) rest = rest.slice(0, -1);
  return { label, event: rest.join(' - ') || r.title };
}

export function OrgAchievementsPage() {
  usePageTitle('Achievements');
  const { orgId } = useParams();
  const iconOf = useSportIcon();
  const [scope, setScope] = useState<'teams' | 'individuals'>('teams');
  const [sportIds, setSportIds] = useState<string[]>([]);
  const [shown, setShown] = useState(PAGE);

  // The whole scope comes down once; the sport filter works on it here so every chip keeps its count.
  const { data, isLoading } = useApi<Board>(orgId ? `/organizations/${orgId}/achievements?scope=${scope}` : null);
  const rows = data?.rows ?? [];
  const picked = useMemo(() => new Set((data?.sports ?? []).filter((s) => sportIds.includes(s.id)).map((s) => s.name)), [data, sportIds]);
  const view = useMemo(() => (picked.size ? rows.filter((r) => r.sport && picked.has(r.sport)) : rows), [rows, picked]);

  const sportOptions = useMemo(() => (data?.sports ?? []).map((s) => ({
    id: s.id, name: s.name, icon: iconOf(s.name), count: rows.filter((r) => r.sport === s.name).length,
  })), [data, rows, iconOf]);

  const tally = useMemo(() => {
    const t = { gold: 0, silver: 0, bronze: 0, other: 0 };
    for (const r of view) { if (isMedal(r.medal)) t[r.medal] += 1; else t.other += 1; }
    return t;
  }, [view]);

  // Top of the board, ranked like a medal table: golds, then silvers, then bronzes; placings only break ties.
  const top = useMemo(() => {
    const ids = new Map((data?.leaderboard ?? []).map((l) => [l.name, l.user_id]));
    const m = new Map<string, Tally>();
    for (const r of view) {
      if (!r.recipient) continue;
      const e = m.get(r.recipient) ?? { name: r.recipient, gold: 0, silver: 0, bronze: 0, other: 0, userId: ids.get(r.recipient) };
      if (isMedal(r.medal)) e[r.medal] += 1; else e.other += 1;
      m.set(r.recipient, e);
    }
    const rank = (a: Tally, b: Tally) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || b.other - a.other || a.name.localeCompare(b.name);
    return [...m.values()].sort(rank).slice(0, 5);
  }, [view, data]);

  const switchScope = (s: 'teams' | 'individuals') => { setScope(s); setSportIds([]); setShown(PAGE); };
  const loading = isLoading || !data;

  return (
    <div className="space-y-4 pb-16">
      <OrgHero icon={Trophy} eyebrow="Hall of fame" title="Achievements"
        subtitle="Every medal and placing this organisation has earned, recorded the moment a result is locked."
        stats={(
          <>
            <OrgHeroStat icon={Medal} tone="amber" value={loading ? null : tally.gold} label="Gold" />
            <OrgHeroStat icon={Medal} tone="glass" value={loading ? null : tally.silver} label="Silver" />
            <OrgHeroStat icon={Medal} tone="bronze" value={loading ? null : tally.bronze} label="Bronze" />
            <OrgHeroStat icon={Award} tone="sky" value={loading ? null : tally.other} label="Placings & awards" />
          </>
        )}>
        {/* Teams and individuals are separate boards, never merged (see the note at the top). */}
        <div className="mt-4 inline-grid grid-flow-col gap-1 rounded-2xl bg-white/10 p-1 ring-1 ring-white/15 backdrop-blur-sm" role="tablist" aria-label="Whose honours">
          {SCOPES.map((s) => {
            const on = scope === s.key;
            return (
              <button key={s.key} type="button" role="tab" aria-selected={on} onClick={() => switchScope(s.key)}
                className={cn('inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-bold transition',
                  on ? 'bg-white text-brand-900 shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white')}>
                <s.Icon size={14} aria-hidden />{s.label}
              </button>
            );
          })}
        </div>
      </OrgHero>

      <OrgSportFilter sports={sportOptions} value={sportIds} onChange={(v) => { setSportIds(v); setShown(PAGE); }} />

      {loading ? <BoardSkeleton /> : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <section className={ORG_CARD}>
            <OrgCardHead icon={scope === 'teams' ? Users : User} title={scope === 'teams' ? 'Team honours' : 'Individual honours'}
              sub={`${view.length} ${view.length === 1 ? 'honour' : 'honours'}, newest first`} />
            {view.length === 0 ? (
              <EmptyState bare icon={<Trophy size={24} />} title="Nothing here yet"
                description="Honours appear the moment a result is locked - they are never entered by hand." />
            ) : (
              <>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {view.slice(0, shown).map((r) => <HonourRow key={r.id} r={r} icon={iconOf(r.sport)} />)}
                </ul>
                {view.length > shown && (
                  <div className="border-t border-slate-100 p-3 text-center dark:border-slate-800">
                    <button type="button" onClick={() => setShown((n) => n + PAGE)}
                      className="rounded-full px-4 py-1.5 text-xs font-bold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-50 dark:text-brand-200 dark:ring-brand-500/30 dark:hover:bg-brand-500/15">
                      Show {Math.min(PAGE, view.length - shown)} more of {view.length - shown}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          <TopBoard scope={scope} top={top} orgId={orgId} />
        </div>
      )}
    </div>
  );
}

/** One honour: medal disc, event and recipient, the label as a chip, then the date. */
function HonourRow({ r, icon }: { r: Row; icon: string }) {
  const { label, event } = splitTitle(r);
  const medal = isMedal(r.medal) ? MEDAL_LOOK[r.medal] : null;
  const date = new Date(r.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <li className="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50/70 sm:px-5 dark:hover:bg-slate-800/30">
      <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-full shadow-sm ring-2', medal ? medal.disc : 'bg-brand-50 text-brand-700 ring-brand-100 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30')} aria-hidden>
        {medal ? <Medal size={18} /> : <Award size={18} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{r.recipient ?? 'Unknown'}</span>
          <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide', medal ? medal.chip : 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200')}>{label}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          {r.sport && <span className="shrink-0" title={r.sport} aria-hidden>{icon}</span>}
          {r.championship_id
            ? (
              // Looks like a link without hover (phones have none): brand colour, dotted underline, arrow.
              <Link to={`/championships/${r.championship_id}`} title={`Open ${event}`}
                className="inline-flex min-w-0 items-center gap-0.5 font-semibold text-brand-700 underline decoration-brand-300 decoration-dotted underline-offset-2 hover:decoration-solid dark:text-brand-300 dark:decoration-brand-500/60">
                <span className="truncate">{event}</span><ArrowUpRight size={12} className="shrink-0" aria-hidden />
              </Link>
            )
            : <span className="truncate" title={event}>{event}</span>}
          <span className="shrink-0 text-slate-300 sm:hidden dark:text-slate-600">·</span>
          <span className="shrink-0 tabular-nums sm:hidden">{date}</span>
        </div>
      </div>
      <span className="shrink-0 text-xs tabular-nums text-slate-400 max-sm:hidden dark:text-slate-500">{date}</span>
    </li>
  );
}

/** The top five: an org-colour card, leader crowned. Phones get it above the list as a sideways strip. */
function TopBoard({ scope, top, orgId }: { scope: string; orgId?: string; top: Array<{ name: string; gold: number; silver: number; bronze: number; other: number; userId?: string }> }) {
  return (
    <section className="relative overflow-hidden rounded-2xl shadow-sm max-lg:order-first max-lg:border max-lg:border-slate-200 max-lg:bg-white max-lg:dark:border-slate-800 max-lg:dark:bg-slate-900 lg:sticky lg:top-4 lg:bg-brand-900 lg:text-white">
      <div className="absolute inset-0 max-lg:hidden" style={ORG_PINSTRIPE} aria-hidden />
      <div className="relative flex items-center gap-2.5 border-b px-3.5 py-2.5 max-lg:border-slate-100 max-lg:dark:border-slate-800 sm:px-5 lg:gap-3 lg:border-white/10 lg:py-3.5">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-amber-100 text-amber-600 lg:h-9 lg:w-9 lg:rounded-xl lg:bg-amber-400/20 lg:text-amber-300" aria-hidden><Crown size={15} /></span>
        <div className="min-w-0">
          <h2 className="text-sm font-black max-lg:text-slate-900 max-lg:dark:text-slate-100 lg:text-[15px]">{scope === 'teams' ? 'Top teams' : 'Top individuals'}</h2>
          <p className="text-xs text-brand-100/75 max-lg:hidden">Ranked by golds, then silvers, then bronzes</p>
        </div>
      </div>
      {top.length === 0 ? (
        <p className="relative px-5 py-8 text-sm text-slate-500 lg:text-brand-100/80">No {scope === 'teams' ? 'team' : 'individual'} honours recorded yet.</p>
      ) : (
        <>
        <PhonePodium top={top} orgId={orgId} />
        <ol className="relative flex overflow-x-auto p-2.5 [scrollbar-width:none] max-lg:hidden lg:flex-col lg:gap-1.5">
          {top.map((e, i) => {
            const name = e.userId
              ? <Link to={`/organizations/${orgId}/people/${e.userId}`} className="truncate font-bold hover:underline">{e.name}</Link>
              : <span className="truncate font-bold">{e.name}</span>;
            return (
              // Phones: a plain ranked strip split by thin rules, so the entries don't read as tappable chips.
              <li key={e.name} className={cn('flex items-center gap-3 px-2.5 py-2 max-lg:w-44 max-lg:shrink-0 max-lg:flex-wrap max-lg:gap-x-2 max-lg:gap-y-1.5 max-lg:border-l max-lg:border-white/10 max-lg:first:border-l-0 lg:rounded-xl', i === 0 ? 'lg:bg-amber-400/15 lg:ring-1 lg:ring-amber-300/30' : 'lg:bg-white/[0.04]')}>
                <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black tabular-nums', i === 0 ? 'bg-amber-400 text-amber-950' : 'bg-white/10 text-white/80')}>
                  {i === 0 ? <Crown size={13} aria-hidden /> : i + 1}
                </span>
                <span className="flex min-w-0 flex-1 text-sm max-lg:text-[13px]">{name}</span>
                <span className="flex shrink-0 items-center gap-1 max-lg:w-full max-lg:pl-9">
                  {(['gold', 'silver', 'bronze'] as const).map((m) => e[m] > 0 && (
                    <span key={m} title={MEDAL_LOOK[m].label} className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-black tabular-nums ring-1', MEDAL_LOOK[m].disc)}>
                      <Medal size={10} aria-hidden />{e[m]}
                    </span>
                  ))}
                  {e.other > 0 && <span title="Placings & awards" className="inline-flex items-center gap-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] font-black tabular-nums text-white/85 ring-1 ring-white/15"><Award size={10} aria-hidden />{e.other}</span>}
                </span>
              </li>
            );
          })}
        </ol>
        </>
      )}
    </section>
  );
}

/** Phones: the top three as a small podium (2nd, 1st, 3rd), the rest on one slim line. */
function PhonePodium({ top, orgId }: { top: Array<{ name: string; gold: number; silver: number; bronze: number; other: number; userId?: string }>; orgId?: string }) {
  const order = [1, 0, 2].filter((i) => top[i]);
  const HEIGHT = ['h-9', 'h-6', 'h-4'];
  const label = (e: (typeof top)[number]) => e.userId
    ? <Link to={`/organizations/${orgId}/people/${e.userId}`} className="hover:underline">{e.name}</Link>
    : e.name;
  return (
    <div className="relative px-3 pb-2.5 pt-2 lg:hidden">
      <div className="grid grid-cols-3 items-end gap-2">
        {order.map((i) => {
          const e = top[i];
          return (
            <div key={e.name} className={cn('flex min-w-0 flex-col items-center text-center', top.length === 1 && 'col-start-2')}>
              {i === 0 && <Crown size={13} className="mb-0.5 text-amber-500" aria-hidden />}
              <span className="line-clamp-2 w-full text-[11.5px] font-bold leading-tight text-slate-900 dark:text-slate-100" title={e.name}>{label(e)}</span>
              <span className="mt-1 flex flex-wrap justify-center gap-0.5">
                {(['gold', 'silver', 'bronze'] as const).map((m) => e[m] > 0 && (
                  <span key={m} title={MEDAL_LOOK[m].label} className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 text-[10px] font-black tabular-nums', MEDAL_LOOK[m].disc)}><Medal size={9} aria-hidden />{e[m]}</span>
                ))}
              </span>
              <span className={cn('mt-1 grid w-full place-items-center rounded-t-md text-xs font-black', HEIGHT[i], i === 0 ? 'bg-amber-400 text-amber-950' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300')}>{i + 1}</span>
            </div>
          );
        })}
      </div>
      {top.length > 3 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-[11.5px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
          {top.slice(3).map((e, j) => (
            <span key={e.name} className="flex min-w-0 items-center gap-1.5"><span className="grid h-5 w-5 place-items-center rounded-full bg-slate-100 text-[10px] font-black dark:bg-slate-800">{j + 4}</span><span className="max-w-[9rem] truncate font-semibold">{e.name}</span></span>
          ))}
        </div>
      )}
    </div>
  );
}

function BoardSkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]" aria-label="Loading honours">
      <div className={ORG_CARD}>
        <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-800"><span className={cn('block h-4 w-32', bar)} /></div>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-slate-100 px-5 py-3 last:border-0 dark:border-slate-800">
            <span className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" />
            <span className="flex-1 space-y-2"><span className={cn('block h-3.5 w-1/2', bar)} /><span className={cn('block h-2.5 w-2/3', bar)} /></span>
          </div>
        ))}
      </div>
      <div className="h-32 animate-pulse rounded-2xl bg-brand-900/90 max-lg:order-first lg:h-72" />
    </div>
  );
}
