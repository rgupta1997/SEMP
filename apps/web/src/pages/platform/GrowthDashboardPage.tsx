import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Building2, CalendarDays, ClipboardList, LayoutDashboard, Target, TrendingUp, Users } from 'lucide-react';
import { GROWTH_COUNT_LABELS, GROWTH_NORTH_STAR, buildGrowthTimeline, growthMetric } from '@semp/shared';
import { GST_RATE_BP } from '@semp/entitlements';
import { fmtDate, useApi } from '../../lib/hooks';
import { EmptyState, MODAL_BTN_PRIMARY, Spinner, cn } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { GROWTH_API, monthLabel, type GrowthData } from '../../features/growth/format';
import { FunnelCard, Headline, KpiCard, NorthStar, ScorecardTiles, SegmentCard, TargetsByStatus, WhyMetrics, readMetric, type GrowthView } from '../../features/growth/parts';
import { MonthlyTable, OrgsOverTime, ParticipatingCard, ParticipationChart, SegmentsOverTime } from '../../features/growth/sections';
import { TrendChart } from '../../features/growth/TrendChart';
import { TargetsCard } from '../../features/growth/TargetsCard';
import { MilestonesCard } from '../../features/growth/MilestonesCard';
import { MonthEntryForm } from '../../features/growth/MonthEntryForm';
import { EYEBROW, PANEL } from '../../features/growth/ui';

// Report pages, kept in the URL (?tab=) so a page can be linked and survives a refresh.
const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'orgs', label: 'Organisations', icon: Building2 },
  { id: 'players', label: 'Activity and players', icon: Users },
  { id: 'goals', label: 'Targets and milestones', icon: Target },
  { id: 'entry', label: 'Enter figures', icon: ClipboardList },
] as const;
type TabId = (typeof TABS)[number]['id'];
const TAB_PARAM = 'tab';
const isTab = (v: string | null): v is TabId => TABS.some((t) => t.id === v);

const CARDS_GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4';
// Compact cards span 4 rows each (subgrid), so the gap also spaces the parts inside a card.
const CARDS_GRID_5 = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5';

function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className={cn(EYEBROW, 'px-1 pt-2')}>{children}</h2>;
}

