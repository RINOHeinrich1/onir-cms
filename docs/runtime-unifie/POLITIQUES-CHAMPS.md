# Patch 01 — Politiques d'exploitation des champs

Base : `onir-cms-challenge-conversation-sources.zip` (snapshot fourni après Biome).
Voir ADR 0149. Aucun changement de contrat public `message.sources`, de schéma SQL,
de dépendance npm ou de template externe.

## Configuration

```json
{
  "dataSources": {
    "models": {
      "produits": {
        "enabled": true,
        "mode": "all",
        "ficheIds": [],
        "fieldUsage": {
          "nom": "context_and_source",
          "prix": "context_and_source",
          "photo": "context_and_source",
          "description": "context",
          "cout_fournisseur": "excluded"
        }
      }
    }
  }
}
```

Les autres champs sont exclus dans cette configuration explicite. La description
peut apparaître dans le texte généré. Pour les anciens modèles, le bouton d'activation
conserve uniquement les champs déjà publics, exclut les autres et peut donc réduire le contexte IA. Les champs utiles doivent être réactivés individuellement.
Vérifier les champs indexés : un index dont tous les champs sont exclus ne permet
plus la récupération. Les champs inconnus ou non indexables sont également ignorés au runtime et refusés à l’enregistrement de la stratégie. Un catalogue sans valeurs ne déclenche pas d’appel IA. Les médias/citations legacy nécessitent un accord explicite
après migration ; la galerie indépendante du modèle est désactivée. Voir l'ADR
pour les limites des historiques et des autres mécanismes d'accès aux données.

## Recette

1. `git apply --check onir-cms-field-usage.patch`, `git apply ...`, `git diff --check`.
2. `npm run check:full` ; corriger les éventuels diagnostics Biome sans changer la logique.
3. Créer une fiche avec un marqueur secret, l'exclure, l'inclure dans la configuration
   d'index ; vérifier avec index/search/hybrid que le marqueur n'est pas envoyé aux IA.
4. Vérifier qu'un champ `context` peut alimenter la réponse mais n'est pas dans `sources`,
   et qu'un champ `context_and_source` apparaît dans les données structurées.
5. Tester l'ajout d'un champ au modèle, une politique vide, les configurations historiques
   avec `publicFields` absent ou vide et une politique invalide.
6. Tester photos et liens legacy, titres de citations, galerie du Host, expiration et
   révocation d'une URL de ressource signée dans PostgreSQL réel.
7. Vérifier le portail OTP, les missions de collecte et hybrides, les anciennes conversations
   et les surfaces existantes. Les anciennes réponses ne sont pas purgées.

Le patch ne constitue pas une validation CI ou préproduction. Les lots suivants restent
indépendants : sélection finale des sources, données imbriquées, ressources non-images,
illustration différée, harmonisation SDK et ADR de migration des templates.

## Vérifications effectuées lors de la préparation

13 scénarios exécutés via Node et transpilation TypeScript avec repositories et
fournisseur IA simulés : parseur, priorité de la politique, compatibilité historique,
index/search/hybrid, absence de recherche sur un secret exclu, politique vide,
absence de fallback sur un index exclu, adaptateur legacy et signature liée au champ.
La suite Vitest, le lint Biome, le typecheck complet, le build Next.js et les tests
PostgreSQL n'ont pas été exécutés : dépendances npm absentes de l'environnement.
La recette doit notamment vérifier les appels HTTP réels après révocation.


## Lot 01-bis — stabilisation

- Capacité d'indexation partagée et suppression des candidats sans valeurs indexées.
- Activation sécurisée : nouveaux champs et champs précédemment non publics exclus.
- Avertissements UI : contexte non confidentiel, galerie legacy désactivée,
  limitation aux images internes et URL externes non révocables.
- Relecture directe de la configuration dans la route de ressources signées.
- Tests du Host, de la configuration, du runtime et du handler HTTP avec PostgreSQL
  réel et stockage simulé (`tests/integration/conversation-source-resource.test.ts`).

Le patch complémentaire se base sur le lot 01 avant le formatage Biome de la revue.
Les résultats de la validation locale du lot 01 ne valent pas validation du lot 01-bis.
Exécuter `npm run check:full` sur la branche cible. Les fichiers internes non-images,
la migration des templates et l'harmonisation détaillée de l'observabilité restent
dans leurs lots respectifs.

Vérifications locales du lot 01-bis : 25 scénarios d'assertions de domaine et de
runtime (dont les 13 précédents) et 9 scénarios du handler HTTP avec repositories
et stockage simulés. Ce ne sont pas des tests Vitest ni PostgreSQL exécutés.
La route de ressources et ses tests d'intégration utilisent une configuration
non cachée pour vérifier les autorisations courantes. Une vérification HTTP via
un serveur Next.js réel, ainsi que les tests PostgreSQL de la suite, restent requis.


## Lot 02.A — Résolveur de récupération commun

Base : `onir-cms-challenge-field-usage-complete.zip` (commit annoncé `c323b01`).
Le correctif de fallback de la revue est conservé pour les anciens chemins sans
modèle et isolé dans `legacy-model-retrieval.ts`. Pour tout modèle présent,
`resolveModelRetrieval` conserve la configuration normalisée ou déduit l'index
à partir des champs déclarés et indexables. Un modèle sans indexable ne reçoit
pas de champ fictif. La résolution précède le filtrage des politiques ; aucun
fallback n'est déclenché par l'exclusion d'un index explicite.

Voir le complément 02.A de l'ADR 0149 et les tests `model-retrieval.test.ts`,
`unified-data-sources.test.ts`. Contrôler les contacts, photos/liens, un modèle
personnalisé sans configuration, un modèle sans indexable, et les trois
stratégies configurées. Aucune modification des templates ou du contrat SDK.

Validation locale de 02.A (avant revue indépendante) : 25 scénarios du lot
01-bis rejoués et 31 scénarios ciblés (résolveur, stratégies index/search/hybrid,
modèles système/personnalisés, index vide, sélection legacy sans modèle), via
assertions Node.js et transpilation TypeScript avec repositories/IA simulés.
Les 11 cas du nouveau fichier de tests du résolveur ont été exécutés par un
harnais d'assertions, non par Vitest. La suite complète, Biome, le typecheck
complet, PostgreSQL et le build restent à valider dans l'environnement du projet.

## Complément lot 04

La limitation historique aux images internes est levée pour les formats et
chemins décrits dans [ADR 0152](../adr/0152-resolution-generique-ressources-fiches.md).
L’autorisation d’un champ ne garantit toujours ni l’existence du fichier, ni
sa disponibilité technique ; les URL externes restent non révocables.
