// Enum unions mirroring the DB CHECK constraints. Arrays double as <select> options.

export const CHAMPIONSHIP_STATUS = ['draft', 'registration_open', 'ongoing', 'completed'] as const;
export type ChampionshipStatus = (typeof CHAMPIONSHIP_STATUS)[number];

export const TOURNAMENT_STATUS = ['draft', 'active', 'completed', 'cancelled'] as const;
export type TournamentStatus = (typeof TOURNAMENT_STATUS)[number];

export const TOURNAMENT_DISCIPLINE_STATUS = ['upcoming', 'ongoing', 'completed'] as const;
export type TournamentDisciplineStatus = (typeof TOURNAMENT_DISCIPLINE_STATUS)[number];

export const TEAM_STATUS = ['forming', 'submitted', 'approved', 'roster_locked'] as const;
export type TeamStatus = (typeof TEAM_STATUS)[number];

export const TEAM_MEMBER_ROLE = ['captain', 'vice_captain', 'player', 'substitute'] as const;
export type TeamMemberRole = (typeof TEAM_MEMBER_ROLE)[number];

export const FIXTURE_STATUS = [
  'scheduled', 'live', 'completed', 'postponed', 'cancelled', 'bye', 'walkover',
] as const;
export type FixtureStatus = (typeof FIXTURE_STATUS)[number];

/** A player's (or side's) result in one match, as records and stat lines store it. */
export const MATCH_OUTCOME = ['won', 'lost', 'drew'] as const;
export type MatchOutcome = (typeof MATCH_OUTCOME)[number];
export const isMatchOutcome = (v: unknown): v is MatchOutcome => (MATCH_OUTCOME as readonly unknown[]).includes(v);

/** How many played a contest on each side - a racquet rubber, a career split. */
export const MATCH_POSITION = ['singles', 'doubles'] as const;
export type MatchPosition = (typeof MATCH_POSITION)[number];

/** Shown wherever a fixture's side is not decided yet. */
export const TBD_LABEL = 'TBD';

/** An abandoned match recorded as "no result, points shared" - flagged in live_state. */
export const isNoResult = (liveState: unknown): boolean =>
  (liveState as { noResult?: unknown } | null)?.noResult === true;

/** Called off as a draw with no points for either side (the official's choice) - flagged in live_state. */
export const isNoPointsDraw = (liveState: unknown): boolean =>
  (liveState as { drawNoPoints?: unknown } | null)?.drawNoPoints === true;

/** A walkover whose scoreline counts in the table (its format said so when it was recorded). */
export const walkoverCountsOf = (liveState: unknown): boolean =>
  (liveState as { walkoverCounts?: unknown } | null)?.walkoverCounts === true;

/** Drawn by an official's call whatever the score: no result, or a draw with or without points. */
export const isCalledDraw = (liveState: unknown): boolean => isNoResult(liveState) || isNoPointsDraw(liveState);

/** The round label the knockout generators give the play-off for third. */
export const THIRD_PLACE_ROUND = '3rd Place';

/** Round names the knockout generators stamp on fixtures.round. Never write them as raw strings. */
export const KNOCKOUT_ROUND = { final: 'Final', semiFinal: 'SF', quarterFinal: 'QF', thirdPlace: THIRD_PLACE_ROUND } as const;
const ROUND_BY_SIZE: Record<number, string> = { 2: KNOCKOUT_ROUND.final, 4: KNOCKOUT_ROUND.semiFinal, 8: KNOCKOUT_ROUND.quarterFinal };
const ROUND_OF = /^R(\d+)$/;

/** The round label for a knockout round with `teams` still in it: Final, SF, QF, then R16, R32... */
export const knockoutRoundLabel = (teams: number): string => ROUND_BY_SIZE[teams] ?? `R${teams}`;

/** Teams in a knockout round by its label (Final 2, SF 4, QF 8, R16 16); 0 when not a sized round. */
export function knockoutRoundSize(round?: string | null): number {
  if (!round) return 0;
  const sized = Object.entries(ROUND_BY_SIZE).find(([, label]) => label === round);
  return sized ? Number(sized[0]) : Number(round.match(ROUND_OF)?.[1]) || 0;
}

/** A knockout round by its generator label, the 3rd-place play-off included. */
export const isKnockoutRound = (round?: string | null): boolean =>
  round === THIRD_PLACE_ROUND || knockoutRoundSize(round) > 0;

