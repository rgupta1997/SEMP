import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CalendarRange, ClipboardList, ClipboardPen, Eye, Flag, Scale, Users, Grid3x3, Layers, LayoutList, Network, Pencil, Plus, RefreshCw, SlidersHorizontal, Sparkles, Trash2, Trophy, UserPlus } from 'lucide-react';
import { DEFAULT_MATCH_LABEL, FIXTURE_STATUS, inheritedOverrides, isGroupBye, isKnockoutRound, isReservedRoundLabel, isTableFixture, KNOCKOUT_ROUND, knockoutRoundLabel, knockoutRoundSize, resolveFormat, slotChangedFor, TBD_LABEL } from '@semp/shared';
import { useEvent } from './EventLayout';
import { api } from '../../lib/api';
import { ARCHIVED_READ_ONLY_MESSAGE, isChessSport, isRankingSport, isScoredSport, type ScoringMode } from '@semp/shared';
import { FormatPicker } from '../../features/scoring/FormatPicker';
import { usePageFilters, useFilterBar } from '../../lib/filters';
import { useApi, useApiMutation } from '../../lib/hooks';
import { Badge, Button, Card, cn, confirmDialog, EmptyState, Field, Input, Modal, Spinner, StatusLegend, toast } from '../../components/ui';
import { PickSelect } from '../../components/PickList';
import { MODAL_BTN_DELETE, MODAL_BTN_GHOST, MODAL_BTN_PRIMARY } from '../../features/organization/ModalParts';
import { BackToTop } from '../../components/BackToTop';
import { Bracket } from '../../components/Bracket';
import { openTieCount, tablesPath, TABLES_REFRESH_MS, type DrawTables } from '../../components/GroupTables';
import { useUrlState } from '../../components/primitives';
import { RoundRobinGrid } from '../../components/RoundRobinGrid';
import { ScheduleTimeline } from '../../components/ScheduleTimeline';
import { StageConfigWizard } from '../../components/StageConfigWizard';
import { describeTieBlocked, isTieBlockedFor, resolveBranchLabels, slotTextFor, SLOT_CHANGED_NOTE } from '../../lib/stageTree';
import { isPoolShapedFormat, titleCase } from '../../lib/format';
import { LockMark, useEventPlan } from '../../lib/eventPlan';
import { AllPlayedPill, BannerSkeleton, MatchCardSkeleton, PageSkeleton, SportSectionSkeleton, countPhases, DrawSteps, EventPulse, MatchCard, matchPhase, PillButton, ProgressRing, realMatch, refreshWhileLive, SportChips, sortByCategory, TeamChips, ViewTabs, type CardSide, type PhaseFilter, type TeamSide } from '../../features/schedule/ScheduleParts';

/**
 * The scoring entry point, on Schedule.
 *
 * Results deliberately hides `scheduled` matches - mixing "nobody has started this"
 * into "these need a result" is what made that queue unreadable - and it tells the
 * organiser to "start them from Schedule". Schedule had no way to do that: the only
 * route to the console was the assigned OFFICIAL's own list, or Results once a match
 * was already live. Starting a match meant opening the Edit dialog and changing a
 * Status dropdown sitting between Round and Venue, which is editing a database field,
 * not starting a match. So the message pointed at a screen that could not do it.
 *
 * The console handles the transition itself - the first scoring action moves a
 * `scheduled` fixture to `live` - so this only has to open it.
 */
/** A fixture row's score button, a size smaller on a phone. */
const PHONE_ICON_BUTTON = 'max-sm:h-7 max-sm:min-h-0 max-sm:w-7 max-sm:px-0 max-sm:py-0';

function ScoreButton({ fixture, sportName, onNavigate, iconOnPhone = false }: { fixture: any; sportName?: string; onNavigate?: () => void; iconOnPhone?: boolean }) {
  const navigate = useNavigate();
  const { eventId } = useParams();
  // A match with an unresolved bracket slot has nothing to score yet, and a
  // cancelled one never will - offering the button there is a dead click. A
  // ranking event never has a home/away team at all (it has no two sides), so
  // that check doesn't apply to it - without this it could never be scored.
  const scorable = (!!fixture.home_team_id && !!fixture.away_team_id || isRankingSport(sportName))
    && !['cancelled', 'postponed', 'bye'].includes(fixture.status);
  // Archived: still opens, but the scoring page is read-only - so it reads "View".
  const { championship } = useEvent();
  const archived = !!championship.archived_at;
  if (!scorable) return null;
  const played = ['completed', 'walkover'].includes(fixture.status);
  const label = archived ? 'View' : fixture.status === 'live' ? 'Resume' : played ? 'Scorecard' : 'Score';
  // Icon on a phone row (the text pushed the row's buttons out of line), label from sm up.
  // Clipboard + pen to enter a score, plain clipboard to read the finished scorecard.
  const Icon = archived ? Eye : played ? ClipboardList : ClipboardPen;
  return (
    <Button
      size="sm"
      aria-label={label}
      title={label}
      className={iconOnPhone ? PHONE_ICON_BUTTON : undefined}
      variant={fixture.status === 'live' ? 'primary' : played ? 'ghost' : 'outline'}
      onClick={() => {
        // Close the dialog we may have been opened from, so returning from the
        // console does not land back on a stale modal over the schedule.
        onNavigate?.();
        navigate(`/score/${fixture.id}`, {
          // So Back returns here rather than to the official's match list.
          state: { from: `/championships/${eventId}/schedule` },
        });
      }}
    >
      {iconOnPhone ? (
        <>
          <Icon size={13} aria-hidden className="sm:hidden" />
          <span className="hidden sm:inline">{label}</span>
        </>
      ) : label}
    </Button>
  );
}

/**
 * THE THREE RULES AN ORGANISER ACTUALLY CHANGES PER MATCH.
 *
 * Not a format - a PATCH on one. Picking a whole saved format (the field below)
 * severs inheritance: re-point the draw afterwards and this match no longer follows
 * it. These carry only what was changed, so a 12-minute half still inherits its
 * shape, its shoot-out and everything else, and still moves when the draw moves.
 *
 * Each blank option prints what it would inherit. An override set without the
 * inherited answer in view is a guess, and the commonest thing it gets set to is the
 * value it already had.
 */
function MatchRulesFields({
  fixture, tdId, sportName, periodMin, onPeriodMin, extraMin, onExtraMin, draws, onDraws,
}: {
  fixture: any; tdId: string; sportName?: string;
  periodMin: string; onPeriodMin: (v: string) => void;
  extraMin: string; onExtraMin: (v: string) => void;
  draws: string; onDraws: (v: string) => void;
}) {
  const { data } = useApi<{
    saved: Array<{ id: string; name: string; config: any }>;
    current?: { formatId: string | null; presetKey?: string | null; roundFormats: unknown };
    defaultPresetKey?: string | null;
    supported?: boolean;
  }>(`/tournament-disciplines/${tdId}/scoring-formats`);

  // What this match plays under with NOTHING overridden - resolved through the same
  // ladder the console uses, so the hints cannot drift from the real answer.
  const inherited = useMemo(() => {
    if (!data?.supported) return null;
    const rows = (data.saved ?? []).map((f) => ({ id: f.id, config: f.config }));
    const resolved = resolveFormat(
      { ...(fixture ?? {}), format_overrides: null },
      {
        scoring_format_id: data.current?.formatId ?? null,
        // Nothing chosen: the discipline's own default (Rapid / Blitz chess), as the console plays it.
        scoring_preset_key: data.current?.presetKey ?? (data.current?.formatId ? null : data.defaultPresetKey ?? null),
        round_formats: data.current?.roundFormats,
        sport: sportName ?? null,
      },
      rows,
    );
    return inheritedOverrides(resolved.format);
  }, [data, fixture, sportName]);

  if (!data?.supported) return null;

  const locked = fixture?.scorecard_status === 'locked';
  const inheritLabel = (v: number | undefined, unit = 'min') =>
    v === undefined ? '- inherit -' : v === 0 ? '- inherit (none) -' : `- inherit (${v} ${unit}) -`;

  return (
    <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
      <Field compact label="Half / period length"
        hint={locked ? 'Unlock the scorecard to change the rules.' : 'Per period, not the match total.'}>
        <PickSelect className="w-full" value={periodMin} disabled={locked}
          onChange={(e) => onPeriodMin(e.target.value)}>
          <option value="">{inheritLabel(inherited?.periodMinutes)}</option>
          {[5, 7, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45].map((m) => (
            <option key={m} value={m}>{m} min</option>
          ))}
        </PickSelect>
      </Field>

      <Field compact label="Extra time"
        hint={draws === 'yes' ? 'Not used while a draw is allowed.' : 'Each extra period.'}>
        {/* Greyed while draws are allowed, because then it can never run - the kernel
            closes a level match as a draw and never asks. */}
        <PickSelect className="w-full" value={extraMin} disabled={locked || draws === 'yes'}
          onChange={(e) => onExtraMin(e.target.value)}>
          <option value="">{inheritLabel(inherited?.extraTimeMinutes)}</option>
          {[3, 5, 7, 10, 15].map((m) => <option key={m} value={m}>{m} min</option>)}
        </PickSelect>
      </Field>

      <Field compact label="Draw allowed"
        hint={draws === 'no' ? 'Level at full time goes to extra time, then penalties.' : undefined}>
        <PickSelect className="w-full" value={draws} disabled={locked}
          onChange={(e) => onDraws(e.target.value)}>
          <option value="">
            {inherited === null ? '- inherit -'
              : `- inherit (${inherited.drawsAllowed ? 'yes' : 'no'}) -`}
          </option>
          <option value="yes">Yes - record a draw</option>
          <option value="no">No - must produce a winner</option>
        </PickSelect>
      </Field>
    </div>
  );
}

/**
 * The format for ONE match.
 *
 * Blank means inherit - round, then draw, then sport default - and the hint says
 * which of those is currently in force, so setting an override is a decision made
 * with the current answer in view rather than in the dark.
 *
 * CONTROLLED BY THE DIALOG, not self-saving. It used to write immediately on change
 * while every other field on the dialog waited for Save, so somebody who picked a
 * format and pressed Save had no idea which of the two had actually stored it - and
 * somebody who picked one and pressed Cancel had already changed it.
 */
