import { Crown, Trophy } from 'lucide-react';
import type { EventStatsOrg, EventStatsSport } from '@semp/shared';
import { EmptyState, cn } from '../../../components/ui';
import { Legend, SERIES, STACK_ROWS_IN_VIEW, StackedBars, Visual, type Series, type SeriesKey, type StackRow } from './report';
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

export function ChampionsBoard({ sports, orgs, onPick }: {
  sports: EventStatsSport[]; orgs: EventStatsOrg[]; onPick?: (entityId: string) => void;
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
      <Visual title="Champions">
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

  // Mosaic: a column per side, as wide as its titles; a tile per title.
  const mosaicSides = sides.filter((o) => won(o.entity_id).length);
  const swept = sports.filter((sp) => sp.draws > 1 && sp.champions.length === sp.draws && new Set(sp.champions.map((c) => c.entity_id ?? c.team)).size === 1);

  return (
    <div className="space-y-4">
      <Visual title="Who won which titles?"
        subtitle="One column per side, as wide as the titles it won; one tile per title, coloured by category. Hover a tile for the final."
        footer={
          <span className="text-slate-500 dark:text-slate-400">
            <b className="font-semibold text-slate-700 dark:text-slate-200">{label(mosaicSides[0].entity_id)}</b> holds {won(mosaicSides[0].entity_id).length} of {titles.length} titles.
            {swept.length > 0 && ` Swept every title in ${swept.map((sp) => `${sp.name} (${label(sp.champions[0].entity_id ?? sp.champions[0].team)})`).join(', ')}.`}
          </span>
        }>
        <Legend series={CATEGORY_SERIES} className="mb-3" />
        {/* Tiles never go below 2rem; a side with many titles makes the chart scroll down inside its usual height. */}
        <div className="max-h-80 overflow-auto overscroll-contain pb-1">
          <div className="flex min-h-[calc(20rem-0.25rem)] gap-[3px]" style={{ minWidth: `${mosaicSides.length * 6}rem` }}>
            {mosaicSides.map((o) => {
              const mine = won(o.entity_id).sort((a, b) => a.sport.localeCompare(b.sport) || CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
              return (
                <div key={o.entity_id} className="flex min-w-[6rem] flex-col" style={{ flexGrow: mine.length, flexBasis: 0 }}>
                  <button type="button" disabled={!onPick} onClick={() => onPick?.(o.entity_id)} title={o.name}
                    className="sticky top-0 z-10 flex min-w-0 items-center gap-1 bg-white pb-1.5 text-left text-xs font-semibold text-slate-800 hover:text-brand-700 dark:bg-slate-900 dark:text-slate-100">
                    <Trophy size={14} className="shrink-0 fill-[#e0a100]/25 text-[#e0a100]" aria-hidden />
                    <span className="truncate">{label(o.entity_id)}</span>
                    <span className="shrink-0 font-normal tabular-nums text-slate-400">{plural(mine.length, 'title')}</span>
                  </button>
                  <div className="flex flex-1 flex-col gap-[3px]">
                    {mine.map((t) => (
                      <span key={t.draw_id} title={`${t.sport}${t.draw ? ` ${t.draw}` : ''}: ${label(o.entity_id)}${t.runner_up ? ` beat ${t.runner_up}` : ''}`}
                        className={cn('relative flex min-h-8 flex-1 items-center gap-1.5 overflow-hidden rounded-md py-1 pl-2 pr-6 text-[11px] font-semibold', SERIES[CATEGORY[t.category].key].fill, SERIES[CATEGORY[t.category].key].ink)}>
                        <span className="shrink-0" aria-hidden>{t.icon || '🏅'}</span>
                        <span className="line-clamp-2 leading-tight">{t.sport}</span>
                        <Trophy size={12} className="absolute right-1.5 top-1.5 opacity-70" aria-hidden />
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Visual>
      <div className="grid gap-4 lg:grid-cols-2">
        <Visual title="Who won the most titles?" subtitle={`${titles.length} of ${draws} titles decided, split by category`}
          footer={leader ? (
            <span className="text-slate-500 dark:text-slate-400">
              <b className="font-semibold text-slate-700 dark:text-slate-200">{leader.label}</b> won the most titles ({leader.parts.reduce((n, v) => n + v, 0)}):{' '}
              {CATEGORIES.map((c, i) => (leader.parts[i] ? `${leader.parts[i]} ${CATEGORY[c].label.toLowerCase()}` : null)).filter(Boolean).join(', ')}.
            </span>
          ) : undefined}>
          <StackedBars rows={byCategory} series={CATEGORY_SERIES} onPick={onPick} labelWidth="6.5rem" maxRows={STACK_ROWS_IN_VIEW} />
        </Visual>
        <Visual title="Who converts finals?" subtitle="Finals won and lost by each side; the figure is the share won"
          footer={best ? (
            <span className="text-slate-500 dark:text-slate-400">
              <b className="font-semibold text-slate-700 dark:text-slate-200">{label(best.o.entity_id)}</b> won {best.w} of its {plural(best.w + best.l, 'final')} ({pctOf(best.w, best.l)}%).
              {worst && worst.o.entity_id !== best.o.entity_id ? ` ${label(worst.o.entity_id)} reached ${plural(worst.w + worst.l, 'final')} but won only ${worst.w}.` : ''}
              {` Ranked with ${minFinals}+ finals (half the most reached).`}
            </span>
          ) : undefined}>
          <StackedBars rows={finalsRows} series={FINALS_SERIES} onPick={onPick} labelWidth="6.5rem" maxRows={STACK_ROWS_IN_VIEW} total={(r) => `${pctOf(r.parts[0], r.parts[1])}%`} />
        </Visual>
      </div>

    </div>
  );
}
