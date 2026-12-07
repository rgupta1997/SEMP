import { useRef, useState } from 'react';
import { Award, ChevronDown, Crown, Trophy } from 'lucide-react';
import type { EventStatsChampion, EventStatsSport, OrgStatsAward } from '@semp/shared';
import { EmptyState, Skeleton, cn } from '../../../components/ui';
import { RankBadge } from '../../../components/RankBadge';
import { CATEGORIES, CATEGORY, categoryOf } from './ChampionsBoard';
import { SERIES, Visual } from './report';
import { plural } from './parts';

// A side's honours on its own page: titles as a trophy cabinet, awards ranked by player.

/** Award winners in view; the rest scroll inside the same space once opened. */
const AWARD_ROWS_IN_VIEW = 6;

type TitleRow = EventStatsChampion & { sport: string; icon: string | null };

/** One trophy per title: sport, category and who they beat. The side is the page, so it is not repeated. */
export function TitleCabinet({ rows }: { rows: TitleRow[] }) {
  const titles = rows.map((t) => {
    const draw = t.draw === t.sport ? null : t.draw;
    return { ...t, draw, category: categoryOf(draw) };
  }).sort((a, b) => a.sport.localeCompare(b.sport) || CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
  const split = CATEGORIES.map((c) => ({ c, n: titles.filter((t) => t.category === c).length })).filter((x) => x.n);
  return (
    <Visual title="Titles won" icon={<Trophy size={15} className="shrink-0 fill-[#e0a100]/25 text-[#e0a100]" aria-hidden />}
      subtitle={titles.length ? `${plural(titles.length, 'title')}: ${split.map((x) => `${x.n} ${CATEGORY[x.c].label.toLowerCase()}`).join(', ')}` : undefined}>
      {titles.length === 0 ? (
        <EmptyState bare compact icon={<Crown size={22} />} title="No titles yet" description="Titles show here once a final this side wins is locked." />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {titles.map((t) => (
            <li key={t.draw_id} className="flex items-center gap-3 rounded-lg border border-[#e0a100]/25 bg-[#e0a100]/[0.06] px-3 py-2.5">
              <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-lg shadow-sm dark:bg-slate-800" aria-hidden>
                {t.icon || '🏅'}
                <Trophy size={14} className="absolute -bottom-1 -right-1 fill-[#e0a100] text-[#e0a100]" />
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">{t.sport}</span>
                  {t.draw && (
                    <span className={cn('rounded px-1.5 py-px text-[10.5px] font-semibold', SERIES[CATEGORY[t.category].key].fill, SERIES[CATEGORY[t.category].key].ink)}>
                      {CATEGORY[t.category].label}
                    </span>
                  )}
                </span>
                <span className="mt-1 block truncate text-xs text-slate-500 dark:text-slate-400">{t.runner_up ? `Beat ${t.runner_up} in the final` : 'Champion'}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Visual>
  );
}

interface Winner { user_id: string | null; name: string; total: number; byType: Array<[string, number]>; sports: Array<[string, number]> }

/** Count by key, most first. */
const tally = (keys: string[]) => [...keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

/** Awards ranked by player, so the side's most recognised players read first. */
export function AwardWinners({ awards, sports, onPlayer }: { awards: OrgStatsAward[] | undefined; sports: EventStatsSport[]; onPlayer: (id: string) => void }) {
  const [all, setAll] = useState(false);
  // The open list scrolls within the height the top rows took, so the card never grows.
  const list = useRef<HTMLUListElement>(null);
  const [boxH, setBoxH] = useState<number>();
  const toggle = () => { if (!all) setBoxH(list.current?.offsetHeight); setAll(!all); };
  const iconOf = new Map(sports.map((s) => [s.name, s.icon || '🏅']));
  const byPlayer = new Map<string, OrgStatsAward[]>();
  for (const a of awards ?? []) { const k = a.user_id ?? a.name; byPlayer.set(k, [...(byPlayer.get(k) ?? []), a]); }
  const winners: Winner[] = [...byPlayer.values()].map((list) => ({
    user_id: list[0].user_id, name: list[0].name, total: list.length,
    byType: tally(list.map((a) => a.award)), sports: tally(list.map((a) => a.sport).filter(Boolean)),
  })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const ranks = winners.map((w) => 1 + winners.filter((o) => o.total > w.total).length);
  const top = winners[0]?.total ?? 1;
  const types = tally((awards ?? []).map((a) => a.award));

  const row = (w: Winner, i: number) => (
    <li key={w.user_id ?? w.name}>
      <button type="button" disabled={!w.user_id} onClick={() => w.user_id && onPlayer(w.user_id)}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-slate-50 disabled:cursor-default dark:hover:bg-slate-800/50">
        <span className="grid w-6 shrink-0 place-items-center"><RankBadge pos={ranks[i]} /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">{w.name}</span>
            <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900 dark:text-white">{w.total}</span>
          </span>
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <span className="block h-full rounded-full bg-[#e0a100]" style={{ width: `${(w.total / top) * 100}%` }} />
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {w.sports.map(([s, n]) => <span key={s} title={s} className="whitespace-nowrap"><span aria-hidden>{iconOf.get(s) ?? '🏅'}</span> {s}{n > 1 ? ` ×${n}` : ''}</span>)}
            {types.length > 1 && <span className="whitespace-nowrap">· {w.byType.map(([t, n]) => `${n} ${t}`).join(', ')}</span>}
          </span>
        </span>
      </button>
    </li>
  );

  return (
    <Visual title="Awards won" icon={<Award size={15} className="shrink-0 text-[#e0a100]" aria-hidden />}
      subtitle={awards?.length ? `${plural(awards.length, 'award')} to ${plural(winners.length, 'player')}${types.length === 1 ? `, all ${types[0][0]}` : ''}` : undefined}
      footer={winners.length > AWARD_ROWS_IN_VIEW ? (
        <button type="button" onClick={toggle} aria-expanded={all} className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline dark:text-brand-300">
          {all ? `Show top ${AWARD_ROWS_IN_VIEW}` : `See all ${winners.length} players`}
          <ChevronDown size={14} className={cn('transition-transform', all && 'rotate-180')} aria-hidden />
        </button>
      ) : undefined}>
      {!awards ? <Skeleton className="h-24" /> : winners.length === 0 ? (
        <EmptyState bare compact icon={<Award size={22} />} title="No awards yet" description="Match awards to this side's players show once the match is locked." />
      ) : (
        <ul ref={list} className={cn('-mx-2 space-y-0.5', all && 'overflow-y-auto overscroll-contain pr-1')} style={all ? { height: boxH } : undefined}>
          {(all ? winners : winners.slice(0, AWARD_ROWS_IN_VIEW)).map((w, i) => row(w, i))}
        </ul>
      )}
    </Visual>
  );
}
