/** Prédicat commun ; alias fixes fiches/m et paramètre $2 = lien courant. */
export const FICHE_RUNTIME_SCOPE_SQL = `(
              fiches.scope_mode = 'global'
              OR (
                fiches.scope_mode = 'inherit'
                AND (m.scope_mode = 'global' OR $2 = ANY(m.chat_link_ids))
              )
              OR (
                fiches.scope_mode = 'restricted'
                AND EXISTS (
                  SELECT 1 FROM fiche_chat_links scope
                   WHERE scope.fiche_id = fiches.id
                     AND scope.organization_id = fiches.organization_id
                     AND scope.chat_link_id = $2
                )
              )
            )`;
