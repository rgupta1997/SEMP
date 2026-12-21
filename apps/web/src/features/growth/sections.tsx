import {
  GROWTH_COUNT_LABELS, GROWTH_NORTH_STAR, GROWTH_SEGMENT_KEYS, growthMetric, growthMetricCounts, growthMetricValue,
  type GrowthCountKey, type GrowthMonth, type GrowthResolvedMonth,
} from '@semp/shared';
import { cn } from '../../components/ui';
import { SeriesChart, type ChartSeries } from './charts';
import { fmtMetric, monthLabel } from './format';
import { SPARK_MONTHS, type GrowthView } from './parts';
import { CarriedTag, Delta, EYEBROW, FIGURE, PANEL, Panel, Sparkline, TD, TH } from './ui';

// Sections for the Overview, Organisations and Players tabs, built on the same resolved months.

const countSeries = (months: GrowthResolvedMonth[], keys: readonly GrowthCountKey[]): ChartSeries[] =>
  keys.map((k) => ({ key: k, label: GROWTH_COUNT_LABELS[k], values: months.map((m) => m.counts[k] ?? null) }));

const metricSeries = (months: GrowthResolvedMonth[], keys: readonly string[]): ChartSeries[] =>
  keys.map((k) => {
    const m = growthMetric(k)!;
    return { key: k, label: m.label, values: months.map((mo) => growthMetricValue(m, mo.counts)) };
  });

// ---- Monthly table: every month side by side, so a figure can be checked against its neighbours ----

const TABLE_METRICS = ['active_orgs', 'orgs_on_eos', 'events_run', 'matches_scored', 'live_share', 'activation', 'repeat_rate', 'player_profiles', 'users_visited', 'mau', 'paid_orgs', 'mrr'];

export function MonthlyTable({ months, picked, onPick }: { months: GrowthResolvedMonth[]; picked: GrowthMonth; onPick: (m: GrowthMonth) => void }) {
  const metrics = TABLE_METRICS.map((k) => growthMetric(k)!);
  return (
    <Panel title="Month by month" subtitle="Every saved month in one table. Pick a month to report on it." flush qa="growth-monthly-table"
      footer={<span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-400" />Amber: not entered that month, carried forward from the month before</span>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="border-b border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/30">
            <tr>
              <th className={TH}>Month</th>
              {metrics.map((m) => <th key={m.key} className={cn(TH, 'text-right', m.key === GROWTH_NORTH_STAR && 'text-brand-700 dark:text-brand-300')}>{m.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {[...months].reverse().map((mo) => {
              const sel = mo.month === picked;
              return (
                <tr key={mo.month} className={cn('transition-colors', sel ? 'bg-brand-50/70 dark:bg-brand-500/10' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40')} data-qa={`growth-month-row-${mo.month}`}>
                  <td className={cn(TD, 'whitespace-nowrap')}>
                    <button type="button" onClick={() => onPick(mo.month)} aria-current={sel ? 'true' : undefined}
                      className={cn('rounded font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400', sel ? 'text-brand-700 dark:text-brand-300' : 'text-slate-800 dark:text-slate-100')}>
                      {monthLabel(mo.month)}
                    </button>
                    {mo.missing && <span className="ml-2 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">Not entered</span>}
                  </td>
                  {metrics.map((m) => {
                    const carried = growthMetricCounts(m).some((k) => mo.carried.includes(k));
                    return (
                      <td key={m.key} className={cn(TD, 'text-right tabular-nums', carried ? 'text-amber-700 dark:text-amber-300' : 'text-slate-700 dark:text-slate-200', m.key === GROWTH_NORTH_STAR && !carried && 'font-semibold text-slate-900 dark:text-white')}
                        title={carried ? 'Carried forward from the month before' : undefined}>
                        {fmtMetric(m, growthMetricValue(m, mo.counts))}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

// ---- Organisations tab ----

/** Participating orgs is a plain count with no target: orgs that compete in a host's event. */
export function ParticipatingCard({ view }: { view: GrowthView }) {
  const k: GrowthCountKey = 'participating_orgs';
  const v = view.cur.counts[k] ?? null;
  const was = view.prev?.counts[k] ?? null;
  const carried = view.cur.carried.includes(k);
  const d = v != null && was != null ? v - was : null;
  return (
    <div className={cn(PANEL, 'flex flex-col')} data-qa="growth-kpi-participating">
      <div className="flex-1 px-4 pt-3.5">
        <div className={EYEBROW}>{GROWTH_COUNT_LABELS[k]}</div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className={cn(FIGURE, 'text-[28px] leading-none')}>{v == null ? '-' : v.toLocaleString('en-IN')}</span>
          {carried ? <CarriedTag /> : <Delta text={d == null ? null : d === 0 ? 'No change' : `${d > 0 ? '+' : '-'}${Math.abs(d).toLocaleString('en-IN')}`} value={d} />}
        </div>
        <p className="mt-1 text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">Orgs competing in a host's event: the next hosts to win over</p>
        <Sparkline values={view.history.slice(-SPARK_MONTHS).map((m) => m.counts[k] ?? null)} className="mt-3" />
      </div>
      <div className="mt-3 border-t border-slate-100 px-4 py-2 text-[11.5px] text-slate-400 dark:border-slate-800">Also counted in Organisations on EOS</div>
    </div>
  );
}

export function OrgsOverTime({ view }: { view: GrowthView }) {
  const months = view.history;
  const series = [...metricSeries(months, ['orgs_on_eos', GROWTH_NORTH_STAR]), ...countSeries(months, ['participating_orgs'])];
  return (
    <Panel title="Organisations over time" subtitle="All organisations, how many were active, and orgs taking part in events">
      <SeriesChart months={months.map((m) => m.month)} series={series} kind="lines" label="Organisations by month" qa="growth-orgs-chart" />
    </Panel>
  );
}

export function SegmentsOverTime({ view }: { view: GrowthView }) {
  const months = view.history;
  return (
    <Panel title="Segment mix by month" subtitle="Organisations by segment, stacked to the month's total">
      <SeriesChart months={months.map((m) => m.month)} series={countSeries(months, GROWTH_SEGMENT_KEYS)} kind="stacked" label="Organisations by segment, by month" qa="growth-segments-chart" />
    </Panel>
  );
}

// ---- Players tab ----

export function ParticipationChart({ view }: { view: GrowthView }) {
  const months = view.history;
  return (
    <Panel title="Participation graph" subtitle="Player profiles on EOS, who came back this month, and personal games logged">
      <SeriesChart months={months.map((m) => m.month)} series={metricSeries(months, ['player_profiles', 'users_visited', 'mau'])} kind="lines" label="Players by month" qa="growth-players-chart" />
    </Panel>
  );
}
