import type { Request } from 'express';
import { KNOCKOUT_ROUND, THIRD_PLACE_ROUND, formatPoints, isKnockoutFixture } from '@semp/shared';
import { LOCK_TX_TIMEOUT_MS, type Db, type Prisma } from '../../infra/prisma.js';
import { BusinessRuleError, NotFoundError } from '../../shared/errors.js';
import { friendlyError } from '../../http/middleware/error.js';
import { audit, auditSystem, AUDIT_ACTIONS } from '../iam/audit.service.js';
import { recomputeStandingsForFixture } from '../standings/standings.service.js';
import { createNotifications } from '../notifications/audience.js';
import { notify } from '@semp/notifications/server/notify.js';
import { Rules } from '@semp/notifications/core/rules.js';
import { advanceWinnerStrict } from './bracket.js';
import { loserPlaysOn } from './domain/stage-resolver.js';
import { deriveAchievements, queueCertificates, writeLifetimeEntries, writeStatLines } from './downstream.js';
import { resolveFixtureParticipants, type FixtureParticipants } from './participants.js';

/**
 * HOW LONG A LOCK IS ALLOWED TO TAKE.
 *
 * Prisma's default interactive-transaction budget is 5 seconds, and a lock is not a
 * small piece of work: it publishes the result, recomputes standings, advances the
 * bracket, writes the fact log, an appearance row per player, a typed detail row per
 * player, cricket's three tables, lifetime entries and achievements - every one a
 * round trip to a pooled connection.
 *
 * An eleven-a-side football match lost that race intermittently and rolled the whole
 * lock back: the official saw "That took too long and was not saved", and the result
 * was NOT locked - no standings, no statistics, nothing. Intermittently, and only on
 * the bigger squads, which is the worst way for it to fail.
 *
 * The statement count is the real fix (see writeCategoryLines, which now writes one
 * statement per table instead of two per player). This is the honest budget beside
 * it: a lock legitimately does a lot, and it must not be cut off part-way on a slow
 * connection.
 *
 * It must also stay UNDER the API's own ceiling - Lambda kills the request at 15s. It
 * was 25s, which on Lambda bought nothing: past 15s the function died mid-transaction
 * and the official got a bare gateway error instead of the honest "not saved". 12s
 * keeps that message, and is still ~10x the measured cost: a 22-player lock's
 * transaction ran in ~1.2s from a remote laptop (2026-10-14), less from Lambda.
 * maxWait (waiting for a pooled connection) comes first and counts toward the same
 * ceiling, so the two together stay at 15s.
 */
// Configurable for a slow local link (LOCK_TX_TIMEOUT_MS); deployed it stays 12 s, see above.
const LOCK_TX = { timeout: LOCK_TX_TIMEOUT_MS, maxWait: LOCK_TX_TIMEOUT_MS > 12_000 ? 10_000 : 3_000 } as const;
import { refreshCareerStatsForFixture } from '../records/career-stats.service.js';
import { athleticsHeatOf, lockAthleticsHeat, reopenAthleticsHeat, type AthleticsLockOutcome } from '../athletics/progression.service.js';
import { afterAthleticsLock, afterAthleticsReopen } from '../athletics/after-lock.js';

// The scorecard state machine - the spine of every "verified" claim in the product.
//
//        record score            submit               lock
//   draft ─────────────▶ draft ─────────▶ submitted ─────────▶ locked
//     ▲                                       │                   │
//     └──────────── unlock (audited, reason) ─┴───────────────────┘
//
// Two rules the rest of the codebase leans on:
//
//   1. A locked scorecard is immutable. Not "the UI hides the button" - every write
//      route calls assertNotLocked, so an organiser, an official and a platform
//      admin are refused identically. Changing a locked result means unlocking it,
//      with a stated reason, on the record.
//   2. The lock either fully propagates or does not happen. Standings, the bracket
//      and every downstream artefact move inside one transaction; if any step fails,
//      the card stays exactly as it was.

