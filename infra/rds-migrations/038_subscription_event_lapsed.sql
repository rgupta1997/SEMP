-- The 'lapsed' subscription history kind - the RDS twin of
-- supabase/migrations/20261201000000_subscription_event_lapsed.
--
-- Applied to UAT (semp-prod) 2026-12-10, after snapshot semp-prod-pre-uat-deploy-20261210.
-- Statements are sent one at a time (apps/api/scripts/apply-migration.ts), NOT inside
-- BEGIN/COMMIT: saas_plans builds an index CONCURRENTLY and adds an enum value.

-- One more subscription history kind:
--   lapsed - a paid plan reached its period end without a renewal payment and the
--            holder fell back to the free plan (subscription.service applyDuePlanChanges)
--
-- Widening a CHECK only: every row the old list allowed is still allowed, so code
-- deployed before this keeps working.
alter table subscription_events drop constraint if exists subscription_events_kind_check;
alter table subscription_events add constraint subscription_events_kind_check check (kind in (
  'subscribed', 'upgraded', 'downgrade_scheduled', 'downgrade_cancelled',
  'downgrade_applied', 'renewed', 'cancelled', 'lapsed',
  'admin_set', 'default_grant'
));
