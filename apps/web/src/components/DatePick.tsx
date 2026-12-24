// The app's date and time pickers, drawn like PickList so a form's controls match.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from './ui';
import { PICK_POPOVER, PICK_TRIGGER, PICK_TRIGGER_IDLE, PICK_TRIGGER_OPEN, PickList } from './PickList';

// ---- Date picker ----

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const POP_W = 288;
const POP_H = 340;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const shown = (s: string) => parse(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** A YYYY-MM-DD date field with a month calendar; arrow keys move by day and week, Enter picks. */
export function DatePick({ value, onChange, ariaLabel, placeholder = 'Pick a date', className }: {
  value: string; onChange: (d: string) => void; ariaLabel: string; placeholder?: string; className?: string;
}) {
  const today = iso(new Date());
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value || today);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_W - 8));
    const up = window.innerHeight - r.bottom < POP_H && r.top > window.innerHeight - r.bottom;
    setPos(up ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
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
    setCursor(value || today);
    requestAnimationFrame(() => grid.current?.focus());
    const onDown = (e: PointerEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => { setOpen(false); btn.current?.focus(); };
  const pick = (d: string) => { onChange(d); close(); };
  const first = parse(cursor); first.setDate(1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => {
    const d = new Date(first); d.setDate(i - lead + 1); return iso(d);
  });
  const month = first.getMonth();
  const shiftMonth = (n: number) => { const d = parse(cursor); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); setCursor(iso(d)); };
  const onKey = (e: React.KeyboardEvent) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in step) { e.preventDefault(); setCursor((c) => addDays(c, step[e.key])); }
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); shiftMonth(e.key === 'PageUp' ? -1 : 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(cursor); }
    // Stop here: Escape closes the calendar, not the dialog it was opened from.
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const navBtn = 'grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100';

  return (
    <>
      <button ref={btn} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen((o) => !o)}
        className={cn(PICK_TRIGGER, open ? PICK_TRIGGER_OPEN : PICK_TRIGGER_IDLE, className)}>
        <CalendarDays size={15} className="shrink-0 text-slate-400" aria-hidden />
        <span className={cn('min-w-0 flex-1 truncate', value ? 'font-medium text-slate-800 dark:text-slate-100' : 'text-slate-400')}>{value ? shown(value) : placeholder}</span>
      </button>
      {open && pos && createPortal(
        <div ref={pop} role="dialog" aria-label={ariaLabel} className={cn(PICK_POPOVER, 'p-3')} style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: POP_W }}>
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className={navBtn} onClick={() => shiftMonth(-1)} aria-label="Previous month"><ChevronLeft size={16} /></button>
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100" aria-live="polite">{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</span>
            <button type="button" className={navBtn} onClick={() => shiftMonth(1)} aria-label="Next month"><ChevronRight size={16} /></button>
          </div>
          <div className="grid grid-cols-7 text-center text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
            {WEEKDAYS.map((w) => <span key={w} className="py-1">{w}</span>)}
          </div>
          <div ref={grid} tabIndex={0} role="grid" aria-label="Days" onKeyDown={onKey} className="grid grid-cols-7 gap-0.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-brand-400/40">
            {cells.map((d) => {
              const inMonth = parse(d).getMonth() === month;
              const sel = d === value;
              return (
                <button key={d} type="button" tabIndex={-1} onClick={() => pick(d)} aria-label={shown(d)} aria-selected={sel} data-date={d}
                  className={cn('grid h-9 place-items-center rounded-lg text-[13px] tabular-nums transition',
                    sel ? 'bg-brand-600 font-semibold text-white dark:bg-brand-500'
                      : d === cursor ? 'bg-slate-100 font-semibold text-slate-900 dark:bg-slate-800 dark:text-white'
                        : inMonth ? 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800' : 'text-slate-300 hover:bg-slate-50 dark:text-slate-600 dark:hover:bg-slate-800/50',
                    d === today && !sel && 'ring-1 ring-inset ring-brand-400')}>
                  {parse(d).getDate()}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-xs dark:border-slate-800">
            <button type="button" className="rounded px-1.5 py-1 font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => pick(today)}>Today</button>
            {value && <button type="button" className="rounded px-1.5 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { onChange(''); close(); }}>Clear</button>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ---- Time picker ----

const pad = (n: number) => String(n).padStart(2, '0');
/** Every 15 minutes of the day, shown "5:30 PM", stored "17:30". */
const timeLabel = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
};
const TIME_OPTIONS = Array.from({ length: 96 }, (_, i) => {
  const v = `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`;
  return { value: v, label: timeLabel(v) };
});

/** An HH:mm time in 15-minute steps; a time already set off the grid stays selectable. */
export function TimePick({ value, onChange, ariaLabel, placeholder = 'Time', className, disabled }: {
  value: string; onChange: (t: string) => void; ariaLabel: string; placeholder?: string; className?: string; disabled?: boolean;
}) {
  const options = value && !TIME_OPTIONS.some((o) => o.value === value)
    ? [...TIME_OPTIONS, { value, label: timeLabel(value) }].sort((a, b) => a.value.localeCompare(b.value))
    : TIME_OPTIONS;
  return <PickList value={value} onChange={onChange} options={options} ariaLabel={ariaLabel} placeholder={placeholder} searchPlaceholder="Find a time" className={className} disabled={disabled} />;
}

// ---- Date and time ----

/**
 * A local "YYYY-MM-DDTHH:mm" value (what a datetime-local input gives), as a date picker
 * and a time picker side by side. Picking a date with no time yet starts at 09:00;
 * clearing the date clears both.
 */
export function DateTimePick({ value, onChange, className, pickClassName, defaultTime = '09:00' }: {
  value: string; onChange: (v: string) => void; className?: string; pickClassName?: string; defaultTime?: string;
}) {
  const [date, time] = value ? value.split('T') : ['', ''];
  const hhmm = (time ?? '').slice(0, 5);
  return (
    <div className={cn('flex min-w-0 gap-2', className)}>
      <div className="min-w-0 flex-[3]">
        <DatePick value={date} ariaLabel="Date" className={pickClassName} onChange={(d) => onChange(d ? `${d}T${hhmm || defaultTime}` : '')} />
      </div>
      <div className="min-w-0 flex-[2]">
        <TimePick value={date ? hhmm : ''} ariaLabel="Time" disabled={!date} className={pickClassName} onChange={(t) => date && onChange(`${date}T${t}`)} />
      </div>
    </div>
  );
}
