import { describe, it, expect } from 'vitest';
import { deriveRecords, eventMedals, verdictsOf, type DeriveInput, type DerivableFixture, type DerivableParticipant } from './derive.js';

// These tests are the specification for what a locked result means. Every case
// here is one an institution could be asked to defend from a player's profile
// years after the championship folded.

const FIXTURE: DerivableFixture = {
  id: 'fx1',
  round: 'Final',
  status: 'completed',
  home_team_id: 'tA', away_team_id: 'tB',
  home_team_name: 'IIMB', away_team_name: 'IIMA',
  home_score: 3, away_score: 1,
  winner_team_id: 'tA',
  occurred_on: new Date('2026-08-16T00:00:00Z'),
  lock_version: 0,
  championship_id: 'champ1', championship_name: 'Inter-College 2026',
  sport_id: 'sp1', sport_name: 'Football', discipline_id: null, discipline_name: 'Mens',
  format_config: null,
  live_state: null,
};

const SQUAD: DerivableParticipant[] = [
  { user_id: 'u1', team_id: 'tA', organization_id: 'o1', competitor_id: null, name: 'Winner One' },
  { user_id: 'u2', team_id: 'tA', organization_id: 'o1', competitor_id: null, name: 'Winner Two' },
  { user_id: 'u3', team_id: 'tB', organization_id: 'o2', competitor_id: null, name: 'Loser One' },
];

const input = (fx: Partial<DerivableFixture> = {}, over: Partial<DeriveInput> = {}): DeriveInput => ({
  fixture: { ...FIXTURE, ...fx },
  participants: SQUAD,
  awards: [],
  ...over,
});

// ---------------------------------------------------------------------------

describe('verdictsOf · what a round settles', () => {
  it('a final decides gold and silver', () => {
    expect(verdictsOf(FIXTURE)).toEqual([
      { team_id: 'tA', kind: 'medal', medal: 'gold', placement: 'winner' },
      { team_id: 'tB', kind: 'medal', medal: 'silver', placement: 'runner_up' },
    ]);
  });

  it('a third-place playoff decides bronze, and fourth for the loser', () => {
    const v = verdictsOf({ ...FIXTURE, round: '3rd Place' });
    expect(v).toEqual([
      { team_id: 'tA', kind: 'medal', medal: 'bronze', placement: 'third_place' },
      { team_id: 'tB', kind: 'placement', placement: 'fourth_place' },
    ]);
  });

  // The single most important rule in this file. The standings engine awards a
  // "semi-finalist floor" to a team that WINS a quarter-final, because points
  // must accrue as the bracket unfolds. Copying that here would leave a
  // champion's permanent profile reading Quarter-finalist, Semi-finalist,
  // Runner-up AND Winner for one campaign.
  it('records only the eliminated side in earlier knockout rounds', () => {
    expect(verdictsOf({ ...FIXTURE, round: 'SF' })).toEqual([
      { team_id: 'tB', kind: 'placement', placement: 'semi_finalist' },
    ]);
    expect(verdictsOf({ ...FIXTURE, round: 'QF' })).toEqual([
      { team_id: 'tB', kind: 'placement', placement: 'quarter_finalist' },
    ]);
  });

  it('gives a semi-final winner nothing - the final decides them', () => {
    const v = verdictsOf({ ...FIXTURE, round: 'SF' });
    expect(v.some((x) => x.team_id === 'tA')).toBe(false);
  });

  it('settles nothing for a league fixture, an early round, or a bye', () => {
    expect(verdictsOf({ ...FIXTURE, round: 'League' })).toEqual([]);
    expect(verdictsOf({ ...FIXTURE, round: 'R16' })).toEqual([]);
    expect(verdictsOf({ ...FIXTURE, round: null })).toEqual([]);
    expect(verdictsOf({ ...FIXTURE, status: 'bye' })).toEqual([]);
  });

  it('settles nothing when no winner was declared', () => {
    expect(verdictsOf({ ...FIXTURE, winner_team_id: null })).toEqual([]);
  });

  it('still decides a final won by walkover', () => {
    const v = verdictsOf({ ...FIXTURE, status: 'walkover' });
    expect(v[0]).toMatchObject({ team_id: 'tA', medal: 'gold' });
  });
});

// ---------------------------------------------------------------------------

