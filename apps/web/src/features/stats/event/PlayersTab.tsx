import { useMemo } from 'react';
import { ArrowDown, ArrowUp, Sparkles, Users } from 'lucide-react';
import {
  EVENT_STATS_MIN_COHORT, STATS_LEADER_CARD_ROWS, rateQualifier,
  type EventStats, type EventStatsPlayer,
} from '@semp/shared';
import { EmptyState, PILL_PICK, PillPagination, SearchInput, cn } from '../../../components/ui';
import { useTableControls } from '../../../lib/hooks';
import { useUrlState } from '../../../components/primitives';
import { PickList } from '../../../components/PickList';
import { CARD, CardHead, HEAD_CELL, MUTED, Meter, StarName, num, plural } from './parts';
import { PlayerDetail } from './PlayerDetail';
import { Columns, Donut, HBars, Kpi, KpiRow, ReportSection, SERIES, Visual, type BarRow, type SeriesKey } from './report';

// Player level: leaders, each sport's star, award winners, who the athletes are
// (totals only), every player, and one player in depth.

const PAGE_SIZE = 10;
type SortKey = 'name' | 'matches' | 'wins' | 'awards';
const SORTS: Record<SortKey, (a: EventStatsPlayer, b: EventStatsPlayer) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  matches: (a, b) => a.matches - b.matches || b.name.localeCompare(a.name),
  wins: (a, b) => a.wins - b.wins || b.name.localeCompare(a.name),
  awards: (a, b) => a.awards - b.awards || a.wins - b.wins || b.name.localeCompare(a.name),
};
const COLS = 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.5rem_4rem_4.5rem]';

function AwardsCard({ stats, onPlayer }: { stats: EventStats; onPlayer: (id: string) => void }) {
  const a = stats.awards;
  const figures: Array<[string, number]> = [['Match awards', a.match_awards], ['Event awards', a.event_awards], ['Certificates', a.certificates]];
  return (
    <Visual title="Awards" subtitle="Recognition handed out so far; leaders on match awards">
      <dl className="mb-4 grid grid-cols-3 gap-2">
        {figures.map(([label, n]) => (
          <div key={label} className="rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/50">
            <dt className="truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">{n}</dd>
          </div>
        ))}
      </dl>
      <HBars onPick={onPlayer} labelWidth="7.5rem" unit="awards" empty="Player of the Match and other awards count once the match is locked."
        rows={a.leaders.map((l) => ({ id: l.user_id, label: l.name, sub: l.team, value: l.count }))} />
    </Visual>
  );
}

