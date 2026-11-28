import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity, AlertTriangle, Award, BarChart3, CalendarRange, Crown, Info, Layers, Lightbulb, LineChart, Medal, Percent,
  Sparkles, TrendingDown, TrendingUp, Trophy, Users, type LucideIcon,
} from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { useWorkspace } from '../../lib/useWorkspace';
import { usePageTitle } from '../../lib/pageTitle';
import { PILL_PICK, Skeleton, cn } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { CapabilityLock } from '../../components/CapabilityLock';
import { useSportIcon } from '../../features/personal/SportFilter';
import { ORG_CARD, OrgCardHead } from '../../features/organization/OrgParts';
import { OrgBenchmarkPage, OrgImpactReportPage } from './ParkedSurfaces';

// Leadership reporting (J5-E1/E2/E3).
//
// Tabs over one season selector, because "are we growing?" and "are we winning?" are
// the same question asked of the same season, and making people re-pick the year per
// tab is how two numbers end up being compared across different periods by accident.
//
// Every figure here is server-derived. The page only divides two server figures for a
// ratio (matches per event and the like) - it never recounts anything.

type Tab = 'participation' | 'performance' | 'inclusion' | 'benchmark' | 'impact';
// The last two are parked: their APIs are built and tested, their screens are not
// scheduled yet. They stay in the tab strip because hiding them makes the gap
// invisible, and somebody would ask for a report that already exists.
const PARKED: Tab[] = ['benchmark', 'impact'];
// Hidden, not removed: the tab's data and rendering below are untouched, just not
// reachable from the strip. Flip back to true to bring it back.
const SHOW_INCLUSION_TAB = false;
const TABS: Array<{ key: Tab; label: string; Icon: LucideIcon }> = [
  { key: 'participation', label: 'Participation', Icon: Users },
  { key: 'performance', label: 'Performance', Icon: Trophy },
  { key: 'inclusion', label: 'Diversity & inclusion', Icon: Percent },
  { key: 'benchmark', label: 'Peer benchmark', Icon: BarChart3 },
  { key: 'impact', label: 'Impact report', Icon: LineChart },
];

interface Kpi { value: number | null; delta_pct: number | null }
interface SeasonRef { season: number; label: string }

const ratio = (a?: number | null, b?: number | null, digits = 1) =>
  a == null || !b ? null : Math.round((a / b) * 10 ** digits) / 10 ** digits;

/* ------------------------------------------------------------------ pieces */