// EOS growth dashboard (super admin): is EOS growing, month by month, against targets and milestones.
export function GrowthDashboardPage() {
  const { data, isLoading, error } = useApi<GrowthData>(GROWTH_API);
  const timeline = useMemo(() => buildGrowthTimeline(data?.snapshots ?? []), [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const tab: TabId = isTab(params.get(TAB_PARAM)) ? (params.get(TAB_PARAM) as TabId) : 'overview';
  const go = (id: TabId) => setParams((p) => { const n = new URLSearchParams(p); if (id === 'overview') n.delete(TAB_PARAM); else n.set(TAB_PARAM, id); return n; }, { replace: true });

  if (isLoading) return <div className="grid h-40 place-items-center"><Spinner /></div>;
  if (error || !data) return <EmptyState title="Could not load the growth dashboard" description={error instanceof Error ? error.message : undefined} />;

  const idx = picked ? timeline.findIndex((m) => m.month === picked) : -1;
  const at = idx >= 0 ? idx : timeline.length - 1;
  const cur = timeline[at];
  const view: GrowthView | null = cur ? { cur, prev: timeline[at - 1], history: timeline.slice(0, at + 1), targets: data.targets } : null;
  const saved = cur ? data.snapshots.find((s) => s.month === cur.month) : undefined;
  // Active users also shows its share of the month's visitors, instead of a separate card.
  const activeShare = () => {
    if (!view) return null;
    const share = readMetric(growthMetric('change_share')!, view).value;
    const visited = view.cur.counts.users_visited;
    return share == null || visited == null ? null : (
      <p className="mt-1.5 text-[12px] font-semibold text-slate-700 dark:text-slate-200" data-qa="growth-active-share">
        {Math.round(share * 100)}% <span className="font-normal text-slate-500 dark:text-slate-400">of the {visited.toLocaleString('en-IN')} who visited</span>
      </p>
    );
  };
  // MRR is counted as paid, so it carries GST; show how much of it is GST and what's left.
  const gstPart = () => {
    const mrr = view?.cur.counts.mrr;
    if (mrr == null || mrr <= 0) return null;
    const gst = Math.round((mrr * GST_RATE_BP) / (10000 + GST_RATE_BP));
    const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
    return (
      <p className="mt-1.5 text-[12px] text-slate-500 dark:text-slate-400" data-qa="growth-mrr-gst">
        Includes <span className="font-semibold text-slate-700 dark:text-slate-200">{inr(gst)}</span> GST ({GST_RATE_BP / 100}%) · {inr(mrr - gst)} without GST
      </p>
    );
  };
  const extraFor = (key: string) => (key === 'mau' ? activeShare() : key === 'mrr' ? gstPart() : undefined);
  const card = (key: string, compact?: boolean) => view && <KpiCard key={key} r={readMetric(growthMetric(key)!, view)} defined compact={compact} extra={extraFor(key)} />;
  const noMonths = (
    <EmptyState icon={<TrendingUp size={26} />} title="No months entered yet"
      description="Enter the first month's figures. The KPIs, trends, funnel and targets fill in from there."
      action={<button type="button" onClick={() => go('entry')} className={MODAL_BTN_PRIMARY}><ClipboardList size={14} />Enter figures</button>} />
  );

  return (
    <div className="space-y-4 pb-10">
      {/* Report header: what this is, which month, how trustworthy its figures are, and the report pages. */}
      <header className={PANEL}>
        <div className="px-4 pt-3.5 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className={EYEBROW}>Platform report · Monthly</div>
              <h1 className="mt-0.5 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">EOS growth</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {timeline.length > 0 && tab !== 'entry' && (
                <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white pl-2.5 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400" data-qa="growth-month-picker">
                  <CalendarDays size={14} aria-hidden />
                  <span className="hidden sm:inline">Reporting month</span>
                  <PickList value={cur.month} onChange={setPicked} ariaLabel="Reporting month" searchPlaceholder="Find a month"
                    className="!h-8 !w-36 !border-0 !bg-transparent !shadow-none !ring-0 font-semibold"
                    options={[...timeline].reverse().map((m) => ({ value: m.month, label: monthLabel(m.month), hint: m.missing ? 'Not entered' : m.carried.length ? `${m.carried.length} carried` : undefined }))} />
                </div>
              )}
              {tab !== 'entry' && <button type="button" onClick={() => go('entry')} className={MODAL_BTN_PRIMARY}><ClipboardList size={14} />Enter figures</button>}
            </div>
          </div>
          {view && tab !== 'entry' && (
            <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
              <Headline view={view} />
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-slate-500 dark:text-slate-400">
                <span>Source: monthly figures, filled from EOS and checked by hand</span>
                {saved && <span>· Saved {fmtDate(saved.updated_at)}</span>}
                {view.cur.missing
                  ? <span className="font-semibold text-amber-700 dark:text-amber-300" data-qa="growth-carried-note">· Not entered: every figure carried forward from earlier months</span>
                  : view.cur.carried.length > 0 && (
                    <span className="font-semibold text-amber-700 dark:text-amber-300" data-qa="growth-carried-note" title={view.cur.carried.map((k) => GROWTH_COUNT_LABELS[k]).join(', ')}>
                      · Carried forward: {view.cur.carried.map((k) => GROWTH_COUNT_LABELS[k]).join(', ')}
                    </span>
                  )}
              </div>
            </div>
          )}
        </div>
        <nav className="no-scrollbar mt-3 flex gap-1 overflow-x-auto border-t border-slate-100 px-2 sm:px-3 dark:border-slate-800" role="tablist" aria-label="Report pages" data-qa="growth-tabs">
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <button key={t.id} type="button" role="tab" aria-selected={on} onClick={() => go(t.id)} data-qa={`growth-tab-${t.id}`}
                className={cn('-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400',
                  on ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200')}>
                <t.icon size={15} aria-hidden />{t.label}
              </button>
            );
          })}
        </nav>
      </header>

      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label} className="space-y-4">
        {tab === 'overview' && (view ? (
          <>
            <NorthStar view={view} />
            <ScorecardTiles view={view} />
            <div className="grid gap-4 xl:grid-cols-3">
              <div className="min-w-0 xl:col-span-2"><TrendChart months={view.history} targets={data.targets} initial={GROWTH_NORTH_STAR} /></div>
              <div className="flex min-w-0 flex-col gap-4">
                {card('mrr')}
                <TargetsByStatus view={view} />
              </div>
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <FunnelCard view={view} />
              <SegmentCard view={view} />
            </div>
            <MonthlyTable months={timeline} picked={view.cur.month} onPick={setPicked} />
            <WhyMetrics />
          </>
        ) : noMonths)}

        {tab === 'orgs' && (view ? (
          <>
            <div className={CARDS_GRID}>
              {card('orgs_on_eos')}
              {card('activation')}
              {card('repeat_rate')}
              <ParticipatingCard view={view} />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <OrgsOverTime view={view} />
              <SegmentsOverTime view={view} />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <FunnelCard view={view} />
              <SegmentCard view={view} />
            </div>
          </>
        ) : noMonths)}

        {tab === 'players' && (view ? (
          <>
            <SectionTitle>Players</SectionTitle>
            <div className={CARDS_GRID_5}>
              {['player_profiles', 'multi_event_share', 'new_users', 'users_visited', 'mau'].map((k) => card(k, true))}
            </div>
            <ParticipationChart view={view} />
            <SectionTitle>Activity</SectionTitle>
            <div className={CARDS_GRID}>
              {card('events_run')}
              {card('matches_scored')}
              {card('live_share')}
              {card('certificates')}
            </div>
          </>
        ) : noMonths)}

        {tab === 'goals' && (
          <>
            {view && <TargetsCard view={view} latest={timeline[timeline.length - 1]} />}
            {!view && <p className="px-1 text-xs text-slate-500 dark:text-slate-400">Targets can be set once a month of figures is saved.</p>}
            <MilestonesCard milestones={data.milestones} />
          </>
        )}

        {tab === 'entry' && <MonthEntryForm snapshots={data.snapshots} onSaved={(m) => { setPicked(m); go('overview'); }} />}
      </div>
    </div>
  );
}
