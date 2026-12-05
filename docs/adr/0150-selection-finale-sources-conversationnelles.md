# ADR 0150 — Sélection finale des sources conversationnelles (lot 02.B)

- **Statut :** Proposé (branche de challenge)
- **Précédents :** ADR 0141, 0146, 0148, 0149 et complément 02.A
- **Base :** archive `onir-cms-challenge-field-usage-complete(1).zip`, incluant le découplage 02.A.

## Contexte

ADR 0148 introduit `message.sources` et ADR 0149 limite l'exploitation des champs.
Toutefois, les fiches pertinentes pour la récupération sont encore toutes présentées
au visiteur. Une fiche de contexte n'est pas nécessairement un résultat à afficher.
Le texte peut annoncer ou nier une ressource indépendamment de sa restitution.

## Décision

La récupération, l'utilisation informationnelle et la restitution sont trois décisions
distinctes. Le runtime unifié produit une liste de candidats déjà autorisés. Chaque
candidat possède une référence locale (`s1`, `s2`, etc.) liée exclusivement au tour
courant, sa projection publique éventuelle et ses projections historiques éventuelles.
Le prompt associe la référence aux champs autorisés et distingue la disponibilité
candidate d'une ressource de sa présence effective dans la réponse finale.

Le même appel `chat_reply` produit, lorsqu'il y a des candidats, l'enveloppe interne :

```json
{"content":"Réponse naturelle au visiteur", "usedSourceIds":["s1"], "sourceIds":["s2"]}
```

- `content` : texte destiné au visiteur, dans sa langue.
- `usedSourceIds` : références déclarées utiles à la réponse (pas une preuve de vérité
  ni une justification exhaustive des affirmations du modèle).
- `sourceIds` : références que le modèle souhaite joindre. Une source peut être
  présentée sans avoir servi au texte ; les deux listes sont indépendantes.
- Les références sont validées par liste blanche contre les candidats réellement
  récupérés. Une référence de contexte seul ne peut être présentée, sauf si elle
  dispose d'une projection média legacy autorisée par les règles de compatibilité.
- Les références étrangères, doublons et dépassements de la limite sont éliminés.
  Seules les valeurs issues des projections backend sont utilisées ; tout objet métier
  ajouté par l'IA est ignoré. La sélection est au niveau fiche, pas champ.

La référence locale ne constitue pas un champ du contrat public et ne figure pas
dans les traces. Le prompt demande de ne pas la reproduire dans le texte. Le
backend ne relance pas de récupération pour résoudre les références. Le modèle ne
connaît pas les clés de stockage internes ; les politiques ADR 0149 restent
appliquées à la récupération et à la projection. Cette sélection est un choix parmi
un instantané déjà autorisé, pas un nouveau mécanisme d'autorisation. Les contrôles
à l'accès des images internes, l'historique et les limites de révocation de 0148/0149
restent applicables. Aucun nouveau droit n'est accordé par une réponse IA.

## Appels IA, compatibilité et dégradation

Le port `AiClient.complete` et son instrumentation `chat_reply` sont conservés.
Le contrat JSON est demandé par prompt (pas de `response_format` imposé, ni d'outil
natif requis), comme pour la sélection par index. Le budget configuré n'est pas
augmenté ; une consigne plus concise réserve une partie du budget à l'enveloppe.
Un appel nominal, sans sélection IA séparée. Les chemins sans candidat conservent
la réponse texte ordinaire. Si l'enveloppe est invalide ou si le fournisseur annonce
`length`, une seule tentative de réparation est autorisée, avec le même budget.
Cela peut donc augmenter exceptionnellement la latence et les tokens ; la mission
inform bénéficie maintenant de cette reprise pour les réponses unifiées uniquement.

| Situation | Comportement attendu |
|---|---|
| Enveloppe valide, listes vides | Texte seul, aucun fallback automatique |
| Références étrangères ou non restituables | Références rejetées, sous-ensemble valide conservé, trace |
| Enveloppe invalide / arrêt `length` | Une seule reprise ; aucune source de la tentative invalide |
| Deux réponses non conformes, texte non tronqué exploitable | Texte seul (complément de stabilisation du 05/12) |
| Troncature détectée et aucun texte non tronqué exploitable | Message de secours sans source |
| Deux réponses inexploitables sans troncature détectée | Erreur applicative 502, aucun JSON technique rendu |
| Erreur fournisseur initiale | Gestion d'erreur existante, pas de retry métier aveugle |

