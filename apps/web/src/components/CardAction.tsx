import type { ReactNode } from 'react';
import { cn } from './ui';

/**
 * A square, thumb-sized action carrying a glyph instead of a word.
 *
 * The phone row had three text buttons - Lock, Unlock, "Record →" - spending most of
 * a 390px line on labels for actions whose glyphs are unambiguous, on a row that did
 * not fit anyway. 40px is above the touch floor, and `label` becomes both the
 * accessible name and the tooltip, so the meaning is available to anybody reading
 * with a screen reader or hovering on a tablet.
 */
export function CardAction({
  label, short, children, onClick, disabled, busy, tone, expressive,
}: {
  /** The accessible name and the tooltip. Always present. */
  label: string;
  /** The word shown beside the glyph where there is room. */
  short?: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'primary' | 'warn';
  /**
   * Show the word from sm up.
   *
   * A phone has room for a glyph and nothing else, so there it stays square. A
   * tablet and a desktop have the width, and a glyph plus its word is simply
   * clearer than a glyph alone - there is no reason to make a mouse user hover to
   * find out what a button does when the label fits.
   */
  expressive?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cn(
        // 36px square by default: these sit in a row of three at the top of a card
        // that is itself a tap target for the common action, so the surrounding
        // surface carries the reach.
        'inline-grid h-9 shrink-0 place-items-center rounded-lg transition-colors active:scale-95 disabled:opacity-40',
        expressive && short
          ? 'w-9 sm:flex sm:w-auto sm:items-center sm:gap-1.5 sm:px-3 sm:text-[13px] sm:font-semibold'
          : 'w-9',
        tone === 'primary'
          ? 'bg-brand-600 text-white hover:bg-brand-700'
          : tone === 'warn'
            ? 'border border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-500/40 dark:text-amber-300 dark:hover:bg-amber-500/10'
            : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
        busy && 'animate-pulse',
      )}
    >
      {children}
      {expressive && short && <span className="hidden sm:inline">{short}</span>}
    </button>
  );
}
