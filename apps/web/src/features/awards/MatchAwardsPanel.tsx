import { useMemo, useState } from 'react';
import { Clock, Layers, MapPin, Medal } from 'lucide-react';
import { formatPoints, scoreDetail, type ScoreDetail } from '@semp/shared';
import { BackToTop } from '../../components/BackToTop';
import { cn, EmptyState } from '../../components/ui';
import { categoryRank, roundName, SportChips, whenParts } from '../schedule/ScheduleParts';
import { JerseyBadge } from '../scoring/Jersey';
import type { BoardMatchAward } from './AwardsBoard';

/** The stat strip shares the card's width between however many figures it has (1 to 3). */
const STRIP_COLS: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' };

export interface MatchRow {
  id: string; match_no: number | null; round: string | null; discipline: string | null;
  sport_id: string | null; sport: string | null; sport_icon: string | null;
  home_team_id: string | null; away_team_id: string | null; winner_team_id: string | null;
  home_score: number | null; away_score: number | null;
  home: { name: string } | null; away: { name: string } | null;
  live_state?: unknown;
  scheduled_at?: string | null;
  ground?: { name: string; venue: string | null } | null;
  /** Set when the match is a tie of several rubbers (team badminton, chess boards). */
  tie?: { rubbers: number | null; unit: 'rubbers' | 'boards' } | null;
}

/**
 * Every award given on a match scoring screen (Player of the Match and the like),
 * filterable by sport. Read-only: they are given and changed on the match itself.
 */
