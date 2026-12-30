// The official's screen for one heat or flight. Phone first: one card per athlete,
// big tap targets, saves in the background, places update as results go in.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, Circle, CloudOff, Loader2, Lock, LockOpen, Plus, ShieldCheck, Undo2, Wind, X, ArrowUp, ArrowUpFromLine, Pencil, Info, History, ChevronDown } from 'lucide-react';
import {
  ATHLETICS_RELAY, isReserveSlot, ATHLETICS_STATUS_LABEL, attemptsAllowed, cutOptions, fieldCut, formatMetres, formatRaceTime, formatWind, isWindAssisted,
  applyJumpOff, barWarning, bestMarkWind, jumpOffContenders, jumpOffPlaces, nextJumpOffHeight, type JumpOff, currentBarIndex, heightTryBlock, lockProblems, statusConflict, markWarning, parseMetres, timeWarning, typicalMark, typicalStartHeight, parseRaceTime, parseWind, rankHeat, roundRaceTime, ROUND_LABEL,
  type AthleticsStatus, type HeatHistoryEntry, type HeatPlacing, type HeatRowSave, type HeatScoringRow, type HeatScoringView, type StoredAttempt,
} from '@semp/shared';
import { api } from '../../lib/api';
import { useApi, useApiMutation } from '../../lib/hooks';
import { Badge, cn, confirmDialog, EmptyState, FieldError, PILL_FIELD, toast } from '../../components/ui';
import { UnlockModal } from '../../components/UnlockModal';
import { PickList } from '../../components/PickList';
import { useHeatSaver, type SaveState } from './useHeatSaver';
import { WindTag } from './WindTag';

const TRACK_STATUSES: AthleticsStatus[] = ['DNS', 'DNF', 'DQ'];
const FIELD_STATUSES: AthleticsStatus[] = ['DNS', 'DQ'];
const OUTCOME_TEXT: Record<string, string> = { foul: 'X', pass: '-', O: 'O', X: 'X', '-': '-' };

type Queue = (row?: HeatRowSave, heat?: { wind_tenths?: number | null; heights_cm?: number[]; jump_off?: JumpOff | null }) => void;

export function AthleticsScoringPage({ fixtureId, back, backLabel }: { fixtureId: string; back: string; backLabel: string }) {
  const navigate = useNavigate();
  const path = `/fixtures/${fixtureId}/athletics`;
  const { data: view, isLoading, error } = useApi<HeatScoringView>(path);
  const saver = useHeatSaver(path);

  // Ranked here too, so a place moves the moment a result is typed.
  const placings = useMemo(() => {
    if (!view) return new Map<string, HeatPlacing>();
    // A jump-off only ever decides 1st in a final.
    const opts = { timing: view.settings.timing, thousandths: view.settings.thousandths, jumpOff: view.settings.jumpOff && view.round.round_type === 'final' };
    const rows = view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts }));
    return rankHeat(view.event, applyJumpOff(view.event, rows, view.heat.jump_off, opts), opts);
  }, [view]);

  if (isLoading) return <AthleticsConsoleSkeleton />;
  if (error || !view) return <EmptyState title="Race not found" description={(error as Error)?.message ?? "This race isn't available to you."} action={<Pill onClick={() => navigate(back)}>Back</Pill>} />;

  const { event } = view;
  const readOnly = !!view.readonly_reason;
  const queue: Queue = (row, heat) => !readOnly && saver.queue(row, heat);
  const showWind = view.settings.windEnabled && event.windApplicable;
  const locked = view.fixture.scorecard_status === 'locked';
  const recorded = view.rows.filter((r) => r.value != null || r.status || r.attempts.length).length;

  return (
    <div className="mx-auto max-w-3xl space-y-3 pb-24">
      <button type="button" onClick={() => navigate(back)} className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-brand-700 dark:text-slate-300">
        <ArrowLeft size={16} aria-hidden />{backLabel}
      </button>
      {/* Results banner: what race this is, how far scoring has got, and whether it is saved or official. */}
      <header className="overflow-hidden rounded-2xl bg-[#0a1630] text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-[0.14em] text-white/60">{ROUND_LABEL[view.round.round_type]} · {event.group === 'track' ? 'Track' : 'Field'}</p>
            <h1 className="mt-1 text-xl font-black leading-tight sm:text-2xl">{view.discipline_name} <span className="text-white/40">·</span> {view.heat.label}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {view.fixture.under_review && <BannerChip tone="amber">Under review</BannerChip>}
            {locked ? <BannerChip tone="green"><Lock size={12} aria-hidden />Official</BannerChip> : <SaveChip state={saver.state} />}
          </div>
        </div>
        <dl className="grid grid-cols-3 divide-x divide-white/10 border-t border-white/10">
          <BannerStat label={event.scoringType === 'TIME_ASC_TEAM' ? 'Teams' : 'Athletes'} value={String(view.rows.length)} />
          <BannerStat label="Recorded" value={`${recorded}/${view.rows.length}`} />
          <BannerStat label="Start" value={view.fixture.scheduled_at ? new Date(view.fixture.scheduled_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'TBC'} />
        </dl>
      </header>

      {view.readonly_reason && !locked && <Notice tone="amber">{view.readonly_reason}</Notice>}
      {saver.error && (
        <Notice tone="rose">
          <span className="flex-1">Not saved: {saver.error}</span>
          <Pill size="sm" tone="outline" onClick={() => saver.retry()}>Try again</Pill>
          <Pill size="sm" tone="ghost" onClick={saver.discard}>Discard</Pill>
        </Notice>
      )}

      {showWind && event.group === 'track' && (
        <WindField label="Wind for this race" value={view.heat.wind_tenths} disabled={readOnly} onChange={(wind_tenths) => queue(undefined, { wind_tenths })} />
      )}

      {event.group === 'track' && <TrackRows view={view} placings={placings} readOnly={readOnly} queue={queue} />}
      {event.scoringType === 'DISTANCE_BEST' && <DistanceRows view={view} placings={placings} readOnly={readOnly} queue={queue} showWind={showWind} />}
      {event.scoringType === 'HEIGHT_PROGRESSION' && <HeightGrid view={view} placings={placings} readOnly={readOnly} queue={queue} />}
      {event.scoringType === 'HEIGHT_PROGRESSION' && <JumpOffCard view={view} placings={placings} readOnly={readOnly} queue={queue} />}

      <Standings view={view} placings={placings} />
      <LockCard view={view} path={path} busy={saver.state !== 'saved'} placings={placings} />
      {view.can_reopen && (view.fixture.scorecard_status === 'locked' || view.fixture.under_review) && <HistoryCard path={path} state={saver.state} status={view.fixture.scorecard_status} />}
    </div>
  );
}

