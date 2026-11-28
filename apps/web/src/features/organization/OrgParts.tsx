import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, LayoutGrid, type LucideIcon } from 'lucide-react';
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

export interface OrgSportOption { id: string; name: string; icon?: string | null; count: number }

/**
 * The org workspace's sport filter: a card of icon tiles (count on the icon, name
 * below, an underline when picked). Several can be picked; "All" clears them.
 */
export function OrgSportFilter({ sports, value, onChange, label = 'Filter by sport', minItems = 2 }: {
  sports: OrgSportOption[]; value: string[]; onChange: (ids: string[]) => void; label?: string; minItems?: number;
}) {
  if (sports.length < minItems) return null;
  const total = sports.reduce((n, s) => n + s.count, 0);
  const tile = (id: string, name: string, icon: ReactNode, count: number) => {
    const on = id ? value.includes(id) : value.length === 0;
    const toggle = () => onChange(!id ? [] : on ? value.filter((v) => v !== id) : [...value, id]);
    return (
      <button key={id || 'all'} type="button" aria-pressed={on} onClick={toggle} title={name}
        className={cn('group relative flex w-[4.75rem] shrink-0 flex-col items-center gap-1.5 rounded-xl px-1 pb-2.5 pt-2 transition hover:bg-slate-50 dark:hover:bg-slate-800/50', on && 'dark:bg-white/[0.06]')}>
        <span className={cn('relative grid h-10 w-10 place-items-center rounded-full text-lg transition',
          on ? 'bg-brand-900 text-white shadow-md shadow-brand-900/20 dark:bg-white dark:text-brand-900 dark:shadow-white/10' : 'bg-slate-100 group-hover:bg-white group-hover:ring-1 group-hover:ring-slate-200 dark:bg-slate-800')} aria-hidden>
          {icon}
          <span className={cn('absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-black tabular-nums ring-2 ring-white dark:ring-slate-900',
            on ? 'bg-amber-400 text-amber-950' : 'bg-white text-slate-600 shadow-sm dark:bg-slate-700 dark:text-slate-200')}>{count}</span>
        </span>
        <span className={cn('w-full truncate text-center text-[11px]', on ? 'font-black text-brand-800 dark:text-white' : 'font-semibold text-slate-500 dark:text-slate-400')}>{name}</span>
        <span className={cn('absolute inset-x-4 bottom-0 h-[3px] rounded-full transition', on ? 'bg-brand-600 dark:bg-white' : 'bg-transparent')} aria-hidden />
      </button>
    );
  };
  return (
    <nav aria-label={label} className={cn(ORG_CARD, 'flex gap-0.5 overflow-x-auto p-1.5 [scrollbar-width:thin]')}>
      {tile('', 'All', <LayoutGrid size={17} />, total)}
      <span className="mx-1 my-3 w-px shrink-0 bg-slate-200 dark:bg-slate-700" aria-hidden />
      {sports.map((s) => tile(s.id, s.name, s.icon || '🏅', s.count))}
    </nav>
  );
}

/** Hero summary box tints: each figure reads apart at a glance on the org-colour band. */
export const ORG_HERO_TONE = {
  glass: { box: 'bg-white/10 ring-white/15', icon: 'bg-white/15 text-white', value: 'text-white' },
  green: { box: 'bg-emerald-400/15 ring-emerald-300/30', icon: 'bg-emerald-400/25 text-emerald-200', value: 'text-emerald-100' },
  amber: { box: 'bg-amber-400/15 ring-amber-300/35', icon: 'bg-amber-400/25 text-amber-200', value: 'text-amber-200' },
  sky: { box: 'bg-sky-400/15 ring-sky-300/30', icon: 'bg-sky-400/25 text-sky-200', value: 'text-sky-100' },
  bronze: { box: 'bg-orange-400/15 ring-orange-300/30', icon: 'bg-orange-400/25 text-orange-200', value: 'text-orange-100' },
} as const;

