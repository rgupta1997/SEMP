import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, ChevronDown, ChevronsDownUp, ChevronsUpDown, Layers, ListPlus, MapPin, Medal, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { useApi, useApiMutation } from '../../../lib/hooks';
import {
  DISCIPLINE_GENDERS, DISCIPLINE_GENDER_LABEL, DISCIPLINE_RESULT_TYPES, DISCIPLINE_RESULT_TYPE_LABEL, ENTRY_TYPE, SUB_EVENT_SCOPES,
  SUB_EVENT_SCOPE_KEY, TOURNAMENT_DISCIPLINE_STATUS, pluralise, subEventScopeOf, tieLayoutsFor,
  type DisciplineGender, type DisciplineResultType, type SubEventScope, type TieSpec,
} from '@semp/shared';
import { TieLayoutEditor, type TieLayoutValue } from '../../../features/scoring/TieLayoutEditor';
import { usePermissions } from '../../../lib/permissions';
import { isPoolShapedFormat, titleCase } from '../../../lib/format';
import { eventTemplateFor } from '../../../features/scoring/templates';
import { Button, cn, confirmDialog, EmptyState, Field, Input, Modal, PILL_PICK, SearchInput, Select, Spinner, StatusBadge, toast } from '../../../components/ui';
import { PickList } from '../../../components/PickList';
import { ChoiceCards, MODAL_BTN_DELETE, MODAL_BTN_GHOST, MODAL_BTN_PRIMARY, MODAL_FIELD, MODAL_HINT, MODAL_LABEL, ModalBox } from '../../../features/organization/ModalParts';
import { IconAction } from '../../../components/CrewPanel';
import { PillButton, sortByCategory } from '../../../features/schedule/ScheduleParts';
import { StageConfigWizard } from '../../../components/StageConfigWizard';
import { useEventPlan } from '../../../lib/eventPlan';

// Ranking/event sports (powerlifting, swimming, athletics) have no head-to-head matches,
// so they're locked to the "Rankings" format. `eventTemplateFor` is the same per-sport
// check the scoring console uses to default these sports to the event console.
const isRankingFormat = (name?: string | null) => !!name && name.trim().toLowerCase().includes('rank');
const isRankingSport = (sportName?: string | null) => !!eventTemplateFor(sportName);

/** True when the sport's races rank differently (athletics: times and distances), so a new discipline must say which. */
const mixesResultTypes = (sportName?: string | null) => {
  const ev = eventTemplateFor(sportName)?.event;
  return !!ev && new Set(ev.subEvents.map((se) => se.resultType ?? ev.result.resultType)).size > 1;
};

/** The sport's own word for a race: "Race", "Weight category", "Event". */
const subEventNounOf = (sportName?: string | null) => eventTemplateFor(sportName)?.event?.subEventNoun ?? 'Race';
const scopeHint = (noun: string) =>
  `"All" lets the scorer pick ${pluralise(noun.toLowerCase())} in one console, from this sport's generic disciplines plus the ones of this discipline's gender.`;

/** One race, or every race the event offers for its gender (ranking sports only). */
function SubEventScopeSelect({ value, onChange, sportName, label, hint }:
  { value: SubEventScope; onChange: (v: SubEventScope) => void; sportName?: string | null; label?: string; hint?: string }) {
  const noun = subEventNounOf(sportName).toLowerCase();
  const names: Record<SubEventScope, string> = { one: `Just this ${noun}`, all: `All ${pluralise(noun)} (like Whole sport)` };
  return (
    <div data-qa="sub-event-scope">
      <span className={MODAL_LABEL}>{label ?? `${titleCase(pluralise(noun))} in this discipline`}</span>
      <PickList value={value} onChange={(v) => onChange(v as SubEventScope)} ariaLabel={label ?? 'Events in this discipline'} className={PILL_PICK}
        options={SUB_EVENT_SCOPES.map((s) => ({ value: s, label: names[s] }))} />
      <p className={MODAL_HINT}>{hint ?? scopeHint(noun)}</p>
    </div>
  );
}

/** format_config with the scope set (or removed for 'one'), every other key kept. */
const withScope = (config: unknown, scope: SubEventScope): Record<string, unknown> => {
  const { [SUB_EVENT_SCOPE_KEY]: _old, ...rest } = (config ?? {}) as Record<string, unknown>;
  return scope === 'one' ? rest : { ...rest, [SUB_EVENT_SCOPE_KEY]: scope };
};