/** A KPI card: coloured icon, big number, year-on-year change, and one derived line. */
function KpiCard({ icon: Icon, tone, label, kpi, suffix = '', note }: {
  icon: LucideIcon; tone: string; label: string; kpi?: Kpi; suffix?: string; note?: ReactNode;
}) {
  const v = kpi?.value;
  const d = kpi?.delta_pct ?? null;
  return (
    <div className={cn(ORG_CARD, 'relative p-3 sm:p-4')}>
      <span className={cn('absolute inset-x-0 top-0 h-1', tone.split(' ')[0])} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <span className={cn('grid h-8 w-8 place-items-center rounded-lg sm:h-9 sm:w-9 sm:rounded-xl', tone)} aria-hidden><Icon size={16} /></span>
        {d === null
          ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-400 max-sm:hidden dark:bg-slate-800" title="No earlier season to compare with">First season</span>
          : <span className={cn('inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-black', d >= 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300')} title="Year on year">
              {d >= 0 ? <TrendingUp size={11} aria-hidden /> : <TrendingDown size={11} aria-hidden />}{d >= 0 ? '+' : ''}{d}%
            </span>}
      </div>
      <div className="mt-2 text-2xl font-black tabular-nums tracking-tight text-slate-900 sm:mt-3 sm:text-3xl dark:text-slate-100">
        {v === null || v === undefined ? <span className="text-base font-semibold text-slate-400">Not available</span> : <>{v}{suffix}</>}
      </div>
      <div className="truncate text-[11px] font-bold text-slate-500 sm:text-xs dark:text-slate-400">{label}</div>
      {note && <div className="mt-1.5 truncate border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 sm:mt-2 sm:pt-2 sm:text-[11px] dark:border-slate-800 dark:text-slate-400">{note}</div>}
    </div>
  );
}

/** Plain-language findings, worked out from the figures on the page. */
function Takeaways({ items }: { items: Array<{ icon: LucideIcon; text: ReactNode; warn?: boolean }> }) {
  if (!items.length) return null;
  return (
    <section className="rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-white p-4 dark:border-brand-500/20 dark:from-brand-500/10 dark:to-slate-900">
      <div className="mb-2.5 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.14em] text-brand-700 dark:text-brand-300">
        <Lightbulb size={14} aria-hidden />Key takeaways
      </div>
      <ul className="grid gap-2 md:grid-cols-3">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2.5 rounded-xl bg-white/80 p-3 text-[13px] leading-snug text-slate-700 ring-1 ring-brand-100 dark:bg-slate-900/60 dark:text-slate-200 dark:ring-brand-500/20">
            <span className={cn('mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg', t.warn ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200')} aria-hidden><t.icon size={13} /></span>
            <span>{t.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The sport mix as tiles: icon, count, share of everyone who played, and a meter. */
function SportTiles({ rows, of, iconOf }: { rows: Array<{ sport: string; participants: number }>; of: number; iconOf: (s: string) => string }) {
  if (!rows.length) return <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">Nobody has been entered into a draw this season.</p>;
  const max = Math.max(...rows.map((r) => r.participants), 1);
  return (
    <div className="grid gap-2 p-3 [grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr))]">
      {rows.map((r, i) => {
        const share = Math.round((r.participants / (of || 1)) * 100);
        return (
          <div key={r.sport} title={`${r.sport}: ${r.participants} participants, ${share}% of everyone who played`}
            className={cn('relative overflow-hidden rounded-xl p-3 ring-1 transition hover:-translate-y-0.5 hover:shadow-md', i === 0 ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700')}>
            {i === 0 && <span className="absolute right-2 top-2 rounded-full bg-white/20 px-1.5 text-[9px] font-black uppercase tracking-wide">Most played</span>}
            <span className="text-2xl" aria-hidden>{iconOf(r.sport)}</span>
            <div className={cn('mt-1.5 truncate text-[12px] font-bold', i === 0 ? 'text-white/90' : 'text-slate-600 dark:text-slate-300')}>{r.sport}</div>
            <div className="flex items-baseline gap-1.5">
              <span className={cn('text-xl font-black tabular-nums', i === 0 ? 'text-white' : 'text-slate-900 dark:text-slate-100')}>{r.participants}</span>
              <span className={cn('text-[11px] font-semibold', i === 0 ? 'text-white/70' : 'text-slate-400')}>{share}%</span>
            </div>
            <span className={cn('mt-2 block h-1.5 overflow-hidden rounded-full', i === 0 ? 'bg-white/25' : 'bg-slate-100 dark:bg-slate-800')}>
              <span className={cn('block h-full rounded-full', i === 0 ? 'bg-white' : 'bg-brand-500')} style={{ width: `${Math.max(4, (r.participants / max) * 100)}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** A small share ring: one hue, the filled arc is the share. */
function Ring({ pct, size = 40 }: { pct: number; size?: number }) {
  return (
    <span className="relative grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: `conic-gradient(var(--color-brand-600) ${pct * 3.6}deg, var(--color-slate-200, #e2e8f0) 0)` }} aria-hidden>
      <span className="absolute inset-[4px] rounded-full bg-white dark:bg-slate-900" />
      <span className="relative text-[10px] font-black tabular-nums text-slate-700 dark:text-slate-200">{pct}%</span>
    </span>
  );
}

function ProgrammeRings({ rows, of }: { rows: Array<{ programme: string; participants: number }>; of: number }) {
  if (!rows.length) return <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">No participants to place yet.</p>;
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {rows.map((r) => {
        const pct = Math.round((r.participants / (of || 1)) * 100);
        const unassigned = /unassigned/i.test(r.programme);
        return (
          <li key={r.programme} className="flex items-center gap-3 px-4 py-3 sm:px-5" title={`${r.programme}: ${r.participants} participants (${pct}%)`}>
            <Ring pct={pct} />
            <div className="min-w-0 flex-1">
              <div className={cn('truncate text-[13px] font-bold', unassigned ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100')}>{r.programme}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{unassigned ? 'Not placed in your structure yet' : 'of everyone who played'}</div>
            </div>
            <span className="text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">{r.participants}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Seasons as columns; with one season there is no trend, so say when there will be. */
function Trend({ rows }: { rows: Array<{ label: string; participants: number }> }) {
  if (rows.length < 2) {
    return (
      <div className="flex items-center gap-4 px-5 py-6">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300" aria-hidden><LineChart size={22} /></span>
        <div>
          <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{rows.length ? `${rows[0].label} is your first season on record` : 'No completed seasons yet'}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">The trend appears once a second season has locked results, so growth can be compared year on year.</p>
        </div>
      </div>
    );
  }
  const max = Math.max(...rows.map((r) => r.participants), 1);
  const peak = rows.reduce((p, r, i) => (r.participants > rows[p].participants ? i : p), 0);
  return (
    <div className="px-4 pb-4 pt-6 sm:px-6">
      <div className="relative flex h-44 items-end gap-2 border-b border-slate-200 sm:gap-4 dark:border-slate-700">
        {rows.map((r, i) => {
          const last = i === rows.length - 1;
          return (
            <div key={r.label} className="group flex h-full flex-1 flex-col justify-end" title={`${r.label}: ${r.participants} participants`}>
              {(last || i === peak) && <span className="mb-1 text-center text-[11px] font-black tabular-nums text-slate-700 dark:text-slate-200">{r.participants}</span>}
              <span className={cn('mx-auto w-full max-w-14 rounded-t transition group-hover:brightness-110', last ? 'bg-brand-600' : 'bg-brand-300 dark:bg-brand-500/60')} style={{ height: `${Math.max(2, (r.participants / max) * 100)}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2 sm:gap-4">
        {rows.map((r, i) => <span key={r.label} className={cn('flex-1 truncate text-center text-[11px]', i === rows.length - 1 ? 'font-black text-slate-800 dark:text-slate-100' : 'text-slate-400')}>{r.label}</span>)}
      </div>
    </div>
  );
}

const MEDAL = {
  gold: { disc: 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950', block: 'from-amber-300 to-amber-500', label: 'Gold' },
  silver: { disc: 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800', block: 'from-slate-200 to-slate-400', label: 'Silver' },
  bronze: { disc: 'bg-gradient-to-br from-orange-300 to-orange-500 text-orange-950', block: 'from-orange-300 to-orange-500', label: 'Bronze' },
} as const;

/** The season's medals as a podium: silver, gold, bronze, heights by count. */
function Podium({ gold, silver, bronze }: { gold: number; silver: number; bronze: number }) {
  const max = Math.max(gold, silver, bronze, 1);
  const col = (k: keyof typeof MEDAL, n: number, place: number) => (
    <div className="flex h-full flex-1 flex-col items-center justify-end" title={`${n} ${MEDAL[k].label.toLowerCase()}`}>
      <span className={cn('mb-1.5 grid h-9 w-9 place-items-center rounded-full text-sm font-black tabular-nums shadow-md', MEDAL[k].disc)}>{n}</span>
      <div className={cn('flex w-full max-w-24 items-start justify-center rounded-t-xl bg-gradient-to-b pt-2 text-lg font-black text-white/90', MEDAL[k].block)}
        style={{ height: `${20 + (n / max) * 55}%` }}>{place}</div>
    </div>
  );
  return (
    <div className="flex min-h-52 flex-1 items-end gap-2 px-6 pt-4">
      {col('silver', silver, 2)}{col('gold', gold, 1)}{col('bronze', bronze, 3)}
    </div>
  );
}

/** Win rate as a half gauge. */
function Gauge({ pct }: { pct: number | null }) {
  const v = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-5 py-6">
      <div className="relative h-24 w-48 overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-48 w-48 rounded-full" style={{ background: `conic-gradient(from 270deg, var(--color-emerald-500, #10b981) ${v * 1.8}deg, var(--color-slate-200, #e2e8f0) 0 180deg, transparent 0)` }} aria-hidden />
        <div className="absolute left-1/2 top-4 h-40 w-40 -translate-x-1/2 rounded-full bg-white dark:bg-slate-900" aria-hidden />
        <div className="absolute inset-x-0 bottom-0 text-center text-3xl font-black tabular-nums text-slate-900 dark:text-slate-100">{pct === null ? '-' : `${pct}%`}</div>
      </div>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">of matches won this season</p>
    </div>
  );
}

/* --------------------------------------------------------------------- page */

export function OrgReportsPage() {
  usePageTitle('Reports');
  const { orgId } = useParams();
  const ws = useWorkspace();
  const iconOf = useSportIcon();
  const [tab, setTab] = useState<Tab>('participation');
  const [season, setSeason] = useState<string>('');

  // The server refuses this without the capability, so asking would return a 403
  // and paint an error where a locked state belongs. The nav shows this page with
  // a padlock; opening it has to say the same thing, not something worse.
  const entitled = ws.granted.has('advanced_reports');

  const q = season ? `?season=${season}` : '';
  const parked = PARKED.includes(tab);
  const { data, isLoading } = useApi<any>(
    orgId && entitled && !parked ? `/organizations/${orgId}/reports/${tab}${q}` : null,
  );
  const seasons: SeasonRef[] = data?.available_seasons ?? [];

  if (ws.loading) return <Skeleton className="h-64" />;

  const k = data?.kpis;
  const seasonLabel = seasons.find((x) => String(x.season) === String(season || data?.season))?.label ?? data?.season ?? '';
  const visibleTabs = TABS.filter((t) => SHOW_INCLUSION_TAB || t.key !== 'inclusion');
  const participants: number = k?.participants?.value ?? 0;

  // Findings, in words, from the figures already on the page.
  const takeaways: Array<{ icon: LucideIcon; text: ReactNode; warn?: boolean }> = [];
  if (data && tab === 'participation') {
    const top = data.by_sport?.[0];
    const prog = (data.by_programme ?? []).find((p: any) => !/unassigned/i.test(p.programme));
    const unassigned = (data.by_programme ?? []).find((p: any) => /unassigned/i.test(p.programme));
    if (top) takeaways.push({ icon: Trophy, text: <><b>{top.sport}</b> drew the most players: {top.participants} of {participants} ({Math.round((top.participants / (participants || 1)) * 100)}%).</> });
    if (prog) takeaways.push({ icon: Layers, text: <><b>{prog.programme}</b> sent the most people, {prog.participants} in all.</> });
    if (unassigned?.participants) takeaways.push({ icon: AlertTriangle, warn: true, text: <>{unassigned.participants} {unassigned.participants === 1 ? 'participant is' : 'participants are'} not placed in your structure, so they are missing from programme figures.</> });
  }
  if (data && tab === 'performance') {
    const best = data.medals_by_sport?.[0];
    const star = data.top_performers?.[0];
    if (best) takeaways.push({ icon: Medal, text: <><b>{best.sport}</b> won the most medals: {best.total}, including {best.gold} gold.</> });
    if (k?.win_rate_pct?.value != null) takeaways.push({ icon: Activity, text: <>Teams won <b>{k.win_rate_pct.value}%</b> of the matches they played.</> });
    if (star) takeaways.push({ icon: Crown, text: <><b>{star.name}</b> leads the season with {star.total_medals} {star.total_medals === 1 ? 'medal' : 'medals'}.</> });
  }

  const medalTotals = (data?.medals_by_sport ?? []).reduce((t: any, m: any) => ({ gold: t.gold + (m.gold ?? 0), silver: t.silver + (m.silver ?? 0), bronze: t.bronze + (m.bronze ?? 0) }), { gold: 0, silver: 0, bronze: 0 });

  return (
    <div className="space-y-4 pb-16">
      {/* Report header: title and season on one row, the promise underneath. */}
      <div>
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white shadow-sm shadow-brand-900/20" aria-hidden><BarChart3 size={19} /></span>
          <h1 className="min-w-0 flex-1 truncate text-2xl font-black tracking-tight text-slate-900 dark:text-slate-100">Reports</h1>
          {/* One season for every tab, so two numbers are never compared across different years by accident. */}
          {entitled && seasons.length > 0 && !parked && (
            <label className="flex shrink-0 items-center gap-1.5">
              <CalendarRange size={15} className="text-brand-600 dark:text-brand-300" aria-hidden />
              <span className="sr-only">Season</span>
              <div className="w-28"><PickList className={cn(PILL_PICK, 'w-full')} ariaLabel="Season" value={season || String(data?.season ?? '')} onChange={setSeason}
                options={seasons.map((x) => ({ value: String(x.season), label: x.label }))} /></div>
            </label>
          )}
        </div>
        <p className="mt-1.5 text-[13px] text-slate-500 dark:text-slate-400">
          {seasonLabel ? <><b className="text-slate-700 dark:text-slate-200">{seasonLabel} season</b> · </> : null}Every figure comes from locked results only.
        </p>
      </div>

      {/* Report switch: a segmented card of pills; two by two on phones. */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1 shadow-sm ring-1 ring-slate-200 sm:inline-flex sm:w-fit dark:bg-slate-900 dark:ring-slate-800" role="tablist" aria-label="Report">
        {visibleTabs.map((t) => {
          const on = tab === t.key;
          return (
            <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)}
              className={cn('inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-bold transition',
                on ? 'bg-brand-600 text-white shadow-sm shadow-brand-900/20 dark:bg-white dark:text-brand-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200')}>
              <t.Icon size={14} className="shrink-0" aria-hidden /><span className="truncate">{t.label}</span>
              {PARKED.includes(t.key) && <span className={cn('shrink-0 rounded-full px-1.5 text-[9px] font-black uppercase', on ? 'bg-white/20 text-white dark:bg-amber-100 dark:text-amber-800' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200')}>Soon</span>}
            </button>
          );
        })}
      </div>

      {!entitled ? <CapabilityLock capability="advanced_reports" /> : parked ? (
        tab === 'benchmark' ? <OrgBenchmarkPage inline /> : <OrgImpactReportPage inline />
      ) : isLoading || !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={cn(ORG_CARD, 'h-36 animate-pulse')} />)}</div>
          <div className={cn(ORG_CARD, 'h-72 animate-pulse')} />
        </div>
      ) : (
        <>
          {tab === 'participation' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                <KpiCard icon={Users} tone="bg-brand-600 text-white" label="Unique participants" kpi={k?.participants} note={<>{data.by_sport?.length ?? 0} sports played</>} />
                <KpiCard icon={CalendarRange} tone="bg-sky-500 text-white" label="Events" kpi={k?.events} note={ratio(participants, k?.events?.value) != null ? <>{ratio(participants, k?.events?.value)} participants per event</> : undefined} />
                <KpiCard icon={Activity} tone="bg-emerald-500 text-white" label="Matches played" kpi={k?.matches_played} note={ratio(k?.matches_played?.value, k?.events?.value) != null ? <>{ratio(k?.matches_played?.value, k?.events?.value)} matches per event</> : undefined} />
                <KpiCard icon={Medal} tone="bg-amber-400 text-amber-950" label="Medals" kpi={k?.medals} note={ratio(k?.medals?.value, participants, 2) != null ? <>{Math.round((ratio(k?.medals?.value, participants, 2) ?? 0) * 100)} per 100 participants</> : undefined} />
              </div>
              <Takeaways items={takeaways} />
              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                <section className={ORG_CARD}>
                  <OrgCardHead icon={Trophy} title="Sport mix" sub="How many people played each sport" />
                  <SportTiles rows={data.by_sport ?? []} of={participants} iconOf={iconOf} />
                </section>
                <section className={ORG_CARD}>
                  <OrgCardHead icon={Layers} title="Where they come from" sub="Participants by programme" />
                  <ProgrammeRings rows={data.by_programme ?? []} of={participants} />
                </section>
              </div>
              <section className={ORG_CARD}>
                <OrgCardHead icon={LineChart} title="Growth over seasons" sub="Unique participants per season" />
                <Trend rows={data.trend ?? []} />
              </section>
            </div>
          )}

          {tab === 'performance' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                <KpiCard icon={Medal} tone="bg-brand-600 text-white" label="Medals" kpi={k?.medals} note={<>{data.medals_by_sport?.length ?? 0} sports on the podium</>} />
                <KpiCard icon={Trophy} tone="bg-amber-400 text-amber-950" label="Gold" kpi={k?.gold} note={ratio(k?.gold?.value, k?.medals?.value, 2) != null ? <>{Math.round((ratio(k?.gold?.value, k?.medals?.value, 2) ?? 0) * 100)}% of all medals</> : undefined} />
                <KpiCard icon={Percent} tone="bg-emerald-500 text-white" label="Win rate" kpi={k?.win_rate_pct} suffix="%" note="Share of matches won" />
                <KpiCard icon={Award} tone="bg-sky-500 text-white" label="Awards" kpi={k?.awards} note="Player of the match and similar" />
              </div>
              <Takeaways items={takeaways} />
              {/* Same height across the row: podium sits on the card floor, gauge is centred. */}
              <div className="grid gap-4 lg:grid-cols-3">
                <section className={cn(ORG_CARD, 'flex flex-col')}>
                  <OrgCardHead icon={Sparkles} title="Podium" sub="Medals this season" />
                  <Podium gold={medalTotals.gold} silver={medalTotals.silver} bronze={medalTotals.bronze} />
                </section>
                <section className={cn(ORG_CARD, 'flex flex-col')}>
                  <OrgCardHead icon={Activity} title="Win rate" sub="Every match with a result" />
                  <Gauge pct={k?.win_rate_pct?.value ?? null} />
                </section>
                <section className={ORG_CARD}>
                  <OrgCardHead icon={Crown} title="Top performers" sub="Most medals and awards" />
                  {(data.top_performers ?? []).length === 0
                    ? <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">No medals or awards recorded this season.</p>
                    : (
                      <ol className="space-y-1 p-2.5">
                        {/* Medals first, then awards, so the order matches the counts shown. */}
                        {[...data.top_performers].sort((a: any, b: any) => b.total_medals - a.total_medals || (b.awards ?? 0) - (a.awards ?? 0)).slice(0, 5).map((p: any, i: number) => (
                          <li key={p.user_id} className={cn('flex items-center gap-2.5 rounded-xl px-2.5 py-2', i === 0 ? 'bg-amber-50 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40')}>
                            <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black tabular-nums', i === 0 ? 'bg-amber-400 text-amber-950' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300')}>{i === 0 ? <Crown size={13} aria-hidden /> : i + 1}</span>
                            <Link to={`/organizations/${orgId}/people/${p.user_id}`} className="min-w-0 flex-1 truncate text-[13px] font-bold text-slate-900 hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-300">{p.name}</Link>
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-200"><Medal size={11} aria-hidden />{p.total_medals}</span>
                          </li>
                        ))}
                      </ol>
                    )}
                </section>
              </div>
              <section className={ORG_CARD}>
                <OrgCardHead icon={Medal} title="Medals by sport" sub="Gold, silver and bronze, most first" />
                {(data.medals_by_sport ?? []).length === 0
                  ? <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">No medals recorded this season.</p>
                  : (
                    <div className="grid gap-2 p-3 [grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))]">
                      {data.medals_by_sport.map((m: any) => (
                        <div key={m.sport} className="flex items-center gap-3 rounded-xl p-2.5 ring-1 ring-slate-200 dark:ring-slate-700" title={`${m.sport}: ${m.gold} gold, ${m.silver} silver, ${m.bronze} bronze`}>
                          <span className="text-xl" aria-hidden>{iconOf(m.sport)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-bold text-slate-900 dark:text-slate-100">{m.sport}</span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">{m.total} medals</span>
                          </span>
                          {(['gold', 'silver', 'bronze'] as const).map((x) => (
                            <span key={x} className={cn('grid h-7 w-7 place-items-center rounded-full text-[11px] font-black tabular-nums', m[x] ? MEDAL[x].disc : 'bg-slate-100 text-slate-300 dark:bg-slate-800 dark:text-slate-600')} aria-label={`${m[x]} ${x}`}>{m[x]}</span>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
              </section>
            </div>
          )}

          {tab === 'inclusion' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                <KpiCard icon={Users} tone="bg-brand-600 text-white" label="Participants" kpi={{ value: data.participants, delta_pct: null }} />
                <KpiCard icon={Users} tone="bg-sky-500 text-white" label="Women" kpi={{ value: data.women?.count ?? null, delta_pct: data.women?.delta_pct ?? null }} />
                <KpiCard icon={Percent} tone="bg-emerald-500 text-white" label="Women's share" kpi={{ value: data.women?.share_pct ?? null, delta_pct: null }} suffix="%" />
                <KpiCard icon={Award} tone="bg-amber-400 text-amber-950" label="First-time athletes" kpi={{ value: data.first_time_athletes?.value ?? null, delta_pct: null }} />
              </div>
              <section className={ORG_CARD}>
                <OrgCardHead icon={Layers} title="Reach by programme" sub="Participants out of members" />
                {(data.by_programme ?? []).length === 0
                  ? <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">No programmes defined under Structure yet.</p>
                  : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.by_programme.map((p: any) => (
                        <li key={p.programme} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                          <Ring pct={p.share_pct ?? 0} />
                          <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-slate-900 dark:text-slate-100">{p.programme}</span>
                          <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{p.participants} of {p.members}</span>
                        </li>
                      ))}
                    </ul>
                  )}
              </section>
            </div>
          )}

          {data.basis && (
            <p className="flex items-start gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Info size={13} className="mt-0.5 flex-none text-brand-600 dark:text-brand-300" aria-hidden />{data.basis}
            </p>
          )}
        </>
      )}
    </div>
  );
}
