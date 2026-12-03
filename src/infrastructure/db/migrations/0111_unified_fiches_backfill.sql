-- 0111_unified_fiches_backfill.sql — socle fiches pour connaissances/photos/liens.
-- Migration additive + backfill idempotent. Les tables legacy restent en place.

ALTER TABLE fiche_collectes
  ADD COLUMN IF NOT EXISTS retrieval jsonb NOT NULL DEFAULT '{"mode":"search","indexFields":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS chat_link_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS scope_mode text NOT NULL DEFAULT 'global',
  ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS locked boolean NOT NULL DEFAULT false;

ALTER TABLE fiche_collectes DROP CONSTRAINT IF EXISTS fiche_collectes_scope_mode_check;
ALTER TABLE fiche_collectes ADD CONSTRAINT fiche_collectes_scope_mode_check
  CHECK (scope_mode IN ('global', 'restricted'));

ALTER TABLE fiches
  ADD COLUMN IF NOT EXISTS fiche_collecte_id uuid REFERENCES fiche_collectes (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legacy_id uuid,
  ADD COLUMN IF NOT EXISTS legacy_kind text,
  ADD COLUMN IF NOT EXISTS scope_mode text NOT NULL DEFAULT 'inherit';

ALTER TABLE fiches DROP CONSTRAINT IF EXISTS fiches_scope_mode_check;
ALTER TABLE fiches ADD CONSTRAINT fiches_scope_mode_check
  CHECK (scope_mode IN ('inherit', 'global', 'restricted', 'none'));

ALTER TABLE fiches DROP CONSTRAINT IF EXISTS fiches_legacy_kind_check;
ALTER TABLE fiches ADD CONSTRAINT fiches_legacy_kind_check
  CHECK (legacy_kind IS NULL OR legacy_kind IN ('connaissance', 'media_photo', 'media_lien'));

CREATE UNIQUE INDEX IF NOT EXISTS fiches_legacy_uidx
  ON fiches (organization_id, legacy_kind, legacy_id)
  WHERE legacy_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS fiches_fiche_collecte_idx
  ON fiches (organization_id, fiche_collecte_id);

CREATE TABLE IF NOT EXISTS fiche_categories (
  fiche_id uuid NOT NULL REFERENCES fiches (id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fiche_id, category_id)
);

CREATE INDEX IF NOT EXISTS fiche_categories_category_idx
  ON fiche_categories (category_id);

-- 1. Modèles par défaut, un jeu par organisation.
WITH models(key, label, description, fields, retrieval) AS (
  VALUES
    (
      'connaissances',
      'Connaissances',
      'Connaissances internes du mini-RAG.',
      jsonb_build_array(
        jsonb_build_object('name', 'titre', 'label', 'Titre', 'type', 'text', 'required', true),
        jsonb_build_object('name', 'contenu', 'label', 'Contenu', 'type', 'textarea', 'required', true)
      ),
      '{"mode":"index","indexFields":[{"name":"titre","label":"Titre"}],"maxCandidates":40,"maxResults":5}'::jsonb
    ),
    (
      'photos',
      'Photos',
      'Photos internes utilisables par les assistants.',
      jsonb_build_array(
        jsonb_build_object('name', 'libelle', 'label', 'Libellé', 'type', 'text', 'required', true),
        jsonb_build_object('name', 'description', 'label', 'Description', 'type', 'textarea', 'required', false),
        jsonb_build_object('name', 'fichier', 'label', 'Photo', 'type', 'file', 'required', true)
      ),
      '{"mode":"index","indexFields":[{"name":"libelle","label":"Libellé"}],"maxCandidates":40,"maxResults":5}'::jsonb
    ),
    (
      'liens',
      'Liens',
      'Liens internes utilisables par les assistants.',
      jsonb_build_array(
        jsonb_build_object('name', 'libelle', 'label', 'Libellé', 'type', 'text', 'required', true),
        jsonb_build_object('name', 'description', 'label', 'Description', 'type', 'textarea', 'required', false),
        jsonb_build_object('name', 'url', 'label', 'URL', 'type', 'url', 'required', true)
      ),
      '{"mode":"index","indexFields":[{"name":"libelle","label":"Libellé"}],"maxCandidates":40,"maxResults":5}'::jsonb
    )
)
INSERT INTO fiche_collectes
  (organization_id, key, label, description, intent, fields, render_template,
   instructions, version, retrieval, scope_mode, is_default, locked)
SELECT o.id, m.key, m.label, m.description, '', m.fields, '', '', 1,
       m.retrieval, 'global', true, true
  FROM organizations o
 CROSS JOIN models m
ON CONFLICT (organization_id, key) DO NOTHING;

-- 2. Backfill des connaissances.
WITH source AS (
  SELECT b.*,
         m.id AS model_id,
         m.key AS model_key,
         m.label AS model_label,
         m.description AS model_description,
         m.fields AS model_fields,
         ARRAY(
           SELECT l.id
             FROM unnest(b.chat_link_ids) AS raw(link_id)
             JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = b.organization_id
         ) AS valid_link_ids,
         CASE
           WHEN cardinality(b.chat_link_ids) = 0 THEN 'global'
           WHEN EXISTS (
             SELECT 1 FROM unnest(b.chat_link_ids) AS raw(link_id)
             JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = b.organization_id
           ) THEN 'restricted'
           ELSE 'none'
         END AS target_scope
    FROM base_connaissances b
    JOIN fiche_collectes m
      ON m.organization_id = b.organization_id AND m.key = 'connaissances'
)
INSERT INTO fiches
  (organization_id, created_by, created_at, data, archivee, fiche_key,
   definition, fiche_collecte_id, legacy_id, legacy_kind, scope_mode)
SELECT s.organization_id, s.created_by, s.created_at,
       jsonb_build_object('titre', s.titre, 'contenu', s.contenu),
       NOT s.actif, s.model_key,
       jsonb_build_object(
         'key', s.model_key,
         'label', s.model_label,
         'description', s.model_description,
         'systemPrompt', '',
         'fields', s.model_fields,
         'statuses', '[]'::jsonb,
         'renderTemplate', ''
       ),
       s.model_id, s.id, 'connaissance', s.target_scope
  FROM source s
ON CONFLICT (organization_id, legacy_kind, legacy_id) WHERE legacy_id IS NOT NULL
DO NOTHING;

INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id, created_at)
SELECT f.id, l.link_id, f.organization_id, f.created_at
  FROM fiches f
  JOIN base_connaissances b
    ON f.legacy_kind = 'connaissance'
   AND f.legacy_id = b.id
   AND f.organization_id = b.organization_id
  CROSS JOIN LATERAL unnest(b.chat_link_ids) AS l(link_id)
 WHERE f.legacy_kind = 'connaissance'
   AND EXISTS (
     SELECT 1 FROM chat_links cl
      WHERE cl.id = l.link_id AND cl.organization_id = f.organization_id
   )