/**
 * Play order for a list of matches: stage, then group matches (by pool and match number),
 * then knockouts from the earliest round to the Final, the 3rd-place play-off just before it.
 */
export function comparePlayOrder(
  a: { round?: string | null; pool_number?: number | null; stage_sequence?: number | null },
  b: { round?: string | null; pool_number?: number | null; stage_sequence?: number | null },
): number {
  const key = (f: typeof a): [number, number, number, number, number] => {
    const ko = isKnockoutRound(f.round);
    // Bigger rounds come first (R16 before QF); 3rd place sits between the SF (4) and the Final (2).
    const size = f.round === THIRD_PLACE_ROUND ? 3 : knockoutRoundSize(f.round);
    // A league names the round too ("Round 4 - Match 2"); its bye sorts after the round's matches.
    const roundNo = ko ? 0 : Number(f.round?.match(/^round\s*(\d+)/i)?.[1]) || 0;
    const matchNo = /bye$/i.test(f.round ?? '') ? 99 : Number(f.round?.match(/match\s*(\d+)/i)?.[1]) || 0;
    return [f.stage_sequence ?? 1, ko ? 1 : 0, ko ? -size : (f.pool_number ?? 0), roundNo, matchNo];
  };
  const ka = key(a); const kb = key(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return (a.round ?? '').localeCompare(b.round ?? '');
}

/** A group's rest slot (odd team count): never played, never counted. A knockout bye advances a team, so it is not one. */
export const isGroupBye = (f: { status?: string | null; bracket_position?: number | null; round?: string | null }): boolean =>
  f.status === 'bye' && !isKnockoutFixture(f) && !isKnockoutRound(f.round);

/** A typed label that names a knockout round in any case or spacing ("final", " R2"). Only the Round picker may set these. */
export function isReservedRoundLabel(label?: string | null): boolean {
  const t = label?.trim().toLowerCase();
  if (!t) return false;
  return Object.values(KNOCKOUT_ROUND).some((r) => r.toLowerCase() === t) || new RegExp(ROUND_OF.source, 'i').test(t);
}

/** What a league or pool match is called when its label is left blank. */
export const DEFAULT_MATCH_LABEL = 'Match';

/** A later pool stage's name when its branch has none ("League - Match 1"). */
export const DEFAULT_LEAGUE_LABEL = 'League';

/** A bracket match (final and 3rd place included): someone must win, so a level result needs a tie-break. */
export const isKnockoutFixture = (f: { bracket_position?: number | null; round?: string | null }): boolean =>
  f.bracket_position != null || f.round === THIRD_PLACE_ROUND;

/** A league or group match. A bracket position marks a knockout even when the round has a custom name. */
export const isTableFixture = (f: { bracket_position?: number | null; round?: string | null }): boolean =>
  !isKnockoutRound(f.round) && !isKnockoutFixture(f);

export const GROUND_TYPE = ['court', 'field', 'pool', 'track', 'ring', 'table'] as const;
export type GroundType = (typeof GROUND_TYPE)[number];

export const ENTRY_TYPE = ['team', 'individual', 'doubles', 'relay'] as const;
export type EntryType = (typeof ENTRY_TYPE)[number];

export const ENROLLMENT_STATUS = ['pending', 'approved', 'rejected'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUS)[number];

// A host's own invitation to an organisation/campus - a DIFFERENT vocabulary from
// ENROLLMENT_STATUS above even though both collapse to the same three UI buckets
// from the other side (see apps/web/src/lib/inviteStatus.ts). Mirrors the check
// constraint on championship_invitations.status.
export const INVITATION_STATUS = ['pending', 'accepted', 'declined', 'cancelled'] as const;
export type InvitationStatus = (typeof INVITATION_STATUS)[number];

// A user's role within an organization (membership is many-to-many). owner/admin
// administer the org (teams, members, enrollment); captain leads a team; member /
// alumni are participants. Replaces the old global `account_type`.
export const ORGANIZATION_MEMBER_ROLE = ['owner', 'admin', 'captain', 'member', 'alumni'] as const;
export type OrganizationMemberRole = (typeof ORGANIZATION_MEMBER_ROLE)[number];

// ---------- Organisation tiers ----------
// The tier an organization sits at. 'community' is the lightweight thing anyone can
// create (the only kind that existed before EOS); 'institution' is a *verified* org
// with the full workspace - claimed email domains, reports, certificates; 'personal'
// is a hidden one-person org for solo entrants and never appears in any directory.
// Promotion to 'institution' is a super-admin action, never self-service.
export const ORG_KIND = ['community', 'institution', 'personal'] as const;
export type OrgKind = (typeof ORG_KIND)[number];

// What kind of body an organisation is, for the growth dashboard's segment mix.
export const ORG_SEGMENT = ['college', 'corporate', 'school', 'other'] as const;
export type OrgSegment = (typeof ORG_SEGMENT)[number];
export const ORG_SEGMENT_LABELS: Record<OrgSegment, string> = {
  college: 'College or university', corporate: 'Corporate', school: 'School', other: 'Organiser or other',
};

// ---------- Auth tokens ----------
// What a single-use token authorises. 'otp' = a 6-digit sign-in code; the other two
// are placeholders for the flows that need real email delivery (module 02).
export const AUTH_TOKEN_KIND = ['otp', 'password_reset', 'invite'] as const;
export type AuthTokenKind = (typeof AUTH_TOKEN_KIND)[number];

// Public mailbox providers can never be claimed as an organisation's domain - the
// first org to claim gmail.com would otherwise capture every personal address on the
// platform. Checked when a domain is added, and again when sign-in resolves one.
export const PUBLIC_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'ymail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
  'zoho.com', 'rediffmail.com', 'mail.com', 'gmx.com', 'yandex.com',
] as const;

