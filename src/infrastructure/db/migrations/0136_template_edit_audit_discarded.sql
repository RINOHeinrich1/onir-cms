ALTER TABLE template_edit_audit_events
  DROP CONSTRAINT IF EXISTS template_edit_audit_events_event_check;

ALTER TABLE template_edit_audit_events
  ADD CONSTRAINT template_edit_audit_events_event_check
  CHECK (event = ANY (ARRAY[
    'session_started'::text,
    'session_resumed'::text,
    'user_message'::text,
    'assistant_message'::text,
    'skill_routing'::text,
    'target_candidates'::text,
    'clarification_required'::text,
    'noop'::text,
    'plan_attempt'::text,
    'proposal_created'::text,
    'proposal_rejected'::text,
    'proposal_applied'::text,
    'proposal_discarded'::text,
    'link_saved'::text,
    'ambiguous'::text,
    'not_found'::text,
    'error'::text
  ]));
