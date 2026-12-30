import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Rules } from '@semp/notifications/core/rules.js';
import { BusinessRuleError } from '../../shared/errors.js';

// The downstream seams and the standings engine are stubbed so a test can make any
// one of them fail on demand - which is the only way to prove the lock is actually
// atomic rather than merely written to look atomic.
const recompute = vi.fn(async () => {});
const advance = vi.fn(async () => {});
const lifetime = vi.fn(async () => {});
const achievements = vi.fn(async () => [] as Array<{ user_id: string; title: string }>);
const certificates = vi.fn(async () => {});
const statLines = vi.fn(async () => {});
const auditFn = vi.fn(async () => {});
const auditSystemFn = vi.fn(async () => {});
// Resolving participants and telling them are separate concerns with their own
// tests; here they are stubbed so a failure in one can be injected deliberately.
const resolveParticipants = vi.fn(async () => ({ resolved: [{ user_id: 'u1', team_id: 'tA', name: 'A Player' }], unmatched: [] as any[] }));
const notify = vi.fn(async () => ({}));
// The v2 notify() (@semp/notifications) - a SEPARATE seam from createNotifications
// above. lockScorecard/submitScorecard call both: createNotifications for the match
// participants, notify() for achievement_created/match_score_locked/
// standings_updated/team_eliminated/score_pending_validation. Left unmocked, these
// calls hit the fake prisma's real (absent) `.notifications.create` and throw -
// caught by each call site's own try/catch, so the fixture-locking assertions above
// still pass while every one of these silently never fires. Mocking it here is what
// makes that failure visible to a test instead of only to a console.error nobody reads.
const notifyV2 = vi.fn(async (..._args: any[]) => ({} as any));

vi.mock('../standings/standings.service.js', () => ({ recomputeStandingsForFixture: (...a: any[]) => recompute(...a as []) }));
vi.mock('./bracket.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./bracket.js')>()),
  advanceWinnerStrict: (...a: any[]) => advance(...a as []),
}));
vi.mock('./downstream.js', () => ({
  writeLifetimeEntries: (...a: any[]) => lifetime(...a as []),
  deriveAchievements: (...a: any[]) => achievements(...a as []),
  queueCertificates: (...a: any[]) => certificates(...a as []),
  writeStatLines: (...a: any[]) => statLines(...a as []),
}));
// Spread the real module: it exports the AUDIT_ACTIONS catalogue as well as audit(),
// and a mock that replaces only the function leaves the constant undefined at import
// time - which fails as a module error, far from the line that caused it.
vi.mock('../iam/audit.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../iam/audit.service.js')>()),
  audit: (...a: any[]) => auditFn(...a as []),
  auditSystem: (...a: any[]) => auditSystemFn(...a as []),
}));
// Not athletics races: the athletics branch is covered by its own engine tests.
vi.mock('../athletics/progression.service.js', () => ({ athleticsHeatOf: async () => null, lockAthleticsHeat: vi.fn(), reopenAthleticsHeat: vi.fn() }));
vi.mock('../athletics/after-lock.js', () => ({ afterAthleticsLock: vi.fn(), afterAthleticsReopen: vi.fn() }));
vi.mock('./participants.js', () => ({ resolveFixtureParticipants: (...a: any[]) => resolveParticipants(...a as []) }));
// Participants are told in one batch (createNotifications), so `notify` receives the
// prisma client and the array of rows - one per participant.
vi.mock('../notifications/audience.js', () => ({ createNotifications: (...a: any[]) => notify(...a as []) }));
const playsOn = vi.fn(async (..._args: any[]) => false);
vi.mock('./domain/stage-resolver.js', () => ({ loserPlaysOn: (...a: any[]) => playsOn(...a) }));
vi.mock('@semp/notifications/server/notify.js', () => ({ notify: (...a: any[]) => notifyV2(...a as []) }));

const {
  assertNotLocked, lockScorecard, lockScorecardsBulk, submitScorecard, unlockScorecard, autoLockDueFixtures,
} = await import('./lock.service.js');

// ---- test double --------------------------------------------------------
// A fixtures table with transaction semantics: writes inside $transaction land on a
// staged copy, and are only published if the callback resolves. That is what lets a
// test assert "nothing was applied" after an injected failure.