export type ScorecardStatus = 'draft' | 'submitted' | 'locked';

const LOCKED_MESSAGE =
  'This scorecard is locked. A locked result can only be changed through a correction - unlock it with a reason first.';

// The guard that closes the immutability hole across the whole write surface.
// Called by /result, /live, /points, /awards and /scorecard.
export async function assertNotLocked(prisma: Db, fixtureId: string): Promise<void> {
  const fx = await prisma.fixtures.findUnique({
    where: { id: fixtureId },
    select: { scorecard_status: true },
  });
  if (fx?.scorecard_status === 'locked') throw new BusinessRuleError(LOCKED_MESSAGE);
}

// What a card must look like before it can be locked. Deliberately strict: locking is
// publishing, and an incomplete result published as Verified is worse than no badge.
function assertLockable(fx: {
  scorecard_status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number | null;
  away_score: number | null;
  status: string;
  live_state: unknown;
}): void {
  if (fx.scorecard_status === 'locked') throw new BusinessRuleError('This scorecard is already locked.');

  // A walkover or a bye has no score to check - the outcome is the record.
  const decidedWithoutPlay = fx.status === 'walkover' || fx.status === 'bye';
  if (decidedWithoutPlay) return;

  // A ranking event (swimming, athletics, powerlifting) has no two sides: its
  // competitors live in live_state as individuals. Judging it by home/away made the
  // whole format unlockable - you could score a heat and never make it official,
  // which also meant the per-athlete medals of J4-E4-S6 could never be awarded. It is
  // complete when somebody has actually recorded a mark.
  const competitors = eventCompetitorsOf(fx.live_state);
  if (competitors !== null) {
    const withMarks = competitors.filter((c) => Object.values(c?.marks ?? {}).some((m) => m != null && m !== ''));
    if (withMarks.length === 0) {
      throw new BusinessRuleError('No competitor has a recorded result yet, so there is nothing to make official.');
    }
    return;
  }

  // The default "Team ranking" console (org-level place, no individual marks) writes
  // to a different key than eventCompetitorsOf checks, so it fell through to the
  // head-to-head checks below and could never be locked at all.
  const rankingRows = eventRankingRows(fx.live_state);
  if (rankingRows !== null) {
    const withPlace = rankingRows.filter((r) => r?.place != null);
    if (withPlace.length === 0) {
      throw new BusinessRuleError('No team has a recorded placing yet, so there is nothing to make official.');
    }
    return;
  }

  if (!fx.home_team_id || !fx.away_team_id) {
    throw new BusinessRuleError('Both teams must be set before this scorecard can be locked.');
  }
  if (fx.home_score == null || fx.away_score == null) {
    throw new BusinessRuleError('This scorecard has no score yet, so there is nothing to make official.');
  }
}

/**
 * A KNOCKOUT MATCH MUST PRODUCE A WINNER.
 *
 * This is a dead-end guard, and the dead end was real: locking a drawn semi-final
 * published a result with no winner, `advanceWinnerStrict` returned early because
 * there was nobody to advance, and the Final sat with both slots empty forever. The
 * organiser was told nothing - the bracket simply stopped, and the only way out was
 * to notice, unlock, and invent a winner.
 *
 * So it is refused at the point of locking, with a message that says what to do.
 * The Final and the 3rd-place play-off too: a drawn one crowned nobody. Draws stay
 * legal in leagues and group stages, which have no bracket position.
 */
async function assertKnockoutHasWinner(_tx: Db, fx: {
  bracket_position: number | null;
  round: string | null;
  winner_team_id: string | null;
  status: string;
}): Promise<void> {
  if (fx.winner_team_id) return;
  // A walkover or a bye is decided without play and carries its own winner rules.
  if (fx.status === 'walkover' || fx.status === 'bye') return;
  if (!isKnockoutFixture(fx)) return;
  const final = fx.round === KNOCKOUT_ROUND.final || fx.round === THIRD_PLACE_ROUND;
  throw new BusinessRuleError(
    'This is a knockout match, so one side has to go through - but no winner is recorded. '
    + 'Play a decider, or open the scorecard and set the winner, then lock it. '
    + (final ? 'A drawn result here would leave the placings with no winner.' : 'A drawn result here would leave the next round with an empty slot.'),
  );
}

