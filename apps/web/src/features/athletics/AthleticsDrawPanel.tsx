// One athletics event: entries from squads, the round plan, start lists and official results.
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeftRight, CalendarClock, ClipboardPen, ListOrdered, MapPin, Pencil, Plus, Settings2, Shuffle, Trash2, UserCheck, UserPlus, Users } from 'lucide-react';
import {
  ATHLETICS_EVENTS, ATHLETICS_ROUND_TYPES, formatMetres, formatRaceTime, parseMetres, parseRaceTime, planFromSuggestion,
  ROUND_LABEL, roundPlanErrors,
  type AthleticsDrawView, type AthleticsEntryView, type AthleticsEventDef, type AthleticsRoundView, type RoundPlan,
} from '@semp/shared';
import { api } from '../../lib/api';
import { useApi, useApiMutation } from '../../lib/hooks';
import { Badge, Button, cn, confirmDialog, EmptyState, FieldError, Input, Segmented, Select, Spinner, Table, TD, TH, THead, TR, toast } from '../../components/ui';
import { DrawNotice } from '../schedule/ScheduleParts';
import { AthleticsSettingsModal } from './AthleticsSettingsModal';
import { AthleticsResultsTab } from './AthleticsResultsTab';

type Tab = 'entries' | 'rounds' | 'start' | 'results';
type DrawMode = 'auto' | 'seeded' | 'random';

export const athleticsDrawPath = (tdId: string) => `/tournament-disciplines/${tdId}/athletics`;

/** Actions answer with the fresh view: show it straight away rather than fetching it again. */
function useDrawAction<B>(path: string, fn: (body: B) => Promise<any>, alsoRefresh: string[] = []) {
  const qc = useQueryClient();
  return useApiMutation(fn, alsoRefresh, (res: any) => {
    const view = res?.view ?? res;
    if (view?.rounds) qc.setQueryData([path], view);
  });
}

/** Seed shown the way it's typed: a time for races, metres for field events. */
const formatSeed = (e: AthleticsEventDef, v: number | null) => (v == null ? '' : e.group === 'track' ? formatRaceTime(v, 'fully_automatic') : formatMetres(v));
const parseSeed = (e: AthleticsEventDef, s: string) => (e.group === 'track' ? parseRaceTime(s) : parseMetres(s));

/** "athlete" or, for a relay, "squad"; plural when n isn't 1. */
const entrantNoun = (e: AthleticsEventDef, n: number) => `${e.scoringType === 'TIME_ASC_TEAM' ? 'squad' : 'athlete'}${n === 1 ? '' : 's'}`;

const RACE_NOUN = { qualifying: 'group', heat: 'heat', semi: 'semi-final', final: 'race' } as const;

/** "4 heats · 25 athletes": how big the round is, before and after the draw. */
function roundSize(r: AthleticsRoundView, e: AthleticsEventDef, athletes: number): string {
  const races = r.heats.length || r.races;
  const who = `${athletes} ${entrantNoun(e, athletes)}`;
  return r.round_type === 'final' && races === 1 ? who : `${races} ${RACE_NOUN[r.round_type]}${races === 1 ? '' : 's'} · ${who}`;
}