// ---------- Loading ----------

/** The console's shape while the race loads: banner, then athlete rows. */
export function AthleticsConsoleSkeleton() {
  const bar = 'block animate-pulse rounded-full bg-slate-200 dark:bg-slate-800';
  return (
    <div className="mx-auto max-w-3xl space-y-3 pb-24" role="status" aria-label="Loading the race">
      <span className={cn(bar, 'h-4 w-24')} />
      <div className="overflow-hidden rounded-2xl bg-[#0a1630]">
        <div className="space-y-2.5 px-4 pb-4 pt-5 sm:px-5">
          <span className="block h-2.5 w-28 animate-pulse rounded-full bg-white/15" />
          <span className="block h-6 w-56 animate-pulse rounded-full bg-white/20" />
        </div>
        <div className="grid grid-cols-3 divide-x divide-white/10 border-t border-white/10">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1.5 py-3">
              <span className="block h-2 w-12 animate-pulse rounded-full bg-white/15" />
              <span className="block h-3.5 w-10 animate-pulse rounded-full bg-white/25" />
            </div>
          ))}
        </div>
      </div>
      <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 p-3 sm:p-4">
            <div className="flex items-center gap-2.5">
              <span className="h-11 w-11 shrink-0 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
              <span className="flex-1 space-y-2"><span className={cn(bar, 'h-3.5 w-40')} /><span className={cn(bar, 'h-2.5 w-56')} /></span>
              <span className="h-9 w-9 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
            </div>
            <div className="flex gap-2">
              <span className="h-11 flex-1 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              <span className="h-11 w-40 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">Loading the race</span>
    </div>
  );
}

// ---------- Making it official ----------

function LockCard({ view, path, busy, placings }: { view: HeatScoringView; path: string; busy: boolean; placings: Map<string, HeatPlacing> }) {
  const [reopening, setReopening] = useState(false);
  const locked = view.fixture.scorecard_status === 'locked';
  const invalidate = [path, `/tournament-disciplines/${view.td_id}/athletics`];
  const lock = useApiMutation(() => api('POST', `/fixtures/${view.fixture.id}/lock`, {}), invalidate);
  const reopen = useApiMutation((b: { reason: string; revoke: boolean }) => api('POST', `/fixtures/${view.fixture.id}/unlock`, { reason: b.reason, revoke_certificates: b.revoke }), invalidate);
  // Locking is only offered once scoring is open; other reasons (draft, archived) are shown above.
  const blocked = !locked && !!view.readonly_reason;
  if (blocked || (locked && !view.can_reopen)) return null;
  const problems = locked ? [] : [
    ...lockProblems(view.event, view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts, name: r.name, legs: r.legs.filter((l) => !isReserveSlot(l.leg_no)).length }))),
    ...([...placings.values()].some((p) => p.jumpOffDue) ? ['Tied for 1st: record the jump-off below, or turn off jump-offs in Athletics settings to share 1st.'] : []),
  ];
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

  const ready = !problems.length && !busy;
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-start gap-3 p-4">
        <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl',
          locked ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300')} aria-hidden>
          {locked ? <ShieldCheck size={20} /> : <Lock size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">{locked ? 'Official result' : 'Make it official'}</h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {locked ? 'Places, statuses and Q/q are final and published. Changing them needs a reopen with a reason.' : what}
          </p>
          {!locked && (
            // What still stands between this race and locking it.
            <ul className="mt-3 space-y-1.5 text-sm">
              {problems.length
                ? problems.map((p) => <CheckLine key={p} ok={false}>{p}</CheckLine>)
                : <CheckLine ok>Every {view.event.scoringType === 'TIME_ASC_TEAM' ? 'team' : 'athlete'} has a result or a status</CheckLine>}
              <CheckLine ok={!busy} pending={busy}>{busy ? 'Saving the latest changes...' : 'All changes saved'}</CheckLine>
            </ul>
          )}
        </div>
      </div>
      <div className="flex justify-end border-t border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/40">
        {locked ? (
          <Pill tone="outline" onClick={() => setReopening(true)} className="max-sm:w-full"><LockOpen size={15} aria-hidden />Reopen</Pill>
        ) : (
          <Pill onClick={doLock} disabled={!ready || lock.isPending} className="max-sm:w-full">
            <Lock size={15} aria-hidden />{lock.isPending ? 'Locking...' : 'Lock result'}
          </Pill>
        )}
      </div>
      {reopening && (
        <UnlockModal label={`${view.discipline_name} · ${view.heat.label}`} busy={reopen.isPending} fixtureId={view.fixture.id}
          placeholder="e.g. Lane 4's time was entered against lane 5"
          onClose={() => setReopening(false)}
          onConfirm={(reason, revoke) => reopen.mutate({ reason, revoke }, {
            onSuccess: () => { setReopening(false); toast.success('Race reopened', 'Shown as under review until it is locked again.'); },
            onError: (e: any) => toast.error('Could not reopen this race', e.message),
          })} />
      )}
    </section>
  );
}

/** One line of the lock checklist: done, still to do, or saving. */
function CheckLine({ ok, pending, children }: { ok: boolean; pending?: boolean; children: React.ReactNode }) {
  const Icon = pending ? Loader2 : ok ? CheckCircle2 : AlertTriangle;
  return (
    <li className={cn('flex items-start gap-2', ok ? 'text-slate-600 dark:text-slate-300' : pending ? 'text-slate-500' : 'font-semibold text-amber-700 dark:text-amber-300')}>
      <Icon size={16} className={cn('mt-0.5 shrink-0', pending && 'animate-spin', ok && !pending && 'text-emerald-600 dark:text-emerald-400')} aria-hidden />
      <span>{children}</span>
    </li>
  );
}

// ---------- Shared bits ----------

const PILL_BASE = 'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_SIZE = { md: 'min-h-[44px] px-4 text-[13px]', sm: 'min-h-[36px] px-3.5 text-xs', xs: 'min-h-[32px] px-3 text-xs' } as const;
const PILL_TONE = {
  primary: 'bg-brand-600 text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700',
  outline: 'bg-white text-slate-700 ring-1 ring-slate-200 hover:ring-brand-300 hover:text-brand-700 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700',
  danger: 'bg-rose-600 text-white shadow-sm shadow-rose-600/20 hover:bg-rose-700',
  ghost: 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100',
} as const;