// The methods a sign-in screen may offer. 'otp' is the default door in the
// email-first flow; 'password' stays available for existing/provisioned logins.
export const AUTH_METHOD = ['otp', 'password'] as const;
export type AuthMethod = (typeof AUTH_METHOD)[number];

// The set of shells the UI can render. Every login is a `user`; `system` is
// reserved for platform super admins (is_super_admin). Capabilities are otherwise
// derived per championship (user_championship_roles / championship_officials) and
// per organization (organization_members).
export const APP_ROLE = ['system', 'user'] as const;
export type AppRole = (typeof APP_ROLE)[number];

// ---------- Notifications ----------
// `type` used to be enumerated here AND in a Postgres check constraint AND in
// packages/notifications/core/registry.ts - three lists nothing kept in sync,
// which is how 28 registered notification types went live rejected by the
// database on every attempt with nobody finding out until someone went
// looking. The registry is now the only list: its keys ARE the type
// (`NotificationTypeKey` in packages/notifications/core/registry.ts), checked
// by the compiler at every call site instead of enumerated a second time here.

// audience: who may see the notification. 'all' = every championship-related user;
// 'organizations_captains' = organization owners/admins + team captains/vice-captains;
// 'org_admins' = the owners/admins of the notification's organization_id (used for
// join requests). Direct-to-user notifications set target_user_id instead.
export const NOTIFICATION_AUDIENCE = ['all', 'organizations_captains', 'org_admins'] as const;
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCE)[number];

// The fixed set of emoji reactions recipients may toggle on a notification.
export const NOTIFICATION_REACTIONS = ['👍', '❤️', '🎉', '👏'] as const;
export type NotificationReaction = (typeof NOTIFICATION_REACTIONS)[number];

// ---------- Standings ----------
// The scoring scheme used to turn completed fixtures into a points table. Resolved
// per discipline (see STANDINGS_RULE_SCOPE); the engine runs the matching strategy.
//   league_points - points per win/draw/loss (the classic league table; default).
//   placement     - knockout: points by how far a team advanced (winner, SF, …).
//   medal         - top-3 organizations in a discipline earn gold/silver/bronze points.
//   custom        - the organiser awards championship points per side, by hand, after
//                   each result on the Results page (no auto formula).
//   ranking       - ranking events (swimming/powerlifting/athletics): organiser sets the
//                   points for each finishing place (1st/2nd/3rd/…); the event console's
//                   final ranking awards them. No head-to-head fixtures.
export const STANDINGS_SCHEME = ['league_points', 'placement', 'medal', 'custom', 'ranking'] as const;
export type StandingsScheme = (typeof STANDINGS_SCHEME)[number];

// Ordered tiebreakers for a group / league table (applied left-to-right). score_diff and
// score_for read each match's headline score, so they mean goals, sets or rubbers by sport.
// frames_won / ball_diff: pool team ties only (frames and balls summed over the rubbers).
// adt: kho-kho's average difference time over the group matches.
// set_quotient / point_quotient: volleyball and throwball, sets (rally points) won divided by lost.
export const STANDINGS_TIEBREAKER = ['points', 'wins', 'lost', 'head_to_head', 'score_diff', 'score_for', 'frames_won', 'ball_diff', 'adt', 'set_quotient', 'point_quotient'] as const;
// The order a stage gets when nobody set one (older saved stages carry it explicitly).
export const STAGE_DEFAULT_TIEBREAKERS: StandingsTiebreaker[] = ['points', 'wins', 'lost'];
export type StandingsTiebreaker = (typeof STANDINGS_TIEBREAKER)[number];

