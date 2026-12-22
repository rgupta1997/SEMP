import { GROWTH_ACTIVITY_TIME_ZONE, GROWTH_FILL_KEYS, type GrowthCounts, type GrowthMonth } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';

// Entries that count as taking part (same rule as championship-awards.service.ts LIVE_ENTRY).
const DEAD_ENTRY = ['rejected', 'withdrawn'];
const PAID_STATUSES = ['active', 'pending_downgrade'];
// Prisma codes for a dropped or unreachable connection; worth one more try.
const CONNECTION_DROP_CODES = ['P1001', 'P1017', 'P2024'];
// "Can't reach database server" can arrive as this error with no code at all.
const CONNECTION_DROP_ERRORS = ['PrismaClientInitializationError'];
const RETRY_DELAY_MS = 400;

export function isConnectionDrop(err: unknown): boolean {
  if (err instanceof Error && CONNECTION_DROP_ERRORS.includes(err.name)) return true;
  const code = (err as { code?: unknown; errorCode?: unknown } | null)?.code ?? (err as { errorCode?: unknown } | null)?.errorCode;
  return typeof code === 'string' && CONNECTION_DROP_CODES.includes(code);
}

/**
 * "Fill from EOS": the month's figures counted from the database. Month boundaries are India
 * time. "So far" figures are as at the end of the month; "this month" figures fall inside it.
 * Personal orgs (hidden one-person orgs for solo entrants) are never counted as organisations.
 */
export async function countGrowthMonth(prisma: Prisma, month: GrowthMonth): Promise<GrowthCounts> {
  try {
    return await countOnce(prisma, month);
  } catch (err) {
    // The pooler drops connections now and then; a read is safe to repeat.
    if (!isConnectionDrop(err)) throw err;
    await new Promise((done) => setTimeout(done, RETRY_DELAY_MS));
    return countOnce(prisma, month);
  }
}

async function countOnce(prisma: Prisma, month: GrowthMonth): Promise<GrowthCounts> {
  const tz = GROWTH_ACTIVITY_TIME_ZONE;
  const [row] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    with b as (
      select (${month} || '-01')::timestamp at time zone ${tz} as s,
             ((${month} || '-01')::date + interval '1 month')::timestamp at time zone ${tz} as e,
             (${month} || '-01')::date as ds,
             ((${month} || '-01')::date + interval '1 month')::date as de
    ),
    orgs as (
      select o.id, o.segment from organizations o, b
      where o.kind <> 'personal' and o.created_at < b.e and (o.archived_at is null or o.archived_at >= b.e)
    ),
    ev as (select c.id, c.host_organization_id org from championships c, b where c.created_at < b.e),
    done as (
      select f.id, f.live_started_at, f.completed_at, t.championship_id cid
      from fixtures f
      join tournament_disciplines td on td.id = f.tournament_discipline_id
      join tournament_sports ts on ts.id = td.tournament_sport_id
      join tournaments t on t.id = ts.tournament_id, b
      where f.status = 'completed' and f.completed_at < b.e
    ),
    ran as (select ev.org, count(distinct ev.id) n from ev join done on done.cid = ev.id where ev.org is not null group by ev.org),
    entries as (
      select te.* from team_entries te join organizations o on o.id = te.organization_id, b
      where te.created_at < b.e and te.status <> all(${DEAD_ENTRY}::text[]) and o.kind <> 'personal'
    ),
    players as (
      select tm.user_id, count(distinct en.championship_id) events
      from entries en join team_members tm on tm.team_id = en.team_id, b
      where tm.joined_at < b.e group by tm.user_id
    ),
    paid as (
      select s.organization_id org, s.period::text period,
        (select po.total_paise from payment_orders po
          where po.subscription_id = s.id and po.status = 'paid' and po.paid_at < b.e
          order by po.paid_at desc limit 1) paise
      from subscriptions s, b
      where s.created_at < b.e and (s.cancelled_at is null or s.cancelled_at >= b.e)
        and (s.status::text = any(${PAID_STATUSES}::text[]) or s.current_period_end >= b.e)
    )
    select
      (select count(*) from orgs) host_orgs_total,
      (select count(distinct org) from ev) host_orgs_with_event,
      (select count(*) from ran) host_orgs_scored,
      (select count(*) from ran where n >= 2) host_orgs_repeat,
      (select count(*) from (
        select ev.org from ev join done on done.cid = ev.id, b where done.completed_at >= b.s and ev.org is not null
        union
        select po.organization_id from payment_orders po, b
          where po.status = 'paid' and po.organization_id is not null and po.paid_at >= b.s and po.paid_at < b.e
      ) a) host_orgs_active,
      (select count(distinct organization_id) from entries) participating_orgs,
      (select count(*) from championships c, b
        where c.status in ('ongoing', 'completed') and c.start_date < b.de and c.end_date >= b.ds) events_run,
      (select count(*) from players) players_total,
      (select count(*) from players where events >= 2) players_multi_event,
      (select count(distinct user_id) from user_activity_days a, b where a.day >= b.ds and a.day < b.de and a.wrote) mau,
      (select count(distinct user_id) from user_activity_days a, b where a.day >= b.ds and a.day < b.de) users_visited,
      (select count(*) from users u, b where u.created_at >= b.s and u.created_at < b.e) new_users,
      (select count(*) from done, b where done.completed_at >= b.s) matches_scored,
      (select count(*) from done, b where done.completed_at >= b.s and done.live_started_at is not null) matches_live,
      (select count(*) from certificates c, b where c.issued_at >= b.s and c.issued_at < b.e and c.revoked_at is null) certificates,
      (select count(distinct org) from paid where org is not null and paise > 0) paid_orgs,
      (select coalesce(sum(case when period = 'annual' then paise / 12.0 else paise end), 0) / 100.0 from paid where paise > 0) mrr,
      (select count(*) from orgs where segment = 'college') segment_college,
      (select count(*) from orgs where segment = 'corporate') segment_corporate,
      (select count(*) from orgs where segment = 'school') segment_school,
      (select count(*) from orgs where segment = 'other') segment_other
  `;
  // Whole rupees for MRR; counts arrive as bigint.
  return Object.fromEntries(GROWTH_FILL_KEYS.map((k) => [k, k === 'mrr' ? Math.round(Number(row[k])) : Number(row[k])])) as GrowthCounts;
}
