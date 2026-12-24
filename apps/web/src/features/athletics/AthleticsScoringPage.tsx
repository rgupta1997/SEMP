// The official's screen for one heat or flight. Phone first: one card per athlete,
// big tap targets, saves in the background, places update as results go in.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, CloudOff, Loader2, Lock, LockOpen, Plus, Undo2, Wind } from 'lucide-react';
import {
  ATHLETICS_RELAY, ATHLETICS_STATUS_LABEL, attemptsAllowed, fieldCut, formatMetres, formatRaceTime, formatWind, isWindAssisted,
  lockProblems, parseMetres, parseRaceTime, parseWind, rankHeat, roundRaceTime, ROUND_LABEL,
  type AthleticsStatus, type HeatPlacing, type HeatRowSave, type HeatScoringRow, type HeatScoringView, type StoredAttempt,
} from '@semp/shared';
import { api } from '../../lib/api';
import { useApi, useApiMutation } from '../../lib/hooks';
import { Badge, Button, cn, confirmDialog, EmptyState, FieldError, Input, Select, Spinner, toast } from '../../components/ui';
import { UnlockModal } from '../../components/UnlockModal';
import { useHeatSaver, type SaveState } from './useHeatSaver';

const TRACK_STATUSES: AthleticsStatus[] = ['DNS', 'DNF', 'DQ'];
const FIELD_STATUSES: AthleticsStatus[] = ['DNS', 'DQ'];
const OUTCOME_TEXT: Record<string, string> = { foul: 'X', pass: '-', O: 'O', X: 'X', '-': '-' };

type Queue = (row?: HeatRowSave, heat?: { wind_tenths?: number | null; heights_cm?: number[] }) => void;