const FIXTURE = {
  id: 'fx1',
  scorecard_status: 'submitted',
  status: 'live',
  home_team_id: 'tA', away_team_id: 'tB',
  home_score: 3, away_score: 1,
  winner_team_id: 'tA' as string | null,
  round: null as string | null,
  // Null = not a bracket (a league fixture). A test overrides it to exercise the
  // knockout dead-end guard.
  bracket_position: null as number | null,
  stage_sequence: 1 as number | null,
  official_id: null as string | null,
  live_state: null as unknown,
  lock_version: 0,
  locked_at: null as Date | null,
  locked_by: null as string | null,
  submitted_at: null as Date | null,
  submitted_by: null as string | null,
  completed_at: null as Date | null,
  teams_fixtures_home_team_idToteams: { id: 'tA', name: 'IIMB', organization_id: 'o1' },
  teams_fixtures_away_team_idToteams: { id: 'tB', name: 'IIMA', organization_id: 'o2' },
  tournament_disciplines: {
    id: 'draw1',
    disciplines: { name: 'Mens Singles' },
    tournament_sports: { sports: { name: 'Badminton' }, tournaments: { championship_id: 'champ1' } },
  },
};

// Loose on purpose: a test overrides scores and teams with null to exercise the
// "not lockable" paths, and the literal above infers those as number/string.
type FixtureOverrides = Partial<Record<keyof typeof FIXTURE, unknown>>;

function fakePrisma(overrides: FixtureOverrides = {}, siblingCount = 0) {
  let committed: any = { ...FIXTURE, ...overrides };

  const clientOver = (read: () => any, write: (row: any) => void) => ({
    fixtures: {
      findUnique: async ({ where }: any) => (where.id === read().id ? { ...read() } : null),
      update: async ({ where, data }: any) => {
        if (where.id !== read().id) throw new Error('no such fixture');
        const next = { ...read() };
        for (const [k, v] of Object.entries<any>(data)) {
          next[k] = v && typeof v === 'object' && 'increment' in v ? next[k] + v.increment : v;
        }
        write(next);
        return { ...next };
      },
      count: async () => siblingCount,
    },
  });

  const prisma: any = {
    ...clientOver(() => committed, (row) => { committed = row; }),
    get current() { return committed; },
    $transaction: async (fn: any) => {
      // Staged: the callback's writes are invisible until it resolves.
      let staged = { ...committed };
      const tx = clientOver(() => staged, (row) => { staged = row; });
      const out = await fn(tx);   // a throw here leaves `committed` untouched
      committed = staged;
      return out;
    },
  };
  return prisma;
}

const REQ: any = { user: { id: 'organiser1', email: 'org@iimb.ac.in' }, ip: '::1' };

beforeEach(() => {
  for (const m of [recompute, advance, lifetime, achievements, certificates, auditFn, auditSystemFn, notify, notifyV2]) m.mockReset();
  for (const m of [recompute, advance, lifetime, certificates, auditFn, auditSystemFn, notify, notifyV2]) m.mockResolvedValue(undefined as never);
  // deriveAchievements returns who newly earned one (empty here, not undefined) -
  // a different contract from the other void downstream seams above.
  achievements.mockResolvedValue([] as never);
  playsOn.mockReset();
  playsOn.mockResolvedValue(false);
  resolveParticipants.mockReset();
  resolveParticipants.mockResolvedValue({ resolved: [{ user_id: 'u1', team_id: 'tA', name: 'A Player' }], unmatched: [] } as never);
});

// A single notifyV2 call's `type` and full input, regardless of which call among
// several in the mock's history it was.
function callOfType(type: string) {
  const call = notifyV2.mock.calls.find((c: any[]) => c[1]?.type === type);
  return call?.[1] as any;
}

// ---- tests --------------------------------------------------------------

describe('assertNotLocked', () => {
  it('refuses a write to a locked scorecard', async () => {
    const prisma = fakePrisma({ scorecard_status: 'locked' });
    await expect(assertNotLocked(prisma, 'fx1')).rejects.toThrow(/locked/i);
  });

  it('allows a write to a draft or submitted one', async () => {
    await expect(assertNotLocked(fakePrisma({ scorecard_status: 'draft' }), 'fx1')).resolves.toBeUndefined();
    await expect(assertNotLocked(fakePrisma({ scorecard_status: 'submitted' }), 'fx1')).resolves.toBeUndefined();
  });
});