Un modèle peut encore produire un texte sémantiquement incohérent, notamment si
une référence est rejetée. Ce contrat garantit la provenance de la projection,
pas la véracité du texte ni l'existence physique d'un fichier externe. Ne jamais
présenter la sélection du modèle comme une preuve d'utilisation effective.

## Persistance et compatibilité

Seules les sources *présentées* sont persistées via le bloc interne
`conversation_sources` v1 ; `message.sources` et le DTO existants restent inchangés.
Les médias historiques attachés suivent la même sélection de présentation. Les
références légères de connaissances historiques (`connaissances`) sont dérivées
uniquement des sources déclarées utilisées et exposables via l'adaptateur existant.
Les sources utilisées mais non présentées n'ont pas de nouveau journal durable ;
leur nombre est tracé via `final_selection_used`. Ne pas confondre cette trace avec
un audit de provenance complet. Les anciennes conversations ne sont pas réécrites.

Le chemin mission inform/hybrid et le chemin direct avec données unifiées utilisent
`completeWithFinalSourceSelection`. Le composant de décision ne connaît que la
référence et le booléen `presentable`, indépendamment des types de données et des
formats historiques. `conversation-reply-projection.ts` matérialise ensuite les
projections publiques et legacy ; aucune de ces projections ne décide de la sélection. Les missions de collecte, les outils historiques,
les configurations sans `dataSources`, la galerie historique indépendante et le
mode illustration historique gardent leurs comportements. La sélection finale ne
réintroduit aucun branchement sur les clés des modèles dans le moteur générique.

L'API `POST /api/chat` retourne un message complet et publie les événements existants ;
aucun streaming de tokens n'est introduit. L'enveloppe est décodée avant persistance,
publication ou restitution. Les templates externes restent hors périmètre.

## Tests et non-régression

- `tests/final-source-selection.test.ts` : références étrangères, valeurs inventées,
  doublons, ordre, contexte seul, listes vides, format invalide, longueur, budget,
  projection legacy et DTO de réouverture.
- `tests/send-message-mission.test.ts` : chemins direct, inform et hybrid ; deux fiches
  récupérées, une seule présentée ou aucune ; une génération nominale.
- `tests/unified-data-sources.test.ts` : association des projections photo legacy et
  génériques à une même référence, absence de données exclues, pas de seconde récupération.
- Rejouer les tests de portée, sécurité des ressources, politiques, indexation et
  résolution déclarative des lots 01/01-bis/02.A sans modifier leurs garanties.
- Exécuter `npm run check:full`. En préproduction, vérifier une réponse avec image
  demandée, un catalogue de plusieurs produits, un modèle contexte seul, une
  sélection vide et les fournisseurs IA réellement configurés.

## Hors périmètre

Structures imbriquées, généralisation des fichiers internes, enrichissement différé,
observabilité globale des opérations IA, traçabilité durable des sources utilisées,
migration des templates et publication SDK. Aucun changement SQL, de SDK public,
de capacité de template ou de stratégie de récupération dans ce lot.

**Complément 05.A :** l’ADR 0153 ajoute une liste interne facultative `deferredSourceIds` à la sélection, sans ajouter d’appel IA nominal. La sélection et la publication différée restent deux responsabilités distinctes.

**Complément de stabilisation (2026-12-05, voir ADR 0146) :** la cible de mots
pour `content` est réduite pour réserver le budget aux références JSON. La reprise
unique utilise la politique commune de concision structurée. Si la raison d'arrêt
est `length`, ni le texte de cette tentative ni sa sélection ne sont conservés.
Après deux tentatives, un texte non tronqué exploitable reste prioritaire ; à
défaut, une troncature détectée entraîne un message de secours sans source,
plutôt qu'un fragment ou une enveloppe JSON. Deux enveloppes inexploitables sans
troncature détectée conservent l'erreur 502. La sélection différée bénéficie de
la même validation sans nouveau type d'opération IA.
