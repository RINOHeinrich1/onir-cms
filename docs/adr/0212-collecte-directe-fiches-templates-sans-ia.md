# ADR-0212 — Collecte directe de fiches depuis un template, sans conversation IA

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Complète** : [ADR-0207](./0207-constructeur-progressif-unifie-enrichissement-onir-cms.md), [ADR-0210](./0210-creation-site-manuelle-sans-ia-optionnelle.md), [ADR-0211](./0211-persistance-orientation-projet-creation-manuelle.md)
- **Références** : ADR-0026 (ressources de données templates), ADR-0034 (pièces jointes), ADR-0082 (collecte semi-heuristique / formulaire multi-fiches)
- **Portée** : templates visuels, SDK template, contexte hôte, backoffice ONIR-CMS et stockage des fiches
- **Hors périmètre** : création par IA, nouveau moteur de stockage, nouvelles règles métier, nouveaux types de webhooks, écriture directe des templates dans la base ou l’API interne

## Contexte

Le contrat template expose déjà :

- la capacité `modelForm` ;
- les ressources `ctx.resources.modelForm` et `ctx.state.collectionForm` ;
- l’action standard `ctx.actions.submitCollection(values, { ficheKey?, ficheInstanceId? })` ;
- les actions `attachFile` / `removeAttachment` pour les champs fichier.

C’est la méthode standard prévue pour qu’un template remplisse des fiches. Toutefois,
l’implémentation actuelle est couplée à la conversation :

1. `TemplateHost.submitCollection` appelle `ensureConversation()` puis un endpoint avec
   `conversationId` ;
2. `buildLinkContext` alimente `modelForm` / `collectionForm` depuis la configuration
   chatbot (`configs.fiches`) et seulement en mode `semi_heuristic` pour le formulaire
   permanent ;
3. lorsqu’un site a `aiEnabled = false`, le démarrage de conversation est refusé par les
   garde-fous existants ; un template de site sans IA ne peut donc pas collecter de fiche.

Le besoin est uniquement de permettre **l’insertion directe d’une fiche depuis un
formulaire de template**, sans conversation et sans LLM, tout en conservant exactement
les mêmes règles métier et le même pipeline de stockage que la collecte IA.

## Décision

### 1. Même pipeline métier, seul le point d’entrée change

La collecte directe appelle les **mêmes use cases natifs de fiche** que la collecte
conversationnelle. Elle ne contourne ni la validation, ni les statuts, ni la propriété,
ni la confidentialité, ni le consentement, ni les quotas, ni les triggers webhooks :

- le template gère uniquement le rendu, les libellés, l’état du formulaire et l’affichage
  des erreurs ;
- le cœur valide les valeurs, résout l’identité et la propriété, applique les règles
  `shared`/`owner`, crée/valide la fiche via le use case natif ;
- les événements `fiche.*` (dont `fiche.validated`) et les webhooks existants sont
  déclenchés par le même mécanisme, après commit réussi ;
- aucune conversation, aucun message, aucun fournisseur ou modèle IA n’intervient.

La collecte directe est donc disponible même avec `aiEnabled = false`, sans template
hybride, ni `messages`, ni `ai_assistant`.

### 2. Liaison de collecte explicite au niveau du projet

Le backoffice porte une **liaison de collecte** explicite pour le projet/lien :

- modèle(s) de fiches cible(s) et `ficheKey` autorisé(s) ;
- champs exposés, libellés, ordre et caractère requis (réutiliser les descripteurs de
  champs existants) ;
- statut de la fiche créée (mêmes choix que la configuration de collecte actuelle) ;
- politique de propriété `shared`/`owner` ;
- identification, consentement et confidentialité déjà portés par le lien ;
- webhooks déjà configurés sur le projet et déclenchés par les événements de fiche.

Cette liaison remplace, pour le contexte template de collecte, la lecture de
`configs.fiches` du chatbot. Elle est persistée de façon additive et validée à
l’activation : un modèle cible et au moins un champ sont requis pour activer la collecte.
Le toggle `aiEnabled` reste indépendant et n’est jamais requis par la collecte directe.

### 3. Contexte et action standard côté template

- `ctx.resources.modelForm` et `ctx.state.collectionForm` sont alimentés dès que le
  template déclare la capacité `modelForm`, indépendamment de `messages`,
  `ai_assistant` et `aiEnabled`.
- Ajouter une action canonique `ctx.actions.submitFiche(values, { ficheKey?, ficheInstanceId? })`
  qui retourne un résultat structuré (succès, identifiant de fiche, erreurs de champ) et
  ne crée aucune conversation.
- `submitCollection` reste l’action de collecte conversationnelle existante ; elle peut
  déléguer au même use case interne, sans dupliquer la logique de stockage.
- Les champs fichier continuent d’utiliser `attachFile` / `removeAttachment` et les
  mécanismes de pièces jointes existants.
- Le template ne choisit jamais un modèle ou un `ficheKey` hors de la liaison autorisée
  par le cœur ; il ne fait aucun accès direct à la base ou à une API interne.

### 4. Pièces jointes : upload staging puis soumission atomique

Les champs `file`/`image` des modèles de fiches sont supportés sans conversation par un
flux en deux temps :

1. **Upload staging projet** : `ctx.actions.attachFile(fieldName, file)` en mode collecte
   directe appelle un endpoint d’upload rattaché au lien (et non à une conversation),
   valide que le champ appartient au binding, applique les contraintes existantes du
   champ (`accept`, `maxFiles`, `maxBytes`), stocke le fichier et retourne une référence
   (`attachmentId`, `fieldName`, nom, taille, type). Le template peut lire
   `ctx.state.pendingAttachments` et retirer une pièce via `ctx.actions.removeAttachment`.
