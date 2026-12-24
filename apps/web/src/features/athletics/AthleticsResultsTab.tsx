// Official results of one athletics event, for everyone: the final first, then earlier rounds.
// Only locked races show places; a reopened race shows "Under review" until it's locked again.
import { useMemo } from 'react';
import { Medal } from 'lucide-react';
import {
  formatMetres, formatRaceTime, formatWind, isWindAssisted, ROUND_LABEL,
  type AthleticsDrawView, type AthleticsEventDef, type AthleticsHeatView, type AthleticsRoundView, type AthleticsSlotView,
} from '@semp/shared';
import { Badge, cn, EmptyState } from '../../components/ui';

type Entry = AthleticsDrawView['entries'][number];

/** Placed first by place, then statuses (DNF, DQ, NM, DNS). */
const STATUS_ORDER = ['DNF', 'DQ', 'NM', 'DNS'];
const byResult = (a: AthleticsSlotView, b: AthleticsSlotView) =>
  (a.place ?? 999) - (b.place ?? 999) || STATUS_ORDER.indexOf(a.status ?? '') - STATUS_ORDER.indexOf(b.status ?? '');

const MEDAL = ['', 'bg-amber-400 text-amber-950', 'bg-slate-300 text-slate-900', 'bg-orange-300 text-orange-950'];

export function AthleticsResultsTab({ view, event }: { view: AthleticsDrawView; event: AthleticsEventDef }) {
  const entryById = useMemo(() => new Map(view.entries.map((e) => [e.id, e])), [view.entries]);
  const rounds = [...view.rounds].filter((r) => r.heats.length).sort((a, b) => b.sequence - a.sequence);
  if (!rounds.length) {
    return <EmptyState compact icon={<Medal size={24} />} title="No races yet" description="Start lists and results appear here once the organiser publishes them." />;
  }
  const mark = (v: number | null) => (v == null ? '' : event.group === 'track' ? formatRaceTime(v, view.settings.timing) : formatMetres(v));
  return (
    <div className="space-y-4">
      {rounds.map((r) => <RoundResults key={r.id} round={r} final={r.round_type === 'final' && r.sequence === view.rounds.length} event={event} entryById={entryById} mark={mark} windShown={view.settings.windEnabled && event.windApplicable} />)}
    </div>
  );
}

function RoundResults({ round, final, event, entryById, mark, windShown }: {
  round: AthleticsRoundView; final: boolean; event: AthleticsEventDef; entryById: Map<string, Entry>;
  mark: (v: number | null) => string; windShown: boolean;
}) {
  const done = round.heats.filter((h) => h.scorecard_status === 'locked').length;
  return (
    <section className="rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-black text-slate-900 dark:text-slate-100">{ROUND_LABEL[round.round_type]}</h3>
        <span className="text-xs text-slate-500 dark:text-slate-400">{done} of {round.heats.length} official</span>
      </div>
      <div className={cn('mt-3 grid gap-3', round.heats.length > 1 && 'md:grid-cols-2')}>
        {round.heats.map((h) => <RaceResults key={h.id} heat={h} final={final} event={event} entryById={entryById} mark={mark} windShown={windShown} />)}
      </div>
    </section>
  );
}

function RaceResults({ heat, final, event, entryById, mark, windShown }: {
  heat: AthleticsHeatView; final: boolean; event: AthleticsEventDef; entryById: Map<string, Entry>;
  mark: (v: number | null) => string; windShown: boolean;
}) {
  const official = heat.scorecard_status === 'locked';
  const rows = [...heat.slots].sort(byResult);
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
        <span className="text-sm font-bold text-slate-800 dark:text-slate-100">{heat.label}</span>
        <span className="flex items-center gap-1.5">
          {official && windShown && heat.wind_tenths != null && (
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">Wind {formatWind(heat.wind_tenths)}{isWindAssisted(heat.wind_tenths) ? ' (w)' : ''}</span>
          )}
          {official ? <Badge tone="green">Official</Badge> : heat.under_review ? <Badge tone="amber">Under review</Badge> : heat.status === 'live' ? <Badge tone="live">In progress</Badge> : <Badge tone="slate">Not run yet</Badge>}
        </span>
      </div>
      {!official ? (
        <>
          <p className="px-3 pt-2.5 text-xs text-slate-500 dark:text-slate-400">
            {heat.under_review ? 'This result is being corrected. It shows again once it is made official.' : 'Start list. Results show here once the race is official.'}
          </p>
          <ol className="pb-1">
            {[...heat.slots].sort((a, b) => (a.lane ?? a.start_order ?? 0) - (b.lane ?? b.start_order ?? 0)).map((s) => {
              const e = entryById.get(s.entry_id);
              return (
                <li key={s.result_id} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                  <span className="w-12 shrink-0 font-mono text-xs font-bold text-slate-500 dark:text-slate-400">{s.lane != null ? `Lane ${s.lane}` : `#${s.start_order}`}</span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">{e?.name ?? 'Unknown'}</span>
                    <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">{e?.org_name}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <ol>
          {rows.map((s) => {
            const e = entryById.get(s.entry_id);
            return (
              <li key={s.result_id} className="flex items-center gap-3 border-b border-slate-50 px-3 py-2 text-sm last:border-0 dark:border-slate-800/60">
                <span className={cn('grid h-7 min-w-7 place-items-center rounded-full px-1.5 font-mono text-xs font-black',
                  final && s.place && s.place <= 3 && !s.status ? MEDAL[s.place] : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}>
                  {s.status ?? s.place ?? '-'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                    {e?.name ?? 'Unknown'}{e?.bib ? <span className="ml-1.5 font-mono text-xs font-normal text-slate-400">{e.bib}</span> : null}
                  </span>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{e?.org_name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-sm font-bold text-slate-800 dark:text-slate-100">
                  {s.status ? '' : mark(s.mark)}
                  {s.qualified && (
                    <span title={s.qualified === 'Q' ? 'Qualified by place' : `Qualified by ${event.group === 'track' ? 'time' : 'mark'}`}
                      className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-black text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">{s.qualified}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
