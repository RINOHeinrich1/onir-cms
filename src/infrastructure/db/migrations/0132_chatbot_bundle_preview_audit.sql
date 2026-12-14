-- ADR 0175 B03.D: allow content-free preview events; no plan persistence.
ALTER TABLE chatbot_bundle_audit DROP CONSTRAINT chatbot_bundle_audit_operation_check;
ALTER TABLE chatbot_bundle_audit ADD CONSTRAINT chatbot_bundle_audit_operation_check
  CHECK (operation IN ('export', 'preview'));
