-- A player's home city and state, set by the player on their sports profile.
-- Twin: infra/rds-migrations/039_user_location.sql. Idempotent.
--
-- State holds a name from INDIAN_STATES (packages/shared/src/profile.ts); the app
-- validates it, so no check constraint here (a renamed UT should not need a migration).

alter table users add column if not exists city  varchar(80);
alter table users add column if not exists state varchar(60);