/** One figure in an org hero's summary grid (display only). `value` null shows a loading bar. */
export function OrgHeroStat({ icon: Icon, tone, value, label, action }: {
  icon: LucideIcon; tone: keyof typeof ORG_HERO_TONE; value: ReactNode | null; label: string; action?: ReactNode;
}) {
  const t = ORG_HERO_TONE[tone];
  return (
    <div className={cn('min-w-0 rounded-2xl p-2.5 ring-1 backdrop-blur-sm sm:p-3', t.box)}>
      <div className="flex items-center justify-between gap-2">
        {value === null
          ? <span className="block h-7 w-10 animate-pulse rounded-md bg-white/15" />
          : <span className={cn('text-xl font-black leading-none tabular-nums sm:text-2xl', t.value)}>{value}</span>}
        <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg sm:h-8 sm:w-8 sm:rounded-xl', t.icon)} aria-hidden><Icon size={14} /></span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 sm:mt-1.5">
        <span className="min-w-0 truncate text-[11px] font-semibold text-white/75">{label}</span>
        {action}
      </div>
    </div>
  );
}

/**
 * A hero filter pill: reads as a button (icon, label, count chip) so it isn't
 * mistaken for the display-only OrgHeroStat. Picked fills white.
 */
export function OrgHeroFilter({ icon: Icon, tone, value, label, short, active, onClick }: {
  icon: LucideIcon; tone: keyof typeof ORG_HERO_TONE; value: number | null; label: string; short?: string; active: boolean; onClick: () => void;
}) {
  const t = ORG_HERO_TONE[tone];
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={cn('flex min-w-0 items-center gap-2 rounded-full py-1 pl-1 pr-1.5 text-left ring-1 transition',
        active ? 'bg-white text-brand-900 shadow-md shadow-black/20 ring-white' : 'bg-white/[0.06] text-white ring-white/15 hover:bg-white/15 hover:ring-white/30')}>
      <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full', active ? 'bg-brand-600 text-white' : t.icon)} aria-hidden><Icon size={13} /></span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-bold">
        {short ? <><span className="sm:hidden">{short}</span><span className="max-sm:hidden">{label}</span></> : label}
      </span>
      {value === null
        ? <span className="h-5 w-6 shrink-0 animate-pulse rounded-full bg-white/15" />
        : <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black tabular-nums',
            active ? 'bg-brand-100 text-brand-800' : tone === 'glass' ? 'bg-white/15' : cn(t.icon))}>{value}</span>}
    </button>
  );
}

/** The org workspace's page hero: org-colour band, title block, extra controls, summary grid. */
export function OrgHero({ icon: Icon, eyebrow, title, subtitle, children, stats }: {
  icon: LucideIcon; eyebrow: string; title: ReactNode; subtitle?: ReactNode; children?: ReactNode; stats?: ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-3xl bg-brand-900 text-white shadow-lg shadow-brand-900/20">
      <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
      <div className="absolute -left-16 -bottom-28 h-72 w-72 rounded-full bg-brand-500/30 blur-3xl" aria-hidden />
      <Icon className="absolute -right-10 -top-6 h-40 w-40 text-white/[0.05] lg:-right-8 lg:top-1/2 lg:h-60 lg:w-60 lg:-translate-y-1/2" strokeWidth={1} aria-hidden />
      <div className={cn('relative grid gap-4 p-5 sm:gap-5 sm:p-6', !!stats && 'lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center')}>
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/20 backdrop-blur-sm sm:hidden" aria-hidden><Icon size={20} /></span>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-brand-200 sm:text-[11px]">{eyebrow}</div>
              <h1 className="text-2xl font-black tracking-tight sm:mt-1 sm:text-3xl">{title}</h1>
              {subtitle && <p className="mt-0.5 text-[13px] text-brand-100/85 max-sm:line-clamp-1 sm:text-sm">{subtitle}</p>}
            </div>
          </div>
          {children}
        </div>
        {!!stats && <div className="grid grid-cols-2 gap-2 sm:gap-2.5">{stats}</div>}
      </div>
    </section>
  );
}

/** Hero action buttons: solid white for the main one, glass for the rest. */
export const ORG_HERO_PRIMARY = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 py-2 text-[13px] font-bold text-brand-800 shadow-lg shadow-black/20 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50';
export const ORG_HERO_GHOST = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white/10 px-3.5 py-2 text-[13px] font-semibold text-white ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50';
