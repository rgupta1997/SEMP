import { useState } from 'react';
import {
  Award, Building2, CalendarDays, History, ScrollText, ShieldAlert, Swords, Users, type LucideIcon,
} from 'lucide-react';
import { useApi } from '../../../lib/hooks';
import { EmptyState, SearchInput, cn } from '../../../components/ui';
import { ORG_CARD, OrgCardHead } from '../../../features/organization/OrgParts';

// Admin > Audit Logs (PG-28j).
//
// Reverse-chronological, grouped by day. Nothing here is editable and nothing is
// deletable - the table is append-only, enforced by a database trigger that refuses
// UPDATE and DELETE even for the table owner. A log somebody can quietly edit is
// not a log, so the screen offers no affordance that suggests otherwise.

interface Entry {
  id: string; at: string; action: string;
  actor_label: string | null; target_label: string | null;
  summary: string | null;
}

const dayOf = (iso: string) => {
  const d = new Date(iso), now = new Date();
  const yday = new Date(now); yday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === yday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

/** Action families, matched by prefix on the action code. Order matters: first match wins. */
type Family = 'people' | 'results' | 'events' | 'certificates' | 'organisation';
const FAMILY: Record<Family, { label: string; Icon: LucideIcon; tile: string; tag: string; prefixes: string[] }> = {
  people: {
    label: 'People', Icon: Users, prefixes: ['org.member', 'org.person', 'org.unit', 'role.', 'permission.', 'team.', 'claim.', 'registration.', 'user.'],
    tile: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300',
    tag: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30',
  },
  results: {
    label: 'Results', Icon: Swords, prefixes: ['fixture.', 'standings.'],
    tile: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
    tag: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30',
  },
  events: {
    label: 'Events', Icon: CalendarDays, prefixes: ['championship.'],
    tile: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
    tag: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-500/30',
  },
  certificates: {
    label: 'Certificates', Icon: Award, prefixes: ['certificate.', 'award_type.'],
    tile: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300',
    tag: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
  },
  organisation: {
    label: 'Organisation', Icon: Building2, prefixes: [],
    tile: 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-200',
    tag: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30',
  },
};
const FAMILY_ORDER: Family[] = ['people', 'results', 'events', 'certificates', 'organisation'];
const ALL = 'all';
/** Removals and reversals get a rose tile so they stand out in a scan of the day. */
const DESTRUCTIVE = /(deleted|revoked|rejected|archived|unlocked|retracted|removed|cleared|unverified)/;
const DESTRUCTIVE_TILE = 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300';

const familyOf = (action: string): Family =>
  FAMILY_ORDER.find((f) => FAMILY[f].prefixes.some((p) => action.startsWith(p))) ?? 'organisation';
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });

