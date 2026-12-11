import type { ReactNode } from 'react';
import { MODAL_BTN_GHOST, MODAL_BTN_PRIMARY, cn } from '../../components/ui';

// Shared pieces for org workspace modals, so every dialog reads the same way:
// a tinted preview card on top, uppercase field labels, pill inputs, radio choice
// cards for one-of-a-few picks, and a pill footer. Used by event workspace modals too.

export const MODAL_LABEL = 'mb-1 block text-[10px] font-black uppercase tracking-[0.12em] text-slate-400';
/** Pill text inputs to sit beside PickList pills. */
export const MODAL_FIELD = '!h-10 !rounded-full !px-4';
export const MODAL_HINT = 'mt-1.5 px-1 text-[12px] text-slate-500 dark:text-slate-400';

// Footer and body buttons live in components/ui (confirmDialog uses them too); re-exported here.
export { MODAL_BTN_GHOST, MODAL_BTN_PRIMARY, MODAL_BTN_DANGER, MODAL_BTN_DELETE, MODAL_BTN_CHIP, MODAL_BTN_ICON, MODAL_TEXTAREA } from '../../components/ui';

/** The "what you are editing" card at the top of a modal. */
// `lightBadge`: a white tile, for a badge that is already coloured (e.g. the brand mark).
export function ModalPreview({ badge, title, sub, lightBadge }: { badge: ReactNode; title: ReactNode; sub?: ReactNode; lightBadge?: boolean }) {
  return (
    <div className="mb-4 flex items-center gap-3 rounded-2xl bg-gradient-to-br from-brand-50 to-white p-3 ring-1 ring-brand-100 dark:from-brand-500/10 dark:to-slate-900 dark:ring-brand-500/20">
      <span className={cn('grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl text-[11px] font-black', lightBadge ? 'bg-white ring-1 ring-slate-200 dark:ring-slate-700' : 'bg-brand-900 text-white')}>{badge}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-black text-slate-900 dark:text-slate-100">{title}</div>
        {sub && <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">{sub}</div>}
      </div>
    </div>
  );
}

/** A titled box grouping related fields inside a modal. */
export function ModalBox({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 p-3.5 dark:border-slate-800">
      <h3 className="mb-3 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
        {icon && <span className="grid h-6 w-6 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300" aria-hidden>{icon}</span>}
        {title}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/** One-of-a-few choice as small radio pills; only the picked option's explanation shows. */
export function ChoiceCards<T extends string>({ value, onChange, options, label, columns }: {
  value: T; onChange: (v: T) => void; label: string; columns?: 2 | 3;
  options: ReadonlyArray<{ value: T; label: string; hint?: string; dot?: string }>;
}) {
  const picked = options.find((o) => o.value === value);
  return (
    <div>
      {/* With columns: an even grid (each pill the same width); without: one wrapping row. */}
      <div className={cn('gap-1.5', columns ? cn('grid grid-cols-1', columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2') : 'flex flex-wrap')} role="radiogroup" aria-label={label}>
        {options.map((o) => {
          const on = value === o.value;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.value)}
              className={cn('inline-flex items-center gap-2 rounded-full py-1.5 pl-2 pr-3 text-left text-[13px] font-semibold ring-1 transition-all duration-200 ease-out active:scale-[0.97]', columns && 'w-full',
                on ? 'bg-brand-50 text-slate-900 ring-brand-400 dark:bg-brand-500/15 dark:text-white' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>
              <span className={cn('grid h-4 w-4 shrink-0 place-items-center rounded-full ring-2 transition-colors duration-200', on ? 'ring-brand-600' : 'ring-slate-300 dark:ring-slate-600')} aria-hidden>
                {/* Always rendered so the dot can grow in and shrink out. */}
                <span className={cn('h-2 w-2 rounded-full bg-brand-600 transition-transform duration-200 ease-out', on ? 'scale-100' : 'scale-0')} />
              </span>
              {o.dot && <span className={cn('h-2 w-2 rounded-full', o.dot)} aria-hidden />}{o.label}
            </button>
          );
        })}
      </div>
      {picked?.hint && <p className="mt-1.5 px-1 text-[12px] text-slate-500 dark:text-slate-400">{picked.hint}</p>}
    </div>
  );
}

/** Cancel + primary action as pills, right-aligned; optional note on the left. */
export function ModalFooter({ onCancel, onConfirm, confirmLabel, disabled, busy, busyLabel = 'Saving...', note, icon }: {
  onCancel: () => void; onConfirm: () => void; confirmLabel: string; disabled?: boolean; busy?: boolean;
  busyLabel?: string; note?: ReactNode; icon?: ReactNode;
}) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{note}</span>
      <button type="button" onClick={onCancel} disabled={busy} className={MODAL_BTN_GHOST}>Cancel</button>
      <button type="button" onClick={onConfirm} disabled={disabled || busy} className={MODAL_BTN_PRIMARY}>
        {icon}{busy ? busyLabel : confirmLabel}
      </button>
    </div>
  );
}
