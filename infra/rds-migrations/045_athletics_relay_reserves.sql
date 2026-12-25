-- Relay reserves: a roster keeps its named reserves after the 4 legs (leg_no 5-8).
-- Twin: supabase/migrations/20261225000000_athletics_relay_reserves.sql
alter table athletics_relay_legs drop constraint if exists athletics_relay_legs_leg_no_check;
alter table athletics_relay_legs add constraint athletics_relay_legs_leg_no_check check (leg_no between 1 and 8);
