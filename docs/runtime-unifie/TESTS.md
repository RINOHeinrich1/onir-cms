# Protocole de validation et de challenge

## État réel de la validation locale

| Vérification | Résultat |
|---|---|
| Transpilation TypeScript des 20 fichiers modifiés/ajoutés | 0 diagnostic syntaxique |
| Contrôles directs du moteur, des stratégies et de la projection SQL (ports simulés) | 12/12 |
| Scénarios du fichier `tests/send-message-mission.test.ts` (lanceur local d'assertions et mocks simples, pas Vitest) | 5/5 |
| `git diff --check` | OK |
| `npm ci --offline` | Bloqué : dépendances non présentes dans le cache |
| Connexion au registre npm | Bloquée : résolution DNS `EAI_AGAIN` |
| Typecheck complet, lint Biome, build Next.js, Vitest | Non exécutés |
| PostgreSQL réel / préproduction | Non exécutés |

Les tests ajoutés sont du code exécutable avec les dépendances du projet ; les contrôles locaux n'ont pas vérifié l'intégralité de leurs assertions via Vitest. En particulier, le contrôle SQL local utilise un faux Pool et vérifie la forme de la requête, pas son exécution par PostgreSQL.

### Tests Vitest à lancer

```bash
npm ci
npm test -- tests/unified-data-sources.test.ts tests/send-message-mission.test.ts tests/retrieve-fiches.test.ts tests/search-fiches-by-index.test.ts tests/select-fiches-by-index.test.ts tests/select-chat-media.test.ts tests/chatbot-missions.test.ts tests/chatbot-data-runtime.test.ts
npm run typecheck
npm run lint
npm test
npm run build
```

### PostgreSQL réel

Le test d'intégration utilise le helper existant `setupDb()`, qui **supprime et recrée le schéma `public`** puis applique les migrations. Utiliser uniquement une base PostgreSQL jetable dédiée aux tests (nom contenant `test`), jamais la production ni la préproduction.

```bash
export TEST_DATABASE_URL='postgresql://utilisateur:mot_de_passe@localhost:5432/onir_cms_test'
npm run test:integration -- tests/integration/unified-data-runtime.test.ts
npm run test:integration
```

Le test SQL couvre les portées `global`, `inherit`, `restricted`, `none`, une fiche archivée, un modèle absent, une sélection vide, une fiche d'un autre tenant et la révocation d'un droit malgré un tableau dénormalisé obsolète. Il doit être exécuté avant le déploiement.

## Challenge préproduction (sur instance isolée)

1. Déployer la branche de challenge sur une instance distincte avec les migrations existantes appliquées et un jeu de données de test. Activer `ONIR_DATA_SOURCE_TRACE=1`. Conserver la révision déployée et la version effective de la configuration du chatbot.
2. Dans `/donnee`, préparer une fiche de connaissance en portée globale, rattachée à `connaissances`, contenant une adresse de contact de test. Dans le chatbot d'information, activer le modèle et sélectionner uniquement cette fiche. Lancer une nouvelle conversation publique.
3. Demander « Comment contacter ONIR-CMS ? ». Contrôler la réponse, la référence de connaissance et les traces `reply_route`, `dependencies`, `models`, `repository`, `retrieval`, `context`. La réponse doit contenir les coordonnées de la fiche. Un succès lexical ne nécessite pas `knowledge_selection`.
4. Répéter avec `index`, `search`, `hybrid`, puis `selected: []`, modèle désactivé, fiche `none`, fiche restreinte à un autre chatbot, modèle hérité et organisation distincte. Aucune donnée non autorisée ne doit être récupérée.
5. Reproduire une panne via un stub ou une base de test uniquement. Le code SQLSTATE (ou le code de dépendance) doit être visible dans les logs ; aucun contenu de fiche, SQL brut ou secret ne doit y apparaître. L'échec ne doit pas être assimilé à une absence métier de connaissance. Les autres sources restent exploitables.
6. Ajouter 60 fiches non pertinentes et la connaissance recherchée après celles-ci ; vérifier sa présence dans les candidats préclassés et contrôler que le catalogue IA est toujours borné à 40.
7. Challenger les comportements historiques : chatbot sans `dataSources`, mission `collect`, mission `hybrid` avec collecte active, sélection médias, compatibilité template, outil historique. Vérifier les configurations `dataSources` vides et les médias non sélectionnés (pas de réactivation legacy).

## Critères de passage

- Les suites CI existantes et nouvelles passent, en particulier PostgreSQL réel.
- La fiche partagée est récupérée et injectée dans le prompt sur le chatbot public de test.
- Les résultats non autorisés restent exclus et la révocation est effective.
- Une panne de récupération laisse un état explicite et une trace corrélée ; les autres modèles continuent.
- Aucune régression de collecte, de médias et de configuration historique n'est observée.

## Retour arrière

Aucun changement de schéma ni donnée n'est requis par ce patch. Pour revenir en arrière, redéployer le commit précédent ou revenir sur le commit de challenge via Git. Ne pas utiliser de reset destructif sur une branche de travail. Désactiver la télémétrie détaillée après validation ; conserver les erreurs pour l'observabilité. Les médias déjà calculés restent soumis aux règles historiques de cache ; tester avec de nouvelles conversations/messages.
