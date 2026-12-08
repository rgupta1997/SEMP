import { CalendarDays, ChevronRight, Trophy } from 'lucide-react';
import { useApi, fmtDateRange } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { useUrlState } from '../../components/primitives';
import { EmptyState, cn } from '../../components/ui';
import { eventStatusLook } from '../../lib/eventStatus';
import { useSportIcon } from '../personal/SportFilter';
import type { DashboardData, EventCardData } from '../../components/participant/types';
import { BackChip } from './event/parts';
import { PlayerDetail } from './event/PlayerDetail';

/** Statistics > Per event: the events you played in; open one for your own report there. */
export function MyEventStats() {
  const userId = useAuth().ctx?.user.id;
  const { data, isLoading } = useApi<DashboardData>('/me/dashboard');
  const [pick, setPick] = useUrlState<string>('event', '');
  const iconOf = useSportIcon();
  const events = data?.championships ?? [];
  const open = events.find((e) => e.id === pick);

  if (isLoading) return <div className="space-y-3" role="status" aria-label="Loading">{[0, 1, 2].map((i) => <span key={i} className="block h-20 animate-pulse rounded-2xl bg-slate-200 dark:bg-slate-800" />)}</div>;
  if (open && userId) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <BackChip label="All events" onClick={() => setPick('')} />
          <span className="min-w-0 truncate text-sm font-bold text-slate-700 dark:text-slate-200">{open.name}</span>
        </div>
        <PlayerDetail key={open.id} eventId={open.id} userId={userId} />
      </div>
    );
  }
  if (!events.length) return <EmptyState icon={<Trophy size={22} />} title="No events yet" description="Events you play in show here, each with your own stats." />;
  return (
    <ul className="space-y-2.5">
      {events.map((e) => <EventRow key={e.id} e={e} iconOf={iconOf} onOpen={() => setPick(e.id)} />)}
    </ul>
  );
}

function EventRow({ e, iconOf, onOpen }: { e: EventCardData; iconOf: (s: string | null) => string; onOpen: () => void }) {
  const look = eventStatusLook(e.status);
  const won = e.win_count; const drawn = e.draw_count ?? 0; const lost = e.loss_count ?? 0;
  return (
    <li>
      <button type="button" onClick={onOpen}
        className="group flex w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-[var(--accent-deep)]/30 hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 truncate text-[15px] font-black text-slate-900 group-hover:text-[var(--accent-deep)] dark:text-slate-100">{e.name}</span>
            <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.08em]', look.solid)}>
              <span className={cn('h-1.5 w-1.5 rounded-full', look.dot)} aria-hidden />{look.label}
            </span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1"><CalendarDays size={13} aria-hidden />{fmtDateRange(e.start_date, e.end_date)}</span>
            {e.sports.length > 0 && <span className="flex items-center gap-0.5" title={e.sports.join(', ')}>{e.sports.slice(0, 6).map((s) => <span key={s} aria-hidden>{iconOf(s)}</span>)}</span>}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">
          <span className="block text-sm font-black text-slate-800 dark:text-slate-100">{won}-{drawn}-{lost}</span>W-D-L
        </span>
        <ChevronRight size={16} className="shrink-0 text-slate-400 group-hover:text-[var(--accent-deep)]" aria-hidden />
      </button>
    </li>
  );
}
