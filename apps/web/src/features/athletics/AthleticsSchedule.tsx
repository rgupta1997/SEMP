// The viewer's schedule for one athletics event: every published race with its time, venue
// and status, like other sports' fixtures, and its start list or result one tap away.
import { useState } from 'react';
import { CalendarClock, MapPin } from 'lucide-react';
import { ROUND_LABEL, type AthleticsDrawView, type AthleticsHeatView } from '@semp/shared';
import { Badge } from '../../components/ui';
import { AthleticsRaceResults } from './AthleticsResultsTab';

const when = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  : 'Time to be announced');

function StatusBadge({ heat }: { heat: AthleticsHeatView }) {
  if (heat.scorecard_status === 'locked') return <Badge tone="green">Official</Badge>;
  if (heat.under_review) return <Badge tone="amber">Under review</Badge>;
  if (heat.status === 'live') return <Badge tone="live">Live</Badge>;
  return <Badge tone="slate">Upcoming</Badge>;
}

export function AthleticsSchedule({ view, fixtures }: { view: AthleticsDrawView; fixtures: any[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const rounds = [...view.rounds].sort((a, b) => a.sequence - b.sequence);
  if (!rounds.length) return <p className="text-sm text-slate-500 dark:text-slate-400">Schedule to be announced.</p>;
  return (
    <div className="space-y-3">
      {rounds.map((r) => (
        <section key={r.id} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
          <h3 className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-black uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
            {ROUND_LABEL[r.round_type]}
          </h3>
          {!r.heats.length ? (
            <p className="px-3 py-3 text-sm text-slate-500 dark:text-slate-400">Times and start lists to be announced.</p>
          ) : r.heats.map((h) => {
            const fixture = fixtures.find((f) => f.id === h.fixture_id);
            const venue = fixture?.ground ? [fixture.ground.venue, fixture.ground.name].filter(Boolean).join(' · ') : null;
            const isOpen = open === h.fixture_id;
            const official = h.scorecard_status === 'locked';
            return (
              <div key={h.id} className="border-t border-slate-100 first-of-type:border-t-0 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5">
                  <span className="w-24 shrink-0 text-sm font-bold text-slate-800 dark:text-slate-100">{h.label}</span>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200"><CalendarClock size={13} aria-hidden />{when(h.scheduled_at)}</span>
                    {venue && <span className="inline-flex items-center gap-1"><MapPin size={13} aria-hidden />{venue}</span>}
                    <span>{h.slots.length} {view.event?.scoringType === 'TIME_ASC_TEAM' ? 'teams' : 'athletes'}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <StatusBadge heat={h} />
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : h.fixture_id)}
                      className="text-xs font-bold text-[var(--accent-deep)] hover:underline dark:text-[var(--accent)]">
                      {official ? 'Results' : 'Start list'}{isOpen ? ' ▴' : ' ▾'}
                    </button>
                  </span>
                </div>
                {isOpen && (
                  <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-3 dark:border-slate-800 dark:bg-slate-800/30">
                    <AthleticsRaceResults view={view} fixtureId={h.fixture_id} />
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
