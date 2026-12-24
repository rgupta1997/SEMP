import type { InputHTMLAttributes } from 'react';
import { addGrowthMonths, growthMonthsBetween, type GrowthMonth } from '@semp/shared';
import { Input, cn } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { monthLabel } from './format';

// Form fields for the growth page, drawn like the app's PickList so every control matches.

/** Text inputs sized and rounded like the PickList trigger, so a form row lines up. */
export const FIELD = '!h-10 !rounded-lg';
const NO_SPIN = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

/** A number box with an optional unit before (₹) or after (%), no spinner arrows, figures right-aligned. */
export function NumberField({ prefix, suffix, invalid, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { prefix?: string; suffix?: string; invalid?: boolean }) {
  return (
    <div className="relative">
      {prefix && <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-sm text-slate-400" aria-hidden>{prefix}</span>}
      <Input type="number" min={0} {...p} aria-invalid={invalid || undefined}
        className={cn(FIELD, NO_SPIN, 'text-right tabular-nums', prefix && 'pl-7', suffix && 'pr-8', invalid && '!border-rose-400 focus:!ring-rose-500/20', className)} />
      {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-slate-400" aria-hidden>{suffix}</span>}
    </div>
  );
}

/** Months from `from` to `to`, newest first, with an optional hint per month. */
export function MonthPick({ value, onChange, from, to, hint, ariaLabel, placeholder = 'Pick a month', className }: {
  value: string; onChange: (m: GrowthMonth) => void; from: GrowthMonth; to: GrowthMonth;
  hint?: (m: GrowthMonth) => string | undefined; ariaLabel: string; placeholder?: string; className?: string;
}) {
  const n = Math.max(0, growthMonthsBetween(from, to));
  const options = Array.from({ length: n + 1 }, (_, i) => addGrowthMonths(to, -i)).map((m) => ({ value: m, label: monthLabel(m), hint: hint?.(m) }));
  return <PickList value={value} onChange={onChange} options={options} ariaLabel={ariaLabel} placeholder={placeholder} searchPlaceholder="Find a month" className={className} />;
}

export { DatePick } from '../../components/DatePick';
