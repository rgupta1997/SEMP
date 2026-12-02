-- A player's home city and state - the RDS twin of
-- supabase/migrations/20261201000000_user_location.sql.
--
-- STATUS: NOT APPLIED. Written 2026-12-01. Apply after 035_discipline_gender_result_type.sql.
--
-- State holds a name from INDIAN_STATES (packages/shared/src/profile.ts), validated
-- by the app. Idempotent.

alter table users add column if not exists city  varchar(80);
alter table users add column if not exists state varchar(60);