function MatchFormatField({ fixture, tdId, value, onChange }: {
  fixture: any; tdId: string; value: string; onChange: (v: string) => void;
}) {
  const { data } = useApi<{
    presets: any[];
    saved: Array<{ id: string; name: string; config: any }>;
    current?: { formatId: string | null; presetKey?: string | null; roundFormats: unknown };
    supported?: boolean;
  }>(`/tournament-disciplines/${tdId}/scoring-formats`);
  if (!data?.supported) return null;

  // Only SAVED formats can be pinned to a single match: the column holds an id.
  const saved = data.saved ?? [];
  // The rules this match is CURRENTLY playing under. A match that has been scored
  // has them frozen into live_state, and that snapshot outranks every configured
  // layer - so showing it is the difference between a change that visibly takes
  // effect and one that silently does not.
  const frozen: string | null = fixture?.live_state?.format?.name ?? null;
  const locked = fixture?.scorecard_status === 'locked';

  return (
    <div className="mt-1 grid gap-1.5">
      <Field
        compact
        label="Format for this match only"
        hint={locked
          ? 'This scorecard is locked. Unlock it first - changing the rules of an official result has to leave a record.'
          : saved.length
            ? (fixture?.round
              ? `Blank means it inherits from ${fixture.round}, then the draw.`
              : 'Blank means it inherits the draw default.')
            : 'No saved formats yet - save one from the draw’s Format dialog and it can be pinned to a single match.'}
      >
        <PickSelect
          className="w-full"
          value={value}
          disabled={!saved.length || locked}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Inherit (round, then draw)</option>
          {saved.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </PickSelect>
      </Field>

      {frozen && !locked && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">
          Playing under <span className="font-semibold">{frozen}</span>, fixed when scoring
          started. Changing the format above re-applies it from the next point.
        </p>
      )}
    </div>
  );
}

interface Ground { id: string; name: string; venue_id?: string | null; is_active?: boolean; venues?: { id?: string; name?: string } }
interface Venue { id: string; name: string }
interface Official { id: string; name: string; account_type?: string }

function toLocalInput(d?: string | null): string {
  if (!d) return '';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  const off = date.getTimezoneOffset();
  return new Date(date.getTime() - off * 60000).toISOString().slice(0, 16);
}

/** A section header inside FixtureModal: the label, then a hairline rule filling
 *  the rest of the row - not a full-width border above the section, which is
 *  what this replaced. */
function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <span className="shrink-0 text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100">{children}</span>
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" aria-hidden />
    </div>
  );
}

// Create or edit a single fixture by hand. `fixture === null` ⇒ create mode for the
// given draw; otherwise edit (teams / round / schedule / status) with a delete option.
// Knockout rounds the editor offers, by the exact names the engine reads. Anything else
// is a league / pool match with a free label.
const KNOCKOUT_CHOICES = [
  KNOCKOUT_ROUND.final, KNOCKOUT_ROUND.thirdPlace, KNOCKOUT_ROUND.semiFinal, KNOCKOUT_ROUND.quarterFinal,
  knockoutRoundLabel(16), knockoutRoundLabel(32),
];
const TABLE_ROUND = 'table';
function knockoutChoiceLabel(round: string): string {
  if (round === KNOCKOUT_ROUND.final) return 'Final';
  if (round === KNOCKOUT_ROUND.thirdPlace) return '3rd-place play-off';
  if (round === KNOCKOUT_ROUND.semiFinal) return 'Semi-final';
  if (round === KNOCKOUT_ROUND.quarterFinal) return 'Quarter-final';
  return `Round of ${knockoutRoundSize(round)}`;
}
// A typed label that reads like a knockout round would be scored as a league match.
const looksKnockout = (label: string) => /\b(final|semi|quarter|sf|qf|3rd|third)\b/i.test(label);

