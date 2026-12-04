# Plan d’intégration — UI Données, permissions et actions groupées

- **Date** : 2026-12-04
- **ADR** : 0147
- **Base recommandée** : `challenge/unified-data-runtime`
- **Objectif** : livrer la permission par défaut des modèles, la sélection
  accessible dans les chatbots et les actions groupées sur les fiches.

## Principes

- La sécurité est appliquée côté serveur.
- Aucune modification de la logique de récupération runtime.
- Les fiches existantes conservent leur portée.
- Les actions groupées sont explicites, confirmées et transactionnelles.
- Toute UI doit rester responsive et sans débordement.

## Étape 1 — Migration et domaine des modèles

1. Créer `0117_fiche_model_default_scope.sql` :
   - `default_scope_mode text NOT NULL DEFAULT 'global'` ;
   - contrainte `global | restricted | none` ;
   - `default_chat_link_ids uuid[] NOT NULL DEFAULT '{}'`.
2. Ajouter les champs à `FicheCollecte` :
   - `defaultScopeMode` ;
   - `defaultChatLinkIds`.
3. Ajouter les colonnes au repository `fiche-collecte-repository.ts`.
4. Ajouter une méthode `setDefaultScope` au port et au repository.

## Étape 2 — Création de fiche avec permission du modèle

1. Modifier `createFiche` pour résoudre :
   ```text
   scopeMode fourni > modèle.defaultScopeMode > global
   ```
2. Si la portée est `restricted`, utiliser les chatbots fournis ou
   `defaultChatLinkIds`.
3. Refuser `restricted` sans chatbot.
4. Ne pas modifier les fiches existantes.

## Étape 3 — API et UI de configuration du modèle

1. Ajouter un endpoint dédié :
   ```text
   PATCH /api/fiches-collecte/[id]/default-scope
   ```
2. Autoriser la modification même pour un modèle verrouillé.
3. Ajouter au formulaire de modèle :
   - permission par défaut ;
   - chatbots par défaut si `restricted`.
4. Afficher un résumé dans la page du modèle.

## Étape 4 — Éligibilité des fiches pour un chatbot

1. Ajouter une méthode serveur qui retourne les fiches d’un modèle avec :
   ```ts
   { fiche, eligible, reason }
   ```
2. Règles :
   - `global` → éligible ;
   - `restricted` + `fiche_chat_links` → éligible ;
   - `restricted` sans lien → inéligible ;
   - `none` → inéligible ;
   - `inherit` → portée du modèle.
3. Exposer ces informations dans l’API utilisée par `ChatbotUnifiedDataSources`.
4. Refuser côté serveur une sélection contenant une fiche inéligible.

## Étape 5 — UI de sélection dans Alimentation

1. Afficher les fiches inéligibles avec :
   - checkbox désactivée ;
   - badge « Restreinte » ou « Sans accès » ;
   - tooltip explicatif.
2. Ajouter l’icône de configuration à droite de chaque fiche :
   ```text
   /donnees/{modelKey}/{ficheId}
   ```
3. Conserver la recherche et la pagination.
4. Ne pas réactiver une fiche inéligible lors d’un enregistrement.

## Étape 6 — API d’actions groupées

1. Ajouter :
   ```text
   PATCH /api/fiches/bulk
   ```
2. Entrée :
   ```json
   {
     "ficheIds": ["..."],
     "scopeMode": "global | restricted | none",
     "chatLinkIds": ["..."],
     "categoryIds": ["..."],
     "categoryMode": "add | remove"
   }
   ```
3. Contrôles :
   - `project:write` ;
   - 1..500 fiches ;
   - même organisation ;
   - `restricted` exige des chatbots ;
   - transaction unique ;
   - réponse avec compteurs.
4. Ne jamais accepter un ID hors sélection ou hors organisation.

## Étape 7 — UI d’actions groupées

1. Ajouter les cases à cocher sur les cartes de fiches.
2. Ajouter « Tout sélectionner » sur les résultats filtrés.
3. Ajouter une barre courte avec :
   - nombre sélectionné ;
   - **Modifier la sélection** ;
   - annuler.
4. Créer une page dédiée `/donnees/{modele}/modifier` avec bouton retour,
   portée, chatbots et catégories.
5. Confirmation avant application.
5. Rafraîchir la liste et vider la sélection après succès.
6. Responsive : barre condensée sur mobile, pas de débordement.

## Étape 8 — Tests

1. Domaine :
   - résolution de portée par défaut ;
   - `restricted` sans chatbot rejeté.
2. Repository :
   - création avec permission du modèle ;
   - mise à jour de la permission sans toucher aux fiches existantes.
3. Intégration PostgreSQL :
   - éligibilité `global`, `restricted`, `none`, `inherit` ;
   - action groupée transactionnelle ;
   - refus d’un ID d’une autre organisation ;
   - ajout/retrait de catégories.
4. UI :
   - fiche inéligible non sélectionnable ;
   - icône de configuration ;
   - sélection filtrée ;
   - confirmation groupée.
5. Non-régression :
   - création/édition de fiche ;
   - runtime chatbot ;
   - actions individuelles.

## Étape 9 — Validation

```bash
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run build
```

Puis validation manuelle :

- modèle `global` par défaut ;
- modèle `restricted` par défaut ;
- fiche restreinte à un autre chatbot ;
- sélection groupée de portée et catégories ;
- absence de débordement mobile.

## Livraison

- Aucun merge sans validation.
- Aucun déploiement production.
- Préprod uniquement après validation des tests.
