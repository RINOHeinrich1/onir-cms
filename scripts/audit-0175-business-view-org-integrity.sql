-- Audit non destructif des contraintes composites 0175 (ADR-0193 / M01 / M03).
-- Exécuter en lecture seule avec le rôle migration/owner (BYPASSRLS) : un rôle
-- applicatif soumis à RLS pourrait masquer des lignes d’une autre organisation.
WITH
view_mismatch AS (
  SELECT a.id
  FROM business_view_attachments a
  LEFT JOIN business_views v
    ON v.organization_id = a.organization_id AND v.id = a.business_view_id
  WHERE v.id IS NULL
),
link_mismatch AS (
  SELECT a.id
  FROM business_view_attachments a
  LEFT JOIN chat_links l
    ON l.organization_id = a.organization_id AND l.id = a.chat_link_id
  WHERE l.id IS NULL
),
binding_attachment_mismatch AS (
  SELECT b.id
  FROM template_business_view_bindings b
  LEFT JOIN business_view_attachments a
    ON a.organization_id = b.organization_id AND a.id = b.attachment_id
  WHERE a.id IS NULL
),
binding_link_mismatch AS (
  SELECT b.id
  FROM template_business_view_bindings b
  LEFT JOIN chat_links l
    ON l.organization_id = b.organization_id AND l.id = b.link_id
  WHERE b.link_id IS NOT NULL AND l.id IS NULL
)
SELECT 'business_view_attachments_view_org_fk' AS constraint_name, count(*) AS offending_rows
FROM view_mismatch
UNION ALL
SELECT 'business_view_attachments_link_org_fk', count(*) FROM link_mismatch
UNION ALL
SELECT 'template_bv_bindings_attachment_org_fk', count(*) FROM binding_attachment_mismatch
UNION ALL
SELECT 'template_bv_bindings_link_org_fk', count(*) FROM binding_link_mismatch;
