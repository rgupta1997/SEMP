import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Award, BarChart3, Building2, ChevronRight, Grid3x3, Medal, Percent, Radar, Shapes, Star, Swords, TrendingUp, UserCheck, Users } from 'lucide-react';
import {
  STATS_LEADER_CARD_ROWS, STATS_PLAYER_POINTS, WALKOVER_SHORT, formatPoints, rateQualifier, playerPoints,
  type EventStats, type EventStatsChampion, type EventStatsH2H, type EventStatsOrg, type EventStatsPlayer, type OrgStats,
} from '@semp/shared';
import { EmptyState, Skeleton, cn } from '../../../components/ui';
import { PickList } from '../../../components/PickList';
import { useApi } from '../../../lib/hooks';
import { useUrlState } from '../../../components/primitives';
import { RankBadge } from '../../../components/RankBadge';
import { medalCounts, type MedalStandingRow } from '../../../components/StandingsMedalTable';
import { TeamAvatar, TeamChips } from '../../schedule/ScheduleParts';
import {
  sharedRanks, CARD, CardHead, Figure, HEAD_CELL, LINK_CHIP, MUTED, OutcomeChip, ROW_BTN, RecordLine,
  num, plural, winPct, StarIcon, StarName, } from './parts';
import { ChampionsBoard } from './ChampionsBoard';
import { AwardWinners, TitleCabinet } from './OrgHonours';
import { COLUMNS_IN_VIEW, Columns, colouredCount, HBars, Kpi, KpiRow, Legend, LineChart, RadarChart, RESULT_ROWS_IN_VIEW, ReportSection, SERIES, ShareBar, StackedBars, Visual, dayLabel, fadeAfter, growFrom, useSeenOnce, type BarRow, type ColumnBin, type LineSeries, type Series, type SeriesKey, type StackRow } from './report';

// Organisation level: every contingent compared, leaders, head to head, and one in depth.

/** The radar needs this many spokes for its shape to mean anything. */
const RADAR_MIN_SPORTS = 3;
type Medals = { gold: number; silver: number; bronze: number };
const NO_MEDALS: Medals = { gold: 0, silver: 0, bronze: 0 };
const TOP_PLAYERS = 8;
const FORM_SHOWN = 10;
// Entrant, then Teams Athletes P W D L Win% Medals Awards.
const GRID = { gridTemplateColumns: 'minmax(0,1fr) repeat(6, 3rem) 3.5rem 6.5rem 3.5rem 1rem' };

type TitleRow = EventStatsChampion & { sport: string; icon: string | null };
// Rival rows that fit before the list scrolls.
const RIVALS_IN_VIEW = 6;

/** A stat's label after its value: lower case, and singular for exactly one ("1 win", "1 raid point"). */
const statLabel = (label: string, v: number) => { const l = label.toLowerCase(); return v === 1 ? l.replace(/s$/, '') : l; };

function MedalPips({ m }: { m: Medals }) {
  return (
    // Each medal and its count stay together and on one centre line; emoji otherwise sit on their own baseline.
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-bold tabular-nums leading-none text-slate-600 dark:text-slate-300">
      {([['Gold', '🥇', m.gold], ['Silver', '🥈', m.silver], ['Bronze', '🥉', m.bronze]] as const).map(([t, e, n]) => (
        <span key={t} title={t} className="inline-flex items-center gap-0.5"><span className="text-[13px] leading-none" aria-hidden>{e}</span>{n}</span>
      ))}
    </span>
  );
}

/** H2H row from one side's point of view. */
function meetings(h2h: EventStatsH2H[], id: string) {
  return h2h.filter((r) => r.a === id || r.b === id).map((r) => (r.a === id
    ? { rival: r.b, won: r.a_won, lost: r.b_won, drawn: r.drawn }
    : { rival: r.a, won: r.b_won, lost: r.a_won, drawn: r.drawn }));
}

