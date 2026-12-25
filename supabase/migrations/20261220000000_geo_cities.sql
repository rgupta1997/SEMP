-- City list for searchable city fields: countries, states, cities and their other names,
-- loaded from GeoNames (geonames.org, CC BY 4.0) by apps/api/scripts/import-geonames.ts.
--
-- STATUS: NOT APPLIED. Written 2026-12-20. RDS twin: infra/rds-migrations/041_geo_cities.sql.
-- Additive only: nothing that exists is changed. Linking organizations, users, venues and
-- championships to cities comes in a later migration. Idempotent.

create table if not exists geo_countries (
  code  char(2) primary key,
  name  varchar(100) not null
);

-- id is GeoNames' admin1 key ('IN.19'). Indian state names match INDIAN_STATES (users.state).
create table if not exists geo_states (
  id            varchar(20) primary key,
  country_code  char(2) not null references geo_countries(code),
  code          varchar(20) not null,
  name          varchar(120) not null,
  constraint geo_states_country_code_key unique (country_code, code)
);

-- id is the GeoNames id, so a re-import updates the same row. hidden and manual rows are
-- never touched by a re-import.
create table if not exists geo_cities (
  id            integer primary key,
  name          varchar(200) not null,
  ascii_name    varchar(200) not null,
  state_id      varchar(20) references geo_states(id),
  country_code  char(2) not null references geo_countries(code),
  population    integer not null default 0,
  lat           double precision not null,
  lng           double precision not null,
  feature_code  varchar(10) not null,
  hidden        boolean not null default false,
  source        varchar(16) not null default 'geonames',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint geo_cities_source_check check (source in ('geonames', 'manual')),
  constraint geo_cities_population_check check (population >= 0)
);

create table if not exists geo_city_aliases (
  city_id  integer not null references geo_cities(id) on delete cascade,
  alias    varchar(200) not null,
  source   varchar(16) not null default 'geonames',
  primary key (city_id, alias),
  constraint geo_city_aliases_source_check check (source in ('geonames', 'manual'))
);

-- Starts-with search on the lowercase name and aliases; ranking tie-break by country and size.
create index if not exists idx_geo_cities_ascii_name on geo_cities (lower(ascii_name) text_pattern_ops);
create index if not exists idx_geo_cities_name on geo_cities (lower(name) text_pattern_ops);
create index if not exists idx_geo_cities_country_pop on geo_cities (country_code, population desc);
create index if not exists idx_geo_cities_state on geo_cities (state_id);
create index if not exists idx_geo_city_aliases_alias on geo_city_aliases (lower(alias) text_pattern_ops);

-- RLS on with no policy: only the API (table owner) reads and writes them.
alter table geo_countries enable row level security;
alter table geo_states enable row level security;
alter table geo_cities enable row level security;
alter table geo_city_aliases enable row level security;
