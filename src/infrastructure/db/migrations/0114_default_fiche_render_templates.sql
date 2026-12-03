-- 0114_default_fiche_render_templates.sql — rendu lisible des modèles par défaut.

UPDATE fiche_collectes
   SET render_template = CASE key
     WHEN 'connaissances' THEN '# {{titre}}\n\n{{contenu}}'
     WHEN 'photos' THEN '# {{libelle}}\n\n{{description}}\n\n{{fichier}}'
     WHEN 'liens' THEN '# {{libelle}}\n\n{{description}}\n\n[Ouvrir le lien]({{url}})'
     ELSE render_template
   END,
   updated_at = now()
 WHERE is_default = true
   AND render_template = '';

UPDATE fiches f
   SET definition = jsonb_set(
     f.definition,
     '{renderTemplate}',
     to_jsonb(m.render_template),
     true
   )
  FROM fiche_collectes m
 WHERE f.legacy_id IS NOT NULL
   AND f.fiche_collecte_id = m.id
   AND m.is_default = true
   AND m.render_template <> ''
   AND (f.definition->>'renderTemplate' IS NULL OR f.definition->>'renderTemplate' = '');
