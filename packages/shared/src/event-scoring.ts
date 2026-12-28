// Pure scoring helpers for multi-competitor events (swimming heats, powerlifting
// categories, athletics). Shared by the web console and the API standings service so
// both compute org points + medals identically. No DOM / Prisma deps - pure functions.

import type { EventSpec, SubEventSpec } from './scoring.js';

export interface ParticipantResult {
  id: string;                            // local row id
  name: string;                          // competitor name
  phone?: string | null;                 // phone used to look the competitor up
  org?: string | null;                   // org name this result counts towards (label)
  orgId?: string | null;                 // org id (an entered org of the championship)
  category?: string | null;              // for pickOne events: the single sub-event contested
  marks: Record<string, number | null>;  // subEvent.key -> mark (time/weight/points)
  /** subEvent.key -> why there is no result: did not start, did not finish, disqualified. */
  statuses?: Record<string, ResultStatus>;
  /** Powerlifting only, optional: subEvent.key -> best attempt per lift. Their sum is the mark. */
  lifts?: Record<string, LiftMarks>;
}

/** The three powerlifting lifts, in competition order. */
export const POWERLIFTING_LIFTS = [
  { key: 'squat', label: 'Squat', short: 'S' },
  { key: 'bench', label: 'Bench', short: 'B' },
  { key: 'deadlift', label: 'Deadlift', short: 'D' },
] as const;
export type LiftKey = (typeof POWERLIFTING_LIFTS)[number]['key'];
export type LiftMarks = Partial<Record<LiftKey, number | null>>;

