-- Athletics scoring module.
-- STATUS: NOT APPLIED. Written 2026-12-22. RDS twin: infra/rds-migrations/044_athletics_module.sql.
-- A heat is a fixtures row; values are integers (ms, cm, wind in tenths). Idempotent.

-- Event settings per discipline. Catalogue and event-owned disciplines alike; no row = not athletics.
create table if not exists athletics_disciplines (
  discipline_id   uuid primary key references disciplines(id) on delete cascade,
  event_key       varchar(20),
  scoring_type    varchar(20) not null
                  check (scoring_type in ('TIME_ASC', 'TIME_ASC_TEAM', 'DISTANCE_BEST', 'HEIGHT_PROGRESSION')),
  event_group     varchar(10) not null check (event_group in ('track', 'field')),
  lane_based      boolean not null default false,
  wind_applicable boolean not null default false,
  -- 3000 m and longer: one final whatever the entries.
  single_final    boolean not null default false,
  -- Non-lane races: athletes per race.
  field_size      integer check (field_size is null or field_size between 2 and 60),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Per-championship settings (timing, wind, lanes, points). Keys: packages/shared/src/athletics/settings.ts.
create table if not exists athletics_settings (
  championship_id uuid primary key references championships(id) on delete cascade,
  config          jsonb not null default '{}'::jsonb,
  updated_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Who is entered in a draw. Athletes come from the org's registered squad (team_entries +
-- team_members); a relay entry is the squad itself, so user_id is null.
create table if not exists athletics_entries (
  id                       uuid primary key default gen_random_uuid(),
  tournament_discipline_id uuid not null references tournament_disciplines(id) on delete cascade,
  team_entry_id            uuid not null references team_entries(id) on delete cascade,
  user_id                  uuid references users(id) on delete cascade,
  -- Season or personal best for seeding: ms for races, cm for field events.
  seed_value               integer check (seed_value is null or seed_value > 0),
  bib                      varchar(12),
  status                   varchar(12) not null default 'entered' check (status in ('entered', 'withdrawn')),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create unique index if not exists uq_athletics_entries_athlete
  on athletics_entries (tournament_discipline_id, user_id) where user_id is not null;
create unique index if not exists uq_athletics_entries_relay
  on athletics_entries (tournament_discipline_id, team_entry_id) where user_id is null;
create index if not exists idx_athletics_entries_team_entry on athletics_entries (team_entry_id);

-- Rounds of a draw: qualifying / heats / semis / final, with the Q/q rule to the next round.
create table if not exists athletics_rounds (
  id                       uuid primary key default gen_random_uuid(),
  tournament_discipline_id uuid not null references tournament_disciplines(id) on delete cascade,
  sequence                 integer not null check (sequence >= 1),
  round_type               varchar(12) not null check (round_type in ('qualifying', 'heat', 'semi', 'final')),
  races                    integer not null default 1 check (races >= 1),
  capacity                 integer not null check (capacity >= 1),
  q_by_place               integer not null default 0 check (q_by_place >= 0),
  q_by_performance         integer not null default 0 check (q_by_performance >= 0),
  -- Field qualifying: a mark that goes straight through.
  qualifying_mark_cm       integer check (qualifying_mark_cm is null or qualifying_mark_cm > 0),
  seeding_mode             varchar(10) check (seeding_mode is null or seeding_mode in ('seeded', 'random')),
  status                   varchar(12) not null default 'draft' check (status in ('draft', 'published', 'completed')),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (tournament_discipline_id, sequence)
);

-- One heat, race or flight = one fixture, so officials, lock/reopen, audit and schedule are reused.
create table if not exists athletics_heats (
  id         uuid primary key default gen_random_uuid(),
  round_id   uuid not null references athletics_rounds(id) on delete cascade,
  fixture_id uuid not null unique references fixtures(id) on delete cascade,
  heat_no    integer not null check (heat_no >= 1),
  -- High jump / pole vault: the bar heights, in order.
  heights_cm integer[],
  wind_tenths integer,
  created_at timestamptz not null default now(),
  unique (round_id, heat_no)
);

-- An entry's start position and result in one heat.
create table if not exists athletics_results (
  id          uuid primary key default gen_random_uuid(),
  heat_id     uuid not null references athletics_heats(id) on delete cascade,
  entry_id    uuid not null references athletics_entries(id) on delete cascade,
  lane        integer check (lane is null or lane between 1 and 12),
  start_order integer check (start_order is null or start_order >= 1),
  -- Races: time in ms as read. Field: best mark in cm. Null until entered.
  value       integer check (value is null or value > 0),
  status      varchar(4) check (status is null or status in ('DNS', 'DNF', 'DQ', 'NM')),
  -- The rule broken, shown with a DQ.
  status_note varchar(120),
  place       integer check (place is null or place >= 1),
  qualified   char(1) check (qualified is null or qualified in ('Q', 'q')),
  wind_tenths integer,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (heat_id, entry_id)
);
create unique index if not exists uq_athletics_results_lane
  on athletics_results (heat_id, lane) where lane is not null;
create index if not exists idx_athletics_results_entry on athletics_results (entry_id);

-- Field attempts in order. Distance: mark (cm) / foul / pass. Height: O / X / - at height_cm.
create table if not exists athletics_attempts (
  id          uuid primary key default gen_random_uuid(),
  result_id   uuid not null references athletics_results(id) on delete cascade,
  seq         integer not null check (seq >= 1),
  outcome     varchar(4) not null check (outcome in ('mark', 'foul', 'pass', 'O', 'X', '-')),
  cm          integer check (cm is null or cm > 0),
  height_cm   integer check (height_cm is null or height_cm > 0),
  wind_tenths integer,
  created_at  timestamptz not null default now(),
  unique (result_id, seq),
  check ((outcome = 'mark') = (cm is not null)),
  check (outcome not in ('O', 'X', '-') or height_cm is not null)
);

-- Who ran which leg of a relay in that heat (can change between rounds).
create table if not exists athletics_relay_legs (
  result_id uuid not null references athletics_results(id) on delete cascade,
  leg_no    integer not null check (leg_no between 1 and 4),
  user_id   uuid not null references users(id) on delete cascade,
  primary key (result_id, leg_no),
  unique (result_id, user_id)
);

-- Catalogue: the full track and field list (packages/shared/src/athletics/catalogue.ts).
-- Adds missing events to the Athletics sport, never renames existing ones. Skips if the sport is missing.
insert into disciplines (sport_id, name, entry_type, squad_min, squad_max, display_order)
select s.id, v.name, v.entry_type, v.squad_min, v.squad_max, v.ord
  from sports s
 cross join (values
   ('100m', 'individual', 1, 1, 1), ('200m', 'individual', 1, 1, 2), ('400m', 'individual', 1, 1, 3),
   ('800m', 'individual', 1, 1, 4), ('1500m', 'individual', 1, 1, 5), ('3000m', 'individual', 1, 1, 6),
   ('5000m', 'individual', 1, 1, 7), ('10000m', 'individual', 1, 1, 8),
   ('3000m Steeplechase', 'individual', 1, 1, 9), ('100m Hurdles', 'individual', 1, 1, 10),
   ('110m Hurdles', 'individual', 1, 1, 11), ('400m Hurdles', 'individual', 1, 1, 12),
   ('4×100m Relay', 'relay', 4, 6, 13), ('4×400m Relay', 'relay', 4, 6, 14),
   ('Long Jump', 'individual', 1, 1, 15), ('Triple Jump', 'individual', 1, 1, 16),
   ('Shot Put', 'individual', 1, 1, 17), ('Discus Throw', 'individual', 1, 1, 18),
   ('Javelin Throw', 'individual', 1, 1, 19), ('Hammer Throw', 'individual', 1, 1, 20),
   ('High Jump', 'individual', 1, 1, 21), ('Pole Vault', 'individual', 1, 1, 22)
 ) as v(name, entry_type, squad_min, squad_max, ord)
 where lower(s.name) = 'athletics'
   and not exists (
     select 1 from disciplines x
      where x.sport_id = s.id and x.championship_id is null
        and lower(x.name) in (lower(v.name), lower(v.name) || ' sprint')
   );

-- Relays: 4 legs plus up to 2 reserves.
update disciplines d set squad_max = 6
  from sports s
 where s.id = d.sport_id and lower(s.name) = 'athletics' and d.championship_id is null
   and d.entry_type = 'relay' and d.squad_max < 6;

-- Settings for every Athletics catalogue event, matched by name (old "100m Sprint" names included).
insert into athletics_disciplines (discipline_id, event_key, scoring_type, event_group, lane_based, wind_applicable, single_final, field_size)
select d.id, v.event_key, v.scoring_type, v.event_group, v.lane_based, v.wind, v.single_final, v.field_size
  from disciplines d
  join sports s on s.id = d.sport_id and lower(s.name) = 'athletics'
  join (values
   ('100m', '100m', 'TIME_ASC', 'track', true, true, false, null::int),
   ('200m', '200m', 'TIME_ASC', 'track', true, true, false, null),
   ('400m', '400m', 'TIME_ASC', 'track', true, false, false, null),
   ('800m', '800m', 'TIME_ASC', 'track', false, false, false, 12),
   ('1500m', '1500m', 'TIME_ASC', 'track', false, false, false, 15),
   ('3000m', '3000m', 'TIME_ASC', 'track', false, false, true, null),
   ('5000m', '5000m', 'TIME_ASC', 'track', false, false, true, null),
   ('10000m', '10000m', 'TIME_ASC', 'track', false, false, true, null),
   ('3000m steeplechase', '3000m_sc', 'TIME_ASC', 'track', false, false, true, null),
   ('100m hurdles', '100mh', 'TIME_ASC', 'track', true, true, false, null),
   ('110m hurdles', '110mh', 'TIME_ASC', 'track', true, true, false, null),
   ('400m hurdles', '400mh', 'TIME_ASC', 'track', true, false, false, null),
   ('4×100m relay', '4x100', 'TIME_ASC_TEAM', 'track', true, false, false, null),
   ('4×400m relay', '4x400', 'TIME_ASC_TEAM', 'track', true, false, false, null),
   ('long jump', 'lj', 'DISTANCE_BEST', 'field', false, true, false, null),
   ('triple jump', 'tj', 'DISTANCE_BEST', 'field', false, true, false, null),
   ('shot put', 'sp', 'DISTANCE_BEST', 'field', false, false, false, null),
   ('discus throw', 'dt', 'DISTANCE_BEST', 'field', false, false, false, null),
   ('javelin throw', 'jt', 'DISTANCE_BEST', 'field', false, false, false, null),
   ('hammer throw', 'ht', 'DISTANCE_BEST', 'field', false, false, false, null),
   ('high jump', 'hj', 'HEIGHT_PROGRESSION', 'field', false, false, false, null),
   ('pole vault', 'pv', 'HEIGHT_PROGRESSION', 'field', false, false, false, null)
  ) as v(name, event_key, scoring_type, event_group, lane_based, wind, single_final, field_size)
    on lower(regexp_replace(d.name, ' sprint$', '', 'i')) = v.name
 where d.championship_id is null
on conflict (discipline_id) do nothing;

-- RLS on with no policy: only the API (table owner) reads and writes them.
alter table athletics_disciplines enable row level security;
alter table athletics_settings enable row level security;
alter table athletics_entries enable row level security;
alter table athletics_rounds enable row level security;
alter table athletics_heats enable row level security;
alter table athletics_results enable row level security;
alter table athletics_attempts enable row level security;
alter table athletics_relay_legs enable row level security;