/**
 * The competitor rows of a ranking event, or null when this is an ordinary
 * head-to-head fixture. Mirrors how `resolveFixtureParticipants` reads the same
 * state, so the two cannot disagree about what counts as an event.
 */
function eventCompetitorsOf(live: unknown): Array<{ marks?: Record<string, unknown> }> | null {
  const state = live as { event?: { participants?: unknown }; participants?: unknown } | null;
  const rows = state?.event?.participants ?? state?.participants;
  return Array.isArray(rows) ? rows as Array<{ marks?: Record<string, unknown> }> : null;
}

/** The org-level rows of the default "Team ranking" console, or null when this
 *  fixture never used it. See MatchConsolePage's EventRankingConsole. */
function eventRankingRows(live: unknown): Array<{ place?: number | null }> | null {
  const state = live as { eventRanking?: { rows?: unknown } } | null;
  const rows = state?.eventRanking?.rows;
  return Array.isArray(rows) ? rows as Array<{ place?: number | null }> : null;
}

// A label the audit trail can keep after the teams are gone: "IIMB vs IIMA, Football".
function fixtureLabel(fx: any): string {
  // A race has no sides: "Athletics · 100m Sprint, Heat 1".
  if (!fx.teams_fixtures_home_team_idToteams && !fx.teams_fixtures_away_team_idToteams && !fx.home_team_id && !fx.away_team_id) {
    const where = [fx.tournament_disciplines?.tournament_sports?.sports?.name, fx.tournament_disciplines?.disciplines?.name].filter(Boolean).join(' · ');
    if (where || fx.round) return [where, fx.round].filter(Boolean).join(', ');
  }
  const home = fx.teams_fixtures_home_team_idToteams?.name ?? 'TBD';
  const away = fx.teams_fixtures_away_team_idToteams?.name ?? 'TBD';
  const sport = fx.tournament_disciplines?.tournament_sports?.sports?.name;
  const discipline = fx.tournament_disciplines?.disciplines?.name;
  const where = [sport, discipline].filter(Boolean).join(' · ');
  return where ? `${home} vs ${away}, ${where}` : `${home} vs ${away}`;
}

const FIXTURE_FOR_LOCK = {
  include: {
    teams_fixtures_home_team_idToteams: { select: { id: true, name: true, organization_id: true } },
    teams_fixtures_away_team_idToteams: { select: { id: true, name: true, organization_id: true } },
    tournament_disciplines: {
      select: {
        id: true,
        disciplines: { select: { name: true } },
        tournament_sports: {
          select: {
            sports: { select: { name: true } },
            tournaments: { select: { championship_id: true } },
          },
        },
      },
    },
  },
} as const;

const championshipOf = (fx: any): string | null =>
  fx.tournament_disciplines?.tournament_sports?.tournaments?.championship_id ?? null;

// ---------------------------------------------------------------------------
// submit: the scorer says "I'm finished"
// ---------------------------------------------------------------------------

export async function submitScorecard(prisma: Prisma, req: Request, fixtureId: string) {
  const fx = await prisma.fixtures.findUnique({ where: { id: fixtureId }, ...FIXTURE_FOR_LOCK });
  if (!fx) throw new NotFoundError('Fixture');
  if (fx.scorecard_status === 'locked') throw new BusinessRuleError(LOCKED_MESSAGE);

  const updated = await prisma.fixtures.update({
    where: { id: fx.id },
    data: { scorecard_status: 'submitted', submitted_at: new Date(), submitted_by: req.user!.id },
  });

  await audit(prisma, req, {
    action: AUDIT_ACTIONS.fixtureSubmitted,
    target: { type: 'fixtures', id: fx.id, label: fixtureLabel(fx) },
    championshipId: championshipOf(fx),
    summary: `Submitted the scorecard for ${fixtureLabel(fx)}`,
    diff: { scorecard_status: { from: fx.scorecard_status, to: 'submitted' } },
  });

  // Best-effort - the submission already committed above.
  try {
    const championshipId = championshipOf(fx);
    if (championshipId) {
      await notify(prisma, {
        type: 'score_pending_validation',
        championshipId,
        senderId: req.user!.id,
        data: { label: fixtureLabel(fx) },
      });
    }
  } catch (err) {
    console.error(`[fixtures] score_pending_validation notification failed for fixture ${fx.id}:`, err);
  }

  return updated;
}

