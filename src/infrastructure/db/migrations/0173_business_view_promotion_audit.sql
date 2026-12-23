-- Apply before deploying the promotion route.
ALTER TABLE runtime_business_view_audits
  DROP CONSTRAINT IF EXISTS runtime_business_view_audits_event_type_check,
  ADD CONSTRAINT runtime_business_view_audits_event_type_check
    CHECK (event_type IN ('executed','denied','revalidated','parameter.default.promoted'));