/* ----------------------------- Add sports modal ----------------------------- */
// Tap sport tiles to select several at once; choose a fixture format for each,
// then add them all. Super admins can also create a brand-new sport inline.
function AddSportModal({ tournamentId, existingSportIds, eventId, onClose }: { tournamentId: string; existingSportIds: Set<string>; eventId: string; onClose: () => void }) {
  const { isSuper } = usePermissions();
  const { data: sports = [], isLoading: sportsLoading } = useApi<any[]>('/sports');
  const formats = useLockedFormats(eventId);
  // sportId -> chosen format id ('' until picked). Presence = selected.
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState('');
  const [error, setError] = useState<string | null>(null);

  const available = sports.filter((s) => !existingSportIds.has(s.id));
  // Default new sports to Knockout (organisers can still pick another format below).
  const defaultFormat = (formats.find((f) => f.name === 'Knockout') ?? formats[0])?.id ?? '';
  // Ranking/event sports are forced onto the Rankings format (when it's seeded).
  const rankingFormatId = formats.find((f) => isRankingFormat(f.name))?.id ?? '';
  const sportNameOf = (id: string) => sports.find((s) => s.id === id)?.name;
  const lockedToRanking = (id: string) => !!rankingFormatId && isRankingSport(sportNameOf(id));
  // The format a sport defaults to when tapped: Rankings for event sports, else Knockout.
  const formatFor = (id: string) => (lockedToRanking(id) ? rankingFormatId : defaultFormat);

  const toggle = (id: string) => setSelected((m) => {
    const next = { ...m };
    if (id in next) delete next[id]; else next[id] = formatFor(id);
    return next;
  });
  const setFormat = (id: string, fid: string) => setSelected((m) => ({ ...m, [id]: fid }));
  // Copy-to-all skips ranking sports - they stay on Rankings regardless of the choice.
  const setAllFormats = (fid: string) => setSelected((m) => Object.fromEntries(Object.keys(m).map((id) => [id, lockedToRanking(id) ? rankingFormatId : fid])));
  const selectedIds = Object.keys(selected);

  // The format picker lives below the sport grid (often below the fold). When the
  // first sport is tapped, scroll it into view so organisers don't miss this step.
  const formatSectionRef = useRef<HTMLDivElement>(null);
  const hadSelection = useRef(false);
  useEffect(() => {
    if (selectedIds.length > 0 && !hadSelection.current) {
      formatSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    hadSelection.current = selectedIds.length > 0;
  }, [selectedIds.length]);

  const createSport = useApiMutation((body: any) => api('POST', '/sports', body), ['/sports']);
  // Add every selected sport in parallel, then refetch this season's sports once.
  const addSports = useApiMutation(
    async (entries: { sport_id: string; format_id: string }[]) => {
      await Promise.all(entries.map((e) => api('POST', '/tournament-sports', { tournament_id: tournamentId, sport_id: e.sport_id, format_id: e.format_id })));
    },
    [`/tournament-sports?tournament_id=${tournamentId}`],
    onClose,
  );

  const addNewSport = async () => {
    setError(null);
    if (!newName.trim()) { setError('Sport name required'); return; }
    try {
      const s: any = await createSport.mutateAsync({ name: newName.trim(), icon: newIcon || undefined });
      setSelected((m) => ({ ...m, [s.id]: defaultFormat }));
      setCreatingNew(false); setNewName(''); setNewIcon('');
    } catch (e: any) { setError(e.message ?? 'Could not create sport'); }
  };

  const submit = () => {
    setError(null);
    if (selectedIds.length === 0) { setError('Tap at least one sport'); return; }
    const missing = selectedIds.some((id) => !selected[id]);
    if (missing) { setError('Pick a fixture format for every selected sport'); return; }
    addSports.mutate(selectedIds.map((id) => ({ sport_id: id, format_id: selected[id] })), { onError: (e: any) => setError(e.message) });
  };

  const sportName = (id: string) => sports.find((s) => s.id === id)?.name ?? 'Sport';
  const sportIcon = (id: string) => sports.find((s) => s.id === id)?.icon;

  return (
    <Modal
      title="Add sports"
      onClose={onClose}
      size="4xl"
      banner={(
        <div className="min-w-0">
          <div className="truncate text-lg font-bold text-white">Add sports</div>
          <div className="mt-1 text-xs text-blue-100/80">Tap the sports this season will run, then choose a fixture format for each.</div>
        </div>
      )}
      footer={(
        <>
          {error && <p className="mb-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500 dark:text-slate-400">{selectedIds.length} selected</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button onClick={submit} disabled={selectedIds.length === 0 || addSports.isPending}>{addSports.isPending ? 'Adding…' : `Add ${selectedIds.length || ''} sport${selectedIds.length === 1 ? '' : 's'}`}</Button>
            </div>
          </div>
        </>
      )}
    >
      {sportsLoading ? (
        <div className="grid place-items-center py-8"><Spinner label="Loading sports…" /></div>
      ) : available.length === 0 ? (
        <p className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-4 py-6 text-center text-sm text-slate-400 dark:text-slate-500">Every sport is already in this season.</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {available.map((s) => {
            const isSel = s.id in selected;
            return (
              <button key={s.id} type="button" onClick={() => toggle(s.id)}
                className={`relative flex flex-col items-center gap-1 rounded-xl border p-3 text-center transition ${isSel ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-slate-200 hover:border-brand-300 dark:border-slate-800 dark:hover:border-brand-500/50'}`}>
                <span className="text-2xl">{s.icon || '◇'}</span>
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{s.name}</span>
                {isSel && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-brand-500 text-xs text-white">✓</span>}
              </button>
            );
          })}
        </div>
      )}

      {isSuper && (
        creatingNew ? (
          <div className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">New sport</span>
              <button type="button" onClick={() => setCreatingNew(false)} className="text-sm text-slate-500 hover:underline dark:text-slate-400">cancel</button>
            </div>
            <div className="grid grid-cols-[1fr_80px_auto] gap-2">
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Sport name" />
              <Input value={newIcon} onChange={(e) => setNewIcon(e.target.value)} placeholder="Icon" />
              <Button variant="outline" onClick={addNewSport} disabled={createSport.isPending}>{createSport.isPending ? 'Adding…' : 'Create'}</Button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setCreatingNew(true)} className="mt-2 text-sm font-medium text-brand-600 hover:underline dark:text-brand-300">+ Create a new sport</button>
        )
      )}

      {selectedIds.length > 0 && (
        <div className="mt-3 flex items-center justify-center gap-1.5 rounded-lg bg-brand-50 px-3 py-2 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
          <span aria-hidden className="animate-bounce">↓</span>
          Next: choose a fixture format for each selected sport below
        </div>
      )}

      {selectedIds.length > 0 && (
        <div ref={formatSectionRef} className="mt-5 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Fixture format per sport</div>
            {selectedIds.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                Copy to all
                <Select value="" onChange={(e) => { if (e.target.value) setAllFormats(e.target.value); }} className="w-44">
                  <option value="">- pick a format -</option>
                  {formatOptions(formats)}
                </Select>
              </label>
            )}
          </div>
          {selectedIds.map((id) => (
            <div key={id} className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{sportIcon(id) ? `${sportIcon(id)} ` : ''}{sportName(id)}</span>
              {lockedToRanking(id) ? (
                <Select value={rankingFormatId} disabled className="w-56" title="Ranking sports have no head-to-head matches">
                  <option value={rankingFormatId}>Rankings</option>
                </Select>
              ) : (
                <Select value={selected[id]} onChange={(e) => setFormat(id, e.target.value)} className="w-56">
                  <option value="">- select a format -</option>
                  {formatOptions(formats)}
                </Select>
              )}
            </div>
          ))}
        </div>
      )}

    </Modal>
  );
}

/* ----------------------------- Add discipline modal ----------------------------- */
const WHOLE = '__whole__';

// Squad size is a property of the entry type, not a free-form number: an individual
// entry is one competitor, doubles is a pair. `fixed` types can't be edited; team /
// relay keep sensible starting squads the organiser can still adjust.
// In a ranking sport (swimming, athletics) an "individual" entry is an institute's competitors
// in one race, so how many it may enter is the organiser's to set; elsewhere it is one person.
const squadIsFixed = (entry: string, sportName?: string | null) =>
  (SQUAD_BY_ENTRY[entry]?.fixed ?? false) && !(entry === 'individual' && isRankingSport(sportName));

const SQUAD_BY_ENTRY: Record<string, { min: number; max: number; fixed: boolean }> = {
  individual: { min: 1, max: 1, fixed: true },
  doubles: { min: 2, max: 2, fixed: true },
  relay: { min: 4, max: 4, fixed: false },
  team: { min: 1, max: 15, fixed: false },
};