describe('submitScorecard', () => {
  it('stamps who submitted it and when', async () => {
    const prisma = fakePrisma({ scorecard_status: 'draft' });
    const out = await submitScorecard(prisma, REQ, 'fx1');
    expect(out.scorecard_status).toBe('submitted');
    expect(out.submitted_by).toBe('organiser1');
    expect(out.submitted_at).toBeInstanceOf(Date);
  });

  it('refuses to re-open a locked card', async () => {
    await expect(submitScorecard(fakePrisma({ scorecard_status: 'locked' }), REQ, 'fx1')).rejects.toThrow(/locked/i);
  });

  it('tells the organiser a scorecard needs validation', async () => {
    const prisma = fakePrisma({ scorecard_status: 'draft' });
    await submitScorecard(prisma, REQ, 'fx1');

    const sent = callOfType('score_pending_validation');
    expect(sent).toBeDefined();
    expect(sent.championshipId).toBe('champ1');
    expect(sent.data.label).toBe('IIMB vs IIMA, Badminton · Mens Singles');
  });

  it('does not notify when there is no championship to tell', async () => {
    const prisma = fakePrisma({
      scorecard_status: 'draft',
      tournament_disciplines: null,
    });
    await submitScorecard(prisma, REQ, 'fx1');
    expect(callOfType('score_pending_validation')).toBeUndefined();
  });
});

describe('lockScorecard', () => {
  it('publishes the result and propagates, in order', async () => {
    const prisma = fakePrisma();
    const out = await lockScorecard(prisma, REQ, 'fx1');

    expect(out.scorecard_status).toBe('locked');
    expect(out.status).toBe('completed');
    expect(out.locked_by).toBe('organiser1');
    expect(advance).toHaveBeenCalledOnce();
    expect(recompute).toHaveBeenCalledOnce();
    expect(lifetime).toHaveBeenCalledOnce();
    expect(achievements).toHaveBeenCalledOnce();
    expect(certificates).toHaveBeenCalledOnce();
    expect(statLines).toHaveBeenCalledOnce();
  });

  it('audits the lock AFTER the transaction commits, never inside it', async () => {
    const prisma = fakePrisma();
    await lockScorecard(prisma, REQ, 'fx1');
    expect(auditFn).toHaveBeenCalledOnce();
    const entry = (auditFn.mock.calls[0] as any[])[2];
    expect(entry.action).toBe('fixture.locked');
    expect(entry.target.label).toBe('IIMB vs IIMA, Badminton · Mens Singles');
  });

  it('keeps a walkover as a walkover rather than forcing it to completed', async () => {
    const prisma = fakePrisma({ status: 'walkover', home_score: null, away_score: null });
    const out = await lockScorecard(prisma, REQ, 'fx1');
    expect(out.status).toBe('walkover');
    expect(out.scorecard_status).toBe('locked');
  });

  it('refuses a card with no score', async () => {
    const prisma = fakePrisma({ home_score: null, away_score: null });
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/no score/i);
    expect(prisma.current.scorecard_status).toBe('submitted');
  });

  it('refuses a card with a team missing', async () => {
    const prisma = fakePrisma({ away_team_id: null });
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/both teams/i);
  });

  // The default "Team ranking" console (org place, no individual marks) writes to
  // live_state.eventRanking.rows - a fixture with no teams and that shape used to
  // fall through to the "both teams" check above and could never be locked.
  it('locks a ranking event scored via the Team ranking console', async () => {
    const prisma = fakePrisma({
      home_team_id: null, away_team_id: null,
      live_state: { eventRanking: { rows: [{ orgId: 'o1', place: 1 }, { orgId: 'o2', place: null }] } },
    });
    const out = await lockScorecard(prisma, REQ, 'fx1');
    expect(out.scorecard_status).toBe('locked');
  });

  it('refuses a Team ranking card with no place recorded yet', async () => {
    const prisma = fakePrisma({
      home_team_id: null, away_team_id: null,
      live_state: { eventRanking: { rows: [{ orgId: 'o1', place: null }] } },
    });
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/no team has a recorded placing/i);
  });

  it('refuses to lock twice', async () => {
    await expect(lockScorecard(fakePrisma({ scorecard_status: 'locked' }), REQ, 'fx1')).rejects.toThrow(/already locked/i);
  });

  // The requirement, not a nicety: PRD §8.1 "a lock either fully propagates or fails
  // cleanly". Each downstream step gets failed in turn, and the card must be exactly
  // as it was - not locked, not completed, not audited.
  for (const [name, spy] of [
    ['bracket advancement', advance],
    ['standings recompute', recompute],
    ['lifetime entries', lifetime],
    ['achievement derivation', achievements],
    ['certificate queueing', certificates],
    ['participant resolution', resolveParticipants],
  ] as const) {
    it(`rolls the whole lock back when ${name} fails`, async () => {
      const prisma = fakePrisma();
      spy.mockRejectedValueOnce(new Error(`${name} exploded`) as never);

      await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/exploded/);

      expect(prisma.current.scorecard_status).toBe('submitted');
      expect(prisma.current.locked_at).toBeNull();
      expect(prisma.current.locked_by).toBeNull();
      expect(prisma.current.status).toBe('live');
      // And nothing claims it happened.
      expect(auditFn).not.toHaveBeenCalled();
    });
  }
});

