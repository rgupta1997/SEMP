import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  GROWTH_AREA_MAX, GROWTH_MILESTONE_STATUSES, GROWTH_MILESTONE_STATUS_LABELS, GROWTH_TITLE_MAX, isGrowthMilestoneOverdue,
  type GrowthMilestoneStatus,
} from '@semp/shared';
import { api } from '../../lib/api';
import { fmtDate, useApiMutation } from '../../lib/hooks';
import { Input, MODAL_BTN_CHIP, MODAL_BTN_DELETE, MODAL_BTN_PRIMARY, cn, toast } from '../../components/ui';
import { GROWTH_API, errorMessage, todayIso, type GrowthMilestoneRow } from './format';
import { Dot, PICK_COMPACT, Panel } from './ui';
import { DatePick, FIELD } from './fields';
import { PickList, type PickOption } from '../../components/PickList';

const LABEL = 'mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300';
const DOT: Record<GrowthMilestoneStatus, string> = { planned: 'bg-slate-400', in_progress: 'bg-sky-500', at_risk: 'bg-amber-500', done: 'bg-emerald-500' };
const STATUS_OPTIONS: PickOption[] = GROWTH_MILESTONE_STATUSES.map((s) => ({ value: s, label: GROWTH_MILESTONE_STATUS_LABELS[s], icon: <Dot className={DOT[s]} /> }));
const DAY_MS = 86_400_000;
const daysFrom = (today: string, due: string) => Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);

function dueText(m: GrowthMilestoneRow, today: string): string {
  if (m.status === 'done') return `Due ${fmtDate(m.due_date)}`;
  const d = daysFrom(today, m.due_date);
  if (d < 0) return `${-d} ${d === -1 ? 'day' : 'days'} overdue · was due ${fmtDate(m.due_date)}`;
  if (d === 0) return `Due today`;
  return `In ${d} ${d === 1 ? 'day' : 'days'} · ${fmtDate(m.due_date)}`;
}

