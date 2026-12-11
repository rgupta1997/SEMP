import { useLayoutEffect, useRef, useState } from 'react';
import { Activity, Building2, CalendarDays, CheckCircle2, ChevronRight, Flame, Medal, Scale, ShieldCheck, Sparkles, Trophy, Users } from 'lucide-react';
import { STATS_LEADER_CARD_ROWS, STATS_MIN_MATCHES_FOR_RATE, STATS_SWEEP_NOUNS, type EventStats, type EventStatsSport } from '@semp/shared';
import { EmptyState, cn } from '../../../components/ui';
import { RankBadge } from '../../../components/RankBadge';
import { Sheet, useUrlState } from '../../../components/primitives';
import { ViewTabs } from '../../schedule/ScheduleParts';
import { CARD, LeaderCard, MUTED, StandoutHead, StandoutSlot, StandoutValue, num, plural, sharedRanks, type LeaderRow } from './parts';
import { Columns, colouredCount, Donut, Kpi, KpiRow, Legend, LineChart, ReportSection, SERIES, ShareBar, Visual, dayLabel, grow, useSeenOnce, type Series } from './report';

// All sports at once: where each stands, titles, results awaiting the lock, the
// sides and players on top. Picking a sport opens its full page.

// The "Top on wins" card lists this many rows; the unbeaten card matches its height and scrolls for the rest.
const STANDOUT_ROWS = 5;
const margin = (s: EventStatsSport) => (s.biggest_win ? Math.abs(s.biggest_win.home_score - s.biggest_win.away_score) : 0);

const PROGRESS_SERIES: Series[] = [{ key: 'official', label: 'Official' }, { key: 'awaiting', label: 'Awaiting lock' }, { key: 'open', label: 'To play' }];

const toPlay = (s: { total: number; locked: number; awaiting: number }) => Math.max(0, s.total - s.locked - s.awaiting);
const pctOf = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
// Balance needs this many decided matches in a sport, so a 2-match sport doesn't read as total dominance.
const BALANCE_MIN_DECIDED = 4;

