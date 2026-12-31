# ADR-0201 — Autocorrection contextuelle des phases IA de création de projet

- **Statut** : Proposé
- **Date** : 2026-12-31
- **Référence** : mécanisme de réparation des vues métier (`generateBusinessView`,
  `business-view-failure-analysis`, `buildBusinessViewPrompt`)

## Contexte

Les phases IA de la création de projet (`/projets/nouveau`) échouent aujourd'hui de
manière peu exploitable :

- cadrage initial (`frameProjectBrief`) et réponse libre
  (`answerProjectCreationQuestion`) : en cas de JSON ou de schéma invalide, le serveur
  réessaie éventuellement avec **exactement le même prompt**, sans retour d'erreur ni
  brouillon précédent ; l'UI n'expose pas `maxAttempts` (défaut 1).
- composition (`generateProjectSpec`) : même principe ; `maxAttempts` par défaut 1 et
  non transmis par `composeProjectCreation`. Le `generationHash` étant déterministe,
  un échec est mis en cache (`project_spec_generations.state = failed`) et un nouveau
  clic sur « Préparer mon projet » rejoue l'échec **immédiatement**, sans nouvelle
  tentative ni contexte.
- le diagnostic conservé est trop grossier (`generation_draft:models.definition`) :
  pas de chemin de champ, pas de cause racine, pas de consigne de correction, pas de
  sections valides à préserver.
- contrairement aux vues métier, l'utilisateur ne dispose ni d'une analyse d'échec
  exploitable, ni d'un bouton « Réessayer en tenant compte de l'analyse ».

Les vues métier ont démontré l'efficacité d'un cycle **valider → diagnostiquer →
réparer avec contexte → nouvel essai borné → persister l'analyse → réessai manuel
contextualisé**. Il faut appliquer ce principe à **chaque phase IA** de la création
de projet sans modifier les règles métier, de facturation ou de sécurité.

## Décision

### 1. Socle commun de diagnostic et de réparation

Extraire un contrat partagé (domaine + application) réutilisé par les vues métier
(adaptation sans régression) et les phases de création :

- `RepairDiagnostic` : `category`, `rootCause`, `violatedRule`, `errors[]`
  (code, path, expected/received), `mustDo[]`, `mustNotDo[]`, `retryable`.
- `RepairGuidance` : résumé, causes racines, consignes `mustDo` / `mustNotDo`,
  `lockedPaths` / `lockedSections`, tentative précédente.
- `RepairAttemptLog` : numéro de tentative, diagnostic, durée, tokens,
  `outputHash` et extrait borné du brouillon rejeté (jamais de secret, données
  utilisateur brutes ou UUID locaux non nécessaires).
- `repairPromptContext` : injection dans le prompt utilisateur de
  `{ previousDraft, errors, diagnosis, lockedSections, retryGuidance }`.

Classification déterministe obligatoire par phase ; une analyse d'échec enrichie par
IA reste optionnelle, bornée, tracée et facturée via le pipeline d'exécution IA
existant (aucune règle de facturation nouvelle).

### 2. Couverture de chaque phase IA

| Phase | Point d'entrée | Diagnostics attendus | Réparation |
|---|---|---|---|
| Cadrage initial | `frameProjectBrief` | JSON illisible, schéma, décisions, critères, inventaire | brouillon précédent + erreurs + contraintes d'inventaire verrouillées |
| Réponse libre | `answerProjectCreationQuestion` | JSON, `parseProjectFramingOutput`, décisions contradictoires | cadrage courant + question + réponse + proposition rejetée + erreurs |
| Composition ProjectSpec | `generateProjectSpec` | `generation_json`, `generation_draft:<règle>`, `generation_resources`, `generation_assembly:<étape>`, `generation_bundle:<code>`, couverture incomplète | brouillon précédent + chemins fautifs + sections déjà valides verrouillées + contraintes serveur verrouillées (cadrage confirmé, template, inventaire) |

Phases déterministes (sélection template, confirmation de révision, résolution du
plan, commit) : **aucun changement**, aucun appel IA, aucune boucle de réparation.

### 3. Boucle bornée et arrêt sur erreur non réparable