// 8. Dated growth gates: status changes in place; past due and not done shows in red.
export function MilestonesCard({ milestones }: { milestones: GrowthMilestoneRow[] }) {
  const today = todayIso();
  const [confirming, setConfirming] = useState<string | null>(null);
  const status = useApiMutation((b: { id: string; status: GrowthMilestoneStatus }) => api('PATCH', `${GROWTH_API}/milestones/${b.id}`, { status: b.status }), [GROWTH_API]);
  const remove = useApiMutation((id: string) => api('DELETE', `${GROWTH_API}/milestones/${id}`), [GROWTH_API],
    () => { setConfirming(null); toast.success('Milestone removed'); });
  const areas = [...new Set(milestones.map((m) => m.area))].sort();
  const overdue = milestones.filter((m) => isGrowthMilestoneOverdue(m, today)).length;
  const count = (s: GrowthMilestoneStatus) => milestones.filter((m) => m.status === s).length;

  return (
    <Panel title="Milestones" subtitle="Dated growth gates, such as a pilot going live or a first paid org" flush qa="growth-milestones-panel">
      {milestones.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2 text-[11.5px] text-slate-600 dark:border-slate-800 dark:text-slate-300" data-qa="growth-milestone-summary">
          {GROWTH_MILESTONE_STATUSES.map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5"><span className={cn('h-2 w-2 rounded-full', DOT[s])} aria-hidden />{GROWTH_MILESTONE_STATUS_LABELS[s]} <b className="tabular-nums">{count(s)}</b></span>
          ))}
          {overdue > 0 && <span className="ml-auto font-semibold text-rose-600 dark:text-rose-400">{overdue} overdue</span>}
        </div>
      )}
      {milestones.length ? (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-qa="growth-milestones">
          {milestones.map((m) => {
            const late = isGrowthMilestoneOverdue(m, today);
            return (
              <li key={m.id} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5', late && 'bg-rose-50/40 dark:bg-rose-500/5')} data-qa="growth-milestone">
                <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', DOT[m.status])} aria-hidden />
                <div className="min-w-0 flex-1 basis-56">
                  <div className={cn('text-sm font-medium', m.status === 'done' ? 'text-slate-500 dark:text-slate-400' : 'text-slate-800 dark:text-slate-100')}>{m.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                    <span className="rounded bg-slate-100 px-1.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{m.area}</span>
                    <span className={cn('tabular-nums', late && 'font-semibold text-rose-600 dark:text-rose-400')} data-qa={late ? 'growth-overdue' : undefined}>{dueText(m, today)}</span>
                  </div>
                </div>
                <PickList value={m.status} ariaLabel={`Status of ${m.title}`} disabled={status.isPending} options={STATUS_OPTIONS} className={cn(PICK_COMPACT, '!w-36')}
                  onChange={(v) => status.mutate({ id: m.id, status: v as GrowthMilestoneStatus },
                    { onError: (err) => toast.error('Could not change the status', errorMessage(err)) })} />
                {confirming === m.id ? (
                  <span className="flex items-center gap-1.5">
                    <button type="button" className={cn(MODAL_BTN_CHIP, '!text-rose-600')} disabled={remove.isPending}
                      onClick={() => remove.mutate(m.id, { onError: (err) => toast.error('Could not remove the milestone', errorMessage(err)) })}>Remove</button>
                    <button type="button" className={MODAL_BTN_CHIP} onClick={() => setConfirming(null)}>Keep</button>
                  </span>
                ) : (
                  <button type="button" className={cn(MODAL_BTN_DELETE, '!h-8 !w-8')} aria-label={`Remove ${m.title}`} onClick={() => setConfirming(m.id)}>
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="px-4 py-5 text-sm text-slate-500 dark:text-slate-400">No milestones yet.</p>}
      <MilestoneForm areas={areas} />
    </Panel>
  );
}

function MilestoneForm({ areas }: { areas: string[] }) {
  const [title, setTitle] = useState('');
  const [area, setArea] = useState('');
  const [due, setDue] = useState('');
  const add = useApiMutation((b: { title: string; area: string; due_date: string }) => api('POST', `${GROWTH_API}/milestones`, b), [GROWTH_API],
    () => { toast.success('Milestone added'); setTitle(''); setArea(''); setDue(''); });
  const canSave = title.trim() !== '' && area.trim() !== '' && /^\d{4}-\d{2}-\d{2}$/.test(due) && !add.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canSave) add.mutate({ title: title.trim(), area: area.trim(), due_date: due }, { onError: (err) => toast.error('Could not add the milestone', errorMessage(err)) });
  };

  return (
    <form onSubmit={submit} className="border-t border-slate-100 bg-slate-50/70 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-800/30" data-qa="growth-milestone-form">
      <div className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-100">Add a milestone</div>
      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="block">
          <span className={LABEL}>Milestone</span>
          <Input value={title} maxLength={GROWTH_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. First paid org" className={FIELD} />
        </label>
        <label className="block">
          <span className={LABEL}>Area</span>
          <Input value={area} maxLength={GROWTH_AREA_MAX} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Revenue" className={FIELD} />
        </label>
        <div>
          <span className={LABEL}>Due date</span>
          <DatePick value={due} onChange={setDue} ariaLabel="Due date" />
        </div>
        <button type="submit" className={cn(MODAL_BTN_PRIMARY, 'h-10')} disabled={!canSave}>{add.isPending ? 'Adding…' : 'Add milestone'}</button>
      </div>
      {areas.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <span>Areas used:</span>
          {areas.map((a) => (
            <button key={a} type="button" onClick={() => setArea(a)}
              className={cn('rounded-full px-2 py-0.5 font-medium ring-1 ring-inset transition', area === a ? 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-300 dark:ring-brand-500/30' : 'bg-white text-slate-600 ring-slate-200 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>{a}</button>
          ))}
        </div>
      )}
    </form>
  );
}
