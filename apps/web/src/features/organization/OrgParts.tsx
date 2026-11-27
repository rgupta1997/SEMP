import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { cn } from '../../components/ui';

// Organisation workspace look. It wears the institution's own colour (the brand-*
// ramp follows the tenant theme), with gold kept for honours.

export const ORG_CARD = 'overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900';
export const ORG_ICON_TILE = 'grid shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200';
export const ORG_LINK = 'inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-brand-700 transition hover:text-brand-900 dark:text-brand-300 dark:hover:text-brand-100';
/** Thin diagonal pinstripes: the org hero's texture, distinct from the event workspace's sport line art. */
export const ORG_PINSTRIPE = { backgroundImage: 'repeating-linear-gradient(135deg, rgba(255,255,255,.05) 0 2px, transparent 2px 14px)' };

/** Card header: icon tile, title, one-line sub, optional link on the right. */
export function OrgCardHead({ icon: Icon, title, sub, to, action }: {
  icon: LucideIcon; title: string; sub?: ReactNode; to?: string; action?: string;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
      <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><Icon size={17} /></span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[15px] font-black text-slate-900 dark:text-slate-100">{title}</h2>
        {sub && <p className="truncate text-xs text-slate-500 dark:text-slate-400">{sub}</p>}
      </div>
      {to && action && <Link to={to} className={ORG_LINK}>{action}<ChevronRight size={14} aria-hidden /></Link>}
    </div>
  );
}

/** Crest: the org's logo, else its initials on a shield-cornered tile. */
export function OrgCrest({ name, logo, className }: { name: string; logo?: string | null; className?: string }) {
  const letters = name.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '-';
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-2xl rounded-b-[1.4rem] bg-white/10 font-black tracking-tight text-white ring-1 ring-white/25 backdrop-blur-sm', className)} aria-hidden>
      {logo ? <img src={logo} alt="" className="h-full w-full bg-white object-contain p-1.5" /> : letters}
    </span>
  );
}
