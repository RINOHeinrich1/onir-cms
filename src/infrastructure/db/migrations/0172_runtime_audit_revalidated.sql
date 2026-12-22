-- 0172_runtime_audit_revalidated.sql
ALTER TABLE runtime_business_view_audits DROP CONSTRAINT IF EXISTS runtime_business_view_audits_event_type_check;
ALTER TABLE runtime_business_view_audits ADD CONSTRAINT runtime_business_view_audits_event_type_check CHECK (event_type IN ('executed','denied','revalidated'));
