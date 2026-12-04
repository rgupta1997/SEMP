import { BarChart3, Building2, ChevronRight, Crown, Flame, Sparkles, Trophy, Users } from 'lucide-react';
import { STATS_LEADER_CARD_ROWS, STATS_MIN_MATCHES_FOR_RATE, type EventStats, type EventStatsSport, type EventStatsSportStatus } from '@semp/shared';
import { EmptyState, cn } from '../../../components/ui';
import { RankBadge } from '../../../components/RankBadge';
import { useUrlState } from '../../../components/primitives';
import { ViewTabs } from '../../schedule/ScheduleParts';
import { CARD, CardHead, FactsCard, HEAD_CELL, LeaderCard, MUTED, ROW_BTN, num, plural, sharedRanks, type LeaderRow } from './parts';

// All sports at once: where each stands, titles, results awaiting the lock, the
// sides and players on top. Picking a sport opens its full page.

const STATUS: Record<EventStatsSportStatus, { label: string; tone: string }> = {
  final: { label: 'Final', tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' },
  live: { label: 'In progress', tone: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' },
  upcoming: { label: 'Not started', tone: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' },
};
// The unbeaten card lists this many; the hint gives the full count.
const UNBEATEN_SHOWN = 5;
const STATUS_ORDER: Record<EventStatsSportStatus, number> = { live: 0, final: 1, upcoming: 2 };
// Sport, then Teams Athletes Official Avg Awaiting Draws, Top side, Leader.
const GRID = { gridTemplateColumns: 'minmax(0,1.2fr) repeat(2, 3.25rem) 5rem 5.5rem repeat(2, 3.25rem) minmax(0,1fr) minmax(0,1.3fr) 1rem' };

const avgOf = (s: EventStatsSport) => (s.locked ? num(Math.round((s.scored / s.locked) * 10) / 10) : '-');
const margin = (s: EventStatsSport) => (s.biggest_win ? Math.abs(s.biggest_win.home_score - s.biggest_win.away_score) : 0);

function StatusChip({ s }: { s: EventStatsSport }) {
  const st = STATUS[s.status];
  return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold', st.tone)}>{st.label}</span>;
}

/** Official, awaiting the lock and still to play, one stacked bar per sport. */
function Progress({ sports, onPick }: { sports: EventStatsSport[]; onPick: (id: string) => void }) {
  const rows = [...sports].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.locked / (b.total || 1) - a.locked / (a.total || 1) || a.name.localeCompare(b.name));
  return (
    <section className={CARD}>
      <CardHead icon={<BarChart3 size={16} />} title="Progress by sport" />
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-3 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-400" />Official</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-400" />Awaiting lock</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-slate-200 dark:bg-slate-700" />To play</span>
      </div>
      <ul className="p-2">
        {rows.map((s) => {
          const w = (n: number) => `${s.total ? (n / s.total) * 100 : 0}%`;
          return (
            <li key={s.sport_id}>
              <button type="button" onClick={() => onPick(s.sport_id)} title={`${s.locked} official, ${s.awaiting} awaiting lock, ${s.total - s.locked - s.awaiting} to play`}
                className="grid w-full grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)_3.5rem] items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <span aria-hidden>{s.icon || '🏅'}</span><span className="truncate">{s.name}</span>
                </span>
                <span className="flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <span className="h-full bg-brand-600 dark:bg-brand-400" style={{ width: w(s.locked) }} />
                  <span className="h-full bg-amber-400" style={{ width: w(s.awaiting) }} />
                </span>
                <span className="text-right text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300">{s.locked}/{s.total}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Titles({ sports }: { sports: EventStatsSport[] }) {
  const titles = sports.flatMap((s) => s.champions.map((c) => ({ ...c, sport: s.name, icon: s.icon })));
  const open = sports.reduce((n, s) => n + s.draws, 0) - titles.length;
  return (
    <section className={CARD}>
      <CardHead icon={<Crown size={16} />} title="Titles decided" action={<span className={cn('ml-auto', MUTED)}>{titles.length} won · {open} open</span>} />
      {titles.length === 0 ? (
        <EmptyState bare compact icon={<Crown size={22} />} title="No titles yet" description="A title shows once its final is locked." />
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {titles.map((t) => (
            <li key={t.draw_id} className="flex items-center gap-2.5 px-4 py-2">
              <span className="text-lg" aria-hidden>{t.icon || '🏅'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100">🏆 {t.team}</span>
                <span className={cn('block truncate', MUTED)}>{[t.sport === t.draw ? t.sport : `${t.sport} · ${t.draw}`, t.runner_up ? `beat ${t.runner_up}` : null].filter(Boolean).join(' · ')}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Compared({ sports, onPick }: { sports: EventStatsSport[]; onPick: (id: string) => void }) {
  const desk = 'hidden items-center gap-x-2 lg:grid';
  return (
    <section className={CARD}>
      <CardHead icon={<Trophy size={16} />} title="Sports compared" action={<span className={cn('ml-auto', MUTED)}>Tap one for its full stats</span>} />
      <div className={cn(desk, HEAD_CELL, 'px-4 py-2')} style={GRID}>
        <span>Sport</span>
        {['Teams', 'Athl.', 'Official', 'Avg score', 'To lock', 'Draws'].map((h) => <span key={h} className="text-center">{h}</span>)}
        <span>Top side</span><span>Leader</span><span />
      </div>
      <ul>
        {sports.map((s) => {
          const lead = s.boards[0]?.leaders[0];
          return (
            <li key={s.sport_id} className="border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => onPick(s.sport_id)} className={cn(ROW_BTN, 'text-sm')}>
                <span className={cn(desk, 'px-4 py-2.5')} style={GRID}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden>{s.icon || '🏅'}</span>
                    <span className="truncate font-semibold text-slate-800 dark:text-slate-100">{s.name}</span>
                    <StatusChip s={s} />
                  </span>
                  {[s.teams, s.athletes].map((n, i) => <span key={i} className="text-center tabular-nums text-slate-500">{n}</span>)}
                  <span className="text-center tabular-nums text-slate-600 dark:text-slate-300">{s.locked}/{s.total}</span>
                  <span className="text-center tabular-nums text-slate-700 dark:text-slate-200" title={`${s.noun} per official match, both sides`}>{avgOf(s)} <span className="text-[10px] text-slate-400">{s.noun}</span></span>
                  <span className={cn('text-center tabular-nums', s.awaiting ? 'font-bold text-amber-600 dark:text-amber-400' : 'text-slate-500')} title="Played, awaiting the lock">{s.awaiting}</span>
                  <span className="text-center tabular-nums text-slate-500">{s.drawn}</span>
                  <span className="truncate text-xs text-slate-600 dark:text-slate-300">{s.top_sides[0] ? <><span className="font-semibold">{s.top_sides[0].name}</span> · {s.top_sides[0].won}W</> : <span className="text-slate-300 dark:text-slate-600">-</span>}</span>
                  <span className="truncate text-xs text-slate-600 dark:text-slate-300">{lead ? <><span className="font-semibold">{lead.name}</span> · {num(lead.value)} {s.boards[0].short}</> : <span className="text-slate-300 dark:text-slate-600">-</span>}</span>
                  <ChevronRight size={15} className="text-slate-400" />
                </span>
                <span className="flex items-center gap-2.5 px-3 py-2.5 lg:hidden">
                  <span className="text-lg" aria-hidden>{s.icon || '🏅'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="truncate font-semibold text-slate-800 dark:text-slate-100">{s.name}</span><StatusChip s={s} /></span>
                    <span className={cn('block truncate', MUTED)}>
                      {[`${s.locked}/${s.total} official`, s.awaiting ? `${s.awaiting} to lock` : null, s.locked ? `${avgOf(s)} ${s.noun} a match` : null, s.top_sides[0] ? `top: ${s.top_sides[0].name}` : null].filter(Boolean).join(' · ')}
                    </span>
                    {lead && <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{s.boards[0].label}: {lead.name} ({num(lead.value)})</span>}
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-slate-400" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">
        Official results only. Avg score adds both sides. To lock: played, waiting to be made official.
      </p>
    </section>
  );
}

function BiggestWins({ sports }: { sports: EventStatsSport[] }) {
  const rows = sports.filter((s) => s.biggest_win).sort((a, b) => margin(b) - margin(a));
  return (
    <section className={CARD}>
      <CardHead icon={<Flame size={16} />} title="Biggest win in each sport" />
      {rows.length === 0 ? <EmptyState bare compact icon={<Flame size={22} />} title="No wins yet" description="Shows once results are locked." /> : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((s) => {
            const b = s.biggest_win!;
            const homeWon = b.home_score > b.away_score;
            return (
              <li key={s.sport_id} className="flex items-center gap-2.5 px-4 py-2">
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
      )}
    </section>
  );
}

type LeaderView = 'players' | 'orgs';

/** Top three per sport: players on the headline stat, or sides on official wins. */
function Leaders({ sports, entrants, onPlayer, onOrg, onPick }: {
  sports: EventStatsSport[]; entrants: string; onPlayer: (id: string) => void; onOrg: (id: string) => void; onPick: (id: string) => void;
}) {
  const [view, setView] = useUrlState<LeaderView>('lv', 'players');
  const orgs = view === 'orgs';
  const shown = sports.filter((s) => (orgs ? s.top_sides.length > 0 : !!s.boards[0]));
  const row = (key: string, rank: number, onClick: () => void, name: string, sub: string | null, value: string) => (
    <li key={key}>
      <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
        <RankBadge pos={rank} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{name}</span>
          {sub && <span className="block truncate text-[11px] text-slate-400">{sub}</span>}
        </span>
        <span className="text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{value}</span>
      </button>
    </li>
  );
  return (
    <section className={CARD}>
      <CardHead icon={<Sparkles size={16} />} title="Leaders by sport"
        action={<span className="ml-auto"><ViewTabs size="sm" value={view} onChange={setView} options={[{ value: 'players', label: 'Players', icon: Users }, { value: 'orgs', label: entrants, icon: Building2 }]} /></span>} />
      <p className={cn('px-4 pt-2.5', MUTED)}>{orgs ? 'Ranked by official wins, then fewer matches. Level sides share a rank.' : "Ranked on each sport's headline stat. Level players share a rank."}</p>
      {shown.length === 0 ? (
        <EmptyState bare compact icon={<Sparkles size={22} />} title={orgs ? 'No wins yet' : 'No player stats yet'} description="Leaders show once results are locked." />
      ) : (
        <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((s) => {
            const players = s.boards[0]?.leaders.slice(0, STATS_LEADER_CARD_ROWS) ?? [];
            // Sides share a rank on equal wins and matches; players on an equal value.
            const ranks = orgs ? sharedRanks(s.top_sides.map((t) => `${t.won}|${t.played}`)) : sharedRanks(players.map((l) => l.value));
            return (
            <div key={s.sport_id} className="min-w-0 rounded-xl border border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => onPick(s.sport_id)} className="flex w-full items-center gap-2 px-3 pt-2.5 text-left">
                <span aria-hidden>{s.icon || '🏅'}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-slate-700 hover:underline dark:text-slate-200">{s.name}</span>
                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{orgs ? 'Wins' : s.boards[0].label}</span>
              </button>
              <ol className="px-1.5 pb-1.5 pt-1">
                {orgs
                  ? s.top_sides.map((t, i) => row(t.entity_id, ranks[i], () => onOrg(t.entity_id), t.name, `won ${t.won} of ${plural(t.played, 'match', 'matches')}${t.drawn ? `, ${t.drawn} drawn` : ''}`, String(t.won)))
                  : players.map((l, i) => row(l.user_id, ranks[i], () => onPlayer(l.user_id), l.name, l.team, `${num(l.value)}${s.boards[0].percent ? '%' : ''}`))}
              </ol>
            </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function SportsOverview({ stats, entrants, onPick, onPlayer, onOrg }: {
  stats: EventStats; entrants: string; onPick: (id: string) => void; onPlayer: (id: string) => void; onOrg: (id: string) => void;
}) {
  const sports = stats.sports;
  const draws = sports.reduce((n, s) => n + s.draws, 0);
  const titles = sports.reduce((n, s) => n + s.champions.length, 0);
  const locked = sports.reduce((n, s) => n + s.locked, 0);
  const total = sports.reduce((n, s) => n + s.total, 0);
  const awaiting = sports.reduce((n, s) => n + s.awaiting, 0);
  // Sides that top the most sports on wins.
  const topped = new Map<string, { name: string; sports: string[] }>();
  for (const s of sports) if (s.top_sides[0]) {
    const lead = s.top_sides[0];
    const t = topped.get(lead.entity_id) ?? { name: lead.name, sports: [] };
    t.sports.push(s.name); topped.set(lead.entity_id, t);
  }
  // Sides with no losses in a sport; across sports they can't be ranked, only listed.
  const unbeaten: LeaderRow[] = stats.organisations.flatMap((o) => o.sports
    .filter((sp) => sp.played >= STATS_MIN_MATCHES_FOR_RATE && sp.lost === 0)
    .map((sp) => ({ o, sp })))
    .sort((a, b) => b.sp.played - a.sp.played || b.sp.won - a.sp.won || a.sp.name.localeCompare(b.sp.name))
    .map(({ o, sp }) => ({ id: `${o.entity_id}|${sp.sport_id}`, name: o.short || o.name, sub: `${sp.icon || '🏅'} ${sp.name}`, value: `${sp.won}-${sp.drawn}-${sp.lost}` }));
  const toppedRows: LeaderRow[] = [...topped].sort(([, a], [, b]) => b.sports.length - a.sports.length || a.name.localeCompare(b.name))
    .slice(0, STATS_LEADER_CARD_ROWS).map(([id, t]) => ({ id, name: t.name, sub: t.sports.join(', '), value: plural(t.sports.length, 'sport') }));
  const top = (rows: Array<{ s: EventStatsSport; v: number; value: string; sub: string; label?: string }>): LeaderRow[] =>
    rows.filter((r) => r.v > 0).sort((a, b) => b.v - a.v || a.s.name.localeCompare(b.s.name)).slice(0, STATS_LEADER_CARD_ROWS)
      .map((r) => ({ id: r.s.sport_id, name: r.label ?? `${r.s.icon || '🏅'} ${r.s.name}`, sub: r.sub, value: r.value }));

  return (
    <div className="space-y-5">
      <FactsCard figures={[
        ['Sports', sports.length],
        ['Finished', sports.filter((s) => s.status === 'final').length],
        ['In progress', sports.filter((s) => s.status === 'live').length],
        ['Titles decided', `${titles}/${draws}`],
        ['Official matches', `${locked}/${total}`],
        ['Awaiting lock', awaiting],
      ]} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <LeaderCard title="Leading the most sports" hint="Side with the most wins in a sport leads it; count of sports led." rows={toppedRows} onPick={onOrg} empty="No wins yet" />
        <LeaderCard title="Unbeaten so far" ranked={false} onPick={(k) => onOrg(k.split('|')[0])} empty="Every side has lost at least once"
          hint={`No losses in a sport after ${STATS_MIN_MATCHES_FOR_RATE}+ official matches.${unbeaten.length > UNBEATEN_SHOWN ? ` ${unbeaten.length} sides; most matches first.` : ''}`}
          rows={unbeaten.slice(0, UNBEATEN_SHOWN)} />
        <LeaderCard title="Most matches played" hint="Official matches so far." onPick={onPick}
          rows={top(sports.map((s) => ({ s, v: s.locked, value: String(s.locked), sub: `${s.locked} of ${s.total} official` })))} />
        <LeaderCard title="Biggest field" hint="Athletes entered in the sport." onPick={onPick}
          rows={top(sports.map((s) => ({ s, v: s.athletes, value: String(s.athletes), sub: plural(s.teams, 'team') })))} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Progress sports={sports} onPick={onPick} />
        <Titles sports={sports} />
      </div>
      <Compared sports={sports} onPick={onPick} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <BiggestWins sports={sports} />
        <Leaders sports={sports} entrants={entrants} onPlayer={onPlayer} onOrg={onOrg} onPick={onPick} />
      </div>
    </div>
  );
}
