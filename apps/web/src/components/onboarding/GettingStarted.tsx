import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ChevronDown, Flag, PartyPopper } from 'lucide-react';
import { type OnboardingState } from '../../lib/onboarding';
import { collapsedFlag } from '../../lib/browserStorage';
import { cn } from '../ui';
import { ORG_CARD, ORG_ICON_TILE } from '../../features/organization/OrgParts';

// Dashboard "Getting started" card. Renders a role's onboarding steps as a live
// checklist (progress comes from real data via the caller's hook) and links each
// open step to where it's done. Collapsible while in progress, never dismissed to
// nothing: the header with its progress ring always stays. The choice is remembered
// per `storageKey`. Once complete it becomes a short "all set" banner, permanently.
export function GettingStarted({ title, subtitle, state, storageKey, completeNote }: {
  title: string;
  subtitle?: string;
  state: OnboardingState;
  storageKey: string;
  // Shown once every step is done - e.g. "this covered one team; repeat for more".
  completeNote?: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(() => collapsedFlag.get(storageKey));

  if (state.loading) return null;

  if (state.complete) {
    return (
      <section className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-500 text-white shadow-sm" aria-hidden><PartyPopper size={17} /></span>
        <div className="min-w-0">
          <p className="text-sm font-black text-emerald-800 dark:text-emerald-200">You're all set - every step is done.</p>
          {completeNote && <p className="mt-0.5 text-xs leading-relaxed text-emerald-700/90 dark:text-emerald-300/90">{completeNote}</p>}
        </div>
      </section>
    );
  }

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    collapsedFlag.set(storageKey, next);
  };
  const nextIdx = state.steps.findIndex((s) => !s.done);

  return (
    <section className={ORG_CARD}>
      {/* Header doubles as the collapse toggle. */}
      <button type="button" onClick={toggle} aria-expanded={!collapsed}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50/60 sm:px-5 dark:hover:bg-slate-800/30">
        <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><Flag size={17} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-black text-slate-900 dark:text-slate-100">{title}</span>
          <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
            {collapsed && nextIdx >= 0 ? `Up next: ${state.steps[nextIdx].title}` : subtitle}
          </span>
        </span>
        <ProgressRing done={state.doneCount} total={state.total} />
        <ChevronDown size={16} className={cn('shrink-0 text-slate-400 transition-transform', !collapsed && 'rotate-180')} aria-hidden />
        <span className="sr-only">{collapsed ? 'Expand checklist' : 'Collapse checklist'}</span>
      </button>

      {!collapsed && (
        <ol className="border-t border-slate-100 px-4 py-3 sm:px-5 dark:border-slate-800">
          {state.steps.map((s, i) => {
            const next = i === nextIdx;
            const last = i === state.steps.length - 1;
            return (
              <li key={s.id} className="relative flex gap-3">
                {/* The rail joining one step's marker to the next. */}
                {!last && <span className={cn('absolute left-[13px] top-8 bottom-0 w-0.5', s.done ? 'bg-emerald-300 dark:bg-emerald-500/50' : 'bg-slate-200 dark:bg-slate-700')} aria-hidden />}
                <span className={cn('relative z-10 mt-2.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black tabular-nums',
                  s.done ? 'bg-emerald-500 text-white'
                    : next ? 'bg-brand-600 text-white ring-4 ring-brand-100 dark:ring-brand-500/25'
                    : 'bg-white text-slate-500 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700')} aria-hidden>
                  {s.done ? <Check size={14} strokeWidth={3} /> : i + 1}
                </span>
                <div className={cn('mb-1.5 flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-2.5',
                  next && 'bg-brand-50/70 ring-1 ring-brand-100 dark:bg-brand-500/10 dark:ring-brand-500/25')}>
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex items-center gap-2">
                      <span className={cn('text-sm font-bold', s.done ? 'text-slate-400 dark:text-slate-500' : 'text-slate-800 dark:text-slate-100')}>{s.title}</span>
                      {next && <span className="rounded-full bg-brand-600 px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-white">Up next</span>}
                      {s.done && <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">Done</span>}
                    </div>
                    {!s.done && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{s.description}</p>}
                  </div>
                  {!s.done && (
                    <Link to={s.cta.to}
                      className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold transition',
                        next ? 'bg-brand-600 text-white shadow-sm hover:bg-brand-700'
                          : 'text-brand-700 ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-200 dark:text-brand-300 dark:ring-slate-700 dark:hover:bg-brand-500/10')}>
                      {s.cta.label}<ArrowRight size={13} aria-hidden />
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Done/total as a small ring, so progress reads at a glance even collapsed. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const r = 15; const c = 2 * Math.PI * r;
  const frac = total ? done / total : 0;
  return (
    <span className="relative grid h-10 w-10 shrink-0 place-items-center" title={`${done} of ${total} done`}>
      <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" className="stroke-slate-100 dark:stroke-slate-800" />
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" className="stroke-brand-600 transition-all duration-500"
          strokeDasharray={c} strokeDashoffset={c * (1 - frac)} />
      </svg>
      <span className="text-[10px] font-black tabular-nums text-slate-700 dark:text-slate-200">{done}/{total}</span>
    </span>
  );
}