/** "Top 2 per heat + 2 fastest" */
function ruleText(r: Pick<RoundPlan, 'round_type' | 'q_by_place' | 'q_by_performance' | 'qualifying_mark_cm'>, e: AthleticsEventDef): string {
  const best = e.group === 'track' ? 'fastest' : 'best marks';
  const race = r.round_type === 'qualifying' ? 'group' : r.round_type === 'semi' ? 'semi' : 'heat';
  const parts = [
    r.qualifying_mark_cm ? `everyone reaching ${formatMetres(r.qualifying_mark_cm)} m` : null,
    r.q_by_place ? `top ${r.q_by_place} per ${race}` : null,
    r.q_by_performance ? `${r.q_by_performance} ${best}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' + ') : 'nobody';
}

export function AthleticsDrawPanel({ tdId, eventId, canManage, archived, fixtures, fixturesPath, onEditFixture, officialName }: {
  tdId: string; eventId: string; canManage: boolean; archived: boolean;
  fixtures: any[]; fixturesPath: string; onEditFixture: (fixture: any) => void;
  officialName?: (id: string | null) => string | null;
}) {
  const path = athleticsDrawPath(tdId);
  const { data, isLoading, error } = useApi<AthleticsDrawView>(path);
  const [tab, setTab] = useState<Tab | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const editable = canManage && !archived;

  // Organisers open where the work is; everyone else on results once any race is official.
  useEffect(() => {
    if (tab || !data) return;
    const official = data.rounds.some((r) => r.heats.some((h) => h.scorecard_status === 'locked'));
    if (!canManage) { setTab(official ? 'results' : 'start'); return; }
    setTab(data.rounds.some((r) => r.heats.length) ? 'start' : data.rounds.length ? 'start' : data.entries.length ? 'rounds' : 'entries');
  }, [data, tab, canManage]);

  const pickEvent = useDrawAction(path, (key: string) => api('PUT', `${path}/event`, { event_key: key }));

  if (isLoading) return <div className="flex justify-center py-6"><Spinner /></div>;
  if (error || !data) return <p className="text-sm text-rose-600">{(error as Error)?.message ?? 'Could not load this event.'}</p>;

  if (!data.event) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-4 dark:border-slate-700">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Which athletics event is this?</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">The name doesn't match a track or field event, so we don't know how to score it yet.</p>
        {editable && data.canPickEvent ? (
          <Select className="mt-3 w-full sm:w-72" defaultValue="" disabled={pickEvent.isPending}
            onChange={(e) => e.target.value && pickEvent.mutate(e.target.value, { onError: (err: any) => toast.error(err.message) })}>
            <option value="" disabled>Pick the event</option>
            {ATHLETICS_EVENTS.map((ev) => <option key={ev.key} value={ev.key}>{ev.name}</option>)}
          </Select>
        ) : <p className="mt-2 text-xs text-slate-500">Ask an organiser to set it.</p>}
      </div>
    );
  }

  const event = data.event;
  const active = data.entries.filter((e) => e.status === 'entered').length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Entries and Rounds are the organiser's setup; everyone else follows start lists and results. */}
        <Segmented<Tab> size="sm" value={tab ?? 'entries'} onChange={setTab} options={[
          ...(canManage ? [{ value: 'entries' as Tab, label: `Entries (${active})` }, { value: 'rounds' as Tab, label: 'Rounds' }] : []),
          { value: 'start', label: 'Start lists' },
          { value: 'results', label: 'Results' },
        ]} />
        {canManage && (
          <Button size="sm" variant="ghost" onClick={() => setSettingsOpen(true)} title="Lanes, timing, wind and points for every athletics event here">
            <Settings2 size={14} aria-hidden />Athletics settings
          </Button>
        )}
      </div>
      {canManage && tab === 'entries' && <EntriesTab view={data} event={event} path={path} editable={editable} />}
      {canManage && tab === 'rounds' && <RoundsTab view={data} event={event} path={path} editable={editable} onStartLists={() => setTab('start')} />}
      {tab === 'start' && (
        <StartListsTab view={data} event={event} path={path} fixturesPath={fixturesPath} editable={editable}
          fixtures={fixtures} onEditFixture={onEditFixture} officialName={officialName} onRounds={() => setTab('rounds')} />
      )}
      {tab === 'results' && <AthleticsResultsTab view={data} event={event} />}
      {settingsOpen && <AthleticsSettingsModal eventId={eventId} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

// ---------- Entries ----------

function EntriesTab({ view, event, path, editable }: { view: AthleticsDrawView; event: AthleticsEventDef; path: string; editable: boolean }) {
  const sync = useDrawAction(path, () => api('POST', `${path}/entries/sync`));
  const relay = event.scoringType === 'TIME_ASC_TEAM';
  const runSync = () => sync.mutate(undefined, {
    onSuccess: (r: any) => toast.success(r.added || r.removed ? `${r.added} added${r.removed ? `, ${r.removed} removed` : ''}` : 'Everyone is already entered'),
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="space-y-3">
      {editable && view.notEntered > 0 && (
        <DrawNotice tone="brand" icon={UserPlus}
          title={`${view.notEntered} ${relay ? 'relay squad' : 'squad athlete'}${view.notEntered === 1 ? '' : 's'} not entered yet`}
          text={relay ? 'Each registered relay squad is one entry.' : 'Athletes come from the squads registered for this event.'}
          action={sync.isPending ? 'Adding...' : 'Add from squads'} onAction={runSync} />
      )}
      {view.entries.length === 0 ? (
        <EmptyState compact icon={<Users size={24} />} title="No entries yet"
          description={view.notEntered ? 'Add the registered squads above.' : 'Organisations enter athletes by registering a squad for this event.'} />
      ) : (
        <Table>
          <THead><tr>
            <TH>{relay ? 'Squad' : 'Athlete'}</TH><TH className="max-sm:hidden">Organisation</TH>
            <TH>{event.group === 'track' ? 'Seed time' : 'Seed mark (m)'}</TH><TH className="max-sm:hidden">Bib</TH><TH className="text-right">{' '}</TH>
          </tr></THead>
          <tbody>
            {view.entries.map((e) => <EntryRow key={e.id} entry={e} event={event} path={path} editable={editable} relay={relay} />)}
          </tbody>
        </Table>
      )}
      {editable && view.entries.length > 0 && view.notEntered === 0 && (
        <Button size="sm" variant="ghost" onClick={runSync} disabled={sync.isPending}><UserPlus size={14} aria-hidden />Check squads again</Button>
      )}
    </div>
  );
}

function EntryRow({ entry, event, path, editable, relay }: { entry: AthleticsEntryView; event: AthleticsEventDef; path: string; editable: boolean; relay: boolean }) {
  const [seed, setSeed] = useState(formatSeed(event, entry.seed_value));
  const [bib, setBib] = useState(entry.bib ?? '');
  const [seedError, setSeedError] = useState<string | null>(null);
  useEffect(() => { setSeed(formatSeed(event, entry.seed_value)); setBib(entry.bib ?? ''); }, [entry.seed_value, entry.bib, event]);
  const patch = useApiMutation((body: object) => api('PATCH', `/athletics/entries/${entry.id}`, body), [path]);
  const save = (body: object) => patch.mutate(body, { onError: (e: any) => toast.error(e.message) });
  const withdrawn = entry.status === 'withdrawn';

  const commitSeed = () => {
    const text = seed.trim();
    if (text === formatSeed(event, entry.seed_value)) { setSeedError(null); return; }
    const value = text ? parseSeed(event, text) : null;
    if (text && value == null) { setSeedError(event.group === 'track' ? 'Use a time like 10.85 or 1:52.30' : 'Use metres like 7.45'); return; }
    setSeedError(null);
    save({ seed_value: value });
  };

  return (
    <TR className={cn(withdrawn && 'opacity-55')}>
      <TD>
        <div className="font-semibold text-slate-800 dark:text-slate-100">{entry.name}</div>
        <div className="text-xs text-slate-500 sm:hidden">{entry.org_name}</div>
        {withdrawn && <Badge tone="slate" className="mt-1">Withdrawn</Badge>}
      </TD>
      <TD className="max-sm:hidden text-slate-600 dark:text-slate-300">{relay ? entry.org_name : `${entry.org_name}`}</TD>
      <TD>
        {editable ? (
          <>
            <Input aria-label={`Seed for ${entry.name}`} inputMode="decimal" className="w-28 font-mono" value={seed} placeholder={event.group === 'track' ? '10.85' : '7.45'}
              onChange={(e) => setSeed(e.target.value)} onBlur={commitSeed} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            <FieldError>{seedError}</FieldError>
          </>
        ) : <span className="font-mono">{seed || '-'}</span>}
      </TD>
      <TD className="max-sm:hidden">
        {editable ? (
          <Input aria-label={`Bib for ${entry.name}`} className="w-20" value={bib} maxLength={12}
            onChange={(e) => setBib(e.target.value)} onBlur={() => bib.trim() !== (entry.bib ?? '') && save({ bib: bib.trim() || null })} />
        ) : bib || '-'}
      </TD>
      <TD className="text-right">
        {editable && (
          <Button size="sm" variant="ghost" disabled={patch.isPending} onClick={() => save({ status: withdrawn ? 'entered' : 'withdrawn' })}>
            {withdrawn ? 'Restore' : 'Withdraw'}
          </Button>
        )}
      </TD>
    </TR>
  );
}

// ---------- Rounds ----------

function RoundsTab({ view, event, path, editable, onStartLists }: { view: AthleticsDrawView; event: AthleticsEventDef; path: string; editable: boolean; onStartLists: () => void }) {
  const active = view.entries.filter((e) => e.status === 'entered').length;
  const suggestedPlan = useMemo(() => planFromSuggestion(view.suggested, active), [view.suggested, active]);
  const drawn = view.rounds.some((r) => r.heats.length);
  const [editing, setEditing] = useState<RoundPlan[] | null>(null);
  const save = useDrawAction(path, (rounds: RoundPlan[]) => api('PUT', `${path}/rounds`, { rounds }));
  const submit = (rounds: RoundPlan[]) => save.mutate(rounds, {
    onSuccess: () => { setEditing(null); toast.success('Rounds saved'); onStartLists(); },
    onError: (e: any) => toast.error(e.message),
  });

  if (editing) return <RoundEditor plan={editing} event={event} entries={active} saving={save.isPending} onChange={setEditing} onSave={() => submit(editing)} onCancel={() => setEditing(null)} />;

  const current: RoundPlan[] = view.rounds.map((r) => ({ ...r, qualifying_mark_cm: r.qualifying_mark_cm }));
  if (!current.length) {
    if (!active) return <EmptyState compact icon={<ListOrdered size={24} />} title="Enter athletes first" description={`The rounds are suggested from how many ${entrantNoun(event, 2)} are entered.`} />;
    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-4 dark:border-brand-500/30 dark:bg-brand-500/10">
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100">Suggested for {active} {entrantNoun(event, active)}</p>
          <PlanSummary plan={suggestedPlan} event={event} />
          {editable && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => submit(suggestedPlan)} disabled={save.isPending}>Use these rounds</Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(suggestedPlan)}><Pencil size={13} aria-hidden />Change</Button>
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <PlanSummary plan={current} event={event} />
      {editable && (drawn
        ? <p className="text-xs text-slate-500 dark:text-slate-400">Start lists are drawn. Clear them on Start lists to change the rounds.</p>
        : <Button size="sm" variant="outline" onClick={() => setEditing(current)}><Pencil size={13} aria-hidden />Change rounds</Button>)}
    </div>
  );
}

function PlanSummary({ plan, event }: { plan: RoundPlan[]; event: AthleticsEventDef }) {
  return (
    <ol className="mt-2 space-y-1.5">
      {plan.map((r, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-semibold text-slate-800 dark:text-slate-100">{ROUND_LABEL[r.round_type]}</span>
          <span className="text-slate-500 dark:text-slate-400">
            {r.races > 1 ? `${r.races} ${r.round_type === 'qualifying' ? 'groups' : 'races'}, ` : ''}{r.capacity} place{r.capacity === 1 ? '' : 's'}
            {plan[i + 1] && ` · ${ruleText(r, event)} go through`}
          </span>
        </li>
      ))}
    </ol>
  );
}

function RoundEditor({ plan, event, entries, saving, onChange, onSave, onCancel }: {
  plan: RoundPlan[]; event: AthleticsEventDef; entries: number; saving: boolean;
  onChange: (p: RoundPlan[]) => void; onSave: () => void; onCancel: () => void;
}) {
  const errors = roundPlanErrors(plan);
  const set = (i: number, patch: Partial<RoundPlan>) => onChange(plan.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const types = event.group === 'field' ? (['qualifying', 'final'] as const) : ATHLETICS_ROUND_TYPES.filter((t) => t !== 'qualifying');
  const addable = types.filter((t) => !plan.some((r) => r.round_type === t));

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500 dark:text-slate-400">{entries} {entrantNoun(event, entries)} entered. Each round's rule must fill the next round exactly.</p>
      {plan.map((r, i) => {
        const next = plan[i + 1];
        return (
          <div key={i} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Round
                <Select className="mt-1 block" value={r.round_type} onChange={(e) => set(i, { round_type: e.target.value as RoundPlan['round_type'] })}>
                  {types.map((t) => <option key={t} value={t}>{ROUND_LABEL[t]}</option>)}
                </Select>
              </label>
              <NumberField label={r.round_type === 'qualifying' ? 'Groups' : 'Races'} value={r.races} onChange={(v) => set(i, { races: Math.max(1, num(v)) })} />
              <NumberField label="Places" value={r.capacity} onChange={(v) => set(i, { capacity: Math.max(1, num(v)) })} />
              {next && <NumberField label={r.round_type === 'qualifying' ? 'Q by place' : 'Q per race'} value={r.q_by_place} onChange={(v) => set(i, { q_by_place: num(v) })} />}
              {next && <NumberField label={event.group === 'track' ? 'q fastest' : 'q best marks'} value={r.q_by_performance} onChange={(v) => set(i, { q_by_performance: num(v) })} />}
              {next && r.round_type === 'qualifying' && (
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Qualifying mark (m)
                  <Input className="mt-1 block w-24 font-mono" inputMode="decimal" defaultValue={r.qualifying_mark_cm ? formatMetres(r.qualifying_mark_cm) : ''}
                    onBlur={(e) => set(i, { qualifying_mark_cm: e.target.value.trim() ? parseMetres(e.target.value) : null })} />
                </label>
              )}
              {plan.length > 1 && (
                <Button size="sm" variant="ghost" aria-label={`Remove ${ROUND_LABEL[r.round_type]}`} onClick={() => onChange(plan.filter((_, j) => j !== i))}><Trash2 size={14} /></Button>
              )}
            </div>
            {next && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{ruleText(r, event)} go through to the {ROUND_LABEL[next.round_type].toLowerCase()}.</p>}
          </div>
        );
      })}
      {errors.map((e) => <FieldError key={e}>{e}</FieldError>)}
      <div className="flex flex-wrap gap-2">
        {addable.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => {
            const t = addable[0];
            const at = plan.findIndex((r) => ATHLETICS_ROUND_TYPES.indexOf(r.round_type) > ATHLETICS_ROUND_TYPES.indexOf(t));
            const row: RoundPlan = { round_type: t, races: 2, capacity: 16, q_by_place: 0, q_by_performance: 0 };
            onChange(at < 0 ? [...plan, row] : [...plan.slice(0, at), row, ...plan.slice(at)]);
          }}><Plus size={14} aria-hidden />Add {ROUND_LABEL[addable[0]].toLowerCase()}</Button>
        )}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" disabled={saving || errors.length > 0} onClick={onSave}>{saving ? 'Saving...' : 'Save rounds'}</Button>
      </div>
    </div>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (v: string) => void }) {
  return (
    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">{label}
      <Input className="mt-1 block w-20 font-mono" type="number" min={0} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

// ---------- Start lists ----------

function StartListsTab({ view, event, path, fixturesPath, editable, fixtures, onEditFixture, officialName, onRounds }: {
  view: AthleticsDrawView; event: AthleticsEventDef; path: string; fixturesPath: string; editable: boolean;
  fixtures: any[]; onEditFixture: (f: any) => void; officialName?: (id: string | null) => string | null; onRounds: () => void;
}) {
  if (!view.rounds.length) {
    return editable
      ? <EmptyState compact icon={<ListOrdered size={24} />} title="Set the rounds first" description="Start lists are drawn for each round."
        action={<Button size="sm" onClick={onRounds}>Set rounds</Button>} />
      : <EmptyState compact icon={<ListOrdered size={24} />} title="No start lists yet" description="They appear here once the organiser publishes them." />;
  }
  return (
    <div className="space-y-4">
      {view.rounds.map((r, i) => (
        <RoundStartLists key={r.id} round={r} prev={view.rounds[i - 1]} next={view.rounds[i + 1]} view={view} event={event}
          path={path} fixturesPath={fixturesPath} editable={editable} fixtures={fixtures} onEditFixture={onEditFixture} officialName={officialName} />
      ))}
    </div>
  );
}

const STATUS_BADGE = { draft: { tone: 'slate', label: 'Draft' }, published: { tone: 'green', label: 'Published' }, completed: { tone: 'brand', label: 'Completed' } } as const;

function RoundStartLists({ round, prev, next, view, event, path, fixturesPath, editable, fixtures, onEditFixture, officialName }: {
  round: AthleticsRoundView; prev?: AthleticsRoundView; next?: AthleticsRoundView; view: AthleticsDrawView; event: AthleticsEventDef;
  path: string; fixturesPath: string; editable: boolean; fixtures: any[]; onEditFixture: (f: any) => void;
  officialName?: (id: string | null) => string | null;
}) {
  const [mode, setMode] = useState<DrawMode>('auto');
  const [picked, setPicked] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  // Draw and clear add or remove races, which the schedule lists too.
  const call = useDrawAction(path, ({ action, body }: { action: string; body?: object }) => api('POST', `/athletics/rounds/${round.id}/${action}`, body ?? {}), [fixturesPath]);
  const run = (action: string, body: object | undefined, done: string) => call.mutate({ action, body }, {
    onSuccess: () => { setPicked(null); toast.success(done); },
    onError: (e: any) => toast.error(e.message),
  });
  const entryById = useMemo(() => new Map(view.entries.map((e) => [e.id, e])), [view.entries]);
  const drawn = round.heats.length > 0;
  const draft = round.status === 'draft';
  const first = round.sequence === 1;
  // Later rounds draw from the previous round's qualifiers once it's all locked.
  const canDraw = first || prev?.status === 'completed';
  const badge = STATUS_BADGE[round.status];

  const pick = (resultId: string) => {
    if (!editable || !draft) return;
    if (!picked) return setPicked(resultId);
    if (picked === resultId) return setPicked(null);
    run('swap', { a: picked, b: resultId }, event.laneBased ? 'Lanes swapped' : 'Places swapped');
  };
  const clear = async () => {
    if (await confirmDialog({ title: 'Clear start lists', confirmLabel: 'Clear', message: `This removes the ${ROUND_LABEL[round.round_type].toLowerCase()} start lists and their races, including any times or officials set on them.` })) {
      run('clear', undefined, 'Start lists cleared');
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-black text-slate-900 dark:text-slate-100">{ROUND_LABEL[round.round_type]}</h3>
            <Badge tone={badge.tone}>{badge.label}</Badge>
            {round.seeding_mode && <span className="text-xs text-slate-500 dark:text-slate-400">{round.seeding_mode === 'seeded' ? 'Seeded' : 'Random draw'}</span>}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {[roundSize(round, event, first ? view.entries.filter((e) => e.status === 'entered').length : round.capacity),
              next ? `${ruleText(round, event)} go through to the ${ROUND_LABEL[next.round_type].toLowerCase()}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        {editable && canDraw && (
          <div className="flex flex-wrap items-center gap-2">
            {draft && (
              <>
                {first && (
                  <Segmented<DrawMode> size="sm" value={mode} onChange={setMode} options={[
                    { value: 'auto', label: 'Auto' }, { value: 'seeded', label: 'By seed' }, { value: 'random', label: 'Random' },
                  ]} />
                )}
                <Button size="sm" variant={drawn ? 'outline' : 'primary'} disabled={call.isPending} onClick={() => run('draw', { mode }, drawn ? 'Drawn again' : 'Start lists drawn')}>
                  <Shuffle size={13} aria-hidden />{drawn ? 'Draw again' : first ? 'Draw start lists' : 'Draw from qualifiers'}
                </Button>
                {drawn && <Button size="sm" variant="ghost" disabled={call.isPending} onClick={clear}><Trash2 size={13} aria-hidden />Clear</Button>}
                {drawn && <Button size="sm" disabled={call.isPending} onClick={() => run('publish', { published: true }, 'Start lists published')}>Publish</Button>}
              </>
            )}
            {round.status === 'published' && (
              <Button size="sm" variant="outline" disabled={call.isPending} onClick={() => run('publish', { published: false }, 'Back to draft')}>Unpublish</Button>
            )}
          </div>
        )}
      </div>

      {!drawn ? (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {!first
            ? canDraw ? 'Every race before it is locked: draw it from the qualifiers.' : `Fills from the ${ROUND_LABEL[prev!.round_type].toLowerCase()} results once every race there is locked.`
            : !editable ? 'Start lists are not published yet.'
              : mode === 'auto' ? 'Auto seeds by entry marks when at least half the athletes have one, otherwise draws at random.' : null}
        </p>
      ) : (
        <>
          {editable && draft && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <ArrowLeftRight size={12} aria-hidden />{call.isPending ? 'Saving...' : picked ? 'Now tap the athlete to swap with.' : `Tap two athletes to swap their ${event.laneBased ? 'lanes' : 'places'}, even across races.`}
            </p>
          )}
          <div className={cn('mt-3 grid gap-3 md:grid-cols-2 transition-opacity', call.isPending && 'pointer-events-none opacity-60')} aria-busy={call.isPending}>
            {round.heats.map((h) => {
              const fixture = fixtures.find((f) => f.id === h.fixture_id);
              return (
                <div key={h.id} className="rounded-lg border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{h.label}</div>
                      <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                        <CalendarClock size={12} aria-hidden />{h.scheduled_at ? new Date(h.scheduled_at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Not scheduled'}
                        {fixture?.duration_minutes ? <span>· {fixture.duration_minutes} min</span> : null}
                      </div>
                      {/* What the edit dialog sets beyond the time: where, and who officiates. */}
                      {(fixture?.ground || fixture?.official_id) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {fixture?.ground && <span className="inline-flex items-center gap-1"><MapPin size={12} aria-hidden />{[fixture.ground.venue, fixture.ground.name].filter(Boolean).join(' · ')}</span>}
                          {fixture?.official_id && <span className="inline-flex items-center gap-1"><UserCheck size={12} aria-hidden />{officialName?.(fixture.official_id) ?? 'Official assigned'}</span>}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {h.scorecard_status === 'locked' ? <Badge tone="green">Locked</Badge> : h.under_review ? <Badge tone="amber">Under review</Badge> : h.status === 'live' ? <Badge tone="live">Live</Badge> : null}
                      {editable && !draft && (
                        <Button size="sm" variant="subtle" onClick={() => navigate(`/score/${h.fixture_id}`, { state: { from: location.pathname + location.search } })}>
                          <ClipboardPen size={13} aria-hidden />Results
                        </Button>
                      )}
                      {editable && fixture && (
                        <Button size="sm" variant="ghost" aria-label={`Edit time, place and official for ${h.label}`} title="Time, place and official" onClick={() => onEditFixture(fixture)}><Pencil size={13} /></Button>
                      )}
                    </div>
                  </div>
                  <ol>
                    {h.slots.map((s) => {
                      const e = entryById.get(s.entry_id);
                      const isPicked = picked === s.result_id;
                      return (
                        <li key={s.result_id}>
                          <button type="button" disabled={!editable || !draft} onClick={() => pick(s.result_id)}
                            className={cn('flex w-full items-center gap-3 px-3 py-2 text-left text-sm disabled:cursor-default',
                              editable && draft && 'hover:bg-slate-50 dark:hover:bg-slate-800/50',
                              isPicked && 'bg-brand-50 ring-2 ring-inset ring-brand-400 dark:bg-brand-500/15')}>
                            <span className="w-12 shrink-0 font-mono text-xs font-bold text-slate-500 dark:text-slate-400">{s.lane != null ? `Lane ${s.lane}` : `#${s.start_order}`}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{e?.name ?? 'Unknown'}{e?.bib ? <span className="ml-1.5 font-mono text-xs font-normal text-slate-400">{e.bib}</span> : null}</span>
                              <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{e?.org_name}</span>
                            </span>
                            {s.place != null || s.status ? (
                              <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                                {s.status ?? s.place}
                                {s.qualified && <span title={s.qualified === 'Q' ? 'Qualified by place' : 'Qualified by performance'} className="rounded bg-emerald-100 px-1.5 py-0.5 font-black text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">{s.qualified}</span>}
                              </span>
                            ) : !first ? (
                              // Later rounds were seeded by the round before: show that result, not the entry mark.
                              <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-slate-500 dark:text-slate-400"
                                title={prev ? `${ROUND_LABEL[prev.round_type]} result` : undefined}>
                                {s.prev?.mark != null ? (event.group === 'track' ? formatRaceTime(s.prev.mark, view.settings.timing) : formatMetres(s.prev.mark)) : ''}
                                {s.prev?.qualified && <span title={s.prev.qualified === 'Q' ? 'Qualified by place' : 'Qualified by performance'} className="rounded bg-emerald-100 px-1.5 py-0.5 font-black text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">{s.prev.qualified}</span>}
                              </span>
                            ) : (
                              <span className="shrink-0 font-mono text-xs text-slate-500 dark:text-slate-400">{e ? formatSeed(event, e.seed_value) : ''}</span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