ON CONFLICT DO NOTHING;

-- 3. Backfill des médias photos et liens.
WITH source AS (
  SELECT m.*,
         model.id AS model_id,
         model.key AS model_key,
         model.label AS model_label,
         model.description AS model_description,
         model.fields AS model_fields,
         CASE m.type WHEN 'photo' THEN 'media_photo' ELSE 'media_lien' END AS target_kind,
         CASE
           WHEN cardinality(m.chat_link_ids) = 0 THEN 'global'
           WHEN EXISTS (
             SELECT 1 FROM unnest(m.chat_link_ids) AS raw(link_id)
             JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = m.organization_id
           ) THEN 'restricted'
           ELSE 'none'
         END AS target_scope
    FROM medias m
    JOIN fiche_collectes model
      ON model.organization_id = m.organization_id
     AND model.key = CASE m.type WHEN 'photo' THEN 'photos' ELSE 'liens' END
)
INSERT INTO fiches
  (organization_id, created_by, created_at, data, archivee, fiche_key,
   definition, fiche_collecte_id, legacy_id, legacy_kind, scope_mode)
SELECT s.organization_id, s.created_by, s.created_at,
       CASE s.type
         WHEN 'photo' THEN jsonb_build_object(
           'libelle', s.libelle, 'description', s.description, 'fichier', s.fichier
         )
         ELSE jsonb_build_object(
           'libelle', s.libelle, 'description', s.description, 'url', s.url
         )
       END,
       NOT s.actif, s.model_key,
       jsonb_build_object(
         'key', s.model_key,
         'label', s.model_label,
         'description', s.model_description,
         'systemPrompt', '',
         'fields', s.model_fields,
         'statuses', '[]'::jsonb,
         'renderTemplate', ''
       ),
       s.model_id, s.id, s.target_kind, s.target_scope
  FROM source s