describe('deriveRecords · knockout medals fan out to the squad (J4-E4-S1)', () => {
  it('writes the squad row and one row per member', () => {
    const { achievements } = deriveRecords(input());

    const teamGold = achievements.filter((a) => a.team_id === 'tA' && a.medal === 'gold');
    expect(teamGold).toHaveLength(1);
    expect(teamGold[0].user_id).toBeNull();
    expect(teamGold[0].organization_id).toBe('o1');

    const memberGold = achievements.filter((a) => a.medal === 'gold' && a.user_id);
    expect(memberGold.map((a) => a.user_id).sort()).toEqual(['u1', 'u2']);
    // Attributed to the person, with a breadcrumb back to the squad - so the
    // medal survives the player transferring out of that team.
    expect(memberGold[0].detail.via_team_id).toBe('tA');
    expect(memberGold[0].team_id).toBeNull();
  });

  it('gives the losing squad silver, attributed to their own organisation', () => {
    const { achievements } = deriveRecords(input());
    const silver = achievements.filter((a) => a.medal === 'silver' && a.user_id === 'u3');
    expect(silver).toHaveLength(1);
    expect(silver[0].organization_id).toBe('o2');
  });

  it('titles a placement without inventing a medal', () => {
    const { achievements } = deriveRecords(input({ round: 'SF' }));
    const rows = achievements.filter((a) => a.kind === 'placement');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.medal).toBeNull();
      expect(r.title).toContain('Semi-finalist');
      expect(r.detail.placement).toBe('semi_finalist');
    }
    // Only the eliminated side - nobody from the winning squad.
    expect(rows.every((r) => r.user_id !== 'u1' && r.user_id !== 'u2')).toBe(true);
  });

  it('writes no achievement at all for a league fixture', () => {
    expect(deriveRecords(input({ round: 'League' })).achievements).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe('deriveRecords · the timeline (J4-E2-S1)', () => {
  it('writes exactly one entry per participant, whatever they won', () => {
    const { entries } = deriveRecords(input());
    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.user_id).sort()).toEqual(['u1', 'u2', 'u3']);
  });

  it('states the result from that person\'s own side', () => {
    const { entries } = deriveRecords(input());
    const winner = entries.find((e) => e.user_id === 'u1')!;
    const loser = entries.find((e) => e.user_id === 'u3')!;

    expect(winner.title).toBe('IIMB vs IIMA - Won');
    expect(winner.detail.outcome).toBe('won');
    // The same fixture, read from the other dressing room.
    expect(loser.title).toBe('IIMA vs IIMB - Lost');
    expect(loser.detail.outcome).toBe('lost');
    expect(loser.detail.opponent_name).toBe('IIMB');
  });

  it('carries medals as chips rather than as extra rows', () => {
    const { entries } = deriveRecords(input());
    const winner = entries.find((e) => e.user_id === 'u1')!;
    expect(winner.detail.chips).toEqual([
      expect.objectContaining({ kind: 'medal', medal: 'gold', title: 'Gold' }),
    ]);
  });

  it('marks a scored fixture as a result and an undecided one as participation', () => {
    expect(deriveRecords(input()).entries[0].kind).toBe('result');
    const drawn = deriveRecords(input({ winner_team_id: null, home_score: 2, away_score: 2 }));
    expect(drawn.entries[0].kind).toBe('result');
    expect(drawn.entries[0].detail.outcome).toBe('drew');
    const unscored = deriveRecords(input({ winner_team_id: null, home_score: null, away_score: null }));
    expect(unscored.entries[0].kind).toBe('participation');
  });

  it('denormalises the context so the entry survives the championship being deleted', () => {
    const { entries } = deriveRecords(input());
    expect(entries[0].detail).toMatchObject({
      sport: 'Football', discipline: 'Mens', championship_name: 'Inter-College 2026', team_name: 'IIMB',
    });
    expect(entries[0].organization_id).toBe('o1');
  });
});

// ---------------------------------------------------------------------------

describe('deriveRecords · awards (J4-E4-S2)', () => {
  const awards = [
    { recipient_user_id: 'u1', award_name: 'Player of the Match', award_type_code: 'player_of_the_match', award_type_label: 'Player of the Match' },
    { recipient_user_id: 'u2', award_name: 'POTM', award_type_code: null, award_type_label: null },
  ];

  it('records the catalogue code so the award is countable', () => {
    const { achievements } = deriveRecords(input({}, { awards }));
    const typed = achievements.find((a) => a.kind === 'award' && a.user_id === 'u1')!;
    expect(typed.detail.award_type_code).toBe('player_of_the_match');
    expect(typed.title).toContain('Player of the Match');
  });

  it('keeps free text exactly as typed, and refuses to guess a type for it', () => {
    const { achievements } = deriveRecords(input({}, { awards }));
    const free = achievements.find((a) => a.kind === 'award' && a.user_id === 'u2')!;
    expect(free.detail.award_type_code).toBeNull();
    expect(free.detail.award_name).toBe('POTM');
    expect(free.title).toContain('POTM');
  });

  it('shows the award as a chip on the recipient\'s timeline entry', () => {
    const { entries } = deriveRecords(input({}, { awards }));
    const u1 = entries.find((e) => e.user_id === 'u1')!;
    expect(u1.detail.chips).toContainEqual(expect.objectContaining({ kind: 'award', title: 'Player of the Match' }));
  });

  it('records an award for someone who is not a listed participant', () => {
    const { achievements } = deriveRecords(input({}, {
      awards: [{ recipient_user_id: 'guest', award_name: 'Fair Play', award_type_code: 'fair_play', award_type_label: 'Fair Play' }],
    }));
    const row = achievements.find((a) => a.user_id === 'guest')!;
    expect(row).toBeDefined();
    expect(row.organization_id).toBeNull();
  });

  it('gives a team award to every member of that team, and only them', () => {
    const { achievements, entries } = deriveRecords(input({}, {
      awards: [{ recipient_user_id: null, recipient_team_id: 'tA', award_name: 'Fair Play', award_type_code: 'fair_play', award_type_label: 'Fair Play' }],
    }));
    const rows = achievements.filter((a) => a.kind === 'award');
    expect(rows.map((a) => a.user_id)).toEqual(['u1', 'u2']);
    // A member's own row, not the team's: team_id stays null, the team is in detail.
    expect(rows.every((a) => a.team_id === null && a.detail.team_award === true && a.detail.award_team_id === 'tA')).toBe(true);
    const u3 = entries.find((e) => e.user_id === 'u3')!;
    expect(u3.detail.chips ?? []).not.toContainEqual(expect.objectContaining({ kind: 'award' }));
  });
});