- Chaque phase exécute au plus `maxAttempts` tentatives (plafond dur 3 pour la
  création, paramétrable côté serveur dans les bornes existantes ; défaut proposé 3
  pour les phases IA, surcharge possible par l'API pour tests/administrateurs).
- Chaque tentative porte une clé d'idempotence distincte
  `(phase, hash, repairRound, attempt)` : la comptabilité IA et la reprise restent
  exactes, sans double débit.
- Arrêt immédiat et sans nouvel appel si : `ai_uncertain` / `already_recorded`,
  quota/limite atteint, droits ou isolation, révision confirmée devenue obsolète,
  template devenu invalide, fonctionnalité non représentable ou erreur interne non
  réparable. Ces cas ne sont pas envoyés à la réparation IA.
- Une réparation automatique ne relance jamais un essai avec un contexte identique
  (détection d'output/diagnostic inchangé) ; elle ne modifie jamais les décisions
  utilisateur confirmées ni les protections `registered`/`owner`.

### 4. Persistance, reprise et réessai manuel

- Migrations additives (après `0192`) pour journaliser par phase les torsions
  `repair_round`, les tentatives (`attempt_logs`), l'état et la `failure_analysis`
  finale ; les colonnes/structures existantes (`project_brief_framings`,
  `project_spec_generations`, révisions) restent compatibles.
- Le hash déterministe existant continue de garantir qu'un résultat **réussi** est
  rejoué sans nouvel appel IA. En cas d'échec **final**, le parcours conserve la
  `failure_analysis` et expose une action explicite de réessai qui ouvre un
  `repair_round` supérieur en réinjectant la guidance ; les clés d'essai incluent le
  round, donc le nouveau réessai n'est plus bloqué par l'échec précédent.
- Idempotence de création inchangée : un projet n'est créé qu'au commit explicite et
  un rejeu de commit ne crée jamais de doublon ; une réparation ne crée aucune
  ressource avant le plan/commit existants.
- Pour la réponse libre, l'idempotence `answerHash` reste prioritaire pour un même
  round ; un réessai manuel explicite crée un round de réparation distinct avec la
  même réponse et la guidance de l'échec précédent.

### 5. Observabilité et UI

- Trace SSE enrichie : `attempt`, `limit`, `diagnostic`, `repair_guidance`,
  `retry`, `received`, `draft`, `proposedDraft`, `generation_*` avec règle/chemin,
  `analysis`, `failed`, sans exposer le prompt brut, les tokens secrets ni le contenu
  intégral du brouillon.
- À l'échec final : carte « Analyse de l'échec » (résumé, causes racines,
  `À faire au prochain essai`, `À éviter`) et bouton
  **« Réessayer en tenant compte de l'analyse »** par phase, désactivé si non
  réparable ou analyse absente, à l'image de `/donnees/vues-metier/nouvelle`.
- Les tentatives automatiques intermédiaires restent visibles avec leur diagnostic
  et leur durée ; l'entrepreneur n'a pas à saisir de paramètre technique.

## Invariants préservés

- Aucune création, installation, activation ou écriture métier pendant la réparation.
- Aucune augmentation silencieuse de dépense : un essai = un identifiant d'essai
  comptabilisé, plafonné et arrêté en cas d'incertitude.
- Le serveur reste autoritaire : permissions, RLS, validation native, décisions
  confirmées, protections `registered`/`owner` inchangées.
- Les brouillons précédents ne sont jamais réinjectés comme instructions ; ils
  restent des données non fiables et bornées.
- Le mécanisme des vues métier conserve son comportement (tests de non-régression
  dédiés) ; les nouvelles phases ne créent pas un second moteur de réparation.

## Conséquences

### Positives

- Un échec transitoire de l'IA (champ manquant, référence erronée, forme JSON)
  peut être corrigé dans le même parcours, sans refaire le cadrage ni payer une
  nouvelle explication utilisateur.
- L'échec final devient compréhensible et rejouable avec contexte, au lieu d'un
  message générique répété instantanément.
- La traçabilité (tentatives, règles, tokens, guidance) est homogène entre vues
  métier et création de projet.

### Coûts et limites

- Jusqu'à 3 appels IA par phase en cas d'échec ; coût plafonné mais supérieur au
  défaut actuel à 1. Le plafond et l'arrêt sur non-réparable limitent la dérive.
- Complexité accrue des stores et des prompts ; nécessite des tests de non-régression
  sur l'idempotence, la comptabilité et la sécurité.
- Une erreur de modèle irréductible peut encore échouer après le plafond ; le bouton
  de réessai manuel reste alors disponible avec l'analyse, sans garantie de succès.

## Alternatives écartées

- **Augmenter seulement `maxAttempts` sans contexte** : répète le même prompt et le
  même échec, en dépensant jusqu'à 3 fois.
- **Supprimer l'idempotence/hash** pour permettre un simple nouveau clic : risque de
  double débit IA, de réponses concurrentes et de doublons de parcours.
- **Réessai uniquement manuel sans réparation automatique** : laisse l'utilisateur
  refaire le travail et ne corrige pas les erreurs transitoires.
- **Analyse IA obligatoire à chaque tentative** : coût et latence disproportionnés ;
  le diagnostic déterministe suffit pour guider la correction courante.
