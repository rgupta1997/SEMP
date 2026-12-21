import { useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Loader2, Search, Sparkles, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { templateSports, type ChampionshipTemplate } from '@semp/shared';
import { api } from '../../../lib/api';
import { useApi } from '../../../lib/hooks';
import { useEventPlan } from '../../../lib/eventPlan';
import { cn, confirmDialog, Spinner, toast } from '../../../components/ui';
import { sortByCategory } from '../../../features/schedule/ScheduleParts';
import { eventTemplateFor } from '../../../features/scoring/templates';
import { useQueuedToggle } from './useQueuedToggle';

// A draw with no catalogue discipline: the whole sport played as one competition.
const WHOLE_SPORT = 'Whole sport';
const WHOLE_SPORT_SQUAD = { entry_type: 'team', squad_min: 1, squad_max: 15 };
// Head-to-head sports start on Knockout; race and lift sports must use Rankings.
const DEFAULT_FORMAT = 'Knockout';
const isRankingName = (n?: string | null) => !!n && n.toLowerCase().includes('rank');
const TEMPLATE_SPORTS_SHOWN = 4;
// Below this many sports the tiles fit at a glance and a search box is noise.
const SEARCH_FROM = 12;
// The short list shown first (India-first, most played); picked sports always show too.
const POPULAR_SPORTS = ['Cricket', 'Football', 'Badminton', 'Basketball', 'Volleyball', 'Table Tennis', 'Kabaddi', 'Athletics', 'Chess', 'Carrom', 'Tennis', 'Hockey'];
const isPopular = (name: string) => POPULAR_SPORTS.some((p) => p.toLowerCase() === name.toLowerCase());

export interface EventSportRow { ts: any; sport: any; draws: any[] }

/** The event's sports with their draws: shared by this step, the summary and Review. */
export function useEventSports(eventId: string | null) {
  const { data: tournaments = [] } = useApi<any[]>(eventId ? `/tournaments?championship_id=${eventId}` : null);
  const tid: string = tournaments[0]?.id ?? '';
  const tsportsPath = tid ? `/tournament-sports?tournament_id=${tid}` : null;
  const drawsPath = eventId ? `/championships/${eventId}/draws` : null;
  const { data: tsports = [], isLoading } = useApi<any[]>(tsportsPath);
  const { data: draws = [] } = useApi<any[]>(drawsPath);
  const { data: sports = [] } = useApi<any[]>('/sports');
  const rows: EventSportRow[] = tsports.map((ts) => ({
    ts,
    sport: sports.find((s) => s.id === ts.sport_id) ?? { id: ts.sport_id, name: 'Sport', icon: null },
    draws: sortByCategory(draws.filter((d) => d.tournament_sport_id === ts.id), (d) => d.disciplines?.name ?? WHOLE_SPORT),
  }));
  return { tid, tsportsPath, drawsPath, rows, sports, isLoading: isLoading || (!!eventId && !tid) };
}

export const drawLabel = (d: any) => d.disciplines?.name ?? WHOLE_SPORT;

/**
 * The event's picked sports and the background saves that add or remove them. Held by the
 * wizard so a sport still saving when you move on keeps showing on the next step.
 */
export function useSportPicker(eventId: string | null) {
  const qc = useQueryClient();
  const { tid, tsportsPath, drawsPath, rows, sports, isLoading } = useEventSports(eventId);
  const { data: formatsRaw = [] } = useApi<any[]>(eventId ? '/tournament-formats' : null);
  const plan = useEventPlan(eventId);
  const formats = formatsRaw.map((f) => ({ ...f, locked: !plan.formatAllowed(f.name) }));

  const refresh = () => Promise.all([tsportsPath, drawsPath, `/championships/${eventId}/template-shape`].filter(Boolean)
    .map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const added = new Map(rows.map((r) => [r.ts.sport_id, r]));
  const formatFor = (sportName: string) => (eventTemplateFor(sportName)
    ? formats.find((f) => isRankingName(f.name))
    : formats.find((f) => f.name === DEFAULT_FORMAT) ?? formats.find((f) => !f.locked))?.id ?? null;

  // Tiles flip at once and save in the background; ids from POST let a quick undo skip a reload.
  const createdTs = useRef<Record<string, string>>({});
  const sportToggle = useQueuedToggle({
    serverOn: (id) => added.has(id),
    errorText: 'Could not update sports',
    onIdle: refresh,
    apply: async (sportId, on) => {
      if (on) {
        const sport = sports.find((s) => s.id === sportId);
        const ts: any = await api('POST', '/tournament-sports', { tournament_id: tid, sport_id: sportId, format_id: formatFor(sport?.name ?? '') });
        createdTs.current[sportId] = ts.id;
        return;
      }
      const tsId = added.get(sportId)?.ts.id ?? createdTs.current[sportId];
      if (!tsId) return;
      // Read draws fresh: categories may have been added since the last reload.
      const draws: any[] = await api('GET', `/championships/${eventId}/draws`);
      for (const d of draws.filter((x) => x.tournament_sport_id === tsId)) await api('DELETE', `/tournament-disciplines/${d.id}`);
      await api('DELETE', `/tournament-sports/${tsId}`);
      delete createdTs.current[sportId];
    },
  });

  const toggleSport = async (sport: any) => {
    const row = added.get(sport.id);
    if (sportToggle.isOn(sport.id) && row?.draws.length && !(await confirmDialog({
      title: `Remove ${sport.name}?`, message: `Its ${row.draws.length} categor${row.draws.length === 1 ? 'y goes' : 'ies go'} with it.`, confirmLabel: 'Remove', tone: 'danger',
    }))) return;
    sportToggle.toggle(sport.id);
  };

  // Rows follow the tiles: a removed sport hides now, a new one shows a placeholder until it loads.
  const shownRows = rows.filter((r) => sportToggle.isOn(r.ts.sport_id));
  const arriving = sports.filter((s) => !added.has(s.id) && sportToggle.isOn(s.id)).sort((a, b) => a.name.localeCompare(b.name));
  return { eventId, rows, sports, formats, isLoading, refresh, isOn: sportToggle.isOn, toggleSport, shownRows, arriving, count: shownRows.length + arriving.length };
}
export type SportPicker = ReturnType<typeof useSportPicker>;

/** Step: which sports. How each is played is the next step (SportsSetupStep). */
export function SportsStep({ picker }: { picker: SportPicker }) {
  const { eventId, rows, sports, isLoading, refresh, isOn, toggleSport } = picker;
  const { data: templates = [] } = useApi<ChampionshipTemplate[]>('/championship-templates');
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);

  const applyTemplate = async (t: ChampionshipTemplate) => {
    if (rows.length && !(await confirmDialog({
      title: `Use "${t.name}"?`, message: 'Its sports and categories are added to the ones you already picked.', confirmLabel: 'Add them',
    }))) return;
    setBusy(t.id);
    try {
      const res: any = await api('POST', `/championships/${eventId}/apply-template`, { template: t.id });
      await refresh();
      toast.success(`${res.sports_added} sport${res.sports_added === 1 ? '' : 's'} and ${res.disciplines_added} categor${res.disciplines_added === 1 ? 'y' : 'ies'} added`);
      if (res.skipped?.length) toast.error('Some of the template was skipped', `Not in the catalogue: ${res.skipped.join(', ')}`);
    } catch (e: any) { toast.error(e.message ?? 'Could not use the template'); } finally { setBusy(null); }
  };

  if (isLoading) return <Spinner />;
  const shown = sports.filter((s) => !query || s.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Collapsed: popular plus picked. A search or "Show all" lists everything that matches.
  const short = !query.trim() && !showAll && sports.length > SEARCH_FROM;
  const tiles = short ? shown.filter((s) => isPopular(s.name) || isOn(s.id)) : shown;
  const hiddenCount = shown.length - tiles.length;

  return (
    <div>
      <div className="mb-3 space-y-2">
        {sports.length > SEARCH_FROM && (
          <label className="group relative block">
            <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition group-focus-within:text-brand-600" aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${sports.length} sports`} type="search"
              className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50 pl-11 pr-4 text-base font-semibold text-slate-900 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-500/15 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900" />
          </label>
        )}
        {templates.length > 0 && (
          <button type="button" onClick={() => setShowTemplates((v) => !v)} aria-expanded={showTemplates} data-qa="template-toggle"
            className="group inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-semibold text-brand-700 hover:text-brand-800 dark:text-brand-300">
            <Sparkles size={14} aria-hidden />
            <span className="underline decoration-brand-300 decoration-dotted underline-offset-4 group-hover:decoration-solid dark:decoration-brand-500/60">
              {showTemplates ? 'Hide ready-made setups' : 'Or start from a ready-made setup'}
            </span>
            <ChevronDown size={14} className={cn('transition', showTemplates && 'rotate-180')} aria-hidden />
          </button>
        )}
      </div>

      {showTemplates && (
        <ul className="-mx-1 mb-4 flex snap-x gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]" data-qa="template-row">
          {templates.map((t) => {
            const names = templateSports(t);
            return (
              <li key={t.id} className="flex w-56 shrink-0 snap-start flex-col rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.is_system ? 'Ready-made' : 'Saved by you'} · {t.summary.sports} sport{t.summary.sports === 1 ? '' : 's'}</div>
                <div className="mt-0.5 font-bold leading-tight text-slate-900 dark:text-white">{t.name}</div>
                <div className="mt-1 line-clamp-2 flex-1 text-xs text-slate-500 dark:text-slate-400">
                  {names.slice(0, TEMPLATE_SPORTS_SHOWN).join(', ')}{names.length > TEMPLATE_SPORTS_SHOWN ? ` +${names.length - TEMPLATE_SPORTS_SHOWN} more` : ''}
                </div>
                <button type="button" onClick={() => applyTemplate(t)} disabled={!!busy}
                  className="mt-2.5 rounded-lg bg-white px-3 py-1.5 text-[13px] font-semibold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-50 disabled:opacity-50 dark:bg-slate-900 dark:text-brand-300 dark:ring-brand-500/30">
                  {busy === t.id ? 'Adding…' : 'Use this'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Phones: three small stacked tiles a row; wider screens: compact rows of five. */}
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5" data-qa="sport-tiles">
        {tiles.map((s) => {
          const on = isOn(s.id);
          return (
            <button key={s.id} type="button" onClick={() => toggleSport(s)} aria-pressed={on} aria-label={s.name}
              className={cn('relative flex min-w-0 flex-col items-center gap-1 rounded-lg border px-1 py-2 text-center text-[12px] font-semibold leading-tight transition sm:flex-row sm:gap-1.5 sm:px-2 sm:py-1.5 sm:text-left sm:text-[13px]',
                on ? 'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-200' : 'border-slate-200 text-slate-700 hover:border-brand-300 dark:border-slate-700 dark:text-slate-200')}>
              <span className="text-xl leading-none sm:text-base" aria-hidden>{s.icon || '🏅'}</span>
              <span className="line-clamp-2 min-w-0 break-words sm:flex-1 sm:truncate">{s.name}</span>
              {on && <span className="absolute right-1 top-1 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-brand-600 text-white sm:static" aria-hidden><Check size={10} strokeWidth={3.5} /></span>}
            </button>
          );
        })}
      </div>
      {short && hiddenCount > 0 && (
        <button type="button" onClick={() => setShowAll(true)} data-qa="show-all-sports"
          className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 py-2 text-[13px] font-semibold text-slate-600 hover:border-brand-400 hover:text-brand-700 dark:border-slate-600 dark:text-slate-300">
          Show all {shown.length} sports<ChevronDown size={14} aria-hidden />
        </button>
      )}
      {!short && !query.trim() && sports.length > SEARCH_FROM && (
        <button type="button" onClick={() => setShowAll(false)} className="mt-2 w-full py-1.5 text-[13px] font-semibold text-slate-500 hover:text-brand-700">Show fewer</button>
      )}
      {query.trim() && !tiles.length && <p className="mt-2 text-sm text-slate-500">No sport matches "{query.trim()}".</p>}
    </div>
  );
}

/** Step: how each picked sport is played (format) and who plays (categories). Optional. */
export function SportsSetupStep({ picker, onAddSports }: { picker: SportPicker; onAddSports: () => void }) {
  const { eventId, formats, refresh, toggleSport, shownRows, arriving, count, isLoading } = picker;
  if (isLoading || !eventId) return <Spinner />;
  if (!count) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400" data-qa="setup-no-sports">
        No sports picked yet.{' '}
        <button type="button" onClick={onAddSports} className="font-semibold text-brand-700 hover:underline dark:text-brand-300">Pick sports first</button>, or continue and add them later.
      </div>
    );
  }
  return (
    <ul className="space-y-3" data-qa="sport-categories">
      {shownRows.map((r) => <SportSetup key={r.ts.id} row={r} eventId={eventId} formats={formats} onChanged={refresh} onRemove={() => toggleSport(r.sport)} />)}
      {arriving.map((s) => (
        <li key={s.id} className="flex items-center gap-2 rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-500 dark:border-slate-700" data-qa="sport-row-pending">
          <span className="text-xl leading-none" aria-hidden>{s.icon || '🏅'}</span>
          <span className="font-bold text-slate-900 dark:text-white">{s.name}</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs"><Loader2 size={13} className="animate-spin" aria-hidden />Adding</span>
        </li>
      ))}
    </ul>
  );
}

/** One picked sport: how it is played (format) and who plays (categories). */
function SportSetup({ row, eventId, formats, onChanged, onRemove }: {
  row: EventSportRow; eventId: string; formats: any[]; onChanged: () => Promise<unknown>; onRemove: () => void;
}) {
  const { data: catalogue = [] } = useApi<any[]>(`/disciplines?sport_id=${row.ts.sport_id}&championship_id=${eventId}`);
  // Some sports already have a "Whole sport" discipline in the catalogue: offer that one, not a second.
  const hasOwnWhole = catalogue.some((d) => d.name?.trim().toLowerCase() === WHOLE_SPORT.toLowerCase());
  const options = [...(hasOwnWhole ? [] : [{ id: null as string | null, name: WHOLE_SPORT }]), ...sortByCategory(catalogue, (d) => d.name)];
  const drawOf = (id: string | null) => row.draws.find((d) => (d.discipline_id ?? null) === id);
  const [pendingFormat, setPendingFormat] = useState<string | null>(null);
  const catKey = (id: string | null) => id ?? 'whole';
  const idOfKey = (k: string) => (k === 'whole' ? null : k);
  const createdDraw = useRef<Record<string, string>>({});
  const cats = useQueuedToggle({
    serverOn: (k) => !!drawOf(idOfKey(k)),
    errorText: 'Could not update the category',
    onIdle: onChanged,
    apply: async (k, on) => {
      const id = idOfKey(k);
      if (on) {
        const d = catalogue.find((x) => x.id === id);
        const created: any = await api('POST', '/tournament-disciplines', {
          tournament_sport_id: row.ts.id, discipline_id: id, venue_id: null, format_id: null,
          ...(d ? { entry_type: d.entry_type ?? 'team', squad_min: d.squad_min ?? 1, squad_max: d.squad_max ?? 15 } : WHOLE_SPORT_SQUAD),
        });
        createdDraw.current[k] = created.id;
        return;
      }
      const drawId = drawOf(id)?.id ?? createdDraw.current[k];
      if (drawId) await api('DELETE', `/tournament-disciplines/${drawId}`);
      delete createdDraw.current[k];
    },
  });
  const catOn = (id: string | null) => cats.isOn(catKey(id));
  const shownFormat = pendingFormat ?? row.ts.format_id;
  const ranking = !!eventTemplateFor(row.sport.name);

  const setFormat = async (formatId: string) => {
    setPendingFormat(formatId);
    try { await api('PATCH', `/tournament-sports/${row.ts.id}`, { format_id: formatId }); await onChanged(); }
    catch (e: any) { toast.error(e.message ?? 'Could not change the format'); } finally { setPendingFormat(null); }
  };

  return (
    <li className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/30" data-qa="sport-row">
      <div className="flex items-center gap-2">
        <span className="text-xl leading-none" aria-hidden>{row.sport.icon || '🏅'}</span>
        <span className="min-w-0 flex-1 font-bold text-slate-900 dark:text-white">{row.sport.name}</span>
        <button type="button" onClick={onRemove} title={`Remove ${row.sport.name}`} aria-label={`Remove ${row.sport.name}`}
          className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"><Trash2 size={15} /></button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:items-start">
        <span className="pt-1 text-[12px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Format</span>
        {ranking ? (
          <span className="pt-1 text-[13px] text-slate-600 dark:text-slate-300">Rankings <span className="text-slate-400">(times, distances or scores)</span></span>
        ) : (
          <div className="flex flex-wrap gap-1.5" data-qa="format-pills">
            {formats.filter((f) => !isRankingName(f.name)).map((f) => (
              <Pill key={f.id} on={shownFormat === f.id} disabled={f.locked} onClick={() => setFormat(f.id)} title={f.locked ? 'Not on this event’s plan' : undefined}>
                {f.locked ? `🔒 ${f.name}` : f.name}
              </Pill>
            ))}
          </div>
        )}
        <span className="pt-1 text-[12px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Categories</span>
        <div>
          <div className="flex flex-wrap gap-1.5" data-qa="category-pills">
            {options.map((o) => (
              <Pill key={o.id ?? 'whole'} on={catOn(o.id)} onClick={() => cats.toggle(catKey(o.id))}>{o.name}</Pill>
            ))}
          </div>
          {!options.some((o) => catOn(o.id)) && <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">No category yet. Pick one now or add it later in Setup.</p>}
        </div>
      </div>
    </li>
  );
}

function Pill({ on, disabled, onClick, title, children }: { on: boolean; disabled?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={on} title={title}
      className={cn('inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50',
        on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')}>
      {on && <Check size={12} strokeWidth={3} aria-hidden />}{children}
    </button>
  );
}