// ---------------------------------------------------------------------------

describe('ranking events · medals per competitor (J4-E1-S3 + J4-E4-S1)', () => {
  const EVENT_FIXTURE: Partial<DerivableFixture> = {
    round: null,
    home_team_id: null, away_team_id: null,
    home_team_name: null, away_team_name: null,
    home_score: null, away_score: null,
    winner_team_id: null,
    sport_name: 'Swimming', discipline_name: '50m Freestyle',
    format_config: {
      scoring: {
        fixtureType: 'event', scoringMode: 'detailed',
        event: {
          subEvents: [{ key: 'r50', label: '50m Freestyle' }],
          result: { resultType: 'time', winnerIs: 'min', unit: 's', aggregate: 'medals', medalPoints: [5, 3, 1] },
        },
      },
    },
    live_state: {
      event: {
        participants: [
          { id: 'c1', name: 'Fast Swimmer', orgId: 'o1', marks: { r50: 24.1 } },
          { id: 'c2', name: 'Second Swimmer', orgId: 'o1', marks: { r50: 25.0 } },
          { id: 'c3', name: 'Third Swimmer', orgId: 'o2', marks: { r50: 26.2 } },
          { id: 'c4', name: 'Fourth Swimmer', orgId: 'o2', marks: { r50: 27.9 } },
        ],
      },
    },
  };

  const COMPETITORS: DerivableParticipant[] = [
    { user_id: 'su1', team_id: null, organization_id: 'o1', competitor_id: 'c1', name: 'Fast Swimmer' },
    { user_id: 'su3', team_id: null, organization_id: 'o2', competitor_id: 'c3', name: 'Third Swimmer' },
  ];

  it('ranks with the same function the console and standings use', () => {
    const medals = eventMedals({ ...FIXTURE, ...EVENT_FIXTURE } as DerivableFixture);
    expect(medals).toEqual([
      { competitor_id: 'c1', medal: 'gold', sub_event: '50m Freestyle' },
      { competitor_id: 'c2', medal: 'silver', sub_event: '50m Freestyle' },
      { competitor_id: 'c3', medal: 'bronze', sub_event: '50m Freestyle' },
    ]);
  });

  // Whole-sport relay: one row per institute, the swimmers who swam it ticked beside it.
  const RELAY_FIXTURE = {
    ...EVENT_FIXTURE,
    discipline_name: null,
    format_config: {
      scoring: {
        fixtureType: 'event', scoringMode: 'detailed',
        event: {
          subEvents: [{ key: 'relay4', label: "Men's 4x25m Freestyle Relay", kind: 'relay' }],
          result: { resultType: 'time', winnerIs: 'min', unit: 's', aggregate: 'medals', medalPoints: [5, 3, 1] },
        },
      },
    },
    live_state: {
      event: {
        participants: [
          { id: 'c1', name: 'Fast Swimmer', orgId: 'o1', marks: {} },
          { id: 'c3', name: 'Third Swimmer', orgId: 'o2', marks: {} },
          { id: 'relay:o1', name: 'O1 relay', orgId: 'o1', marks: { relay4: 61.2 } },
          { id: 'relay:o2', name: 'O2 relay', orgId: 'o2', marks: { relay4: 60.1 } },
        ],
        relayMembers: { relay4: { 'relay:o1': ['c1'], 'relay:o2': ['c3'] } },
      },
    },
  };

  it('gives every swimmer of a relay the team medal, and the relay row to nobody', () => {
    const { achievements } = deriveRecords(input(RELAY_FIXTURE, { participants: COMPETITORS }));
    expect(achievements.map((a) => ({ u: a.user_id, m: a.medal, t: a.title.split(',')[0] }))).toEqual([
      { u: 'su3', m: 'gold', t: "Gold - Men's 4x25m Freestyle Relay" },
      { u: 'su1', m: 'silver', t: "Silver - Men's 4x25m Freestyle Relay" },
    ]);
  });

  it('credits nobody for a relay whose swimmers were not ticked', () => {
    const fx = { ...RELAY_FIXTURE, live_state: { event: { ...RELAY_FIXTURE.live_state.event, relayMembers: {} } } };
    expect(deriveRecords(input(fx, { participants: COMPETITORS })).achievements).toEqual([]);
  });

  it('ranks a class added from the event setup, naming the medal after it', () => {
    const fx = {
      ...EVENT_FIXTURE, sport_name: 'Powerlifting', discipline_id: null, discipline_name: null,
      format_config: {},
      live_state: { event: {
        extraEvents: [{ key: 'disc-105', label: 'Men ≤105kg' }],
        participants: [
          { id: 'c1', name: 'Fast Swimmer', orgId: 'o1', category: 'disc-105', marks: { 'disc-105': 610 } },
          { id: 'c3', name: 'Third Swimmer', orgId: 'o2', category: 'disc-105', marks: { 'disc-105': 640 } },
        ],
      } },
    };
    const { achievements } = deriveRecords(input(fx, { participants: COMPETITORS }));
    expect(achievements.map((a) => [a.user_id, a.medal, a.title.split(',')[0]])).toEqual([
      ['su3', 'gold', 'Gold - Men ≤105kg'],
      ['su1', 'silver', 'Silver - Men ≤105kg'],
    ]);
  });

  it('awards a medal only to competitors matched to an account', () => {
    const { achievements } = deriveRecords(input(EVENT_FIXTURE, { participants: COMPETITORS }));
    // c2 took silver but matched no account - no achievement, and nothing invented.
    expect(achievements.map((a) => ({ u: a.user_id, m: a.medal }))).toEqual([
      { u: 'su1', m: 'gold' },
      { u: 'su3', m: 'bronze' },
    ]);
  });

  it('files a medal-winning competitor as a result even with no head-to-head outcome', () => {
    const { entries } = deriveRecords(input(EVENT_FIXTURE, { participants: COMPETITORS }));
    const gold = entries.find((e) => e.user_id === 'su1')!;
    // A race has no home/away pair for outcomeFor() to read, but a gold medal
    // still settled something for this swimmer - filing it as 'participation'
    // would make it indistinguishable from a heat nobody placed in.
    expect(gold.kind).toBe('result');
    expect(gold.detail.role).toBe('competitor');
    expect(gold.title).toBe('Swimming · 50m Freestyle');
    expect(gold.detail.chips).toEqual([
      expect.objectContaining({ medal: 'gold', title: 'Gold · 50m Freestyle' }),
    ]);
  });

  it('still files a competitor with no medal or placement chip as participation', () => {
    // A 9-swimmer field: c9 finishes 9th, outside the top-8 placement window
    // (see the placement-chip cap tests above), so gets no chip at all.
    const bigField: any = structuredClone(EVENT_FIXTURE);
    bigField.live_state.event.participants = Array.from({ length: 9 }, (_, i) => ({
      id: `c${i + 1}`, name: `Swimmer ${i + 1}`, orgId: 'o1', marks: { r50: 24 + i },
    }));
    const last = { user_id: 'su9', team_id: null, organization_id: 'o1', competitor_id: 'c9', name: 'Swimmer 9' };
    const { entries } = deriveRecords(input(bigField, { participants: [last] }));
    expect(entries.find((e) => e.user_id === 'su9')!.kind).toBe('participation');
  });

  it('awards no per-athlete medal when the event totals marks into a team score', () => {
    const cfg: any = structuredClone(EVENT_FIXTURE.format_config);
    cfg.scoring.event.result.aggregate = 'sumBest';
    expect(eventMedals({ ...FIXTURE, ...EVENT_FIXTURE, format_config: cfg } as DerivableFixture)).toEqual([]);
  });

  it('a named discipline running all classes medals in each class picked on the match', () => {
    const medals = eventMedals({
      ...FIXTURE, sport_name: 'Powerlifting', discipline_id: 'd-women', discipline_name: 'Women',
      format_config: { subEventScope: 'all' },
      live_state: { event: {
        extraEvents: [{ key: 'c57', label: '57kg' }, { key: 'c63', label: '63kg' }],
        participants: [
          { id: 'a', name: 'A', orgId: 'o1', marks: { c57: 200 } },
          { id: 'b', name: 'B', orgId: 'o2', marks: { c63: 260 } },
        ],
      } },
    } as DerivableFixture);
    expect(medals.map((m) => [m.competitor_id, m.medal, m.sub_event])).toEqual([['a', 'gold', '57kg'], ['b', 'gold', '63kg']]);
  });

  it('a race picked from setup ranks by its own type: a throw is highest-wins in athletics', () => {
    const medals = eventMedals({
      ...FIXTURE, sport_name: 'Athletics', discipline_id: 'd-men', discipline_name: 'Men',
      format_config: { subEventScope: 'all' },
      live_state: { event: {
        extraEvents: [{ key: 'jav', label: 'Javelin', resultType: 'distance' }],
        participants: [
          { id: 'short', name: 'Short', orgId: 'o1', marks: { jav: 30 } },
          { id: 'long', name: 'Long', orgId: 'o2', marks: { jav: 55 } },
        ],
      } },
    } as DerivableFixture);
    expect(medals.find((m) => m.medal === 'gold')?.competitor_id).toBe('long');
  });

  it('is inert on a fixture with no event spec or no competitors', () => {
    expect(eventMedals(FIXTURE)).toEqual([]);
    expect(eventMedals({ ...FIXTURE, ...EVENT_FIXTURE, live_state: { event: { participants: [] } } } as DerivableFixture)).toEqual([]);
  });

  it('honours the shared-place tie rule rather than inventing a tiebreak', () => {
    const tied: any = structuredClone(EVENT_FIXTURE.live_state);
    tied.event.participants[1].marks.r50 = 24.1; // dead heat for first
    const medals = eventMedals({ ...FIXTURE, ...EVENT_FIXTURE, live_state: tied } as DerivableFixture);
    // Two golds, no silver - the same 1-2-2-4 rule the medal tally already applies.
    expect(medals.filter((m) => m.medal === 'gold')).toHaveLength(2);
    expect(medals.some((m) => m.medal === 'silver')).toBe(false);
    expect(medals.filter((m) => m.medal === 'bronze')).toHaveLength(1);
  });

  it("falls back to the sport's seeded template when a discipline never stored one", () => {
    // Creating a discipline never writes format_config.scoring - this is the only
    // spec that has ever actually existed for these fixtures in real use.
    // m400 is a TIME (seconds) - the seeded template's per-sub-event winnerIs is
    // what makes the FASTER (lower) mark win, not the higher one.
    const fx: DerivableFixture = {
      ...FIXTURE, ...EVENT_FIXTURE,
      sport_name: 'Athletics', discipline_id: null, discipline_name: null,
      format_config: null,
      live_state: { event: { participants: [
        { id: 'c1', name: 'A', orgId: 'o1', marks: { m400: 400 } },
        { id: 'c2', name: 'B', orgId: 'o1', marks: { m400: 350 } },
      ] } },
    };
    expect(eventMedals(fx)).toEqual([
      { competitor_id: 'c2', medal: 'gold', sub_event: "Men's 400m" },
      { competitor_id: 'c1', medal: 'silver', sub_event: "Men's 400m" },
    ]);
  });

  it('ranks a named athletics track discipline by the FASTER time, not the higher number', () => {
    // The exact bug reported live: a "400m" discipline (matched back to the
    // template's "Men's 400m" sub-event by name) was ranking on the raw number,
    // so a slower 46s beat a faster 40s. Athletics' sub-events each carry their
    // own resultType/winnerIs precisely because the sport mixes a time (this)
    // with a distance (long jump/shot put below) in one template.
    const fx: DerivableFixture = {
      ...FIXTURE, ...EVENT_FIXTURE,
      sport_name: 'Athletics', discipline_id: 'disc-400m', discipline_name: '400m',
      format_config: null,
      live_state: { event: { participants: [
        { id: 'c1', name: 'Slower', orgId: 'o1', marks: { 'disc-400m': 46 } },
        { id: 'c2', name: 'Faster', orgId: 'o2', marks: { 'disc-400m': 40 } },
      ] } },
    };
    expect(eventMedals(fx)).toEqual([
      { competitor_id: 'c2', medal: 'gold', sub_event: '400m' },
      { competitor_id: 'c1', medal: 'silver', sub_event: '400m' },
    ]);
  });

  it('ranks a named athletics field discipline by the LONGER distance', () => {
    const fx: DerivableFixture = {
      ...FIXTURE, ...EVENT_FIXTURE,
      sport_name: 'Athletics', discipline_id: 'disc-lj', discipline_name: 'Long Jump',
      format_config: null,
      live_state: { event: { participants: [
        { id: 'c1', name: 'Shorter', orgId: 'o1', marks: { 'disc-lj': 5.2 } },
        { id: 'c2', name: 'Longer', orgId: 'o2', marks: { 'disc-lj': 6.1 } },
      ] } },
    };
    expect(eventMedals(fx)).toEqual([
      { competitor_id: 'c2', medal: 'gold', sub_event: 'Long Jump' },
      { competitor_id: 'c1', medal: 'silver', sub_event: 'Long Jump' },
    ]);
  });

  it('locks every competitor to a named discipline\'s own category, not the sport\'s full list', () => {
    const fx: DerivableFixture = {
      ...FIXTURE, ...EVENT_FIXTURE,
      sport_name: 'Powerlifting', discipline_id: 'disc-66kg', discipline_name: '66kg',
      format_config: null,
      live_state: { event: { participants: [
        { id: 'c1', name: 'Lifter A', orgId: 'o1', marks: { 'disc-66kg': 120 } },
        { id: 'c2', name: 'Lifter B', orgId: 'o2', marks: { 'disc-66kg': 110 } },
        // Filed under the sport's own category key rather than the discipline's -
        // stale or mis-saved data - and correctly invisible to this ranking.
        { id: 'c3', name: 'Lifter C', orgId: 'o3', marks: { m63: 999 } },
      ] } },
    };
    expect(eventMedals(fx)).toEqual([
      { competitor_id: 'c1', medal: 'gold', sub_event: '66kg' },
      { competitor_id: 'c2', medal: 'silver', sub_event: '66kg' },
    ]);
  });

  it('leaves the full category list untouched for "Whole sport" (no named discipline)', () => {
    const fx: DerivableFixture = {
      ...FIXTURE, ...EVENT_FIXTURE,
      sport_name: 'Powerlifting', discipline_id: null, discipline_name: null,
      format_config: null,
      live_state: { event: { participants: [
        { id: 'c1', name: 'Lifter A', orgId: 'o1', marks: { m63: 120 } },
        { id: 'c2', name: 'Lifter B', orgId: 'o2', marks: { m74: 140 } },
      ] } },
    };
    // Each alone in their own class - both take gold, ranked separately per class.
    expect(eventMedals(fx)).toEqual([
      { competitor_id: 'c1', medal: 'gold', sub_event: 'Men ≤63kg' },
      { competitor_id: 'c2', medal: 'gold', sub_event: 'Men ≤74kg' },
    ]);
  });

  it('collapses to one category for a named discipline even on a grid sport (no pickOne)', () => {
    // Swimming has no pickOne - a swimmer can enter several races in one sitting -
    // but "100m Backstroke" as its own discipline still means there is only one
    // race here, the same as a named weight class on a pickOne sport.
    const fx: DerivableFixture = {
      ...FIXTURE, ...EVENT_FIXTURE,
      sport_name: 'Swimming', discipline_id: 'disc-100bk', discipline_name: '100m Backstroke',
      format_config: null,
      live_state: { event: { participants: [
        { id: 'c1', name: 'Swimmer A', orgId: 'o1', marks: { 'disc-100bk': 60.1 } },
        { id: 'c2', name: 'Swimmer B', orgId: 'o2', marks: { 'disc-100bk': 62.4 } },
        // Filed under one of the sport's generic race keys rather than the
        // discipline's own - correctly invisible to this ranking.
        { id: 'c3', name: 'Swimmer C', orgId: 'o3', marks: { m25bk: 0.1 } },
      ] } },
    };
    expect(eventMedals(fx)).toEqual([
      { competitor_id: 'c1', medal: 'gold', sub_event: '100m Backstroke' },
      { competitor_id: 'c2', medal: 'silver', sub_event: '100m Backstroke' },
    ]);
  });

  it('gives an off-podium finisher a placement chip instead of nothing', () => {
    const withFourth: DerivableParticipant[] = [
      ...COMPETITORS,
      { user_id: 'su4', team_id: null, organization_id: 'o2', competitor_id: 'c4', name: 'Fourth Swimmer' },
    ];
    const { achievements, entries } = deriveRecords(input(EVENT_FIXTURE, { participants: withFourth }));
    const fourth = achievements.find((a) => a.user_id === 'su4')!;
    expect(fourth.kind).toBe('placement');
    expect(fourth.medal).toBeNull();
    expect(fourth.title).toBe('Finalist - 4th place - 50m Freestyle, Inter-College 2026');

    const entry = entries.find((e) => e.user_id === 'su4')!;
    expect(entry.detail.chips).toEqual([
      expect.objectContaining({ kind: 'placement', title: '4th place · 50m Freestyle' }),
    ]);
  });

  it('says nothing for a finish outside the top 8 - nobody wants "37th place" on their timeline', () => {
    const bigField: any = structuredClone(EVENT_FIXTURE);
    bigField.live_state.event.participants = Array.from({ length: 9 }, (_, i) => ({
      id: `c${i + 1}`, name: `Swimmer ${i + 1}`, orgId: 'o1', marks: { r50: 24 + i },
    }));
    const last = { user_id: 'su9', team_id: null, organization_id: 'o1', competitor_id: 'c9', name: 'Swimmer 9' };
    const { achievements } = deriveRecords(input(bigField, { participants: [last] }));
    expect(achievements).toHaveLength(0);
  });

  it('calls everyone off the podium in an athletics final a finalist, 9th and beyond included', () => {
    const final: any = structuredClone(EVENT_FIXTURE);
    final.live_state = { athletics: { ranks: [
      { competitor_id: 'c1', rank: 1, sub_event: 'Long Jump' },
      { competitor_id: 'c10', rank: 10, sub_event: 'Long Jump' },
    ] } };
    const ten = { user_id: 'su10', team_id: null, organization_id: 'o1', competitor_id: 'c10', name: 'Jumper 10' };
    const { achievements } = deriveRecords(input(final, { participants: [ten] }));
    expect(achievements).toEqual([expect.objectContaining({
      kind: 'placement', medal: null, title: expect.stringMatching(/^Finalist - 10th place - Long Jump/),
      detail: expect.objectContaining({ finalist: true, rank: 10 }),
    })]);
  });
});