function Comparison({ orgs, medals, entrants }: { orgs: EventStatsOrg[]; medals: Map<string, Medals>; entrants: string }) {
  const desk = 'hidden items-center gap-x-2 lg:grid';
  return (
    <section className={CARD}>
      <CardHead icon={<Building2 size={16} />} title={`${entrants} compared`} />
      {orgs.length === 0 ? (
        <EmptyState bare compact icon={<Building2 size={22} />} title={`No ${entrants.toLowerCase()} yet`} description="They show here once teams are entered." />
      ) : (
        <>
          <div className={cn(desk, HEAD_CELL, 'px-4 py-2')} style={GRID}>
            <span>{entrants.replace(/s$/, '')}</span>
            {['Teams', 'Athl.', 'P', 'W', 'D', 'L', 'Win %'].map((h) => <span key={h} className="text-center">{h}</span>)}
            <span className="text-center">Medals</span><span className="text-center">Awards</span><span />
          </div>
          <ul>
            {orgs.map((o) => {
              const m = medals.get(o.entity_id) ?? NO_MEDALS;
              const pct = winPct(o);
              return (
                <li key={o.entity_id} className="border-t border-slate-100 dark:border-slate-800">
                  <div className="text-sm">
                    <span className={cn(desk, 'px-4 py-2.5')} style={GRID}>
                      <span className="flex min-w-0 items-center gap-2.5">
                        <TeamAvatar name={o.name} short={o.short} size="sm" />
                        <span className="truncate font-semibold text-slate-800 dark:text-slate-100" title={o.name}>{o.name}</span>
                      </span>
                      {[o.teams, o.athletes, o.played].map((n, i) => <span key={i} className="text-center tabular-nums text-slate-500">{n}</span>)}
                      <span className="text-center font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{o.won}</span>
                      <span className="text-center tabular-nums text-slate-500">{o.drawn}</span>
                      <span className="text-center tabular-nums text-rose-600 dark:text-rose-300">{o.lost}</span>
                      <span className="text-center font-bold tabular-nums text-slate-700 dark:text-slate-200">{pct == null ? '-' : `${pct}%`}</span>
                      <span className="text-center"><MedalPips m={m} /></span>
                      <span className="text-center font-bold tabular-nums text-slate-700 dark:text-slate-200">{o.match_awards}</span>
                      <span />
                    </span>
                    <span className="flex items-center gap-2.5 px-3 py-2.5 lg:hidden">
                      <TeamAvatar name={o.name} short={o.short} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{o.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <RecordLine r={o} /><MedalPips m={m} />
                          <span className={MUTED}>{plural(o.athletes, 'athlete')}</span>
                        </span>
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">Records count official results only. Medals come from the standings.</p>
        </>
      )}
    </section>
  );
}

const MEDAL_SERIES: Series[] = [{ key: 'gold', label: 'Gold' }, { key: 'silver', label: 'Silver' }, { key: 'bronze', label: 'Bronze' }];
const RESULT_SERIES: Series[] = [{ key: 'won', label: 'Won' }, { key: 'drawn', label: 'Drawn' }, { key: 'lost', label: 'Lost' }];

function MedalLeaders({ orgs, medals, eventId }: { orgs: EventStatsOrg[]; medals: Map<string, Medals>; eventId: string }) {
  const rows: StackRow[] = orgs.map((o) => ({ o, m: medals.get(o.entity_id) ?? NO_MEDALS }))
    .filter(({ m }) => m.gold + m.silver + m.bronze > 0)
    .sort((a, b) => b.m.gold - a.m.gold || b.m.silver - a.m.silver || b.m.bronze - a.m.bronze || a.o.name.localeCompare(b.o.name))
    .map(({ o, m }) => ({ id: o.entity_id, label: o.short || o.name, parts: [m.gold, m.silver, m.bronze] }));
  return (
    <Visual icon={<Medal size={16} />} title="Medal tally" subtitle="Ordered by golds, then silvers, then bronzes"
      action={<Link to={`/championships/${eventId}/standings?view=medals`} className={LINK_CHIP}>Full table<ChevronRight size={14} /></Link>}>
      <StackedBars rows={rows} series={MEDAL_SERIES} labelWidth="6.5rem" empty="Medals land as finals are locked." />
    </Visual>
  );
}

/** Diverging steps by the row side's share of decided meetings: green wins, grey level, red losses. */
const H2H_STEPS = [
  { min: 0.75, cls: 'bg-[#0aac23] text-white', label: 'Mostly won' },
  { min: 0.5001, cls: 'bg-[#bfe8c5] text-slate-800 dark:bg-[#0aac23]/30 dark:text-slate-100', label: 'Ahead' },
  { min: 0.4999, cls: 'bg-[#efefef] text-slate-700 dark:bg-[#383838] dark:text-slate-100', label: 'Level' },
  { min: 0.25, cls: 'bg-[#f6c4c4] text-slate-800 dark:bg-[#dc3c3d]/30 dark:text-slate-100', label: 'Behind' },
  { min: -1, cls: 'bg-[#dc3c3d] text-white', label: 'Mostly lost' },
];
const h2hStep = (w: number, l: number) => H2H_STEPS.find((s) => (w + l ? w / (w + l) : 0.5) >= s.min)!;
/** A pairing that met once shows that match's score, not a 1-0 record. */

const H2H_LABEL_COL = '10rem';
const H2H_MIN_COL = '4.5rem';
/** Up to this many sides the every-side-vs-every-side matrix fits; past it, a list of the pairings that met. */
const H2H_MATRIX_MAX_SIDES = 12;

type H2HView = 'matrix' | 'standouts' | 'mixed';
/** A few sides fit a matrix; past that, standout matches, plus records when some pairs met more than once. */
const h2hView = (sides: number, h2h: EventStatsH2H[]): H2HView =>
  (sides <= H2H_MATRIX_MAX_SIDES ? 'matrix' : h2h.every((r) => r.match) ? 'standouts' : 'mixed');
const H2H_SECTION: Record<H2HView, { title: string; desc: string }> = {
  matrix: { title: 'Head to head', desc: 'Every pairing that has met, read row against column' },
  standouts: { title: 'Standout matches', desc: 'Each pair of sides met only once, so these are the results that stood out' },
  mixed: { title: 'Head to head', desc: 'Sides that met more than once, and the results that stood out' },
};

/** Every contingent against every other: a matrix for a few sides, the pairings that met for many. */
function HeadToHeadGrid({ orgs, h2h }: { orgs: EventStatsOrg[]; h2h: EventStatsH2H[] }) {
  const view = h2hView(orgs.length, h2h);
  const asList = view !== 'matrix';
  return (
    <Visual icon={view === 'standouts' ? <Swords size={16} /> : <Grid3x3 size={16} />}
      title={view === 'matrix' ? 'Head-to-head matrix' : view === 'standouts' ? 'Closest and biggest results' : 'Head-to-head meetings'}
      subtitle={view === 'matrix'
        ? "Each cell reads across: the row side's wins - losses against the column side"
        : `Closest finishes and most one-sided wins across ${orgs.length} sides. Pick a side to see every match it played.`}
      footer={h2h.length && (!asList || h2h.some((r) => !r.match)) ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {(asList ? (h2h.some((r) => !r.match) ? H2H_STEPS.slice(0, 3) : []) : H2H_STEPS).map((s) => <li key={s.label} className="inline-flex items-center gap-1.5"><span className={cn('h-2.5 w-4 rounded-sm', s.cls)} aria-hidden />{s.label}</li>)}
          {!asList && <li className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden />Not met</li>}
        </ul>
      ) : undefined}>
      {h2h.length === 0 ? (
        <EmptyState bare compact icon={<Grid3x3 size={22} />} title="No meetings yet" description="Shows once two sides have an official result between them." />
      ) : asList ? <HeadToHeadList orgs={orgs} h2h={h2h} /> : <HeadToHeadMatrix orgs={orgs} h2h={h2h} />}
    </Visual>
  );
}

function HeadToHeadMatrix({ orgs, h2h }: { orgs: EventStatsOrg[]; h2h: EventStatsH2H[] }) {
  const cell = (a: string, b: string) => {
    const r = h2h.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (!r) return null;
    return r.a === a ? { w: r.a_won, l: r.b_won, d: r.drawn } : { w: r.b_won, l: r.a_won, d: r.drawn };
  };
  return (
    <div className="-mx-1 overflow-x-auto">
      {/* Fixed layout: every side's column gets the same width; past a few sides it scrolls. */}
      <table className="w-full table-fixed border-separate border-spacing-[2px] text-xs" style={{ minWidth: `calc(${H2H_LABEL_COL} + ${orgs.length} * ${H2H_MIN_COL})` }}>
        <thead>
          <tr>
            <th style={{ width: H2H_LABEL_COL }} />
            {/* Full names, up to two lines, instead of a chopped prefix. */}
            {orgs.map((o) => (
              <th key={o.entity_id} className="px-1 pb-1.5 align-bottom" title={o.name}>
                <span className="line-clamp-2 break-words text-xs font-bold leading-tight text-slate-700 dark:text-slate-200">{o.short || o.name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {orgs.map((row) => (
            <tr key={row.entity_id}>
              <th className="pr-2 text-left">
                <span className="block truncate text-xs font-bold text-slate-800 dark:text-slate-100" title={row.name}>{row.short || row.name}</span>
              </th>
              {orgs.map((col) => {
                if (col.entity_id === row.entity_id) return <td key={col.entity_id} className="rounded-[3px] bg-slate-100 dark:bg-slate-800" />;
                const c = cell(row.entity_id, col.entity_id);
                return (
                  <td key={col.entity_id} className={cn('h-8 rounded-[3px] px-1 text-center font-semibold tabular-nums', c ? h2hStep(c.w, c.l).cls : 'text-slate-300 dark:text-slate-600')}
                    title={c ? `${row.name} vs ${col.name}: ${c.w} won, ${c.l} lost${c.d ? `, ${c.d} drawn` : ''}` : 'Not met yet'}>
                    {c ? `${c.w}-${c.l}` : <span className="mx-auto block h-1.5 w-1.5 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A walkover has no real score; a match entered without one falls back to the result.
const singleScore = (s: { l: number | null; r: number | null; walkover: boolean }) =>
  (s.walkover ? WALKOVER_SHORT : s.l != null && s.r != null ? `${formatPoints(s.l)}-${formatPoints(s.r)}` : '1-0');

/** Matches in each highlight list. */
const H2H_HIGHLIGHTS = 5;

interface Meeting { win: string; lose: string; ls: number | null; rs: number | null; round: string | null; sport: string; at: string | null; walkover: boolean; drawn: boolean }
interface Repeat { l: string; r: string; w: number; lost: number; d: number }

const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };

/**
 * Pairings that met. When pairs met once (a knockout), there is no record to compare, so the card
 * shows the closest and most one-sided matches, and a side's run once one is picked.
 */
function HeadToHeadList({ orgs, h2h }: { orgs: EventStatsOrg[]; h2h: EventStatsH2H[] }) {
  const [side, setSide] = useState('');
  const byId = new Map(orgs.map((o) => [o.entity_id, o]));
  const label = (id: string) => byId.get(id)?.short || byId.get(id)?.name || 'Unknown';
  const name = (id: string) => byId.get(id)?.name ?? label(id);

  const meetings: Meeting[] = [];
  const repeats: Repeat[] = [];
  for (const r of h2h) {
    const aAhead = r.a_won > r.b_won || (r.a_won === r.b_won && label(r.a).localeCompare(label(r.b)) <= 0);
    const m = r.match;
    if (!m) { repeats.push(aAhead ? { l: r.a, r: r.b, w: r.a_won, lost: r.b_won, d: r.drawn } : { l: r.b, r: r.a, w: r.b_won, lost: r.a_won, d: r.drawn }); continue; }
    meetings.push({
      win: aAhead ? r.a : r.b, lose: aAhead ? r.b : r.a, ls: aAhead ? m.a_score : m.b_score, rs: aAhead ? m.b_score : m.a_score,
      round: m.round?.trim() || null, sport: m.sport, at: m.at, walkover: m.walkover, drawn: r.drawn > 0,
    });
  }
  repeats.sort((a, b) => (b.w + b.lost + b.d) - (a.w + a.lost + a.d) || label(a.l).localeCompare(label(b.l)));

  // Margins are compared within a sport's own scale: a 3-0 football win is as one-sided as a 30-point basketball one.
  const scored = meetings.filter((m) => !m.walkover && !m.drawn && m.ls != null && m.rs != null);
  const scaleOf = new Map([...new Set(scored.map((m) => m.sport))].map((sp) => [sp, Math.max(1, median(scored.filter((m) => m.sport === sp).map((m) => m.ls! + m.rs!)))]));
  const gap = (m: Meeting) => (m.ls! - m.rs!) / scaleOf.get(m.sport)!;
  const closest = [...scored].sort((a, b) => gap(a) - gap(b) || (b.ls! + b.rs!) - (a.ls! + a.rs!)).slice(0, H2H_HIGHLIGHTS);
  const closestSet = new Set(closest);
  const biggest = [...scored].filter((m) => !closestSet.has(m)).sort((a, b) => gap(b) - gap(a)).slice(0, H2H_HIGHLIGHTS);
  const sports = new Set(meetings.map((m) => m.sport)).size;
  const roundText = (m: Meeting) => [sports > 1 ? m.sport : null, m.round].filter(Boolean).join(' · ');

  const sides = [...new Set(h2h.flatMap((r) => [r.a, r.b]))].sort((a, b) => label(a).localeCompare(label(b)));
  const picked = sides.includes(side) ? side : '';
  const path = picked ? meetings.filter((m) => m.win === picked || m.lose === picked).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '')) : [];
  const pickedRepeats = picked ? repeats.filter((r) => r.l === picked || r.r === picked) : [];

  const matchRow = (m: Meeting) => (
    <li key={`${m.win}-${m.lose}`} className="grid h-8 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 text-xs" data-qa="h2h-match"
      title={`${name(m.win)} ${m.drawn ? 'drew with' : 'beat'} ${name(m.lose)} ${singleScore({ l: m.ls, r: m.rs, walkover: m.walkover })}${m.round ? ` (${roundText(m)})` : ''}`}>
      <span className="truncate text-right font-bold text-slate-800 dark:text-slate-100">{label(m.win)}</span>
      <span className="min-w-[3.5rem] rounded-md bg-slate-100 px-2 py-1 text-center font-bold tabular-nums text-slate-800 dark:bg-slate-800 dark:text-slate-100">{singleScore({ l: m.ls, r: m.rs, walkover: m.walkover })}</span>
      <span className="truncate text-slate-600 dark:text-slate-300">{label(m.lose)}</span>
      <span className="w-16 truncate text-right text-[11px] text-slate-400 dark:text-slate-500">{roundText(m)}</span>
    </li>
  );
  const repeatRow = (p: Repeat) => (
    <li key={`${p.l}-${p.r}`} className="grid h-8 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-xs"
      title={`${name(p.l)} vs ${name(p.r)}: ${p.w} won, ${p.lost} lost${p.d ? `, ${p.d} drawn` : ''}`}>
      <span className="truncate text-right font-bold text-slate-800 dark:text-slate-100">{label(p.l)}</span>
      <span className={cn('min-w-[3.25rem] rounded-[3px] px-1.5 py-1 text-center font-semibold tabular-nums', h2hStep(p.w, p.lost).cls)}>{p.w}-{p.lost}{p.d ? ` (${p.d}d)` : ''}</span>
      <span className="truncate text-slate-600 dark:text-slate-300">{label(p.r)}</span>
    </li>
  );
  const block = (title: string, hint: string, qa: string, rows: ReactNode[]) => (
    <section className="min-w-0" data-qa={qa}>
      <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">{title} <span className="font-normal text-slate-400">{hint}</span></h4>
      <ul className="mt-1.5 space-y-1">{rows}</ul>
    </section>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-64 max-w-full" data-qa="h2h-side">
          <PickList ariaLabel="Find a side" value={picked} onChange={setSide} placeholder="Find a side…" searchPlaceholder="Search sides"
            options={sides.map((id) => ({ value: id, label: label(id), hint: byId.get(id)?.short ? byId.get(id)?.name : undefined }))} />
        </div>
        {picked && <button type="button" className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400" onClick={() => setSide('')} data-qa="h2h-side-clear">Back to highlights</button>}
      </div>

      {picked ? (
        <div className="space-y-3" data-qa="h2h-path">
          {path.length > 0 && (
            <ol className="space-y-1">
              {path.map((m) => {
                const won = m.win === picked && !m.drawn;
                const result = m.drawn ? 'drew with' : won ? 'beat' : 'lost to';
                const own = singleScore(won || m.drawn ? { l: m.ls, r: m.rs, walkover: m.walkover } : { l: m.rs, r: m.ls, walkover: m.walkover });
                return (
                  <li key={`${m.win}-${m.lose}`} className="grid h-8 grid-cols-[4.5rem_auto_minmax(0,1fr)_auto] items-center gap-3 text-xs">
                    <span className="truncate text-slate-400" title={roundText(m)}>{roundText(m) || '-'}</span>
                    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', m.drawn ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' : won ? 'bg-[#bfe8c5] text-slate-800 dark:bg-[#0aac23]/30 dark:text-slate-100' : 'bg-[#f6c4c4] text-slate-800 dark:bg-[#dc3c3d]/30 dark:text-slate-100')}>{result}</span>
                    <span className="truncate font-semibold text-slate-800 dark:text-slate-100">{label(m.win === picked ? m.lose : m.win)}</span>
                    <span className="font-bold tabular-nums text-slate-700 dark:text-slate-200">{own}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {pickedRepeats.length > 0 && block('Met more than once', 'won-lost', 'h2h-path-repeats', pickedRepeats.map(repeatRow))}
        </div>
      ) : (
        <>
          {scored.length > 0 && (
            <div className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
              {block('Closest matches', 'smallest winning margins', 'h2h-closest', closest.map(matchRow))}
              {biggest.length > 0 && block('Biggest wins', 'most one-sided', 'h2h-biggest', biggest.map(matchRow))}
            </div>
          )}
          {repeats.length > 0 && block('Met more than once', 'won-lost record, the side ahead on the left', 'h2h-repeats', repeats.slice(0, H2H_HIGHLIGHTS * 2).map(repeatRow))}
        </>
      )}
      <p className="text-center text-[11px] text-slate-400">{h2h.length} pairings met, out of {orgs.length} sides</p>
    </div>
  );
}

// Every side gets its own colour on the race, in final order (the same order the dot plot uses); past seven, grey.
const RACE_COLOURS: SeriesKey[] = ['cat1', 'cat2', 'cat3', 'cat4', 'cat5', 'cat6', 'cat7'];

/** Championship points per side after each match day; official wins when the event has no point system. */
function PointsRace({ stats }: { stats: EventStats }) {
  const days = stats.timeline;
  const orgs = stats.organisations;
  const byPoints = days.some((d) => Object.values(d.points ?? {}).some((v) => v !== 0));
  const title = byPoints ? 'The race for points, day by day' : 'The race for wins, day by day';
  if (days.length < 2) {
    return (
      <Visual icon={<TrendingUp size={16} />} title={title}>
        <p className="py-6 text-center text-xs text-slate-400">Shows once official results span two match days.</p>
      </Visual>
    );
  }
  const fmt = (v: number) => String(Math.round(v * 10) / 10);
  const amount = (v: number) => (byPoints ? `${fmt(v)} ${Math.abs(v) === 1 ? 'point' : 'points'}` : plural(v, 'win'));
  // Points arrive as a running total; wins are added up day by day.
  const lines = new Map(orgs.map((o) => {
    let run = 0;
    return [o.entity_id, days.map((d) => (byPoints ? Math.round((d.points[o.entity_id] ?? 0) * 10) / 10 : (run += d.wins[o.entity_id] ?? 0)))];
  }));
  const last = (id: string) => lines.get(id)![days.length - 1];
  const ranked = [...orgs].sort((a, b) => last(b.entity_id) - last(a.entity_id) || a.name.localeCompare(b.name));
  const coloured = colouredCount(ranked.map((o) => last(o.entity_id)), RACE_COLOURS.length);
  const series: LineSeries[] = ranked.map((o, i) => ({
    id: o.entity_id, label: o.short || o.name, values: lines.get(o.entity_id)!, key: i < coloured ? RACE_COLOURS[i] : 'rest', emphasis: i < coloured,
  }));
  // Who led after each day (ties share it), and how often a new side took the lead outright.
  const leaders = days.map((_, i) => {
    const best = Math.max(...series.map((s) => s.values[i]));
    return series.filter((s) => s.values[i] === best).map((s) => s.label);
  });
  let changes = 0;
  for (let i = 1; i < leaders.length; i++) if (leaders[i].length === 1 && leaders[i - 1].length === 1 && leaders[i][0] !== leaders[i - 1][0]) changes += 1;
  // One day's leader in words: a single side, a short tie, or everyone still level.
  const ledAfter = (l: string[], d: number) => (l.length === series.length ? `everyone was level after day ${d + 1}`
    : l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]} were level after day ${d + 1}` : `${l[0]} led after day ${d + 1}`);
  const bigDay = series.flatMap((s) => s.values.map((v, i) => ({ s, n: v - (i ? s.values[i - 1] : 0), i }))).sort((a, b) => b.n - a.n)[0];
  const winner = series[0];

  return (
    <Visual icon={<TrendingUp size={16} />} title={title}
      subtitle={byPoints
        ? `Championship points each side had after every one of the ${days.length} match days, from the event's point system. Hover a day to see the order that day, or a side's name to follow its line.`
        : `No point system is set for this event, so this counts official wins across ${days.length} match days. Hover a day to see the order that day, or a side's name to follow its line.`}
      footer={
        <span className="text-slate-500 dark:text-slate-400">
          {(() => { const t = leaders.slice(0, -1).map(ledAfter).join(', '); return t.charAt(0).toUpperCase() + t.slice(1); })()}
          {leaders.length > 1 ? '; ' : ''}<b className="font-semibold text-slate-700 dark:text-slate-200">{winner.label}</b> finished on top with {amount(winner.values[days.length - 1])}.
          {changes ? ` The outright lead changed hands ${changes === 1 ? 'once' : plural(changes, 'time')}.` : ''}
          {bigDay && bigDay.n > 0 ? ` Best single day: ${bigDay.s.label} with ${amount(bigDay.n)} on day ${bigDay.i + 1}.` : ''}
        </span>
      }>
      <LineChart unit={byPoints ? 'pts' : 'wins'} height={320} series={series} x={days.map((d, i) => ({ label: `Day ${i + 1}`, sub: dayLabel(d.date) }))} />
    </Visual>
  );
}

/** From this many sports the strength map fills the card; fewer keep compact cells instead of stretching. */
const STRENGTH_FILL_FROM = 8;
/** Strength map sizing (px): one sport column and the gap between wrapped tables. */
const STRENGTH_CELL_W = 54;
const STRENGTH_TABLE_GAP = 24;
/** A wrapped table never gets fewer rows than this, so a small event stays one table. */
const STRENGTH_MIN_ROWS = 6;
/** Rows in view before the map scrolls inside the card. */
const STRENGTH_ROWS_IN_VIEW = 12;
const STRENGTH_ROW_H = 34;

/** Splits rows into `n` near-equal runs, in order, so table 1 holds the top sides. */
const chunk = <T,>(rows: T[], n: number) => {
  const size = Math.ceil(rows.length / n);
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
};

/** Every side against every sport: their record, shaded by how much of it they won. */
function StrengthMap({ stats }: { stats: EventStats }) {
  // Sports with no official result yet would only be a column of dots.
  const sports = [...stats.sports].filter((s) => stats.organisations.some((o) => o.sports.some((x) => x.sport_id === s.sport_id && x.played > 0)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const ranked = [...stats.organisations].sort((a, b) => b.won - a.won || a.name.localeCompare(b.name));
  // A row of dots says nothing; those sides are counted under the map instead.
  const orgs = ranked.filter((o) => o.sports.some((x) => x.played > 0));
  const waiting = ranked.length - orgs.length;
  const breadth = orgs.map((o) => {
    const entered = o.sports.filter((s) => s.played > 0);
    return { o, ahead: entered.filter((s) => s.won > s.lost).length, of: entered.length };
  });
  // Only sides that played a fair share of the sports qualify, so one sport won from one entered can't top it.
  const minSports = rateQualifier(breadth.map((b) => b.of));
  const rounded = breadth.filter((b) => b.of >= minSports).sort((a, b) => b.ahead / b.of - a.ahead / a.of || b.of - a.of)[0];

  // A narrow map (few sports, many sides) wraps into side-by-side tables instead of one long column.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const longest = Math.max(0, ...orgs.map((o) => (o.short || o.name).length));
  const nameW = Math.min(160, Math.max(48, longest * 7 + 10));
  const tableW = nameW + sports.length * STRENGTH_CELL_W;
  const fit = width ? Math.floor((width + STRENGTH_TABLE_GAP) / (tableW + STRENGTH_TABLE_GAP)) : 1;
  const tables = chunk(orgs, Math.max(1, Math.min(fit, Math.floor(orgs.length / STRENGTH_MIN_ROWS))));
  const wrapped = tables.length > 1;
  const tallest = tables[0]?.length ?? 0;
  const scrolls = tallest > STRENGTH_ROWS_IN_VIEW;

  const table = (rows: typeof orgs, key: number) => (
    <table key={key} className={cn('border-separate border-spacing-[2px] text-xs', !wrapped && sports.length >= STRENGTH_FILL_FROM ? 'w-full' : 'w-auto')}>
      <thead className={cn(scrolls && 'sticky top-0 z-[1] bg-white dark:bg-slate-900')}>
        <tr>
          <th style={{ width: nameW }} />
          {sports.map((s) => (
            <th key={s.sport_id} className="px-0.5 pb-1 align-bottom font-semibold text-slate-800 dark:text-slate-100" title={s.name}>
              <span className="mx-auto flex w-6 flex-col items-center gap-1">
                <span className="max-h-24 truncate text-xs [writing-mode:vertical-rl] rotate-180">{s.name}</span>
                <span aria-hidden>{s.icon || '🏅'}</span>
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((o) => (
          <tr key={o.entity_id}>
            <th className="whitespace-nowrap pr-2 text-right" style={{ maxWidth: nameW }}>
              <span className="block truncate text-xs font-bold text-slate-800 dark:text-slate-100" title={o.name}>{o.short || o.name}</span>
            </th>
            {sports.map((s) => {
              const r = o.sports.find((x) => x.sport_id === s.sport_id);
              if (!r || !r.played) return <td key={s.sport_id} className="h-8 min-w-[3.25rem] text-center text-slate-300 dark:text-slate-600" title={`${o.name}: ${r ? 'no official result yet' : 'not entered'} in ${s.name}`}><span className="mx-auto block h-1.5 w-1.5 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden /></td>;
              return (
                <td key={s.sport_id} className={cn('h-8 min-w-[3.25rem] rounded-[3px] px-1 text-center font-semibold tabular-nums', h2hStep(r.won, r.lost).cls)}
                  title={`${o.name} in ${s.name}: ${r.won} won, ${r.lost} lost${r.drawn ? `, ${r.drawn} drawn` : ''}`}>
                  {r.won}-{r.lost}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <Visual icon={<Radar size={16} />} title="Strength map: who is good at what"
      subtitle={`Each cell is a side's record in one sport (wins - losses). Green means they won most of their matches there, red means they lost most.${wrapped ? ' Sides run top to bottom, then on to the next column, most wins first.' : ''}`}
      footer={
        <div className="space-y-1.5">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {H2H_STEPS.map((s) => <li key={s.label} className="inline-flex items-center gap-1.5"><span className={cn('h-2.5 w-4 rounded-sm', s.cls)} aria-hidden />{s.label}</li>)}
            <li className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden />Not entered or no result</li>
          </ul>
          {rounded && rounded.of > 0 && (
            <p className="text-slate-500 dark:text-slate-400">
              Most rounded side: <b className="font-semibold text-slate-700 dark:text-slate-200">{rounded.o.short || rounded.o.name}</b>, with a winning record in {rounded.ahead} of the {plural(rounded.of, 'sport')} it played.
            </p>
          )}
          {waiting > 0 && sports.length > 0 && <p className="text-slate-500 dark:text-slate-400" data-qa="strength-waiting">{plural(waiting, 'side')} with no official result yet {waiting === 1 ? 'is' : 'are'} left out.</p>}
        </div>
      }>
      <div ref={box}>
        {sports.length === 0 ? <p className="py-6 text-center text-xs text-slate-400">Shows once a sport has an official result.</p> : (
          <>
            <div className={cn('-mx-1', scrolls ? 'overflow-auto overscroll-contain' : 'overflow-x-auto')}
              style={scrolls ? { maxHeight: STRENGTH_ROWS_IN_VIEW * STRENGTH_ROW_H + 120 } : undefined} data-qa="strength-map">
              <div className="flex items-start" style={{ gap: STRENGTH_TABLE_GAP }}>{tables.map(table)}</div>
            </div>
            {scrolls && <p className="mt-2 text-center text-[11px] text-slate-400">Showing {STRENGTH_ROWS_IN_VIEW} rows of {tallest}, scroll for the rest</p>}
          </>
        )}
      </div>
    </Visual>
  );
}

function Overview({ stats, medals, titles, eventId, entrants }: {
  stats: EventStats; medals: Map<string, Medals>; titles: TitleRow[]; eventId: string; entrants: string;
}) {
  const orgs = stats.organisations;
  const one = entrants.replace(/s$/, '').toLowerCase();
  const bars = (score: (o: EventStatsOrg) => number | null, fmt: (v: number) => string = String, sub?: (o: EventStatsOrg) => string | null, limit = STATS_LEADER_CARD_ROWS): BarRow[] =>
    orgs.map((o) => ({ o, v: score(o) })).filter((x): x is { o: EventStatsOrg; v: number } => x.v != null && x.v > 0)
      .sort((a, b) => b.v - a.v || a.o.name.localeCompare(b.o.name)).slice(0, limit)
      .map(({ o, v }) => ({ id: o.entity_id, label: o.short || o.name, sub: sub ? sub(o) : null, value: v, display: fmt(v) }));
  // Every side as a column, highest first.
  const sideColumns = (v: (o: EventStatsOrg) => number, noun: string): ColumnBin[] => [...orgs]
    .sort((a, b) => v(b) - v(a) || a.name.localeCompare(b.name))
    .map((o) => ({ label: o.short || o.name, value: v(o), tip: `${o.name}: ${plural(v(o), noun)}` }));
  // Athletes with at least one official match, per side.
  const fielded = new Map<string, number>();
  for (const p of stats.players) if (p.entity_id && p.matches > 0) fielded.set(p.entity_id, (fielded.get(p.entity_id) ?? 0) + 1);
  const meetingsTotal = stats.head_to_head.reduce((n, r) => n + r.a_won + r.b_won + r.drawn, 0);
  const medalSum = (m: Medals) => m.gold + m.silver + m.bronze;
  const medalTotal = [...medals.values()].reduce((n, m) => n + medalSum(m), 0);
  const leader = orgs.map((o) => ({ o, m: medals.get(o.entity_id) ?? NO_MEDALS }))
    .sort((a, b) => b.m.gold - a.m.gold || b.m.silver - a.m.silver || b.m.bronze - a.m.bronze)[0];
  const hasLeader = !!leader && medalSum(leader.m) > 0;
  const minRate = rateQualifier(orgs.map((o) => o.played));
  const bestRate = bars((o) => (o.played >= minRate ? winPct(o) : null), (v) => `${v}%`, (o) => plural(o.played, 'match', 'matches'), orgs.length);
  const results: StackRow[] = orgs.filter((o) => o.played > 0)
    .sort((a, b) => b.won - a.won || b.drawn - a.drawn || a.lost - b.lost || a.name.localeCompare(b.name))
    .map((o) => ({ id: o.entity_id, label: o.short || o.name, parts: [o.won, o.drawn, o.lost] }));

  return (
    <div className="space-y-8">
      <ReportSection title="Summary" desc={`How the ${entrants.toLowerCase()} stand on official results`}>
        <KpiRow>
          <Kpi label="Medal leader" value={hasLeader ? (leader.o.short || leader.o.name) : '-'}
            sub={hasLeader ? (
              <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <b className="font-semibold text-slate-700 dark:text-slate-200">{plural(leader.m.gold + leader.m.silver + leader.m.bronze, 'medal')}</b><MedalPips m={leader.m} />
              </span>
            ) : 'No medals yet'} />
          <Kpi label="Best win rate" value={bestRate[0]?.display ?? '-'} sub={bestRate[0] ? `${bestRate[0].label}, ${bestRate[0].sub}` : `Needs ${minRate}+ matches`} />
          <Kpi label="Medals awarded" value={medalTotal} sub={`${plural(titles.length, 'title')} decided`} />
          <Kpi label={`Athletes per ${one}`} value={orgs.length ? num(Math.round((stats.participation.athletes / orgs.length) * 10) / 10) : '-'} sub={`${plural(stats.participation.teams, 'team')} entered`} />
          <Kpi label="Head-to-head results" value={meetingsTotal} sub={`${plural(stats.head_to_head.length, 'pairing')} met`} />
          <Kpi label="Match awards" value={stats.awards.match_awards} sub="won by players" />
        </KpiRow>
      </ReportSection>

      <ReportSection title="Titles and medals" desc="A title is a draw won; medals come from the standings">
        <ChampionsBoard sports={stats.sports} orgs={orgs} />
        <MedalLeaders orgs={orgs} medals={medals} eventId={eventId} />
      </ReportSection>

      <ReportSection title="The race" desc="How the lead was built, one match day at a time">
        <PointsRace stats={stats} />
      </ReportSection>

      <ReportSection title="Results" desc="Team matches across every sport, official results only">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Visual icon={<BarChart3 size={16} />} title="Won, drawn and lost" subtitle="Ordered by wins; the figure at the end is matches played">
            <StackedBars rows={results} series={RESULT_SERIES} labelWidth="6.5rem" maxRows={RESULT_ROWS_IN_VIEW} empty="No official results yet." />
          </Visual>
          <Visual icon={<Percent size={16} />} title="Win rate" subtitle={`Share of matches won; sides with ${minRate}+ matches (half the most played)`}>
            <HBars labelWidth="6.5rem" unit="won" rows={bestRate} maxRows={RESULT_ROWS_IN_VIEW} empty={`Shows once a side has played ${minRate} matches.`} />
          </Visual>
        </div>
      </ReportSection>

      <ReportSection title="Strengths by sport" desc={`Which sports each ${one} won, and where it struggled`}>
        <StrengthMap stats={stats} />
      </ReportSection>

      <ReportSection title="Squads and entries" desc={`How many athletes and sports each ${one} brought, who played, and the awards they won`}>
        <div className="grid gap-4 md:grid-cols-2">
          <Visual icon={<Users size={16} />} title="Squad size" subtitle="Athletes entered by each side">
            <Columns labelAll maxCols={COLUMNS_IN_VIEW} unit="athletes" bins={sideColumns((o) => o.athletes, 'athlete')} />
          </Visual>
          <Visual icon={<UserCheck size={16} />} title="Athletes who played" subtitle="Athletes with at least one official match">
            <Columns labelAll maxCols={COLUMNS_IN_VIEW} unit="athletes" bins={sideColumns((o) => fielded.get(o.entity_id) ?? 0, 'athlete')} empty="No official matches yet" />
          </Visual>
          <Visual icon={<Award size={16} />} title="Match awards" subtitle="Player awards won by each side's athletes">
            <Columns labelAll maxCols={COLUMNS_IN_VIEW} unit="awards" bins={sideColumns((o) => o.match_awards, 'match award')} empty="No awards yet" />
          </Visual>
          <Visual icon={<Shapes size={16} />} title="Sports entered" subtitle={`Out of ${plural(stats.sports.length, 'sport')} on offer`}>
            <Columns labelAll maxCols={COLUMNS_IN_VIEW} unit="sports" bins={sideColumns((o) => o.sports.length, 'sport')} />
          </Visual>
        </div>
      </ReportSection>

      <ReportSection title={H2H_SECTION[h2hView(orgs.length, stats.head_to_head)].title} desc={H2H_SECTION[h2hView(orgs.length, stats.head_to_head)].desc}>
        <HeadToHeadGrid orgs={orgs} h2h={stats.head_to_head} />
      </ReportSection>

      <ReportSection title="Full table" desc={`Every ${one}; open one for its own report`}>
        <Comparison orgs={orgs} medals={medals} entrants={entrants} />
      </ReportSection>
    </div>
  );
}

/** A side's top players: points split into where they came from (awards, wins) as one stacked bar each. */
function TopPlayers({ top, total, onPlayers }: { top: EventStatsPlayer[]; total: number; onPlayers: () => void }) {
  const [ref, seen, reduced] = useSeenOnce<HTMLOListElement>();
  const max = Math.max(1, ...top.map(playerPoints));
  const ranks = sharedRanks(top.map((x) => `${playerPoints(x)}|${x.awards}`));
  const seriesLegend: Series[] = [{ key: 'gold', label: `Award points (${STATS_PLAYER_POINTS.award} each)` }, { key: 'official', label: `Win points (${STATS_PLAYER_POINTS.win} each)` }];
  return (
    <Visual icon={<Star size={16} />} title="Top players"
      subtitle={<>Points = <b className="font-semibold text-slate-700 dark:text-slate-200">match awards × {STATS_PLAYER_POINTS.award} + wins × {STATS_PLAYER_POINTS.win}</b>. Ties go to more awards, then fewer matches. Each bar shows where a player's points came from.</>}
      action={<button type="button" onClick={onPlayers} className={LINK_CHIP}>All {plural(total, 'player')}<ChevronRight size={14} /></button>}>
      {top.length === 0 ? (
        <EmptyState bare compact icon={<Users size={22} />} title={total ? 'No points yet' : 'No players yet'}
          description={total ? 'Players show here once they win an official match or a match award.' : 'Squad members show here once teams are entered.'} />
      ) : (
        <>
          <Legend series={seriesLegend} className="mb-3" />
          <ol ref={ref} className="space-y-1">
            {top.map((p, i) => {
              const awardPts = p.awards * STATS_PLAYER_POINTS.award;
              const winPts = p.wins * STATS_PLAYER_POINTS.win;
              const pts = playerPoints(p);
              return (
                <li key={p.user_id}>
                  <div
                    title={`${p.name}: ${pts} points = ${plural(p.awards, 'award')} × ${STATS_PLAYER_POINTS.award} + ${plural(p.wins, 'win')} × ${STATS_PLAYER_POINTS.win}, in ${plural(p.matches, 'match', 'matches')}. Sports: ${p.sports.join(', ')}`}
                    className="grid w-full grid-cols-[1.75rem_minmax(0,1fr)_3rem] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 text-left sm:grid-cols-[1.75rem_minmax(0,15rem)_minmax(0,1fr)_3rem]">
                    <span className="col-start-1 row-start-1 flex justify-center"><RankBadge pos={ranks[i]} /></span>
                    <span className="col-start-2 row-start-1 min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                      <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{plural(p.matches, 'match', 'matches')} · {p.sports.join(', ')}</span>
                    </span>
                    {/* Award points then win points, on one scale for every row. */}
                    <span className="col-span-3 col-start-1 row-start-2 flex h-5 min-w-0 items-center sm:col-span-1 sm:col-start-3 sm:row-start-1">
                      <span className="flex h-full gap-[2px] overflow-hidden rounded-r-[4px]" style={{ width: `${(pts / max) * 100}%`, ...growFrom('x', 'left', seen, reduced, i) }}>
                        {awardPts > 0 && (
                          <span className={cn('flex min-w-0 items-center justify-center text-[10px] font-bold tabular-nums', SERIES.gold.fill, SERIES.gold.ink)} style={{ flexGrow: awardPts, flexBasis: 0 }}>
                            <span className="truncate px-1" style={fadeAfter(seen, reduced, i)}>{p.awards} {p.awards === 1 ? 'award' : 'awards'}</span>
                          </span>
                        )}
                        {winPts > 0 && (
                          <span className={cn('flex min-w-0 items-center justify-center text-[10px] font-bold tabular-nums', SERIES.official.fill, SERIES.official.ink)} style={{ flexGrow: winPts, flexBasis: 0 }}>
                            <span className="truncate px-1" style={fadeAfter(seen, reduced, i)}>{p.wins}W</span>
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="col-start-3 row-start-1 text-right sm:col-start-4">
                      <span className="block text-base font-bold leading-none tabular-nums text-slate-900 dark:text-white">{pts}</span>
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">pts</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Visual>
  );
}

/** A side's win rate in every sport it played, as a radar shape, against the field's average win rate per sport. */
function StrengthProfile({ org, stats, sports }: { org: EventStatsOrg; stats: EventStats; sports: OrgStats['sports'] | null }) {
  const played = (sports ?? []).filter((s) => s.played > 0).sort((a, b) => a.name.localeCompare(b.name));
  // The field: every side that played the sport, each side's win rate counted once.
  const field = (sportId: string) => {
    const rates = stats.organisations.map((o) => o.sports.find((x) => x.sport_id === sportId))
      .filter((x): x is NonNullable<typeof x> => !!x && x.played > 0).map((x) => (x.won / x.played) * 100);
    return rates.length ? rates.reduce((n, v) => n + v, 0) / rates.length : 0;
  };
  const mine = played.map((s) => (s.won / s.played) * 100);
  const avg = played.map((s) => field(s.sport_id));
  const gaps = played.map((s, i) => ({ s, mine: mine[i], avg: avg[i], gap: mine[i] - avg[i] })).sort((a, b) => b.gap - a.gap);
  const best = gaps[0];
  const worst = gaps[gaps.length - 1];
  const name = org.short || org.name;
  return (
    <Visual icon={<Radar size={16} />} title={`${name}'s record by sport`}
      subtitle={`How often ${name} won in each sport it played, against all opponents combined. Further from the centre means more wins; the dashed line is the average side in that sport.`}
      footer={best && worst && best !== worst ? (
        <span className="text-slate-500 dark:text-slate-400">
          Strongest against the field: <b className="font-semibold text-slate-700 dark:text-slate-200">{best.s.name}</b> ({Math.round(best.mine)}% vs {Math.round(best.avg)}% average).
          {' '}Weakest: <b className="font-semibold text-slate-700 dark:text-slate-200">{worst.s.name}</b> ({Math.round(worst.mine)}% vs {Math.round(worst.avg)}%).
        </span>
      ) : undefined}>
      {!sports ? <Skeleton className="h-72" /> : played.length < RADAR_MIN_SPORTS ? (
        <EmptyState bare compact icon={<Radar size={22} />}
          title={played.length ? `Played ${played.map((s) => s.name).join(' and ')} so far` : 'No official results yet'}
          description={`This compares how often ${name} wins in each sport, so it needs results in ${RADAR_MIN_SPORTS} or more sports. ${played.length ? `${plural(RADAR_MIN_SPORTS - played.length, 'more sport')} to go; the record above covers it until then.` : 'It fills in as matches are locked.'}`} />
      ) : (
        <>
          <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand-600 dark:bg-brand-400" aria-hidden />{name}'s win rate</li>
            <li className="inline-flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-slate-400" aria-hidden />Average side's win rate</li>
          </ul>
          <RadarChart axes={played.map((s, i) => ({ label: `${s.name} (${Math.round(mine[i])}%)`, icon: s.icon }))}
            series={[
              { id: 'mine', label: name, values: mine, tone: 'text-brand-600 dark:text-brand-400' },
              { id: 'avg', label: 'Average side', values: avg, tone: 'text-slate-400 dark:text-slate-500', dashed: true },
            ]} />
        </>
      )}
    </Visual>
  );
}

function OrgDetail({ eventId, org, stats, medals, titles, players, onPlayers }: {
  eventId: string; org: EventStatsOrg; stats: EventStats; medals: Medals; titles: TitleRow[]; players: EventStatsPlayer[];
  onPlayers: () => void;
}) {
  const { data: d } = useApi<OrgStats>(`/championships/${eventId}/stats/organisations/${org.entity_id}`);
  const pct = winPct(org);
  // Points (award 2, win 1); ties go to more awards, then fewer matches, then name.
  // Only players who have earned a point: a list of zeros would rank everyone first.
  const top = players.filter((p) => playerPoints(p) > 0).sort((a, b) => playerPoints(b) - playerPoints(a) || b.awards - a.awards || a.matches - b.matches || a.name.localeCompare(b.name)).slice(0, TOP_PLAYERS);
  const orgName = new Map(stats.organisations.map((o) => [o.entity_id, o]));
  const rivals = meetings(stats.head_to_head, org.entity_id)
    .sort((a, b) => (b.won + b.drawn + b.lost) - (a.won + a.drawn + a.lost) || (b.won - b.lost) - (a.won - a.lost));

  return (
    <div className="space-y-5">
      <section className={cn(CARD, 'p-4')}>
        <div className="flex flex-wrap items-center gap-3">
          <TeamAvatar name={org.name} short={org.short} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-black text-slate-800 dark:text-slate-100">{org.name}</h2>
            <p className={MUTED}>{plural(org.sports.length, 'sport')} · {plural(org.teams, 'team')} · {plural(org.athletes, 'athlete')}</p>
          </div>
          {/* Recent form, oldest to newest. */}
          {d && d.results.length > 0 && (
            <div className="flex items-center gap-1" aria-label="Recent form">
              {d.results.slice(0, FORM_SHOWN).reverse().map((r) => (
                <OutcomeChip key={r.fixture_id} o={r.outcome} title={`${r.sport} vs ${r.opponent}: ${r.own ?? '-'}-${r.against ?? '-'}`} />
              ))}
            </div>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          <Figure label="Played" value={org.played} />
          <Figure label="Won" value={org.won} />
          <Figure label="Drawn · Lost" value={`${org.drawn} · ${org.lost}`} />
          <Figure label="Win rate" value={pct == null ? '-' : `${pct}%`} />
          <Figure label="Longest win run" value={d ? d.longest_win_streak : '-'} />
          <Figure label="Current run" value={d?.current_streak ?? '-'} />
          <Figure label="Medals" value={<MedalPips m={medals} />} />
          <Figure label="Titles · Awards" value={`${titles.length} · ${org.match_awards}`} />
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <StrengthProfile org={org} stats={stats} sports={d?.sports ?? null} />
        <div className="flex flex-col">
          <Visual icon={<Swords size={16} />} flush fill className="flex-1" title={`${org.short || org.name} against each rival`}
            subtitle="Head-to-head results against every side it met, all sports together."
            footer={rivals.length > RIVALS_IN_VIEW ? `${plural(rivals.length, 'side')} met, most meetings first. Scroll for the rest.` : undefined}>
            {rivals.length === 0 ? (
              <EmptyState bare compact icon={<Swords size={22} />} title="No meetings yet" description="Shows once this side has an official result against another." />
            ) : (
              <>
                <div className="px-4 py-2.5"><Legend series={RESULT_SERIES} /></div>
                {/* No height of its own (h-0 grow): the card takes the radar's height, the rows spread evenly over it,
                    and a long list scrolls inside instead of stretching the row. */}
                <div className="h-0 min-h-60 grow overflow-y-auto overscroll-contain">
                <ul className="flex min-h-full flex-col justify-evenly">
                  {rivals.map((r) => {
                    const o = orgName.get(r.rival);
                    const games = r.won + r.lost + r.drawn;
                    return (
                      <li key={r.rival} className="border-t border-slate-100 dark:border-slate-800">
                        <div title={`${o?.name}: won ${r.won}, drew ${r.drawn}, lost ${r.lost}`} className="flex items-center gap-2.5 px-4 py-2.5">
                          <TeamAvatar name={o?.name ?? ''} short={o?.short ?? null} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{o?.short || o?.name}</span>
                              <RecordLine r={{ played: games, won: r.won, drawn: r.drawn, lost: r.lost }} />
                            </span>
                            <ShareBar className="mt-1.5 h-2" series={RESULT_SERIES} parts={[r.won, r.drawn, r.lost]} />
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                </div>
              </>
            )}
          </Visual>

        </div>
      </div>

      <Visual icon={<Star size={16} />} flush title="Star player in each sport" subtitle="This side's top player in every sport, on that sport's key stat">
        {!d ? <div className="p-4"><Skeleton className="h-24" /></div> : (
          <ul className="grid sm:grid-cols-2 lg:grid-cols-3">
            {d.sports.filter((s) => s.star).sort((a, b) => a.name.localeCompare(b.name)).map((s) => (
              <li key={s.sport_id} className="border-b border-r border-slate-100 dark:border-slate-800">
                <div className={cn(ROW_BTN, 'group relative flex items-center gap-3 px-4 py-3')}>
                  <StarIcon icon={s.icon} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-xs font-medium text-slate-500 dark:text-slate-400">{s.name}</span>
                    <StarName star={s.star!} sport={s.name} stat={`${num(s.star!.value)} ${statLabel(s.star!.label, s.star!.value)}`} className="text-[14px]" />
                  </span>
                  <span className="max-w-[5.5rem] shrink-0 text-right leading-none">
                    <b className="block text-xl font-bold tabular-nums text-slate-900 dark:text-white">{num(s.star!.value)}</b>
                    <span className="mt-1 block text-[10.5px] leading-tight text-slate-500 dark:text-slate-400">{statLabel(s.star!.label, s.star!.value)}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Visual>



      <div className="grid gap-5 lg:grid-cols-2">
        <TitleCabinet rows={titles} />
        <AwardWinners awards={d?.awards} sports={stats.sports} />
      </div>

      <TopPlayers top={top} total={players.length} onPlayers={onPlayers} />
    </div>
  );
}

export function OrganisationsTab({ stats, eventId, entrants, onPlayersOf }: {
  stats: EventStats; eventId: string; entrants: string; onPlayersOf: (entityId: string) => void;
}) {
  const [pick, setPick] = useUrlState<string>('org', '');
  const { data } = useApi<{ standings: MedalStandingRow[] }>(`/championships/${eventId}/standings?scope=championship`);
  const medals = useMemo(() => new Map((data?.standings ?? []).map((r) => [r.entity_id, medalCounts(r.detail)])), [data]);
  const titles = useMemo(() => stats.sports.flatMap((s) => s.champions.map((c) => ({ ...c, sport: s.name, icon: s.icon }))), [stats.sports]);
  const org = stats.organisations.find((o) => o.entity_id === pick);
  // One filter picks the side, as on the schedule and results pages; names in the charts are not links.
  const sides = useMemo(() => [...stats.organisations].sort((x, y) => (x.short || x.name).localeCompare(y.short || y.name))
    .map((o) => ({ key: o.entity_id, label: o.short || o.name, full: o.name, logo: null, ids: new Set<string>(), matches: o.played, live: 0 })), [stats.organisations]);

  return (
    <div className="space-y-5">
      <TeamChips sides={sides} value={org ? org.entity_id : ''} onChange={setPick} allLabel={`All ${entrants.toLowerCase()}`} />
      {org ? (
        <OrgDetail key={org.entity_id} eventId={eventId} org={org} stats={stats} medals={medals.get(org.entity_id) ?? NO_MEDALS}
          titles={titles.filter((t) => t.entity_id === org.entity_id)}
          players={stats.players.filter((p) => p.entity_id === org.entity_id)}
          onPlayers={() => onPlayersOf(org.entity_id)} />
      ) : <Overview stats={stats} medals={medals} titles={titles} eventId={eventId} entrants={entrants} />}
    </div>
  );
}
