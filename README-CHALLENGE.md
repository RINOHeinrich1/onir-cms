# ONIR-CMS — branche de challenge : runtime de données unifié

> Correctif de revue, non validé pour un déploiement en production.

Cette archive complète est issue du snapshot `19edc3d7454e8d1f93262557e54c2e91b5b794af` (version 0.46.0). Elle conserve les README, ADR, migrations et fichiers d'origine. Le correctif n'introduit ni dépendance npm ni migration SQL.

## Pourquoi ce correctif ?

Un chatbot ne récupérait pas la connaissance « Contacts ONIR-CMS » malgré une sélection explicite et une portée globale. L'audit a confirmé une projection SQL ambiguë dans une jointure. Les observations de préproduction (absence de `knowledge_selection`) sont également compatibles avec un défaut de routage ; elles ne démontrent pas l'absence effective de repositories. Les deux chemins sont traités, sans prétendre avoir reproduit l'incident réel.

## Changements principaux

- Projection SQL qualifiée, limitée à `listForModelRuntime` ; portées et isolation de tenant maintenues.
- `dataSources` devient la configuration de référence dès qu'elle est présente, même vide ; le chemin de réponse historique sait l'exploiter.
- Contrat obligatoire dans le moteur unifié et adaptateur de transition pour les anciens appelants.
- Résultat dégradé explicite et traces corrélées, y compris lorsque le moteur ne peut pas être exécuté.
- Classement lexical de l'ensemble des candidats autorisés avant le plafond de 40 ; l'appel IA reste borné.
- Tests unitaires et PostgreSQL ajoutés pour challenger l'hypothèse SQL et le branchement.

## Intégration conseillée

Ne pas écraser la branche principale. Créer une branche depuis le commit d'origine, puis appliquer le patch compagnon depuis la racine du dépôt (ou comparer les fichiers de l'archive avec `git diff`).

```bash
git status --short
git switch -c challenge/unified-data-runtime 19edc3d7454e8d1f93262557e54c2e91b5b794af
git apply --check /chemin/onir-cms-unified-runtime.patch
git apply /chemin/onir-cms-unified-runtime.patch
git diff --check
npm ci
npm run typecheck
npm run lint
npm test
```

Si le dépôt a déjà évolué, ne pas forcer l'application : comparer les changements avec le code courant. Si le contrôle Biome remonte uniquement des écarts de formatage, appliquer le formatter sur les fichiers modifiés, puis relancer les vérifications. Aucun changement n'a été envoyé à GitHub ni en préproduction.

## Documentation de revue

- [Analyse et décisions du correctif](docs/runtime-unifie/README.md)
- [Protocole de challenge et état de validation](docs/runtime-unifie/TESTS.md)
- [ADR 0146 — runtime conversationnel unifié](docs/adr/0146-runtime-conversation-unifie.md)
- [README principal d'origine](README.md)

**Validation locale :** 20 fichiers TypeScript modifiés/ajoutés transpilés sans diagnostic syntaxique ; 12 contrôles ciblés avec ports simulés et 5 scénarios `sendMessage` avec un petit lanceur d'assertions local réussis. Il ne s'agit pas d'une exécution Vitest, d'un typecheck complet ni d'une preuve PostgreSQL réelle. Le registre npm est inaccessible depuis l'environnement d'audit ; aucune suite CI complète ni aucun test préproduction n'a pu être exécuté.