export function MatchAwardsTab({ fixtures, awards }: { fixtures: MatchRow[]; awards: BoardMatchAward[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const byFixture = useMemo(() => {
    const m = new Map<string, BoardMatchAward[]>();
    for (const a of awards) m.set(a.fixture_id, [...(m.get(a.fixture_id) ?? []), a]);
    return m;
  }, [awards]);
  const awarded = useMemo(() => fixtures.filter((f) => byFixture.has(f.id)), [fixtures, byFixture]);

  // Chips count awards, not matches: that is what this tab is about.
  const sports = useMemo(() => {
    const m = new Map<string, { id: string; name: string; icon: string | null; live: number; total: number }>();
    for (const f of awarded) {
      if (!f.sport_id) continue;
      const s = m.get(f.sport_id) ?? { id: f.sport_id, name: f.sport ?? 'Sport', icon: f.sport_icon, live: 0, total: 0 };
      s.total += byFixture.get(f.id)!.length;
      m.set(f.sport_id, s);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [awarded, byFixture]);

  const rows = awarded
    .filter((f) => !picked.length || (f.sport_id && picked.includes(f.sport_id)))
    // Match numbers restart per category, so sport, then category (Men, Women, Mixed), then number.
    .sort((a, b) => (a.sport ?? '').localeCompare(b.sport ?? '')
      || categoryRank(a.discipline ?? '') - categoryRank(b.discipline ?? '')
      || (a.discipline ?? '').localeCompare(b.discipline ?? '') || (a.match_no ?? 1e9) - (b.match_no ?? 1e9));
  // One card per sport and category (Badminton · Women's), sports A-Z, then Men, Women, Mixed.
  const groups = sports.flatMap((sp) => {
    const own = rows.filter((f) => f.sport_id === sp.id);
    return [...new Set(own.map((f) => f.discipline ?? ''))].map((d) => {
      const list = own.filter((f) => (f.discipline ?? '') === d);
      return { ...sp, key: `${sp.id}|${d}`, discipline: d || null, rows: list, total: list.reduce((n, f) => n + byFixture.get(f.id)!.length, 0) };
    });
  });

  if (!awarded.length) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <EmptyState bare icon={<Medal size={22} />} title="No match awards yet"
          description="Awards given on a match's scoring screen, like Player of the Match, show up here." />
      </section>
    );
  }

  // Match details are fixed and secondary here, so they stay compact.
  const side = (f: MatchRow, s: 'home' | 'away', detail: ScoreDetail | null) => {
    const id = s === 'home' ? f.home_team_id : f.away_team_id;
    const won = !!f.winner_team_id && f.winner_team_id === id;
    const lost = !!f.winner_team_id && !won;
    const score = s === 'home' ? f.home_score : f.away_score;
    return (
      <div className="flex items-baseline gap-2">
        {/* The loser stays readable: weight and colour mark the winner, not fading. */}
        <span className={cn('min-w-0 flex-1 truncate text-[15px]', won ? 'font-bold text-slate-900 dark:text-white' : 'font-semibold text-slate-600 dark:text-slate-300')}>
          {(s === 'home' ? f.home?.name : f.away?.name) ?? 'TBD'}
        </span>
        {/* Per sport: cricket reads 189/6 (20.0), everything else the headline number. */}
        {(detail?.sides || score != null) && (
          <span className={cn('shrink-0 font-black tabular-nums', detail?.sides ? 'text-[15px]' : 'text-lg leading-none',
            lost ? 'text-slate-400 dark:text-slate-500' : 'text-slate-900 dark:text-white')}>
            {detail?.sides ? detail.sides[s] : formatPoints(score!)}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <BackToTop />
      <SportChips sports={sports} value={picked} onChange={setPicked} allTotal={awards.filter((a) => awarded.some((f) => f.id === a.fixture_id)).length} />
      {groups.map((g) => (
      <section key={g.key} className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-md shadow-slate-200/60 dark:border-slate-700 dark:bg-slate-900 dark:shadow-none" data-qa="match-awards-panel">
        {/* A solid header band with a brand edge, so each sport card reads as its own block. */}
        <header className="flex items-center gap-2.5 border-b border-l-4 border-slate-200 border-l-brand-500 bg-slate-100 px-4 py-3 dark:border-slate-700 dark:border-l-brand-400 dark:bg-slate-800">
          <span className="text-xl leading-none" aria-hidden>{g.icon || '🏅'}</span>
          <h3 className="min-w-0 flex-1 truncate text-[15px] font-black text-slate-900 dark:text-white">
            {g.name}{g.discipline && <span className="font-semibold text-slate-500 dark:text-slate-400"> · {g.discipline}</span>}
          </h3>
          <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
            {g.total} {g.total === 1 ? 'award' : 'awards'}
          </span>
        </header>
        {/* Each match its own tile on a tinted strip, so matches never run into each other. */}
        <ul className="space-y-2.5 bg-slate-50 p-2.5 dark:bg-slate-950/40">
          {g.rows.map((f) => { const detail = scoreDetail(f.sport, f.live_state); return (
            <li key={f.id} data-qa="match-award-row"
              className="grid gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:grid-cols-[17rem_minmax(0,1fr)] md:items-center md:gap-5">
              {/* The match, compact: number, where in the draw, the result. */}
              <div className="min-w-0 md:border-r md:border-slate-100 md:pr-5 md:dark:border-slate-800">
                <div className="mb-1.5 flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {f.match_no != null && <span className="shrink-0 rounded bg-slate-100 px-1.5 py-px font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">Match {f.match_no}</span>}
                  <span className="truncate">{roundName(f.round)}</span>
                  {/* A tie award beats a whole team's rubbers, not one opponent: say so. */}
                  {f.tie && (
                    <span data-qa="tie-chip" title={f.tie.rubbers ? `A team tie decided over ${f.tie.rubbers} ${f.tie.unit}` : `A team tie of several ${f.tie.unit}`}
                      className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-50 px-1.5 py-px font-bold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                      <Layers size={11} aria-hidden />{f.tie.rubbers ? `Tie · ${f.tie.rubbers} ${f.tie.unit}` : 'Team tie'}
                    </span>
                  )}
                </div>
                <div className="space-y-1.5">{side(f, 'home', detail)}{side(f, 'away', detail)}</div>
                {(detail?.line || detail?.pens) && (
                  <div className="mt-1 space-y-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400" data-qa="score-detail">
                    {detail.line && <div className="truncate" title={detail.line}>{detail.line}</div>}
                    {detail.pens && <div className="font-semibold text-brand-600 dark:text-brand-400">{detail.pens}</div>}
                  </div>
                )}
                <WhenWhere f={f} />
              </div>
              {/* Who got what: the point of this tab, so it gets the room. One card per award. */}
              <ul className="grid min-w-0 gap-2 [grid-template-columns:repeat(auto-fill,minmax(12.5rem,1fr))]">
                {byFixture.get(f.id)!.map((a) => (
                  <li key={a.id} data-qa="match-award"
                    className="flex min-w-0 flex-col gap-2 rounded-xl border border-amber-200/70 bg-amber-50/60 px-3 py-2.5 dark:border-amber-500/20 dark:bg-amber-500/5">
                    <div className="flex min-w-0 items-center gap-3">
                      {a.jersey_number != null
                        ? <JerseyBadge num={a.jersey_number} size="md" title="Jersey" />
                        : <span className="grid h-[26px] w-[32px] shrink-0 place-items-center text-amber-500" aria-hidden><Medal size={20} /></span>}
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-bold uppercase leading-tight tracking-wide text-amber-700 [overflow-wrap:anywhere] dark:text-amber-400">{a.award_name}</div>
                        <div className="line-clamp-2 text-[15px] font-bold leading-tight text-slate-900 [overflow-wrap:anywhere] dark:text-white" title={a.recipient_name ?? undefined}>{a.recipient_name ?? '-'}</div>
                        <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{a.team_award ? 'Team award' : a.recipient_team_name}</div>
                      </div>
                    </div>
                    {/* Only what the scorecard proves. One slim row of up to three, sharing the width, so cards stay one shape. */}
                    {!!a.performance?.length && (
                      <div className={cn('grid divide-x divide-amber-200/80 rounded-md bg-white ring-1 ring-amber-200/80 dark:divide-amber-500/20 dark:bg-slate-900 dark:ring-amber-500/20', STRIP_COLS[a.performance.length] ?? STRIP_COLS[3])} data-qa="award-performance">
                        {a.performance.map((p) => (
                          <div key={p.label} className="min-w-0 px-1 py-0.5 text-center">
                            <div className="truncate text-[13px] font-black leading-tight tabular-nums text-slate-900 dark:text-white">{p.value}</div>
                            <div className="truncate text-[8px] font-semibold uppercase leading-tight text-slate-500 dark:text-slate-400" title={p.label}>{p.label}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ); })}
        </ul>
      </section>
      ))}
    </div>
  );
}

/** When and where the match was played, if the schedule says. */
function WhenWhere({ f }: { f: MatchRow }) {
  const w = whenParts(f.scheduled_at);
  const where = f.ground ? [f.ground.name, f.ground.venue].filter(Boolean).join(', ') : null;
  if (!w && !where) return null;
  return (
    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400" data-qa="when-where">
      {w && <span className="flex shrink-0 items-center gap-1"><Clock size={11} aria-hidden />{w.today ? w.time : `${w.day}, ${w.time}`}</span>}
      {where && <span className="flex min-w-0 items-start gap-1"><MapPin size={11} className="mt-px shrink-0" aria-hidden /><span className="[overflow-wrap:anywhere]">{where}</span></span>}
    </div>
  );
}