describe('the default "Team ranking" console · medals per org (J4-E4-S1)', () => {
  // EventRankingConsole ranks orgs, not competitors - live_state.eventRanking.rows,
  // no marks, no competitor id. resolveFixtureParticipants turns each placed org's
  // one entrant (squad_max is 1 for an individual discipline) into a participant
  // carrying that org's id, so deriveRecords matches on organization_id instead.
  const RANKING_FIXTURE: Partial<DerivableFixture> = {
    round: 'Event', home_team_id: null, away_team_id: null,
    home_team_name: null, away_team_name: null, home_score: null, away_score: null,
    winner_team_id: null, sport_name: 'Athletics', discipline_name: '400m',
    live_state: { eventRanking: { rows: [
      { orgId: 'o1', place: 1 }, { orgId: 'o2', place: 2 }, { orgId: 'o3', place: 3 }, { orgId: 'o4', place: null },
    ] } },
  };

  const ENTRANTS: DerivableParticipant[] = [
    { user_id: 'a1', team_id: 'tA', organization_id: 'o1', competitor_id: null, name: 'First Runner' },
    { user_id: 'a2', team_id: 'tB', organization_id: 'o2', competitor_id: null, name: 'Second Runner' },
    // o3's entrant never matched an account - nothing to award.
    { user_id: 'a4', team_id: 'tD', organization_id: 'o4', competitor_id: null, name: 'Unplaced Runner' },
  ];

  it('awards gold/silver/bronze to the placed orgs\' resolved entrants', () => {
    const { achievements } = deriveRecords(input(RANKING_FIXTURE, { participants: ENTRANTS }));
    expect(achievements.map((a) => ({ u: a.user_id, m: a.medal }))).toEqual([
      { u: 'a1', m: 'gold' },
      { u: 'a2', m: 'silver' },
    ]);
  });

  // achievements_subject_check: a row must have exactly one of user_id/team_id,
  // never both - the DB constraint that caught this in production when it wasn't.
  it('never sets team_id alongside user_id - a person\'s medal, not a squad\'s', () => {
    const { achievements } = deriveRecords(input(RANKING_FIXTURE, { participants: ENTRANTS }));
    for (const a of achievements) {
      expect((a.user_id != null) !== (a.team_id != null)).toBe(true);
    }
  });

  it('does not invent a medal for an org whose entrant never resolved to an account', () => {
    const { achievements } = deriveRecords(input(RANKING_FIXTURE, { participants: ENTRANTS }));
    expect(achievements.some((a) => a.organization_id === 'o3')).toBe(false);
  });

  it('awards nothing to an org with no place recorded', () => {
    const { achievements } = deriveRecords(input(RANKING_FIXTURE, { participants: ENTRANTS }));
    expect(achievements.some((a) => a.user_id === 'a4')).toBe(false);
  });

  it('gives an off-podium org a placement chip too', () => {
    const fourthPlaced: Partial<DerivableFixture> = {
      ...RANKING_FIXTURE,
      live_state: { eventRanking: { rows: [
        { orgId: 'o1', place: 1 }, { orgId: 'o2', place: 2 }, { orgId: 'o3', place: 3 }, { orgId: 'o4', place: 4 },
      ] } },
    };
    const { achievements } = deriveRecords(input(fourthPlaced, { participants: ENTRANTS }));
    const fourth = achievements.find((a) => a.user_id === 'a4')!;
    expect(fourth.kind).toBe('placement');
    expect(fourth.medal).toBeNull();
    expect(fourth.title).toContain('4th place');
  });

  it('says nothing for an org finishing outside the top 8', () => {
    const farBack: Partial<DerivableFixture> = {
      ...RANKING_FIXTURE,
      live_state: { eventRanking: { rows: [{ orgId: 'o4', place: 9 }] } },
    };
    const { achievements } = deriveRecords(input(farBack, { participants: ENTRANTS }));
    expect(achievements.some((a) => a.user_id === 'a4')).toBe(false);
  });

  it('is inert on an ordinary knockout fixture with no eventRanking data', () => {
    // The default FIXTURE/SQUAD already produce a gold+silver pair via verdictsOf -
    // this section must add nothing on top of that when live_state carries no
    // eventRanking rows at all.
    expect(deriveRecords(input()).achievements.filter((a) => a.medal)).toHaveLength(5);
  });

  it('never awards both an org medal and a per-athlete medal for the same result', () => {
    // A fixture scored through BOTH consoles at different points (the bug this
    // guards against): the org-level rows from an earlier "Team ranking" save
    // are still sitting in live_state alongside a later detailed per-athlete
    // save. The per-athlete data must win outright - not just take priority
    // per person, but suppress block 2b entirely for this fixture.
    const both: Partial<DerivableFixture> = {
      ...RANKING_FIXTURE,
      sport_name: 'Swimming',
      format_config: {
        scoring: {
          fixtureType: 'event', scoringMode: 'detailed',
          event: {
            subEvents: [{ key: 'r50', label: '50m Freestyle' }],
            result: { resultType: 'time', winnerIs: 'min', unit: 's', aggregate: 'medals', medalPoints: [5, 3, 1] },
          },
        },
      },
      live_state: {
        eventRanking: (RANKING_FIXTURE.live_state as any).eventRanking, // stale, from an earlier save
        event: { participants: [
          { id: 'c1', name: 'First Runner', orgId: 'o2', marks: { r50: 24.1 } },
          { id: 'c2', name: 'Second Runner', orgId: 'o1', marks: { r50: 25.0 } },
        ] },
      },
    };
    const swimmers: DerivableParticipant[] = [
      { user_id: 'a1', team_id: 'tA', organization_id: 'o1', competitor_id: 'c2', name: 'First Runner' },
      { user_id: 'a2', team_id: 'tB', organization_id: 'o2', competitor_id: 'c1', name: 'Second Runner' },
    ];
    const { achievements } = deriveRecords(input(both, { participants: swimmers }));
    const medals = achievements.filter((a) => a.medal);
    // Exactly one medal per swimmer - never two - and ranked by their actual
    // time (a1's org placed 1st in the stale org rows, but a1 the SWIMMER was
    // slower, so the per-athlete result correctly gives them silver, not gold.
    expect(medals).toHaveLength(2);
    expect(medals.map((a) => ({ u: a.user_id, m: a.medal }))).toEqual([
      { u: 'a2', m: 'gold' },
      { u: 'a1', m: 'silver' },
    ]);
  });
});

