import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  GROWTH_METRICS, addGrowthMonths, growthMetric, growthMetricValue, growthMonthsBetween,
  type GrowthResolvedMonth, type GrowthTarget,
} from '@semp/shared';
import { api } from '../../lib/api';
import { useApiMutation } from '../../lib/hooks';
import { MODAL_BTN_DELETE, MODAL_BTN_PRIMARY, cn, toast } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { MonthPick, NumberField } from './fields';
import { readMetric, type GrowthView } from './parts';
import { GROWTH_API, errorMessage, fmtMetric, inputSuffix, monthLabel, typedToStored } from './format';
import { BulletBar, FIGURE, Panel, StatusPill, TD, TH, metricOptions } from './ui';

/** Furthest month a target can be set for. */
const TARGET_REACH_MONTHS = 36;
const LABEL = 'mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300';

// 7. Every target with progress and status at the picked month, plus a form to set or remove one.
export function TargetsCard({ view, latest }: { view: GrowthView; latest: GrowthResolvedMonth }) {
  const set = view.targets
    .map((t) => ({ t, r: readMetric(growthMetric(t.metric)!, view) }))
    .sort((a, b) => GROWTH_METRICS.indexOf(a.r.metric) - GROWTH_METRICS.indexOf(b.r.metric));
  const remove = useApiMutation((metric: string) => api('DELETE', `${GROWTH_API}/targets/${metric}`), [GROWTH_API],
    () => toast.success('Target removed'));

  return (
    <Panel title="Targets" subtitle={`Pace at ${monthLabel(view.cur.month)}, on a straight line from each baseline to its target`} flush qa="growth-targets-panel">
      {set.length > 0 ? (
        <div className="overflow-x-auto" data-qa="growth-targets">
          <table className="w-full min-w-[50rem] text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/30">
              <tr>
                <th className={TH}>Metric</th>
                <th className={cn(TH, 'text-right')}>Baseline</th>
                <th className={cn(TH, 'text-right')}>Now</th>
                <th className={cn(TH, 'text-right')}>On pace at</th>
                <th className={cn(TH, 'text-right')}>Target</th>
                <th className={TH}>Progress</th>
                <th className={TH}>Status</th>
                <th className={TH}><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {set.map(({ t, r }) => (
                <tr key={t.metric} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40" data-qa={`growth-target-${t.metric}`}>
                  <td className={cn(TD, 'font-medium text-slate-800 dark:text-slate-100')}>{r.metric.label}</td>
                  <td className={cn(TD, 'text-right tabular-nums text-slate-600 dark:text-slate-300')}>{fmtMetric(r.metric, t.baseline_value)}<div className="text-[10.5px] text-slate-400">{monthLabel(t.baseline_month)}</div></td>
                  <td className={cn(TD, 'text-right')}><span className={FIGURE}>{fmtMetric(r.metric, r.value)}</span></td>
                  <td className={cn(TD, 'text-right tabular-nums text-slate-600 dark:text-slate-300')}>{fmtMetric(r.metric, Math.round(r.pace!.expected * 1000) / 1000)}</td>
                  <td className={cn(TD, 'text-right tabular-nums text-slate-600 dark:text-slate-300')}>{fmtMetric(r.metric, t.target_value)}<div className="text-[10.5px] text-slate-400">by {monthLabel(t.target_month)}</div></td>
                  <td className={cn(TD, 'w-48')}>
                    <BulletBar value={r.value} expected={r.pace!.expected} target={t.target_value} status={r.pace!.status} />
                    <div className="mt-1 text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">{r.pace!.progress != null ? `${Math.round(r.pace!.progress * 100)}% of the way` : '-'}</div>
                  </td>
                  <td className={TD}><StatusPill status={r.pace!.status} /></td>
                  <td className={cn(TD, 'w-12')}>
                    <button type="button" className={cn(MODAL_BTN_DELETE, '!h-8 !w-8')} aria-label={`Remove the ${r.metric.label} target`}
                      disabled={remove.isPending} onClick={() => remove.mutate(t.metric, { onError: (e) => toast.error('Could not remove the target', errorMessage(e)) })}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="px-4 py-5 text-sm text-slate-500 dark:text-slate-400">No targets yet. Start with active organisations, player profiles and the first paying org.</p>}
      <TargetForm latest={latest} targets={view.targets} />
    </Panel>
  );
}

function TargetForm({ latest, targets }: { latest: GrowthResolvedMonth; targets: GrowthTarget[] }) {
  const [key, setKey] = useState(GROWTH_METRICS[0].key);
  const [value, setValue] = useState('');
  const [month, setMonth] = useState('');
  const metric = growthMetric(key)!;
  const baseline = growthMetricValue(metric, latest.counts);
  const existing = targets.find((t) => t.metric === key);
  const save = useApiMutation((body: { metric: string; target_value: number; target_month: string }) => api('PUT', `${GROWTH_API}/targets`, body), [GROWTH_API],
    () => { toast.success(`${metric.label} target set`); setValue(''); setMonth(''); });

  const typed = value.trim() === '' ? null : Number(value);
  const monthOk = /^\d{4}-\d{2}$/.test(month) && growthMonthsBetween(latest.month, month) >= 0;
  const canSave = baseline != null && typed != null && Number.isFinite(typed) && typed >= 0 && monthOk && !save.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    save.mutate({ metric: key, target_value: typedToStored(metric, typed!), target_month: month },
      { onError: (err) => toast.error('Could not set the target', errorMessage(err)) });
  };

  return (
    <form onSubmit={submit} className="border-t border-slate-100 bg-slate-50/70 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-800/30" data-qa="growth-target-form">
      <div className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-100">{existing ? 'Replace a target' : 'Set a target'}</div>
      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="block">
          <span className={LABEL}>Metric</span>
          <PickList value={key} onChange={setKey} ariaLabel="Metric" searchPlaceholder="Find a metric"
            options={metricOptions((m) => (targets.some((t) => t.metric === m.key) ? 'Target set' : undefined))} />
        </label>
        <label className="block">
          <span className={LABEL}>Target</span>
          <NumberField step="any" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Target value"
            prefix={metric.unit === 'inr' ? inputSuffix(metric) : undefined} suffix={metric.unit === 'percent' ? inputSuffix(metric) : undefined}
            placeholder={metric.unit === 'percent' ? 'e.g. 60' : 'e.g. 10'} />
        </label>
        <label className="block">
          <span className={LABEL}>By month</span>
          <MonthPick value={month} onChange={setMonth} from={latest.month} to={addGrowthMonths(latest.month, TARGET_REACH_MONTHS)} ariaLabel="Target month"
            hint={(m) => { const n = growthMonthsBetween(latest.month, m); return n === 0 ? 'This month' : `in ${n} mo`; }} />
        </label>
        <button type="submit" className={cn(MODAL_BTN_PRIMARY, 'h-10')} disabled={!canSave}>{save.isPending ? 'Saving…' : existing ? 'Replace target' : 'Set target'}</button>
      </div>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        {baseline == null
          ? `${metric.label} has no value yet. Enter it for a month first.`
          : `Baseline: ${fmtMetric(metric, baseline)} from ${monthLabel(latest.month)}, the latest saved month.${existing ? ' This replaces the current target and resets its baseline.' : ''}`}
      </p>
    </form>
  );
}
