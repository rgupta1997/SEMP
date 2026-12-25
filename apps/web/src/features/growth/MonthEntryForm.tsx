import { forwardRef, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, DatabaseZap, Info } from 'lucide-react';
import {
  GROWTH_COUNT_GROUPS, GROWTH_COUNT_KEYS, GROWTH_COUNT_LABELS, GROWTH_FILL_KEYS, GROWTH_METRICS, addGrowthMonths, buildGrowthTimeline,
  growthCountWarnings, growthMetricValue, growthMonthOf, isGrowthMonth,
  type GrowthCountKey, type GrowthCounts, type GrowthSnapshot,
} from '@semp/shared';
import { api } from '../../lib/api';
import { useApiMutation } from '../../lib/hooks';
import { MODAL_BTN_CHIP, MODAL_BTN_PRIMARY, cn, toast } from '../../components/ui';
import { GROWTH_API, errorMessage, fmtMetric, monthLabel } from './format';
import { Panel } from './ui';
import { MonthPick, NumberField } from './fields';

type Typed = Record<GrowthCountKey, string>;
const blank = (): Typed => Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, ''])) as Typed;
const fromCounts = (c?: GrowthCounts): Typed => Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, c?.[k] == null ? '' : String(c[k])])) as Typed;
const parse = (t: Typed): GrowthCounts => Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, t[k].trim() === '' ? null : Number(t[k])]));
const RATES = GROWTH_METRICS.filter((m) => m.ratio);
/** How far back the month list reaches, besides any older saved month. */
const PICK_BACK_MONTHS = 24;
const LABEL = 'mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300';