function FixtureModal({ fixture, tdId, drawConfig, drawPath, sportName, grounds, venues, officials, teamName, onClose }:
  { fixture: any | null; tdId: string; drawConfig?: any; drawPath: string; sportName?: string; grounds: Ground[]; venues: Venue[]; officials: Official[]; teamName: (id: string | null) => string; onClose: () => void }) {
  const isEdit = !!fixture;
  const qc = useQueryClient();
  const { eventId: drawEventId } = useParams();
  // How this DRAW is scored - live play-by-play, or the final score plus player
  // stats. One setting for every match in the draw; shown here because this is
  // where the organiser is looking at a match. Ranking sports and chess have one
  // way to score, so they get no choice.
  const offersDepth = !!sportName && !isRankingSport(sportName) && !isChessSport(sportName);
  const savedDepth: ScoringMode = drawConfig?.scoringDepth ?? drawConfig?.scoring?.scoringMode ?? 'detailed';
  const [depth, setDepth] = useState<ScoringMode>(savedDepth);
  const saveDepth = async () => {
    if (!offersDepth || depth === savedDepth) return;
    const cfg = (drawConfig ?? {}) as Record<string, any>;
    await api('PATCH', `/tournament-disciplines/${tdId}`, {
      format_config: {
        ...cfg,
        scoringDepth: depth,
        // Kept in step, so nothing still reading the template's mode disagrees.
        ...(cfg.scoring ? { scoring: { ...cfg.scoring, scoringMode: depth } } : {}),
      },
    });
    await qc.invalidateQueries({ queryKey: [`/championships/${drawEventId}/draws`] });
  };
  const { data: teams = [] } = useApi<any[]>(`/teams?tournament_discipline_id=${tdId}`);
  // Re-pairing, moving in the draw or deleting a match is "manual schedule
  // changes" - a plan capability. Time, venue, official and score stay editable.
  const { eventId: fixtureEventId } = useParams();
  const manualOk = useEventPlan(fixtureEventId).has('manual_schedule');
  const [homeId, setHomeId] = useState(fixture?.home_team_id ?? '');
  const [awayId, setAwayId] = useState(fixture?.away_team_id ?? '');
  // The picker and the typed label are kept apart, so typing can never turn a pool match into a knockout one.
  const [roundKind, setRoundKind] = useState<string>(isKnockoutRound(fixture?.round) ? fixture.round : TABLE_ROUND);
  const [label, setLabel] = useState<string>(isKnockoutRound(fixture?.round) ? '' : fixture?.round ?? '');
  const round = roundKind === TABLE_ROUND ? (label.trim() || DEFAULT_MATCH_LABEL) : roundKind;
  const [groundId, setGroundId] = useState(fixture?.venue_ground_id ?? '');
  // Venue is a grouping for grounds (fixtures only store the ground). Seed it from the
  // edited fixture's current ground so the right venue is pre-selected.
  const initialVenue = grounds.find((g) => g.id === fixture?.venue_ground_id)?.venue_id ?? '';
  const [venueId, setVenueId] = useState<string>(initialVenue);
  const [when, setWhen] = useState(toLocalInput(fixture?.scheduled_at));
  const [duration, setDuration] = useState(fixture?.duration_minutes ? String(fixture.duration_minutes) : '');
  const [officialId, setOfficialId] = useState(fixture?.official_id ?? '');
  const [status, setStatus] = useState(fixture?.status ?? 'scheduled');
  // A walkover is only a result once it names who was awarded the match.
  const [walkoverWinner, setWalkoverWinner] = useState<'' | 'home' | 'away'>(
    fixture?.status === 'walkover' && fixture.winner_team_id
      ? (fixture.winner_team_id === fixture.away_team_id ? 'away' : 'home') : '',
  );
  // The per-match scoring format, saved by this dialog along with everything else.
  const [formatId, setFormatId] = useState<string>(fixture?.scoring_format_id ?? '');
  /**
   * PER-MATCH RULES. '' means inherit, and that is the whole point of these three -
   * they carry only what was changed, so the match keeps following its draw for
   * everything else. Seeded from the column, which holds exactly the same shape.
   */
  const ov = (fixture?.format_overrides ?? null) as
    { periodMinutes?: number; extraTimeMinutes?: number; drawsAllowed?: boolean } | null;
  const [periodMin, setPeriodMin] = useState(ov?.periodMinutes ? String(ov.periodMinutes) : '');
  const [extraMin, setExtraMin] = useState(ov?.extraTimeMinutes ? String(ov.extraTimeMinutes) : '');
  const [drawsOv, setDrawsOv] = useState(
    ov?.drawsAllowed === undefined ? '' : ov.drawsAllowed ? 'yes' : 'no',
  );
  const [error, setError] = useState<string | null>(null);

  const save = useApiMutation(
    (body: any) => (isEdit ? api('PATCH', `/fixtures/${fixture.id}`, body) : api('POST', '/fixtures', body)),
    [drawPath],
    onClose,
  );
  const remove = useApiMutation(() => api('DELETE', `/fixtures/${fixture.id}`), [drawPath], onClose);

  const submit = () => {
    setError(null);
    if (status === 'walkover' && !walkoverWinner) { setError('Pick who was awarded the walkover.'); return; }
    if (roundKind === TABLE_ROUND && isReservedRoundLabel(label)) {
      setError(`"${label.trim()}" is a knockout round name. Pick it from Round, or use a label like "Round 2".`);
      return;
    }
    const body: any = {
      home_team_id: homeId || null,
      away_team_id: awayId || null,
      round: round.trim(),
      venue_ground_id: groundId || null,
      scheduled_at: when ? new Date(when).toISOString() : null,
      duration_minutes: duration ? Number(duration) : null,
      official_id: officialId || null,
      status,
      format_overrides: (() => {
        const o: Record<string, unknown> = {};
        if (periodMin) o.periodMinutes = Number(periodMin);
        if (extraMin) o.extraTimeMinutes = Number(extraMin);
        if (drawsOv) o.drawsAllowed = drawsOv === 'yes';
        // Null, not {}, so clearing every field really clears the column rather
        // than leaving an empty object that reads as "configured".
        return Object.keys(o).length ? o : null;
      })(),
    };
    if (!isEdit) body.tournament_discipline_id = tdId;
    if (status === 'walkover') body.winner_team_id = walkoverWinner === 'home' ? homeId || null : awayId || null;
    save.mutate(body, {
      onSuccess: async () => {
        // The draw's scoring depth is the draw's, not this match's - its own endpoint.
        try { await saveDepth(); } catch (e: any) { toast.error(`Fixture saved, but the scoring setting wasn’t: ${e.message}`); return; }
        // The format lives on its own endpoint (it clears the frozen snapshot and
        // refuses a locked card), so it is saved after the fixture rather than
        // smuggled into the same body.
        const current = fixture?.scoring_format_id ?? '';
        if (isEdit && formatId !== current) {
          try {
            const r = await api('PATCH', `/fixtures/${fixture.id}/scoring-format`,
              { scoringFormatId: formatId || null }) as { reapplied?: boolean };
            toast.success(r?.reapplied
              ? 'Saved - format changed, and the points already scored were played under the old rules'
              : 'Fixture saved');
            return;
          } catch (e: any) { toast.error(e.message); return; }
        }
        toast.success(isEdit ? 'Fixture saved' : 'Fixture added');
      },
      onError: (e: any) => setError(e.message),
    });
  };

  const title = isEdit ? `Edit · ${teamName(fixture.home_team_id)} vs ${teamName(fixture.away_team_id)}` : 'Add fixture';
  const teamHint = teams.length === 0 ? 'No teams registered to this draw yet.' : undefined;

  // The banner reads the fields being edited (venue, ground, status, time), not
  // the fixture as it was when the dialog opened - so it stays true as somebody
  // works through the form instead of describing a state they've already changed.
  const venueName = venues.find((v) => v.id === venueId)?.name;
  const groundName = grounds.find((g) => g.id === groundId)?.name;
  const venueLabel = venueName ? (groundName ? `${venueName} · ${groundName}` : venueName) : 'Venue unassigned';
  // A local 12-hour formatter, not the shared fmtDateTime - that one follows the
  // browser's own locale default (24-hour for en-GB, which is what showed here),
  // and it's used in enough other places that changing its default wasn't asked
  // for and isn't this banner's call to make.
  const fmtBannerTime = (d: string) => {
    const date = new Date(d);
    if (Number.isNaN(date.getTime())) return null;
    const s = date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    // Some locales render the am/pm marker lowercase - force it up rather than
    // gamble on which locale the browser reports.
    return s.replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
  };
  const metaLine = [sportName, round.trim(), when ? fmtBannerTime(when) : null, venueLabel, offersDepth ? (depth === 'manual' ? 'Normal scoring' : 'Detailed scoring') : null].filter(Boolean).join(' · ');
  const banner = isEdit ? (
    <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-300">
          <span>Edit match</span>
          {fixture.match_no != null && <span className="text-blue-400/80">· MATCH-{fixture.match_no}</span>}
        </div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-lg font-bold text-white">{teamName(homeId) || TBD_LABEL}</span>
          <span className="shrink-0 rounded-full border border-white/25 px-2 py-0.5 text-[10px] font-bold text-white/80">VS</span>
          <span className="truncate text-lg font-bold text-white">{teamName(awayId) || TBD_LABEL}</span>
        </div>
        {metaLine && <div className="mt-0.5 truncate text-xs text-blue-100/80">{metaLine}</div>}
      </div>
      <span className="mt-0.5 flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
        <span className="h-1.5 w-1.5 rounded-full bg-white/80" aria-hidden />
        {titleCase(status)}
      </span>
    </div>
  ) : (
    // Nothing to describe yet (no teams, no schedule) - just the same dark
    // header the edit dialog uses, so the two don't look like different
    // screens depending on whether a fixture already exists.
    <span className="text-lg font-bold text-white">Add fixture</span>
  );
  // Disambiguate same-named teams (e.g. several "Badminton (Mixed)" draws) by
  // appending who each squad plays FOR - its campus or batch when it has one, its
  // organisation otherwise. Appending the organisation unconditionally
  // disambiguated nothing inside an internal championship, where every squad
  // belongs to the same one.
  const optLabel = teamPickLabel;
  const sortedTeams = sortTeamsForPicker(teams);
  // The grounds belonging to the chosen venue (venues come straight from the venues
  // list, so a venue with no courts still shows and is selectable). A ground switched
  // off in Setup → Venue drops out - unless it's the one this fixture already sits on,
  // so editing the fixture doesn't silently clear it.
  const pickable = (g: Ground) => g.is_active !== false || g.id === fixture?.venue_ground_id;
  const venueGrounds = grounds.filter((g) => (g.venue_id ?? '') === venueId && pickable(g));

  return (
    <Modal title={title} onClose={onClose} size="5xl" banner={banner}>
      {/* Wide enough for four fields to sit in one row (the reference this was
          built against), not just two - `5xl` (1024px). Field labels are
          forced uppercase here only (not a change to the shared Field
          component, which dozens of other screens use as-is) via the
          arbitrary-variant selector below. `[&>*]:min-w-0` on each grid is
          the actual equal-width fix: a grid item defaults to
          `min-width: auto`, so the native date/time input's intrinsic content
          width was overriding the `1fr` track and making that one column
          wider than its siblings even though the grid asked for four equal
          shares. */}
      <div className="[&_label>span:first-child]:uppercase [&_label>span:first-child]:tracking-wide">
        <SectionLabel>Teams</SectionLabel>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 [&>*]:min-w-0">
          <Field compact label="Home team" hint={teamHint}>
            <PickSelect className="w-full" value={homeId} disabled={!manualOk} title={manualOk ? undefined : 'Manual schedule changes are not on this event’s plan'} onChange={(e) => setHomeId(e.target.value)}>
              <option value="">- TBD -</option>
              {/* Hide the team already picked as Away - a team can't play itself. */}
              {sortedTeams.filter((t) => t.id !== awayId).map((t) => <option key={t.id} value={t.id}>{optLabel(t)}</option>)}
            </PickSelect>
          </Field>
          <Field compact label="Away team">
            <PickSelect className="w-full" value={awayId} disabled={!manualOk} title={manualOk ? undefined : 'Manual schedule changes are not on this event’s plan'} onChange={(e) => setAwayId(e.target.value)}>
              <option value="">- TBD / bye -</option>
              {/* Hide the team already picked as Home - a team can't play itself. */}
              {sortedTeams.filter((t) => t.id !== homeId).map((t) => <option key={t.id} value={t.id}>{optLabel(t)}</option>)}
            </PickSelect>
          </Field>
        </div>

        <div className="mt-4">
          <SectionLabel>Schedule</SectionLabel>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
            <Field compact label="Date & time">
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Date and time"
                className="h-9 w-full rounded-full border border-slate-200 bg-white px-4 text-sm text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-[3px] focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
            </Field>
            <Field compact label="Duration" hint="Defaults to the draw's match length">
              <PickSelect className="w-full" value={duration} onChange={(e) => setDuration(e.target.value)}>
                <option value="">- default -</option>
                {[15, 20, 30, 45, 60, 75, 90, 120].map((m) => <option key={m} value={m}>{m} min</option>)}
              </PickSelect>
            </Field>
            <Field compact label="Venue" hint={venues.length === 0 ? 'No venues set up for this championship yet.' : undefined}>
              <PickSelect className="w-full" value={venueId} onChange={(e) => {
                const v = e.target.value;
                setVenueId(v);
                // Reset the ground when the venue changes; auto-pick if the venue has just one.
                const inVenue = grounds.filter((g) => (g.venue_id ?? '') === v && pickable(g));
                setGroundId(v && inVenue.length === 1 ? inVenue[0].id : '');
              }}>
                <option value="">- unassigned -</option>
                {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </PickSelect>
            </Field>
            <Field compact label="Ground / court" hint={!venueId ? 'Unlocks once a venue is set' : venueGrounds.length === 0 ? 'This venue has no grounds yet - add them in Setup → Venue.' : undefined}>
              <PickSelect className="w-full" value={groundId} disabled={!venueId || venueGrounds.length === 0} onChange={(e) => setGroundId(e.target.value)}>
                <option value="">{venueId ? '- any court -' : '- pick a venue first -'}</option>
                {venueGrounds.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </PickSelect>
            </Field>
          </div>
        </div>

        {offersDepth && (
          <div className="mt-4">
            <SectionLabel>Scoring</SectionLabel>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How this draw is scored">
              {([
                { v: 'detailed', title: 'Detailed scoring', body: 'Live, play by play on the match console: every point, goal and card as it happens.' },
                { v: 'manual', title: 'Normal scoring', body: 'Enter the final score after the match, then add the stats - who scored, cards and the rest.' },
              ] as const).map((o) => (
                <button key={o.v} type="button" role="radio" aria-checked={depth === o.v} onClick={() => setDepth(o.v)}
                  className={cn('rounded-xl border px-3 py-2.5 text-left transition',
                    depth === o.v
                      ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500 dark:bg-brand-500/10'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600')}>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
                    <span className={cn('grid h-4 w-4 place-items-center rounded-full border', depth === o.v ? 'border-brand-600' : 'border-slate-300 dark:border-slate-600')}>
                      {depth === o.v && <span className="h-2 w-2 rounded-full bg-brand-600" />}
                    </span>
                    {o.title}
                  </div>
                  <p className="mt-0.5 pl-6 text-xs text-slate-500 dark:text-slate-400">{o.body}</p>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Applies to every match in this draw.{depth !== savedDepth && ' Matches already being scored keep their score: a live match moves to the final-score form with its scorers, and one whose score was typed in stays on the form.'}
            </p>
          </div>
        )}

        <div className="mt-4">
          <SectionLabel>Match rules</SectionLabel>
          <MatchRulesFields
            fixture={fixture} tdId={tdId} sportName={sportName}
            periodMin={periodMin} onPeriodMin={setPeriodMin}
            extraMin={extraMin} onExtraMin={setExtraMin}
            draws={drawsOv} onDraws={setDrawsOv}
          />
        </div>

        <div className="mt-4">
          <SectionLabel>Stage & officiating</SectionLabel>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
            <Field compact label="Round" hint="Knockout rounds decide placings and medals.">
              <PickSelect className="w-full" value={roundKind} disabled={!manualOk} onChange={(e) => setRoundKind(e.target.value)}>
                <option value={TABLE_ROUND}>League / pool match</option>
                {[...KNOCKOUT_CHOICES, ...(roundKind !== TABLE_ROUND && !KNOCKOUT_CHOICES.includes(roundKind) ? [roundKind] : [])].map((r) => (
                  <option key={r} value={r}>{knockoutChoiceLabel(r)}</option>
                ))}
              </PickSelect>
            </Field>
            {roundKind === TABLE_ROUND && (
              <Field compact label="Match label"
                hint={isReservedRoundLabel(label) ? 'This is a knockout round name. Pick it from Round instead - it cannot be used as a label.'
                  : looksKnockout(label) ? 'This reads like a knockout round. Pick it from Round instead, or it counts as a league match.'
                  : 'e.g. Group A, Round 2. Counts as a league / pool match.'}>
                <Input value={label} disabled={!manualOk} onChange={(e) => setLabel(e.target.value)} placeholder={DEFAULT_MATCH_LABEL} />
              </Field>
            )}
            <Field compact label="Status">
              <PickSelect className="w-full" value={status} onChange={(e) => setStatus(e.target.value)}>
                {FIXTURE_STATUS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </PickSelect>
            </Field>
            {status === 'walkover' && (
              <Field compact label="Walkover winner" hint="The side awarded the match.">
                <PickSelect className="w-full" value={walkoverWinner} onChange={(e) => setWalkoverWinner(e.target.value as '' | 'home' | 'away')}>
                  <option value="">Pick a side</option>
                  <option value="home" disabled={!homeId}>{homeId ? teamName(homeId) : 'Home (not set)'}</option>
                  <option value="away" disabled={!awayId}>{awayId ? teamName(awayId) : 'Away (not set)'}</option>
                </PickSelect>
              </Field>
            )}
            <Field compact label="Match official" hint={officials.length === 0 ? 'No officials assigned yet - add them on the Organising team tab.' : undefined}>
              <PickSelect className="w-full" value={officialId} onChange={(e) => setOfficialId(e.target.value)}>
                <option value="">- unassigned -</option>
                {officials.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </PickSelect>
          </Field>
          {/* THIS MATCH ONLY - rung 6 of the ladder.
              A round can play its own format, and so can a single match: a
              rain-shortened final, or a re-scheduled tie squeezed into a
              20-minute slot. Left blank the match inherits its round, then
              the draw, then the sport default. */}
          {isEdit && isScoredSport(sportName) && (
            <MatchFormatField fixture={fixture} tdId={tdId} value={formatId} onChange={setFormatId} />
          )}
          </div>
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}

      {isEdit && isScoredSport(sportName) && (
        <div className="mt-3 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          This match inherits its format from the round, then the draw. Save a format in the draw's Format dialog to pin one to a single match.
        </div>
      )}

      {isEdit && !manualOk && (
        <div className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <LockMark capability="manual_schedule" className="mt-0.5" />
          <span>Teams and round come from the generated schedule on this event’s plan. You can still set the time, venue, official and result.</span>
        </div>
      )}
      <div className="mt-2 flex items-center justify-between">
        {isEdit ? (
          <button type="button" className={MODAL_BTN_DELETE}
            onClick={async () => { if (await confirmDialog({ title: 'Delete fixture', confirmLabel: 'Delete', message: 'Delete this fixture? This cannot be undone.' })) remove.mutate(undefined, { onSuccess: () => toast.success('Fixture deleted'), onError: (e: any) => setError(e.message) }); }}
            disabled={remove.isPending || !manualOk}
            aria-label="Delete fixture"
            title={remove.isPending ? 'Deleting…' : 'Delete fixture'}>
            <Trash2 size={15} aria-hidden />
          </button>
        ) : <span />}
        <div className="flex gap-2">
          <button type="button" className={MODAL_BTN_GHOST} onClick={onClose}>Cancel</button>
          {/* The scoring entry point for EVERY view, not just the list.
              The bracket and the round-robin grid both open this dialog on select
              (onSelect={setEditing}), as does the schedule timeline - so putting the
              action here reaches all three at once. A cell in a bracket has room for
              two team names and a score and nothing else; a second button per cell
              would not fit on a phone. */}
          {isEdit && <ScoreButton fixture={fixture} sportName={sportName} onNavigate={onClose} />}
          <button type="button" className={MODAL_BTN_PRIMARY} disabled={save.isPending} onClick={submit}>
            {save.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Add fixture'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * A team as a picker shows it. Same-named squads (several "Badminton (Mixed)" draws) are
 * told apart by who they play FOR - campus or batch, else organisation.
 */
function teamPickLabel(t: any): string {
  const who = t.org_units?.name || t.organizations?.short_name || t.organizations?.name;
  return who ? `${t.name} - ${who}` : t.name;
}

/** A–Z by that label; case-blind, and "Team 2" before "Team 10". */
const sortTeamsForPicker = (teams: any[]) => [...teams].sort((a, b) =>
  teamPickLabel(a).localeCompare(teamPickLabel(b), undefined, { sensitivity: 'base', numeric: true }));

/** A fixture the given team plays in. */
/** The picked team or institute, as the squad ids it covers; null shows everyone. */
type TeamPick = Set<string> | null;
// A ranking event has no two sides; its entered squads ride along as entrant_team_ids.
const involves = (f: any, pick: TeamPick) => !pick || pick.has(f.home_team_id) || pick.has(f.away_team_id)
  || (f.entrant_team_ids ?? []).some((id: string) => pick.has(id));

function DrawCard({ td, fixtures: drawFixtures, fixturesLoading, teamsLoading, fixturesPath, teamsPath, sportName, formatLabel, teamName, teamShort, teamOrg, grounds, venues, officials, canManage, teamPick = null, phaseFilter = '', onTimeline }:
  { td: any; fixtures: any[]; fixturesLoading: boolean; teamsLoading: boolean; fixturesPath: string; teamsPath: string; sportName: string; formatLabel?: string | null; teamName: (id: string | null) => string; teamShort?: (id: string | null) => string | null; teamOrg: (id: string | null) => string; grounds: Ground[]; venues: Venue[]; officials: Official[]; canManage: boolean;
    /** Show only this team's matches. Display only - generate/regenerate still see the whole draw. */
    teamPick?: TeamPick;
    /** Show only matches in this phase (the pulse tiles). Display only, like teamPick. */
    phaseFilter?: PhaseFilter;
    onTimeline: () => void }) {
  // The championship-wide list is ordered by schedule; restore the per-draw
  // pool → bracket order the visual (bracket / grid) view needs for layout.
  const fixtures = [...drawFixtures].sort((a, b) => (a.pool_number ?? 0) - (b.pool_number ?? 0) || (a.bracket_position ?? 0) - (b.bracket_position ?? 0));
  // The List view reads top-to-bottom, so order it chronologically (matching the
  // official / participant match lists). bracket_position can collide across rounds,
  // which interleaves them; scheduled time keeps rounds in play order. Unscheduled
  // matches fall back to the draw order and sort last.
  const listFixtures = [...drawFixtures].sort((a, b) => {
    const ta = a.scheduled_at ? new Date(a.scheduled_at).getTime() : Infinity;
    const tb = b.scheduled_at ? new Date(b.scheduled_at).getTime() : Infinity;
    return ta - tb || (a.pool_number ?? 0) - (b.pool_number ?? 0) || (a.bracket_position ?? 0) - (b.bracket_position ?? 0);
  }).filter((f) => !isGroupBye(f) && involves(f, teamPick) && (!phaseFilter || matchPhase(f) === phaseFilter));
  // Empty slots by match number, from the whole draw (a filter must not lose the feeding match).
  const slotText = useMemo(() => slotTextFor(drawFixtures), [drawFixtures]);
  // Matches actually played: a group's rest slots are not one.
  const matchCount = fixtures.filter((f) => !isGroupBye(f)).length;
  const phases = countPhases(fixtures);
  const playable = phases.live + phases.upcoming + phases.unscheduled + phases.done;
  // Team NAMES come from a separate, championship-wide query (teamsPath) - generating
  // a draw only invalidates the fixtures themselves, and a fixture's home/away team_id
  // is real the instant it's created. Rendering it before that other query has ever
  // resolved is what produced EOS-131: a freshly generated League table showing every
  // cell as "TBD" - not because the fixtures were wrong, but because the grid had
  // nothing to look the names up in yet. Blocking on both queries here (rather than
  // just fixturesLoading) keeps the grid from ever painting real fixtures with no
  // names to show for them.
  const isLoading = fixturesLoading || teamsLoading;
  // Archived: the draw stays visible, but nothing on it can be generated, edited or
  // scored - the server refuses it too, so the buttons say so up front.
  const { championship: drawChampionship } = useEvent();
  const archived = !!drawChampionship.archived_at;
  const archivedTitle = archived ? ARCHIVED_READ_ONLY_MESSAGE : undefined;
  const qc = useQueryClient();
  const generate = useApiMutation(
    (replace?: boolean) => api('POST', `/tournament-disciplines/${td.id}/fixtures/generate`, { params: {}, ...(replace ? { replace: true } : {}) }),
    [fixturesPath, teamsPath],
  );
  const [editing, setEditing] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);
  // List first: it is where fixtures are scored and edited; the bracket / grid is a view.
  const [view, setView] = useState<'list' | 'visual'>('list');
  // The format is settled BEFORE the draw generates, so every fixture resolves a
  // real format from the moment it exists. Racquet sports only - everything else
  // generates straight away, exactly as before.
  const [picking, setPicking] = useState(false);
  const drawNavigate = useNavigate();
  const { eventId: drawEventId } = useParams();
  const manualOk = useEventPlan(drawEventId).has('manual_schedule');
  const [editingFormat, setEditingFormat] = useState(false);
  // A pool-shaped format (Groups + Knockout and the like) can never be built by the
  // single-stage /fixtures/generate route below - it produces pools XOR a bracket,
  // never both (apps/api/.../generators/index.ts). Only the stage-config wizard
  // (generate-all) actually builds pools feeding a bracket, so that's the ONLY
  // generation action offered here for these formats - EOS-127: an organiser who
  // picked "Groups + Knockout" and pressed the plain Generate button got a bare
  // knockout bracket with no pools, silently, because that button was never able
  // to produce the combined shape it looked like it would.
  const [configuringStages, setConfiguringStages] = useState(false);

  // Once any fixture has been played, regenerating would erase results - the server
  // refuses it, so disable the button and explain why rather than letting it 500.
  // A bye has no real result to lose (mirrors the server's own check, which also
  // leaves 'bye' out - see fixtures.routes.ts), so it doesn't count as played here.
  const hasPlayed = fixtures.some((f) => ['completed', 'walkover'].includes(f.status) || f.home_score != null || f.away_score != null);
  // Leagues generate incrementally (keep existing matches, add the new teams' fixtures),
  // so the action stays available mid-tournament; knockout/pool draws rebuild from
  // scratch and are blocked once anything's been played.
  const isLeague = /league|round.?robin/i.test(formatLabel ?? '');
  const hasBracket = fixtures.some((f) => f.bracket_position != null);
  // "Add new teams" only makes sense over a draw that IS actually a league/round-robin
  // (a round-robin generator never sets bracket_position - see round-robin.ts). If the
  // discipline's format was switched to League AFTER a Knockout/pool draw was already
  // generated, these fixtures are leftovers from that shape: every team already
  // appears in one of them, so "add new teams" would silently do nothing while the
  // bracket stays a bracket forever - there'd be no way left to ever get the
  // crosstable this format is supposed to show. Treat that case as the rebuild it
  // actually is, same as any other format's Regenerate.
  const leagueDrawMismatched = isLeague && hasBracket;
  // Ranking/event draws (powerlifting/swimming/athletics) have a single team-less event
  // fixture - no head-to-head, so the bracket/grid views don't apply. They get a simple
  // event-row view that names the discipline instead.
  const isRanking = /rank/i.test(formatLabel ?? '');
  // Knockout draws show a bracket; everything else (league / round-robin /
  // groups) shows a results grid. Both are the "visual" view.
  const visualLabel = hasBracket ? 'Bracket' : 'Grid';
  // A bracket / grid needs the whole draw, so a team filter shows the list instead.
  const showVisual = !isRanking && fixtures.length > 0 && view === 'visual' && !teamPick && !phaseFilter;
  // League / group tables, with ties the tie-breakers left for a hand-picked order.
  const hasTables = !isRanking && fixtures.some((f) => isTableFixture(f));
  const { data: drawTables } = useApi<DrawTables>(hasTables ? tablesPath(td.id) : null, true, { refetchInterval: TABLES_REFRESH_MS });
  const openTies = openTieCount(drawTables);

  // A discipline built with the stage-config wizard has more than one
  // stage_sequence (a pool stage + one or more knockout branches) - each stage is
  // its own independent bracket/pool-set and must be rendered separately, or two
  // branches' identically-labelled "Final" rows would visually merge into one
  // broken bracket. Every existing single-stage discipline collapses to exactly
  // one group here (stage_sequence defaults to 1), so this is a no-op for them.
  const byStage = new Map<number, any[]>();
  for (const f of fixtures) {
    const seq = f.stage_sequence ?? 1;
    (byStage.get(seq) ?? byStage.set(seq, []).get(seq)!).push(f);
  }
  const stageGroups: [number, any[]][] = [...byStage.entries()].sort((a, b) => a[0] - b[0]);
  const multiStage = stageGroups.length > 1;
  // Same substring test the backend's generator dispatch and the Setup → Sports
  // "Configure stages" button both use - see isPoolShapedFormat's own doc comment.
  const poolShaped = isPoolShapedFormat(formatLabel);
  // A two-stage draw whose group/league exists but whose knockout hasn't been built yet
  // (e.g. straight after the Excel import, which builds only the group/league stage).
  const knockoutPending = poolShaped && fixtures.length > 0 && !multiStage;
  const branchLabels = resolveBranchLabels(td.format_config);
  const stageLabel = (seq: number, groupHasBracket: boolean) =>
    branchLabels.get(seq) ?? (seq === 1 ? (groupHasBracket ? 'Bracket' : 'Pools') : `Stage ${seq}`);

  // Scoring straight from the bracket tree, without opening a dialog first.
  // Scoring straight from the bracket tree, without opening a dialog first.
  // Opens while archived too - the scoring page is read-only then.
  const goScore = (f: { id: string }) =>
    drawNavigate(`/score/${f.id}`, { state: { from: `/championships/${drawEventId}/schedule` } });

  // A rebuild over an existing (unplayed) draw discards its scheduling, grounds and
  // official assignments, so the server refuses it outright unless told explicitly
  // (generateDrawSchema.replace) - that's the confirmation this dialog performs.
  // Leagues are exempt: "Add new teams" only adds fixtures, it never rebuilds - unless
  // the existing draw doesn't actually match (leagueDrawMismatched), in which case
  // this IS a rebuild wearing the league button, and needs the same warning.
  const runGenerate = async () => {
    if ((!isLeague || leagueDrawMismatched) && fixtures.length > 0) {
      const ok = await confirmDialog({
        title: 'Regenerate draw',
        confirmLabel: 'Regenerate',
        message: leagueDrawMismatched
          ? 'This draw still has its old Knockout/pool fixtures from before the format changed - regenerating replaces them with a real league draw. Continue?'
          : 'This draw already has fixtures. Regenerating replaces them (and their times, grounds and officials) - continue?',
      });
      if (!ok) return;
    }
    // The response is the draw's full fixture list post-generate, whether anything
    // was added or not - the incremental league path returns just as successfully
    // when there was nobody new to add. Comparing its length to what was on screen
    // a moment ago (captured by this closure) is what actually tells the two apart;
    // the server has no separate "created: 0" flag to read instead.
    const before = fixtures.length;
    generate.mutate(true, {
      onSuccess: (rows: any[]) => {
        if (isLeague && !leagueDrawMismatched && before) {
          toast.success(rows.length > before ? 'New teams added' : 'No new teams to add - everyone already has fixtures');
        } else {
          toast.success('Draw generated');
        }
      },
      onError: (e: any) => toast.error(e.message),
    });
  };

  const groundLabel = (id: string | null) => { const g = grounds.find((x) => x.id === id); return g ? `${g.venues?.name ? g.venues.name + ' · ' : ''}${g.name}` : null; };
  const officialName = (id: string | null) => officials.find((o) => o.id === id)?.name ?? null;

  return (
    <Card className="min-w-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* A floor on the title block: narrow cards wrap the actions below rather than crushing it. */}
        <div className="flex min-w-[min(100%,16rem)] flex-1 items-center gap-3">
          {playable > 0 && phases.done < playable && <ProgressRing done={phases.done} live={phases.live} total={playable} />}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-bold text-slate-900 dark:text-slate-100">{td.disciplines?.name ?? sportName}</span>
              {formatLabel && <Badge tone="violet">{formatLabel}</Badge>}
              {playable > 0 && phases.done === playable && <AllPlayedPill />}
              {phases.live > 0 && <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">{phases.live} live</span>}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {titleCase(td.entry_type)} draw · {matchCount} match{matchCount === 1 ? '' : 'es'}{playable > 0 && ` · ${phases.done} played`}
            </div>
          </div>
        </div>
        {/* Wraps: five controls do not fit one line on a narrow phone (Regenerate ran off
            the card). Under 427px every button is also tightened so they fit one line. */}
        <div className="flex flex-wrap items-center gap-2 max-[427px]:gap-1.5">
          {fixtures.length > 0 && !isRanking && !teamPick && !phaseFilter && (
            <ViewTabs size="sm" value={view} onChange={setView}
              options={[{ value: 'list', label: 'List', icon: LayoutList }, { value: 'visual', label: visualLabel, icon: hasBracket ? Network : Grid3x3 }]} />
          )}
          {/* Editing the format AFTER generation. It was only reachable from the
              Generate button, so once a draw existed its scoring rules were frozen
              with no way back - and the per-round overrides (QF short, Final full)
              could never be changed at all. Every scored sport now, cricket
              included - it has a format shelf of its own. */}
          {canManage && isScoredSport(sportName) && (
            <PillButton icon={SlidersHorizontal} disabled={archived} title={archivedTitle ?? 'Scoring rules for this category'} onClick={() => setEditingFormat(true)}>Format</PillButton>
          )}
          {canManage && (
            <PillButton icon={manualOk ? Plus : undefined} disabled={archived || !manualOk}
              title={!manualOk ? 'Manual schedule changes are not on this event’s plan - generate the schedule instead' : archivedTitle ?? 'Add a match by hand'}
              onClick={() => setCreating(true)}>
              {!manualOk && <LockMark capability="manual_schedule" />}Add fixture
            </PillButton>
          )}
          {canManage && (
            poolShaped ? (
              // Pools feeding a bracket can only ever come from the stage-config
              // wizard (generate-all) - the plain single-stage route below can never
              // produce both, so it is not offered at all for this shape of format.
              <PillButton icon={knockoutPending ? Trophy : Layers} tone={knockoutPending || !fixtures.length ? 'primary' : 'default'} disabled={hasPlayed || archived}
                title={archivedTitle ?? (hasPlayed
                  ? 'This draw has played matches - reconfiguring would erase those results.'
                  : knockoutPending
                    ? 'The group/league stage is built. Set up the knockout and choose how many advance.'
                    : undefined)}
                onClick={() => setConfiguringStages(true)}>
                {knockoutPending ? 'Set up knockout' : fixtures.length ? 'Reconfigure stages' : 'Configure stages'}
              </PillButton>
            ) : (
              <PillButton icon={!fixtures.length ? Sparkles : isLeague && !leagueDrawMismatched ? UserPlus : RefreshCw} tone={fixtures.length ? 'default' : 'primary'}
                disabled={archived || generate.isPending || (hasPlayed && (!isLeague || leagueDrawMismatched))}
                title={archivedTitle ?? (isLeague && !leagueDrawMismatched && fixtures.length
                  ? 'Keeps existing matches and adds fixtures for newly-registered teams.'
                  : leagueDrawMismatched
                    ? "This draw still has its old fixtures from before the format changed - regenerate to build this discipline's actual league draw."
                    : hasPlayed ? 'This draw has played matches - regenerating would erase those results.' : undefined)}
                onClick={() => {
                  if (isScoredSport(sportName)) { setPicking(true); return; }
                  runGenerate();
                }}>
                {generate.isPending ? 'Generating…' : fixtures.length ? (isLeague && !leagueDrawMismatched ? 'Add new teams' : 'Regenerate') : 'Generate draw'}
              </PillButton>
            )
          )}
        </div>
      </div>
      <div className="mt-3">
        {canManage && !archived && !isLoading && !phaseFilter && !(fixtures.length > 0 && phases.done === playable && playable > 0) && (
          <DrawSteps hasFixtures={fixtures.length > 0} unscheduled={phases.unscheduled} live={phases.live}
            done={phases.done} total={playable} onTimeline={onTimeline} />
        )}
        {canManage && knockoutPending && !hasPlayed && !archived && (
          <DrawNotice tone="brand" icon={Network} title="Knockout next"
            text={`The ${isLeague ? 'league' : 'group'} stage is set up. Add the knockout and choose how many teams advance.`}
            action="Set up knockout" onAction={() => setConfiguringStages(true)} />
        )}
        {openTies > 0 && (
          // The group tables live on Results, under this discipline's Point tally tab.
          <DrawNotice tone="amber" icon={Scale} title={openTies === 1 ? 'A tie to settle' : `${openTies} ties to settle`}
            text="The tie-breakers can't split these teams. Pick their order before the next stage or the placings can be settled."
            action="View point tally" onAction={() => drawNavigate(`/championships/${drawEventId}/results?tally=${td.id}`)} />
        )}
        {isLoading ? <div className="space-y-2"><MatchCardSkeleton /><MatchCardSkeleton /></div> : fixtures.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-slate-300 px-4 py-5 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            <span className="text-2xl" aria-hidden>🏟️</span>
            <span>{isRanking
              ? 'No event yet. Generate it to create the ranking event.'
              : canManage ? 'No matches yet. Use the button above to generate the draw from the registered teams.' : 'The draw for this category has not been made yet.'}</span>
          </div>
        ) : isRanking ? (
          // Ranking event: one team-less fixture per draw - show the event (discipline)
          // name and its schedule/status rather than a head-to-head matchup.
          <div className="@container space-y-2">
            {listFixtures.map((f) => (
              <MatchCard key={f.id} f={f} sportName={sportName} eventTitle={td.disciplines?.name ?? sportName}
                ground={groundLabel(f.venue_ground_id)} official={officialName(f.official_id)} canManage={canManage}
                actions={canManage && (
                  <>
                    <ScoreButton fixture={f} sportName={sportName} iconOnPhone />
                    <Button size="sm" variant="ghost" className={PHONE_ICON_BUTTON} disabled={archived} onClick={() => setEditing(f)} aria-label="Edit fixture" title={archivedTitle ?? 'Edit fixture'}><Pencil size={13} /></Button>
                  </>
                )} />
            ))}
          </div>
        ) : showVisual ? (
          <div className="space-y-6">
            {stageGroups.map(([seq, group]) => {
              const groupHasBracket = group.some((f) => f.bracket_position != null);
              const content = groupHasBracket
                ? <Bracket fixtures={group} sportName={sportName} teamName={teamName} teamShort={teamShort} teamOrg={teamOrg}
                    onSelect={canManage && !archived ? setEditing : () => {}}
                    onScore={canManage ? (f: any) => goScore(f) : undefined} />
                : <RoundRobinGrid fixtures={group} teamName={teamName} teamOrg={teamOrg} teamShort={teamShort} onSelect={canManage && !archived ? setEditing : () => {}} />;
              if (!multiStage) return <div key={seq}>{content}</div>;
              // Every stage numbers its OWN pools fresh (Pool A, B, C...), so a later
              // stage's "Pool B" is a completely different pool from an earlier
              // stage's "Pool B" - a small caption is too easy to scroll past and read
              // as one continuous, oddly-restarting pool. A bordered box with a named
              // badge makes the stage boundary impossible to miss.
              return (
                <div key={seq} className="rounded-xl border-2 border-slate-200 p-4 dark:border-slate-800">
                  <div className="mb-3 flex items-center gap-2">
                    <Badge tone="violet">{stageLabel(seq, groupHasBracket)}</Badge>
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Stage {seq}</span>
                  </div>
                  {content}
                </div>
              );
            })}
          </div>
        ) : (
          // Sized by the CARD (sidebar and display scaling change it), not the screen.
          <div className="@container space-y-2">
            {listFixtures.map((f) => {
              // One side of the match: a team, or an empty slot saying what fills it
              // (or why it is blocked).
              const side = (s: 'home' | 'away'): CardSide => {
                const teamId = s === 'home' ? f.home_team_id : f.away_team_id;
                const slot = s === 'home' ? f.home_slot_label : f.away_slot_label;
                const blocked = !teamId && isTieBlockedFor(slot, f.live_state?.tie_blocked);
                const why = blocked ? describeTieBlocked(f.live_state?.tie_blocked) ?? undefined : undefined;
                return {
                  full: teamId ? teamName(teamId) : null,
                  short: teamId ? teamShort?.(teamId) : null,
                  slotLabel: blocked ? `⚠ ${why ?? ''}` : (slotText(slot, f.stage_sequence) ?? TBD_LABEL),
                  org: teamOrg(teamId),
                  blocked,
                  title: why,
                  id: teamId,
                  warning: teamId && slotChangedFor(f.live_state, s) ? SLOT_CHANGED_NOTE : null,
                };
              };
              return (
                <MatchCard key={f.id} f={f} sportName={sportName} home={side('home')} away={side('away')}
                  ground={groundLabel(f.venue_ground_id)} official={officialName(f.official_id)} canManage={canManage}
                  actions={canManage && (
                    <>
                      <ScoreButton fixture={f} sportName={sportName} iconOnPhone />
                      <Button size="sm" variant="ghost" className={PHONE_ICON_BUTTON} disabled={archived} onClick={() => setEditing(f)} aria-label="Edit fixture" title={archivedTitle ?? 'Edit fixture'}><Pencil size={13} /></Button>
                    </>
                  )} />
              );
            })}
            {listFixtures.length === 0 && (
              <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">No matches in this category match the filter.</p>
            )}
          </div>
        )}
      </div>
      {editing && <FixtureModal fixture={editing} tdId={td.id} drawConfig={td.format_config} drawPath={fixturesPath} sportName={sportName} grounds={grounds} venues={venues} officials={officials} teamName={teamName} onClose={() => setEditing(null)} />}
      {creating && <FixtureModal fixture={null} tdId={td.id} drawConfig={td.format_config} drawPath={fixturesPath} sportName={sportName} grounds={grounds} venues={venues} officials={officials} teamName={teamName} onClose={() => setCreating(false)} />}
      {editingFormat && (
        <FormatPicker
          mode="edit"
          tournamentDisciplineId={td.id}
          isKnockout={hasBracket || !isLeague}
          playedCount={fixtures.filter((f: any) => ['completed', 'walkover'].includes(f.status) || f.home_score != null).length}
          fixtureCount={fixtures.length || undefined}
          onClose={() => setEditingFormat(false)}
          onGenerate={() => setEditingFormat(false)}
        />
      )}
      {picking && (
        <FormatPicker
          tournamentDisciplineId={td.id}
          isKnockout={hasBracket || !isLeague}
          fixtureCount={fixtures.length || undefined}
          generateLabel={fixtures.length ? 'Regenerate draw' : 'Generate draw'}
          onClose={() => setPicking(false)}
          onGenerate={() => { setPicking(false); runGenerate(); }}
        />
      )}
      {configuringStages && (
        <Modal
          title="Configure stages"
          onClose={() => setConfiguringStages(false)}
          wide
          // Same navy banner as the Setup > Sports entry point (SportsTab.tsx).
          banner={(
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-300">Configure stages</div>
              <div className="mt-1 truncate text-lg font-bold text-white">{td.disciplines?.name ?? sportName}</div>
            </div>
          )}
        >
          <StageConfigWizard
            tournamentDisciplineId={td.id}
            onGenerated={() => {
              setConfiguringStages(false);
              // The wizard invalidates its OWN per-discipline query key; this page
              // reads the championship-wide fixtures list instead, so it needs its
              // own refresh or the newly-built stages wouldn't show up here without
              // a manual reload.
              qc.invalidateQueries({ queryKey: [fixturesPath] });
            }}
          />
        </Modal>
      )}
    </Card>
  );
}

/** A notice on a draw: what needs doing, why, and one pill to go do it. */
function DrawNotice({ tone, icon: Icon, title, text, action, onAction }: {
  tone: 'amber' | 'brand'; icon: typeof Scale; title: string; text: string; action: string; onAction: () => void;
}) {
  const amber = tone === 'amber';
  return (
    <div role="status" className={cn('mb-3 flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 sm:flex-nowrap sm:px-4',
      amber ? 'border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10' : 'border-brand-200 bg-brand-50/60 dark:border-brand-500/30 dark:bg-brand-500/10')}>
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full',
        amber ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300')} aria-hidden>
        <Icon size={17} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn('text-sm font-black', amber ? 'text-amber-900 dark:text-amber-100' : 'text-brand-900 dark:text-brand-100')}>{title}</div>
        <div className={cn('text-xs leading-snug', amber ? 'text-amber-800/90 dark:text-amber-200/90' : 'text-brand-800/90 dark:text-brand-200/90')}>{text}</div>
      </div>
      <button type="button" onClick={onAction}
        className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-white px-3.5 py-1.5 text-[13px] font-semibold shadow-sm transition max-sm:ml-12 dark:bg-slate-900',
          amber ? 'border-amber-300 text-amber-800 hover:border-amber-400 hover:bg-amber-50 dark:border-amber-500/40 dark:text-amber-200' : 'border-brand-300 text-brand-700 hover:bg-brand-50 dark:border-brand-500/40 dark:text-brand-200')}>
        {action}<ArrowRight size={14} aria-hidden />
      </button>
    </div>
  );
}

function SportBlock({ ts, draws: allSportDraws, allFixtures, fixturesLoading, teamsLoading, fixturesPath, teamsPath, sportName, sportIcon, formatName, teamName, teamShort, teamOrg, grounds, venues, officials, canManage, teamPick = null, phaseFilter = '', onTimeline }:
  { ts: any; draws: any[]; allFixtures: any[]; fixturesLoading: boolean; teamsLoading: boolean; fixturesPath: string; teamsPath: string; sportName: string; sportIcon?: string | null; formatName: (id: string | null | undefined) => string | null; teamName: (id: string | null) => string; teamShort?: (id: string | null) => string | null; teamOrg: (id: string | null) => string; grounds: Ground[]; venues: Venue[]; officials: Official[]; canManage: boolean; teamPick?: TeamPick; phaseFilter?: PhaseFilter; onTimeline: () => void }) {
  // With a team or phase picked, only the draws that have such a match. Ordered
  // Men > Women > Mixed > the rest, so every sport opens on the same category.
  const draws = sortDraws(allSportDraws).filter((td) => (!teamPick && !phaseFilter) || allFixtures.some((f) =>
    f.tournament_discipline_id === td.id && realMatch(f)
    && involves(f, teamPick) && (!phaseFilter || matchPhase(f) === phaseFilter)));
  // Several categories (Men's / Women's / Mixed) share ONE card, switched by tabs.
  const [pickedDraw, setPickedDraw] = useState('');
  if (draws.length === 0) return null;
  const shown = draws.find((d) => d.id === pickedDraw) ?? draws[0];
  const liveIn = (drawId: string) => allFixtures.filter((f) => f.tournament_discipline_id === drawId && f.status === 'live').length;
  const sportFixtures = allFixtures.filter((f) => allSportDraws.some((td) => td.id === f.tournament_discipline_id));
  const c = countPhases(sportFixtures);
  const total = c.live + c.upcoming + c.unscheduled + c.done;
  // Effective format: the draw's own format wins, else the sport's (matches the
  // generate route's fallback).
  return (
    <section id={`sport-${ts.sport_id}`} className="scroll-mt-24">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand-50 to-brand-100 text-2xl shadow-sm ring-1 ring-brand-200/60 dark:from-brand-500/15 dark:to-brand-500/5 dark:ring-brand-500/20" aria-hidden>
          {sportIcon || '🏅'}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">{sportName}</h3>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{allSportDraws.length} categor{allSportDraws.length === 1 ? 'y' : 'ies'}</span>
            <span aria-hidden>·</span>
            <span>{total} match{total === 1 ? '' : 'es'}</span>
            {c.live > 0 && <><span aria-hidden>·</span><span className="font-bold text-rose-600 dark:text-rose-300">{c.live} live</span></>}
            {total > 0 && <><span aria-hidden>·</span><span>{Math.round((c.done / total) * 100)}% done</span></>}
          </div>
        </div>
      </div>
      {draws.length > 1 && (
        <div className="-mx-1 mb-3 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
          <ViewTabs value={shown.id} onChange={setPickedDraw}
            options={draws.map((d) => {
              const live = liveIn(d.id);
              return {
                value: d.id, label: d.disciplines?.name ?? sportName,
                badge: live > 0 ? <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] font-black text-white">{live}</span> : undefined,
              };
            })} />
        </div>
      )}
      <div className="grid grid-cols-1 gap-3">
        {[shown].map((td) => (
          <DrawCard
            key={td.id}
            td={td}
            fixtures={allFixtures.filter((f) => f.tournament_discipline_id === td.id)}
            fixturesLoading={fixturesLoading}
            teamsLoading={teamsLoading}
            fixturesPath={fixturesPath}
            teamsPath={teamsPath}
            sportName={sportName}
            formatLabel={formatName(td.format_id) ?? formatName(ts.format_id)}
            teamName={teamName}
            teamShort={teamShort}
            teamOrg={teamOrg}
            grounds={grounds}
            venues={venues}
            officials={officials}
            canManage={canManage}
            teamPick={teamPick}
            phaseFilter={phaseFilter}
            onTimeline={onTimeline}
          />
        ))}
      </div>
    </section>
  );
}

const sortDraws = (list: any[]) => sortByCategory(list, (d) => d.disciplines?.name ?? '');

// Local day keys (YYYY-MM-DD) across the championship's date range.
function buildDays(startISO?: string, endISO?: string): string[] {
  if (!startISO || !endISO) return [];
  const p = (s: string) => s.slice(0, 10).split('-').map(Number);
  const [sy, sm, sd] = p(startISO); const [ey, em, ed] = p(endISO);
  const cur = new Date(sy, sm - 1, sd); const end = new Date(ey, em - 1, ed);
  const out: string[] = [];
  while (cur <= end && out.length < 60) {
    out.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`);
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

export function SchedulePage() {
  const { eventId, organises, canManageSport, championship } = useEvent();
  const navigate = useNavigate();
  const [topView, setTopView] = useState<'manage' | 'timeline'>('manage');
  // Timeline status filter, driven by clicking the colour legend (empty = show all).
  const [timelineStatus, setTimelineStatus] = useState('');
  // One championship-wide fixtures request feeds the timeline AND every manage-view
  // DrawCard (sliced per draw), instead of a fixtures request per draw.
  const fixturesPath = `/championships/${eventId}/fixtures`;
  const { data: rawFixtures = [], isLoading: fixturesLoading } = useApi<any[]>(fixturesPath, true, { refetchInterval: refreshWhileLive });
  // All draws for the championship in one request - feeds the timeline rows and each
  // manage-view SportBlock (replaces one disciplines query per sport).
  const { data: allDraws = [] } = useApi<any[]>(`/championships/${eventId}/draws`);
  // A sport organiser sees every sport here but schedules only their own: each draw
  // (a timeline row) is judged on its sport.
  const sportOfDraw = useMemo(() => new Map(allDraws.map((d) => [d.id, d.tournament_sports?.sport_id as string | undefined])), [allDraws]);
  const canManageDraw = (drawId: string) => canManageSport(sportOfDraw.get(drawId));
  const place = useApiMutation(
    ({ fixtureId, whenIso, durationMinutes }: { fixtureId: string; whenIso: string; durationMinutes: number }) =>
      api('PATCH', `/fixtures/${fixtureId}`, { scheduled_at: whenIso, duration_minutes: durationMinutes }),
    [`/championships/${eventId}/fixtures`],
  );
  // Send a placed match back to the unscheduled pool (clears its slot on the timeline).
  const unschedule = useApiMutation(
    (fixtureId: string) => api('PATCH', `/fixtures/${fixtureId}`, { scheduled_at: null }),
    [`/championships/${eventId}/fixtures`],
  );
  const { data: tournaments = [], isLoading: tournamentsLoading } = useApi<any[]>(`/tournaments?championship_id=${eventId}`);
  // Tournament lives in the shared header filter (single-select). '' before the
  // default kicks in, so fall back to the first tournament for data fetching.
  const { tournamentId } = useFilterBar();
  const active = tournamentId || tournaments[0]?.id || '';
  const { data: tsports = [], isLoading: tsportsLoading } = useApi<any[]>(active ? `/tournament-sports?tournament_id=${active}` : null);
  const { data: sports = [] } = useApi<any[]>('/sports');
  const teamsPath = `/teams?championship_id=${eventId}`;
  // isFetching, not isLoading: a generate/regenerate invalidates this alongside the
  // fixtures it just created, and isLoading only covers the FIRST fetch - a
  // background refetch after that leaves isLoading false while the cached team
  // list is still the pre-generate one. isFetching stays true for both, which is
  // what actually keeps a freshly generated draw from painting real fixtures
  // against a team list that hasn't caught up yet (EOS-131's "blank league table").
  const { data: teams = [], isFetching: teamsLoading } = useApi<any[]>(teamsPath);
  // Ranking events (swimming, powerlifting) have no home/away: who is in one comes from
  // the squads entered in its draw. Knockout TBD slots stay team-less, as they should.
  const allFixtures = useMemo(() => {
    const rankingDraws = new Set(allDraws.filter((d: any) => isRankingSport(d.tournament_sports?.sports?.name)).map((d: any) => d.id));
    if (!rankingDraws.size) return rawFixtures;
    const entrants = new Map<string, string[]>();
    for (const tm of teams) {
      for (const e of tm.team_entries ?? []) {
        if (!rankingDraws.has(e.tournament_discipline_id)) continue;
        entrants.set(e.tournament_discipline_id, [...(entrants.get(e.tournament_discipline_id) ?? []), tm.id]);
      }
    }
    return rawFixtures.map((fx: any) => (rankingDraws.has(fx.tournament_discipline_id) && !fx.home_team_id && !fx.away_team_id
      ? { ...fx, entrant_team_ids: entrants.get(fx.tournament_discipline_id) ?? [] } : fx));
  }, [rawFixtures, allDraws, teams]);
  const { data: grounds = [] } = useApi<Ground[]>(`/championships/${eventId}/grounds`);
  // Venues come from the venues list directly (not derived from grounds) so a venue
  // with no courts yet still appears in the fixture's venue picker.
  const { data: venues = [] } = useApi<Venue[]>(`/venues?championship_id=${eventId}`);
  // Only officials assigned to this championship (the Organising team → Officials list),
  // not every user. `official_id` on a fixture stores the official's user id.
  const { data: officialRows = [] } = useApi<{ user: { id: string; name: string } }[]>(`/championships/${eventId}/officials`);
  const officials: Official[] = officialRows.map((o) => ({ id: o.user.id, name: o.user.name }));
  const { data: formats = [] } = useApi<any[]>('/tournament-formats');

  const sportName = (id: string) => sports.find((s) => s.id === id)?.name ?? 'Sport';
  const teamName = (id: string | null) => (id ? teams.find((t) => t.id === id)?.name ?? TBD_LABEL : TBD_LABEL);
  // The squad's abbreviation, for a phone row where the full name will not fit.
  const teamShort = (id: string | null): string | null => (id ? teams.find((t) => t.id === id)?.short_name ?? null : null);
  // Organization sub-heading for a team (short name preferred), '' when unaffiliated -
  // shown under the team name on the bracket / grid / list so same-named draws read apart.
  const teamOrg = (id: string | null) => {
    const o = id ? teams.find((t) => t.id === id)?.organizations : null;
    return o?.short_name || o?.name || '';
  };
  const formatName = (id: string | null | undefined) => (id ? formats.find((f) => f.id === id)?.name ?? null : null);

  // Discipline rows + day tabs for the timeline scheduler.
  const timelineRows = allDraws.map((d: any) => ({
    id: d.id,
    sport: d.tournament_sports?.sports?.name ?? 'Sport',
    discipline: d.disciplines?.name ?? d.tournament_sports?.sports?.name ?? 'Discipline',
    format: formatName(d.format_id) ?? formatName(d.tournament_sports?.format_id),
    entry_type: d.entry_type,
  }));
  const days = buildDays(championship.start_date, championship.end_date);
  // The timeline computes the exact start (day + chosen time) and duration; we just
  // persist them onto the fixture.
  const placeMatch = (fixtureId: string, startISO: string, durationMinutes: number) => {
    place.mutate({ fixtureId, whenIso: startISO, durationMinutes }, { onSuccess: () => toast.success('Match scheduled'), onError: (e: any) => toast.error(e.message) });
  };
  const unscheduleMatch = (fixtureId: string) => {
    unschedule.mutate(fixtureId, { onSuccess: () => toast.success('Match unscheduled'), onError: (e: any) => toast.error(e.message) });
  };

  // Tournament + Sport both live in the shared header filter (championship = route
  // here, so no championship dropdown). Tournament is single-select - the manage view
  // always shows one tournament's draws - so it's registered as required (no "All").
  const tournamentOptions = tournaments.map((t: any) => ({ id: t.id, name: t.name }));
  // Only when there's a choice - a lone tournament's dropdown looked like a dead event
  // switcher. Hidden, the page falls back to that tournament (`active` above).
  // Sport is the page's own multi-select chips now (the header holds one sport only).
  usePageFilters({
    tournaments: topView === 'manage' && tournamentOptions.length > 1 ? tournamentOptions : undefined,
    tournamentRequired: true,
  });
  const [sportParam, setSportParam] = useUrlState<string>('sport', '');
  const pickedSports = useMemo(() => (sportParam ? sportParam.split(',') : []), [sportParam]);
  const visibleTsports = pickedSports.length ? tsports.filter((ts) => pickedSports.includes(ts.sport_id)) : tsports;

  // Team filter: only teams that actually play a match here, A–Z. In the URL so
  // opening a match and pressing Back keeps it.
  const [teamFilter, setTeamFilter] = useUrlState<string>('team', '');
  const teamOptions = useMemo(() => {
    const inPlay = new Set(allFixtures.flatMap((f: any) => [f.home_team_id, f.away_team_id, ...(f.entrant_team_ids ?? [])]).filter(Boolean));
    return sortTeamsForPicker(teams.filter((t) => inPlay.has(t.id)));
  }, [allFixtures, teams]);

  // Institute chips: every squad an institute (or, in an intra event, a batch) fields,
  // so one tap shows all its matches across sports. In the URL like the team.
  const [sideFilter, setSideFilter] = useUrlState<string>('side', '');
  const sides = useMemo(() => {
    const map = new Map<string, TeamSide>();
    for (const t of teamOptions) {
      const key = t.org_unit_id ? `u:${t.org_unit_id}` : t.organization_id ? `o:${t.organization_id}` : `t:${t.id}`;
      const label = t.org_units?.code || t.org_units?.name || t.organizations?.short_name || t.organizations?.name || t.short_name || t.name;
      const full = t.org_units?.name || t.organizations?.name || t.name;
      const s = map.get(key) ?? { key, label, full, logo: t.org_unit_id ? null : t.organizations?.logo_url ?? null, ids: new Set<string>(), matches: 0, live: 0 };
      s.ids.add(t.id);
      map.set(key, s);
    }
    for (const f of allFixtures) {
      if (!realMatch(f)) continue;
      for (const s of map.values()) {
        if (involves(f, s.ids)) { s.matches += 1; if (f.status === 'live') s.live += 1; }
      }
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }));
  }, [teamOptions, allFixtures]);
  // A picked squad narrows further than a picked institute.
  const teamPick: TeamPick = useMemo(() => (teamFilter ? new Set([teamFilter])
    : sideFilter ? sides.find((s) => s.key === sideFilter)?.ids ?? null : null), [teamFilter, sideFilter, sides]);
  const pickedSide = sides.find((s) => s.key === sideFilter);
  const teamHasMatch = !teamPick || visibleTsports.some((ts) => allDraws.some((d) => d.tournament_sport_id === ts.id
    && allFixtures.some((f: any) => f.tournament_discipline_id === d.id && involves(f, teamPick))));

  // The pulse tiles' filter. In the URL, like the team, so Back from a match keeps it.
  const [phaseRaw, setPhaseFilter] = useUrlState<string>('show', '');
  const phaseFilter = (['live', 'upcoming', 'unscheduled', 'done'].includes(phaseRaw) ? phaseRaw : '') as PhaseFilter;
  const sportIcon = (id: string) => sports.find((s) => s.id === id)?.icon ?? null;
  // Everything the pulse and live strip count: the visible sports, and the picked team.
  const scope = useMemo(() => {
    const drawSport = new Map<string, any>();
    for (const ts of visibleTsports) for (const d of allDraws) if (d.tournament_sport_id === ts.id) drawSport.set(d.id, { ts, d });
    return allFixtures.filter((f: any) => drawSport.has(f.tournament_discipline_id) && realMatch(f) && involves(f, teamPick))
      .map((f: any) => ({ f, ...drawSport.get(f.tournament_discipline_id) }));
  }, [allFixtures, allDraws, visibleTsports, teamPick]);
  const pulseCounts = countPhases(scope.map((s) => s.f));
  const phaseHasMatch = !phaseFilter || pulseCounts[phaseFilter] > 0;
  // Every sport gets a chip (not just the picked one), counted within the team filter.
  const chipSports = tsports.map((ts) => {
    const drawIds = new Set(allDraws.filter((d) => d.tournament_sport_id === ts.id).map((d) => d.id));
    const mine = allFixtures.filter((f: any) => drawIds.has(f.tournament_discipline_id) && realMatch(f) && involves(f, teamPick));
    return { id: ts.sport_id, name: sportName(ts.sport_id), icon: sportIcon(ts.sport_id), live: mine.filter((f: any) => f.status === 'live').length, total: mine.length };
  })
    // With a team picked, a sport it never plays is just noise.
    .filter((c) => !teamPick || c.total > 0 || pickedSports.includes(c.id))
    .sort((a, b) => b.live - a.live || a.name.localeCompare(b.name));

  if (tournamentsLoading) return <PageSkeleton kind="schedule" />;
  if (tournaments.length === 0) {
    return <EmptyState icon={<Flag size={24} />} title="No tournaments" description="Set up a tournament and its sports before generating fixtures." />;
  }

  // The picked institute's squads, with their sport and match counts, for the squad chips.
  const squadChips = pickedSide ? teamOptions.filter((t) => pickedSide.ids.has(t.id)).map((t) => {
    const mine = allFixtures.filter((f: any) => realMatch(f) && involves(f, new Set([t.id])));
    // The institute is already picked, so "IIMB Football Men's" reads "Football Men's".
    const name = t.name.startsWith(pickedSide.label + ' ') ? t.name.slice(pickedSide.label.length + 1) : t.name;
    return { id: t.id, name, icon: t.sports?.icon ?? sportIcon(t.sport_id), live: mine.filter((f: any) => f.status === 'live').length, total: mine.length };
  }).sort((a, b) => a.name.localeCompare(b.name)) : [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <ViewTabs
          value={topView}
          onChange={setTopView}
          options={[{ value: 'manage', label: 'Fixtures', icon: LayoutList }, { value: 'timeline', label: 'Timeline', icon: CalendarRange }]}
        />
      </div>
      {topView === 'manage' && (
        <div className="mb-4">
          <TeamChips sides={sides} value={sideFilter} onChange={(k) => { setSideFilter(k); setTeamFilter(''); }} />
          {/* Squads appear once an institute is picked: two taps to any squad, no dropdown. */}
          {pickedSide && (
            <div className="mt-3">
              <SportChips label="Filter by squad" allLabel={`All ${pickedSide.label} squads`} allIcon="👥" minItems={2}
                sports={squadChips} value={teamFilter ? [teamFilter] : []}
                // One squad at a time: the newly tapped one wins, tapping it again clears.
                onChange={(ids) => setTeamFilter(ids.find((i) => i !== teamFilter) ?? '')} />
            </div>
          )}
        </div>
      )}
      <BackToTop />
      {topView === 'timeline' ? (
        fixturesLoading ? <div className="grid h-40 place-items-center"><Spinner /></div> : (
          <div className="space-y-3">
            <StatusLegend value={timelineStatus} onSelect={setTimelineStatus} />
            <ScheduleTimeline
              rows={timelineRows}
              fixtures={timelineStatus ? allFixtures.filter((f: any) => f.status === timelineStatus) : allFixtures}
              days={days}
              canManage={organises}
              canManageRow={canManageDraw}
              placing={place.isPending || unschedule.isPending}
              onPlace={placeMatch}
              onUnschedule={unscheduleMatch}
            />
          </div>
        )
      ) : tsportsLoading ? (
        <div className="space-y-6"><SportSectionSkeleton /><SportSectionSkeleton cards={2} /></div>
      ) : tsports.length === 0 ? (
        <EmptyState icon={<Flag size={24} />} title="No sports configured" description="Add sports & disciplines in Setup, then come back to generate fixtures."
          action={organises ? <Button onClick={() => navigate(`/championships/${eventId}/setup?tab=sports`)}>Open setup</Button> : undefined} />
      ) : !teamHasMatch ? (
        <EmptyState icon={<Users size={24} />} title="No matches for this team" description="Pick another team, or a different sport."
          action={<Button variant="outline" onClick={() => { setTeamFilter(''); setSideFilter(''); }}>Show all teams</Button>} />
      ) : (
        <div className="space-y-6">
          {/* Not "0 of 0 played" while the fixtures are still on their way. */}
          {fixturesLoading
            ? <BannerSkeleton />
            : <EventPulse title={teamFilter ? `${teamName(teamFilter)} · matches` : pickedSide ? `${pickedSide.full} · matches` : 'Event progress'} counts={pulseCounts} value={phaseFilter} onChange={setPhaseFilter} />}
          <SportChips sports={chipSports} value={pickedSports} onChange={(ids) => setSportParam(ids.join(','))} />
          {!phaseHasMatch ? (
            <EmptyState icon={<Flag size={24} />} title="Nothing here right now" description="No matches are in this state. Pick another tile, or show everything."
              action={<Button variant="outline" onClick={() => setPhaseFilter('')}>Show all matches</Button>} />
          ) : !allDraws.some((d) => visibleTsports.some((ts) => ts.id === d.tournament_sport_id)) ? (
            <EmptyState icon={<Trophy size={24} />} title="No disciplines to schedule yet"
              description="Each sport needs at least one discipline (Men's, Women's, Singles…) before its draw can be made and matches scheduled."
              action={organises ? <Button onClick={() => navigate(`/championships/${eventId}/setup?tab=sports`)}>Add disciplines</Button> : undefined} />
          ) : visibleTsports.map((ts) => <SportBlock key={ts.id} ts={ts} draws={allDraws.filter((d) => d.tournament_sport_id === ts.id)} allFixtures={allFixtures} fixturesLoading={fixturesLoading} teamsLoading={teamsLoading} fixturesPath={fixturesPath} teamsPath={teamsPath} sportName={sportName(ts.sport_id)} sportIcon={sportIcon(ts.sport_id)} formatName={formatName} teamName={teamName} teamShort={teamShort} teamOrg={teamOrg} grounds={grounds} venues={venues} officials={officials} canManage={canManageSport(ts.sport_id)} teamPick={teamPick} phaseFilter={phaseFilter} onTimeline={() => setTopView('timeline')} />)}
        </div>
      )}
    </div>
  );
}