/** The console's text boxes: the app's pill field, 44px tall like the buttons beside them. */
function PillInput({ className, compact, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { compact?: boolean }) {
  return <input {...rest} className={cn(PILL_FIELD, compact ? '!h-8 px-3 text-sm' : '!h-11 px-4', 'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:shadow-none disabled:hover:border-slate-200 dark:disabled:bg-slate-800/50 dark:disabled:hover:border-slate-700', className)} />;
}

/** The console's buttons: rounded pills like the rest of the app, 44px tall for trackside taps. */
function Pill({ tone = 'primary', size = 'md', className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof PILL_TONE; size?: keyof typeof PILL_SIZE }) {
  return <button type="button" {...rest} className={cn(PILL_BASE, PILL_SIZE[size], PILL_TONE[tone], className)} />;
}


const BANNER_TONE = {
  green: 'bg-emerald-400/15 text-emerald-200 ring-emerald-300/30',
  amber: 'bg-amber-400/15 text-amber-200 ring-amber-300/30',
  rose: 'bg-rose-400/20 text-rose-100 ring-rose-300/30',
  plain: 'bg-white/10 text-white/80 ring-white/15',
} as const;

function BannerChip({ tone, children }: { tone: keyof typeof BANNER_TONE; children: React.ReactNode }) {
  return <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ring-1', BANNER_TONE[tone])}>{children}</span>;
}

function BannerStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2.5 text-center">
      <dt className="text-[10px] font-bold uppercase tracking-wider text-white/50">{label}</dt>
      <dd className="mt-0.5 truncate font-mono text-sm font-black tabular-nums">{value}</dd>
    </div>
  );
}