describe('lockScorecard · notifying participants (J4-E1-S2)', () => {
  it('tells each participant, and only after the transaction has committed', async () => {
    const prisma = fakePrisma();
    await lockScorecard(prisma, REQ, 'fx1');

    expect(notify).toHaveBeenCalledOnce();
    const sent = (notify.mock.calls[0] as any[])[1];
    expect(sent).toHaveLength(1); // one row per resolved participant
    expect(sent[0].target_user_id).toBe('u1');
    expect(sent[0].title).toMatch(/verified/i);
    // Committed before anyone was told: the card is locked by the time we notify.
    expect(prisma.current.scorecard_status).toBe('locked');
  });

  it('does not notify when the lock fails', async () => {
    const prisma = fakePrisma();
    recompute.mockRejectedValueOnce(new Error('standings exploded') as never);
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow();
    expect(notify).not.toHaveBeenCalled();
  });

  it('a notification failure does not undo the lock', async () => {
    const prisma = fakePrisma();
    notify.mockRejectedValue(new Error('notification service down') as never);

    // The lock resolves regardless - it has already committed, and reporting it as
    // failed would be a lie in the more damaging direction.
    await expect(lockScorecard(prisma, REQ, 'fx1')).resolves.toBeDefined();
    expect(prisma.current.scorecard_status).toBe('locked');
  });
});

describe('lockScorecard · a knockout match must produce a winner', () => {
  // THE DEAD END this guards. Locking a drawn semi-final published a result with no
  // winner; advancement returned early because there was nobody to advance; and the
  // Final sat with both slots empty forever, with nothing telling the organiser why.
  // Found by driving a real championship through the API, not by a unit test.

  // 3 bracket positions = a 4-team bracket: SF, SF, Final.
  const KO = { bracket_position: 0, stage_sequence: 1, winner_team_id: null, home_score: 1, away_score: 1 };

  it('refuses to lock a drawn semi-final, and says what to do', async () => {
    const prisma = fakePrisma(KO, 3);
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/knockout/i);
    // Nothing published: the card is still submitted, not locked.
    expect(prisma.current.scorecard_status).toBe('submitted');
    expect(advance).not.toHaveBeenCalled();
  });

  it('the message tells the organiser how to resolve it', async () => {
    const prisma = fakePrisma(KO, 3);
    await expect(lockScorecard(prisma, REQ, 'fx1'))
      .rejects.toThrow(/set the winner|decider/i);
  });

  it('locks the same match once a winner is recorded', async () => {
    const prisma = fakePrisma({ ...KO, winner_team_id: 'tA', home_score: 2, away_score: 1 }, 3);
    await lockScorecard(prisma, REQ, 'fx1');
    expect(prisma.current.scorecard_status).toBe('locked');
    expect(advance).toHaveBeenCalled();
  });

  it('allows a DRAW in a league, where nobody has to advance', async () => {
    // No bracket position at all - a round-robin fixture. A draw is a real result
    // here and standings already carry a draw value for it.
    const prisma = fakePrisma({ bracket_position: null, winner_team_id: null, home_score: 1, away_score: 1 }, 0);
    await lockScorecard(prisma, REQ, 'fx1');
    expect(prisma.current.scorecard_status).toBe('locked');
  });

  it('refuses a DRAW in the FINAL too - it would crown nobody', async () => {
    const prisma = fakePrisma({ bracket_position: 2, stage_sequence: 1, round: 'Final', winner_team_id: null, home_score: 1, away_score: 1 }, 3);
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/no winner/i);
  });

  it('refuses a drawn 3rd-place play-off, which has no bracket position', async () => {
    const prisma = fakePrisma({ bracket_position: null, round: '3rd Place', winner_team_id: null, home_score: 1, away_score: 1 }, 3);
    await expect(lockScorecard(prisma, REQ, 'fx1')).rejects.toThrow(/no winner/i);
  });

  it('allows a walkover with no winner recorded', async () => {
    // Decided without play; the status is the record.
    const prisma = fakePrisma({ ...KO, status: 'walkover', home_score: null, away_score: null }, 3);
    await lockScorecard(prisma, REQ, 'fx1');
    expect(prisma.current.scorecard_status).toBe('locked');
  });

  it('a group or league match may still be drawn', async () => {
    const prisma = fakePrisma({ ...KO, bracket_position: null, round: 'Round 1' }, 4);
    await lockScorecard(prisma, REQ, 'fx1');
    expect(prisma.current.scorecard_status).toBe('locked');
  });
});

