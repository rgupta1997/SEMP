import {
  KNOCKOUT_ROUND, PLACEMENT_LABEL, MEDAL_LABEL, rankSubEvent, effectiveEventSpec, eventTemplateFor,
  playedContests, seatIn, earlyEndOf, formatPoints, KHO_END_SHORT, KHO_RESULT_WORDS, khoSettlementOf,
  shootoutOf, THIRD_PLACE_ROUND, type EarlyEnd, type PlayedContest, type AchievementKind, type EventSpec,
  type EventState, type FormatTemplate, type LifetimeEntryKind, type MatchOutcome, type Medal,
  type StandingsPlacement,
} from '@semp/shared';
import { disciplineResultType, isCalledDraw, mixesSubEvents, relayCredits, subEventScopeOf, withExtraSubEvents } from '@semp/shared';
import { inPlacingStage, placingStagesOf } from '../fixtures/domain/stage-tree.js';

// What a locked result MEANS - as pure functions, with no database anywhere in
// sight (J4-E2, J4-E4).
//
// This is deliberately separated from the writing of it. The rules encoded here
// are the ones an institution will be asked to defend years later ("why does her
// profile say Semi-finalist?"), and rules you can only exercise by locking a real
// fixture against a real Postgres are rules nobody tests. Everything below takes
// a plain snapshot and returns plain drafts; `records.service.ts` is the only
// part that talks to Prisma.
//
// Two decisions worth knowing before reading:
//
// 1. AN ACHIEVEMENT RECORDS WHAT ITS FIXTURE DECIDED - never a floor.
//    `standings/domain/schemes.ts` awards placement points progressively: win a
//    quarter-final and you immediately bank the "semi-finalist" floor, because
//    points must accrue as the bracket unfolds. That is right for a points table
//    and wrong for a permanent record - it would leave a champion's profile
//    reading "Semi-finalist, Runner-up AND Winner" for one campaign. So here,
//    each fixture writes only the outcome it settled: the final decides gold and
//    silver, and every other knockout round records the player it ELIMINATED.
//
// 2. THE TIMELINE IS ONE ENTRY PER PERSON PER CONTEST THEY PLAYED - per fixture, or
//    per rubber in a team tie (see `playedContests`). Medals, placements and awards ride
//    on the first entry as chips (J4-E2-S1); the queryable copies live in `achievements`.

// ---------------------------------------------------------------------------
// inputs
// ---------------------------------------------------------------------------

/** A participant of a locked fixture, already resolved to a real account. */
export interface DerivableParticipant {
  user_id: string;
  /** Set for team matches; null for an individual competitor in a ranking event. */
  team_id: string | null;
  /** Who they represented at the time - denormalised onto every record. */
  organization_id: string | null;
  /** The `live_state` competitor row this person matched, for ranking events. */
  competitor_id: string | null;
  name: string;
}

export interface DerivableAward {
  /** A player award. Exactly one of this and recipient_team_id is set. */
  recipient_user_id: string | null;
  /** A team award: every participant of that team in this fixture earns it. */
  recipient_team_id?: string | null;
  /** The free text as recorded - the fallback when nothing was picked. */
  award_name: string;
  /** Catalogue code, when the official chose from the catalogue (J4-E4-S2). */
  award_type_code: string | null;
  award_type_label: string | null;
}

/** Everything about a fixture the derivation needs, flattened at the call site. */
export interface DerivableFixture {
  id: string;
  round: string | null;
  /** Which stage of a multi-stage draw; a Plate stage awards no medals. */
  stage_sequence?: number | null;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_team_name: string | null;
  away_team_name: string | null;
  home_score: number | null;
  away_score: number | null;
  winner_team_id: string | null;
  occurred_on: Date;
  lock_version: number;
  championship_id: string | null;
  championship_name: string | null;
  sport_id: string | null;
  sport_name: string | null;
  /** null for "Whole sport" - a named discipline ("66kg") already fixes its category. */
  discipline_id: string | null;
  discipline_name: string | null;
  /** individual | doubles | team - decides singles vs doubles for a racquet match. */
  discipline_entry_type?: string | null;
  /** disciplines.result_type - how a named discipline ranks when its name matches no template race. */
  discipline_result_type?: string | null;
  /** `tournament_disciplines.format_config` - carries the EventSpec for a ranking event. */
  format_config: unknown;
  /** `fixtures.live_state` - carries ranking-event competitors and their marks. */
  live_state: unknown;
}