export function AuditLogPanel({ orgId }: { orgId: string }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Family | typeof ALL>(ALL);
  const { data, isLoading } = useApi<{ rows: Entry[]; total: number }>(
    `/organizations/${orgId}/audit${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`,
  );

  const rows = (data?.rows ?? []).map((e) => ({ e, f: familyOf(e.action) }));
  const count = (key: Family | typeof ALL) => (key === ALL ? rows.length : rows.filter((r) => r.f === key).length);
  const shown = rows.filter((r) => filter === ALL || r.f === filter);

  // Group into days as we go, so the order the server chose is preserved.
  const days: Array<{ day: string; items: typeof shown }> = [];
  for (const r of shown) {
    const day = dayOf(r.e.at);
    if (days[days.length - 1]?.day !== day) days.push({ day, items: [] });
    days[days.length - 1].items.push(r);
  }

  const chips: Array<{ key: Family | typeof ALL; label: string }> = [
    { key: ALL, label: 'All' },
    ...FAMILY_ORDER.filter((f) => count(f) > 0).map((f) => ({ key: f, label: FAMILY[f].label })),
  ];

  return (
    <section className={ORG_CARD}>
      <OrgCardHead icon={ScrollText} title="Audit trail"
        sub={isLoading ? 'Append-only' : `Append-only. ${data?.total ?? 0} entries recorded.`} />

      <div className="space-y-2.5 border-b border-slate-100 px-4 py-3 sm:px-5 dark:border-slate-800">
        <SearchInput value={q} onChange={setQ} placeholder="Search who or what…" pill className="w-full sm:max-w-xs" />
        {!isLoading && rows.length > 0 && (
          <div className="-mx-4 -my-1 flex gap-2 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] sm:-mx-5 sm:px-5" role="group" aria-label="Show">
            {chips.map((x) => {
              const on = filter === x.key;
              const Icon = (FAMILY as Record<string, { Icon: LucideIcon }>)[x.key]?.Icon ?? History;
              return (
                <button key={x.key} type="button" aria-pressed={on} onClick={() => setFilter(x.key)}
                  className={cn('inline-flex shrink-0 items-center gap-2 rounded-full py-2 pl-3 pr-2 text-[13px] font-bold shadow-sm ring-1 transition',
                    on ? 'bg-brand-600 text-white ring-brand-600 dark:bg-white dark:text-brand-900 dark:ring-white' : 'bg-white text-slate-600 ring-slate-200 hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>
                  <Icon size={14} aria-hidden />{x.label}<span className={cn('min-w-6 rounded-full px-1.5 py-0.5 text-center text-[11px] font-black tabular-nums', on ? 'bg-white/20 dark:bg-brand-100' : 'bg-slate-100 dark:bg-slate-800')}>{count(x.key)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {isLoading ? <FeedSkeleton /> : rows.length === 0 ? (
        <EmptyState bare icon={<History size={26} />} title="Nothing recorded yet"
          description="Locks, exports, role changes and member updates all leave an entry here." />
      ) : shown.length === 0 ? (
        <EmptyState bare compact title="Nothing in this filter" description="Pick another filter to see the rest of the trail." />
      ) : (
        <div className="max-h-[36rem] overflow-y-auto">
          {days.map((g) => (
            <div key={g.day}>
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-white/95 px-4 pb-1 pt-3 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 backdrop-blur sm:px-5 dark:bg-slate-900/95">
                <span>{g.day}</span><span className="tabular-nums">{g.items.length}</span>
              </div>
              <ul className="px-2 pb-1 sm:px-3">
                {g.items.map(({ e, f }) => {
                  const look = FAMILY[f];
                  const danger = DESTRUCTIVE.test(e.action);
                  const Icon = danger ? ShieldAlert : look.Icon;
                  return (
                    <li key={e.id} title={e.action} className="flex items-start gap-3 rounded-xl px-2 py-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <span className={cn('mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl sm:h-9 sm:w-9', danger ? DESTRUCTIVE_TILE : look.tile)} aria-hidden><Icon size={15} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-slate-900 line-clamp-2 dark:text-slate-100">
                          {e.summary ?? `${e.actor_label ?? 'Someone'} made a change`}
                        </p>
                        <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {e.actor_label && <span className="max-w-full truncate">by <b className="font-semibold text-slate-600 dark:text-slate-300">{e.actor_label.replace(/\s*\(.*\)\s*$/, '')}</b></span>}
                          {e.target_label && <span className="max-w-full truncate">on {e.target_label}</span>}
                          <span className="shrink-0 tabular-nums text-slate-400">· {timeOf(e.at)}</span>
                        </p>
                      </div>
                      <span className={cn('mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ring-1 max-sm:hidden', look.tag)}>{look.label}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {(data?.total ?? 0) > rows.length && (
            <p className="border-t border-slate-100 px-4 py-2.5 text-center text-[11px] text-slate-400 sm:px-5 dark:border-slate-800">
              Showing the latest {rows.length} of {data?.total} entries. Search to find older ones.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function FeedSkeleton() {
  const bar = 'block animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="px-4 py-3 sm:px-5" aria-label="Loading audit trail">
      <span className={cn(bar, 'mb-2 h-2.5 w-16')} />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-start gap-3 py-2.5">
          <span className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
          <span className="flex-1 space-y-2">
            <span className={cn(bar, 'h-3.5 w-3/4')} />
            <span className={cn(bar, 'h-2.5 w-1/2')} />
            <span className={cn(bar, 'h-3 w-24')} />
          </span>
          <span className="h-5 w-16 shrink-0 animate-pulse rounded-full bg-slate-100 max-sm:hidden dark:bg-slate-800" />
        </div>
      ))}
    </div>
  );
}
