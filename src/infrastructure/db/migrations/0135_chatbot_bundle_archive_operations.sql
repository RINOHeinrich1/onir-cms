-- ADR 0175 B06.B: journal technique autorisé par le mainteneur.
-- 0133 inchangée. Ce fichier ne concerne pas les webhooks.
-- Pas de FK en cascade vers le tenant/l'acteur : un tenant supprimé ne doit
-- pas faire disparaître l'inventaire des PUT encore à réconcilier.
CREATE TABLE chatbot_bundle_archive_operations (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  request_mac text NOT NULL CHECK (request_mac ~ '^[a-f0-9]{64}$'),
  archive_digest text NOT NULL CHECK (archive_digest ~ '^[a-f0-9]{64}$'),
  plan_hash text NOT NULL CHECK (plan_hash ~ '^[a-f0-9]{64}$'),
  storage_location_id text NOT NULL CHECK (storage_location_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  state text NOT NULL DEFAULT 'prepared' CHECK (state IN
    ('prepared', 'commit_pending', 'committed', 'cleanup_pending', 'cleaned')),
  epoch bigint NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  lease_owner uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL)),
  UNIQUE (organization_id, actor_id, idempotency_key),
  UNIQUE (id, organization_id)
);
CREATE INDEX chatbot_bundle_archive_recovery_idx
  ON chatbot_bundle_archive_operations (state, updated_at)
  WHERE state NOT IN ('committed', 'cleaned');

-- Inventaire immuable en identité : une clé ne peut appartenir à deux opérations.
-- 1200 = 2 packages de 500 fichiers + 100 ressources + marge bornée.
CREATE TABLE chatbot_bundle_archive_objects (
  operation_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 1199),
  storage_key text NOT NULL UNIQUE,
  namespace text NOT NULL CHECK (namespace IN ('media', 'fiche-resource')),
  mime text NOT NULL CHECK (length(mime) BETWEEN 1 AND 150),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'attempted', 'verified', 'absent')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation_id, ordinal),
  FOREIGN KEY (operation_id, organization_id)
    REFERENCES chatbot_bundle_archive_operations(id, organization_id) ON DELETE RESTRICT,
  CHECK (storage_key LIKE 'orgs/' || organization_id::text || '/%'),
  CHECK (storage_key ~ '^orgs/[0-9a-f-]{36}/(fiche-resources/)?[0-9a-f-]{36}\.[a-z0-9]+(-[a-z0-9]{1,16})?$'),
  CHECK ((namespace = 'fiche-resource') = (storage_key LIKE '%/fiche-resources/%'))
);
-- Pas de plan, prompt, données, URLs signées, secrets ni octets dans ces tables.
-- Aucune suppression de journal non réconcilié par TTL/ON DELETE CASCADE.
