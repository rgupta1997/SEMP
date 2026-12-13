-- Event sections a super admin has hidden for now - the RDS twin of
-- supabase/migrations/20261212000000_event_hidden_sections.sql.
--
-- STATUS: NOT APPLIED. Keys come from HIDEABLE_EVENT_SECTIONS
-- (packages/shared/src/event-sections.ts), validated by the app. Idempotent.

alter table championships add column if not exists hidden_sections text[] not null default '{}';