export interface DeriveInput {
  fixture: DerivableFixture;
  participants: DerivableParticipant[];
  awards: DerivableAward[];
}

// ---------------------------------------------------------------------------
// outputs
// ---------------------------------------------------------------------------

/** A chip shown on the timeline entry, mirroring an achievement row. */
export interface RecordChip {
  kind: AchievementKind;
  title: string;
  medal?: Medal;
  placement?: StandingsPlacement;
}

export interface AchievementDraft {
  user_id: string | null;
  team_id: string | null;
  organization_id: string | null;
  kind: AchievementKind;
  medal: Medal | null;
  title: string;
  detail: Record<string, unknown>;
}

export interface LifetimeEntryDraft {
  user_id: string;
  organization_id: string | null;
  kind: LifetimeEntryKind;
  title: string;
  detail: Record<string, unknown>;
}

export interface DerivedRecords {
  entries: LifetimeEntryDraft[];
  achievements: AchievementDraft[];
}

// ---------------------------------------------------------------------------
// what a round decides
// ---------------------------------------------------------------------------

type Verdict =
  | { team_id: string; kind: 'medal'; medal: Medal; placement: StandingsPlacement }
  | { team_id: string; kind: 'placement'; placement: StandingsPlacement };

/**
 * The outcome a single knockout fixture SETTLES, for the teams it settled it for.
 *
 * Nothing is emitted for a team that merely advanced - their result is decided by
 * the round they lose in, or by the final. That is the whole difference between
 * this and the standings scheme's progressive floors (see note 1 at the top).
 */
