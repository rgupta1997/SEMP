import { useState } from 'react';
import { ChevronLeft, ChevronRight, Flag, Trophy } from 'lucide-react';
import { cn } from '../../../components/ui';

// Weeks start on Monday; the header labels follow that order.
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = () => { const t = new Date(); return isoOf(t.getFullYear(), t.getMonth(), t.getDate()); };
// Kick-off flag on the first day, trophy on the last (finals day).
const START_ICON = Flag, END_ICON = Trophy;
const Badge = ({ Icon, side }: { Icon: typeof Flag; side: 'left' | 'right' }) => (
  <span className={cn('absolute -top-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-white text-brand-700 shadow ring-1 ring-brand-200 dark:bg-slate-900 dark:text-brand-300', side === 'left' ? '-left-1' : '-right-1')} aria-hidden>
    <Icon size={10} strokeWidth={2.5} />
  </span>
);
const label = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Start and end on one calendar: first tap sets the start, the next sets the end.
 * Tapping before the start moves the start; a day tapped twice is a one-day event.
 */
export function DateRangeCalendar({ start, end, onChange }: { start: string; end: string; onChange: (start: string, end: string) => void }) {
  const first = start ? new Date(`${start}T00:00:00`) : new Date();
  const [view, setView] = useState({ y: first.getFullYear(), m: first.getMonth() });
  const today = todayIso();
  const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7;
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => isoOf(view.y, view.m, i + 1))];
  const shift = (n: number) => setView(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });

  const pick = (iso: string) => {
    if (!start || end || iso < start) onChange(iso, '');
    else onChange(start, iso);
  };

  return (
    <div data-qa="date-range">
      <div className="grid grid-cols-2 gap-2">
        {([['Starts', start, !start || !!end, START_ICON], ['Ends', end, !!start && !end, END_ICON]] as const).map(([name, iso, next, Icon]) => (
          <div key={name} className={cn('rounded-xl border px-3 py-2 transition', next ? 'border-brand-500 bg-white ring-4 ring-brand-500/15 dark:bg-slate-900' : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800')}>
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400"><Icon size={11} className={iso ? 'text-brand-600 dark:text-brand-400' : ''} aria-hidden />{name}</div>
            <div className={cn('truncate text-sm font-semibold', iso ? 'text-slate-900 dark:text-white' : 'text-slate-400')}>{iso ? label(iso) : next ? 'Tap a day' : '-'}</div>
          </div>
        ))}
      </div>

      <div className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" onClick={() => shift(-1)} aria-label="Previous month" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><ChevronLeft size={18} /></button>
          <div className="text-sm font-bold text-slate-900 dark:text-white" aria-live="polite">
            {new Date(view.y, view.m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          </div>
          <button type="button" onClick={() => shift(1)} aria-label="Next month" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><ChevronRight size={18} /></button>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-slate-400">
          {WEEKDAYS.map((w) => <div key={w} className="pb-1">{w}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-y-1">
          {cells.map((iso, i) => {
            if (!iso) return <div key={`b${i}`} />;
            const isStart = iso === start, isEnd = iso === end, edge = isStart || isEnd;
            const inRange = !!start && !!end && iso > start && iso < end;
            const band = !!end && start !== end && (inRange || isStart || isEnd);
            return (
              // The band runs between the two ends; each end gets a filled circle.
              <div key={iso} className={cn('flex justify-center', band && 'bg-brand-100 dark:bg-brand-500/20', band && isStart && 'rounded-l-full', band && isEnd && 'rounded-r-full')}>
                <button type="button" onClick={() => pick(iso)} aria-pressed={edge} aria-label={label(iso)}
                  className={cn('relative grid h-10 w-10 place-items-center rounded-full text-sm font-semibold transition',
                    edge ? 'bg-brand-600 text-white shadow-sm' : inRange ? 'text-brand-800 dark:text-brand-200' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800',
                    iso === today && !edge && 'ring-1 ring-inset ring-brand-400')}>
                  {Number(iso.slice(8))}
                  {isStart && <Badge Icon={START_ICON} side={isEnd ? 'left' : 'right'} />}
                  {isEnd && <Badge Icon={END_ICON} side="right" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