// A submitted card is still the scorer's to correct - submitting is a handoff, not a
// commitment. This puts it back to draft.
export async function retractScorecard(prisma: Prisma, req: Request, fixtureId: string) {
  const fx = await prisma.fixtures.findUnique({ where: { id: fixtureId }, ...FIXTURE_FOR_LOCK });
  if (!fx) throw new NotFoundError('Fixture');
  if (fx.scorecard_status === 'locked') throw new BusinessRuleError(LOCKED_MESSAGE);

  const updated = await prisma.fixtures.update({
    where: { id: fx.id },
    data: { scorecard_status: 'draft', submitted_at: null, submitted_by: null },
  });

  await audit(prisma, req, {
    action: AUDIT_ACTIONS.fixtureRetracted,
    target: { type: 'fixtures', id: fx.id, label: fixtureLabel(fx) },
    championshipId: championshipOf(fx),
    summary: `Took the scorecard for ${fixtureLabel(fx)} back for editing`,
    diff: { scorecard_status: { from: fx.scorecard_status, to: 'draft' } },
  });

  return updated;
}

// ---------------------------------------------------------------------------
// lock: the transaction everything else in the product hangs off
// ---------------------------------------------------------------------------

// `req` is null for the auto-lock sweep (autoLockDueFixtures) - nobody is at the
// keyboard, so there is no user to attribute the lock to. `locked_by` is nullable
// for exactly this: a lock the product performed on its own behalf, not a person's.
export async function lockScorecard(prisma: Prisma, req: Request | null, fixtureId: string) {
  const actorUserId = req?.user?.id ?? null;

  // Everything that must be all-or-nothing happens in here. The audit entry and any
  // notification are deliberately OUTSIDE: an audit row describing a rolled-back lock
  // would be a lie, and an email cannot be un-sent.
  const { fx, label, championshipId, fromStatus, participants, newAchievements, athletics } = await prisma.$transaction(async (tx) => {
    const current = await tx.fixtures.findUnique({ where: { id: fixtureId }, ...FIXTURE_FOR_LOCK });
    if (!current) throw new NotFoundError('Fixture');
    // An athletics race has its own completeness rules, places, qualifiers and final points.
    const heat = current.scorecard_status === 'locked' ? null : await athleticsHeatOf(tx, current.id);
    let athletics: AthleticsLockOutcome | null = null;
    if (heat) athletics = await lockAthleticsHeat(tx, current.id, heat);
    else assertLockable(current);
    // Before publishing anything: a bracket match with nobody to advance would
    // stall the next round silently.
    await assertKnockoutHasWinner(tx, current);

    // 1 · publish the verified result
    const locked = await tx.fixtures.update({
      where: { id: current.id },
      data: {
        scorecard_status: 'locked',
        locked_at: new Date(),
        locked_by: actorUserId,
        // A played match becomes completed on lock; a walkover/bye keeps its own status.
        status: current.status === 'walkover' || current.status === 'bye' ? current.status : 'completed',
      },
    });

    // 2 · advance the bracket. Strict here - a half-propagated bracket is worse than
    //     an unlocked card, so a failure rolls the lock back.
    await advanceWinnerStrict(tx, locked.id);

    // 3 · standings. NOT best-effort at this boundary: the live path swallows
    //     recompute errors on purpose (never block a scorer mid-match), but a lock
    //     that publishes a result the table doesn't reflect is exactly the
    //     inconsistency this transaction exists to prevent.
    await recomputeStandingsForFixture(tx, locked.id);

    // 4 · who this result belongs to. Team members, plus any ranking-event
    //     competitor whose phone matches an account - resolved once, here, because
    //     this is the moment the result stops being able to change (J4-E1-S3).
    const participants = await resolveFixtureParticipants(tx, locked.id);

    // Competitors we could not match are written onto the fixture rather than
    // dropped: "3 of 14 aren't linked to an account" is something an organiser can
    // act on; silently keeping 11 is how a lifetime record quietly becomes wrong.
    if (participants.unmatched.length > 0) {
      await tx.fixtures.update({
        where: { id: locked.id },
        data: {
          live_state: {
            ...(locked.live_state as object ?? {}),
            unmatched_competitors: participants.unmatched,
          } as any,
        },
      });
    }

    // 5-7 · downstream artefacts. No-ops until modules 04 and 07 land - they exist
    //       now so those modules plug into an existing seam instead of reopening
    //       this transaction three more times, and they receive the people already
    //       resolved rather than each working it out again.
    await writeLifetimeEntries(tx, locked.id, { participants });
    const newAchievements = await deriveAchievements(tx, locked.id, { participants });
    await queueCertificates(tx, locked.id, { participants });
    // The per-player stat lines are NOT written here - see below. They used to be,
    // and "best-effort" did not mean what it said.

    return {
      fx: locked,
      label: fixtureLabel(current),
      championshipId: championshipOf(current),
      fromStatus: current.scorecard_status,
      participants,
      newAchievements,
      athletics,
    };
  }, LOCK_TX);

  // Drawing the next round makes races of its own: after the commit, and best-effort -
  // the organiser can always draw it from the Start lists tab.
  if (athletics) await afterAthleticsLock(prisma, req, fixtureId, athletics);

  /**
   * PER-PLAYER STATISTICS, AFTER THE COMMIT - and this position is the whole point.
   *
   * `writeStatLines` is best-effort by design: it catches its own errors, because a
   * statistics table that is briefly stale is a better product than a scorecard that
   * will not lock. Running it on the lock's own transaction client made that
   * intention false. Postgres aborts a transaction on the first failed statement, so
   * a constraint violation inside the stats write poisoned the transaction, the
   * catch swallowed the JavaScript error, and the COMMIT then discarded EVERYTHING -
   * the published result, the bracket advance, the standings.
   *
   * The API still answered 200 with a fixture object that said "locked", because
   * that object came from the update that was about to be thrown away. The scorecard
   * was not locked, no statistics were written, and nothing anywhere said so. It is
   * the worst failure mode in this file: a success message over a silent rollback.
   *
   * Out here it is genuinely best-effort. The result is already committed and
   * published; if this throws, the statistics are stale until the next lock repairs
   * them, which is exactly the trade the comment always claimed to be making.
   */
  await writeStatLines(prisma, fx.id, { participants });

  const lockSummary = req
    ? `Locked the scorecard for ${label} - the result is now official`
    : `Auto-locked the scorecard for ${label} after 30 minutes with nobody reviewing it - the result is now official`;
  const auditEntry = {
    action: AUDIT_ACTIONS.fixtureLocked,
    target: { type: 'fixtures', id: fx.id, label },
    championshipId,
    summary: lockSummary,
    diff: {
      scorecard_status: { from: fromStatus, to: 'locked' },
      result: { from: null, to: `${fx.home_score != null ? formatPoints(fx.home_score) : '-'}-${fx.away_score != null ? formatPoints(fx.away_score) : '-'}` },
      lock_version: { from: fx.lock_version, to: fx.lock_version },
      participants: { from: null, to: participants.resolved.length },
      unmatched_competitors: { from: null, to: participants.unmatched.length },
    },
  };
  if (req) await audit(prisma, req, auditEntry);
  else await auditSystem(prisma, auditEntry);

  // Only now, once it has committed (J4-E1-S2). A notification cannot be rolled
  // back, so one sent inside the transaction would survive a failure that undid the
  // very thing it announces.
  await notifyParticipants(prisma, actorUserId, { fixture: fx, label, championshipId, participants });

  // Same reasoning as notifyParticipants: the achievement rows are already
  // committed (written inside the transaction above), so telling people about
  // them happens out here - never inside the 5s-capped transaction itself.
  for (const a of newAchievements) {
    try {
      await notify(prisma, { type: 'achievement_created', userId: a.user_id, senderId: null, data: { title: a.title } });
    } catch (err) {
      console.error(`[lock] achievement_created notification failed for user ${a.user_id}:`, err);
    }
  }

  // Separate from notifyParticipants above (players) - this tells the organiser and
  // the assigned official the card is now official, matching the trigger doc's
  // "Match score locked -> Organizer/Official" row.
  if (championshipId) {
    try {
      const audience = Rules.compose([
        Rules.role('organiser', championshipId),
        ...(fx.official_id ? [Rules.directUser(fx.official_id)] : []),
      ]);
      await notify(prisma, { type: 'match_score_locked', audience, senderId: actorUserId, data: { body: `The scorecard for ${label} is now locked.` } });
    } catch (err) {
      console.error(`[lock] match_score_locked notification failed for fixture ${fx.id}:`, err);
    }

    // Standings recomputed above (inside the transaction) - tell the championship.
    try {
      await notify(prisma, { type: 'standings_updated', championshipId, senderId: actorUserId, data: { label } });
    } catch (err) {
      console.error(`[lock] standings_updated notification failed for fixture ${fx.id}:`, err);
    }
  }

  // A bracket fixture only (bracket_position != null) - a league/pool loss doesn't
  // eliminate anyone, only a knockout one does. The 3rd-place fixture has no
  // bracket_position, so it's naturally excluded (both its players are already
  // eliminated - re-announcing that on a placement match would be confusing).
  if (fx.bracket_position != null && fx.winner_team_id) {
    const losingTeamId = fx.winner_team_id === fx.home_team_id ? fx.away_team_id : fx.home_team_id;
    // Not out if they still play (3rd place, or a pool runner-up going on). A failed lookup sends as before.
    const playsOn = losingTeamId ? await loserPlaysOn(prisma, fx).catch(() => false) : false;
    if (losingTeamId && !playsOn) {
      try {
        await notify(prisma, { type: 'team_eliminated', audience: Rules.teamMembers(losingTeamId), senderId: actorUserId, data: { label } });
      } catch (err) {
        console.error(`[lock] team_eliminated notification failed for fixture ${fx.id}:`, err);
      }
    }
  }

  // Career statistics, refreshed for exactly the people this result touched (J4-E3).
  // Outside the transaction and deliberately not awaited into the lock's success: the
  // lock is the fact, and a statistics table that is briefly behind must never be the
  // reason a scorecard refuses to become official. The recompute is idempotent, so the
  // next lock on any of their fixtures repairs a miss.
  await refreshCareerStatsForFixture(prisma, fx.id);

  return fx;
}

