import { Crown, LayoutGrid, Target, Trophy } from 'lucide-react';
import type { EventStatsOrg, EventStatsSport } from '@semp/shared';
import { EmptyState, cn } from '../../../components/ui';
import { Legend, SERIES, STACK_ROWS_IN_VIEW, StackedBars, TITLE_ROWS_IN_VIEW, Visual, useRowScroll, type Series, type SeriesKey, type StackRow } from './report';
import { TeamAvatar } from '../../schedule/ScheduleParts';
import { rateQualifier } from '@semp/shared';
import { plural } from './parts';

// Titles as charts: how many each side won and in which category, how well each side
// converts finals, and a map of who won which sport.

export type Category = 'men' | 'women' | 'open';
// A draw's category from its name; anything not men's or women's (mixed, open, a single draw) is "open".
export const categoryOf = (draw: string | null): Category => {
  const d = (draw ?? '').toLowerCase();
  if (/\bwomen|\bgirls|\bladies/.test(d)) return 'women';
  if (/\bmen\b|\bmen's|\bboys/.test(d)) return 'men';
  return 'open';
};
export const CATEGORY: Record<Category, { key: SeriesKey; label: string; mark: string }> = {
  men: { key: 'cat1', label: "Men's", mark: 'M' },
  women: { key: 'cat2', label: "Women's", mark: 'W' },
  open: { key: 'cat3', label: 'Mixed / open', mark: 'Mx' },
};
export const CATEGORIES: Category[] = ['men', 'women', 'open'];
const CATEGORY_SERIES: Series[] = CATEGORIES.map((c) => ({ key: CATEGORY[c].key, label: CATEGORY[c].label }));
const FINALS_SERIES: Series[] = [{ key: 'won', label: 'Finals won' }, { key: 'lost', label: 'Finals lost' }];

interface Title { draw_id: string; sport_id: string; sport: string; icon: string | null; draw: string | null; category: Category; winner: string; runner_up: string | null }

export function ChampionsBoard({ sports, orgs }: {
  sports: EventStatsSport[]; orgs: EventStatsOrg[];
}) {
  // Finals name sides by their label; match it back to the contingent by short name or name.
  const byLabel = new Map<string, EventStatsOrg>();
  for (const o of orgs) { byLabel.set(o.name, o); if (o.short) byLabel.set(o.short, o); }
  const titles: Title[] = sports.flatMap((s) => s.champions.map((c) => {
    const draw = c.draw === s.name ? null : c.draw;
    return { draw_id: c.draw_id, sport_id: s.sport_id, sport: s.name, icon: s.icon, draw, category: categoryOf(draw), winner: c.entity_id ?? c.team, runner_up: c.runner_up };
  }));
  const draws = sports.reduce((n, s) => n + s.draws, 0);
  if (!titles.length) {
    return (
      <Visual icon={<Crown size={16} />} title="Champions">
        <EmptyState bare compact icon={<Crown size={22} />} title="No titles yet" description="Each draw's winner shows here once its final is locked." />
      </Visual>
    );
  }

  const label = (id: string) => { const o = orgs.find((x) => x.entity_id === id); return o ? o.short || o.name : id; };
  const won = (id: string) => titles.filter((t) => t.winner === id);
  const lostFinals = (o: EventStatsOrg) => titles.filter((t) => t.runner_up && byLabel.get(t.runner_up)?.entity_id === o.entity_id).length;
  const sides = orgs.filter((o) => won(o.entity_id).length || lostFinals(o))
    .sort((a, b) => won(b.entity_id).length - won(a.entity_id).length || lostFinals(a) - lostFinals(b) || a.name.localeCompare(b.name));

  const byCategory: StackRow[] = sides.filter((o) => won(o.entity_id).length).map((o) => ({
    id: o.entity_id, label: label(o.entity_id), sub: plural(won(o.entity_id).length, 'title'), parts: CATEGORIES.map((c) => won(o.entity_id).filter((t) => t.category === c).length),
  }));
  // Conversion is ranked only for sides with a fair share of finals, so 1 of 1 can't top it.
  const all = sides.map((o) => ({ o, w: won(o.entity_id).length, l: lostFinals(o) }));
  const minFinals = rateQualifier(all.map((f) => f.w + f.l));
  const rate = (f: { w: number; l: number }) => f.w / (f.w + f.l || 1);
  const ranked = all.filter((f) => f.w + f.l >= minFinals).sort((a, b) => rate(b) - rate(a) || b.w - a.w);
  const few = all.filter((f) => f.w + f.l < minFinals).sort((a, b) => b.w + b.l - (a.w + a.l));
  const finalsRows: StackRow[] = [...ranked, ...few].map(({ o, w, l }) => ({
    id: o.entity_id, label: label(o.entity_id), sub: w + l < minFinals ? `${plural(w + l, 'final')} · unranked` : plural(w + l, 'final'), parts: [w, l],
  }));
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const leader = byCategory[0];
  const pctOf = (w: number, l: number) => Math.round((w / (w + l || 1)) * 100);

  const cabinet = sides.filter((o) => won(o.entity_id).length).map((o) => ({
    o, mine: won(o.entity_id).sort((x, y) => x.sport.localeCompare(y.sport) || CATEGORIES.indexOf(x.category) - CATEGORIES.indexOf(y.category)),
  }));
  const swept = sports.filter((sp) => sp.draws > 1 && sp.champions.length === sp.draws && new Set(sp.champions.map((c) => c.entity_id ?? c.team)).size === 1);

  return (
    <div className="space-y-4">
      <Visual icon={<LayoutGrid size={16} />} title="Who won which titles?"
        subtitle="Every side that won a title, most first, with one chip per title coloured by category. Hover a chip for the final."
        footer={
          <span className="text-slate-500 dark:text-slate-400">
            <b className="font-semibold text-slate-700 dark:text-slate-200">{label(cabinet[0].o.entity_id)}</b> holds {cabinet[0].mine.length} of {plural(titles.length, 'title')}.
            {swept.length > 0 && ` Swept every title in ${swept.map((sp) => `${sp.name} (${label(sp.champions[0].entity_id ?? sp.champions[0].team)})`).join(', ')}.`}
          </span>
        }>
        <TitleShelf rows={cabinet} label={label} />
      </Visual>
      <div className="grid gap-4 lg:grid-cols-2">
        <Visual icon={<Trophy size={16} />} title="Who won the most titles?" subtitle={`${titles.length} of ${draws} titles decided, split by category`}
          footer={leader ? (
            <span className="text-slate-500 dark:text-slate-400">
              <b className="font-semibold text-slate-700 dark:text-slate-200">{leader.label}</b> won the most titles ({leader.parts.reduce((n, v) => n + v, 0)}):{' '}
              {CATEGORIES.map((c, i) => (leader.parts[i] ? `${leader.parts[i]} ${CATEGORY[c].label.toLowerCase()}` : null)).filter(Boolean).join(', ')}.
            </span>
          ) : undefined}>
          <StackedBars rows={byCategory} series={CATEGORY_SERIES} labelWidth="6.5rem" maxRows={STACK_ROWS_IN_VIEW} />
        </Visual>
        <Visual icon={<Target size={16} />} title="Who converts finals?" subtitle="Finals won and lost by each side; the figure is the share won"
          footer={best ? (
            <span className="text-slate-500 dark:text-slate-400">
              <b className="font-semibold text-slate-700 dark:text-slate-200">{label(best.o.entity_id)}</b> won {best.w} of its {plural(best.w + best.l, 'final')} ({pctOf(best.w, best.l)}%).
              {worst && worst.o.entity_id !== best.o.entity_id ? ` ${label(worst.o.entity_id)} reached ${plural(worst.w + worst.l, 'final')} but won only ${worst.w}.` : ''}
              {` Ranked with ${minFinals}+ finals (half the most reached).`}
            </span>
          ) : undefined}>
          <StackedBars rows={finalsRows} series={FINALS_SERIES} labelWidth="6.5rem" maxRows={STACK_ROWS_IN_VIEW} total={(r) => `${pctOf(r.parts[0], r.parts[1])}%`} />
        </Visual>
      </div>

    </div>
  );
}

/** One row per side, most titles first: its badge, name and count, then a chip per title. Grows a row at a time. */
function TitleShelf({ rows, label }: { rows: Array<{ o: EventStatsOrg; mine: Title[] }>; label: (id: string) => string }) {
  const wrap = useRowScroll(TITLE_ROWS_IN_VIEW, rows.length);
  const used = CATEGORIES.filter((c) => rows.some((r) => r.mine.some((t) => t.category === c)));
  return (
    <>
      {/* Only the categories that appear; one category needs no key. */}
      {used.length > 1 && <Legend series={CATEGORY_SERIES.filter((s) => used.some((c) => CATEGORY[c].key === s.key))} className="mb-3" />}
      {wrap(
        <ol className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map(({ o, mine }) => (
            <li key={o.entity_id} className="grid gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center">
              <div className="flex min-w-0 items-center gap-2.5" title={o.name}>
                <TeamAvatar name={o.name} short={o.short} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-black text-slate-900 dark:text-white">{label(o.entity_id)}</span>
                  <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#e0a100]/[0.12] py-0.5 pl-1.5 pr-2 text-[11px] font-semibold text-[#8a6100] ring-1 ring-inset ring-[#e0a100]/30 dark:bg-[#e0a100]/15 dark:text-[#f0c040] dark:ring-[#e0a100]/30">
                    <Trophy size={12} strokeWidth={2.4} className="shrink-0 fill-[#e0a100] text-[#e0a100]" aria-hidden />
                    <b className="font-black tabular-nums">{mine.length}</b>{mine.length === 1 ? 'title' : 'titles'}
                  </span>
                </span>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {mine.map((t) => (
                  <li key={t.draw_id} title={`${t.sport}${t.draw ? ` ${t.draw}` : ''}: ${label(o.entity_id)}${t.runner_up ? ` beat ${t.runner_up}` : ''}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white py-1 pl-2 pr-2.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    <span className={cn('h-2 w-2 shrink-0 rounded-full', SERIES[CATEGORY[t.category].key].fill)} aria-hidden />
                    <span aria-hidden>{t.icon || '🏅'}</span>
                    {t.sport}
                    {/* Same sport twice in a row: name the category, not just its colour. */}
                    {mine.filter((x) => x.sport === t.sport).length > 1
                      ? <span className="font-medium text-slate-500 dark:text-slate-400">{CATEGORY[t.category].label}</span>
                      : <span className="sr-only">{CATEGORY[t.category].label}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>,
      )}
    </>
  );
}