// Equal-width bins for matches per athlete, after a separate "None" bin.
const MATCH_BIN_COUNT = 6;
function matchBins(max: number): Array<[number, number, string]> {
  const width = Math.max(1, Math.ceil(max / MATCH_BIN_COUNT));
  const bins: Array<[number, number, string]> = [[0, 0, 'None']];
  for (let lo = 1; lo <= Math.max(max, 1); lo += width) {
    const hi = lo + width - 1;
    bins.push([lo, hi, width === 1 ? String(lo) : `${lo}-${hi}`]);
  }
  return bins;
}
const GENDER_KEYS: SeriesKey[] = ['cat1', 'cat2', 'cat3'];
// Gender and age sit side by side at one height: the donut's size, and the age plot plus its label row.
const ATHLETE_PANEL_H = 120;
const AGE_LABEL_ROW = 20;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** How much athletes played (histogram) and how many sports each took on (donut). */
function Workload({ stats }: { stats: EventStats }) {
  const players = stats.players;
  const counts = matchBins(Math.max(0, ...players.map((p) => p.matches))).map(([lo, hi, label]) => ({ label, value: players.filter((p) => p.matches >= lo && p.matches <= hi).length }));
  const bins = counts.map((b) => ({ ...b, tip: `${b.label === 'None' ? 'No official match yet' : `${b.label} ${b.label === '1' ? 'match' : 'matches'}`}: ${plural(b.value, 'athlete')}` }));
  const peak = bins.filter((b) => b.label !== 'None').sort((a, b) => b.value - a.value)[0];
  const none = counts[0].value;
  const med = median(players.filter((p) => p.matches > 0).map((p) => p.matches));
  const one = players.filter((p) => p.sports.length <= 1).length;
  const two = players.filter((p) => p.sports.length === 2).length;
  const more = players.filter((p) => p.sports.length > 2).length;
  const multiPct = players.length ? Math.round(((two + more) / players.length) * 100) : 0;
  const parts = [
    { key: 'seq1' as const, label: 'Played 1 sport only', value: one },
    { key: 'seq2' as const, label: 'Played 2 sports', value: two },
    { key: 'seq3' as const, label: 'Played 3+ sports', value: more },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Visual title="How many matches did athletes play?" subtitle="Athletes grouped by official matches played, in equal-width bands"
        footer={players.length ? (
          <span className="text-slate-500 dark:text-slate-400">
            {peak && <>The most common load was <b className="font-semibold text-slate-700 dark:text-slate-200">{peak.label} {peak.label === '1' ? 'match' : 'matches'}</b> ({plural(peak.value, 'athlete')}). </>}
            {med != null && `Those who played, played ${num(med)} matches at the median. `}
            {none ? `${plural(none, 'athlete')} in a squad never played an official match.` : 'Every athlete in a squad played.'}
          </span>
        ) : undefined}>
        <Columns touching fill unit="athletes" height={170} bins={bins} empty="Shows once squads are entered." />
      </Visual>
      <Visual title="How many athletes played more than one sport?" subtitle="Every athlete at the event, grouped by how many different sports they entered"
        footer={players.length ? (
          <span className="text-slate-500 dark:text-slate-400">
            <b className="font-semibold text-slate-700 dark:text-slate-200">{two + more} of {players.length} athletes ({multiPct}%)</b> played more than one sport{more ? `, and ${more} of them played three or more` : ''}.
          </span>
        ) : undefined}>
        <div className="flex flex-wrap items-center justify-center gap-6 py-2">
          <Donut label="Sports per athlete" size={150} thickness={22} center={`${multiPct}%`} sub="2+ sports" parts={parts} />
          <ul className="space-y-2 text-xs">
            {parts.map((p) => (
              <li key={p.key} className="flex items-center gap-2">
                <span className={cn('h-3 w-3 rounded-sm', SERIES[p.key].fill)} aria-hidden />
                <span className="w-32 text-slate-600 dark:text-slate-300">{p.label}</span>
                <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{p.value}</span>
                <span className="w-9 text-right tabular-nums text-slate-400">{players.length ? Math.round((p.value / players.length) * 100) : 0}%</span>
              </li>
            ))}
          </ul>
        </div>
      </Visual>
    </div>
  );
}