// Tell the people in the match that their result is official. Best-effort by
// design: the lock has already committed, and a notification failure must not be
// reported as a failed lock - that would be a lie in the more damaging direction.
async function notifyParticipants(
  prisma: Prisma, senderId: string | null,
  { fixture, label, championshipId, participants }: {
    fixture: { id: string; home_score: number | null; away_score: number | null };
    label: string;
    championshipId: string | null;
    participants: FixtureParticipants;
  },
): Promise<void> {
  if (participants.resolved.length === 0) return;
  const score = fixture.home_score != null && fixture.away_score != null
    ? ` Final score ${formatPoints(fixture.home_score)}-${formatPoints(fixture.away_score)}.`
    : '';
  try {
    await createNotifications(prisma, participants.resolved.map((p) => ({
      championship_id: championshipId,
      target_user_id: p.user_id,
      sender_id: senderId,
      type: 'event_lifecycle' as const,
      audience: 'all' as const, // ignored for direct notifications - target_user_id drives visibility
      title: `Result verified: ${label}`,
      body: `The organiser has locked this scorecard, so the result is now official.${score}`,
    })));
  } catch (err) {
    console.error(`[lock] participant notification failed for fixture ${fixture.id}:`, err);
  }
}

// ---------------------------------------------------------------------------
// unlock: the only way a locked result changes, and it leaves a mark
// ---------------------------------------------------------------------------