// 9. Month-end figures. A saved month loads for correction; a blank box carries last month's figure forward.
export const MonthEntryForm = forwardRef<HTMLDivElement, { snapshots: GrowthSnapshot[]; onSaved: (month: string) => void }>(
  function MonthEntryForm({ snapshots, onSaved }, ref) {
    const [month, setMonth] = useState(() => addGrowthMonths(growthMonthOf(new Date()), -1));
    const saved = snapshots.find((s) => s.month === month);
    const [typed, setTyped] = useState<Typed>(() => fromCounts(saved?.counts));
    // "Fill from EOS": counted figures go into the boxes; nothing is saved until Save.
    const [filled, setFilled] = useState<{ month: string; values: Partial<Typed>; was: Partial<Typed>; partial: boolean } | null>(null);
    useEffect(() => { setTyped(fromCounts(snapshots.find((s) => s.month === month)?.counts)); setFilled(null); }, [month, snapshots]);

    const [filling, setFilling] = useState(false);
    const fill = async () => {
      setFilling(true);
      try {
        const res = await api<{ month: string; counts: GrowthCounts; partial: boolean }>('GET', `${GROWTH_API}/fill?month=${month}`);
        if (res.month !== month) return;
        const values = Object.fromEntries(GROWTH_FILL_KEYS.map((k) => [k, res.counts[k] == null ? '' : String(res.counts[k])])) as Partial<Typed>;
        setFilled({ month, values, was: Object.fromEntries(GROWTH_FILL_KEYS.map((k) => [k, typed[k]])), partial: res.partial });
        setTyped((t) => ({ ...t, ...values }));
      } catch (err) {
        toast.error('Could not count the figures', errorMessage(err));
      } finally { setFilling(false); }
    };
    // A box still holding the counted figure is marked; once edited by hand it is not.
    const fromEos = (k: GrowthCountKey) => filled?.month === month && filled.values[k] != null && filled.values[k] === typed[k];

    // What a blank box would show: the month before, with its own carry-forward applied.
    const carry = useMemo(() => {
      const before = snapshots.filter((s) => s.month < month);
      return before.length ? buildGrowthTimeline(before).at(-1)!.counts : null;
    }, [snapshots, month]);

    const counts = parse(typed);
    const invalid = GROWTH_COUNT_KEYS.filter((k) => {
      const v = counts[k];
      return v != null && (!Number.isFinite(v) || v < 0 || (k !== 'mrr' && !Number.isInteger(v)));
    });
    const warnings = growthCountWarnings(counts);
    const save = useApiMutation((b: { month: string; counts: GrowthCounts }) => api('PUT', `${GROWTH_API}/snapshots`, b), [GROWTH_API],
      (res: GrowthSnapshot) => { toast.success(`Saved ${monthLabel(res.month)}`); onSaved(res.month); });
    const canSave = isGrowthMonth(month) && !invalid.length && !save.isPending;
    const submit = (e: React.FormEvent) => {
      e.preventDefault();
      if (canSave) save.mutate({ month, counts }, { onError: (err) => toast.error('Could not save the month', errorMessage(err)) });
    };
    const thisMonth = growthMonthOf(new Date());
    const savedMonths = new Set(snapshots.map((x) => x.month));
    const back = addGrowthMonths(thisMonth, -(PICK_BACK_MONTHS - 1));
    const earliest = snapshots.reduce((e, x) => (x.month < e ? x.month : e), back);
    const edited = saved ? GROWTH_COUNT_KEYS.filter((k) => (saved.counts[k] ?? null) !== counts[k]) : [];
    const resolved = { ...(carry ?? {}), ...Object.fromEntries(Object.entries(counts).filter(([, v]) => v != null)) } as GrowthCounts;

    return (
      <div ref={ref} className="scroll-mt-20">
        <Panel title="Monthly entry" subtitle="In the first week of the month, fill last month from EOS, check the figures and save" flush qa="growth-entry-panel">
          <form onSubmit={submit} data-qa="growth-entry-form">
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-4 pt-4">
              <div className="w-52">
                <span className={LABEL}>Month</span>
                <div data-qa="growth-entry-month">
                  <MonthPick value={month} onChange={setMonth} from={earliest} to={thisMonth} ariaLabel="Month to enter"
                    hint={(m) => (savedMonths.has(m) ? 'Saved' : undefined)} />
                </div>
              </div>
              <span className={cn('mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ring-1 ring-inset',
                saved ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30'
                  : 'bg-slate-50 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700')} data-qa="growth-entry-status">
                <span className={cn('h-1.5 w-1.5 rounded-full', saved ? 'bg-emerald-500' : 'bg-slate-400')} aria-hidden />
                {saved ? `Saved · editing corrects ${monthLabel(month)}` : 'Not saved yet'}
              </span>
              <button type="button" onClick={fill} disabled={filling || !isGrowthMonth(month)} className={cn(MODAL_BTN_CHIP, 'mb-1 inline-flex items-center gap-1.5')} data-qa="growth-fill">
                <DatabaseZap size={14} aria-hidden />{filling ? 'Counting…' : 'Fill from EOS'}
              </button>
              {edited.length > 0 && <span className="mb-2 text-[11.5px] font-semibold text-brand-700 dark:text-brand-300">{edited.length} {edited.length === 1 ? 'figure' : 'figures'} changed</span>}
            </div>
            <p className="mx-4 mt-3 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/50 dark:text-slate-300">
              <Info size={14} className="mt-px shrink-0 text-slate-400" aria-hidden />
              <span>Leave a box empty if you don't have the figure: it carries forward the previous month's value, shown in grey. Type 0 only when it really is zero.</span>
            </p>

            {filled?.month === month && (
              <p className="mx-4 mt-2 flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800 dark:bg-brand-500/10 dark:text-brand-200" data-qa="growth-fill-note">
                <DatabaseZap size={14} className="mt-px shrink-0" aria-hidden />
                <span>
                  Filled {GROWTH_FILL_KEYS.length} figures from EOS, marked <b>EOS</b>. Check them, then save. Segments come from each organisation's type.
                  {filled.partial && <> {monthLabel(month)} isn't over, so these are the figures so far.</>}
                </span>
              </p>
            )}

            <div className="grid gap-3 px-4 py-4 md:grid-cols-2 xl:grid-cols-3">
              {GROWTH_COUNT_GROUPS.map((g) => {
                const entered = g.keys.filter((k) => typed[k].trim() !== '').length;
                return (
                  <fieldset key={g.title} className="min-w-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                    <legend className="sr-only">{g.title}</legend>
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/30" aria-hidden>
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{g.title}</span>
                      <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">{entered} of {g.keys.length} entered</span>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {g.keys.map((k) => (
                        <label key={k} className="grid grid-cols-[minmax(0,1fr)_8.5rem] items-center gap-3 px-3 py-2">
                          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-slate-700 dark:text-slate-200">
                            {edited.includes(k) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" title="Changed from the saved figure" />}
                            <span className="truncate">{GROWTH_COUNT_LABELS[k]}</span>
                            {fromEos(k) && (
                              <span className="shrink-0 rounded bg-brand-50 px-1 text-[10px] font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300" data-qa={`growth-eos-${k}`}
                                title={filled!.was[k] && filled!.was[k] !== typed[k] ? `Counted from EOS. Was ${filled!.was[k]} before filling.` : 'Counted from EOS'}>EOS</span>
                            )}
                          </span>
                          <NumberField step={k === 'mrr' ? '0.01' : '1'} inputMode={k === 'mrr' ? 'decimal' : 'numeric'} prefix={k === 'mrr' ? '₹' : undefined}
                            value={typed[k]} onChange={(e) => setTyped((t) => ({ ...t, [k]: e.target.value }))}
                            placeholder={carry?.[k] != null ? String(carry[k]) : '-'} invalid={invalid.includes(k)} data-qa={`growth-input-${k}`}
                            title={carry?.[k] != null && typed[k].trim() === '' ? `Carries ${carry[k]} from the month before` : undefined} />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                );
              })}
            </div>

            <div className="border-t border-slate-100 px-4 py-3 dark:border-slate-800">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Rates from these figures:</span>
                {RATES.map((m) => <span key={m.key}>{m.label} <b className="tabular-nums text-slate-800 dark:text-slate-100">{fmtMetric(m, growthMetricValue(m, resolved))}</b></span>)}
              </div>
              {invalid.length > 0 && <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">Use whole numbers of 0 or more (MRR may have paise).</p>}
              {warnings.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-amber-700 dark:text-amber-300" data-qa="growth-entry-warnings">
                  {warnings.map((w) => <li key={w} className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-px shrink-0" />{w}. Check before saving.</li>)}
                </ul>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/20">
              <button type="button" className={MODAL_BTN_CHIP} onClick={() => { setTyped(saved ? fromCounts(saved.counts) : blank()); setFilled(null); }}>Reset</button>
              <button type="submit" className={MODAL_BTN_PRIMARY} disabled={!canSave} data-qa="growth-entry-save">
                {save.isPending ? 'Saving…' : saved ? `Save correction for ${monthLabel(month)}` : `Save ${monthLabel(month)}`}
              </button>
            </div>
          </form>
        </Panel>
      </div>
    );
  },
);