/** Sum of the lifts entered; complete only with all three (a missing lift means no total). */
export function liftsTotal(l?: LiftMarks | null): { sum: number; any: boolean; complete: boolean } {
  const vals = POWERLIFTING_LIFTS.map((x) => l?.[x.key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  // Rounded so 102.5 + 70.5 + 120.25 never shows a float tail.
  return { sum: Math.round(vals.reduce((a, b) => a + b, 0) * 100) / 100, any: vals.length > 0, complete: vals.length === POWERLIFTING_LIFTS.length };
}

/** The lifts of one category, or null when none was entered. */
export function liftsOf(p: Pick<ParticipantResult, 'lifts'>, subKey: string): LiftMarks | null {
  const l = p.lifts?.[subKey];
  return l && liftsTotal(l).any ? l : null;
}

/** "S 120 · B 80 · D 150": the breakdown shown beside a total. Null when no lift was entered. */
export function liftsBreakdown(p: Pick<ParticipantResult, 'lifts'>, subKey: string): string | null {
  const l = liftsOf(p, subKey);
  return l ? POWERLIFTING_LIFTS.map((x) => `${x.short} ${typeof l[x.key] === 'number' ? l[x.key] : '-'}`).join(' · ') : null;
}

/** Set one lift; the mark follows: the sum once all three are in, empty while any is missing. */
export function withLift(p: ParticipantResult, subKey: string, lift: LiftKey, n: number | null): ParticipantResult {
  const lifts = { ...(p.lifts?.[subKey] ?? {}), [lift]: n };
  const t = liftsTotal(lifts);
  const nextLifts = { ...(p.lifts ?? {}) };
  if (t.any) nextLifts[subKey] = lifts; else delete nextLifts[subKey];
  return { ...p, lifts: nextLifts, marks: { ...p.marks, [subKey]: t.complete ? t.sum : null } };
}

/** Why a competitor has no result in a sub-event. Such a competitor is never ranked. */
export const RESULT_STATUSES = ['DNS', 'DNF', 'DQ'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];
export const RESULT_STATUS_LABEL: Record<ResultStatus, string> = { DNS: 'Did not start', DNF: 'Did not finish', DQ: 'Disqualified' };

/**
 * Competed in a sub-event: a result, or a DQ / DNF (a powerlifter with three failed attempts
 * at one lift still lifted). A DNS is a no-show.
 */
export function tookPart(p: Pick<ParticipantResult, 'marks' | 'statuses'>, subKey: string): boolean {
  const status = resultStatusOf(p, subKey);
  return status ? status !== 'DNS' : typeof p.marks[subKey] === 'number';
}

/** The competitor's status in a sub-event, or null when they have (or are waiting for) a result. */
export function resultStatusOf(p: Pick<ParticipantResult, 'statuses'>, subKey: string): ResultStatus | null {
  const s = p.statuses?.[subKey];
  return s && (RESULT_STATUSES as readonly string[]).includes(s) ? s : null;
}

export interface EventState {
  participants: ParticipantResult[];
  /** Sub-events the scorer chose to run, in the order picked. Display only - scoring reads the marks. */
  events?: string[];
  /** Per sub-event, the row ids in it (absent = everyone). Display only. */
  lineups?: Record<string, string[]>;
  /** Per relay sub-event, per institute relay row, the swimmers who swam it. */
  relayMembers?: Record<string, Record<string, string[]>>;
  /** Sub-events added from the event's own disciplines (key = discipline id), beyond the template. */
  extraEvents?: Array<ExtraSubEvent>;
}

/** A race added from a discipline, with how it is ranked when the discipline says. */
export interface ExtraSubEvent { key: string; label: string; resultType?: DisciplineResultType }

// A discipline's gender (disciplines.gender). Null = generic, offered to every gender.
export const DISCIPLINE_GENDERS = ['men', 'women', 'mixed'] as const;
export type DisciplineGender = (typeof DISCIPLINE_GENDERS)[number];
export const DISCIPLINE_GENDER_LABEL: Record<DisciplineGender, string> = { men: 'Men', women: 'Women', mixed: 'Mixed' };

/** A catalogue row standing for the whole sport, never a race of its own. */
export const WHOLE_SPORT_DISCIPLINE_NAME = 'Whole sport';
export const isWholeSportName = (name: string) => name.trim().toLowerCase() === WHOLE_SPORT_DISCIPLINE_NAME.toLowerCase();

/** Is a discipline offered inside a multi-race discipline of this gender? Generic fits every one. */
export function offeredToGender(container: DisciplineGender | null | undefined, discipline: DisciplineGender | null | undefined): boolean {
  return !container || !discipline || discipline === container;
}

// How a discipline is ranked (disciplines.result_type). Null = the template's match by name, else the sport's default.
export const DISCIPLINE_RESULT_TYPES = ['time', 'distance', 'weight'] as const;
export type DisciplineResultType = (typeof DISCIPLINE_RESULT_TYPES)[number];
export const DISCIPLINE_RESULT_TYPE_LABEL: Record<DisciplineResultType, string> = {
  time: 'Time (lowest wins)', distance: 'Distance (highest wins)', weight: 'Weight (highest wins)',
};
const RESULT_META: Record<DisciplineResultType, { winnerIs: 'min' | 'max'; unit: NonNullable<SubEventSpec['unit']> }> = {
  time: { winnerIs: 'min', unit: 's' }, distance: { winnerIs: 'max', unit: 'm' }, weight: { winnerIs: 'max', unit: 'kg' },
};
const resultFields = (rt?: DisciplineResultType | null) =>
  (rt && RESULT_META[rt] ? { resultType: rt, winnerIs: RESULT_META[rt].winnerIs, unit: RESULT_META[rt].unit } : {});

// Which sub-events a named discipline runs: just its own (default), or every race the event's
// disciplines offer for its gender, picked in the console like Whole sport. format_config.subEventScope.
export const SUB_EVENT_SCOPES = ['one', 'all'] as const;
export type SubEventScope = (typeof SUB_EVENT_SCOPES)[number];
export const SUB_EVENT_SCOPE_KEY = 'subEventScope';

/** The scope saved on a draw's format_config; 'one' when unset or unknown. */
export function subEventScopeOf(formatConfig: unknown): SubEventScope {
  const v = (formatConfig as Record<string, unknown> | null | undefined)?.[SUB_EVENT_SCOPE_KEY];
  return SUB_EVENT_SCOPES.includes(v as SubEventScope) ? (v as SubEventScope) : 'one';
}

export interface DisciplineRef {
  id: string | null; name: string | null; scope?: SubEventScope;
  /** The discipline's own result type; wins over the template's match by name. */
  resultType?: DisciplineResultType | null;
}

/** True when the console shows a list of sub-events (whole sport, or a multi-race discipline). */
export function mixesSubEvents(discipline: DisciplineRef): boolean {
  return !discipline.id || (!!discipline.scope && discipline.scope !== 'one');
}

// "Men's 400m" -> "400m": strips the gender/mixed prefix a discipline's own short
// name never carries, so "400m" still finds the template sub-event it came from.
const normalizeLabel = (s: string): string => s.trim().toLowerCase().replace(/^(men's|women's|mixed)\s+/, '');

/**
 * How a discipline is ranked: its stored type, else its template namesake's ("Long Jump" ->
 * distance), else undefined (the sport's default). Used for races offered from disciplines.
 */
export function disciplineResultType(template: EventSpec | null | undefined, name: string, stored?: string | null): DisciplineResultType | undefined {
  if (stored && (DISCIPLINE_RESULT_TYPES as readonly string[]).includes(stored)) return stored as DisciplineResultType;
  const rt = template?.subEvents.find((se) => normalizeLabel(se.label) === normalizeLabel(name))?.resultType;
  return rt && (DISCIPLINE_RESULT_TYPES as readonly string[]).includes(rt) ? (rt as DisciplineResultType) : undefined;
}

// A "Whole sport" discipline (id null) genuinely mixes categories - that's what
// pickOne's picker, or a grid sport's per-race columns, are FOR. A NAMED
// discipline ("66kg", "100m Backstroke") already fixes the one category, so
// there's nothing left to choose. Web console and API derivation both call
// this on the same fixture, so neither ranks against a category the other
// doesn't know about.
//
// The synthetic sub-event carries over its matching original's
// resultType/winnerIs/unit (matched by name - a discipline has no stored link
// back to the template sub-event it came from). Without this, a named
// athletics discipline like "400m" would lose the fact that it's a TIME and
// fall back to the spec-level default - which is exactly what ranked sprints
// backwards.
export function effectiveEventSpec(spec: EventSpec, discipline: DisciplineRef): EventSpec {
  if (!discipline.id) return spec;
  // Every race comes from the event's disciplines, added in the console (withExtraSubEvents).
  if (discipline.scope === 'all') return { ...spec, subEvents: [] };
  const label = discipline.name ?? spec.subEventNoun ?? 'Category';
  const original = discipline.name
    ? spec.subEvents.find((se) => normalizeLabel(se.label) === normalizeLabel(discipline.name!))
    : undefined;
  // A relay keeps saying so: it is scored as one entry per institute, not per swimmer.
  const kind = original?.kind ?? (/\brelay\b/i.test(label) ? 'relay' : undefined);
  return {
    ...spec,
    subEvents: [{
      key: discipline.id, label,
      ...(original?.resultType ? { resultType: original.resultType } : {}),
      ...(original?.winnerIs ? { winnerIs: original.winnerIs } : {}),
      ...(original?.unit ? { unit: original.unit } : {}),
      ...resultFields(discipline.resultType),
      ...(kind ? { kind } : {}),
    }],
  };
}

/** How a per-competitor event is scored beyond its spec: the Point System's say. */
export interface EventScoringOpts {
  /** Only each institute's best finisher is placed; the rest are passed over. */
  bestPerSide?: boolean;
  /** Points to an institute that had a finisher but earned no place points. */
  participation?: number;
}

// One row of the simple team-ranking model (the default for events): an org's place.
export interface EventRankingRow { orgId: string | null; org: string; place: number | null; points?: number }

// An org's standings contribution from one event fixture: championship points + medals.
// Both consoles persist this (live_state.eventStandings) so the standings service can stay
// dumb (no spec resolution server-side). `participation` flags the consolation floor - the
// org placed but earned no place points - so the breakdown can tag it (vs a real place).
export interface EventOrgContribution { orgId: string; org: string; points: number; gold: number; silver: number; bronze: number; participation?: number }

const keyOf = (p: ParticipantResult) => (p.orgId ?? (p.org && p.org.trim() ? p.org.trim() : p.id));
const labelOf = (p: ParticipantResult) => (p.org && p.org.trim() ? p.org.trim() : (p.name || 'Unnamed'));

// Points awarded for a finishing place from the medal/placement scale (place 1 ->
// medalPoints[0], etc). Place <1 / missing earns nothing.
export function placementPoints(place: number | null | undefined, medalPoints: number[]): number {
  return place && place >= 1 ? (medalPoints[place - 1] ?? 0) : 0;
}

// Rank participants within one sub-event (1 = best). Participants without a mark are
// excluded. Competition ranking ("1-2-2-4"): tied marks SHARE the better place and each
// earns that place's points, and the next distinct mark skips the places they consumed -
// so two equal firsts both score gold and there is no silver (rulebook: equal results
// both take the points). Organiser overrides happen upstream by editing the marks.
export function rankSubEvent(spec: EventSpec, state: EventState, subKey: string, opts: EventScoringOpts = {}): Map<string, number> {
  const winnerIs = spec.subEvents.find((se) => se.key === subKey)?.winnerIs ?? spec.result.winnerIs;
  // A DNS / DNF / DQ is never ranked, whatever time was typed beside it.
  let entries = state.participants
    .filter((p) => !resultStatusOf(p, subKey))
    .map((p) => ({ id: p.id, side: keyOf(p), mark: p.marks[subKey] }))
    .filter((e): e is { id: string; side: string; mark: number } => typeof e.mark === 'number');
  entries.sort((a, b) => (winnerIs === 'min' ? a.mark - b.mark : b.mark - a.mark));
  // Best per institute: its other finishers take no place, so the next institute moves up.
  if (opts.bestPerSide) {
    const seen = new Set<string>();
    entries = entries.filter((e) => (seen.has(e.side) ? false : (seen.add(e.side), true)));
  }
  const ranks = new Map<string, number>();
  let prevMark: number | null = null;
  let prevRank = 0;
  entries.forEach((e, i) => {
    const rank = prevMark !== null && e.mark === prevMark ? prevRank : i + 1;
    ranks.set(e.id, rank);
    prevMark = e.mark;
    prevRank = rank;
  });
  return ranks;
}

export interface AggRow { key: string; label: string; points: number }

// Team (org/individual) points from the configured aggregation rule:
//   medals      -> medalPoints[rank-1] per sub-event
//   placePoints -> (N - rank + 1) per sub-event
//   sumBest     -> sum of each participant's marks across sub-events
export function aggregateEvent(spec: EventSpec, state: EventState, opts: EventScoringOpts = {}): AggRow[] {
  const points = new Map<string, number>();
  const labels = new Map<string, string>();
  const bump = (p: ParticipantResult, pts: number) => {
    const k = keyOf(p);
    labels.set(k, labelOf(p));
    points.set(k, (points.get(k) ?? 0) + pts);
  };

  if (spec.result.aggregate === 'sumBest') {
    for (const p of state.participants) {
      const sum = spec.subEvents.reduce((acc, se) => acc + (typeof p.marks[se.key] === 'number' ? (p.marks[se.key] as number) : 0), 0);
      bump(p, sum);
    }
  } else {
    const defaultMedals = spec.result.medalPoints ?? [5, 3, 1];
    const n = state.participants.length;
    for (const se of spec.subEvents) {
      // Each sub-event may override the medal scale (e.g. relays pay 10/7/3, individual
      // events 5/3/1). Falls back to the event-level scale when not set.
      const medals = se.medalPoints ?? defaultMedals;
      const ranks = rankSubEvent(spec, state, se.key, opts);
      for (const [pid, rank] of ranks) {
        const p = state.participants.find((x) => x.id === pid);
        if (!p) continue;
        const pts = spec.result.aggregate === 'medals' ? (medals[rank - 1] ?? 0) : Math.max(0, n - rank + 1);
        bump(p, pts);
      }
    }
  }

  return [...points.entries()]
    .map(([key, pts]) => ({ key, label: labels.get(key) ?? key, points: pts }))
    .sort((a, b) => b.points - a.points);
}

// Per-org standings contribution from the simple team-ranking model (the default event
// console): each org's finishing place -> points + a gold/silver/bronze for places 1/2/3.
export function rankingContributions(rows: EventRankingRow[], medalPoints: number[]): EventOrgContribution[] {
  const out: EventOrgContribution[] = [];
  for (const r of rows) {
    if (!r.orgId || !r.place || r.place < 1) continue;
    const placePts = placementPoints(r.place, medalPoints);
    const points = typeof r.points === 'number' ? r.points : placePts;
    out.push({
      orgId: r.orgId,
      org: r.org,
      points,
      gold: r.place === 1 ? 1 : 0,
      silver: r.place === 2 ? 1 : 0,
      bronze: r.place === 3 ? 1 : 0,
      // Scored but earned no place points => the points are the participation floor.
      participation: placePts === 0 && points > 0 ? 1 : 0,
    });
  }
  return out;
}

// Per-org standings contribution from the detailed per-athlete console: points via the
// aggregation rule, medals from each sub-event's top-3 athletes' orgs. Only athletes with
// an orgId count towards standings (individual entries are display-only).
export function detailedContributions(spec: EventSpec, state: EventState, opts: EventScoringOpts = {}): EventOrgContribution[] {
  const byOrg = new Map<string, EventOrgContribution>();
  const ensure = (orgId: string, org: string) => {
    let c = byOrg.get(orgId);
    if (!c) { c = { orgId, org, points: 0, gold: 0, silver: 0, bronze: 0 }; byOrg.set(orgId, c); }
    return c;
  };

  // Points: aggregateEvent keys org-bearing participants by orgId; credit those.
  const orgIds = new Set(state.participants.map((p) => p.orgId).filter((x): x is string => !!x));
  for (const row of aggregateEvent(spec, state, opts)) {
    if (orgIds.has(row.key)) ensure(row.key, row.label).points += row.points;
  }

  // Medals: each sub-event's top-3 athletes' orgs earn gold/silver/bronze.
  if (spec.result.aggregate !== 'sumBest') {
    for (const se of spec.subEvents) {
      const ranks = rankSubEvent(spec, state, se.key, opts);
      for (const [pid, rank] of ranks) {
        if (rank > 3) continue;
        const p = state.participants.find((x) => x.id === pid);
        if (!p?.orgId) continue;
        const c = ensure(p.orgId, labelOf(p));
        if (rank === 1) c.gold += 1; else if (rank === 2) c.silver += 1; else c.bronze += 1;
      }
    }
  }

  // The participation floor: an institute that took part but earned no place points.
  if (opts.participation && opts.participation > 0) {
    for (const p of state.participants) {
      if (!p.orgId || !spec.subEvents.some((se) => tookPart(p, se.key))) continue;
      const c = ensure(p.orgId, labelOf(p));
      if (c.points === 0) { c.points = opts.participation; c.participation = 1; }
    }
  }

  return [...byOrg.values()];
}

/**
 * A spec scored by the Point System's places: every race pays `places`, except relays,
 * which pay `relayPlaces` when the rule sets them.
 */
export function withRulePoints(spec: EventSpec, places: number[], relayPlaces?: number[] | null): EventSpec {
  return {
    ...spec,
    result: { ...spec.result, medalPoints: places },
    subEvents: spec.subEvents.map(({ medalPoints: _m, ...se }) => (relayPlaces && isRelaySubEvent(se) ? { ...se, medalPoints: relayPlaces } : se)),
  };
}

/** Id prefix of an institute's relay row in a whole-sport event: a team, never a person. */
export const RELAY_ROW_PREFIX = 'relay:';

/** A relay sub-event: one entry (and one time) per institute. */
export const isRelaySubEvent = (se?: { kind?: string } | null): boolean => se?.kind === 'relay';

/**
 * Every swimmer ticked as swimming an institute's relay, credited with that relay's place and
 * time - in swimming each relay swimmer shares the team's medal. Relay rows are not people.
 */
export function relayCredits(
  spec: EventSpec, state: EventState, opts: EventScoringOpts = {},
): Array<{ competitorId: string; subKey: string; rank: number; mark: number | null }> {
  const out: Array<{ competitorId: string; subKey: string; rank: number; mark: number | null }> = [];
  for (const se of spec.subEvents) {
    if (!isRelaySubEvent(se)) continue;
    for (const [rowId, rank] of rankSubEvent(spec, state, se.key, opts)) {
      if (!rowId.startsWith(RELAY_ROW_PREFIX)) continue;
      const mark = state.participants.find((p) => p.id === rowId)?.marks[se.key];
      const members = state.relayMembers?.[se.key]?.[rowId] ?? [];
      for (const m of members.filter((x, i) => members.indexOf(x) === i)) {
        out.push({ competitorId: m, subKey: se.key, rank, mark: typeof mark === 'number' ? mark : null });
      }
    }
  }
  return out;
}

/**
 * The spec plus any sub-events this match added from the event's own disciplines (a "Men ≤105kg"
 * set up in Setup). They take the spec-level result; "relay" in the name makes a relay. The
 * console, lock and stats all read them off the match, so a custom class ranks everywhere.
 */
export function withExtraSubEvents(spec: EventSpec, state: Pick<EventState, 'extraEvents'> | null | undefined): EventSpec {
  const have = new Set(spec.subEvents.map((se) => se.key));
  const extra = (state?.extraEvents ?? [])
    .filter((e) => e && typeof e.key === 'string' && typeof e.label === 'string' && !have.has(e.key) && (have.add(e.key), true))
    .map((e) => ({
      key: e.key, label: e.label,
      ...resultFields((DISCIPLINE_RESULT_TYPES as readonly string[]).includes(e.resultType as string) ? e.resultType : null),
      ...(/\brelay\b/i.test(e.label) ? { kind: 'relay' as const } : {}),
    }));
  return extra.length ? { ...spec, subEvents: [...spec.subEvents, ...extra] } : spec;
}