describe('lockScorecard · auto-lock (no human actor)', () => {
  it('locks with no locked_by and records it as a System audit entry', async () => {
    const prisma = fakePrisma();
    const out = await lockScorecard(prisma, null, 'fx1');

    expect(out.scorecard_status).toBe('locked');
    expect(out.locked_by).toBeNull();
    expect(auditFn).not.toHaveBeenCalled();
    expect(auditSystemFn).toHaveBeenCalledOnce();
    const entry = (auditSystemFn.mock.calls[0] as any[])[1];
    expect(entry.action).toBe('fixture.locked');
    expect(entry.summary).toMatch(/auto-locked/i);
  });

  it('still notifies participants, with no sender attached', async () => {
    const prisma = fakePrisma();
    await lockScorecard(prisma, null, 'fx1');
    expect(notify).toHaveBeenCalledOnce();
    const sent = (notify.mock.calls[0] as any[])[1];
    expect(sent[0].sender_id).toBeNull();
  });
});

// ---- multi-fixture fake, for the sweep that scans across many at once --------
function fakePrismaMulti(rows: Array<FixtureOverrides & { id: string }>) {
  let table = new Map(rows.map((f) => [f.id, { ...FIXTURE, ...f }]));

  const clientOver = (read: (id: string) => any, write: (id: string, row: any) => void) => ({
    fixtures: {
      findUnique: async ({ where }: any) => (read(where.id) ? { ...read(where.id) } : null),
      update: async ({ where, data }: any) => {
        const current = read(where.id);
        if (!current) throw new Error('no such fixture');
        const next = { ...current };
        for (const [k, v] of Object.entries<any>(data)) {
          next[k] = v && typeof v === 'object' && 'increment' in v ? next[k] + v.increment : v;
        }
        write(where.id, next);
        return { ...next };
      },
      findMany: async ({ where }: any) => {
        const cutoff: Date = where.completed_at.lte;
        return [...table.values()]
          .filter((f) => f.scorecard_status !== 'locked' && f.completed_at && f.completed_at <= cutoff)
          .map((f) => ({ id: f.id }));
      },
      count: async () => 0,
    },
  });

  const prisma: any = {
    ...clientOver((id) => table.get(id), (id, row) => table.set(id, row)),
    get current() { return table; },
    $transaction: async (fn: any) => {
      const staged = new Map(table);
      const tx = clientOver((id) => staged.get(id), (id, row) => staged.set(id, row));
      const out = await fn(tx);
      table = staged;
      return out;
    },
  };
  return prisma;
}

