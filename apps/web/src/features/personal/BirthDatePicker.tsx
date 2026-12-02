import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { PROFILE_AGE_MAX, PROFILE_AGE_MIN, ageFrom, isProfileDob } from '@semp/shared';
import { cn } from '../../components/ui';

// Date of birth in three taps - year, month, day - instead of paging a calendar back 20 years.
// Value is YYYY-MM-DD or ''. Placement and outside-click follow PickList.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const YEARS_PER_PAGE = 20;
/** Year the picker opens on when nothing is chosen yet. */
const DEFAULT_AGE = 20;
const POP_WIDTH = 264;

type Step = 'year' | 'month' | 'day';
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const pretty = (v: string) => { const [y, m, d] = v.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

export function BirthDatePicker({ value, onChange, ariaLabel = 'Date of birth' }: {
  value: string; onChange: (v: string) => void; ariaLabel?: string;
}) {
  const now = new Date();
  const maxYear = now.getFullYear() - PROFILE_AGE_MIN;
  const minYear = now.getFullYear() - PROFILE_AGE_MAX;
  const [vy, vm] = value ? value.split('-').map(Number) : [];

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('year');
  const [year, setYear] = useState<number>(vy ?? now.getFullYear() - DEFAULT_AGE);
  const [month, setMonth] = useState<number>(vm ? vm - 1 : 0);
  const [pageEnd, setPageEnd] = useState(maxYear);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_WIDTH - 8));
    setPos(below < 380 && r.top > below ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!pop.current?.contains(n) && !btn.current?.contains(n)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // Opening starts where the answer is: on the day grid if set, else on the years.
  const openPicker = () => {
    const y = vy ?? now.getFullYear() - DEFAULT_AGE;
    setYear(y); setMonth(vm ? vm - 1 : 0);
    setPageEnd(Math.min(maxYear, y + Math.floor(YEARS_PER_PAGE / 2)));
    setStep(value ? 'day' : 'year');
    setOpen(true);
  };

  const years = Array.from({ length: YEARS_PER_PAGE }, (_, i) => pageEnd - YEARS_PER_PAGE + 1 + i).filter((y) => y >= minYear);
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // Monday first
  const days = daysIn(year, month);
  const preview = value ? pretty(value) : `${MONTHS[month]} ${year}`;

  const stepChip = (s: Step, label: string) => (
    <button type="button" onClick={() => setStep(s)} aria-pressed={step === s}
      className={cn('rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider transition',
        step === s ? 'bg-[var(--accent)] text-slate-950' : 'text-white/60 hover:text-white')}>{label}</button>
  );
  const cell = (on: boolean, disabled = false) => cn('grid place-items-center rounded-lg text-[13px] font-bold tabular-nums transition',
    on ? 'bg-[var(--accent)] text-slate-950 shadow-sm'
      : disabled ? 'cursor-not-allowed text-slate-300 dark:text-slate-600'
        : 'text-slate-700 hover:bg-[var(--accent)]/15 dark:text-slate-200');

  return (
    <>
      <button ref={btn} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={() => (open ? setOpen(false) : openPicker())}
        data-qa="profile-dob"
        className={cn('flex h-10 w-full min-w-0 items-center gap-2 rounded-xl border bg-white px-3 text-left text-sm transition dark:bg-slate-900',
          open ? 'border-[var(--accent-deep)] ring-[3px] ring-[var(--accent)]/25' : 'border-slate-200 hover:border-slate-300 dark:border-slate-700')}>
        <CalendarDays size={15} className="shrink-0 text-[var(--accent-deep)] dark:text-[var(--accent)]" aria-hidden />
        <span className={cn('min-w-0 flex-1 truncate', value ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-400')}>{value ? pretty(value) : 'Pick a date'}</span>
      </button>

      {open && pos && createPortal(
        <div ref={pop} role="dialog" aria-label={ariaLabel}
          className="animate-dropdown fixed z-popover overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: POP_WIDTH }}>
          {/* Navy head: the date so far, the age it gives, and the three steps. */}
          <div className="bg-[#0a1630] px-3.5 pb-2.5 pt-3 text-white">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">Date of birth</div>
            <div className="mt-0.5 flex items-baseline justify-between gap-2">
              <span className="text-base font-black">{preview}</span>
              {value && isProfileDob(value) && <span className="text-xs font-bold text-[var(--accent)]">Age {ageFrom(value)}</span>}
            </div>
            <div className="mt-2 flex gap-1">{stepChip('year', 'Year')}{stepChip('month', 'Month')}{stepChip('day', 'Day')}</div>
          </div>

          <div className="p-2.5">
            {step === 'year' && (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <button type="button" aria-label="Earlier years" disabled={years[0] <= minYear} onClick={() => setPageEnd((p) => p - YEARS_PER_PAGE)}
                    className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"><ChevronLeft size={16} /></button>
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{years[0]} - {years[years.length - 1]}</span>
                  <button type="button" aria-label="Later years" disabled={pageEnd >= maxYear} onClick={() => setPageEnd((p) => Math.min(maxYear, p + YEARS_PER_PAGE))}
                    className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"><ChevronRight size={16} /></button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {years.map((y) => (
                    <button key={y} type="button" onClick={() => { setYear(y); setStep('month'); }} className={cn(cell(y === year), 'h-8')}>{y}</button>
                  ))}
                </div>
              </>
            )}

            {step === 'month' && (
              <div className="grid grid-cols-3 gap-1.5">
                {MONTHS.map((m, i) => (
                  <button key={m} type="button" onClick={() => { setMonth(i); setStep('day'); }} className={cn(cell(i === month), 'h-9')}>{m}</button>
                ))}
              </div>
            )}

            {step === 'day' && (
              <>
                <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {WEEKDAYS.map((w) => <span key={w} className="py-1">{w}</span>)}
                </div>
                <div className="grid grid-cols-7 gap-0.5">
                  {Array.from({ length: firstWeekday }, (_, i) => <span key={`b${i}`} />)}
                  {Array.from({ length: days }, (_, i) => {
                    const v = iso(year, month, i + 1);
                    const ok = isProfileDob(v);
                    return (
                      <button key={v} type="button" disabled={!ok} onClick={() => { onChange(v); setOpen(false); btn.current?.focus(); }}
                        className={cn(cell(v === value, !ok), 'h-8')}>{i + 1}</button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 px-2.5 py-1.5 dark:border-slate-800">
            <button type="button" onClick={() => { onChange(''); setOpen(false); }} className="rounded-full px-3 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">Clear</button>
            <span className="text-[11px] text-slate-400">Ages {PROFILE_AGE_MIN} to {PROFILE_AGE_MAX}</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