function SaveChip({ state }: { state: SaveState }) {
  const map = {
    saved: { icon: Check, text: 'Saved', tone: 'green' },
    saving: { icon: Loader2, text: 'Saving...', tone: 'plain' },
    error: { icon: CloudOff, text: 'Not saved', tone: 'rose' },
  } as const;
  const { icon: Icon, text, tone } = map[state];
  return (
    <span role="status" aria-live="polite" className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ring-1', BANNER_TONE[tone])}>
      <Icon size={13} className={state === 'saving' ? 'animate-spin' : ''} aria-hidden />{text}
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

/** Two uprights and a striped crossbar; `lift` (0 to 1) raises the bar from low to high. */
function JumpBar({ lift, current, small }: { lift: number; current: boolean; small?: boolean }) {
  // The small one keeps the same shape at a smaller scale: thin uprights, a thin finely striped bar.
  const colour = current ? 'var(--color-brand-600)' : 'var(--color-slate-400)';
  const stripe = small ? 3 : 6;
  return (
    <div className={cn('relative', small ? 'h-7 w-8' : 'h-9 w-10')} aria-hidden>
      <span className={cn('absolute inset-y-0 rounded-full bg-slate-300 dark:bg-slate-600', small ? 'left-1 w-0.5' : 'left-1 w-1')} />
      <span className={cn('absolute inset-y-0 rounded-full bg-slate-300 dark:bg-slate-600', small ? 'right-1 w-0.5' : 'right-1 w-1')} />
      <span className={cn('absolute rounded-full shadow-sm', small ? 'left-0.5 right-0.5 h-1' : 'left-0.5 right-0.5 h-1.5')}
        style={{
          bottom: `${small ? 4 + lift * 16 : 6 + lift * 20}px`,
          backgroundImage: `repeating-linear-gradient(90deg, ${colour} 0 ${stripe}px, white ${stripe}px ${stripe * 2}px)`,
        }} />
      <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-slate-200 dark:bg-slate-700" />
    </div>
  );
}

function PlacePill({ p }: { p?: HeatPlacing }) {
  if (!p) return null;
  if (p.status) return <Badge tone="slate">{p.status}</Badge>;
  if (p.place == null) return <span className="text-xs text-slate-400">-</span>;
  return <span title="Place so far" className={cn('inline-grid h-9 min-w-9 place-items-center rounded-lg px-2 font-mono text-sm font-black tabular-nums',
    p.place === 1 ? 'bg-amber-400 text-amber-950' : p.place <= 3 ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}>
    {p.tied ? '=' : ''}{p.place}
  </span>;
}

function Who({ r }: { r: HeatScoringRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-slate-700">
        <span className="text-[8px] font-bold uppercase leading-none tracking-wider text-white/60">{r.lane != null ? 'Lane' : 'Order'}</span>
        <span className="mt-0.5 font-mono text-base font-black leading-none">{r.lane ?? r.start_order ?? '-'}</span>
      </span>
      <div className="min-w-0">
        <div className="flex items-center truncate font-bold text-slate-900 dark:text-slate-100">
          <span className="truncate">{r.name}</span>
          {r.qualified && <QualifiedMark mark={r.qualified} />}
        </div>
        <div className="truncate text-xs text-slate-500 dark:text-slate-400">
          {r.org_name}{r.bib && <span className="ml-1.5 rounded bg-slate-100 px-1 font-mono text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">{r.bib}</span>}
        </div>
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
      <PillInput aria-label={label} inputMode="decimal" autoComplete="off" disabled={disabled} placeholder={disabled ? undefined : placeholder} value={text}
        className={cn('w-full font-mono text-lg', bad && '!border-rose-400 focus:!ring-rose-500/20')}
        onFocus={() => setFocused(true)} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      {bad && <FieldError>{error}</FieldError>}
    </div>
  );
}

function WindField({ label, value, disabled, onChange }: { label: string; value: number | null; disabled?: boolean; onChange: (t: number | null) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <Wind size={18} className="text-slate-400" aria-hidden />
      <span className="flex-1 text-sm font-semibold text-slate-700 dark:text-slate-200">{label}</span>
      {disabled ? (
        <span aria-label={label} className={cn(PILL_FIELD, '!h-11 flex items-center bg-slate-50 px-4 font-mono text-base font-bold tabular-nums shadow-none dark:bg-slate-800/50')}>
          {value == null ? <span className="font-sans text-sm font-medium text-slate-400">Not recorded</span> : formatWind(value)}
        </span>
      ) : <CommitInput label={label} className="w-28" value={value == null ? '' : formatWind(value)} placeholder="+1.2"
        parse={(s) => parseWind(s) != null} error="Like +1.2 or -0.4" onCommit={(t) => onChange(t ? parseWind(t) : null)} />}
      {isWindAssisted(value) && <Badge tone="amber">Wind-assisted</Badge>}
    </div>
  );
}

const STATUS_ON: Record<string, string> = {
  DNS: 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900',
  DNF: 'bg-amber-500 text-white',
  DQ: 'bg-rose-600 text-white',
  NM: 'bg-slate-500 text-white',
};

function StatusButtons({ options, value, disabled, onChange, row }: {
  options: AthleticsStatus[]; value: AthleticsStatus | null; disabled?: boolean; onChange: (s: AthleticsStatus | null) => void;
  /** The athlete's recorded result: a status that contradicts it can't be picked. */
  row?: HeatScoringRow;
}) {
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-full border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900" role="group" aria-label="Did not finish or start">
      {options.map((s) => {
        const conflict = row && value !== s ? statusConflict(s, row.value, row.attempts.length) : null;
        return (
        <button key={s} type="button" disabled={disabled || !!conflict} title={conflict ? `${row!.name} ${conflict}` : ATHLETICS_STATUS_LABEL[s]} aria-pressed={value === s}
          onClick={() => onChange(value === s ? null : s)}
          className={cn('min-h-[44px] min-w-[52px] border-l border-slate-200 px-3 text-xs font-black tracking-wide transition first:border-l-0 disabled:opacity-50 dark:border-slate-700',
            value === s ? STATUS_ON[s] : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800')}>
          {s}
        </button>
        );
      })}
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
    <ol className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:divide-slate-800">
      {view.rows.map((r) => {
        const p = placings.get(r.entry_id);
        return (
          <li key={r.result_id} className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <Who r={r} />
              <PlacePill p={p} />
            </div>
            <div className="mt-2.5 flex flex-wrap items-start gap-2">
              {readOnly ? (
                <span aria-label={`Time for ${r.name}`} className={cn(PILL_FIELD, '!h-11 flex min-w-0 flex-1 items-center bg-slate-50 px-4 font-mono text-base font-bold tabular-nums shadow-none dark:bg-slate-800/50')}>
                  {r.value == null || r.status ? <span className="font-sans text-sm font-medium text-slate-400">No time</span> : formatRaceTime(roundRaceTime(r.value, timing), timing)}
                </span>
              ) : <CommitInput label={`Time for ${r.name}`} className="min-w-0 flex-1" disabled={!!r.status}
                value={r.value == null ? '' : formatRaceTime(r.value, 'fully_automatic')} placeholder={typicalMark(view.event) != null ? formatRaceTime(typicalMark(view.event)!, 'fully_automatic') : relay ? '42.10' : '10.85'}
                parse={(s) => parseRaceTime(s) != null} error="Use a time like 10.85 or 1:52.30"
                onCommit={(t) => queue({ result_id: r.result_id, value: t ? parseRaceTime(t) : null })} />}
              <StatusButtons options={TRACK_STATUSES} value={r.status} disabled={readOnly} row={r} onChange={(status) => queue({ result_id: r.result_id, status })} />
            </div>
            {!r.status && timeWarning(view.event, r.value) && (
              <p className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{timeWarning(view.event, r.value)}</p>
            )}
            {!readOnly && r.value != null && !r.status && timing === 'hand' && roundRaceTime(r.value, 'hand') !== r.value && (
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
  const reserves = r.legs.filter((l) => isReserveSlot(l.leg_no)).sort((a, b) => a.leg_no - b.leg_no);
  const nameOf = (id: string) => r.squad.find((m) => m.user_id === id)?.name ?? 'Runner';
  // Picks swap places, so a named roster keeps everyone: a runner taken off becomes a reserve.
  const set = (i: number, userId: string) => {
    const roster = new Map<number, string>(r.legs.map((l) => [l.leg_no, l.user_id]));
    const leg = i + 1;
    const old = roster.get(leg) ?? '';
    const from = [...roster.entries()].find(([, u]) => u === userId)?.[0];
    if (from != null) { if (old) roster.set(from, old); else roster.delete(from); }
    else if (old && r.named) {
      const free = Array.from({ length: ATHLETICS_RELAY.maxReserves }, (_, k) => ATHLETICS_RELAY.legs + k + 1).find((n) => !roster.has(n));
      if (free) roster.set(free, old);
    }
    if (userId) roster.set(leg, userId); else roster.delete(leg);
    queue({ result_id: r.result_id, legs: [...roster.entries()].map(([leg_no, user_id]) => ({ leg_no, user_id })) });
  };
  const filled = legs.filter(Boolean).length;
  const complete = filled === ATHLETICS_RELAY.legs;
  // Runners already on a leg carry a tick and their leg; still pickable, picking swaps them here.
  const optionsFor = (i: number) => [
    { value: '', label: 'Pick a runner', icon: <span /> },
    ...r.squad.map((m) => {
      const on = legs.indexOf(m.user_id);
      const reserve = reserves.some((x) => x.user_id === m.user_id);
      return {
        value: m.user_id, label: m.name,
        icon: on >= 0 ? <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400" /> : <Circle size={16} className="text-slate-300 dark:text-slate-600" />,
        hint: on >= 0 && on !== i ? `Leg ${on + 1}` : reserve ? 'Reserve' : undefined,
      };
    }),
  ];
  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">Running order</span>
        <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums',
          complete ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200')}>
          {filled} of {ATHLETICS_RELAY.legs} legs
        </span>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {legs.map((u, i) => (
          <li key={i} className="flex min-w-0 items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-900 font-mono text-xs font-black text-white dark:bg-slate-600" aria-hidden>{i + 1}</span>
            <div className="min-w-0 flex-1">
              <PickList value={u} options={optionsFor(i)} disabled={readOnly} className="!h-11 !rounded-full" ariaLabel={`Leg ${i + 1} runner for ${r.name}`} searchPlaceholder="Find a runner" onChange={(v) => set(i, v)} />
            </div>
          </li>
        ))}
      </ol>
      {(reserves.length > 0 || r.named) && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {reserves.length > 0 && <><span className="font-semibold">Reserve{reserves.length === 1 ? '' : 's'}:</span> {reserves.map((x) => nameOf(x.user_id)).join(', ')}. </>}
          {r.named && !readOnly && 'Named by the organiser: pick a reserve into a leg to swap them in.'}
        </p>
      )}
    </div>
  );
}

// ---------- Jumps and throws ----------

const toSave = (a: StoredAttempt) => ({ outcome: a.outcome, cm: a.cm, height_cm: a.height_cm, wind_tenths: a.wind_tenths });

function DistanceRows({ view, placings, readOnly, queue, showWind }: { view: HeatScoringView; placings: Map<string, HeatPlacing>; readOnly: boolean; queue: Queue; showWind: boolean }) {
  const allowed = attemptsAllowed(view.round.round_type, view.settings);
  const before = cutOptions(view.settings).attemptsBeforeCut;
  const cut = useMemo(() => (view.round.round_type === 'final' && allowed > before
    ? fieldCut(view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts })), view.rows.map((r) => r.entry_id), cutOptions(view.settings))
    : null), [view, allowed, before]);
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
      <ol className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:divide-slate-800">
        {rows.map((r) => {
          const p = placings.get(r.entry_id);
          const out = !!cut?.reached && !cut.finalists.includes(r.entry_id);
          const limit = out ? before : allowed;
          return (
            <li key={r.result_id} className={cn('p-3 sm:p-4', out && 'bg-slate-50/60 opacity-70 dark:bg-slate-800/30')}>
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
                      className={cn('inline-flex min-h-[44px] min-w-[56px] items-center justify-center gap-1 rounded-lg border px-2 font-mono text-sm font-bold transition',
                        // The attempt to record next is the obvious tap; later ones stay faded until it's their turn.
                        a?.outcome === 'mark' ? 'border-slate-200 bg-white text-slate-900 hover:border-brand-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
                          : a ? 'border-slate-200 bg-slate-100 text-rose-600 hover:border-brand-300 dark:border-slate-700 dark:bg-slate-800'
                            : next && usable ? 'border-brand-400 bg-brand-50 text-brand-700 shadow-sm hover:bg-brand-100 dark:border-brand-500/60 dark:bg-brand-500/15 dark:text-brand-200 dark:hover:bg-brand-500/25'
                              : 'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-700 dark:bg-slate-800/50',
                        active && '!border-brand-500 ring-2 ring-brand-400',
                        !usable && !a && 'opacity-40', i === before && allowed > before && 'ml-2')}>
                      {a?.outcome === 'mark' && showWind && a.wind_tenths != null
                        ? <span className="flex flex-col items-center leading-tight">{formatMetres(a.cm!)}<WindTag tenths={a.wind_tenths} /></span>
                        : a ? (a.outcome === 'mark' ? formatMetres(a.cm!) : OUTCOME_TEXT[a.outcome]) : i + 1}
                    </button>
                  );
                })}
                {out && <span className="ml-1 text-xs text-slate-500">Out after {before}</span>}
              </div>
              {editing?.resultId === r.result_id && !r.status && (
                <AttemptEditor key={editing.index} event={view.event} attempt={r.attempts[editing.index]} index={editing.index} showWind={showWind}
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
              {!readOnly && <div className="mt-2"><StatusButtons options={FIELD_STATUSES} value={r.status === 'NM' ? null : r.status} row={r} onChange={(status) => queue({ result_id: r.result_id, status })} /></div>}
              <DqNote r={r} readOnly={readOnly} queue={queue} />
            </li>
          );
        })}
      </ol>
    </>
  );
}

// Finalists in their throwing order first; those out after the cut keep their start order below them.
const orderIndex = (order: string[], id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };

function AttemptEditor({ event, attempt, index, showWind, onSave, onRemove, onClose }: {
  event: HeatScoringView['event']; attempt?: StoredAttempt; index: number; showWind: boolean;
  onSave: (a: { outcome: 'mark' | 'foul' | 'pass'; cm: number | null; height_cm: null; wind_tenths: number | null }) => void;
  onRemove?: () => void; onClose: () => void;
}) {
  const [metres, setMetres] = useState(attempt?.outcome === 'mark' && attempt.cm ? formatMetres(attempt.cm) : '');
  const [wind, setWind] = useState(attempt?.wind_tenths != null ? formatWind(attempt.wind_tenths) : '');
  const [err, setErr] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  /** The distance the warning was shown for: saving it again keeps it. */
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const windTenths = () => (wind.trim() ? parseWind(wind) : null);
  const saveMark = () => {
    const cm = parseMetres(metres);
    if (!cm) { setErr('Enter metres, like 6.45'); return; }
    if (wind.trim() && windTenths() == null) { setErr('Wind like +1.2'); return; }
    // An unlikely distance asks once; pressing Save again keeps it.
    const warning = markWarning(event, cm);
    if (warning && confirmed !== metres) { setWarn(warning); setConfirmed(metres); return; }
    onSave({ outcome: 'mark', cm, height_cm: null, wind_tenths: windTenths() });
  };
  return (
    <div className="mt-2 rounded-lg border border-brand-200 bg-brand-50/50 p-3 dark:border-brand-500/30 dark:bg-brand-500/10">
      <div className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-300">Attempt {index + 1}</div>
      {/* Labelled boxes sized to what goes in them: a distance and an optional wind reading. */}
      <div className="flex flex-wrap items-end gap-3">
        <label className="block w-32">
          <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Distance (m)</span>
          <PillInput autoFocus aria-label="Distance in metres" inputMode="decimal" className="h-11 w-full font-mono text-lg" placeholder={typicalMark(event) != null ? formatMetres(typicalMark(event)!) : "6.45"} value={metres}
            onChange={(e) => { setMetres(e.target.value); setErr(null); }} onKeyDown={(e) => e.key === 'Enter' && saveMark()} />
        </label>
        {showWind && (
          <label className="block w-32">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Wind (m/s) <span className="font-normal text-slate-400">optional</span></span>
            <PillInput aria-label="Wind" inputMode="decimal" className="h-11 w-full font-mono" placeholder="+1.2" value={wind}
              onChange={(e) => setWind(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveMark()} />
          </label>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Pill onClick={saveMark}>Save mark</Pill>
        <Pill tone="outline" onClick={() => onSave({ outcome: 'foul', cm: null, height_cm: null, wind_tenths: null })}>Foul (X)</Pill>
        <Pill tone="outline" onClick={() => onSave({ outcome: 'pass', cm: null, height_cm: null, wind_tenths: null })}>Pass (-)</Pill>
        {onRemove && <Pill tone="ghost" onClick={onRemove}><Undo2 size={14} aria-hidden />Remove</Pill>}
        <Pill tone="ghost" onClick={onClose}>Close</Pill>
      </div>
      <FieldError>{err}</FieldError>
      {warn && confirmed === metres && (
        <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{warn} Press Save mark again to keep it.
        </p>
      )}
    </div>
  );
}

// ---------- High jump and pole vault ----------

function HeightGrid({ view, placings, readOnly, queue }: { view: HeatScoringView; placings: Map<string, HeatPlacing>; readOnly: boolean; queue: Queue }) {
  const heights = view.heat.heights_cm;
  const [newHeight, setNewHeight] = useState('');
  // Bars are set up, then the card folds away; it starts folded once bars exist.
  const [barsOpen, setBarsOpen] = useState(heights.length === 0);
  const showBarEditor = !readOnly && (barsOpen || heights.length === 0);
  // The bar being jumped now: the lowest height someone still in hasn't finished.
  const curIdx = currentBarIndex(heights, view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts })));
  const [heightErr, setHeightErr] = useState<string | null>(null);
  const [cell, setCell] = useState<{ resultId: string; cm: number } | null>(null);
  const addHeight = async () => {
    const cm = parseMetres(newHeight);
    if (!cm) { setHeightErr(`Enter metres, like ${formatMetres(typicalStartHeight(view.event))}`); return; }
    if (heights.length && cm <= heights[heights.length - 1]) { setHeightErr('The bar only goes up'); return; }
    const warning = barWarning(view.event, heights.length ? heights[heights.length - 1] : null, cm);
    if (warning && !(await confirmDialog({ title: `Set the bar at ${formatMetres(cm)} m?`, message: warning, confirmLabel: 'Add height', tone: 'primary' }))) return;
    queue(undefined, { heights_cm: [...heights, cm] });
    setNewHeight(''); setHeightErr(null);
  };
  const removeHeight = (cm: number) => { queue(undefined, { heights_cm: heights.filter((h) => h !== cm) }); setHeightErr(null); };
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
      {!showBarEditor && heights.length > 0 && (
        // Folded: the bars that are set, and a way back in.
        <section className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-900 sm:px-4">
          <span className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400"><ArrowUpFromLine size={14} aria-hidden />Bars</span>
          <span className="flex min-w-0 flex-1 flex-wrap items-end gap-1">
            {heights.map((h, i) => {
              const current = i === curIdx;
              return (
                <span key={h} className={cn('flex w-11 flex-col items-center rounded-lg px-1 pb-1 pt-1.5', current && 'bg-brand-50 ring-1 ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/30')}>
                  <JumpBar small lift={heights.length > 1 ? i / (heights.length - 1) : 0} current={current} />
                  <span className={cn('mt-0.5 font-mono text-[11px] font-black tabular-nums', current ? 'text-brand-700 dark:text-brand-200' : 'text-slate-600 dark:text-slate-300')}>{formatMetres(h)}</span>
                </span>
              );
            })}
            <span className="self-end pb-1 text-[10px] font-bold text-slate-400">m</span>
          </span>
          {!readOnly && <Pill size="xs" tone="outline" onClick={() => setBarsOpen(true)}><Pencil size={12} aria-hidden />Edit</Pill>}
        </section>
      )}
      {/* The bar progression, drawn like the uprights and crossbar: each bar sits higher than the last. */}
      {showBarEditor && (
      <section className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <ArrowUpFromLine size={14} aria-hidden />Bar progression
          </h2>
          {heights.length > 0 && (
            <span className="flex items-center gap-2">
              <span className="rounded-full bg-brand-600 px-2.5 py-0.5 font-mono text-xs font-black text-white">{curIdx != null ? `Bar at ${formatMetres(heights[curIdx])} m` : 'All bars done'}</span>
              {/* Only the latest bar can go, and only before anyone has tried it. */}
              {!readOnly && !view.rows.some((r) => r.attempts.some((a) => a.height_cm === heights[heights.length - 1])) && (
                <button type="button" onClick={() => removeHeight(heights[heights.length - 1])} aria-label={`Remove ${formatMetres(heights[heights.length - 1])} m`}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/15">
                  <X size={12} aria-hidden />Remove
                </button>
              )}
              <Pill size="xs" onClick={() => { setBarsOpen(false); setHeightErr(null); setNewHeight(''); }}><Check size={13} aria-hidden />Done</Pill>
            </span>
          )}
        </div>
        <div className="mt-3 flex items-stretch gap-2 overflow-x-auto pb-1">
          {heights.map((h, i) => {
            const current = i === curIdx;
            const lift = heights.length > 1 ? i / (heights.length - 1) : 0;
            return (
              <div key={h} className={cn('flex h-[76px] w-[60px] shrink-0 flex-col items-center justify-end rounded-xl px-1 pb-1.5', current ? 'bg-brand-50 ring-1 ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/30' : '')}>
                <JumpBar lift={lift} current={current} />
                <span className={cn('mt-1 font-mono text-xs font-black tabular-nums', current ? 'text-brand-700 dark:text-brand-200' : 'text-slate-700 dark:text-slate-200')}>
                  {formatMetres(h)}<span className="ml-0.5 text-[10px] font-bold text-slate-400">m</span>
                </span>
              </div>
            );
          })}
          {!readOnly && (
            // The next bar: type it, raise it.
            <div className="flex h-[76px] shrink-0 flex-col justify-end pb-1.5 pl-1">
              <label htmlFor="next-bar" className="mb-1 pl-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">{heights.length ? 'Next bar' : 'Start bar'}</label>
              {/* One joined control: the height, its unit, and the button that raises the bar. */}
              <div className="flex h-9 items-center overflow-hidden rounded-full border border-slate-200 bg-white shadow-sm transition focus-within:border-brand-500 focus-within:ring-[3px] focus-within:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900">
                <input id="next-bar" aria-label="Next bar height in metres" inputMode="decimal" autoComplete="off"
                  className="h-full w-14 bg-transparent pl-3.5 font-mono text-sm font-semibold text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 dark:text-slate-100"
                  placeholder={heights.length ? formatMetres(heights[heights.length - 1] + 5) : formatMetres(typicalStartHeight(view.event))}
                  value={newHeight} onChange={(e) => { setNewHeight(e.target.value); setHeightErr(null); }} onKeyDown={(e) => e.key === 'Enter' && addHeight()} />
                <span className="pr-2 text-xs font-semibold text-slate-400" aria-hidden>m</span>
                <button type="button" onClick={addHeight}
                  className="flex h-full items-center gap-1 bg-brand-600 px-3.5 text-xs font-bold text-white transition hover:bg-brand-700 focus:outline-none focus-visible:bg-brand-700">
                  <ArrowUp size={13} aria-hidden />{heights.length ? 'Raise bar' : 'Set bar'}
                </button>
              </div>
            </div>
          )}
        </div>
        <FieldError>{heightErr}</FieldError>
      </section>
      )}
      {heights.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Add the starting height to begin.</p>
      ) : (
        <ol className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:divide-slate-800">
          {view.rows.map((r) => {
            const p = placings.get(r.entry_id);
            return (
              <li key={r.result_id} className={cn('p-3 sm:p-4', p?.eliminated && 'bg-slate-50/60 dark:bg-slate-800/30')}>
                <div className={cn('flex items-center justify-between gap-2', p?.eliminated && 'opacity-70')}>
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
                        className={cn('flex min-h-[52px] min-w-[64px] shrink-0 flex-col items-center justify-center rounded-xl border px-1.5 transition',
                          // Selected: one clean look (solid brand border, soft fill); otherwise by what was recorded.
                          active ? 'border-brand-500 bg-brand-50 shadow-sm ring-2 ring-brand-400/30 dark:bg-brand-500/15'
                            : t.includes('O') ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                              : t.endsWith('XXX') || (t.length && !t.includes('O') && !t.includes('-')) ? 'border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10'
                                : t ? 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60' : 'border-dashed border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900')}>
                        <span className="font-mono text-[10px] font-bold text-slate-400">{formatMetres(h)}</span>
                        {/* Tries in order, each in its own colour: O cleared, X failed, - passed. */}
                        <span className="mt-0.5 flex min-h-[18px] items-center gap-0.5 font-mono text-sm font-black">
                          {t ? [...t].map((c, k) => (
                            <span key={k} className={c === 'O' ? 'text-emerald-600 dark:text-emerald-400' : c === 'X' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}>{c}</span>
                          )) : <span className={cn('text-[10px] font-semibold', active ? 'text-brand-600 dark:text-brand-300' : 'text-slate-300 dark:text-slate-600')}>{active ? 'now' : 'tap'}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {cell?.resultId === r.result_id && !r.status && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50/50 p-2.5 dark:border-brand-500/30 dark:bg-brand-500/10">
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">At {formatMetres(cell.cm)}</span>
                    {(() => {
                      // No more tries once cleared, passed, all three used, or out.
                      const block = heightTryBlock(r.attempts, cell.cm);
                      return block ? (
                        <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400"><Info size={13} aria-hidden />{block}</span>
                      ) : (
                        <>
                          <Pill onClick={() => addTry(r, cell.cm, 'O')} className="min-w-[64px]">O clear</Pill>
                          <Pill tone="danger" onClick={() => addTry(r, cell.cm, 'X')} className="min-w-[64px]">X fail</Pill>
                          <Pill tone="outline" onClick={() => addTry(r, cell.cm, '-')}>- pass</Pill>
                        </>
                      );
                    })()}
                    {triesAt(r, cell.cm) && <Pill size="xs" tone="outline" onClick={() => undoAt(r, cell.cm)} title="Remove the last try at this height"><Undo2 size={13} aria-hidden />Undo</Pill>}
                  </div>
                )}
                {!readOnly && <div className="mt-2"><StatusButtons options={FIELD_STATUSES} value={r.status === 'NM' ? null : r.status} row={r} onChange={(status) => queue({ result_id: r.result_id, status })} /></div>}
                <DqNote r={r} readOnly={readOnly} queue={queue} />
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// ---------- Correction history ----------

const HISTORY_TIME: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
/** "Priya Menon (priya@x.com)" -> "Priya Menon": the audit label carries the email too. */
const personName = (label: string) => label.replace(/\s*\([^)]*@[^)]*\)\s*$/, '');

/** What changed after the race was locked: each reopen with its reason, every field changed, each re-lock. */
function HistoryCard({ path, state, status }: { path: string; state: SaveState; status: string | null }) {
  const hp = `${path}/history`;
  const qc = useQueryClient();
  const { data } = useApi<HeatHistoryEntry[]>(hp);
  const [open, setOpen] = useState(false);
  // Corrections land with each save, and reopen/lock change the list too.
  useEffect(() => { if (state === 'saved') qc.invalidateQueries({ queryKey: [hp] }); }, [state, status, hp, qc]);
  if (!data || !data.some((e) => e.kind === 'reopened')) return null;
  const changes = data.reduce((n, e) => n + e.changes.length, 0);
  // Back-to-back saves by the same person read as one correction.
  const items = data.reduce<HeatHistoryEntry[]>((out, e) => {
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'corrected' && e.kind === 'corrected' && prev.by === e.by) prev.changes = [...prev.changes, ...e.changes];
    else out.push({ ...e, changes: [...e.changes] });
    return out;
  }, []);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left sm:px-4">
        <span className="flex min-w-0 items-center gap-2.5">
          <History size={16} className="shrink-0 text-slate-400" aria-hidden />
          <span className="min-w-0">
            <span className="block text-sm font-black text-slate-900 dark:text-slate-100">Correction history</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">{changes} change{changes === 1 ? '' : 's'} after this race was locked. Only organisers see this.</span>
          </span>
        </span>
        <ChevronDown size={16} className={cn('shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ol className="border-t border-slate-100 px-3 py-3 dark:border-slate-800 sm:px-4">
          {items.map((e, idx) => {
            const Icon = e.kind === 'reopened' ? LockOpen : e.kind === 'locked' ? Lock : Pencil;
            const title = e.kind === 'reopened' ? 'Race reopened' : e.kind === 'locked' ? 'Locked, results official' : `${e.changes.length} change${e.changes.length === 1 ? '' : 's'}`;
            const last = idx === items.length - 1;
            return (
              <li key={e.id} className="relative flex gap-3 pb-4 last:pb-0">
                {!last && <span className="absolute left-[13px] top-7 bottom-0 w-px bg-slate-200 dark:bg-slate-700" aria-hidden />}
                <span className={cn('relative grid h-7 w-7 shrink-0 place-items-center rounded-full',
                  e.kind === 'reopened' ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300' : e.kind === 'locked' ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300')}>
                  <Icon size={13} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{personName(e.by)} · {new Date(e.at).toLocaleString([], HISTORY_TIME)}</span>
                  </div>
                  {e.kind === 'reopened' && e.reason && (
                    <p className="mt-1 rounded-lg bg-amber-50/60 px-2.5 py-1.5 text-sm text-slate-700 dark:bg-amber-500/10 dark:text-slate-200">
                      <span className="font-semibold">Reason:</span> {e.reason}
                    </p>
                  )}
                  {e.changes.length > 0 && (
                    <div className="mt-1.5 overflow-x-auto rounded-lg border border-slate-100 dark:border-slate-800">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-slate-50 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                            <th className="px-2.5 py-1.5 font-bold">Athlete</th>
                            <th className="px-2.5 py-1.5 font-bold">What</th>
                            <th className="px-2.5 py-1.5 text-right font-bold">Before</th>
                            <th className="px-2.5 py-1.5 text-right font-bold">After</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {e.changes.map((c, i) => (
                            <tr key={i}>
                              <td className="px-2.5 py-1.5 font-semibold text-slate-800 dark:text-slate-100">{c.athlete ?? 'Race'}</td>
                              <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-300">{c.field}</td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono text-slate-500 dark:text-slate-400">{c.from}</td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">{c.to}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

// ---------- Jump-off ----------

/**
 * A tie for 1st in a high jump or pole vault final, decided by a jump-off: one try each per
 * height; the bar goes up after all clear and down after all fail, until only one clears.
 */
function JumpOffCard({ view, placings, readOnly, queue }: { view: HeatScoringView; placings: Map<string, HeatPlacing>; readOnly: boolean; queue: Queue }) {
  const opts = { timing: view.settings.timing, thousandths: view.settings.thousandths, jumpOff: view.settings.jumpOff && view.round.round_type === 'final' };
  const contenders = jumpOffContenders(view.event, view.rows.map((r) => ({ entryId: r.entry_id, value: r.value, status: r.status, attempts: r.attempts })), opts);
  const jo: JumpOff = view.heat.jump_off ?? { heights_cm: [], tries: {} };
  const tiedCm = placings.get(contenders[0])?.best ?? 0;
  const [next, setNext] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (contenders.length < 2) return null;
  const rowOf = (id: string) => view.rows.find((r) => r.entry_id === id)!;
  const places = jumpOffPlaces(jo, contenders);
  const winner = places ? [...places].find(([, p]) => p === 1)?.[0] : null;
  // Who is still in at each height: those who failed when someone else cleared are out.
  const inAt: string[][] = [];
  let left = [...contenders];
  jo.heights_cm.forEach((_, i) => {
    inAt.push(left);
    const tries = left.map((id) => jo.tries[id]?.[i] ?? null);
    const cleared = left.filter((_, k) => tries[k] === 'O');
    if (tries.every((t) => t != null) && cleared.length > 0 && cleared.length < left.length) left = cleared;
  });
  const suggested = nextJumpOffHeight(view.event, jo, left, tiedCm);
  const save = (nextJo: JumpOff) => queue(undefined, { jump_off: nextJo });
  const setTry = (id: string, i: number, t: 'O' | 'X') => {
    const list = [...(jo.tries[id] ?? [])];
    while (list.length <= i) list.push(null);
    list[i] = list[i] === t ? null : t;
    save({ ...jo, tries: { ...jo.tries, [id]: list } });
  };
  const addHeight = () => {
    const cm = next.trim() ? parseMetres(next) : suggested;
    if (!cm) { setErr('Enter metres, like 1.82'); return; }
    save({ ...jo, heights_cm: [...jo.heights_cm, cm] });
    setNext(''); setErr(null);
  };
  const lastUnused = jo.heights_cm.length > 0 && contenders.every((id) => (jo.tries[id]?.[jo.heights_cm.length - 1] ?? null) == null);
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 dark:border-amber-500/30 dark:bg-amber-500/5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">Jump-off for 1st</h2>
        {winner && <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-black text-amber-950">Winner: {rowOf(winner).name}</span>}
      </div>
      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
        {contenders.map((id) => rowOf(id).name).join(' and ')} are tied at {formatMetres(tiedCm)} m. One try each per height: the bar goes up after everyone clears, down after everyone fails, until only one clears.
      </p>
      {jo.heights_cm.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="border-collapse text-sm">
            <thead>
              <tr>
                <th className="px-2 py-1 text-left text-[10px] font-black uppercase tracking-wider text-slate-500">Athlete</th>
                {jo.heights_cm.map((h, i) => <th key={i} className="px-2 py-1 text-center font-mono text-xs font-bold text-slate-600 dark:text-slate-300">{formatMetres(h)}</th>)}
              </tr>
            </thead>
            <tbody>
              {contenders.map((id) => (
                <tr key={id} className="border-t border-amber-100 dark:border-amber-500/20">
                  <td className="whitespace-nowrap px-2 py-2 font-semibold text-slate-800 dark:text-slate-100">{rowOf(id).name}</td>
                  {jo.heights_cm.map((_, i) => {
                    const t = jo.tries[id]?.[i] ?? null;
                    const still = inAt[i]?.includes(id);
                    return (
                      <td key={i} className="px-1 py-1.5 text-center">
                        {!still ? <span className="text-xs text-slate-400">-</span> : (
                          <span className="inline-flex overflow-hidden rounded-full border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                            {(['O', 'X'] as const).map((o) => (
                              <button key={o} type="button" disabled={readOnly || !!winner && t == null} aria-pressed={t === o}
                                aria-label={`${rowOf(id).name} at ${formatMetres(jo.heights_cm[i])}: ${o === 'O' ? 'clear' : 'fail'}`}
                                onClick={() => setTry(id, i, o)}
                                className={cn('min-h-[36px] min-w-[36px] border-l border-slate-200 font-mono text-sm font-black first:border-l-0 disabled:opacity-40 dark:border-slate-700',
                                  t === o ? (o === 'O' ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white') : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800')}>
                                {o}
                              </button>
                            ))}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!readOnly && !winner && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="block w-24">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">{jo.heights_cm.length ? 'Next height' : 'First height'}</span>
            <PillInput compact aria-label="Jump-off height in metres" inputMode="decimal" className="w-full font-mono" placeholder={formatMetres(suggested)}
              value={next} onChange={(e) => { setNext(e.target.value); setErr(null); }} onKeyDown={(e) => e.key === 'Enter' && addHeight()} />
          </label>
          <Pill size="xs" onClick={addHeight}><Plus size={13} aria-hidden />Add height</Pill>
          {lastUnused && <Pill size="xs" tone="ghost" onClick={() => save({ ...jo, heights_cm: jo.heights_cm.slice(0, -1) })}><X size={12} aria-hidden />Remove {formatMetres(jo.heights_cm[jo.heights_cm.length - 1])}</Pill>}
        </div>
      )}
      <FieldError>{err}</FieldError>
    </section>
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
    <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <h2 className="mb-2 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">Result so far</h2>
      {jumpOff && <p className="mb-2 text-xs font-semibold text-amber-700 dark:text-amber-300">Tied for 1st: a jump-off decides it.</p>}
      <ol className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map(({ r, p }) => (
          <li key={r.result_id} className="flex items-center gap-3 py-1.5 text-sm">
            <span className="w-8 font-mono font-bold text-slate-500">{p.status ?? `${p.tied ? '=' : ''}${p.place}`}</span>
            <span className="min-w-0 flex-1 truncate">{r.name} <span className="text-xs text-slate-400">{r.org_name}</span></span>
            <span className="flex items-baseline gap-1.5 font-mono font-bold tabular-nums">
              {show(p.best)}
              {/* Fixed-width wind column, kept even when empty, so every mark lines up. */}
              {view.event.scoringType === 'DISTANCE_BEST' && view.settings.windEnabled && view.event.windApplicable && (
                <span className="w-[4.25rem] shrink-0 text-left">{!p.status && <WindTag tenths={bestMarkWind(r.attempts)} />}</span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