/** Small card: how much of the event is official, and which sports are still running. */
function EventProgress({ sports, onPick }: { sports: EventStatsSport[]; onPick: (id: string) => void }) {
  const total = sports.reduce((n, s) => n + s.total, 0);
  const locked = sports.reduce((n, s) => n + s.locked, 0);
  const awaiting = sports.reduce((n, s) => n + s.awaiting, 0);
  const running = sports.filter((s) => s.status !== 'final')
    .sort((a, b) => b.locked / (b.total || 1) - a.locked / (a.total || 1) || a.name.localeCompare(b.name));
  return (
    <Visual icon={<Activity size={16} />} title="Event progress" subtitle={`${locked} of ${total} matches official`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-2xl font-bold text-slate-900 dark:text-white">{pctOf(locked, total)}%</span>
        <span className="text-xs text-slate-500 dark:text-slate-400">{sports.length - running.length} of {plural(sports.length, 'sport')} finished</span>
      </div>
      <ShareBar className="mt-2 h-2.5" series={PROGRESS_SERIES} parts={[locked, awaiting, Math.max(0, total - locked - awaiting)]} />
      <Legend className="mt-2" series={PROGRESS_SERIES} />
      {running.length === 0 ? (
        <p className="mt-4 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <CheckCircle2 size={14} className="text-[#0aac23]" aria-hidden />Every sport has finished
        </p>
      ) : (
        <ul className="mt-3 grid gap-x-8 gap-y-2.5 border-t border-slate-100 pt-3 sm:grid-cols-2 dark:border-slate-800">
          {running.map((s) => (
            <li key={s.sport_id}>
              <button type="button" onClick={() => onPick(s.sport_id)} className="block w-full text-left" title={`${s.locked} official, ${s.awaiting} awaiting lock, ${toPlay(s)} to play`}>
                {/* Fixed row height: emoji glyphs differ in height, which put the bars at different levels. */}
                <span className="flex h-5 items-center justify-between gap-2 text-xs leading-none">
                  <span className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-700 hover:text-brand-700 dark:text-slate-200">
                    <span className="grid h-4 w-4 shrink-0 place-items-center text-sm leading-none" aria-hidden>{s.icon || '🏅'}</span>
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-500">{s.locked}/{s.total}</span>
                </span>
                <ShareBar className="mt-1 h-1.5" series={PROGRESS_SERIES} parts={[s.locked, s.awaiting, toPlay(s)]} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Visual>
  );
}

// One colour per side, the same in every sport (categorical slots 1-7, validated together). Sides past these share grey.
const SIDE_DOTS = [
  'bg-[#257de0] dark:bg-[#338ced]', 'bg-[#f47230] dark:bg-[#e76624]', 'bg-[#00b894] dark:bg-[#00a888]', 'bg-[#f2a600] dark:bg-[#d28e05]',
  'bg-[#ee7fac] dark:bg-[#e24d8b]', 'bg-[#008a17] dark:bg-[#0aac23]', 'bg-[#6a4ce2] dark:bg-[#9887ef]',
];
const OTHER_DOT = 'bg-slate-400 dark:bg-slate-500';
// Dots on the same share sit side by side, this far apart, so none hides another.
const DOT_STACK_PX = 14;
const DOT_PLOT_H = 260;
const DOT_R = 6;
/** Room a "+N" marker needs beside the last dot, and the narrowest a sport's column may get. */
const MORE_CHIP_W = 20;
const DOT_COL_MIN_REM = 3.5;

/** Dot plot: one column per sport, a dot per side that won there, raised to its share of the sport's wins. */
function CompetitiveBalance({ sports, orgs, onPick }: { sports: EventStatsSport[]; orgs: EventStats['organisations']; onPick: (id: string) => void }) {
  const [plotRef, seen, reduced] = useSeenOnce<HTMLDivElement>();
  const sides = [...orgs].sort((a, b) => b.won - a.won || a.name.localeCompare(b.name));
  // Colour the top sides by wins, but never split a tie at the cut: a side level with the last named one stays grey too.
  const named = sides.slice(0, colouredCount(sides.map((o) => o.won), SIDE_DOTS.length));
  const dotOf = new Map(sides.map((o) => [o.entity_id, OTHER_DOT]));
  named.forEach((o, i) => dotOf.set(o.entity_id, SIDE_DOTS[i]));
  // Dots that fit side by side in one sport's column; the rest at that share fold into "+N".
  const plotBox = useRef<HTMLDivElement>(null);
  const [plotW, setPlotW] = useState(0);
  useLayoutEffect(() => {
    const el = plotBox.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setPlotW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const short = (o: { short: string | null; name: string }) => o.short || o.name;
  const all = sports.map((s) => {
    const winners = sides.map((o) => ({ o, won: o.sports.find((x) => x.sport_id === s.sport_id)?.won ?? 0 })).filter((b) => b.won > 0)
      .sort((a, b) => b.won - a.won || a.o.name.localeCompare(b.o.name));
    const total = winners.reduce((n, b) => n + b.won, 0);
    // Every side that entered the sport, winners or not: an even split gives each 1/entered of the wins.
    const entered = Math.max(winners.length, sides.filter((o) => o.sports.some((x) => x.sport_id === s.sport_id)).length);
    const share = total ? ((winners[0]?.won ?? 0) / total) * 100 : 0;
    // How many times its even share the best side took; compares a 3-side sport fairly with a 7-side one.
    const dominance = share / (100 / entered);
    // Everyone level with the top side: naming just the first would crown one of a tie.
    const tied = winners.filter((b) => b.won === winners[0]?.won);
    return { s, winners, total, top: winners[0], tied, entered, dominance, share: Math.round(share) };
  });
  const cols = all.filter((c) => c.total >= BALANCE_MIN_DECIDED).sort((a, b) => b.dominance - a.dominance || a.s.name.localeCompare(b.s.name));
  if (!cols.length) {
    // The minimum is per sport, so name the nearest one; an event-wide total would read as if it should qualify.
    const closest = [...all].sort((a, b) => b.total - a.total || a.s.name.localeCompare(b.s.name))[0];
    return (
      <Visual icon={<Scale size={16} />} title="How evenly were the wins shared in each sport?">
        <p className="py-6 text-center text-xs text-slate-400">
          Needs {BALANCE_MIN_DECIDED}+ decided matches in a single sport.{' '}
          {closest?.total ? <>Closest so far: <b className="font-semibold text-slate-600 dark:text-slate-300">{closest.s.name}</b> with {closest.total}.</> : 'No sport has a decided match yet.'}
        </p>
      </Visual>
    );
  }
  // Headroom above the highest share so its dot never meets the top edge.
  const scaleMax = Math.max(50, Math.floor(Math.max(...cols.map((c) => c.share)) / 10) * 10 + 10);
  const ticks = Array.from({ length: scaleMax / 10 + 1 }, (_, i) => i * 10);
  const yp = (pct: number) => (pct / scaleMax) * 100;
  const most = cols[0];
  const open = cols[cols.length - 1];
  // An even share in words: whole when it divides cleanly, else one decimal.
  // "IIMK", "IIMB and IIMK each", or "4 sides each" when several share the top.
  const lead = (c: (typeof cols)[number]) => c.tied.length === 1 ? short(c.top!.o)
    : c.tied.length === 2 ? `${short(c.tied[0].o)} and ${short(c.tied[1].o)} each` : `${c.tied.length} sides each`;
  const evenPct = (n: number) => { const v = 100 / n; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
  const scoreNote = (
    <span className="mt-1.5 block rounded-md bg-slate-50 px-2.5 py-1.5 text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
      <b className="font-semibold text-slate-800 dark:text-slate-100">Score = top side's share of wins ÷ even share</b> (100% ÷ sides entered).{' '}
      E.g. {most.s.name}: {lead(most)} took {most.share}% of the wins between {plural(most.entered, 'side')}; an even share is {evenPct(most.entered)}%, so {most.share} ÷ {evenPct(most.entered)} = <b className="font-semibold text-slate-800 dark:text-slate-100">{most.dominance.toFixed(1)}× even</b>.
      It scales by field size, so a small sport isn't one-sided just for being small.
    </span>
  );

  // One sport has nothing to compare against, so show how its wins were spread across the sides instead.
  if (cols.length === 1) {
    const c = most;
    const winsOf = new Map(c.winners.map((w) => [w.o.entity_id, w.won]));
    const counts = new Map<number, number>();
    for (const o of sides) if (o.sports.some((x) => x.sport_id === c.s.sport_id)) { const n = winsOf.get(o.entity_id) ?? 0; counts.set(n, (counts.get(n) ?? 0) + 1); }
    const maxWins = Math.max(0, ...counts.keys());
    const bins = Array.from({ length: maxWins + 1 }, (_, n) => ({ label: plural(n, 'win'), value: counts.get(n) ?? 0, tip: `${plural(counts.get(n) ?? 0, 'side')} won ${plural(n, 'match', 'matches')}` }));
    const topNames = c.tied.map((t) => short(t.o));
    return (
      <Visual icon={<Scale size={16} />} title={`How evenly were the wins shared in ${c.s.name}?`}
        subtitle={<>Only one sport has enough results to compare, so this shows how many sides won how many matches. A tall column on the left with a few sides far right means a few sides took most wins.{scoreNote}</>}
        footer={
          <span className="text-slate-500 dark:text-slate-400">
            The most wins was {c.top!.won}, by {topNames.length <= 4 ? topNames.join(', ') : `${topNames.length} sides`}: {c.share}% of the wins each, {c.dominance.toFixed(1)} times an even split between {plural(c.entered, 'side')}.
          </span>
        }>
        <div data-qa="balance-spread"><Columns bins={bins} height={180} labelAll={bins.length <= 12} xTitle="Matches won" yTitle="Sides" /></div>
      </Visual>
    );
  }

  return (
    <Visual icon={<Scale size={16} />} title="How evenly were the wins shared in each sport?"
      subtitle={<>
        Each column is a sport and each dot a side, raised by its share of that sport's wins. Most one-sided on the left.
        {scoreNote}
      </>}
      footer={
        <span className="text-slate-500 dark:text-slate-400">
          <b className="font-semibold text-slate-700 dark:text-slate-200">{most.s.name}</b> was the most one-sided: {lead(most)} took {most.share}% of the wins, {most.dominance.toFixed(1)} times an even split between {plural(most.entered, 'side')}.{' '}
          {open.s.sport_id !== most.s.sport_id && <><b className="font-semibold text-slate-700 dark:text-slate-200">{open.s.name}</b> was the most open: {open.tied.length > 1 ? lead(open) : 'its best side'} took {open.share}%, only {open.dominance.toFixed(1)} times an even split between {plural(open.entered, 'side')}.</>}
        </span>
      }>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
        {named.map((o) => <li key={o.entity_id} className="inline-flex items-center gap-1.5"><span className={cn('h-2.5 w-2.5 rounded-full', dotOf.get(o.entity_id))} aria-hidden />{short(o)}</li>)}
        {sides.length > named.length && <li className="inline-flex items-center gap-1.5"><span className={cn('h-2.5 w-2.5 rounded-full', OTHER_DOT)} aria-hidden />Other sides</li>}
      </ul>
      <div className="overflow-x-auto pb-1 pt-2">
        <div className="relative ml-9" style={{ minWidth: `${cols.length * DOT_COL_MIN_REM}rem` }}>
          {/* Share axis and gridlines. */}
          <div ref={plotBox}><div ref={plotRef} className="relative" style={{ height: DOT_PLOT_H }}>
            {ticks.map((t) => (
              <div key={t} className={cn('absolute inset-x-0 border-t', t === 0 ? 'border-slate-300 dark:border-slate-600' : 'border-slate-100 dark:border-slate-800')} style={{ bottom: `${yp(t)}%` }}>
                <span className="absolute -left-9 w-8 -translate-y-1/2 text-right text-[10px] tabular-nums text-slate-400">{t}%</span>
              </div>
            ))}
            <div className="absolute inset-0 flex">
              {cols.map((c, ci) => {
                const sameShare = new Map<number, number>();
                // Dots alternate left and right of the centre line, so count the slots each half holds.
                const half = (plotW || 600) / cols.length / 2;
                const fits = 1 + 2 * Math.max(0, Math.floor((half - DOT_R) / DOT_STACK_PX));
                const rightOf = (l: number) => Math.floor((l - 1) / 2) * DOT_STACK_PX + DOT_R + 2;
                // Sides at each share level beyond what fits, for the "+N" marker.
                const overflow = new Map<number, string[]>();
                const atLevel = new Map<number, number>();
                for (const x of c.winners) { const k = Math.round((x.won / c.total) * 100); atLevel.set(k, (atLevel.get(k) ?? 0) + 1); }
                // A crowded level keeps two slots free for its "+N" marker.
                const limitAt = (k: number) => {
                  if ((atLevel.get(k) ?? 0) <= fits) return fits;
                  let l = fits;
                  while (l > 1 && rightOf(l) + MORE_CHIP_W > half) l -= 1;
                  return Math.min(l, fits - 1);
                };
                return (
                  <button key={c.s.sport_id} type="button" onClick={() => onPick(c.s.sport_id)}
                    title={`${c.s.name}: ${plural(c.winners.length, 'side')} won; ${lead(c)} took ${c.share}%`}
                    className="group relative h-full min-w-0 flex-1 rounded-sm transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <span className="absolute inset-y-0 left-1/2 w-px bg-slate-100 dark:bg-slate-800" aria-hidden />
                    {c.winners.map((w) => {
                      const pct = (w.won / c.total) * 100;
                      const key = Math.round(pct);
                      const n = sameShare.get(key) ?? 0; sameShare.set(key, n + 1);
                      if (n >= limitAt(key)) {
                        overflow.set(key, [...(overflow.get(key) ?? []), short(w.o)]);
                        return null;
                      }
                      const dx = n === 0 ? 0 : (n % 2 ? -1 : 1) * Math.ceil(n / 2) * DOT_STACK_PX;
                      return (
                        <span key={w.o.entity_id} title={`${w.o.name} in ${c.s.name}: ${w.won} of ${c.total} wins (${Math.round(pct)}%)`}
                          className={cn('absolute h-3 w-3 translate-y-1/2 rounded-full ring-2 ring-white dark:ring-slate-900', dotOf.get(w.o.entity_id))}
                          style={{
                            bottom: `${yp(pct)}%`, left: `calc(50% - 6px + ${dx}px)`, willChange: 'transform',
                            // Drawn in place; slides up from the baseline (a transform, so no relayout per frame).
                            transform: seen ? 'none' : `translateY(${(yp(pct) / 100) * DOT_PLOT_H}px)`, opacity: seen ? 1 : 0,
                            transition: reduced ? 'none' : `${grow('transform', reduced, ci)}, opacity 300ms ease-out ${ci * 40}ms`,
                          }} />
                      );
                    })}
                    {[...overflow].map(([key, names]) => (
                      <span key={`more-${key}`} title={`Also at ${key}%: ${names.join(', ')}`} data-qa="balance-more"
                        className="absolute translate-y-1/2 whitespace-nowrap rounded-full bg-slate-100 px-[3px] text-[9px] font-semibold leading-3 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        style={{ bottom: `${yp(key)}%`, left: `calc(50% + ${rightOf(limitAt(key))}px)`, opacity: seen ? 1 : 0 }}>+{names.length}</span>
                    ))}
                  </button>
                );
              })}
            </div>
          </div>
          </div>
          {/* Sport names under each column, read bottom to top. */}
          <div className="mt-1.5 flex">
            {cols.map((c) => (
              <span key={c.s.sport_id} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={c.s.name}>
                <span className="text-center leading-none" title={`${lead(c)} took ${c.share}%, ${c.dominance.toFixed(1)} times an even split between ${c.entered} sides (${evenPct(c.entered)}% each)`}>
                  <b className="block text-base font-bold tabular-nums text-slate-900 dark:text-white">{c.dominance.toFixed(1)}×</b>
                  <span className="mt-1 block text-xs font-medium text-slate-500 dark:text-slate-400">even</span>
                </span>
                <span className="text-[10px] tabular-nums text-slate-400">top {c.share}%</span>
                <span className="text-sm leading-none" aria-hidden>{c.s.icon || '🏅'}</span>
                <span className="flex items-start justify-center">
                  <span className="max-h-24 truncate text-[10.5px] font-semibold text-slate-600 [writing-mode:vertical-rl] rotate-180 dark:text-slate-300">{c.s.name}</span>
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </Visual>
  );
}

/** Sides with no loss in a sport (after enough matches): one row per side listing every such sport; more on request. */
function UnbeatenCard({ orgs, onOrg }: { orgs: EventStats['organisations']; onOrg: (id: string) => void }) {
  const groups = orgs.map((o) => ({
    o, runs: o.sports.filter((sp) => sp.played >= STATS_MIN_MATCHES_FOR_RATE && sp.lost === 0)
      .sort((a, b) => b.played - a.played || b.won - a.won || a.name.localeCompare(b.name)),
  })).filter((g) => g.runs.length)
    // Most unbeaten sports first, then most matches without a loss.
    .sort((a, b) => b.runs.length - a.runs.length || b.runs.reduce((n, r) => n + r.played, 0) - a.runs.reduce((n, r) => n + r.played, 0) || a.o.name.localeCompare(b.o.name));
  const runs = groups.reduce((n, g) => n + g.runs.length, 0);
  return (
    <div className={cn(CARD, 'flex flex-col p-3')}>
      <StandoutHead title="Unbeaten so far"
        hint={`No losses in a sport after ${STATS_MIN_MATCHES_FOR_RATE}+ official matches.${runs ? ` ${plural(runs, 'unbeaten run')} across ${plural(groups.length, 'side')}.` : ''}`} />
      {groups.length === 0 ? <p className={cn('px-1 py-2', MUTED)}>Every side has lost at least once</p> : (
        // Takes no height of its own (h-0 grow), so the card matches its neighbour and the list scrolls inside it;
        // the minimum keeps it usable when the cards stack on a phone.
        <ol className="h-0 min-h-60 grow overflow-y-auto overscroll-contain">
          {groups.map(({ o, runs: r }) => (
            <li key={o.entity_id}>
              <button type="button" onClick={() => onOrg(o.entity_id)} className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <StandoutSlot><ShieldCheck size={20} className="text-emerald-500" aria-hidden /></StandoutSlot>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold text-slate-900 dark:text-white">{o.short || o.name}</span>
                  <span className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {r.map((sp) => (
                      <span key={sp.sport_id} className="whitespace-nowrap" title={`${sp.name}: won ${sp.won}, drew ${sp.drawn}, lost 0`}>
                        <span aria-hidden>{sp.icon || '🏅'}</span> {sp.name}{' '}
                        <b className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">W{sp.won} D{sp.drawn} L0</b>
                      </span>
                    ))}
                  </span>
                </span>
                <StandoutValue value={plural(r.length, 'sport')} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** "2 done · 2 live · 1 upcoming" on one line, each with its ring colour; empty states are left out. */
function StatusSplit({ parts }: { parts: Array<{ key: 'official' | 'awaiting' | 'open'; label: string; value: number }> }) {
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
      {parts.filter((p) => p.value > 0).map((p) => (
        <span key={p.key} className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className={cn('h-2 w-2 rounded-full', SERIES[p.key].fill)} aria-hidden />
          <b className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{p.value}</b> {p.label}
        </span>
      ))}
    </span>
  );
}

const SWEEP_SERIES: Series[] = [{ key: 'official', label: 'Clean sweeps' }, { key: 'open', label: 'Loser took a rubber or set' }];

/** Biggest win by margin where the score allows it; for rubber and set sports, how many wins were clean sweeps. */
function BiggestWins({ sports }: { sports: EventStatsSport[] }) {
  const sweepSport = (s: EventStatsSport) => STATS_SWEEP_NOUNS.includes(s.noun);
  const rows = sports.filter((s) => s.biggest_win && !sweepSport(s)).sort((a, b) => margin(b) - margin(a));
  const sweeps = sports.map((s) => ({ s, won: s.locked - s.drawn })).filter((x) => sweepSport(x.s) && x.won > 0)
    .sort((a, b) => b.s.sweeps / b.won - a.s.sweeps / a.won || b.won - a.won || a.s.name.localeCompare(b.s.name));
  // A part's header: what it shows in big type, how to read it underneath.
  const head = (icon: React.ReactNode, title: string, note: React.ReactNode) => (
    <div className="flex items-start gap-2.5 border-t border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/30">
      <span className="mt-0.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden>{icon}</span>
      <div className="min-w-0">
        <h4 className="text-[15px] font-bold text-slate-900 dark:text-white">{title}</h4>
        <p className="mt-0.5 text-xs leading-snug text-slate-500 dark:text-slate-400">{note}</p>
      </div>
    </div>
  );
  return (
    <Visual icon={<Flame size={16} />} flush title="Most one-sided results" subtitle="The most lopsided wins of the event, in two parts: the widest winning margin in each sport, and how often winners gave the loser nothing at all.">
      {rows.length === 0 && sweeps.length === 0 ? <EmptyState bare compact icon={<Flame size={22} />} title="No wins yet" description="Shows once results are locked." /> : (
        <>
          {rows.length > 0 && (
            <>
              {head(<Trophy size={18} />, 'Biggest win in each sport', <>The match each sport was won by the most. The <b className="font-semibold text-slate-700 dark:text-slate-200">winner is in bold</b>, the score is shown as played, and the widest margin comes first.</>)}
              <ul className="grid border-t border-slate-100 md:grid-cols-2 dark:border-slate-800">
                {rows.map((s) => {
                  const b = s.biggest_win!;
                  const homeWon = b.home_score > b.away_score;
                  return (
                    <li key={s.sport_id} className="flex items-center gap-2.5 border-b border-slate-100 px-4 py-2 md:odd:border-r dark:border-slate-800">
                      <span aria-hidden>{s.icon || '🏅'}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-slate-700 dark:text-slate-200">
                          <span className={cn(homeWon && 'font-bold text-slate-900 dark:text-white')}>{b.home}</span> vs <span className={cn(!homeWon && 'font-bold text-slate-900 dark:text-white')}>{b.away}</span>
                        </span>
                        <span className={cn('block truncate', MUTED)}>{[s.name, b.round].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{num(b.home_score)}-{num(b.away_score)}</span>
                        <span className="block text-[10px] text-slate-400">by {num(margin(s))} {s.noun}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {sweeps.length > 0 && (
            <>
              {head(<Sparkles size={18} />, 'Clean sweeps', <>For sports won in rubbers or sets: the share of wins where the loser didn't take a single one (2-0, 3-0). <b className="font-semibold text-slate-700 dark:text-slate-200">Higher means more one-sided</b>.</>)}
              <ul className="grid border-t border-slate-100 md:grid-cols-2 dark:border-slate-800">
                {sweeps.map(({ s, won }) => (
                  <li key={s.sport_id} className="flex items-center gap-2.5 border-b border-slate-100 px-4 py-2.5 md:odd:border-r dark:border-slate-800">
                    <span aria-hidden>{s.icon || '🏅'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-slate-700 dark:text-slate-200">{s.name}</span>
                        <span className="shrink-0 text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{Math.round((s.sweeps / won) * 100)}%</span>
                      </span>
                      <ShareBar className="mt-1 h-1.5" series={SWEEP_SERIES} parts={[s.sweeps, won - s.sweeps]} />
                      <span className={cn('mt-0.5 block', MUTED)}>{s.sweeps} of {plural(won, 'win')} without dropping a {s.noun.replace(/s$/, '')}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Visual>
  );
}

type LeaderView = 'players' | 'orgs';

/** Top three per sport: players on the headline stat, or sides on official wins. */
function Leaders({ sports, entrants, onOrg, onPick }: {
  sports: EventStatsSport[]; entrants: string; onOrg: (id: string) => void; onPick: (id: string) => void;
}) {
  const [view, setView] = useUrlState<LeaderView>('lv', 'players');
  const orgs = view === 'orgs';
  const shown = sports.filter((s) => (orgs ? s.top_sides.length > 0 : !!s.top_players));
  // Players level at the cut-off past the visible rows, opened in a sheet so the grid never stretches.
  const [levelOf, setLevelOf] = useState<EventStatsSport | null>(null);
  // Sides open their filter; players are plain rows (their own report lives on their profile).
  const row = (key: string, rank: number, onClick: (() => void) | null, name: string, sub: string | null, value: string) => {
    const inner = (
      <>
        <RankBadge pos={rank} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{name}</span>
          {sub && <span className="block truncate text-[11px] text-slate-400">{sub}</span>}
        </span>
        <span className="text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{value}</span>
      </>
    );
    return (
      <li key={key}>
        {onClick
          ? <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">{inner}</button>
          : <div className="flex w-full items-center gap-2 px-1.5 py-1.5">{inner}</div>}
      </li>
    );
  };
  return (
    <Visual icon={<Medal size={16} />} flush title="Top three in each sport"
      subtitle={orgs ? 'Ranked by official wins, then fewer matches. Level sides share a rank.' : "Ranked on each sport's key stat (boards won in carrom; games won in racquet sports, or match wins where a match kept no game scores), then the same tie-breaks as the star player. Level players share a rank."}
      action={<ViewTabs size="sm" value={view} onChange={setView} options={[{ value: 'players', label: 'Players', icon: Users }, { value: 'orgs', label: entrants, icon: Building2 }]} />}>
      {shown.length === 0 ? (
        <EmptyState bare compact icon={<Sparkles size={22} />} title={orgs ? 'No wins yet' : 'No player stats yet'} description="Leaders show once results are locked." />
      ) : (
        <div className="grid gap-3 px-3 pb-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((s) => {
            const players = s.top_players?.rows.slice(0, STATS_LEADER_CARD_ROWS) ?? [];
            const moreLevel = (s.top_players?.rows.length ?? 0) - players.length;
            // Sides share a rank on equal wins and matches; players carry theirs from the server.
            const ranks = orgs ? sharedRanks(s.top_sides.map((t) => `${t.won}|${t.played}`)) : players.map((l) => l.rank);
            return (
            <div key={s.sport_id} className="min-w-0 rounded-xl border border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => onPick(s.sport_id)} className="flex w-full items-center gap-2 px-3 pt-2.5 text-left">
                <span aria-hidden>{s.icon || '🏅'}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-slate-700 hover:underline dark:text-slate-200">{s.name}</span>
                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{orgs ? 'Wins' : s.top_players!.label}</span>
              </button>
              <ol className="px-1.5 pb-1.5 pt-1">
                {orgs
                  ? s.top_sides.map((t, i) => row(t.entity_id, ranks[i], () => onOrg(t.entity_id), t.name, `won ${t.won} of ${plural(t.played, 'match', 'matches')}${t.drawn ? `, ${t.drawn} drawn` : ''}`, String(t.won)))
                  : players.map((l, i) => row(l.user_id, ranks[i], null, l.name, l.team, num(l.value)))}
              </ol>
              {!orgs && moreLevel > 0 && (
                <button type="button" onClick={() => setLevelOf(s)}
                  className="mx-3 mb-2.5 inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-2 pr-1.5 text-[11px] font-medium text-brand-700 ring-1 ring-inset ring-brand-200 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-300 dark:ring-brand-500/30">
                  <Users size={12} aria-hidden />+{moreLevel} more level on {num(players[players.length - 1].value)}<ChevronRight size={12} aria-hidden />
                </button>
              )}
            </div>
            );
          })}
        </div>
      )}
      {levelOf?.top_players && (() => {
        const tp = levelOf.top_players;
        const last = tp.rows[STATS_LEADER_CARD_ROWS - 1];
        const level = tp.rows.filter((r) => r.rank === last.rank);
        return (
          <Sheet size="sm" title={`Level in ${levelOf.name}`} description={`${level.length} players on ${num(last.value)} ${tp.label.toLowerCase()}, with nothing to split them`} onClose={() => setLevelOf(null)}>
            <ul className="divide-y divide-slate-100 px-2 pb-3 dark:divide-slate-800">
              {level.map((r) => (
                <li key={r.user_id}>
                  <div className="flex w-full items-center gap-3 px-3 py-2.5">
                    <RankBadge pos={r.rank} />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{r.name}</span>
                    {r.team && <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{r.team}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </Sheet>
        );
      })()}
    </Visual>
  );
}

export function SportsOverview({ stats, entrants, onPick, onOrg }: {
  stats: EventStats; entrants: string; onPick: (id: string) => void; onOrg: (id: string) => void;
}) {
  const sports = stats.sports;
  const draws = sports.reduce((n, s) => n + s.draws, 0);
  const titles = sports.reduce((n, s) => n + s.champions.length, 0);
  const locked = sports.reduce((n, s) => n + s.locked, 0);
  const total = sports.reduce((n, s) => n + s.total, 0);
  const awaiting = sports.reduce((n, s) => n + s.awaiting, 0);
  // Sides that top the most sports on wins.
  const topped = new Map<string, { name: string; sports: string[] }>();
  // Sides level on wins and matches share the top: the name must not pick one of them.
  for (const s of sports) {
    const lead = s.top_sides[0];
    for (const side of s.top_sides.filter((t) => lead && t.won === lead.won && t.played === lead.played)) {
      const t = topped.get(side.entity_id) ?? { name: side.name, sports: [] };
      t.sports.push(s.name); topped.set(side.entity_id, t);
    }
  }
  // Sides with no losses in a sport; across sports they can't be ranked, only listed.
  const toppedRows: LeaderRow[] = [...topped].sort(([, a], [, b]) => b.sports.length - a.sports.length || a.name.localeCompare(b.name))
    .slice(0, STANDOUT_ROWS).map(([id, t]) => ({ id, name: t.name, sub: t.sports.join(', '), value: plural(t.sports.length, 'sport') }));

  // Sides topping the same number of sports lead together; the tile names them rather than picking one.
  const mostTopped = Math.max(0, ...[...topped.values()].map((t) => t.sports.length));
  const leaders = [...topped].filter(([, t]) => t.sports.length === mostTopped).sort(([, a], [, b]) => a.name.localeCompare(b.name));
  // The leader's official wins across every sport, not only the ones it tops.
  const topWon = stats.organisations.find((o) => o.entity_id === toppedRows[0]?.id)?.won ?? 0;
  // With wins in one sport only, "tops most sports" says nothing: the tile names the top side there instead.
  const withWins = sports.filter((s) => s.top_sides.length > 0);
  const only = withWins.length === 1 ? withWins[0] : null;
  const onlyLead = only ? only.top_sides.filter((t) => t.won === only.top_sides[0].won && t.played === only.top_sides[0].played) : [];
  const names = (n: string[]) => (n.length === 2 ? n.join(' and ') : `${n.length} sides level`);
  const topKpi = only
    ? { label: `Most wins in ${only.name}`, value: onlyLead.length === 1 ? onlyLead[0].name : names(onlyLead.map((t) => t.name)), sub: `${plural(onlyLead[0].won, 'win')} from ${plural(onlyLead[0].played, 'match', 'matches')}` }
    : { label: 'Top on wins, most sports', ...(leaders.length === 0 ? { value: '-', sub: 'No wins yet' }
      : leaders.length === 1 ? { value: toppedRows[0].name, sub: `Tops ${toppedRows[0].value} · ${plural(topWon, 'win')}` }
      : { value: names(leaders.map(([, t]) => t.name)), sub: `Each tops ${plural(mostTopped, 'sport')}` }) };
  // One sport: wins and win rate show elsewhere, so this card ranks the sport's own score (goals, runs, points).
  const scoreVerb = only && ['games', 'sets', 'rubbers'].includes(only.noun) ? 'won' : 'scored';
  const scoreRows: LeaderRow[] = (only?.top_scorers ?? []).map((t) => ({
    id: t.entity_id, name: t.name, value: `${num(t.scored)} ${only!.noun}`, tie: `${t.scored}|${t.played}`,
    sub: `${plural(t.played, 'match', 'matches')} · ${num(t.conceded)} conceded`,
  }));
  const finished = sports.filter((s) => s.status === 'final').length;
  const busiest = stats.timeline.map((d, i) => ({ ...d, i })).sort((a, b) => b.matches - a.matches || a.i - b.i)[0];
  const live = sports.filter((s) => s.status === 'live').length;
  // The ring's key, spelt out under the number so the colours need no legend.
  const statusParts = [
    { key: 'official' as const, label: 'done', value: finished },
    { key: 'awaiting' as const, label: 'live', value: live },
    { key: 'open' as const, label: 'upcoming', value: sports.length - finished - live },
  ];

  return (
    <div className="space-y-8">
      <ReportSection title="Summary" desc="Where every sport stands right now">
        <KpiRow>
          <Kpi label="Sports" value={sports.length} sub={<StatusSplit parts={statusParts} />}
            visual={<Donut label="Sport status" size={40} thickness={6} parts={statusParts} />} />
          <Kpi label="Finished" value={finished} sub={`${live} in progress`} />
          <Kpi label="Titles decided" value={`${titles}/${draws}`} sub={draws - titles ? `${draws - titles} still open` : 'All decided'} />
          <Kpi label="Official matches" value={`${locked}/${total}`} sub={total ? `${Math.round((locked / total) * 100)}% complete` : undefined} />
          <Kpi label="Awaiting lock" value={awaiting} sub="played, not yet official" />
          <Kpi label={topKpi.label} value={topKpi.value} sub={topKpi.sub} />
        </KpiRow>
        <EventProgress sports={sports} onPick={onPick} />
      </ReportSection>

      <ReportSection title="Balance" desc="How evenly each sport was fought">
        <CompetitiveBalance sports={sports} orgs={stats.organisations} onPick={onPick} />
      </ReportSection>

      <ReportSection title="Schedule" desc="How the matches were spread over the event">
        <div>
          <Visual icon={<CalendarDays size={16} />} title="The event's rhythm" subtitle="Official matches played on each match day"
            footer={busiest ? <span className="text-slate-500 dark:text-slate-400">Busiest day: <b className="font-semibold text-slate-700 dark:text-slate-200">day {busiest.i + 1} ({dayLabel(busiest.date)})</b> with {plural(busiest.matches, 'match', 'matches')}, about {Math.round((busiest.matches / (locked || 1)) * 100)}% of the event.</span> : undefined}>
            {stats.timeline.length < 2
              ? <p className="py-6 text-center text-xs text-slate-400">Shows once official results span two match days.</p>
              : <LineChart unit="matches" height={220} x={stats.timeline.map((d, i) => ({ label: `Day ${i + 1}`, sub: dayLabel(d.date) }))}
                  series={[{ id: 'matches', label: 'Matches', values: stats.timeline.map((d) => d.matches), key: 'cat1', emphasis: true }]} />}
          </Visual>
        </div>
      </ReportSection>

      <ReportSection title="Standouts" desc="Who is dominating, who has not lost, and the most one-sided results">
        <div className="grid gap-4 md:grid-cols-2">
          {only
            ? <LeaderCard title={`Most ${only.noun} ${scoreVerb} in ${only.name}`} hint={`Totals from official matches; walkovers don't count. Level totals go to fewer matches; still level, they share it.`}
                rows={scoreRows} onPick={onOrg} empty={`No ${only.noun} ${scoreVerb} yet`} />
            : <LeaderCard title="Top on wins, most sports" hint="Sports where the side has the most match wins (not titles). Level wins go to fewer matches; still level, they share it." rows={toppedRows} onPick={onOrg} empty="No wins yet" />}
          <UnbeatenCard orgs={stats.organisations} onOrg={onOrg} />
        </div>
        <BiggestWins sports={sports} />
      </ReportSection>

      <ReportSection title="Leaders by sport" desc="The top players, or sides, in every sport">
        <Leaders sports={sports} entrants={entrants} onOrg={onOrg} onPick={onPick} />
      </ReportSection>

    </div>
  );
}
