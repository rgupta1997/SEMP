import { competitionTier, type CompetitionTier } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { recomputeCareerStatBags } from './player-stats.service.js';

// Materialising a career (J4-E3).
//
// RECOMPUTE, NEVER INCREMENT. Every call rebuilds a person's whole record for an
// institution from the underlying rows. Incrementing is faster and is the wrong trade:
// a delta applied twice, or applied to a result that is later corrected, is wrong
// permanently and silently. A recompute is idempotent - running it twice produces the
// same answer, which means a retry, a replay, or a nervous operator pressing the button
// again all cost time and nothing else.
//
// The three grains (sport / discipline / format) are written in ONE transaction, so a
// reader can never catch the sport total disagreeing with the disciplines under it.
//
// EACH GRAIN IS ALSO SPLIT BY TIER - inter, intra, and the 'all' rollup of both. A
// career total that adds an inter-institution result to an inter-department one is a
// career total that lies, which is why cricket keeps first-class, List A and T20
// apart. The rollup is STORED rather than summed on read, so no consumer has to
// re-implement it and get it wrong; it is written in the same transaction as its
// parts, so the two can never disagree.
//
// WHY RESCORING IS SAFE. Everything below reads only rows with `superseded_at is
// null`. Unlocking a scorecard supersedes its rows and calls this again, so the
// result drops out of the career record by the same path it entered - no
// compensating delta, nothing to get wrong. Re-locking re-inserts and recomputes.
// The record is a pure function of the live rows at all times.

/** 'position' splits a racquet career into singles and doubles. */
export type Grain = 'sport' | 'discipline' | 'format' | 'position';

/** 'all' is the rollup of the tiers beneath it, stored rather than summed on read. */
type TierScope = CompetitionTier | 'all';

interface Bucket {
  sport_id: string;
  discipline_id: string | null;
  format: string | null;
  position: string | null;
  grain: Grain;
  tier: TierScope;
  played: number; won: number; lost: number; drawn: number;
  gold: number; silver: number; bronze: number; awards: number;
  first_on: Date | null; last_on: Date | null;
}

const key = (sportId: string, disciplineId: string | null, format: string | null, tier: TierScope, position: string | null = null) =>
  `${sportId}|${disciplineId ?? ''}|${format ?? ''}|${position ?? ''}|${tier}`;

const blank = (
  sport_id: string, discipline_id: string | null, format: string | null,
  grain: Grain, tier: TierScope, position: string | null = null,
): Bucket => ({
  sport_id, discipline_id, format, position, grain, tier,
  played: 0, won: 0, lost: 0, drawn: 0, gold: 0, silver: 0, bronze: 0, awards: 0,
  first_on: null, last_on: null,
});

const span = (b: Bucket, on: Date) => {
  if (!b.first_on || on < b.first_on) b.first_on = on;
  if (!b.last_on || on > b.last_on) b.last_on = on;
};

/**
 * Rebuild one person's career statistics for one institution.
 *
 * Returns the rows written, so a caller can log or assert on them without a re-read.
 */
