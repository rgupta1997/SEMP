// Official results of one athletics event, for everyone: the final first, then earlier rounds.
// Only locked races show places; a reopened race shows "Under review" until it's locked again.
import { useMemo } from 'react';
import { Medal, Timer } from 'lucide-react';
import {
  formatMetres, formatRaceTime, formatWind, isWindAssisted, ROUND_LABEL,
  type AthleticsDrawView, type AthleticsEventDef, type AthleticsHeatView, type AthleticsRoundView, type AthleticsSlotView,
} from '@semp/shared';
import { Badge, cn, EmptyState } from '../../components/ui';
import { WindTag } from './WindTag';
import { RosterSummary } from './RelayRoster';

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

/** One race's sheet on its own: the public schedule shows it inline under the race row. */
export function AthleticsRaceResults({ view, fixtureId }: { view: AthleticsDrawView; fixtureId: string }) {
  const event = view.event!;
  const entryById = useMemo(() => new Map(view.entries.map((e) => [e.id, e])), [view.entries]);
  const round = view.rounds.find((r) => r.heats.some((h) => h.fixture_id === fixtureId));
  const heat = round?.heats.find((h) => h.fixture_id === fixtureId);
  if (!round || !heat) return <p className="text-sm text-slate-500 dark:text-slate-400">This race isn't published yet.</p>;
  const mark = (v: number | null) => (v == null ? '' : event.group === 'track' ? formatRaceTime(v, view.settings.timing) : formatMetres(v));
  return <RaceResults heat={heat} final={round.round_type === 'final' && round.sequence === view.rounds.length} event={event} entryById={entryById} mark={mark} windShown={view.settings.windEnabled && event.windApplicable} />;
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
      <div className={cn('mt-3 grid grid-cols-1 gap-3', round.heats.length > 1 && 'md:grid-cols-2')}>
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
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">{e?.name ?? 'Unknown'}</span>
                      <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">{e?.org_name}</span>
                    </span>
                    {!!s.legs?.length && <RosterSummary legs={s.legs} />}
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      ) : event.group === 'field' ? (
        <FieldSheet heat={heat} rows={rows} final={final} event={event} entryById={entryById} mark={mark} windShown={windShown} />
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
                  {!!s.legs?.length && (
                    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                      {s.legs.map((l) => (
                        <span key={l.leg_no} className="whitespace-nowrap"><span className="mr-1 font-mono text-[11px] font-bold text-slate-400">{l.leg_no}</span>{l.name}</span>
                      ))}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-sm font-bold text-slate-800 dark:text-slate-100">
                  {!s.status && s.mark != null && event.group === 'track' && <Timer size={14} className="text-slate-400" aria-hidden />}
                  {s.status ? '' : mark(s.mark)}
                  {windShown && event.scoringType === 'DISTANCE_BEST' && (
                    <span className="w-[4.25rem] shrink-0 text-left">{!s.status && <WindTag tenths={s.mark_wind} />}</span>
                  )}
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

const OUTCOME = { foul: 'X', pass: '-' } as Record<string, string>;
const MEDAL_CELL = ['', 'bg-amber-400 text-amber-950', 'bg-slate-300 text-slate-900', 'bg-orange-300 text-orange-950'];

/**
 * A field event's official sheet: place, athlete, result, then every attempt, as printed at
 * meets. Jumps and throws get a column per attempt; high jump and pole vault a column per bar.
 */
function FieldSheet({ heat, rows, final, event, entryById, mark, windShown }: {
  heat: AthleticsHeatView; rows: AthleticsSlotView[]; final: boolean; event: AthleticsEventDef;
  entryById: Map<string, Entry>; mark: (v: number | null) => string; windShown: boolean;
}) {
  const heights = event.scoringType === 'HEIGHT_PROGRESSION';
  const columns = heights
    ? heat.heights_cm.map((h) => ({ key: String(h), label: formatMetres(h) }))
    : Array.from({ length: Math.max(3, ...rows.map((r) => r.attempts.length)) }, (_, i) => ({ key: String(i), label: ORDINAL[i] ?? `${i + 1}` }));
  const th = 'px-1.5 py-2 text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400';
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max border-collapse text-sm">
        <thead className="bg-slate-50 dark:bg-slate-800/50">
          <tr>
            <th className={cn(th, STICKY_HEAD, 'left-0 w-9 pl-3 text-left')}>#</th>
            <th className={cn(th, STICKY_HEAD, 'left-9 text-left shadow-[1px_0_0_var(--color-slate-100)] dark:shadow-[1px_0_0_var(--color-slate-800)]')}>Athlete</th>
            <th className={cn(th, 'text-right')}>Result</th>
            {columns.map((c) => <th key={c.key} className={cn(th, 'min-w-[3.25rem] text-center font-mono')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const e = entryById.get(s.entry_id);
            return (
              <tr key={s.result_id} className="border-t border-slate-100 dark:border-slate-800">
                <td className={cn(STICKY_CELL, 'left-0 w-9 py-2 pl-3 pr-1')}>
                  <span className={cn('grid h-6 min-w-6 place-items-center rounded-full px-1 font-mono text-[11px] font-black',
                    final && s.place && s.place <= 3 && !s.status ? MEDAL_CELL[s.place] : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}>
                    {s.status ?? s.place ?? '-'}
                  </span>
                </td>
                <td className={cn(STICKY_CELL, 'left-9 px-1.5 py-2 shadow-[1px_0_0_var(--color-slate-100)] dark:shadow-[1px_0_0_var(--color-slate-800)]')}>
                  <span className="block max-w-[9rem] truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{e?.name ?? 'Unknown'}</span>
                  <span className="block max-w-[9rem] truncate text-[11px] text-slate-500 dark:text-slate-400">{e?.org_name}</span>
                </td>
                <td className="px-2 py-2 text-right">
                  <span className="inline-flex items-center gap-1 font-mono text-sm font-black tabular-nums text-slate-900 dark:text-slate-100">
                    {s.status ? '' : mark(s.mark)}
                    {s.qualified && <span className="rounded bg-emerald-100 px-1 text-[11px] font-black text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">{s.qualified}</span>}
                  </span>
                </td>
                {columns.map((c, i) => <AttemptCell key={c.key} s={s} heights={heights} index={i} heightCm={Number(c.key)} windShown={windShown} />)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th'];
/** Place and athlete stay pinned while the attempts scroll on a narrow screen. */
const STICKY_HEAD = 'sticky z-10 bg-slate-50 dark:bg-slate-800';
const STICKY_CELL = 'sticky z-10 bg-white dark:bg-slate-900';

function AttemptCell({ s, heights, index, heightCm, windShown }: { s: AthleticsSlotView; heights: boolean; index: number; heightCm: number; windShown: boolean }) {
  const td = 'px-1 py-2 text-center font-mono text-xs tabular-nums';
  if (heights) {
    const tries = s.attempts.filter((a) => a.height_cm === heightCm).map((a) => a.outcome).join('');
    return (
      <td className={cn(td, tries.includes('O') && heightCm === s.mark && 'font-black')}>
        {[...tries].map((c, k) => <span key={k} className={c === 'O' ? 'font-bold text-emerald-600 dark:text-emerald-400' : c === 'X' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}>{c}</span>)}
      </td>
    );
  }
  const a = s.attempts[index];
  if (!a) return <td className={td} />;
  const best = a.outcome === 'mark' && a.cm === s.mark;
  return (
    <td className={td}>
      {a.outcome === 'mark' ? (
        <span className="flex flex-col items-center leading-tight">
          {/* The best mark is marked by weight and a soft pill, not a coloured column. */}
          <span className={cn('rounded-md px-1.5', best ? 'bg-amber-100 font-black text-slate-900 dark:bg-amber-500/20 dark:text-amber-100' : 'text-slate-600 dark:text-slate-300')}>{formatMetres(a.cm!)}</span>
          {windShown && <WindTag tenths={a.wind_tenths} className="mt-0.5 !text-[9px]" />}
        </span>
      ) : <span className={a.outcome === 'foul' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}>{OUTCOME[a.outcome] ?? a.outcome}</span>}
    </td>
  );
}