describe('deriveRecords · a team tie with named players', () => {
  // Rubber 1: u1 beats u3. Rubber 2: u2 + u1 lose to u3 + u4. Rubber 3 skipped.
  const TIE_SQUAD: DerivableParticipant[] = [
    ...SQUAD,
    { user_id: 'u4', team_id: 'tB', organization_id: 'o2', competitor_id: null, name: 'Loser Two' },
    { user_id: 'u5', team_id: 'tA', organization_id: 'o1', competitor_id: null, name: 'Bench' },
  ];
  const tie = {
    tie: {
      activeRubber: 2,
      rubbers: [
        { key: 'ms', label: "Men's Singles", winner: 'A', status: 'completed', state: {}, lineup: { A: ['u1'], B: ['u3'] } },
        { key: 'md', label: "Men's Doubles", winner: 'B', status: 'completed', state: {}, lineup: { A: ['u2', 'u1'], B: ['u3', 'u4'] } },
        { key: 'xd', label: 'Mixed Doubles', winner: 'A', status: 'completed', state: {}, lineupSkipped: true },
      ],
    },
  };
  const out = deriveRecords(input(
    { sport_name: 'Table Tennis', discipline_entry_type: 'team', live_state: tie, home_score: 2, away_score: 1 },
    { participants: TIE_SQUAD },
  ));

  it('files one entry per rubber played, with that rubber’s own result', () => {
    const mine = (u: string) => out.entries.filter((e) => e.user_id === u).map((e) => [e.title, e.detail.outcome]);
    expect(mine('u1')).toEqual([
      ["Men's Singles: IIMB vs IIMA - Won", 'won'],
      ["Men's Doubles: IIMB vs IIMA - Lost", 'lost'],
    ]);
    expect(mine('u3')).toEqual([
      ["Men's Singles: IIMA vs IIMB - Lost", 'lost'],
      ["Men's Doubles: IIMA vs IIMB - Won", 'won'],
    ]);
  });

  it('gives nothing to a squad member who played no rubber, or for a skipped rubber', () => {
    expect(out.entries.some((e) => e.user_id === 'u5')).toBe(false);
    expect(out.entries).toHaveLength(6);
  });

  it('records partner, opponents and singles/doubles - the head-to-head source', () => {
    const md = out.entries.find((e) => e.user_id === 'u2')!;
    expect(md.detail).toMatchObject({
      position: 'doubles', partner_user_id: 'u1', partner_name: 'Winner One',
      opponent_user_ids: ['u3', 'u4'], opponent_names: ['Loser One', 'Loser Two'],
      rubber_key: 'md', tie_score: '2-1',
    });
  });

  it('puts the medal chip on a player’s first entry only', () => {
    const chips = out.entries.filter((e) => e.user_id === 'u1').map((e) => (e.detail.chips as unknown[]).length);
    expect(chips).toEqual([1, 0]);
  });

  it('leaves a tie with no players named on the old per-squad path', () => {
    const old = { tie: { ...tie.tie, rubbers: tie.tie.rubbers.map(({ lineup: _l, lineupSkipped: _s, ...r }) => r) } };
    const legacy = deriveRecords(input({ sport_name: 'Table Tennis', live_state: old }, { participants: TIE_SQUAD }));
    expect(legacy.entries).toHaveLength(TIE_SQUAD.length);
  });
});