2. **Soumission atomique** : `ctx.actions.submitFiche` envoie les références des pièces
   en attente (`{ fieldName, attachmentId }`). Le cœur vérifie que chaque pièce appartient
   au même lien/session/identité et à un champ autorisé, compte les pièces par champ,
   valide la fiche avec les mêmes règles que la collecte IA, crée la fiche puis associe
   les pièces (`attachToFiche`) et émet les événements webhooks après commit. En cas
   d’échec de validation, la fiche n’est pas créée et les uploads restent temporairement
   réutilisables pour correction.

Le modèle de stockage existant des pièces est généralisé de façon additive : le
`conversation_id` devient nullable et un `chat_link_id` est ajouté, avec une contrainte
« conversation ou lien obligatoire ». Le chemin conversationnel existant reste inchangé.
Les uploads non soumis sont supprimés après un délai d’expiration (TTL) ; pour `owner`,
l’upload et la soumission exigent l’utilisateur inscrit comme pour la collecte IA. Aucun
fichier ne transite dans `values` ; le template ne voit jamais la clé de stockage.

### 5. Routage hôte

Ajouter une route hôte de collecte par projet/lien (ou une action serveur équivalente)
qui :

1. résout le lien, le canal et le binding de collecte ;
2. vérifie la capacité `modelForm` et l’appartenance du `ficheKey` au binding ;
3. résout l’identité/consentement/confidentialité selon les règles déjà appliquées à la
   collecte IA (anonyme, contact, inscrit, `shared`/`owner`) ;
4. appelle le use case natif de création/validation de fiche ;
5. enregistre les événements et dispatch webhooks après succès ;
6. retourne le résultat au template sans créer de conversation.

Aucune nouvelle règle de sécurité, aucun nouveau quota et aucun nouveau webhook ne sont
introduits : ce sont ceux déjà appliqués par le pipeline de collecte IA qui s’appliquent.

### 6. Impacts SDK, skills et templates

- **SDK** : ajouter `submitFiche` aux actions typées (`TemplateActions`), au contexte mock
  et aux tests ; conserver `modelForm`, `collectionForm`, `submitCollection`,
  `attachFile` et `removeAttachment`.
- **Skills / documentation** : mettre à jour `skills/onirtech-template-sdk/SKILL.md`,
  `docs/templates-visuels/norme-v1.md` et le README SDK pour documenter :
  - `modelForm` utilisable sans `messages` / `ai_assistant` / `aiEnabled` ;
  - le rendu géré par le template, la validation et le stockage gérés par le cœur ;
  - le contrat de `submitFiche` et le format des erreurs ;
  - les cas `shared`/`owner`, `anonymous`/`contact`/`registered`, fichiers et webhooks.
- **Templates** : les templates pilotes site peuvent ajouter un formulaire autonome
  fondé sur `modelForm` et `submitFiche` ; exemple minimal et tests de rendu/soumission.
  Aucune dépendance à `messages` ou à l’UI de chat n’est requise.

### 7. Impacts backoffice ONIR-CMS

- Ajouter une section « Collecte de fiches » dans le paramétrage du projet/studio
  (ou les paramètres d’affichage selon l’emplacement retenu) avec sélection du modèle,
  des champs exposés, du statut, de la propriété `shared`/`owner` et rappel des webhooks
  existants ;
- réutiliser les sélecteurs et validateurs de fiches/champs existants ;
- fournir les descripteurs au contexte template via le binding de collecte, sans passer
  par la configuration du chatbot ;
- exposer l’état de la liaison (modèle/champs configurés, prêt ou incomplet) et bloquer
  l’activation de la collecte si le binding est incomplet ;
- conserver les interfaces de collecte IA inchangées et permettre aux deux modes de
  cohabiter sur un même projet sans comportements divergents.

## Points de vigilance limités à la parité existante

- La liaison de collecte doit être **la source de vérité** des fiches exposées au
  formulaire ; le template ne peut pas choisir un autre modèle ou un autre champ.
- Les mêmes règles de propriété (`shared`/`owner`, identité requise), de confidentialité,
  de consentement, d’isolation multi-tenant et de quotas que la collecte IA s’appliquent
  sans exception.
- Les webhooks existants doivent partir après commit réussi et jamais depuis le template.
- La collecte conversationnelle et la collecte directe doivent partager le même use case
  interne pour éviter deux comportements de stockage.

## Conséquences

- Un site ou un template sans IA peut proposer un formulaire qui crée/valide des fiches
  directement, avec les mêmes règles que l’assistant IA.
- Le template conserve la maîtrise complète du rendu ; le cœur conserve la maîtrise
  complète de la validation, du stockage, de la propriété et des événements.
- Le SDK expose une action standard cohérente, réutilisable par les templates existants
  et les templates site-only.
- Le modèle de données de fiches, les statuts, l’isolation, les quotas et les webhooks
  restent uniques ; aucune logique métier n’est dupliquée.

## Ordre de mise en œuvre indicatif

1. ADR et schéma du binding de collecte projet.
2. Découplage du contexte template de la configuration chatbot (`modelForm`/`collectionForm`).
3. Use case/route hôte de collecte directe appelant le use case natif de fiche.
4. Action SDK `submitFiche`, mocks, skills, documentation.
5. UI backoffice « Collecte de fiches » + validation d’activation.
6. Template pilote avec formulaire autonome, tests de parité avec la collecte IA
   (statut, propriété, confidentialité, fichiers, webhooks).
