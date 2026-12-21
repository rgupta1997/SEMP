-- Link organisations, players and venues to a city in geo_cities.
--
-- STATUS: NOT APPLIED. Written 2026-12-20. RDS twin: infra/rds-migrations/043_geo_city_links.sql.
-- Needs 20261220000000_geo_cities first. The text columns (city, state, country) stay as
-- the display copy the app fills from the picked city. Event host cities follow their
-- venues, so venues.city_id covers events too. Additive only. Idempotent.

alter table organizations add column if not exists city_id integer references geo_cities(id);
alter table users add column if not exists city_id integer references geo_cities(id);
alter table venues add column if not exists city_id integer references geo_cities(id);

create index if not exists idx_organizations_city_id on organizations (city_id);
create index if not exists idx_users_city_id on users (city_id);
create index if not exists idx_venues_city_id on venues (city_id);