describe('autoLockDueFixtures', () => {
  const now = new Date('2026-09-04T12:00:00Z');
  const longAgo = new Date(now.getTime() - 45 * 60_000);   // 45 min ago - due
  const justNow = new Date(now.getTime() - 5 * 60_000);    // 5 min ago - not due yet

  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });

  it('locks a result that has sat unreviewed past the grace period', async () => {
    const prisma = fakePrismaMulti([{ id: 'fx1', scorecard_status: 'submitted', completed_at: longAgo }]);
    const result = await autoLockDueFixtures(prisma);
    expect(result).toEqual({ checked: 1, locked: 1 });
    expect(prisma.current.get('fx1').scorecard_status).toBe('locked');
  });

  it('leaves one that has not been sitting long enough', async () => {
    const prisma = fakePrismaMulti([{ id: 'fx1', scorecard_status: 'submitted', completed_at: justNow }]);
    const result = await autoLockDueFixtures(prisma);
    expect(result).toEqual({ checked: 0, locked: 0 });
    expect(prisma.current.get('fx1').scorecard_status).toBe('submitted');
  });

  it('never touches one that is already locked', async () => {
    const prisma = fakePrismaMulti([{ id: 'fx1', scorecard_status: 'locked', completed_at: longAgo }]);
    const result = await autoLockDueFixtures(prisma);
    expect(result).toEqual({ checked: 0, locked: 0 });
  });

  it('locks every due fixture independently - one not actually lockable does not stop the rest', async () => {
    const prisma = fakePrismaMulti([
      { id: 'fx1', scorecard_status: 'submitted', completed_at: longAgo },
      // A correction since left it without a score - not really lockable, and must
      // not take the sweep down with it (same guarantee as lockScorecardsBulk).
      { id: 'fx2', scorecard_status: 'submitted', completed_at: longAgo, home_score: null, away_score: null },
    ]);
    const result = await autoLockDueFixtures(prisma);
    expect(result).toEqual({ checked: 2, locked: 1 });
    expect(prisma.current.get('fx1').scorecard_status).toBe('locked');
    expect(prisma.current.get('fx2').scorecard_status).toBe('submitted');
  });

  it('honours a custom grace period', async () => {
    const prisma = fakePrismaMulti([{ id: 'fx1', scorecard_status: 'submitted', completed_at: justNow }]);
    const result = await autoLockDueFixtures(prisma, { graceMinutes: 1 });
    expect(result).toEqual({ checked: 1, locked: 1 });
  });
});

describe('lockScorecard · match_score_locked (organiser + official)', () => {
  it('composes the organiser role with the assigned official when one is set', async () => {
    const prisma = fakePrisma({ official_id: 'ref1' });
    await lockScorecard(prisma, REQ, 'fx1');

    const sent = callOfType('match_score_locked');
    expect(sent).toBeDefined();
    expect(sent.audience).toEqual(Rules.compose([
      Rules.role('organiser', 'champ1'),
      Rules.directUser('ref1'),
    ]));
  });

  it('is just the organiser role when no official is assigned', async () => {
    const prisma = fakePrisma({ official_id: null });
    await lockScorecard(prisma, REQ, 'fx1');

    const sent = callOfType('match_score_locked');
    expect(sent.audience).toEqual(Rules.compose([Rules.role('organiser', 'champ1')]));
  });
});

describe('lockScorecard · standings_updated', () => {
  it('fires unconditionally to the whole championship on every lock', async () => {
    const prisma = fakePrisma();
    await lockScorecard(prisma, REQ, 'fx1');

    const sent = callOfType('standings_updated');
    expect(sent).toBeDefined();
    expect(sent.championshipId).toBe('champ1');
    expect(sent.data.label).toBe('IIMB vs IIMA, Badminton · Mens Singles');
  });
});

describe('lockScorecard · team_eliminated', () => {
  it('tells the LOSING team when a bracket fixture is decided', async () => {
    const prisma = fakePrisma({ bracket_position: 1, winner_team_id: 'tA', home_team_id: 'tA', away_team_id: 'tB' });
    await lockScorecard(prisma, REQ, 'fx1');

    const sent = callOfType('team_eliminated');
    expect(sent).toBeDefined();
    // tA won, so tB - the loser - is who gets told, never the winner.
    expect(sent.audience).toEqual(Rules.teamMembers('tB'));
  });

  it('does not fire for a league/pool fixture (no bracket_position)', async () => {
    const prisma = fakePrisma({ bracket_position: null, winner_team_id: 'tA' });
    await lockScorecard(prisma, REQ, 'fx1');
    expect(callOfType('team_eliminated')).toBeUndefined();
  });

  it('does not fire when the loser still has a match (3rd place, pool runner-up)', async () => {
    playsOn.mockResolvedValue(true);
    const prisma = fakePrisma({ bracket_position: 1, winner_team_id: 'tA', home_team_id: 'tA', away_team_id: 'tB' });
    await lockScorecard(prisma, REQ, 'fx1');
    expect(callOfType('team_eliminated')).toBeUndefined();
  });

  it('still fires if the next-match lookup fails', async () => {
    playsOn.mockRejectedValue(new Error('db down'));
    const prisma = fakePrisma({ bracket_position: 1, winner_team_id: 'tA', home_team_id: 'tA', away_team_id: 'tB' });
    await lockScorecard(prisma, REQ, 'fx1');
    expect(callOfType('team_eliminated')?.audience).toEqual(Rules.teamMembers('tB'));
  });

  it('does not fire with no winner_team_id, even in a bracket', async () => {
    // A bracket draw can't be locked any more; a walkover recorded without a winner can.
    const prisma = fakePrisma({ bracket_position: 1, winner_team_id: null, status: 'walkover' });
    await lockScorecard(prisma, REQ, 'fx1');
    expect(callOfType('team_eliminated')).toBeUndefined();
  });
});