export async function recomputeCareerStats(prisma: Prisma, userId: string, organizationId: string) {
  const LIVE = { superseded_at: null };

  const [entries, achievements] = await Promise.all([
    prisma.lifetime_entries.findMany({
      where: { user_id: userId, organization_id: organizationId, ...LIVE },
      select: { fixture_id: true, sport_id: true, occurred_on: true, detail: true },
      take: 5000,
    }),
    prisma.achievements.findMany({
      // Team rows are excluded: a squad medal already fanned out to a row per member,
      // so counting both would double every medal the squad ever won.
      where: { user_id: userId, organization_id: organizationId, ...LIVE },
      select: { fixture_id: true, sport_id: true, occurred_on: true, medal: true, kind: true },
      take: 5000,
    }),
  ]);

  // Discipline and format are not on either row - they hang off the fixture. Resolved
  // in one query for every fixture involved rather than per row - and as one join:
  // the nested Prisma select it replaces cost a round trip per relation level (six),
  // per person, for every person a lock refreshes.
  const fixtureIds = [...new Set([...entries, ...achievements]
    .map((r) => r.fixture_id).filter((f): f is string => !!f))];
  const fixtures = fixtureIds.length
    ? await prisma.$queryRaw<Array<{
      id: string; discipline_id: string | null; format: string | null; sport_id: string | null; entry_level: string | null;
    }>>`
      select f.id, td.discipline_id, tf.name as format, ts.sport_id,
             -- The championship's entry_level is what decides the TIER: entries that
             -- are organisations mean institution-against-institution; entries that
             -- are campuses or departments mean intra.
             ch.entry_level
      from fixtures f
      left join tournament_disciplines td on td.id = f.tournament_discipline_id
      left join tournament_formats tf on tf.id = td.format_id
      left join tournament_sports ts on ts.id = td.tournament_sport_id
      left join tournaments t on t.id = ts.tournament_id
      left join championships ch on ch.id = t.championship_id
      where f.id = any(${fixtureIds}::uuid[])`
    : [];
  const shapeOf = new Map(fixtures.map((f) => [f.id, {
    discipline_id: f.discipline_id,
    format: f.format,
    sport_id: f.sport_id,
    entry_level: f.entry_level,
  }]));

  const buckets = new Map<string, Bucket>();

  /** Fold one row into all three grains at once - that IS the cascade. */
  const fold = (
    fixtureId: string | null,
    rowSportId: string | null,
    on: Date,
    apply: (b: Bucket) => void,
    position: string | null = null,
  ) => {
    const shape = fixtureId ? shapeOf.get(fixtureId) : undefined;
    // The row's own sport wins; the fixture's is the fallback for rows that predate
    // sport attribution. Without a sport there is no grain to file this under at all.
    const sportId = rowSportId ?? shape?.sport_id ?? null;
    if (!sportId) return;

    const levels: Array<[string | null, string | null, Grain]> = [[null, null, 'sport']];
    if (shape?.discipline_id) {
      levels.push([shape.discipline_id, null, 'discipline']);
      if (shape.format) levels.push([shape.discipline_id, shape.format, 'format']);
    }

    // The event's own shape decides the tier. A result with no shape on record - one
    // written before the fixture was attributed - counts as inter, which is what an
    // ordinary championship is; guessing intra would quietly demote real results.
    const tier = competitionTier(shape?.entry_level ?? null);

    // Every grain is written twice: once at its tier, once into the rollup. Both in
    // this loop, so a bucket can never exist at one and not the other.
    for (const [disciplineId, format, grain] of levels) {
      for (const scope of [tier, 'all'] as TierScope[]) {
        const k = key(sportId, disciplineId, format, scope);
        if (!buckets.has(k)) buckets.set(k, blank(sportId, disciplineId, format, grain, scope));
        const b = buckets.get(k)!;
        apply(b);
        span(b, on);
      }
    }
    // Singles and doubles are different games; a result that says which also files there.
    if (position) {
      for (const scope of [tier, 'all'] as TierScope[]) {
        const k = key(sportId, null, null, scope, position);
        if (!buckets.has(k)) buckets.set(k, blank(sportId, null, null, 'position', scope, position));
        const b = buckets.get(k)!;
        apply(b);
        span(b, on);
      }
    }
  };

  // Which format each match was, from this person's own result for it - so a medal or
  // award won in that match files under singles or doubles too, not only the sport.
  const positionByFixture = new Map<string, string>();
  for (const e of entries) {
    const p = (e.detail as { position?: string } | null)?.position;
    if (e.fixture_id && (p === 'singles' || p === 'doubles')) positionByFixture.set(e.fixture_id, p);
  }

  for (const e of entries) {
    const detail = e.detail as { outcome?: string; position?: string } | null;
    const outcome = detail?.outcome;
    const position = detail?.position === 'singles' || detail?.position === 'doubles' ? detail.position : null;
    fold(e.fixture_id, e.sport_id, e.occurred_on, (b) => {
      b.played += 1;
      // `drew` in the record, `drawn` in the table - the record's wording is the
      // published one and is not worth a migration to rename.
      if (outcome === 'won') b.won += 1;
      else if (outcome === 'lost') b.lost += 1;
      else if (outcome === 'drew') b.drawn += 1;
    }, position);
  }

  for (const a of achievements) {
    fold(a.fixture_id, a.sport_id, a.occurred_on, (b) => {
      if (a.medal === 'gold') b.gold += 1;
      else if (a.medal === 'silver') b.silver += 1;
      else if (a.medal === 'bronze') b.bronze += 1;
      if (a.kind === 'award') b.awards += 1;
    }, a.fixture_id ? positionByFixture.get(a.fixture_id) ?? null : null);
  }

  const rows = [...buckets.values()];

  // Delete-then-insert inside one transaction. An upsert would leave behind rows for a
  // sport somebody no longer has any results in - after a correction, say - and a
  // record that still lists a sport with zero of everything reads as a bug.
  await prisma.$transaction(async (tx) => {
    await tx.career_stats.deleteMany({ where: { user_id: userId, organization_id: organizationId } });
    if (rows.length) {
      await tx.career_stats.createMany({
        data: rows.map((r) => ({ ...r, user_id: userId, organization_id: organizationId, computed_at: new Date() })),
      });
    }
  });

  return rows;
}

