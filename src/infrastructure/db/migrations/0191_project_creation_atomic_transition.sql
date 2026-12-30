-- ADR-0198 R2: each application transition consumes a single opaque state.
ALTER TABLE project_creations
  ADD COLUMN state_token uuid NOT NULL DEFAULT gen_random_uuid();

-- Upgrade with all old R2 writers stopped. Recover only proven native commits.
UPDATE project_creations f
SET project_id=j.project_id, status='created', error_code=NULL,
    state_token=gen_random_uuid(), updated_at=now()
FROM project_final_plan_commits j
WHERE f.organization_id=j.organization_id AND f.actor_id=j.actor_id
  AND f.commit_idempotency_key=j.idempotency_key
  AND j.route='ai_creation' AND f.plan_hash=j.plan_hash
  AND f.project_id IS NULL;

-- Pre-patch creating without a committed journal row is safe to review again.
-- If a journal exists but is inconsistent, leave the flow blocked, not replayable.
UPDATE project_creations f
SET status='composed', plan_hash=NULL, plan_basis_hash=NULL, choices='[]'::jsonb,
    state_token=gen_random_uuid(), updated_at=now()
WHERE f.status='creating' AND f.project_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM project_final_plan_commits j
    WHERE j.organization_id=f.organization_id AND j.actor_id=f.actor_id
      AND j.idempotency_key=f.commit_idempotency_key
  );

-- Existing but inconsistent result: do not authorize another commit from this
-- workflow. Preserve the journal and all resources for explicit review.
UPDATE project_creations f
SET status='creating', error_code='legacy_commit_conflict',
    state_token=gen_random_uuid(), updated_at=now()
WHERE f.project_id IS NULL
  AND EXISTS (
    SELECT 1 FROM project_final_plan_commits j
    WHERE j.organization_id=f.organization_id AND j.actor_id=f.actor_id
      AND j.idempotency_key=f.commit_idempotency_key
  );
