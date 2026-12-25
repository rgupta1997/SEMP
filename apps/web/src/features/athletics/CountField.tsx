// A small number with - and + either side, in the app's pill style.
import { Minus, Plus } from 'lucide-react';
import { cn, PILL_FIELD } from '../../components/ui';

export function CountField({ label, value, min = 0, max = 999, step = 1, onChange, hideLabel }: {
  label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; hideLabel?: boolean;
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));
  const btn = 'grid h-full w-9 place-items-center text-slate-500 transition hover:text-brand-600 disabled:opacity-30 dark:text-slate-400';
  return (
    <div>
      {!hideLabel && <span className="mb-1 block text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</span>}
      <div className={cn(PILL_FIELD, 'inline-flex items-center overflow-hidden')}>
        <button type="button" className={btn} aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => onChange(clamp(value - step))}><Minus size={14} /></button>
        <input aria-label={label} inputMode={step < 1 ? 'decimal' : 'numeric'} className="h-full w-10 bg-transparent text-center font-mono text-sm font-bold focus:outline-none"
          value={value} onChange={(e) => onChange(clamp(step < 1 ? Number(e.target.value) : Math.floor(Number(e.target.value.replace(/\D/g, '')))))} />
        <button type="button" className={btn} aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(clamp(value + step))}><Plus size={14} /></button>
      </div>
    </div>
  );
}