/**
 * Everyone whose record a fixture touches, so a lock can refresh exactly them.
 *
 * Scoped per (person, institution) because career_stats is an institution's view of a
 * person - somebody who played for two institutions has two records, and locking a
 * fixture must not silently rewrite the other one.
 */
export async function peopleAffectedByFixture(prisma: Prisma, fixtureId: string) {
  const [entries, achievements] = await Promise.all([
    prisma.lifetime_entries.findMany({
      where: { fixture_id: fixtureId, organization_id: { not: null } },
      select: { user_id: true, organization_id: true },
    }),
    prisma.achievements.findMany({
      where: { fixture_id: fixtureId, user_id: { not: null }, organization_id: { not: null } },
      select: { user_id: true, organization_id: true },
    }),
  ]);

  const pairs = new Map<string, { userId: string; organizationId: string }>();
  for (const r of [...entries, ...achievements]) {
    if (!r.user_id || !r.organization_id) continue;
    pairs.set(`${r.user_id}:${r.organization_id}`, { userId: r.user_id, organizationId: r.organization_id });
  }
  return [...pairs.values()];
}

/**
 * Refresh every record a fixture touches. Called after a lock or an unlock.
 *
 * Deliberately never throws into the caller: a scorecard that will not lock because a
 * statistics table would not update is a worse product than a statistics table that is
 * briefly stale. The recompute is idempotent, so the next lock repairs it.
 */
export async function refreshCareerStatsForFixture(prisma: Prisma, fixtureId: string) {
  try {
    const people = await peopleAffectedByFixture(prisma, fixtureId);
    for (const p of people) {
      await recomputeCareerStats(prisma, p.userId, p.organizationId).catch((e) =>
        console.error('[career-stats] recompute failed', p, e));
      // The sport-specific measures (points won, service win %, longest streak…)
      // fold into career_stats.stats AFTER the rows exist - recomputeCareerStats
      // deletes and re-inserts them, so updating the bag first would write to rows
      // that are about to be replaced.
      await recomputeCareerStatBags(prisma, p.userId, p.organizationId).catch((e) =>
        console.error('[career-stats] stat bag fold failed', p, e));
    }
    return people.length;
  } catch (e) {
    console.error('[career-stats] refresh failed for fixture', fixtureId, e);
    return 0;
  }
}