export async function unlockScorecard(prisma: Prisma, req: Request, fixtureId: string, reason: string) {
  const trimmed = reason?.trim() ?? '';
  // Mandatory, and not merely "not empty": an unlock without a stated reason is the
  // precise thing the audit trail exists to prevent.
  if (trimmed.length < 5) {
    throw new BusinessRuleError('Give a reason for the correction - it is recorded against the result.');
  }

  const { fx, label, championshipId, fromVersion, reopened } = await prisma.$transaction(async (tx) => {
    const current = await tx.fixtures.findUnique({ where: { id: fixtureId }, ...FIXTURE_FOR_LOCK });
    if (!current) throw new NotFoundError('Fixture');
    if (current.scorecard_status !== 'locked') {
      throw new BusinessRuleError('This scorecard is not locked, so there is nothing to correct.');
    }
    const heat = await athleticsHeatOf(tx, current.id);
    const reopened = heat ? await reopenAthleticsHeat(tx, current.id, heat) : null;

    // Back to submitted, and the version moves on so anything generated from the old
    // one (certificates, lifetime entries) can be told apart from what comes next.
    const unlocked = await tx.fixtures.update({
      where: { id: current.id },
      data: {
        scorecard_status: 'submitted',
        locked_at: null,
        locked_by: null,
        lock_version: { increment: 1 },
      },
    });

    // Reversal is by full recompute, never by subtracting a contribution - reversal
    // arithmetic is far easier to get subtly wrong than addition, and the standings
    // engine already recomputes a whole scope from scratch.
    await recomputeStandingsForFixture(tx, unlocked.id);

    // Supersede whatever the previous lock version produced (no-ops until 04/07).
    const participants = await resolveFixtureParticipants(tx, unlocked.id);
    const supersede = { supersedeVersion: current.lock_version, participants };
    await writeLifetimeEntries(tx, unlocked.id, supersede);
    await deriveAchievements(tx, unlocked.id, supersede);
    await queueCertificates(tx, unlocked.id, supersede);
    await writeStatLines(tx, unlocked.id, supersede);

    return {
      fx: unlocked,
      label: fixtureLabel(current),
      championshipId: championshipOf(current),
      fromVersion: current.lock_version,
      reopened,
    };
  }, LOCK_TX);
  if (reopened?.clearedNext) await afterAthleticsReopen(prisma, championshipId);

  await audit(prisma, req, {
    action: AUDIT_ACTIONS.fixtureUnlocked,
    target: { type: 'fixtures', id: fx.id, label },
    championshipId,
    summary: `Unlocked the scorecard for ${label} to correct it - "${trimmed}"`,
    diff: {
      scorecard_status: { from: 'locked', to: 'submitted' },
      lock_version: { from: fromVersion, to: fx.lock_version },
      reason: { from: null, to: trimmed },
    },
  });

  // An unlock supersedes the entries and medals this fixture produced, so the career
  // totals have to come back down too. A record that keeps a medal from a result that
  // was withdrawn is precisely the thing the supersede model exists to prevent.
  await refreshCareerStatsForFixture(prisma, fx.id);

  return fx;
}

