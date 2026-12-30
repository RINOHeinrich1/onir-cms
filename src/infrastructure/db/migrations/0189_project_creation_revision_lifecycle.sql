-- ADR-0198 UI05-D3-COVERAGE-PREPARATION: cycle de vie des révisions.
-- Fonctionnalités différées explicitement acceptées lors de la confirmation
-- d'un cadrage partiel (aucune omission silencieuse).
ALTER TABLE project_creation_revisions
  ADD COLUMN deferred_accepted jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMENT ON COLUMN project_creation_revisions.deferred_accepted IS
  'Fonctionnalités différées explicitement acceptées à la confirmation (cadrage partial uniquement).';
