-- Un ancien parcours ne vaut jamais consentement à partager le catalogue métier.
ALTER TABLE project_creations
  ADD COLUMN use_existing_resources boolean NOT NULL DEFAULT false;

-- Codes du validateur uniquement. Aucune réponse brute, valeur ou demande.
ALTER TABLE project_brief_framings
  ADD COLUMN validation_codes text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(validation_codes) <= 24);
