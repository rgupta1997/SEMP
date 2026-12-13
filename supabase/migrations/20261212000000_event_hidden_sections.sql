-- Event sections a super admin has hidden for now (standings, stats, communications,
-- awards, certificates). Hidden ones are gone from everyone else's nav and URLs.
-- Twin: infra/rds-migrations/040_event_hidden_sections.sql. Idempotent.
--
-- Keys come from HIDEABLE_EVENT_SECTIONS (packages/shared/src/event-sections.ts),
-- validated by the app.

alter table championships add column if not exists hidden_sections text[] not null default '{}';