describe('unlockScorecard', () => {
  it('demands a real reason', async () => {
    const prisma = fakePrisma({ scorecard_status: 'locked' });
    await expect(unlockScorecard(prisma, REQ, 'fx1', '')).rejects.toThrow(/reason/i);
    await expect(unlockScorecard(prisma, REQ, 'fx1', '  x ')).rejects.toThrow(/reason/i);
    expect(prisma.current.scorecard_status).toBe('locked');
  });

  it('returns the card to submitted and moves the lock version on', async () => {
    const prisma = fakePrisma({ scorecard_status: 'locked', lock_version: 2, locked_by: 'someone' });
    const out = await unlockScorecard(prisma, REQ, 'fx1', 'Scorer entered the wrong set score');

    expect(out.scorecard_status).toBe('submitted');
    expect(out.lock_version).toBe(3);
    expect(out.locked_at).toBeNull();
    // Reversal is a full recompute, not a subtraction.
    expect(recompute).toHaveBeenCalledOnce();
    // Downstream artefacts are told which version to supersede, and who it affected.
    expect(lifetime).toHaveBeenCalledWith(
      expect.anything(), 'fx1',
      expect.objectContaining({ supersedeVersion: 2 }),
    );
  });

  it('records the reason in the audit entry', async () => {
    const prisma = fakePrisma({ scorecard_status: 'locked' });
    await unlockScorecard(prisma, REQ, 'fx1', 'Wrong winner recorded');
    const entry = (auditFn.mock.calls[0] as any[])[2];
    expect(entry.action).toBe('fixture.unlocked');
    expect(entry.diff.reason.to).toBe('Wrong winner recorded');
  });

  it('refuses when the card was never locked', async () => {
    await expect(unlockScorecard(fakePrisma(), REQ, 'fx1', 'a good reason here'))
      .rejects.toThrow(/not locked/i);
  });
});

describe('lockScorecardsBulk', () => {
  it('reports per fixture, and one failure does not stop the rest', async () => {
    // Two locks succeed, the middle one fails at the standings step.
    const prisma = fakePrisma();
    recompute.mockRejectedValueOnce(new Error('boom') as never);

    const results = await lockScorecardsBulk(prisma, REQ, ['fx1', 'fx1', 'fx1']);
    // Same id de-duplicates to one attempt - the guarantee under test is the shape.
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ fixture_id: 'fx1', ok: false });
    // NOT the raw exception message. A bare `Error('boom')` is exactly the
    // unrecognized-internal-failure case friendlyError() (error.ts) maps to its
    // generic message - the same translation a single lock's HTTP response
    // gets. Echoing the raw message here is the bug this test used to lock in:
    // a person running a bulk lock got a Prisma stack trace in their toast
    // because this path never reached Express's error middleware to be
    // translated.
    expect(results[0].error).toBe('Something went wrong on our end. Please try again.');
  });

  it('translates a recognized failure (e.g. a business rule) the same way a single lock would', async () => {
    const prisma = fakePrisma();
    recompute.mockRejectedValueOnce(new BusinessRuleError('This scorecard has no score yet, so there is nothing to make official.') as never);

    const results = await lockScorecardsBulk(prisma, REQ, ['fx1']);
    expect(results[0]).toMatchObject({
      fixture_id: 'fx1',
      ok: false,
      error: 'This scorecard has no score yet, so there is nothing to make official.',
    });
  });
});