describe('a match settled on penalties', () => {
  const live_state = { rally: [
    { t: 'penaltyKick', side: 'A', scored: true }, { t: 'penaltyKick', side: 'B', scored: false },
    { t: 'penaltyKick', side: 'A', scored: true }, { t: 'penaltyKick', side: 'B', scored: true },
    { t: 'end', outcome: 'win', winner: 'A', reason: 'penalties' },
  ] };
  const { entries } = deriveRecords(input({ home_score: 2, away_score: 2, live_state }));

  it('says how it was won, each side reading its own kicks first', () => {
    expect(entries.find((e) => e.user_id === 'u1')?.title).toBe('IIMB vs IIMA - Won 2-1 on penalties');
    expect(entries.find((e) => e.user_id === 'u3')?.title).toBe('IIMA vs IIMB - Lost 1-2 on penalties');
  });

  it('carries the shoot-out beside the level score', () => {
    expect((entries[0].detail as { score?: string }).score).toBe('2-2 (2-1 pens)');
  });
});

describe('a kho kho match settled beyond the score', () => {
  const settled = (reason: 'minimum_chase' | 'innings', home: number, away: number) => deriveRecords(input({
    home_score: home, away_score: away,
    live_state: { rally: [{ t: 'end', outcome: 'win', winner: 'A', reason }] },
  })).entries;

  it('says it was won on minimum chase, beside the level score', () => {
    const entries = settled('minimum_chase', 8, 8);
    expect(entries.find((e) => e.user_id === 'u1')?.title).toBe('IIMB vs IIMA - Won on minimum chase');
    expect(entries.find((e) => e.user_id === 'u3')?.title).toBe('IIMA vs IIMB - Lost on minimum chase');
    expect((entries[0].detail as { score?: string }).score).toBe('8-8 (min. chase)');
  });

  it('says it was won by an innings', () => {
    const entries = settled('innings', 12, 5);
    expect(entries.find((e) => e.user_id === 'u1')?.title).toBe('IIMB vs IIMA - Won by an innings');
    expect((entries[0].detail as { score?: string }).score).toBe('12-5 (by an innings)');
  });
});
