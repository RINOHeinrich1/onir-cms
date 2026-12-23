-- ADR-0193 / M01 : cohérence inter-organisations des attachements et bindings de vues métier.
-- Les contraintes sont ajoutées NOT VALID pour ne pas bloquer sur un historique incohérent ;
-- elles s'appliquent immédiatement aux nouvelles écritures. Valider après audit des lignes existantes.
ALTER TABLE business_views
  ADD CONSTRAINT business_views_org_id_uidx UNIQUE (organization_id, id);

ALTER TABLE business_view_attachments
  ADD CONSTRAINT business_view_attachments_org_id_uidx UNIQUE (organization_id, id);

ALTER TABLE business_view_attachments
  ADD CONSTRAINT business_view_attachments_view_org_fk
  FOREIGN KEY (organization_id, business_view_id)
  REFERENCES business_views (organization_id, id) ON DELETE CASCADE NOT VALID;

ALTER TABLE business_view_attachments
  ADD CONSTRAINT business_view_attachments_link_org_fk
  FOREIGN KEY (organization_id, chat_link_id)
  REFERENCES chat_links (organization_id, id) ON DELETE CASCADE NOT VALID;

ALTER TABLE template_business_view_bindings
  ADD CONSTRAINT template_bv_bindings_attachment_org_fk
  FOREIGN KEY (organization_id, attachment_id)
  REFERENCES business_view_attachments (organization_id, id) ON DELETE CASCADE NOT VALID;

ALTER TABLE template_business_view_bindings
  ADD CONSTRAINT template_bv_bindings_link_org_fk
  FOREIGN KEY (organization_id, link_id)
  REFERENCES chat_links (organization_id, id) ON DELETE CASCADE NOT VALID;