function AthletesCard({ stats }: { stats: EventStats }) {
  const p = stats.people;
  const athletes = stats.participation.athletes;
  // Same height as the chart it stands in for, so side-by-side panels line up.
  const hidden = (answered: number, height = ATHLETE_PANEL_H) => (
    <div className="grid place-items-center rounded-xl border border-dashed border-slate-200 px-4 text-center dark:border-slate-700" style={{ minHeight: height }}>
      <div className="w-full max-w-56 space-y-2">
        <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Needs {EVENT_STATS_MIN_COHORT} answers to show</p>
        <Meter done={Math.min(answered, EVENT_STATS_MIN_COHORT)} total={EVENT_STATS_MIN_COHORT} title={`${answered} of ${EVENT_STATS_MIN_COHORT} answers needed`} />
        <p className={MUTED}>{answered} of {EVENT_STATS_MIN_COHORT} so far</p>
      </div>
    </div>
  );
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  // Everyone is in the ring: those who never picked a gender show as a grey "Not given" slice, so shares are of the whole field.
  const answered = (p.gender.split ?? []).map((g, i) => ({ key: GENDER_KEYS[i] ?? 'rest', label: g.label, value: g.count }));
  const lead = [...answered].sort((a, b) => b.value - a.value)[0];
  const genders = athletes > p.gender.answered ? [...answered, { key: 'rest' as SeriesKey, label: 'Not given', value: athletes - p.gender.answered }] : answered;
  const head = (title: string, note?: React.ReactNode) => (
    <h4 className="mb-3 flex items-baseline justify-between gap-2 text-[13px] font-semibold text-slate-700 dark:text-slate-200">{title}{note && <span className={cn('font-normal', MUTED)}>{note}</span>}</h4>
  );
  const subtitle = `${plural(athletes, 'athlete')}; totals only, never shown against a name`;
  // Nothing to show yet: one empty state for the card, not three loose lines.
  if (!p.gender.split && !p.age.bands && !p.states.top) {
    const rows = [['Gender', p.gender.answered], ['Age', p.age.answered], ['Home state', p.states.answered]] as const;
    return (
      <Visual title="Who the athletes are" subtitle={subtitle}>
        <div className="mx-auto flex max-w-sm flex-col items-center py-4 text-center">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500"><Users size={18} aria-hidden /></span>
          <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">Not enough answers yet</p>
          <p className={cn('mt-1', MUTED)}>Each one shows once {EVENT_STATS_MIN_COHORT} athletes have added it to their profile.</p>
          <ul className="mt-4 w-full space-y-2.5">
            {rows.map(([label, n]) => (
              <li key={label} className="grid grid-cols-[6rem_minmax(0,1fr)_3.5rem] items-center gap-3 text-xs">
                <span className="text-left font-medium text-slate-600 dark:text-slate-300">{label}</span>
                <Meter done={Math.min(n, EVENT_STATS_MIN_COHORT)} total={EVENT_STATS_MIN_COHORT} title={`${n} of ${EVENT_STATS_MIN_COHORT} answers needed`} />
                <span className="text-right tabular-nums text-slate-500 dark:text-slate-400">{n} of {EVENT_STATS_MIN_COHORT}</span>
              </li>
            ))}
          </ul>
        </div>
      </Visual>
    );
  }
  return (
    <Visual title="Who the athletes are" subtitle={subtitle}>
      <div className="grid gap-6 sm:grid-cols-2">
        <div className="min-w-0">
          {head('Gender', `${p.gender.answered} of ${athletes} answered`)}
          {p.gender.split ? (
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-5" style={{ height: ATHLETE_PANEL_H }}>
              <Donut label="Gender" size={ATHLETE_PANEL_H} thickness={16} parts={genders}
                center={lead ? `${pct(lead.value, athletes)}%` : undefined} sub={lead?.label.toLowerCase()} />
              <ul className="min-w-0 space-y-2 text-xs">
                {genders.map((g) => (
                  <li key={g.label} className="flex items-center gap-2">
                    <span className={cn('h-2.5 w-2.5 shrink-0 rounded-sm', SERIES[g.key].fill)} aria-hidden />
                    <span className="text-slate-600 dark:text-slate-300">{g.label}</span>
                    <span className="ml-auto font-semibold tabular-nums text-slate-900 dark:text-white">{g.value}</span>
                    <span className="w-9 text-right tabular-nums text-slate-400">{pct(g.value, athletes)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : hidden(p.gender.answered)}
        </div>
        <div className="min-w-0">
          {head('Age', [p.age.median != null ? `Median ${p.age.median}` : null, p.age.answered < athletes ? `${p.age.answered} of ${athletes} answered` : null].filter(Boolean).join(' · ') || undefined)}
          {p.age.bands ? <Columns touching labelAll unit="athletes" height={ATHLETE_PANEL_H - AGE_LABEL_ROW} bins={p.age.bands.map((b) => ({ label: b.label, value: b.count }))} /> : hidden(p.age.answered)}
        </div>
        <div className="min-w-0 border-t border-slate-100 pt-5 sm:col-span-2 dark:border-slate-800">
          {head('Home state', [p.states.distinct ? plural(p.states.distinct, 'state') : null, p.states.answered < athletes ? `${p.states.answered} of ${athletes} answered` : null].filter(Boolean).join(' · ') || undefined)}
          {p.states.top ? (
            <>
              <HBars labelWidth="8.5rem"
                rows={p.states.top.map((s) => ({ id: s.label, label: s.label, value: s.count, display: `${s.count} · ${pct(s.count, p.states.answered)}%` }))} />
              {p.states.answered < athletes && (
                <p className={cn('mt-3', MUTED)}>
                  {plural(athletes - p.states.answered, 'athlete')} haven't added a home state; shares are of the {p.states.answered} who did.
                </p>
              )}
            </>
          ) : hidden(p.states.answered, ATHLETE_PANEL_H * 0.75)}
        </div>
      </div>
    </Visual>
  );
}

/** The best individual in each sport on its main stat (most goals, most points); not the title winners. */
function SportStars({ stats, onPlayer }: { stats: EventStats; onPlayer: (id: string) => void }) {
  const stars = stats.sports.flatMap((s) => (s.star ? [{ s, l: s.star }] : []));
  return (
    <Visual title="Top performer in each sport"
      subtitle="The player with the best figure on each sport's main stat, such as most goals in football or most points in basketball. These are individual leaders, not the title winners.">
      {stars.length === 0 ? (
        <EmptyState bare compact icon={<Sparkles size={22} />} title="No top performers yet" description="Each sport's leader shows once its scored results are locked." />
      ) : (
        <ul className="grid auto-rows-fr gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {stars.map(({ s, l }) => (
            <li key={s.sport_id} className="flex">
              <div className="group relative flex w-full flex-col rounded-lg bg-slate-50 px-4 py-3 text-left transition hover:bg-slate-100 dark:bg-slate-800/40 dark:hover:bg-slate-800/70">
                <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                  <span className="text-sm normal-case" aria-hidden>{s.icon || '🏅'}</span>{s.name}
                </span>
                {/* Name and figure share a line, side and stat the next, so both columns read across. */}
                <span className="mt-1.5 grid flex-1 grid-cols-[minmax(0,1fr)_auto] content-start items-baseline gap-x-3">
                  <StarName star={l} sport={s.name} stat={`${num(l.value)} ${l.label.toLowerCase()}`} onPlayer={onPlayer} showTeam
                    className="col-start-1 row-start-1 !mt-0 text-[15px]" sharedClassName="col-span-2 row-start-3 !mt-2 w-fit" />
                  <span className="col-start-2 row-start-1 text-right text-xl font-bold leading-tight tabular-nums text-slate-900 dark:text-white">{num(l.value)}</span>
                  <span className="col-start-1 row-start-2 truncate text-xs text-slate-500 dark:text-slate-400">{l.team ?? 'No side'}</span>
                  <span className="col-start-2 row-start-2 whitespace-nowrap text-right text-[11px] text-slate-500 dark:text-slate-400">{l.label.toLowerCase()} · {plural(l.matches, 'match', 'matches')}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Visual>
  );
}

function PlayerList({ stats, entrants, onPlayer }: { stats: EventStats; entrants: string; onPlayer: (id: string) => void }) {
  const [org, setOrg] = useUrlState<string>('porg', '');
  const [sport, setSport] = useUrlState<string>('psport', '');
  const rows = useMemo(() => stats.players.filter((p) => (!org || p.entity_id === org) && (!sport || p.sports.includes(sport))), [stats.players, org, sport]);
  const t = useTableControls(rows, { search: (p) => `${p.name} ${p.team ?? ''}`, sorts: SORTS, initialSort: 'awards', initialDir: 'desc', pageSize: PAGE_SIZE });
  // Numbers sort high to low first; names A to Z.
  const sortBy = (k: SortKey) => {
    if (t.sortKey === k) t.setDir(t.dir === 'asc' ? 'desc' : 'asc');
    else { t.setSortKey(k); t.setDir(k === 'name' ? 'asc' : 'desc'); }
  };
  const head = (k: SortKey, label: string, right = false) => (
    <button type="button" onClick={() => sortBy(k)} className={cn('inline-flex items-center gap-1 hover:text-slate-600 dark:hover:text-slate-300', right && 'justify-self-end', t.sortKey === k && 'text-slate-700 dark:text-slate-200')}>
      {label}{t.sortKey === k && (t.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
    </button>
  );
  const orgOptions = [{ value: '', label: `All ${entrants.toLowerCase()}` }, ...stats.organisations.map((o) => ({ value: o.entity_id, label: o.short || o.name, hint: o.short ? o.name : undefined }))];
  const sportOptions = [{ value: '', label: 'All sports' }, ...stats.sports.map((s) => ({ value: s.name, label: s.name, icon: s.icon || '🏅' }))];

  return (
    <section className={CARD}>
      <CardHead icon={<Users size={16} />} title="All players" action={<span className={cn('ml-auto', MUTED)}>{plural(t.total, 'player')}</span>} />
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <SearchInput pill value={t.query} onChange={t.setQuery} placeholder="Search players" className="w-full sm:w-64" />
        <PickList value={org} onChange={setOrg} options={orgOptions} ariaLabel={entrants} className={cn(PILL_PICK, 'w-full sm:w-48')} />
        <PickList value={sport} onChange={setSport} options={sportOptions} ariaLabel="Sport" className={cn(PILL_PICK, 'w-full sm:w-44')} />
      </div>
      {t.total === 0 ? (
        <EmptyState bare compact icon={<Users size={22} />} title="No players match" description="Try another search or filter." />
      ) : (
        <>
          <div className={cn('hidden gap-x-3 px-4 py-2 md:grid', COLS, HEAD_CELL)}>
            {head('name', 'Player')}<span>Sports</span>{head('matches', 'Matches', true)}{head('wins', 'Wins', true)}{head('awards', 'Awards', true)}
          </div>
          <div className={cn('flex gap-3 px-4 py-2 md:hidden', HEAD_CELL)}>
            <span>Sort</span>{head('awards', 'Awards')}{head('wins', 'Wins')}{head('matches', 'Matches')}{head('name', 'Name')}
          </div>
          <ul>
            {t.view.map((p) => (
              <li key={p.user_id} className="border-t border-slate-100 dark:border-slate-800">
                <button type="button" onClick={() => onPlayer(p.user_id)} className="w-full text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <span className={cn('hidden items-center gap-x-3 px-4 py-2.5 text-sm md:grid', COLS)}>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                      {p.team && <span className="block truncate text-[11px] text-slate-400">{p.team}</span>}
                    </span>
                    <span className="truncate text-xs text-slate-500 dark:text-slate-400">{p.sports.join(', ') || '-'}</span>
                    <span className="text-right tabular-nums text-slate-600 dark:text-slate-300">{p.matches}</span>
                    <span className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{p.wins}</span>
                    <span className="text-right font-bold tabular-nums text-slate-800 dark:text-slate-100">{p.awards || <span className="font-normal text-slate-300 dark:text-slate-600">-</span>}</span>
                  </span>
                  <span className="flex items-center gap-3 px-4 py-2.5 md:hidden">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                      <span className="block truncate text-[11px] text-slate-400">{[p.team, p.sports.join(', ')].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="shrink-0 text-right text-[11px] font-semibold tabular-nums text-slate-500">
                      {p.matches}P · <span className="text-emerald-700 dark:text-emerald-300">{p.wins}W</span>{p.awards ? <> · <span className="text-amber-600 dark:text-amber-400">{p.awards}🏅</span></> : null}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-slate-100 px-4 py-3 dark:border-slate-800">
            <PillPagination page={t.page} pageCount={t.pageCount} total={t.total} pageSize={t.pageSize} onPage={t.setPage} noun="player" />
          </div>
        </>
      )}
    </section>
  );
}

function Overview({ stats, entrants, onPlayer }: { stats: EventStats; entrants: string; onPlayer: (id: string) => void }) {
  const players = stats.players;
  const active = players.filter((p) => p.matches > 0);
  const bars = (score: (p: EventStatsPlayer) => number | null, fmt: (v: number) => string, sub: (p: EventStatsPlayer) => string | null): BarRow[] =>
    players.map((p) => ({ p, v: score(p) })).filter((x): x is { p: EventStatsPlayer; v: number } => x.v != null && x.v > 0)
      .sort((a, b) => b.v - a.v || a.p.name.localeCompare(b.p.name)).slice(0, STATS_LEADER_CARD_ROWS)
      .map(({ p, v }) => ({ id: p.user_id, label: p.name, sub: sub(p), value: v, display: fmt(v) }));
  const teamOf = (p: EventStatsPlayer) => p.team ?? null;
  const minRate = rateQualifier(players.map((p) => p.matches));
  const multi = players.filter((p) => p.sports.length > 1).length;
  const winners = players.filter((p) => p.awards > 0).length;
  const topAward = stats.awards.leaders[0];
  const pct = (n: number) => (players.length ? `${Math.round((n / players.length) * 100)}% of athletes` : undefined);

  return (
    <div className="space-y-8">
      <ReportSection no="01" title="Summary" desc="Who has taken part, and how much">
        <KpiRow>
          <Kpi label="Athletes" value={players.length} sub={`${active.length} have played`}
            visual={<Donut label="Athletes" size={40} thickness={6}
              parts={[{ key: 'official', label: 'Played an official match', value: active.length }, { key: 'open', label: 'Not played yet', value: players.length - active.length }]} />} />
          <Kpi label="Played a match" value={active.length} sub={pct(active.length)} />
          <Kpi label="Matches per player" value={active.length ? num(Math.round((active.reduce((n, p) => n + p.matches, 0) / active.length) * 10) / 10) : '-'} sub="among those who played" />
          <Kpi label="Multi-sport athletes" value={multi} sub={pct(multi)} />
          <Kpi label="Award winners" value={winners} sub={pct(winners)} />
          <Kpi label="Most awarded" value={topAward?.name ?? '-'} sub={topAward ? plural(topAward.count, 'match award') : 'No awards yet'} />
        </KpiRow>
      </ReportSection>

      <ReportSection no="02" title="Workload" desc="How much each athlete played, and how many sports they took on">
        <Workload stats={stats} />
      </ReportSection>

      <ReportSection no="03" title="Leaderboards" desc="Top players on official results, across every sport">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Visual title="Most matches"><HBars onPick={onPlayer} labelWidth="6.5rem" unit="matches" rows={bars((p) => p.matches, String, teamOf)} /></Visual>
          <Visual title="Most wins"><HBars onPick={onPlayer} labelWidth="6.5rem" unit="wins" rows={bars((p) => p.wins, String, teamOf)} /></Visual>
          <Visual title="Best win rate" footer={`Players with ${minRate}+ matches (half the most played)`}>
            <HBars onPick={onPlayer} labelWidth="6.5rem" rows={bars((p) => (p.matches >= minRate ? Math.round((p.wins / p.matches) * 100) : null), (v) => `${v}%`, (p) => `${p.wins} of ${p.matches}`)} />
          </Visual>
          <Visual title="Most sports"><HBars onPick={onPlayer} labelWidth="6.5rem" unit="sports" empty="No multi-sport athletes yet"
            rows={bars((p) => (p.sports.length > 1 ? p.sports.length : null), String, (p) => p.sports.join(', '))} /></Visual>
        </div>
      </ReportSection>

      <ReportSection no="04" title="Top performers" desc="The best individual in every sport, on that sport's main stat">
        <SportStars stats={stats} onPlayer={onPlayer} />
      </ReportSection>

      <ReportSection no="05" title="Awards and athletes" desc="Recognition so far, and the make-up of the field">
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <AwardsCard stats={stats} onPlayer={onPlayer} />
          <AthletesCard stats={stats} />
        </div>
      </ReportSection>

      <ReportSection no="06" title="Player directory" desc="Search, filter and sort; open a player for their own report">
        <PlayerList stats={stats} entrants={entrants} onPlayer={onPlayer} />
      </ReportSection>
    </div>
  );
}

export function PlayersTab({ stats, eventId, entrants }: { stats: EventStats; eventId: string; entrants: string }) {
  const [player, setPlayer] = useUrlState<string>('player', '');
  const open = (id: string) => { setPlayer(id); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  if (player) return <PlayerDetail key={player} eventId={eventId} userId={player} onBack={() => setPlayer('')} />;
  return <Overview stats={stats} entrants={entrants} onPlayer={open} />;
}
