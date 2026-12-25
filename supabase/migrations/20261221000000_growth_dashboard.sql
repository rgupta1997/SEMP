-- EOS growth dashboard (super admin only): month-end figures, one target per metric,
-- and dated milestones. Rates are computed by the app from the raw figures, never stored.
--
-- STATUS: NOT APPLIED. Written 2026-12-17. RDS twin: infra/rds-migrations/043_growth_dashboard.sql.
-- Figure, metric and status keys come from packages/shared/src/growth.ts. Idempotent.

-- One row per month. A null figure means "not entered": the app carries the previous month forward.
create table if not exists growth_snapshots (
  month                 char(7) primary key,
  host_orgs_total       integer,
  host_orgs_with_event  integer,
  host_orgs_scored      integer,
  host_orgs_repeat      integer,
  host_orgs_active      integer,
  participating_orgs    integer,
  events_run            integer,
  players_total         integer,
  players_multi_event   integer,
  new_users             integer,
  mau                   integer,
  users_visited         integer,
  matches_scored        integer,
  matches_live          integer,
  certificates          integer,
  paid_orgs             integer,
  mrr                   numeric(12, 2),
  segment_college       integer,
  segment_corporate     integer,
  segment_school        integer,
  segment_other         integer,
  updated_by            uuid references users(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint growth_snapshots_month_check check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  constraint growth_snapshots_nonnegative_check check (
    coalesce(host_orgs_total, 0) >= 0 and coalesce(host_orgs_with_event, 0) >= 0 and
    coalesce(host_orgs_scored, 0) >= 0 and coalesce(host_orgs_repeat, 0) >= 0 and
    coalesce(host_orgs_active, 0) >= 0 and coalesce(participating_orgs, 0) >= 0 and
    coalesce(events_run, 0) >= 0 and coalesce(players_total, 0) >= 0 and
    coalesce(players_multi_event, 0) >= 0 and coalesce(mau, 0) >= 0 and
    coalesce(users_visited, 0) >= 0 and coalesce(new_users, 0) >= 0 and
    coalesce(matches_scored, 0) >= 0 and coalesce(matches_live, 0) >= 0 and
    coalesce(certificates, 0) >= 0 and
    coalesce(paid_orgs, 0) >= 0 and coalesce(mrr, 0) >= 0 and
    coalesce(segment_college, 0) >= 0 and coalesce(segment_corporate, 0) >= 0 and
    coalesce(segment_school, 0) >= 0 and coalesce(segment_other, 0) >= 0
  )
);

-- One target per metric. The baseline is the metric's latest value and month when the target was set.
create table if not exists growth_targets (
  metric          varchar(40) primary key,
  target_value    numeric(14, 4) not null,
  target_month    char(7) not null,
  baseline_value  numeric(14, 4) not null,
  baseline_month  char(7) not null,
  set_by          uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint growth_targets_month_check check (
    target_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and baseline_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  )
);

create table if not exists growth_milestones (
  id          uuid primary key default gen_random_uuid(),
  title       varchar(160) not null,
  area        varchar(60) not null,
  due_date    date not null,
  status      varchar(16) not null default 'planned',
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint growth_milestones_status_check check (status in ('planned', 'in_progress', 'at_risk', 'done'))
);

create index if not exists idx_growth_milestones_due on growth_milestones (due_date);

-- One row per user per India calendar day they used EOS signed in. wrote = they also changed
-- something that day. Written by the API; "Active users" counts users with wrote in the month.
create table if not exists user_activity_days (
  user_id     uuid not null references users(id) on delete cascade,
  day         date not null,
  wrote       boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (user_id, day)
);

create index if not exists idx_user_activity_days_day on user_activity_days (day) where wrote;

-- What kind of body each organisation is (growth dashboard segment mix). Existing orgs start as
-- 'other' until someone sets their type.
alter table organizations add column if not exists segment varchar(16) not null default 'other';
alter table organizations drop constraint if exists organizations_segment_check;
alter table organizations add constraint organizations_segment_check check (segment in ('college', 'corporate', 'school', 'other'));

-- RLS on with no policy: only the API (table owner) reads and writes them.
alter table growth_snapshots enable row level security;
alter table growth_targets enable row level security;
alter table growth_milestones enable row level security;
alter table user_activity_days enable row level security;