// Where an editable scoring rule applies. Resolution is most-specific-wins:
// discipline → format → championship default → DEFAULT_STANDINGS_RULE.
export const STANDINGS_RULE_SCOPE = ['championship', 'format', 'discipline'] as const;
// A standings_rules row holding one sport's title placings (scope_id = sport id). Its
// config is sportTitlesSchema, not a point-system rule, so rule readers skip it.
export const SPORT_TITLES_SCOPE = 'sport_titles';
export type StandingsRuleScope = (typeof STANDINGS_RULE_SCOPE)[number];

// Where a materialized standings table is aggregated / shown. championship is the
// default view; tournament and sport are reachable via filters.
export const STANDINGS_AGG_SCOPE = ['championship', 'tournament', 'sport'] as const;
export type StandingsAggScope = (typeof STANDINGS_AGG_SCOPE)[number];

// Canonical knockout placements the placement scheme can award points to. Derived
// from the bracket round a team was eliminated in (or won, for `winner`).
export const STANDINGS_PLACEMENT = [
  'winner', 'runner_up', 'third_place', 'fourth_place', 'semi_finalist', 'quarter_finalist',
] as const;
export type StandingsPlacement = (typeof STANDINGS_PLACEMENT)[number];

// How a placement is written for a human - on a standings breakdown, on a
// certificate, and on a lifetime record that outlives this codebase. It lived in
// two web components with slightly different copy; achievements made a third
// copy one too many.
export const PLACEMENT_LABEL: Record<StandingsPlacement, string> = {
  winner: 'Winner',
  runner_up: 'Runner-up',
  third_place: 'Third place',
  fourth_place: 'Fourth place',
  semi_finalist: 'Semi-finalist',
  quarter_finalist: 'Quarter-finalist',
};

// Standings `detail` key for a team through to an unplayed final: scores the runner-up
// floor, but is not `runner_up`, so the medal tally gives no silver until the final.
export const FINALIST_DETAIL_KEY = 'finalist';
/** Standings `detail` key: points from the furthest knockout pool round reached (a value, not a count). */
export const POOL_REACH_DETAIL_KEY = 'pool_reach';
/** Short label for a walkover result, where a score would go. */
export const WALKOVER_SHORT = 'W/O';

// ---------- Achievements & the lifetime record (J4-E2 / J4-E4) ----------

// What a lifetime timeline entry is. Lock-derived entries are always
// 'participation' or 'result' - one per person per verified fixture, with any
// medal/award carried as a chip. The remaining kinds belong to validated claims
// (J4-E5), which have no fixture behind them.
export const LIFETIME_ENTRY_KIND = [
  'participation', 'result', 'medal', 'award', 'record', 'selection',
] as const;
export type LifetimeEntryKind = (typeof LIFETIME_ENTRY_KIND)[number];

export const ACHIEVEMENT_KIND = [
  'medal', 'placement', 'record', 'selection', 'honour', 'award',
] as const;
export type AchievementKind = (typeof ACHIEVEMENT_KIND)[number];

/** ACHIEVEMENT_KIND minus 'award' - the "winner" honours for certificates
 *  (award = Player of the Match etc., handled separately). Derived so a new
 *  kind is included by default instead of needing a second, hand-kept list. */
export const WINNER_ACHIEVEMENT_KINDS = ACHIEVEMENT_KIND.filter((k) => k !== 'award');

// ---------- Awards ----------

/** Where an award is given: one match, one sport inside a tournament, a whole
 *  tournament, or the whole championship (event). */
export const AWARD_LEVEL = ['match', 'tournament_sport', 'tournament', 'championship'] as const;
export type AwardLevel = (typeof AWARD_LEVEL)[number];

/** Who an award type goes to. */
export const AWARD_RECIPIENT_KIND = ['player', 'team'] as const;
export type AwardRecipientKind = (typeof AWARD_RECIPIENT_KIND)[number];

export const MEDALS = ['gold', 'silver', 'bronze'] as const;
export type Medal = (typeof MEDALS)[number];

export const MEDAL_LABEL: Record<Medal, string> = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