// Tap discipline tiles to add several at once. Venue + fixture format are chosen
// once and applied to all selected ("copy for all"). Master disciplines keep their
// own entry type + squad; the "Whole sport" tile (always available, so individual
// or single-discipline sports work too) takes its own entry type + squad.
function AddDisciplineModal({ tournamentSport, sportName, existing = [], venues, formats, drawsPath, eventId, onClose }: { tournamentSport: any; sportName?: string; existing?: any[]; venues: any[]; formats: any[]; drawsPath: string; eventId: string; onClose: () => void }) {
  const qc = useQueryClient();
  // The platform catalogue plus this event's own custom disciplines - never another event's.
  const disciplinesPath = `/disciplines?sport_id=${tournamentSport.sport_id}&championship_id=${eventId}`;
  const { data: disciplines = [], isLoading: disciplinesLoading } = useApi<any[]>(disciplinesPath);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [venueId, setVenueId] = useState(venues[0]?.id ?? '');     // default to the first venue when one exists
  const [formatId, setFormatId] = useState('');   // shared - applied to all ('' = inherit sport)
  const [wholeEntry, setWholeEntry] = useState('individual');
  const [wholeMin, setWholeMin] = useState('1');
  const [wholeMax, setWholeMax] = useState('1');
  const wholeSquadFixed = squadIsFixed(wholeEntry, sportName);
  const onWholeEntryChange = (v: string) => {
    setWholeEntry(v);
    const s = SQUAD_BY_ENTRY[v];
    if (s) { setWholeMin(String(s.min)); setWholeMax(String(s.max)); }
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sportFormatName = formats.find((f) => f.id === tournamentSport.format_id)?.name;
  // The event's plan may cap disciplines per sport (Free: one).
  const plan = useEventPlan(eventId);
  const discCap = plan.limit('disciplines_per_sport')?.cap ?? null;
  const discRoom = discCap === null ? Infinity : Math.max(0, discCap - existing.filter((d: any) => d.discipline_id).length);

  // Inline "create a new discipline" - this modal is organiser-scoped, so the option
  // is only ever shown to the organiser. The new discipline is added to this sport's
  // catalogue and auto-selected so it can be added in the same action.
  const [creatingDisc, setCreatingDisc] = useState(false);
  // Per selected named discipline, so "Men" and "Women" can each take their own setting.
  const [scopes, setScopes] = useState<Record<string, SubEventScope>>({});
  const [dName, setDName] = useState('');
  const [dEntry, setDEntry] = useState('team');
  const [dMin, setDMin] = useState('1');
  const [dMax, setDMax] = useState('15');
  const dSquadFixed = SQUAD_BY_ENTRY[dEntry]?.fixed ?? false;
  // Gender ('' = generic) and, where the sport mixes times and distances, how it ranks.
  const [dGender, setDGender] = useState<DisciplineGender | ''>('');
  const [dResult, setDResult] = useState<DisciplineResultType | ''>('');
  const ranking = isRankingSport(sportName);
  const asksResult = ranking && mixesResultTypes(sportName);
  // Selecting an entry type resets the squad to that type's natural size.
  const onDEntryChange = (v: string) => {
    setDEntry(v);
    const s = SQUAD_BY_ENTRY[v];
    if (s) { setDMin(String(s.min)); setDMax(String(s.max)); }
  };
  const createDiscipline = useApiMutation((body: any) => api('POST', '/disciplines', body), [disciplinesPath]);
  const addNewDiscipline = async () => {
    setError(null);
    if (!dName.trim()) { setError('Discipline name required'); return; }
    if (asksResult && !dResult) { setError('Choose how this discipline is ranked: time or distance'); return; }
    const min = Number(dMin), max = Number(dMax);
    if (min > max) { setError('Squad min cannot exceed max'); return; }
    try {
      // Belongs to this event only: other organisers never see it in their list.
      const d: any = await createDiscipline.mutateAsync({
        sport_id: tournamentSport.sport_id, championship_id: eventId, name: dName.trim(), entry_type: dEntry, squad_min: min, squad_max: max,
        gender: dGender || null, result_type: asksResult ? dResult : null,
      });
      await qc.invalidateQueries({ queryKey: [disciplinesPath] });
      setSelected((s) => new Set(s).add(d.id));
      // A discipline made here usually groups races ("Men"), so it starts on "all".
      if (ranking) setScopes((s) => ({ ...s, [d.id]: 'all' }));
      setCreatingDisc(false); setDName(''); setDEntry('team'); setDMin('1'); setDMax('15'); setDGender(''); setDResult('');
    } catch (e: any) { setError(e.message ?? 'Could not create discipline'); }
  };

  // Disciplines already added to this sport can't be added again (whole-sport = null draw).
  const addedIds = useMemo(() => new Set(existing.map((d) => d.discipline_id ?? WHOLE)), [existing]);
  const labelFor = (id: string) => (id === WHOLE ? 'Whole sport' : (disciplines.find((x) => x.id === id)?.name ?? 'discipline'));

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ids = [...selected];
  const wholeSelected = selected.has(WHOLE);
  const scopeIds = ranking ? ids.filter((id) => id !== WHOLE) : [];

  const submit = async () => {
    setError(null);
    if (ids.length === 0) { setError('Tap at least one discipline'); return; }
    if (ids.filter((id) => id !== WHOLE).length > discRoom) {
      setError(discRoom === 0
        ? `This event’s plan includes ${discCap} discipline${discCap === 1 ? '' : 's'} per sport, and this sport is full.`
        : `This event’s plan includes ${discCap} discipline${discCap === 1 ? '' : 's'} per sport - pick at most ${discRoom} more.`);
      return;
    }
    if (wholeSelected && Number(wholeMin) > Number(wholeMax)) { setError('Whole-sport squad min cannot exceed max'); return; }
    const items = ids.map((id) => {
      const base = { tournament_sport_id: tournamentSport.id, venue_id: venueId || null, format_id: formatId || null };
      const body = id === WHOLE
        ? { ...base, discipline_id: null, entry_type: wholeEntry, squad_min: Number(wholeMin), squad_max: Number(wholeMax) }
        : (() => {
          const d = disciplines.find((x) => x.id === id);
          const scope = scopeIds.includes(id) ? scopes[id] ?? 'one' : 'one';
          return {
            ...base, discipline_id: id, entry_type: d?.entry_type ?? 'team', squad_min: d?.squad_min ?? 1, squad_max: d?.squad_max ?? 15,
            ...(scope !== 'one' ? { format_config: withScope({}, scope) } : {}),
          };
        })();
      return { id, label: labelFor(id), body };
    });

    setBusy(true);
    const results = await Promise.allSettled(items.map((it) => api('POST', '/tournament-disciplines', it.body)));
    await qc.invalidateQueries({ queryKey: [drawsPath] });
    const dupes: string[] = [];
    const others: string[] = [];
    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        if ((r.reason as any)?.status === 409) dupes.push(items[i].label);
        else others.push(`${items[i].label} (${(r.reason as any)?.message ?? 'failed'})`);
      }
    });
    setBusy(false);
    if (dupes.length === 0 && others.length === 0) { onClose(); return; }
    // Keep only the failed tiles selected so the user can see/adjust them.
    const failed = new Set(items.filter((_, i) => results[i].status === 'rejected').map((it) => it.id));
    setSelected(failed);
    const parts: string[] = [];
    if (dupes.length) parts.push(`Already added to this sport: ${dupes.join(', ')}.`);
    if (others.length) parts.push(`Couldn't add: ${others.join(', ')}.`);
    setError(parts.join(' '));
  };

  const Tile = ({ id, title, subtitle }: { id: string; title: string; subtitle: string }) => {
    const sel = selected.has(id);
    const added = addedIds.has(id);
    return (
      <button type="button" disabled={added} onClick={() => toggle(id)}
        className={`relative flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left transition ${added ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-800/40' : sel ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-slate-200 hover:border-brand-300 dark:border-slate-800 dark:hover:border-brand-500/50'}`}>
        <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{title}</span>
        <span className="text-xs text-slate-400 dark:text-slate-500">{added ? 'already added' : subtitle}</span>
        {sel && !added && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-brand-500 text-xs text-white">✓</span>}
        {added && <span className="absolute right-1.5 top-1.5 text-xs font-medium text-slate-400 dark:text-slate-500">✓ added</span>}
      </button>
    );
  };

  return (
    <Modal
      title="Add disciplines"
      onClose={onClose}
      wide
      // Same dark banner as the fixture and people-picker modals - a breadcrumb
      // naming the sport this is scoped to, the bold title, then the
      // instruction that used to sit as its own paragraph in the body.
      banner={(
        <div className="min-w-0">
          {sportName && (
            <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-blue-300">{sportName}</div>
          )}
          <div className="mt-1 truncate text-lg font-bold text-white">Add disciplines</div>
          <div className="mt-1 text-xs text-blue-100/80">Tap the disciplines to add. Venue &amp; fixture format apply to all selected.</div>
        </div>
      )}
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tile id={WHOLE} title="Whole sport" subtitle="no sub-discipline" />
        {!disciplinesLoading && disciplines.map((d) => (
          <Tile key={d.id} id={d.id} title={d.name}
            subtitle={`${d.entry_type ?? 'team'} · squad ${d.squad_min ?? 1}–${d.squad_max ?? 15}${d.gender ? ` · ${DISCIPLINE_GENDER_LABEL[d.gender as DisciplineGender] ?? d.gender}` : ''}${d.championship_id ? ' · this event only' : ''}`} />
        ))}
      </div>
      {disciplinesLoading ? (
        <div className="mt-2 grid place-items-center py-4"><Spinner label="Loading disciplines…" /></div>
      ) : disciplines.length === 0 ? (
        <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">No sub-disciplines defined for this sport - add a whole-sport discipline above, or create one below.</p>
      ) : null}

      {creatingDisc ? (
        <div className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">New discipline</span>
            <button type="button" onClick={() => setCreatingDisc(false)} className="text-sm text-slate-500 hover:underline dark:text-slate-400">cancel</button>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1fr_130px_80px_80px_auto] sm:items-end">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Name</span>
              <Input value={dName} onChange={(e) => setDName(e.target.value)} placeholder="e.g. U-19, Women's" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Entry</span>
              <Select value={dEntry} onChange={(e) => onDEntryChange(e.target.value)} className="w-full">
                {ENTRY_TYPE.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Min</span>
              <Input type="number" min={1} value={dMin} disabled={dSquadFixed} onChange={(e) => setDMin(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Max</span>
              <Input type="number" min={1} value={dMax} disabled={dSquadFixed} onChange={(e) => setDMax(e.target.value)} />
            </label>
            <Button variant="outline" onClick={addNewDiscipline} disabled={createDiscipline.isPending}>{createDiscipline.isPending ? 'Adding…' : 'Create'}</Button>
          </div>
          {ranking && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Gender</span>
                <Select value={dGender} onChange={(e) => setDGender(e.target.value as DisciplineGender | '')} className="w-full" data-qa="new-discipline-gender">
                  <option value="">Generic (any)</option>
                  {DISCIPLINE_GENDERS.map((g) => <option key={g} value={g}>{DISCIPLINE_GENDER_LABEL[g]}</option>)}
                </Select>
              </label>
              {asksResult && (
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Ranked by</span>
                  <Select value={dResult} onChange={(e) => setDResult(e.target.value as DisciplineResultType | '')} className="w-full" data-qa="new-discipline-result">
                    <option value="">Choose…</option>
                    {DISCIPLINE_RESULT_TYPES.filter((t) => t !== 'weight').map((t) => <option key={t} value={t}>{DISCIPLINE_RESULT_TYPE_LABEL[t]}</option>)}
                  </Select>
                </label>
              )}
            </div>
          )}
        </div>
      ) : (
        <button type="button" onClick={() => setCreatingDisc(true)} className="mt-2 text-sm font-medium text-brand-600 hover:underline dark:text-brand-300">+ Create a new discipline</button>
      )}

      {ids.length > 0 && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Applied to all selected</div>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Field label="Venue">
              <Select value={venueId} onChange={(e) => setVenueId(e.target.value)}>
                <option value="">- unassigned -</option>
                {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </Field>
            <Field label="Fixture format" hint="Override the draw, or inherit the sport's format.">
              <Select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
                <option value="">Same as sport{sportFormatName ? ` (${sportFormatName})` : ''}</option>
                {formatOptions(formats)}
              </Select>
            </Field>
          </div>
          {scopeIds.length > 0 && (
            <div className="grid gap-x-3 sm:grid-cols-2" data-qa="scope-list">
              {scopeIds.map((id, i) => (
                <SubEventScopeSelect key={id} value={scopes[id] ?? 'one'} onChange={(v) => setScopes((s) => ({ ...s, [id]: v }))}
                  sportName={sportName} label={labelFor(id)} hint={i === 0 ? undefined : ''} />
              ))}
            </div>
          )}
          {wholeSelected && (
            <div className="grid grid-cols-3 gap-x-3">
              <Field label="Whole-sport entry">
                <Select value={wholeEntry} onChange={(e) => onWholeEntryChange(e.target.value)}>
                  {ENTRY_TYPE.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
                </Select>
              </Field>
              <Field label="Squad min"><Input type="number" min={1} value={wholeMin} disabled={wholeSquadFixed} onChange={(e) => setWholeMin(e.target.value)} /></Field>
              <Field label="Squad max" hint={isRankingSport(sportName) && wholeEntry === 'individual' ? 'How many competitors an institute may enter in each race.' : undefined}><Input type="number" min={1} value={wholeMax} disabled={wholeSquadFixed} onChange={(e) => setWholeMax(e.target.value)} /></Field>
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="mt-5 flex items-center justify-between">
        <span className="text-sm text-slate-500 dark:text-slate-400">{ids.length} selected</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={ids.length === 0 || busy} onClick={submit}>{busy ? 'Adding…' : `Add ${ids.length || ''} discipline${ids.length === 1 ? '' : 's'}`}</Button>
        </div>
      </div>
    </Modal>
  );
}

/* ----------------------------- Edit / delete discipline modal ----------------------------- */
function EditDisciplineModal({ discipline, sportName, sportFormatId, venues, formats, path, fixturesPath, onClose, onNeedsStageConfig }:
  { discipline: any; sportName: string; sportFormatId?: string | null; venues: any[]; formats: any[]; path: string; fixturesPath: string; onClose: () => void; onNeedsStageConfig: () => void }) {
  const [venueId, setVenueId] = useState(discipline.venue_id ?? '');
  const [entryType, setEntryType] = useState(discipline.entry_type ?? 'team');
  const [squadMin, setSquadMin] = useState(String(discipline.squad_min ?? 1));
  const [squadMax, setSquadMax] = useState(String(discipline.squad_max ?? 15));
  const [formatId, setFormatId] = useState(discipline.format_id ?? ''); // '' = inherit the sport's format
  const [status, setStatus] = useState(discipline.status ?? 'upcoming');
  const [error, setError] = useState<string | null>(null);
  // The team-tie layout, when the organiser touches it (null = leave as saved).
  const [tieLayout, setTieLayout] = useState<TieLayoutValue | null>(null);
  const storedScoring = discipline.format_config?.scoring;
  const storedTie: TieSpec | undefined = storedScoring?.fixtureType === 'tie' ? storedScoring.tie : undefined;
  // Only a named discipline of a ranking sport can run several races; Whole sport already does.
  const offersScope = !!discipline.discipline_id && isRankingSport(sportName);
  const storedScope = subEventScopeOf(discipline.format_config);
  const [scope, setScope] = useState<SubEventScope>(storedScope);
  const offersTie = entryType === 'team' && tieLayoutsFor(sportName).length > 0;
  const sportFormatName = formats.find((f) => f.id === sportFormatId)?.name;
  const squadFixed = squadIsFixed(entryType, sportName);
  const onEntryTypeChange = (v: string) => {
    setEntryType(v);
    const s = SQUAD_BY_ENTRY[v];
    if (s) { setSquadMin(String(s.min)); setSquadMax(String(s.max)); }
  };

  // Whether saving will also touch the draw, and how. Blank format_id means
  // "inherit the sport's", so the EFFECTIVE new format - not the raw id - is what
  // decides whether this is buildable by the plain regenerate route at all.
  const formatChanged = formatId !== (discipline.format_id ?? '');
  const effectiveNewFormatName = formatId ? formats.find((f) => f.id === formatId)?.name : sportFormatName;
  const targetPoolShaped = isPoolShapedFormat(effectiveNewFormatName);
  // Pool-shaped formats (Groups + Knockout and the like) can only ever be built by
  // the stage-config wizard - the plain generate route below produces pools XOR a
  // bracket, never both (EOS-127) - so those hand off to the wizard instead of
  // attempting a regenerate that would silently come out wrong.
  const willAutoRegenerate = formatChanged && !targetPoolShaped;
  const willNeedStageConfig = formatChanged && targetPoolShaped;

  const update = useApiMutation((body: any) => api('PATCH', `/tournament-disciplines/${discipline.id}`, body), [path]);
  const remove = useApiMutation(() => api('DELETE', `/tournament-disciplines/${discipline.id}`), [path], onClose);
  // Same endpoint the Schedule page's own Regenerate button calls - its guards
  // (refuses over played matches, incremental-adds onto a genuine league draw,
  // otherwise rebuilds) apply here exactly as they would there.
  const regenerate = useApiMutation((body: any) => api('POST', `/tournament-disciplines/${discipline.id}/fixtures/generate`, body), [path, fixturesPath]);

  const save = () => {
    setError(null);
    // Only the team-tie layout is written to format_config.scoring, and only when the
    // organiser changed it; every other key in format_config is carried over as-is.
    let formatConfig: Record<string, unknown> | undefined;
    if (tieLayout) {
      const { scoring: _old, ...rest } = (discipline.format_config ?? {}) as Record<string, unknown>;
      formatConfig = tieLayout.standard
        ? rest
        : { ...rest, scoring: { fixtureType: 'tie', scoringMode: storedScoring?.scoringMode ?? 'detailed', tie: tieLayout.spec } };
    }
    if (offersScope && scope !== storedScope) formatConfig = withScope(formatConfig ?? discipline.format_config, scope);
    update.mutate(
      {
        venue_id: venueId || null,
        format_id: formatId || null,
        entry_type: entryType,
        squad_min: Number(squadMin),
        squad_max: Number(squadMax),
        status,
        ...(formatConfig ? { format_config: formatConfig } : {}),
      },
      {
        onSuccess: () => {
          if (willNeedStageConfig) { onNeedsStageConfig(); return; }
          if (!willAutoRegenerate) { onClose(); return; }
          // `replace: true` always - this modal only reaches here because the
          // organiser deliberately changed the format and asked to save it, which
          // is the same explicit consent the Schedule page's confirm dialog
          // collects before it does the same thing.
          regenerate.mutate({ replace: true }, {
            onSuccess: () => { toast.success('Format saved and the draw was regenerated'); onClose(); },
            // The format itself is already saved at this point - only the rebuild
            // failed (most likely because matches have already been played), so
            // this stays open and says so rather than pretending nothing happened.
            onError: (e: any) => setError(`Saved the new format, but the draw could not be regenerated: ${e.message}`),
          });
        },
        onError: (e: any) => setError(e.message),
      },
    );
  };

  const name = discipline.disciplines?.name ?? sportName;
  const formatHint = willAutoRegenerate
    ? 'Saving will regenerate this draw right away with the new format.'
    : willNeedStageConfig
      ? 'This format needs pool configuration - saving opens the stage-config wizard next.'
      : 'Changing this affects the next draw - regenerate on the Schedule tab to apply.';
  return (
    <Modal
      title={`Edit discipline · ${name}`}
      onClose={onClose}
      banner={(
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-300">Edit discipline</div>
          <div className="mt-1 truncate text-lg font-bold text-white">{name}</div>
        </div>
      )}
      footer={(
        <div className="flex w-full items-center gap-2">
          <button type="button" aria-label="Delete discipline" title={remove.isPending ? 'Deleting…' : 'Delete discipline'} disabled={remove.isPending}
            onClick={async () => { if (await confirmDialog({ title: 'Delete discipline', confirmLabel: 'Delete discipline', message: `Delete the “${name}” discipline? Its unplayed fixtures and team entries will be removed. A discipline with completed or scored matches can’t be deleted.` })) remove.mutate(undefined, { onError: (e: any) => setError(e.message) }); }}
            className={cn(MODAL_BTN_DELETE, 'mr-auto')}>
            <Trash2 size={15} aria-hidden />
          </button>
          <button type="button" onClick={onClose}
            className={MODAL_BTN_GHOST}>Cancel</button>
          <button type="button" onClick={save} disabled={update.isPending || regenerate.isPending}
            className={MODAL_BTN_PRIMARY}>
            {update.isPending ? 'Saving…' : regenerate.isPending ? 'Regenerating…'
              : willAutoRegenerate ? 'Save and regenerate fixtures' : willNeedStageConfig ? 'Save and configure stages' : 'Save changes'}
          </button>
        </div>
      )}
    >
      <div className="space-y-3">
        <ModalBox title="Where and how" icon={<MapPin size={13} />}>
          <div>
            <span className={MODAL_LABEL}>Venue</span>
            <PickList value={venueId} onChange={setVenueId} ariaLabel="Venue" placeholder="Unassigned" className={PILL_PICK}
              options={[{ value: '', label: 'Unassigned' }, ...venues.map((v) => ({ value: v.id, label: v.name }))]} />
          </div>
          <div>
            <span className={MODAL_LABEL}>Fixture format</span>
            <PickList value={formatId} onChange={setFormatId} ariaLabel="Fixture format" className={PILL_PICK}
              options={[{ value: '', label: `Same as sport${sportFormatName ? ` (${sportFormatName})` : ''}` }, ...formatPickOptions(formats)]} />
            <p className={MODAL_HINT}>{formatHint}</p>
          </div>
        </ModalBox>

        <ModalBox title="Who enters" icon={<Users size={13} />}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-1">
              <span className={MODAL_LABEL}>Entry type</span>
              <PickList value={entryType} onChange={onEntryTypeChange} ariaLabel="Entry type" className={PILL_PICK}
                options={ENTRY_TYPE.map((t) => ({ value: t, label: titleCase(t) }))} />
            </div>
            <label className="block">
              <span className={MODAL_LABEL}>Squad min</span>
              <Input type="number" min={1} value={squadMin} disabled={squadFixed} onChange={(e) => setSquadMin(e.target.value)} className={MODAL_FIELD} />
            </label>
            <label className="block">
              <span className={MODAL_LABEL}>Squad max</span>
              <Input type="number" min={1} value={squadMax} disabled={squadFixed} onChange={(e) => setSquadMax(e.target.value)} className={MODAL_FIELD} />
            </label>
          </div>
          {isRankingSport(sportName) && entryType === 'individual' && <p className={cn(MODAL_HINT, '!mt-0')}>Squad max is how many competitors an institute may enter in this race.</p>}
        </ModalBox>

        <ModalBox title="Status" icon={<CalendarRange size={13} />}>
          <ChoiceCards label="Status" value={status} onChange={setStatus}
            options={TOURNAMENT_DISCIPLINE_STATUS.map((st) => ({ value: st as string, label: titleCase(st) }))} />
          {offersScope && <SubEventScopeSelect value={scope} onChange={setScope} sportName={sportName} />}
        </ModalBox>

        {offersTie && <ModalBox title="Team tie" icon={<Layers size={13} />}><TieLayoutEditor sport={sportName} stored={storedTie} onChange={setTieLayout} /></ModalBox>}

        <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
          Match structure (single / team tie / event) and scoring depth (live vs final score) are chosen by the official on the match console.
        </p>
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
      </div>
    </Modal>
  );
}

/* ----------------------------- Edit / remove sport modal ----------------------------- */
function EditSportModal({ ts, sportName, formats, onClose }: { ts: any; sportName: string; formats: any[]; onClose: () => void }) {
  // Ranking/event sports are locked to the Rankings format (no head-to-head matches).
  const rankingFormatId = formats.find((f) => isRankingFormat(f.name))?.id ?? '';
  const lockedToRanking = !!rankingFormatId && isRankingSport(sportName);
  const [formatId, setFormatId] = useState(lockedToRanking ? rankingFormatId : (ts.format_id ?? ''));
  const [error, setError] = useState<string | null>(null);
  const path = `/tournament-sports?tournament_id=${ts.tournament_id}`;

  const update = useApiMutation((body: any) => api('PATCH', `/tournament-sports/${ts.id}`, body), [path], onClose);
  const remove = useApiMutation(() => api('DELETE', `/tournament-sports/${ts.id}`), [path], onClose);

  const save = () => {
    setError(null);
    const fid = lockedToRanking ? rankingFormatId : formatId;
    if (!fid) { setError('Pick a fixture format'); return; }
    update.mutate({ format_id: fid }, { onError: (e: any) => setError(e.message) });
  };

  return (
    <Modal
      title={`Edit sport · ${sportName}`}
      onClose={onClose}
      banner={(
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-300">Edit sport</div>
          <div className="mt-1 truncate text-lg font-bold text-white">{sportName}</div>
        </div>
      )}
    >
      <Field label="Fixture format" hint="Changing this affects the next draw - regenerate on the Schedule tab to apply. Disciplines with their own format override are unaffected.">
        <Select value={formatId} disabled={lockedToRanking} onChange={(e) => setFormatId(e.target.value)} title={lockedToRanking ? 'Ranking sports have no head-to-head matches' : undefined}>
          {lockedToRanking ? (
            <option value={rankingFormatId}>Rankings</option>
          ) : (
            <>
              <option value="">- select a format -</option>
              {formatOptions(formats)}
            </>
          )}
        </Select>
      </Field>
      {error && <p className="mb-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="mt-2 flex items-center justify-between">
        <Button variant="ghost" className="text-rose-600 dark:text-rose-400"
          onClick={async () => { if (await confirmDialog({ title: 'Remove sport', confirmLabel: 'Remove sport', message: `Remove “${sportName}” from this season? Its disciplines, unplayed fixtures and team entries will be removed. A sport with completed or scored matches can’t be removed.` })) remove.mutate(undefined, { onError: (e: any) => setError(e.message) }); }}
          disabled={remove.isPending}
          aria-label="Remove sport"
          title={remove.isPending ? 'Removing…' : 'Remove sport'}>
          <Trash2 size={16} />
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={update.isPending} onClick={save}>{update.isPending ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </div>
    </Modal>
  );
}

/* ----------------------------- Tournament-sport card ----------------------------- */
const META = 'inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400';
const CHIP = 'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold';
/** Collapse every card by default past this many sports, so a long list stays scannable. */
const OPEN_UP_TO = 4;

const countOf = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Squad size as a reader would say it; nothing when neither bound is set. */
function squadLabel(min?: number | null, max?: number | null): string | null {
  if (min && max) return min === max ? `${min} players` : `${min}-${max} players`;
  if (max) return `Up to ${max} players`;
  if (min) return `${min}+ players`;
  return null;
}

function DisciplineRow({ d, sportName, format, overridden, venue, canEdit, onEdit, onStages, onDelete, deleting }: {
  d: any; sportName: string; format?: string; overridden: boolean; venue?: string; canEdit: boolean;
  onEdit: () => void; onStages?: () => void; onDelete: () => void; deleting: boolean;
}) {
  const squad = squadLabel(d.squad_min, d.squad_max);
  return (
    <li className="group flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 px-4 py-3 transition-colors hover:bg-slate-50/70 sm:flex-nowrap dark:border-slate-800 dark:hover:bg-slate-800/30">
      <button type="button" onClick={onEdit} disabled={!canEdit} title={canEdit ? 'Edit discipline' : undefined}
        className="min-w-0 flex-1 text-left disabled:cursor-default">
        <span className="block truncate text-sm font-semibold text-slate-800 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">
          {d.disciplines?.name ?? sportName}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {squad && <span className={META}><Users size={12} aria-hidden />{squad}</span>}
          <span className={cn(META, !venue && 'text-amber-600 dark:text-amber-400')}><MapPin size={12} aria-hidden />{venue ?? 'No venue yet'}</span>
        </span>
      </button>
      {/* Phone: chips drop under the name so the actions share its line. */}
      <span className="flex flex-wrap items-center gap-1.5 max-sm:order-last max-sm:w-full">
        {d.entry_type && <span className={cn(CHIP, 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300')}>{titleCase(d.entry_type)}</span>}
        {format && (
          <span title={overridden ? 'Its own format, not the sport\'s' : 'The sport\'s format'}
            className={cn(CHIP, overridden ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
            {format}
          </span>
        )}
        <StatusBadge status={d.status} />
      </span>
      {canEdit && (
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {onStages && <span className="max-sm:hidden"><PillButton icon={Layers} onClick={onStages} title="Pools, groups and what follows them">Stages</PillButton></span>}
          {onStages && <span className="sm:hidden"><IconAction icon={Layers} label="Stages" onClick={onStages} title="Pools, groups and what follows them" /></span>}
          <IconAction icon={Pencil} label="Edit discipline" onClick={onEdit} />
          <IconAction icon={Trash2} danger label="Delete discipline" onClick={onDelete} disabled={deleting} title={deleting ? 'Deleting…' : 'Delete discipline'} />
        </span>
      )}
    </li>
  );
}

function SportRow({ ts, sportName, sportIcon, formatName, formats, venues, draws, drawsPath, fixturesPath, eventId, canEdit, open, onToggle }: { ts: any; sportName: string; sportIcon?: string; formatName: string; formats: any[]; venues: any[]; draws: any[]; drawsPath: string; fixturesPath: string; eventId: string; canEdit: boolean; open: boolean; onToggle: () => void }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [editingSport, setEditingSport] = useState(false);
  const [configuringStages, setConfiguringStages] = useState<any | null>(null);
  const disciplines = draws; // this sport's draws, sliced from the championship-wide fetch
  // Effective format for a discipline: its own override, else the sport's.
  const effectiveFormat = (d: any) => formats.find((f) => f.id === (d.format_id ?? ts.format_id))?.name;
  const live = disciplines.filter((d) => d.status === 'ongoing').length;
  const noVenue = disciplines.filter((d) => !d.venue_id).length;

  // Inline delete (also available inside the edit modals) so organisers can remove
  // a sport or discipline straight from the list without opening it first.
  const removeSport = useApiMutation(() => api('DELETE', `/tournament-sports/${ts.id}`), [`/tournament-sports?tournament_id=${ts.tournament_id}`, drawsPath]);
  const removeDiscipline = useApiMutation((id: string) => api('DELETE', `/tournament-disciplines/${id}`), [drawsPath]);
  const confirmRemoveSport = async () => { if (await confirmDialog({ title: 'Remove sport', confirmLabel: 'Remove sport', message: `Remove “${sportName}” from this season? Its disciplines, unplayed fixtures and team entries will be removed. A sport with completed or scored matches can’t be removed.` })) removeSport.mutate(undefined, { onError: (e: any) => toast.error(e.message) }); };
  const confirmRemoveDiscipline = async (d: any) => { const name = d.disciplines?.name ?? sportName; if (await confirmDialog({ title: 'Delete discipline', confirmLabel: 'Delete discipline', message: `Delete the “${name}” discipline? Its unplayed fixtures and team entries will be removed. A discipline with completed or scored matches can’t be deleted.` })) removeDiscipline.mutate(d.id, { onError: (e: any) => toast.error(e.message) }); };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <header className="flex items-center gap-1.5 px-3 py-3 sm:gap-2 sm:px-4">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-lg sm:h-11 sm:w-11 sm:rounded-2xl sm:text-xl dark:bg-brand-500/15" aria-hidden>{sportIcon || '🏅'}</span>
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-black text-slate-900 dark:text-slate-100">{sportName}</span>
            {/* Format + count always together on one line; any notes go on the next line, never squeezing them. */}
            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className={cn(CHIP, 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200')}>{formatName}</span>
                · {countOf(disciplines.length, 'discipline')}
              </span>
              {(live > 0 || noVenue > 0) && (
                <span className="flex basis-full flex-wrap gap-x-1.5 whitespace-nowrap font-semibold sm:basis-auto">
                  {live > 0 && <span className="text-emerald-600 dark:text-emerald-400"><span className="max-sm:hidden">· </span>{live} ongoing</span>}
                  {noVenue > 0 && <span className="text-amber-600 dark:text-amber-400">· {noVenue} without a venue</span>}
                </span>
              )}
            </span>
          </span>
        </button>
        {canEdit && (
          <span className="flex shrink-0 items-center gap-0.5">
            <button type="button" onClick={() => setAdding(true)} aria-label={`Add a discipline to ${sportName}`} title="Add discipline"
              className="mr-1 inline-flex h-6 items-center gap-1 rounded-full bg-brand-50 px-2 text-[11px] font-bold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-600 hover:text-white hover:ring-brand-600 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30 dark:hover:bg-brand-500 dark:hover:text-white">
              <ListPlus size={13} strokeWidth={2.25} aria-hidden /><span className="max-sm:hidden">Discipline</span>
            </button>
            <IconAction icon={Pencil} label={`Edit ${sportName}`} onClick={() => setEditingSport(true)} title="Edit sport" />
            <IconAction icon={Trash2} danger label={`Remove ${sportName}`} onClick={confirmRemoveSport} disabled={removeSport.isPending} title={removeSport.isPending ? 'Removing…' : 'Remove sport'} />
          </span>
        )}
        <IconAction icon={ChevronDown} label={open ? 'Hide disciplines' : 'Show disciplines'} onClick={onToggle} />
      </header>

      {/* Header + opens this whether the card is open or not. */}
        {adding && <AddDisciplineModal tournamentSport={ts} sportName={sportName} existing={disciplines} venues={venues} formats={formats} drawsPath={drawsPath} eventId={eventId} onClose={() => setAdding(false)} />}
      {/* Collapsed: the disciplines at a glance. */}
      {!open && disciplines.length > 0 && (
        <button type="button" onClick={onToggle} className="flex w-full flex-wrap gap-1.5 px-4 pb-3 text-left sm:pl-[4.75rem]">
          {disciplines.map((d) => (
            <span key={d.id} className={cn(CHIP, 'bg-slate-100 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>{d.disciplines?.name ?? sportName}</span>
          ))}
        </button>
      )}

      {open && (
        <>
          {disciplines.length === 0 ? (
            <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-400 dark:border-slate-800">No disciplines yet. Use + to add one for the whole sport, or one per category (Men's, Women's, Singles…).</p>
          ) : (
            <ul>
              {disciplines.map((d) => (
                <DisciplineRow key={d.id} d={d} sportName={sportName} format={effectiveFormat(d)} overridden={!!d.format_id}
                  venue={venues.find((v) => v.id === d.venue_id)?.name} canEdit={canEdit}
                  onEdit={() => setEditing(d)} onDelete={() => confirmRemoveDiscipline(d)} deleting={removeDiscipline.isPending}
                  onStages={isPoolShapedFormat(effectiveFormat(d)) ? () => setConfiguringStages(d) : undefined} />
              ))}
            </ul>
          )}
          {editing && (
            <EditDisciplineModal
              discipline={editing} sportName={sportName} sportFormatId={ts.format_id} venues={venues} formats={formats}
              path={drawsPath} fixturesPath={fixturesPath}
              onClose={() => setEditing(null)}
              // A pool-shaped format (Groups + Knockout and the like) can't be built by
              // the plain regenerate this modal otherwise triggers - see EOS-127 - so
              // saving into one hands off to the same stage-config wizard the row's own
              // "Stages" button opens, instead of silently building a bare
              // bracket with no pools.
              onNeedsStageConfig={() => { const d = editing; setEditing(null); setConfiguringStages(d); }}
            />
          )}
          {configuringStages && (
            <Modal
              title="Configure stages"
              onClose={() => setConfiguringStages(null)}
              wide
              banner={(
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-300">Configure stages</div>
                  <div className="mt-1 truncate text-lg font-bold text-white">{configuringStages.disciplines?.name ?? sportName}</div>
                </div>
              )}
            >
              <StageConfigWizard tournamentDisciplineId={configuringStages.id} onGenerated={() => { qc.invalidateQueries({ queryKey: [fixturesPath] }); setConfiguringStages(null); }} />
            </Modal>
          )}
        </>
      )}
      {editingSport && <EditSportModal ts={ts} sportName={sportName} formats={formats} onClose={() => setEditingSport(false)} />}
    </section>
  );
}

/* ----------------------------- Tab ----------------------------- */
export function SportsTab({ eventId, canManageSport = () => true, canAddSports = true, season, onSeason, onGoToVenues }: {
  eventId: string;
  /** May edit this sport's card and disciplines. A sport organiser edits only their own. */
  canManageSport?: (sportId: string) => boolean;
  /** Adding a sport to a season is the overall organiser's call. */
  canAddSports?: boolean;
  /** The picked season, when the page above owns it (its hero counts the same season). */
  season?: string; onSeason?: (id: string) => void;
  /** Opens the Venue tab from the "no venues" note. */
  onGoToVenues?: () => void;
}) {
  const { data: tournaments = [] } = useApi<any[]>(`/tournaments?championship_id=${eventId}`);
  const [ownSeason, setOwnSeason] = useState('');
  const tournamentId = season ?? ownSeason;
  const setTournamentId = onSeason ?? setOwnSeason;
  const activeTournament = tournamentId || tournaments[0]?.id || '';

  const { data: tsports = [] } = useApi<any[]>(activeTournament ? `/tournament-sports?tournament_id=${activeTournament}` : null);
  const { data: sports = [] } = useApi<any[]>('/sports');
  const formats = useLockedFormats(eventId);
  const { data: venues = [] } = useApi<any[]>(`/venues?championship_id=${eventId}`);
  // All discipline draws for the championship in ONE request (instead of one query
  // per sport row); each SportRow gets the slice for its own tournament_sport.
  const drawsPath = `/championships/${eventId}/draws`;
  const { data: allDraws = [] } = useApi<any[]>(drawsPath);
  // The Schedule page's own fixtures query - invalidated after a format change
  // auto-regenerates a draw here, so Schedule shows the rebuilt draw without a
  // stale cache needing a manual refresh to catch up.
  const fixturesPath = `/championships/${eventId}/fixtures`;
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  // Cards the organiser has flipped from the default (open for short lists, closed for long).
  const [flipped, setFlipped] = useState<Set<string>>(new Set());

  if (tournaments.length === 0) {
    return <EmptyState icon={<CalendarRange size={24} />} title="Add a season first" description="Create a season in the Seasons step, then configure its sports here." />;
  }

  const sportName = (id: string) => sports.find((s) => s.id === id)?.name ?? 'Sport';
  const sportIcon = (id: string) => sports.find((s) => s.id === id)?.icon;
  const formatName = (id: string) => formats.find((f) => f.id === id)?.name ?? 'Format';
  const openByDefault = tsports.length <= OPEN_UP_TO;
  const isOpen = (id: string) => openByDefault !== flipped.has(id);
  const allOpen = tsports.length > 0 && tsports.every((ts) => isOpen(ts.id));
  const setAll = (open: boolean) => setFlipped(open === openByDefault ? new Set() : new Set(tsports.map((ts) => ts.id)));
  const flip = (id: string) => setFlipped((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const q = search.trim().toLowerCase();
  const shown = [...tsports]
    .sort((a, b) => sportName(a.sport_id).localeCompare(sportName(b.sport_id)))
    .filter((ts) => !q || sportName(ts.sport_id).toLowerCase().includes(q)
      || allDraws.some((d) => d.tournament_sport_id === ts.id && (d.disciplines?.name ?? '').toLowerCase().includes(q)));
  const disciplineCount = allDraws.filter((d) => tsports.some((ts) => ts.id === d.tournament_sport_id)).length;
  const addBtn = canAddSports && <PillButton icon={Plus} tone="primary" onClick={() => setAdding(true)}>Add sport</PillButton>;

  return (
    <div className="space-y-4">
      {/* Toolbar: season and search on the left; counts, open/close and add on the right. */}
      <div className="flex flex-wrap items-center gap-2">
        {tournaments.length > 1 && (
          <PickList value={activeTournament} onChange={(id) => { setTournamentId(id); setFlipped(new Set()); }} ariaLabel="Season"
            options={tournaments.map((t) => ({ value: t.id, label: t.name, icon: <CalendarRange size={14} className="text-slate-400" /> }))}
            className={cn(PILL_PICK, 'w-full sm:w-56')} />
        )}
        {tsports.length > OPEN_UP_TO && (
          <SearchInput pill value={search} onChange={setSearch} placeholder="Find a sport or discipline…" className="w-full sm:w-72" />
        )}
        <div className="flex w-full items-center justify-between gap-2 sm:ml-auto sm:w-auto">
          <span className="min-w-0 truncate text-[13px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">{countOf(tsports.length, 'sport')} · {countOf(disciplineCount, 'discipline')}</span>
          <span className="flex items-center gap-2">
            {tsports.length > 1 && (
              <PillButton compactOnPhone icon={allOpen ? ChevronsDownUp : ChevronsUpDown} onClick={() => setAll(!allOpen)}>{allOpen ? 'Collapse all' : 'Expand all'}</PillButton>
            )}
            {addBtn}
          </span>
        </div>
      </div>

      {venues.length === 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <MapPin size={16} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">No venues yet. Each discipline is played at a venue, and each match on one of its grounds or courts.</span>
          {onGoToVenues && <PillButton onClick={onGoToVenues}>Add a venue</PillButton>}
        </div>
      )}

      {tsports.length === 0 ? (
        <EmptyState icon={<Medal size={24} />} title="No sports yet" description="Add the sports this season will run - each gets its own fixture format." action={addBtn || undefined} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<Medal size={24} />} title="Nothing matches" description="No sport or discipline matches that search." />
      ) : (
        <div className="grid gap-3">
          {shown.map((ts) => (
            <SportRow key={ts.id} ts={ts} sportName={sportName(ts.sport_id)} sportIcon={sportIcon(ts.sport_id)} formatName={formatName(ts.format_id)} formats={formats} venues={venues}
              draws={sortByCategory(allDraws.filter((d) => d.tournament_sport_id === ts.id), (d) => d.disciplines?.name ?? '')} drawsPath={drawsPath} fixturesPath={fixturesPath} eventId={eventId}
              canEdit={canManageSport(ts.sport_id)} open={!!q || isOpen(ts.id)} onToggle={() => flip(ts.id)} />
          ))}
        </div>
      )}

      {adding && <AddSportModal eventId={eventId} tournamentId={activeTournament} existingSportIds={new Set(tsports.map((t) => t.sport_id))} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Tournament formats, each marked `locked` when this event's plan does not include it. */
function useLockedFormats(eventId: string) {
  const { data = [] } = useApi<any[]>('/tournament-formats');
  const plan = useEventPlan(eventId);
  return data.map((f) => ({ ...f, locked: !plan.formatAllowed(f.name) }));
}

/** Format <option>s - a format the plan does not include is shown, locked, and cannot be picked. */
/** The format list for a PickList; formats the plan does not include are shown but disabled. */
function formatPickOptions(formats: any[]) {
  return formats.map((f) => ({ value: f.id as string, label: f.locked ? `🔒 ${f.name} - not on this plan` : (f.name as string), disabled: !!f.locked }));
}

function formatOptions(formats: any[]) {
  return formats.map((f) => (
    <option key={f.id} value={f.id} disabled={!!f.locked}>{f.locked ? `🔒 ${f.name} - not on this plan` : f.name}</option>
  ));
}
