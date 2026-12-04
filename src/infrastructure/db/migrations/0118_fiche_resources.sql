-- ADR 0152 : ressources binaires de fiches, distinctes des pièces de conversation.
-- Le registre permet une comptabilisation des octets indépendante du JSON des fiches.
CREATE TABLE IF NOT EXISTS fiche_resources (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  storage_key text NOT NULL PRIMARY KEY,
  mime text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_key LIKE 'orgs/' || organization_id::text || '/fiche-resources/%')
);
CREATE INDEX IF NOT EXISTS fiche_resources_org_idx ON fiche_resources(organization_id);