// Where a record came from. 'locked_result' is the only one the lock writes;
// the others exist so a claim (J4-E5) and an import can never be mistaken for a
// result the platform itself verified.
export const RECORD_SOURCE = ['locked_result', 'validated_claim', 'migrated'] as const;
export type RecordSource = (typeof RECORD_SOURCE)[number];

// ---------- Organisation verification ----------
// The lifecycle of an organisation's request to be verified.
//
// 'withdrawn' and 'rejected' are kept apart deliberately: the first is the
// organisation's own cancel and the second is the platform's answer, and somebody
// asking "why is this closed" needs to be able to tell which happened. Only one
// 'pending' request per organisation exists at a time (a partial unique index), so
// the reviewer never sees two identical submissions and has to guess which one the
// organisation meant.
export const ORG_VERIFICATION_STATUS = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type OrgVerificationStatus = (typeof ORG_VERIFICATION_STATUS)[number];

// ---------- Demo requests ----------
// Triage state for a "Book a demo" lead captured from the public landing page.
// 'new' on capture; an admin moves it through contacted → scheduled → closed.
export const DEMO_REQUEST_STATUS = ['new', 'contacted', 'scheduled', 'closed'] as const;
export type DemoRequestStatus = (typeof DEMO_REQUEST_STATUS)[number];

// Self-described role a landing-page visitor picks in the demo form. Free-form on
// the server (stored as text); this list just drives the <select> options.
export const DEMO_REQUEST_ROLES = [
  'Sports Secretary', 'PE Teacher', 'Sports Authority', 'Club / Academy', 'Other',
] as const;
export type DemoRequestRole = (typeof DEMO_REQUEST_ROLES)[number];

// ---------- Feedback ----------
// Triage state for user feedback captured from the public pages + the in-app shell.
// 'new' on capture; an admin moves it through reviewing → resolved/closed.
export const FEEDBACK_STATUS = ['new', 'reviewing', 'resolved', 'closed'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUS)[number];

// ---------- Championship type ----------
// What kind of event this is. Nullable in the DB: championships created before the
// question existed have no honest answer, and a backfilled guess would poison the
// filters and the reports that group by it.
//   multi_sport      - several sports, one meet (the annual championship)
//   inter_college    - across institutions
//   inter_programme  - inside one institution, between programmes/batches
//   single_sport     - one sport, run as a league or a cup
//   open             - anyone may enter, not tied to an institution
export const CHAMPIONSHIP_TYPE = [
  'multi_sport', 'inter_college', 'inter_programme', 'single_sport', 'open',
] as const;
export type ChampionshipType = (typeof CHAMPIONSHIP_TYPE)[number];

export const CHAMPIONSHIP_TYPE_LABELS: Record<ChampionshipType, string> = {
  multi_sport: 'Multi-sport',
  inter_college: 'Inter-college',
  inter_programme: 'Inter-programme',
  single_sport: 'Single sport',
  open: 'Open',
};

// ---------- Championship visibility ----------
// 'public' championships appear in Discover/Browse for everyone; 'private' ones are
// visible only to people already involved (organiser, official, enrolled/invited org
// members) and organizations join them by invitation only.
export const CHAMPIONSHIP_VISIBILITY = ['public', 'private'] as const;
export type ChampionshipVisibility = (typeof CHAMPIONSHIP_VISIBILITY)[number];

// ---------- Demo sandboxes ----------
// Lifecycle of a per-client demo environment. Busy states (seeding/resetting/
// deleting) run in a background job; ready/error are the resting states.
export const DEMO_SANDBOX_STATUS = ['seeding', 'ready', 'resetting', 'deleting', 'error'] as const;
export type DemoSandboxStatus = (typeof DEMO_SANDBOX_STATUS)[number];

// Sports pre-selected in the sandbox create form. Each must exist in the global
// sports catalog; the form lets the admin add/remove from the full catalog.
export const DEMO_DEFAULT_SPORTS = [
  'Badminton', 'Table Tennis', 'Football', 'Basketball', 'Cricket', 'Volleyball',
] as const;

// The four championship archetypes every sandbox contains, each frozen at a
// different lifecycle stage for the demo narrative.
export const DEMO_CHAMP_KINDS = ['college', 'school', 'corporate', 'public'] as const;
export type DemoChampKind = (typeof DEMO_CHAMP_KINDS)[number];

