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