export function AthleticsScoringPage({ fixtureId, back, backLabel }: { fixtureId: string; back: string; backLabel: string }) {
  const navigate = useNavigate();
  const path = `/fixtures/${fixtureId}/athletics`;
  const { data: view, isLoading, error } = useApi<HeatScoringView>(path);
  const saver = useHeatSaver(path);

  // Ranked here too, so a place moves the moment a result is typed.
  const placings = useMemo(() => view
    ? rankHeat(view.event, view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts })),
      { timing: view.settings.timing, thousandths: view.settings.thousandths, jumpOff: view.settings.jumpOff })
    : new Map<string, HeatPlacing>(), [view]);

  if (isLoading) return <Spinner />;
  if (error || !view) return <EmptyState title="Race not found" description={(error as Error)?.message ?? "This race isn't available to you."} action={<Button onClick={() => navigate(back)}>Back</Button>} />;

  const { event } = view;
  const readOnly = !!view.readonly_reason;
  const queue: Queue = (row, heat) => !readOnly && saver.queue(row, heat);
  const showWind = view.settings.windEnabled && event.windApplicable;
  const locked = view.fixture.scorecard_status === 'locked';

  return (
    <div className="mx-auto max-w-3xl space-y-3 pb-24">
      <button type="button" onClick={() => navigate(back)} className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-brand-700 dark:text-slate-300">
        <ArrowLeft size={16} aria-hidden />{backLabel}
      </button>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-black text-slate-900 dark:text-slate-100">{view.discipline_name} · {view.heat.label}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {ROUND_LABEL[view.round.round_type]} · {view.rows.length} {event.scoringType === 'TIME_ASC_TEAM' ? 'teams' : 'athletes'}
            {view.fixture.scheduled_at && ` · ${new Date(view.fixture.scheduled_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {view.fixture.under_review && <Badge tone="amber">Under review</Badge>}
          {locked ? <Badge tone="green"><Lock size={12} aria-hidden className="mr-1 inline" />Official</Badge> : <SaveChip state={saver.state} />}
        </div>
      </header>

      {view.readonly_reason && !locked && <Notice tone="amber">{view.readonly_reason}</Notice>}
      {saver.error && (
        <Notice tone="rose">
          <span className="flex-1">Not saved: {saver.error}</span>
          <Button size="sm" variant="outline" onClick={() => saver.retry()}>Try again</Button>
          <Button size="sm" variant="ghost" onClick={saver.discard}>Discard</Button>
        </Notice>
      )}

      {showWind && event.group === 'track' && (
        <WindField label="Wind for this race" value={view.heat.wind_tenths} disabled={readOnly} onChange={(wind_tenths) => queue(undefined, { wind_tenths })} />
      )}

      {event.group === 'track' && <TrackRows view={view} placings={placings} readOnly={readOnly} queue={queue} />}
      {event.scoringType === 'DISTANCE_BEST' && <DistanceRows view={view} placings={placings} readOnly={readOnly} queue={queue} showWind={showWind} />}
      {event.scoringType === 'HEIGHT_PROGRESSION' && <HeightGrid view={view} placings={placings} readOnly={readOnly} queue={queue} />}

      <Standings view={view} placings={placings} />
      <LockCard view={view} path={path} busy={saver.state !== 'saved'} />
    </div>
  );
}

// ---------- Making it official ----------

function LockCard({ view, path, busy }: { view: HeatScoringView; path: string; busy: boolean }) {
  const [reopening, setReopening] = useState(false);
  const locked = view.fixture.scorecard_status === 'locked';
  const invalidate = [path, `/tournament-disciplines/${view.td_id}/athletics`];
  const lock = useApiMutation(() => api('POST', `/fixtures/${view.fixture.id}/lock`, {}), invalidate);
  const reopen = useApiMutation((reason: string) => api('POST', `/fixtures/${view.fixture.id}/unlock`, { reason }), invalidate);
  // Locking is only offered once scoring is open; other reasons (draft, archived) are shown above.
  const blocked = !locked && !!view.readonly_reason;
  if (blocked || (locked && !view.can_reopen)) return null;
  const problems = locked ? [] : lockProblems(view.event, view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts, name: r.name })));
  const final = view.round.round_type === 'final' && view.round.is_last;
  const what = final
    ? 'Places become official, and the points and medals are awarded.'
    : 'Places become official. Once every race of this round is locked, the qualifiers are marked and the next round is drawn for you to publish.';

  const doLock = async () => {
    const ok = await confirmDialog({ title: 'Make this result official?', message: `${what} Changing it afterwards needs an organiser to reopen it with a reason.`, confirmLabel: 'Lock result', tone: 'primary' });
    if (!ok) return;
    lock.mutate(undefined, {
      onSuccess: () => toast.success('Result locked', `${view.heat.label} is now official.`),
      onError: (e: any) => toast.error('Could not lock this race', e.message),
    });
  };

  return (
    <section className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      {locked ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-slate-600 dark:text-slate-300">This result is official.</p>
          <Button variant="outline" onClick={() => setReopening(true)}><LockOpen size={15} aria-hidden />Reopen</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-slate-600 dark:text-slate-300">{what}</p>
          {problems.map((p) => <p key={p} className="text-sm font-semibold text-amber-700 dark:text-amber-300">{p}</p>)}
          <Button onClick={doLock} disabled={busy || lock.isPending || problems.length > 0}>
            <Lock size={15} aria-hidden />{lock.isPending ? 'Locking...' : busy ? 'Saving...' : 'Lock result'}
          </Button>
        </div>
      )}
      {reopening && (
        <UnlockModal label={`${view.discipline_name} · ${view.heat.label}`} busy={reopen.isPending}
          placeholder="e.g. Lane 4's time was entered against lane 5"
          onClose={() => setReopening(false)}
          onConfirm={(reason) => reopen.mutate(reason, {
            onSuccess: () => { setReopening(false); toast.success('Race reopened', 'Shown as under review until it is locked again.'); },
            onError: (e: any) => toast.error('Could not reopen this race', e.message),
          })} />
      )}
    </section>
  );
}

// ---------- Shared bits ----------

function SaveChip({ state }: { state: SaveState }) {
  const map = {
    saved: { icon: Check, text: 'Saved', cls: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-500/15 dark:text-emerald-300' },
    saving: { icon: Loader2, text: 'Saving...', cls: 'text-slate-600 bg-slate-100 dark:bg-slate-800 dark:text-slate-300' },
    error: { icon: CloudOff, text: 'Not saved', cls: 'text-rose-700 bg-rose-50 dark:bg-rose-500/15 dark:text-rose-300' },
  }[state];
  const Icon = map.icon;
  return (
    <span role="status" aria-live="polite" className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold', map.cls)}>
      <Icon size={13} className={state === 'saving' ? 'animate-spin' : ''} aria-hidden />{map.text}
    </span>
  );
}

function Notice({ tone, children }: { tone: 'amber' | 'rose'; children: React.ReactNode }) {
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 text-sm',
      tone === 'amber' ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100'
        : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100')}>
      <AlertTriangle size={16} className="shrink-0" aria-hidden />{children}
    </div>
  );
}

function PlacePill({ p }: { p?: HeatPlacing }) {
  if (!p) return null;
  if (p.status) return <Badge tone="slate">{p.status}</Badge>;
  if (p.place == null) return <span className="text-xs text-slate-400">-</span>;
  return <span className={cn('inline-grid h-8 min-w-8 place-items-center rounded-full px-2 text-sm font-black',
    p.place === 1 ? 'bg-amber-400 text-amber-950' : p.place <= 3 ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}>
    {p.tied ? '=' : ''}{p.place}
  </span>;
}

function Who({ r }: { r: HeatScoringRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="grid h-9 min-w-9 shrink-0 place-items-center rounded-lg bg-slate-900 px-1.5 font-mono text-sm font-black text-white dark:bg-slate-700">
        {r.lane ?? r.start_order ?? '-'}
      </span>
      <div className="min-w-0">
        <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
          {r.name}{r.bib && <span className="ml-1.5 font-mono text-xs font-normal text-slate-400">{r.bib}</span>}
          {r.qualified && <QualifiedMark mark={r.qualified} />}
        </div>
        <div className="truncate text-xs text-slate-500 dark:text-slate-400">{r.org_name}</div>
      </div>
    </div>
  );
}

function QualifiedMark({ mark }: { mark: 'Q' | 'q' }) {
  return (
    <span title={mark === 'Q' ? 'Qualified by place' : 'Qualified by performance'}
      className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-xs font-black text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">{mark}</span>
  );
}

/** A text box that commits on blur or Enter, and follows the server when not being typed in. */
function CommitInput({ value, onCommit, parse, placeholder, label, disabled, error, className }: {
  value: string; onCommit: (text: string) => void; parse: (s: string) => boolean; placeholder: string; label: string;
  disabled?: boolean; error: string; className?: string;
}) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);
  useEffect(() => { if (!focused) setText(value); }, [value, focused]);
  const commit = () => {
    setFocused(false);
    if (text.trim() === value) { setBad(false); return; }
    if (text.trim() && !parse(text)) { setBad(true); return; }
    setBad(false);
    onCommit(text.trim());
  };
  return (
    <div className={className}>
      <Input aria-label={label} inputMode="decimal" autoComplete="off" disabled={disabled} placeholder={placeholder} value={text}
        className={cn('h-11 w-full font-mono text-lg', bad && 'border-rose-400')}
        onFocus={() => setFocused(true)} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      {bad && <FieldError>{error}</FieldError>}
    </div>
  );
}

function WindField({ label, value, disabled, onChange }: { label: string; value: number | null; disabled?: boolean; onChange: (t: number | null) => void }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <Wind size={18} className="text-slate-400" aria-hidden />
      <span className="flex-1 text-sm font-semibold text-slate-700 dark:text-slate-200">{label}</span>
      <CommitInput label={label} className="w-28" value={value == null ? '' : formatWind(value)} placeholder="+1.2" disabled={disabled}
        parse={(s) => parseWind(s) != null} error="Like +1.2 or -0.4" onCommit={(t) => onChange(t ? parseWind(t) : null)} />
      {isWindAssisted(value) && <Badge tone="amber">Wind-assisted</Badge>}
    </div>
  );
}

function StatusButtons({ options, value, disabled, onChange }: { options: AthleticsStatus[]; value: AthleticsStatus | null; disabled?: boolean; onChange: (s: AthleticsStatus | null) => void }) {
  return (
    <div className="flex gap-1.5" role="group" aria-label="Did not finish or start">
      {options.map((s) => (
        <button key={s} type="button" disabled={disabled} title={ATHLETICS_STATUS_LABEL[s]} aria-pressed={value === s}
          onClick={() => onChange(value === s ? null : s)}
          className={cn('min-h-[40px] min-w-[48px] rounded-lg border px-2 text-xs font-bold transition disabled:opacity-50',
            value === s ? 'border-rose-500 bg-rose-600 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800')}>
          {s}
        </button>
      ))}
    </div>
  );
}

function DqNote({ r, readOnly, queue }: { r: HeatScoringRow; readOnly: boolean; queue: Queue }) {
  if (r.status !== 'DQ') return null;
  return (
    <CommitInput label={`Rule broken by ${r.name}`} className="mt-2" value={r.status_note ?? ''} placeholder="Rule broken, e.g. TR 16.8 false start" disabled={readOnly}
      parse={() => true} error="" onCommit={(t) => queue({ result_id: r.result_id, status_note: t || null })} />
  );
}

// ---------- Races and relays ----------

function TrackRows({ view, placings, readOnly, queue }: { view: HeatScoringView; placings: Map<string, HeatPlacing>; readOnly: boolean; queue: Queue }) {
  const relay = view.event.scoringType === 'TIME_ASC_TEAM';
  const timing = view.settings.timing;
  return (
    <ol className="space-y-2">
      {view.rows.map((r) => {
        const p = placings.get(r.entry_id);
        return (
          <li key={r.result_id} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <Who r={r} />
              <PlacePill p={p} />
            </div>
            <div className="mt-2.5 flex flex-wrap items-start gap-2">
              <CommitInput label={`Time for ${r.name}`} className="min-w-0 flex-1" disabled={readOnly || !!r.status}
                value={r.value == null ? '' : formatRaceTime(r.value, 'fully_automatic')} placeholder={relay ? '42.10' : '10.85'}
                parse={(s) => parseRaceTime(s) != null} error="Use a time like 10.85 or 1:52.30"
                onCommit={(t) => queue({ result_id: r.result_id, value: t ? parseRaceTime(t) : null })} />
              <StatusButtons options={TRACK_STATUSES} value={r.status} disabled={readOnly} onChange={(status) => queue({ result_id: r.result_id, status })} />
            </div>
            {r.value != null && !r.status && timing === 'hand' && roundRaceTime(r.value, 'hand') !== r.value && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Shown as {formatRaceTime(r.value, 'hand')} (hand timing rounds up)</p>
            )}
            <DqNote r={r} readOnly={readOnly} queue={queue} />
            {relay && <RelayLegs r={r} readOnly={readOnly} queue={queue} />}
          </li>
        );
      })}
    </ol>
  );
}

function RelayLegs({ r, readOnly, queue }: { r: HeatScoringRow; readOnly: boolean; queue: Queue }) {
  const legs = Array.from({ length: ATHLETICS_RELAY.legs }, (_, i) => r.legs.find((l) => l.leg_no === i + 1)?.user_id ?? '');
  const set = (i: number, userId: string) => {
    const next = legs.map((u, j) => (j === i ? userId : u === userId ? '' : u));
    queue({ result_id: r.result_id, legs: next.flatMap((u, j) => (u ? [{ leg_no: j + 1, user_id: u }] : [])) });
  };
  const filled = legs.filter(Boolean).length;
  return (
    <details className="mt-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60" open={filled < ATHLETICS_RELAY.legs && !readOnly}>
      <summary className="cursor-pointer text-xs font-semibold text-slate-600 dark:text-slate-300">Running order · {filled} of {ATHLETICS_RELAY.legs} legs set</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {legs.map((u, i) => (
          <label key={i} className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span className="w-10 shrink-0">Leg {i + 1}</span>
            <Select className="w-full" value={u} disabled={readOnly} onChange={(e) => set(i, e.target.value)}>
              <option value="">Pick a runner</option>
              {r.squad.map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}
            </Select>
          </label>
        ))}
      </div>
    </details>
  );
}

// ---------- Jumps and throws ----------

const toSave = (a: StoredAttempt) => ({ outcome: a.outcome, cm: a.cm, height_cm: a.height_cm, wind_tenths: a.wind_tenths });

function DistanceRows({ view, placings, readOnly, queue, showWind }: { view: HeatScoringView; placings: Map<string, HeatPlacing>; readOnly: boolean; queue: Queue; showWind: boolean }) {
  const allowed = attemptsAllowed(view.round.round_type);
  const before = Math.min(allowed, 3);
  const cut = useMemo(() => (view.round.round_type === 'final'
    ? fieldCut(view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts })), view.rows.map((r) => r.entry_id))
    : null), [view]);
  const [editing, setEditing] = useState<{ resultId: string; index: number } | null>(null);
  // After the cut, the extra attempts go in reverse order of the standings.
  const rows = cut?.reached ? [...view.rows].sort((a, b) => orderIndex(cut.order, a.entry_id) - orderIndex(cut.order, b.entry_id)) : view.rows;

  return (
    <>
      {cut?.reached && allowed > before && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
          After {before} attempts the top {cut.finalists.length} go on. They are listed in order for attempts {before + 1} to {allowed}.
        </p>
      )}
      <ol className="space-y-2">
        {rows.map((r) => {
          const p = placings.get(r.entry_id);
          const out = !!cut?.reached && !cut.finalists.includes(r.entry_id);
          const limit = out ? before : allowed;
          return (
            <li key={r.result_id} className={cn('rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900', out && 'opacity-70')}>
              <div className="flex items-center justify-between gap-2">
                <Who r={r} />
                <div className="flex items-center gap-2">
                  {p?.best != null && <span className="font-mono text-sm font-bold text-slate-800 dark:text-slate-100">{formatMetres(p.best)}</span>}
                  <PlacePill p={p} />
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {Array.from({ length: allowed }, (_, i) => {
                  const a = r.attempts[i];
                  const next = i === r.attempts.length;
                  const usable = !readOnly && !r.status && i < limit && i <= r.attempts.length;
                  const active = editing?.resultId === r.result_id && editing.index === i;
                  return (
                    <button key={i} type="button" disabled={!usable} onClick={() => setEditing(active ? null : { resultId: r.result_id, index: i })}
                      aria-label={`Attempt ${i + 1}${a ? `: ${a.outcome === 'mark' ? formatMetres(a.cm!) : OUTCOME_TEXT[a.outcome]}` : ''}`}
                      className={cn('min-h-[44px] min-w-[56px] rounded-lg border px-2 font-mono text-sm font-bold transition',
                        active ? 'border-brand-500 ring-2 ring-brand-400' : 'border-slate-200 dark:border-slate-700',
                        a?.outcome === 'mark' ? 'bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100' : a ? 'bg-slate-100 text-rose-600 dark:bg-slate-800' : 'bg-slate-50 text-slate-400 dark:bg-slate-800/50',
                        next && usable && !active && 'border-dashed border-brand-400',
                        !usable && !a && 'opacity-40', i === before && allowed > before && 'ml-2')}>
                      {a ? (a.outcome === 'mark' ? formatMetres(a.cm!) : OUTCOME_TEXT[a.outcome]) : i + 1}
                    </button>
                  );
                })}
                {out && <span className="ml-1 text-xs text-slate-500">Out after {before}</span>}
              </div>
              {editing?.resultId === r.result_id && (
                <AttemptEditor key={editing.index} attempt={r.attempts[editing.index]} index={editing.index} showWind={showWind}
                  onSave={(a) => {
                    const list = r.attempts.map(toSave);
                    list[editing.index] = a;
                    queue({ result_id: r.result_id, attempts: list });
                    // Field events go round: the next attempt is usually someone else's.
                    setEditing(null);
                  }}
                  onRemove={editing.index === r.attempts.length - 1 ? () => { queue({ result_id: r.result_id, attempts: r.attempts.slice(0, -1).map(toSave) }); setEditing(null); } : undefined}
                  onClose={() => setEditing(null)} />
              )}
              {!readOnly && <div className="mt-2"><StatusButtons options={FIELD_STATUSES} value={r.status === 'NM' ? null : r.status} onChange={(status) => queue({ result_id: r.result_id, status })} /></div>}
              <DqNote r={r} readOnly={readOnly} queue={queue} />
            </li>
          );
        })}
      </ol>
    </>
  );
}

const orderIndex = (order: string[], id: string) => { const i = order.indexOf(id); return i < 0 ? -1 : i; };

function AttemptEditor({ attempt, index, showWind, onSave, onRemove, onClose }: {
  attempt?: StoredAttempt; index: number; showWind: boolean;
  onSave: (a: { outcome: 'mark' | 'foul' | 'pass'; cm: number | null; height_cm: null; wind_tenths: number | null }) => void;
  onRemove?: () => void; onClose: () => void;
}) {
  const [metres, setMetres] = useState(attempt?.outcome === 'mark' && attempt.cm ? formatMetres(attempt.cm) : '');
  const [wind, setWind] = useState(attempt?.wind_tenths != null ? formatWind(attempt.wind_tenths) : '');
  const [err, setErr] = useState<string | null>(null);
  const windTenths = () => (wind.trim() ? parseWind(wind) : null);
  const saveMark = () => {
    const cm = parseMetres(metres);
    if (!cm) { setErr('Enter metres, like 6.45'); return; }
    if (wind.trim() && windTenths() == null) { setErr('Wind like +1.2'); return; }
    onSave({ outcome: 'mark', cm, height_cm: null, wind_tenths: windTenths() });
  };
  return (
    <div className="mt-2 rounded-lg border border-brand-200 bg-brand-50/50 p-3 dark:border-brand-500/30 dark:bg-brand-500/10">
      <div className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-300">Attempt {index + 1}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Input autoFocus aria-label="Distance in metres" inputMode="decimal" className="h-11 w-28 font-mono text-lg" placeholder="6.45" value={metres}
          onChange={(e) => { setMetres(e.target.value); setErr(null); }} onKeyDown={(e) => e.key === 'Enter' && saveMark()} />
        {showWind && <Input aria-label="Wind" inputMode="decimal" className="h-11 w-20 font-mono" placeholder="+1.2" value={wind} onChange={(e) => setWind(e.target.value)} />}
        <Button onClick={saveMark}>Save mark</Button>
        <Button variant="outline" onClick={() => onSave({ outcome: 'foul', cm: null, height_cm: null, wind_tenths: null })}>Foul (X)</Button>
        <Button variant="outline" onClick={() => onSave({ outcome: 'pass', cm: null, height_cm: null, wind_tenths: null })}>Pass (-)</Button>
        {onRemove && <Button variant="ghost" onClick={onRemove}><Undo2 size={14} aria-hidden />Remove</Button>}
        <Button variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <FieldError>{err}</FieldError>
    </div>
  );
}

// ---------- High jump and pole vault ----------

function HeightGrid({ view, placings, readOnly, queue }: { view: HeatScoringView; placings: Map<string, HeatPlacing>; readOnly: boolean; queue: Queue }) {
  const heights = view.heat.heights_cm;
  const [newHeight, setNewHeight] = useState('');
  const [heightErr, setHeightErr] = useState<string | null>(null);
  const [cell, setCell] = useState<{ resultId: string; cm: number } | null>(null);
  const addHeight = () => {
    const cm = parseMetres(newHeight);
    if (!cm) { setHeightErr('Enter metres, like 1.75'); return; }
    if (heights.length && cm <= heights[heights.length - 1]) { setHeightErr('The bar only goes up'); return; }
    queue(undefined, { heights_cm: [...heights, cm] });
    setNewHeight(''); setHeightErr(null);
  };
  const triesAt = (r: HeatScoringRow, cm: number) => r.attempts.filter((a) => a.height_cm === cm).map((a) => a.outcome).join('');
  const addTry = (r: HeatScoringRow, cm: number, outcome: 'O' | 'X' | '-') => {
    const list = r.attempts.map(toSave);
    queue({ result_id: r.result_id, attempts: [...list, { outcome, cm: null, height_cm: cm, wind_tenths: null }] });
  };
  const undoAt = (r: HeatScoringRow, cm: number) => {
    const lastIdx = r.attempts.map((a) => a.height_cm).lastIndexOf(cm);
    if (lastIdx < 0) return;
    queue({ result_id: r.result_id, attempts: r.attempts.filter((_, i) => i !== lastIdx).map(toSave) });
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">Bar heights</div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {heights.map((h) => <span key={h} className="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold dark:bg-slate-800">{formatMetres(h)}</span>)}
          {!readOnly && (
            <span className="flex items-center gap-1.5">
              <Input aria-label="Next bar height in metres" inputMode="decimal" className="h-10 w-24 font-mono" placeholder={heights.length ? formatMetres(heights[heights.length - 1] + 5) : '1.50'}
                value={newHeight} onChange={(e) => { setNewHeight(e.target.value); setHeightErr(null); }} onKeyDown={(e) => e.key === 'Enter' && addHeight()} />
              <Button size="sm" variant="outline" onClick={addHeight}><Plus size={14} aria-hidden />Add height</Button>
            </span>
          )}
        </div>
        <FieldError>{heightErr}</FieldError>
      </div>
      {heights.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Add the starting height to begin.</p>
      ) : (
        <ol className="space-y-2">
          {view.rows.map((r) => {
            const p = placings.get(r.entry_id);
            return (
              <li key={r.result_id} className={cn('rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900', p?.eliminated && 'opacity-75')}>
                <div className="flex items-center justify-between gap-2">
                  <Who r={r} />
                  <div className="flex items-center gap-2">
                    {p?.eliminated && <Badge tone="slate">Out</Badge>}
                    {p?.best != null && <span className="font-mono text-sm font-bold">{formatMetres(p.best)}</span>}
                    <PlacePill p={p} />
                  </div>
                </div>
                <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
                  {heights.map((h) => {
                    const t = triesAt(r, h);
                    const active = cell?.resultId === r.result_id && cell.cm === h;
                    return (
                      <button key={h} type="button" disabled={readOnly || !!r.status} onClick={() => setCell(active ? null : { resultId: r.result_id, cm: h })}
                        aria-label={`${r.name} at ${formatMetres(h)}: ${t || 'no tries'}`}
                        className={cn('flex min-h-[48px] min-w-[60px] shrink-0 flex-col items-center justify-center rounded-lg border px-1.5 transition',
                          active ? 'border-brand-500 ring-2 ring-brand-400' : 'border-slate-200 dark:border-slate-700')}>
                        <span className="font-mono text-[10px] text-slate-400">{formatMetres(h)}</span>
                        <span className={cn('font-mono text-sm font-black tracking-wider', t.includes('O') ? 'text-emerald-600' : 'text-rose-600')}>{t || ' '}</span>
                      </button>
                    );
                  })}
                </div>
                {cell?.resultId === r.result_id && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50/50 p-2.5 dark:border-brand-500/30 dark:bg-brand-500/10">
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">At {formatMetres(cell.cm)}</span>
                    <Button onClick={() => addTry(r, cell.cm, 'O')} className="min-w-[64px]">O clear</Button>
                    <Button variant="danger" onClick={() => addTry(r, cell.cm, 'X')} className="min-w-[64px]">X fail</Button>
                    <Button variant="outline" onClick={() => addTry(r, cell.cm, '-')}>- pass</Button>
                    <Button variant="ghost" onClick={() => undoAt(r, cell.cm)}><Undo2 size={14} aria-hidden />Undo</Button>
                  </div>
                )}
                {!readOnly && <div className="mt-2"><StatusButtons options={FIELD_STATUSES} value={r.status === 'NM' ? null : r.status} onChange={(status) => queue({ result_id: r.result_id, status })} /></div>}
                <DqNote r={r} readOnly={readOnly} queue={queue} />
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// ---------- Result so far ----------

function Standings({ view, placings }: { view: HeatScoringView; placings: Map<string, HeatPlacing> }) {
  const rows = view.rows.map((r) => ({ r, p: placings.get(r.entry_id)! })).filter((x) => x.p && (x.p.place != null || x.p.status));
  if (!rows.length) return null;
  rows.sort((a, b) => (a.p.place ?? 999) - (b.p.place ?? 999));
  const show = (best: number | null) => (best == null ? '' : view.event.group === 'track' ? formatRaceTime(best, view.settings.timing) : formatMetres(best));
  const jumpOff = rows.some((x) => x.p.jumpOffDue);
  return (
    <section className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <h2 className="mb-2 text-sm font-black text-slate-900 dark:text-slate-100">Result so far</h2>
      {jumpOff && <p className="mb-2 text-xs font-semibold text-amber-700 dark:text-amber-300">Tied for 1st: a jump-off decides it.</p>}
      <ol className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map(({ r, p }) => (
          <li key={r.result_id} className="flex items-center gap-3 py-1.5 text-sm">
            <span className="w-8 font-mono font-bold text-slate-500">{p.status ?? `${p.tied ? '=' : ''}${p.place}`}</span>
            <span className="min-w-0 flex-1 truncate">{r.name} <span className="text-xs text-slate-400">{r.org_name}</span></span>
            <span className="font-mono font-bold">{show(p.best)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