// ---------- Certificates (J4-E6/E7) ----------
// The six recipient categories a certificate run can target: winners and special
// awards come from locked achievements, the rest from roster/role tables. Shared here
// so the API (recipients.ts) and the web wizard (GenerateModal, TemplatePreviewPage)
// read one list instead of each retyping its own copy of the six keys.
export const RECIPIENT_CATEGORY = ['winners', 'awards', 'participation', 'organising', 'officials', 'coaches'] as const;
export type RecipientCategory = (typeof RECIPIENT_CATEGORY)[number];

/** Fixture-scoped (one cert per match won) vs championship-scoped (one per event). */
export const isFixtureScopedCategory = (c: RecipientCategory) => c === 'winners' || c === 'awards';

/** No sport/discipline/team column at all - event-wide by construction. */
export const isEventWideCategory = (c: RecipientCategory) => c === 'organising' || c === 'officials';

/** Whether a Team filter applies to this category. */
export const needsTeamFilter = (c: RecipientCategory) =>
  isFixtureScopedCategory(c) || c === 'participation' || c === 'coaches';

// The six certificate layout ids/names (full design per layout lives in
// apps/api/.../presets.ts) - shared so the web layout picker can't drift from it.
export const CERTIFICATE_LAYOUT = ['classic', 'minimal', 'athletic', 'ornate', 'institutional', 'ribbon'] as const;
export type CertificateLayout = (typeof CERTIFICATE_LAYOUT)[number];
export const CERTIFICATE_LAYOUT_LABEL: Record<CertificateLayout, string> = {
  classic: 'Classic Laurel',
  minimal: 'Modern Minimal',
  athletic: 'Athletic Banner',
  ornate: 'Ornate Frame',
  institutional: 'Institutional Letterhead',
  ribbon: 'Participation Ribbon',
};

// The issuing rule a certificate category runs under. Only 'manual' is wired up today
// (on_lock/on_complete have no backend hook yet) - listed here so the API and web share
// one source once the other two are ready.
export const CERTIFICATE_ISSUE_TRIGGER = ['manual', 'on_lock', 'on_complete'] as const;
export type CertificateIssueTrigger = (typeof CERTIFICATE_ISSUE_TRIGGER)[number];
export const CERTIFICATE_ISSUE_TRIGGER_LABEL: Record<CertificateIssueTrigger, string> = {
  manual: 'Manual run only',
  on_lock: 'On lock',
  on_complete: 'On event complete',
};

// Fallback wording when a template/design leaves a field unset - used both when
// rendering a certificate (render.ts) and in the UI's own template picker.
export const DEFAULT_TEMPLATE_LABEL = 'Default template';
export const DEFAULT_CERTIFICATE_HEADING = 'Certificate of Achievement';
export const DEFAULT_CERTIFICATE_BODY = 'is hereby recognised for the achievement recorded below, verified against an official locked result.';
export const DEFAULT_SIGNATORY_TITLE = 'Issuing authority';

// ---------- Ranking-event units ----------
// The units a ranking event's sub-event mark is measured in (a race is a time,
// a jump/throw a distance, a lift a weight). Not DB-backed - the value lives in
// tournament_disciplines.format_config jsonb - but shared so a sub-event's unit
// code (event-templates.ts) and its scorer-facing placeholder (the console)
// can never drift apart.
export const EVENT_UNIT = ['s', 'm', 'kg', 'pts'] as const;
export type EventUnit = (typeof EVENT_UNIT)[number];

export const EVENT_UNIT_LABEL: Record<EventUnit, string> = {
  s: 'seconds', m: 'metres', kg: 'kilograms', pts: 'points',
};

// Legal championship status transitions (enforced by the ChampionshipLifecycle domain service).
// Organisers may set any status, forwards or back, to correct a mistake.
export const CHAMPIONSHIP_STATUS_TRANSITIONS: Record<ChampionshipStatus, ChampionshipStatus[]> = Object.fromEntries(
  CHAMPIONSHIP_STATUS.map((from) => [from, CHAMPIONSHIP_STATUS.filter((to) => to !== from)]),
) as Record<ChampionshipStatus, ChampionshipStatus[]>;

/** Statuses in which matches cannot be scored (the fixtures routes refuse them). */
export const SCORING_CLOSED_STATUSES: readonly ChampionshipStatus[] = ['draft', 'registration_open'];

/** Moving an event to an earlier stage, e.g. Completed back to Ongoing. */
export const isStatusRollback = (from: ChampionshipStatus, to: ChampionshipStatus): boolean =>
  CHAMPIONSHIP_STATUS.indexOf(to) < CHAMPIONSHIP_STATUS.indexOf(from);