export function verdictsOf(fx: Pick<DerivableFixture, 'round' | 'status' | 'winner_team_id' | 'home_team_id' | 'away_team_id'>): Verdict[] {
  // A bye settles nothing: nobody was beaten, and the team that advanced will be
  // judged by the round they actually play.
  if (fx.status === 'bye' || !fx.winner_team_id) return [];

  const winner = fx.winner_team_id;
  const loser = fx.home_team_id === winner ? fx.away_team_id : fx.home_team_id;
  const round = (fx.round ?? '').trim();

  switch (round) {
    case KNOCKOUT_ROUND.final:
      return [
        { team_id: winner, kind: 'medal', medal: 'gold', placement: 'winner' },
        ...(loser ? [{ team_id: loser, kind: 'medal', medal: 'silver', placement: 'runner_up' } as Verdict] : []),
      ];
    case THIRD_PLACE_ROUND:
      return [
        { team_id: winner, kind: 'medal', medal: 'bronze', placement: 'third_place' },
        ...(loser ? [{ team_id: loser, kind: 'placement', placement: 'fourth_place' } as Verdict] : []),
      ];
    // The eliminated side, and only them. The winner goes on to be judged later.
    case KNOCKOUT_ROUND.semiFinal:
      return loser ? [{ team_id: loser, kind: 'placement', placement: 'semi_finalist' }] : [];
    case KNOCKOUT_ROUND.quarterFinal:
      return loser ? [{ team_id: loser, kind: 'placement', placement: 'quarter_finalist' }] : [];
    // League fixtures and early rounds (R16, R32, …) decide no placement - a
    // league is settled by the standings table, not by any one match.
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// ranking events: medals per competitor
// ---------------------------------------------------------------------------

const MEDAL_BY_RANK: Record<number, Medal> = { 1: 'gold', 2: 'silver', 3: 'bronze' };

// Creating a discipline never writes format_config.scoring, so the sport's
// seeded template is the only spec that has ever actually existed here.
function eventSpecOf(formatConfig: unknown, sportName: string | null): EventSpec | null {
  const scoring = (formatConfig as { scoring?: FormatTemplate } | null)?.scoring;
  return scoring?.event ?? eventTemplateFor(sportName)?.event ?? null;
}

function eventStateOf(liveState: unknown): EventState | null {
  const ls = liveState as { event?: { participants?: unknown; relayMembers?: unknown; extraEvents?: unknown }; participants?: unknown } | null;
  const participants = ls?.event?.participants ?? ls?.participants;
  // relayMembers: who swam each institute's relay (relayCredits); extraEvents: classes from Setup.
  const relayMembers = ls?.event?.relayMembers;
  const extraEvents = ls?.event?.extraEvents;
  return Array.isArray(participants)
    ? ({
      participants,
      ...(relayMembers && typeof relayMembers === 'object' ? { relayMembers } : {}),
      ...(Array.isArray(extraEvents) ? { extraEvents } : {}),
    } as EventState)
    : null;
}

/**
 * Every competitor's finishing rank per sub-event, via the SAME `rankSubEvent`
 * the console and standings use - so a profile and the medal tally never
 * disagree. Returns competitor-row ids; the caller maps them to accounts.
 */
function eventRanksOf(
  fx: Pick<DerivableFixture, 'format_config' | 'live_state' | 'sport_name' | 'discipline_id' | 'discipline_name' | 'discipline_result_type'>,
): Array<{ competitor_id: string; rank: number; sub_event: string }> {
  // Athletics finals write their places at lock (see athletics/progression.service.ts).
  const athletics = (fx.live_state as { athletics?: { ranks?: unknown } } | null)?.athletics?.ranks;
  if (Array.isArray(athletics)) {
    return athletics.filter((r): r is { competitor_id: string; rank: number; sub_event: string } =>
      typeof r?.competitor_id === 'string' && Number.isInteger(r?.rank) && typeof r?.sub_event === 'string');
  }
  const raw = eventSpecOf(fx.format_config, fx.sport_name);
  const state = eventStateOf(fx.live_state);
  if (!raw || !state || state.participants.length === 0) return [];
  const discipline = {
    id: fx.discipline_id, name: fx.discipline_name, scope: subEventScopeOf(fx.format_config),
    resultType: disciplineResultType(null, fx.discipline_name ?? '', fx.discipline_result_type),
  };
  const named = effectiveEventSpec(raw, discipline);
  const spec = mixesSubEvents(discipline) ? withExtraSubEvents(named, state) : named;
  // 'sumBest' totals marks into a team score - there is no per-athlete placing to
  // award a medal from. `detailedContributions` skips medals for the same reason.
  if (spec.result.aggregate === 'sumBest') return [];

  const out: Array<{ competitor_id: string; rank: number; sub_event: string }> = [];
  for (const se of spec.subEvents) {
    for (const [competitorId, rank] of rankSubEvent(spec, state, se.key)) {
      out.push({ competitor_id: competitorId, rank, sub_event: se.label || se.key });
    }
  }
  // Each swimmer of a relay takes the team's place; the institute's relay row matches nobody.
  for (const c of relayCredits(spec, state)) {
    const se = spec.subEvents.find((x) => x.key === c.subKey);
    out.push({ competitor_id: c.competitorId, rank: c.rank, sub_event: se?.label || c.subKey });
  }
  return out;
}

export function eventMedals(
  fx: Pick<DerivableFixture, 'format_config' | 'live_state' | 'sport_name' | 'discipline_id' | 'discipline_name' | 'discipline_result_type'>,
): Array<{ competitor_id: string; medal: Medal; sub_event: string }> {
  const out: Array<{ competitor_id: string; medal: Medal; sub_event: string }> = [];
  for (const r of eventRanksOf(fx)) {
    const medal = MEDAL_BY_RANK[r.rank];
    if (medal) out.push({ competitor_id: r.competitor_id, medal, sub_event: r.sub_event });
  }
  return out;
}

// "5th" is a result; "37th out of 40" is noise nobody asked for.
const PLACEMENT_CHIP_LIMIT = 8;

/**
 * Everyone in the top {@link PLACEMENT_CHIP_LIMIT} who missed the podium still
 * gets a placement chip - the same idea as a bracket's semi/quarter-finalist,
 * just with no fixed vocabulary for "5th" the way `StandingsPlacement` has.
 */
export function eventPlacements(
  fx: Pick<DerivableFixture, 'format_config' | 'live_state' | 'sport_name' | 'discipline_id' | 'discipline_name' | 'discipline_result_type'>,
): Array<{ competitor_id: string; rank: number; sub_event: string }> {
  // Everyone in an athletics final is a finalist, however many there are (12 in some field events).
  const athleticsFinal = Array.isArray((fx.live_state as { athletics?: { ranks?: unknown } } | null)?.athletics?.ranks);
  return eventRanksOf(fx).filter((r) => !MEDAL_BY_RANK[r.rank] && (athleticsFinal || r.rank <= PLACEMENT_CHIP_LIMIT));
}

/** "1st", "2nd", "3rd", "4th", "11th", "21st", … */
function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

// ---------------------------------------------------------------------------
// the derivation
// ---------------------------------------------------------------------------

const outcomeFor = (fx: DerivableFixture, teamId: string | null): MatchOutcome | null => {
  if (!teamId || !fx.home_team_id || !fx.away_team_id) return null;
  if (fx.winner_team_id) return fx.winner_team_id === teamId ? 'won' : 'lost';
  if (isCalledDraw(fx.live_state)) return 'drew';
  if (fx.home_score != null && fx.away_score != null && fx.home_score === fx.away_score) return 'drew';
  return null;
};

/** "Badminton · Mens Singles" - the context every record needs and no lookup provides later. */
const contextLabel = (fx: DerivableFixture): string =>
  [fx.sport_name, fx.discipline_name].filter(Boolean).join(' · ') || 'Event';

/** Between the match and its result in a timeline title: a plain hyphen, not a dash. */
const TITLE_SEP = ' - ';
const RESULT_SUFFIX = new RegExp(`${TITLE_SEP}(Won|Lost|Drew)$`);

/** The headline on a timeline row: "IIMB vs IIMA - Won", or the event's name. */
function entryTitle(fx: DerivableFixture, teamId: string | null): string {
  const context = contextLabel(fx);
  if (!fx.home_team_name && !fx.away_team_name) return context;

  const mine = teamId && teamId === fx.away_team_id ? fx.away_team_name : fx.home_team_name;
  const theirs = teamId && teamId === fx.away_team_id ? fx.home_team_name : fx.away_team_name;
  const versus = `${mine ?? 'TBD'} vs ${theirs ?? 'TBD'}`;

  if (fx.status === 'walkover') return `${versus}${TITLE_SEP}Walkover`;
  if (fx.status === 'bye') return `${versus}${TITLE_SEP}Bye`;

  // No score in the headline - it doesn't fit every sport (a tie's rubber
  // count, say), and it's already on the fixture for anyone who wants it.
  const outcome = outcomeFor(fx, teamId);
  const verb = outcome === 'won' ? 'Won' : outcome === 'lost' ? 'Lost' : outcome === 'drew' ? 'Drew' : null;
  // Stopped early: "Won (opponent retired)" / "Lost (retired)" - never a match played out.
  const early = earlyEndOf(fx.live_state);
  // Rain is nobody's doing, so both sides read the same.
  const why = early && verb ? ` (${outcome === 'won' && early !== 'weather' ? `opponent ${EARLY_END_WORD[early]}` : EARLY_END_WORD[early]})` : '';
  // Settled by a shoot-out: "Won 4-3 on penalties", my kicks first.
  const pens = verb ? shootoutOf(fx.live_state) : null;
  if (pens) {
    const [a, b] = teamId && teamId === fx.away_team_id ? [pens.away, pens.home] : [pens.home, pens.away];
    return `${versus}${TITLE_SEP}${verb} ${a}-${b} on penalties`;
  }
  // Kho kho: "Won on minimum chase", "Lost by an innings".
  const kho = verb ? khoSettlementOf(fx.live_state) : null;
  if (kho) return `${versus}${TITLE_SEP}${verb} ${KHO_RESULT_WORDS[kho.reason]}`;
  return verb ? `${versus}${TITLE_SEP}${verb}${why}` : versus;
}

const EARLY_END_WORD: Record<EarlyEnd, string> = { retired: 'retired', disqualified: 'disqualified', conceded: 'conceded', weather: 'called off for rain' };

/** "7-7", or "7-7 (4-3 pens)" when a shoot-out settled it. Home first, like the fixture. */
function fixtureScore(fx: DerivableFixture): string | null {
  if (fx.home_score == null || fx.away_score == null) return null;
  const pens = shootoutOf(fx.live_state);
  const base = `${formatPoints(fx.home_score)}-${formatPoints(fx.away_score)}`;
  if (pens) return `${base} (${pens.home}-${pens.away} pens)`;
  const kho = khoSettlementOf(fx.live_state);
  return kho ? `${base} (${KHO_END_SHORT[kho.reason]})` : base;
}

/**
 * Everything a locked fixture writes into the permanent record.
 *
 * Pure and total: same snapshot in, same drafts out, no ordering surprises and
 * nothing that can half-succeed. The caller runs it inside the lock transaction
 * and writes the result; if this throws, the lock rolls back and the scorecard
 * stays exactly as it was.
 */
export function deriveRecords({ fixture: fx, participants, awards }: DeriveInput): DerivedRecords {
  const achievements: AchievementDraft[] = [];
  const chipsByUser = new Map<string, RecordChip[]>();
  const addChip = (userId: string, chip: RecordChip) => {
    const list = chipsByUser.get(userId) ?? [];
    list.push(chip);
    chipsByUser.set(userId, list);
  };

  const context = contextLabel(fx);
  const eventLabel = [fx.championship_name, context].filter(Boolean).join(' - ');

  const byTeam = new Map<string, DerivableParticipant[]>();
  for (const p of participants) {
    if (!p.team_id) continue;
    byTeam.set(p.team_id, [...(byTeam.get(p.team_id) ?? []), p]);
  }
  const orgOfTeam = (teamId: string): string | null =>
    byTeam.get(teamId)?.find((p) => p.organization_id)?.organization_id ?? null;

  const teamName = (teamId: string): string | null =>
    teamId === fx.home_team_id ? fx.home_team_name : teamId === fx.away_team_id ? fx.away_team_name : null;

  // ---- 1 · knockout medals and placements (J4-E4-S1) -----------------------
  // A consolation (Plate) bracket has its own "Final" but decides no medal.
  const decidesPlacings = inPlacingStage(placingStagesOf(fx.format_config), fx.stage_sequence);
  for (const v of decidesPlacings ? verdictsOf(fx) : []) {
    const medal = v.kind === 'medal' ? v.medal : null;
    const title = medal
      ? `${MEDAL_LABEL[medal]} - ${eventLabel}`
      : `${PLACEMENT_LABEL[v.placement]} - ${eventLabel}`;
    const detail = {
      placement: v.placement,
      round: fx.round,
      sport: fx.sport_name,
      discipline: fx.discipline_name,
      championship_name: fx.championship_name,
      team_name: teamName(v.team_id),
    };

    // The squad's own row. Its members each get one too, immediately below: a
    // player who later transfers keeps the medal, because it was written to them
    // and not inferred from a roster that has since moved on.
    achievements.push({
      user_id: null,
      team_id: v.team_id,
      organization_id: orgOfTeam(v.team_id),
      kind: v.kind,
      medal,
      title,
      detail,
    });

    for (const p of byTeam.get(v.team_id) ?? []) {
      achievements.push({
        user_id: p.user_id,
        team_id: null,
        organization_id: p.organization_id,
        kind: v.kind,
        medal,
        title,
        detail: { ...detail, via_team_id: v.team_id },
      });
      addChip(p.user_id, {
        kind: v.kind,
        title: medal ? MEDAL_LABEL[medal] : PLACEMENT_LABEL[v.placement],
        ...(medal ? { medal } : {}),
        placement: v.placement,
      });
    }
  }

  // ---- 2 · ranking events: medals per competitor (J4-E4-S1) ----------------
  const byCompetitor = new Map<string, DerivableParticipant>();
  for (const p of participants) if (p.competitor_id) byCompetitor.set(p.competitor_id, p);

  const individualMedals = eventMedals(fx);
  for (const m of individualMedals) {
    const p = byCompetitor.get(m.competitor_id);
    // A competitor whose phone matched no account earns no achievement - they are
    // already recorded on the fixture as unmatched, which is an organiser's cue to
    // link them rather than a number quietly going missing.
    if (!p) continue;
    const title = `${MEDAL_LABEL[m.medal]} - ${m.sub_event}${fx.championship_name ? `, ${fx.championship_name}` : ''}`;
    achievements.push({
      user_id: p.user_id,
      team_id: null,
      organization_id: p.organization_id,
      kind: 'medal',
      medal: m.medal,
      title,
      detail: {
        sub_event: m.sub_event,
        sport: fx.sport_name,
        discipline: fx.discipline_name,
        championship_name: fx.championship_name,
      },
    });
    addChip(p.user_id, { kind: 'medal', title: `${MEDAL_LABEL[m.medal]} · ${m.sub_event}`, medal: m.medal });
  }

  // Off the podium still finished the event - the same "record what was
  // decided" rule that gives a bracket's beaten semi-finalist a chip.
  for (const pl of eventPlacements(fx)) {
    const p = byCompetitor.get(pl.competitor_id);
    if (!p) continue;
    const label = `${ordinal(pl.rank)} place`;
    // "Finalist" is the honour off the podium; the place says how they finished.
    const title = `Finalist - ${label} - ${pl.sub_event}${fx.championship_name ? `, ${fx.championship_name}` : ''}`;
    achievements.push({
      user_id: p.user_id,
      team_id: null,
      organization_id: p.organization_id,
      kind: 'placement',
      medal: null,
      title,
      detail: {
        placement: label,
        finalist: true,
        rank: pl.rank,
        sub_event: pl.sub_event,
        sport: fx.sport_name,
        discipline: fx.discipline_name,
        championship_name: fx.championship_name,
      },
    });
    addChip(p.user_id, { kind: 'placement', title: `${label} · ${pl.sub_event}` });
  }

  // ---- 2b · the default "Team ranking" console: medals for the org's one
  //       entrant (J4-E4-S1) ------------------------------------------------
  // EventRankingConsole ranks orgs, not individual competitors, so there is no
  // competitor_id to match on - resolveFixtureParticipants already turned each
  // placed org's team_entries roster (always exactly one person, squad_max is
  // pinned to 1 for an individual discipline) into a participant carrying that
  // org's id, so matching on organization_id is enough.
  //
  // MUTUALLY EXCLUSIVE with block 2. The two consoles are meant to be two ways
  // of scoring the SAME fixture, never both at once - but neither console's
  // save clears the other's key from live_state, so a fixture scored through
  // both at different points can carry both `event` and `eventRanking`
  // simultaneously. Without this guard, both blocks would fire and hand out
  // two medals - one per athlete, one per org - for a single result. The
  // per-athlete data wins because it's strictly more specific.
  const rankingRows = individualMedals.length === 0 ? (fx.live_state as any)?.eventRanking?.rows : undefined;
  if (Array.isArray(rankingRows)) {
    const byOrg = new Map<string, DerivableParticipant>();
    for (const p of participants) if (p.organization_id && !byOrg.has(p.organization_id)) byOrg.set(p.organization_id, p);

    for (const row of rankingRows) {
      const place = typeof row?.place === 'number' ? row.place : null;
      if (place == null) continue;
      const orgId = typeof row?.orgId === 'string' ? row.orgId : null;
      const p = orgId ? byOrg.get(orgId) : undefined;
      // The org's entrant never resolved to an account - already recorded as
      // unmatched, nothing here to attach a medal to.
      if (!p) continue;

      const medal = MEDAL_BY_RANK[place];
      if (medal) {
        const title = `${MEDAL_LABEL[medal]} - ${eventLabel}`;
        achievements.push({
          user_id: p.user_id,
          // Person's medal, not a squad's (achievements_subject_check: never both).
          team_id: null,
          organization_id: p.organization_id,
          kind: 'medal',
          medal,
          title,
          detail: {
            placement: place === 1 ? 'winner' : place === 2 ? 'runner_up' : 'third_place',
            sport: fx.sport_name,
            discipline: fx.discipline_name,
            championship_name: fx.championship_name,
          },
        });
        addChip(p.user_id, { kind: 'medal', title: MEDAL_LABEL[medal], medal });
      } else if (place <= PLACEMENT_CHIP_LIMIT) {
        // Off the podium but still worth telling them: same "record what was
        // decided" rule as the per-athlete console's placement chips above.
        const label = `${ordinal(place)} place`;
        achievements.push({
          user_id: p.user_id,
          team_id: null,
          organization_id: p.organization_id,
          kind: 'placement',
          medal: null,
          title: `${label} - ${eventLabel}`,
          detail: {
            placement: label,
            rank: place,
            sport: fx.sport_name,
            discipline: fx.discipline_name,
            championship_name: fx.championship_name,
          },
        });
        addChip(p.user_id, { kind: 'placement', title: label });
      }
    }
  }

  // ---- 3 · awards (J4-E4-S2) ----------------------------------------------
  const participantById = new Map(participants.map((p) => [p.user_id, p]));
  for (const a of awards) {
    // The award's own name is the title: a catalogue label when one was picked,
    // otherwise the free text exactly as typed. `award_type_code` is what a report
    // groups on, so "POTM" typed by hand stays visible without ever being counted
    // as something it was not.
    const label = a.award_type_label ?? a.award_name;
    // A team award is every member's honour - one achievement each. team_id stays
    // null on those rows (the team is in `detail`): a team_id row means "the team's
    // own achievement", and there is one live row per team per title.
    const recipients = a.recipient_team_id
      ? participants.filter((p) => p.team_id === a.recipient_team_id)
      : a.recipient_user_id ? [participantById.get(a.recipient_user_id) ?? { user_id: a.recipient_user_id, organization_id: null }] : [];
    for (const p of recipients) {
      achievements.push({
        user_id: p.user_id,
        team_id: null,
        organization_id: p.organization_id ?? null,
        kind: 'award',
        medal: null,
        title: `${label} - ${eventLabel}`,
        detail: {
          award_type_code: a.award_type_code,
          award_name: a.award_name,
          ...(a.recipient_team_id ? { team_award: true, award_team_id: a.recipient_team_id } : {}),
          sport: fx.sport_name,
          discipline: fx.discipline_name,
          championship_name: fx.championship_name,
        },
      });
      addChip(p.user_id, { kind: 'award', title: label });
    }
  }

  // ---- 4 · the timeline -----------------------------------------------------
  // Where we know who played (named racquet match, tie rubbers): one entry per contest
  // each player played. Otherwise one entry per squad member.
  const played = playedContests({
    liveState: fx.live_state,
    sportName: fx.sport_name,
    entryType: fx.discipline_entry_type ?? null,
    roster: { A: (byTeam.get(fx.home_team_id ?? '') ?? []).map((p) => p.user_id), B: (byTeam.get(fx.away_team_id ?? '') ?? []).map((p) => p.user_id) },
    matchWinner: fx.winner_team_id && fx.winner_team_id === fx.home_team_id ? 'A'
      : fx.winner_team_id && fx.winner_team_id === fx.away_team_id ? 'B' : null,
  });
  if (played.kind === 'contests') {
    return { entries: contestEntries(fx, played.contests, participants, chipsByUser), achievements };
  }

  const entries: LifetimeEntryDraft[] = participants.map((p) => {
    const outcome = outcomeFor(fx, p.team_id);
    const chips = chipsByUser.get(p.user_id) ?? [];
    // A ranking event has no head-to-head outcome to check, so a medal/placement
    // chip also counts as "decided" - otherwise a gold-winning race would file
    // the same as a heat nobody placed in.
    const decided = outcome != null || fx.status === 'walkover' || fx.status === 'bye' || chips.length > 0;
    return {
      user_id: p.user_id,
      organization_id: p.organization_id,
      kind: decided ? 'result' : 'participation',
      title: entryTitle(fx, p.team_id),
      detail: {
        role: p.team_id ? 'player' : 'competitor',
        team_id: p.team_id,
        team_name: p.team_id ? teamName(p.team_id) : null,
        opponent_name: p.team_id
          ? (p.team_id === fx.home_team_id ? fx.away_team_name : fx.home_team_name)
          : null,
        outcome,
        score: fixtureScore(fx),
        round: fx.round,
        sport: fx.sport_name,
        discipline: fx.discipline_name,
        championship_name: fx.championship_name,
        fixture_status: fx.status,
        // The medal/honour chips J4-E2-S1 asks for, denormalised so the timeline
        // renders from one row and does not need a join to `achievements`.
        chips,
      },
    };
  });

  return { entries, achievements };
}

/**
 * Timeline entries from contests: one per player per contest they played. A tie's title
 * names the rubber, which keeps one player's two rubbers apart under the (user, fixture,
 * kind, title) unique index. Chips ride on the first entry only, so a medal shows once.
 */
function contestEntries(
  fx: DerivableFixture,
  contests: PlayedContest[],
  participants: DerivableParticipant[],
  chipsByUser: Map<string, RecordChip[]>,
): LifetimeEntryDraft[] {
  const byUser = new Map(participants.map((p) => [p.user_id, p]));
  const nameOf = (id: string) => byUser.get(id)?.name ?? null;
  const chipped = new Set<string>();
  const entries: LifetimeEntryDraft[] = [];

  for (const c of contests) {
    for (const userId of [...c.lineup.A, ...c.lineup.B]) {
      const p = byUser.get(userId);
      const seat = seatIn(c, userId);
      // A named player no longer on the squad has no account context to file under.
      if (!p || !seat) continue;
      const teamId = seat.side === 'A' ? fx.home_team_id : fx.away_team_id;
      const outcome = c.rubberKey === null
        ? outcomeFor(fx, teamId)
        : c.winner ? (c.winner === seat.side ? 'won' : 'lost') : c.drawn ? 'drew' : null;
      const decided = outcome != null || fx.status === 'walkover' || fx.status === 'bye';
      const chips = chipped.has(userId) ? [] : (chipsByUser.get(userId) ?? []);
      chipped.add(userId);
      const base = entryTitle(fx, teamId);
      // A rubber's own result replaces the tie's in its title - a drawn chess board included.
      const title = c.rubberLabel
        ? `${c.rubberLabel}: ${base.replace(RESULT_SUFFIX, '')}${outcome ? `${TITLE_SEP}${outcome === 'won' ? 'Won' : outcome === 'drew' ? 'Drew' : 'Lost'}` : ''}`
        : base;
      entries.push({
        user_id: userId,
        organization_id: p.organization_id,
        kind: decided ? 'result' : 'participation',
        title,
        detail: {
          role: 'player',
          team_id: teamId,
          team_name: teamId ? (teamId === fx.home_team_id ? fx.home_team_name : fx.away_team_name) : null,
          opponent_name: teamId === fx.home_team_id ? fx.away_team_name : fx.home_team_name,
          outcome,
          score: c.score ? `${c.score[0]}-${c.score[1]}` : fixtureScore(fx),
          round: fx.round,
          sport: fx.sport_name,
          discipline: fx.discipline_name,
          championship_name: fx.championship_name,
          fixture_status: fx.status,
          chips,
          // Who it was against and with - the source of head-to-head and partner records.
          position: seat.position,
          partner_user_id: seat.partner,
          partner_name: seat.partner ? nameOf(seat.partner) : null,
          opponent_user_ids: seat.opponents,
          opponent_names: seat.opponents.map((id) => nameOf(id) ?? '-'),
          ...(c.rubberKey !== null ? {
            rubber_key: c.rubberKey,
            rubber_label: c.rubberLabel,
            tie_score: fixtureScore(fx),
          } : {}),
        },
      });
    }
  }
  return entries;
}