ON CONFLICT (organization_id, legacy_kind, legacy_id) WHERE legacy_id IS NOT NULL
DO NOTHING;

INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id, created_at)
SELECT f.id, l.link_id, f.organization_id, f.created_at
  FROM fiches f
  JOIN medias m
    ON f.legacy_id = m.id
   AND f.organization_id = m.organization_id
   AND f.legacy_kind IN ('media_photo', 'media_lien')
  CROSS JOIN LATERAL unnest(m.chat_link_ids) AS l(link_id)
 WHERE f.legacy_kind IN ('media_photo', 'media_lien')
   AND EXISTS (
     SELECT 1 FROM chat_links cl
      WHERE cl.id = l.link_id AND cl.organization_id = f.organization_id
   )
ON CONFLICT DO NOTHING;

-- 4. Catégories vers les fiches migrées.
INSERT INTO fiche_categories (fiche_id, category_id, created_at)
SELECT f.id, cc.category_id, cc.created_at
  FROM connaissance_categories cc
  JOIN fiches f
    ON f.legacy_kind = 'connaissance'
   AND f.legacy_id = cc.connaissance_id
ON CONFLICT DO NOTHING;

INSERT INTO fiche_categories (fiche_id, category_id, created_at)
SELECT f.id, mc.category_id, mc.created_at
  FROM media_categories mc
  JOIN fiches f
    ON f.legacy_kind IN ('media_photo', 'media_lien')
   AND f.legacy_id = mc.media_id
ON CONFLICT DO NOTHING;

-- 5. Portée des fiches legacy existantes.
UPDATE fiches f
   SET scope_mode = CASE
     WHEN EXISTS (SELECT 1 FROM fiche_chat_links l WHERE l.fiche_id = f.id)
       THEN 'restricted'
     ELSE 'inherit'
   END
 WHERE f.legacy_id IS NULL;

-- 6. Conserver les sélections de configurations sous forme d'IDs de fiches.
UPDATE chatbot_configs c
   SET data_selection = jsonb_set(
     coalesce(c.data_selection, '{}'::jsonb),
     '{ficheIds}',
     coalesce((
       SELECT jsonb_agg(DISTINCT f.id::text)
         FROM jsonb_array_elements_text(
           coalesce(c.data_selection->'connaissanceIds', '[]'::jsonb)
           || coalesce(c.data_selection->'mediaIds', '[]'::jsonb)
         ) ref(id)
         JOIN fiches f
           ON f.organization_id = c.organization_id
          AND f.legacy_id = ref.id::uuid
     ), '[]'::jsonb)
   )
 WHERE c.data_selection IS NOT NULL
   AND (
     jsonb_array_length(coalesce(c.data_selection->'connaissanceIds', '[]'::jsonb)) > 0
     OR jsonb_array_length(coalesce(c.data_selection->'mediaIds', '[]'::jsonb)) > 0
   );
