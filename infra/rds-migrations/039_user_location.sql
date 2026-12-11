-- A player's home city and state - the RDS twin of
-- supabase/migrations/20261201000000_user_location.sql.
--
-- STATUS: APPLIED to RDS 2026-12-11 (snapshot semp-prod-pre-uat-deploy-20261211). Numbered 039
-- because 036-038 were taken by the SaaS plans / Razorpay twins.
--
-- State holds a name from INDIAN_STATES (packages/shared/src/profile.ts), validated
-- by the app. Idempotent.

alter table users add column if not exists city  varchar(80);
alter table users add column if not exists state varchar(60);