// ---------------------------------------------------------------------------
// bulk lock: per fixture, looped outside - never one transaction across fifty
// ---------------------------------------------------------------------------

export interface BulkLockResult {
  fixture_id: string;
  ok: boolean;
  error?: string;
}

// Partial success is correct here: one unlockable card must not stop the other 59.
// Each lock is its own transaction, because a single transaction spanning fifty
// fixtures would hold a pooled connection well past the 15s Lambda ceiling.
export async function lockScorecardsBulk(
  prisma: Prisma, req: Request, fixtureIds: string[],
): Promise<BulkLockResult[]> {
  const results: BulkLockResult[] = [];
  for (const id of [...new Set(fixtureIds)]) {
    try {
      await lockScorecard(prisma, req, id);
      results.push({ fixture_id: id, ok: true });
    } catch (err) {
      // The SAME translation a single lock's HTTP response gets - errorHandler
      // never sees this one, because it's caught right here rather than
      // reaching Express, so without this a raw Prisma/JS exception (a P2028's
      // "31135 ms passed since the start of the transaction" stack, say) would
      // reach a person's toast completely untranslated.
      results.push({ fixture_id: id, ok: false, error: friendlyError(err).message });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// auto-lock: a finished result nobody reviewed in time becomes official anyway
//
// There is no long-lived process here to hang a timer on - see
// subscription.service.ts's applyDuePlanChanges for the same constraint on plan
// downgrades. So this runs the same way: lazily, on a read the organiser's Results
// screen makes constantly (GET /championships/:id/fixtures), scoped to that one
// championship, and cheap when nothing is due (one indexed query).
// ---------------------------------------------------------------------------

export const AUTO_LOCK_GRACE_MINUTES = 30;

export interface AutoLockSweepResult { checked: number; locked: number }

// Locks every fixture whose result has sat unreviewed past the grace period,
// exactly as if an organiser had pressed Lock - same transaction, same standings
// recompute, same achievements, same notifications (see lockScorecard). A card
// that turns out not to actually be lockable (a correction left it missing a
// score, say) is left alone rather than failing the sweep; the next call retries
// it, precisely how lockScorecardsBulk treats one bad card in a batch.
export async function autoLockDueFixtures(
  prisma: Prisma,
  opts: { championshipId?: string; graceMinutes?: number; limit?: number } = {},
): Promise<AutoLockSweepResult> {
  const cutoff = new Date(Date.now() - (opts.graceMinutes ?? AUTO_LOCK_GRACE_MINUTES) * 60_000);
  const due = await prisma.fixtures.findMany({
    where: {
      scorecard_status: { not: 'locked' },
      completed_at: { not: null, lte: cutoff },
      ...(opts.championshipId
        ? { tournament_disciplines: { tournament_sports: { tournaments: { championship_id: opts.championshipId } } } }
        : {}),
    },
    select: { id: true },
    // Oldest first, so a capped sweep (see limit) still drains a backlog in order.
    orderBy: { completed_at: 'asc' },
    take: opts.limit ?? 200, // 200 is a safety ceiling, not a real limit
  });

  let locked = 0;
  for (const { id } of due) {
    try {
      await lockScorecard(prisma, null, id);
      locked++;
    } catch (err: any) {
      console.error(`[auto-lock] fixture ${id} was due but could not be locked:`, err?.message ?? err);
    }
  }
  return { checked: due.length, locked };
}

// ---------------------------------------------------------------------------
// the organiser's queue
// ---------------------------------------------------------------------------

export async function lockStatusForChampionship(prisma: Prisma, championshipId: string) {
  const where = {
    tournament_disciplines: { tournament_sports: { tournaments: { championship_id: championshipId } } },
  };
  const [draft, submitted, locked] = await Promise.all([
    prisma.fixtures.count({ where: { ...where, scorecard_status: 'draft' } }),
    prisma.fixtures.count({ where: { ...where, scorecard_status: 'submitted' } }),
    prisma.fixtures.count({ where: { ...where, scorecard_status: 'locked' } }),
  ]);
  return {
    draft,
    submitted,
    locked,
    total: draft + submitted + locked,
    // What the dashboard CTA counts: cards waiting for an organiser's review.
    ready_to_lock: submitted,
  };
}
