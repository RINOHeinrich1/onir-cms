# Audit et validation des contraintes 0175

Les quatre clés étrangères composites ajoutées par la migration
`0175_business_view_attachment_org_integrity.sql` sont créées `NOT VALID` :
elles protègent immédiatement les nouvelles écritures sans bloquer sur un
historique éventuellement incohérent. Aucune donnée n'est corrigée automatiquement.

## 1. Audit non destructif

Exécuter `scripts/audit-0175-business-view-org-integrity.sql` avec le rôle
migration/owner (BYPASSRLS), sinon RLS peut masquer les lignes d’une autre
organisation, et vérifier que chaque `offending_rows` vaut `0` :

```sql
-- Détail des lignes en écart, si un compteur est non nul
SELECT a.id, a.organization_id, a.business_view_id
FROM business_view_attachments a
LEFT JOIN business_views v
  ON v.organization_id = a.organization_id AND v.id = a.business_view_id
WHERE v.id IS NULL;

SELECT a.id, a.organization_id, a.chat_link_id
FROM business_view_attachments a
LEFT JOIN chat_links l
  ON l.organization_id = a.organization_id AND l.id = a.chat_link_id
WHERE l.id IS NULL;

SELECT b.id, b.organization_id, b.attachment_id
FROM template_business_view_bindings b
LEFT JOIN business_view_attachments a
  ON a.organization_id = b.organization_id AND a.id = b.attachment_id
WHERE a.id IS NULL;

SELECT b.id, b.organization_id, b.link_id
FROM template_business_view_bindings b
LEFT JOIN chat_links l
  ON l.organization_id = b.organization_id AND l.id = b.link_id
WHERE b.link_id IS NOT NULL AND l.id IS NULL;
```

## 2. Traitement d'une incohérence historique

Ne jamais supprimer, réattribuer ou modifier automatiquement une ligne. Faire
valider par le propriétaire métier la correction explicite (rattachement à la
bonne organisation ou désactivation), l'appliquer dans une migration dédiée,
puis relancer l'audit.

## 3. Validation ultérieure

Uniquement après audit à `0`, sur l'environnement cible et dans une transaction :

```sql
BEGIN;
ALTER TABLE business_view_attachments
  VALIDATE CONSTRAINT business_view_attachments_view_org_fk;
ALTER TABLE business_view_attachments
  VALIDATE CONSTRAINT business_view_attachments_link_org_fk;
ALTER TABLE template_business_view_bindings
  VALIDATE CONSTRAINT template_bv_bindings_attachment_org_fk;
ALTER TABLE template_business_view_bindings
  VALIDATE CONSTRAINT template_bv_bindings_link_org_fk;
COMMIT;
```

Si une validation échoue, la transaction est annulée et l'audit doit être
repris avant toute nouvelle tentative.
