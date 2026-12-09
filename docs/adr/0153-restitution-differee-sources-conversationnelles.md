# ADR 0153 — Publication différée des sources conversationnelles (lot 05.A)

- Statut : Remplacé par la décision 08.D2 (45ddd34, a695911). Historique uniquement : plus de récupération ni de restitution différée des fiches.
- Base : `onir-cms-challenge-generic-resources.zip`, commit annoncé 88560c9d0cb6f3716710661758d41061024c63c7.
- Prérequis : ADR 0148, 0149, 0150, 0151, 0152.

## Contexte et décision de découpage

Le chemin unifié récupère les candidats puis génère la réponse et sélectionne les
références utilisées / présentées dans une seule complétion. Le chemin historique
`mediaPending` / `/api/chat/media` est indépendant, et désactivé pour le chemin
unifié. Réactiver ce dernier créerait deux chemins de sélection.

Le lot 05 distingue trois dimensions : autorisation (`fieldUsage`), décision
informationnelle (sélection IA) et moment de publication. Le rendu appartient
toujours au template. **05.A implémente la publication différée de compléments
pré-sélectionnés, pas une récupération IA après réponse.** L'extraction de la
recherche facultative du chemin critique (05.B) nécessite une planification
fiable des demandes explicites ; ne pas annoncer une amélioration de latence
initiale à ce stade. L'ancienne illustration n'est pas réactivée par ce patch.

## Configuration et choix IA

`ChatbotDataSource.restitutionTiming?: "immediate" | "deferred"` est un
réglage optionnel par modèle, validé et conservé dans le JSON existant.
L'absence équivaut à `immediate`. Une politique explicite est indispensable
pour permettre la publication différée, qui n'élargit aucun droit.
Le Host opt-in via `deferSources: true` dans POST `/api/chat`. Les clients
historiques et l'API v1 n'optent pas : leur résultat reste synchrone.

L'IA reçoit une liste de références éligibles. Elle peut ajouter à son enveloppe
une liste `deferredSourceIds`, sous-ensemble de `sourceIds`, disjointe de
`usedSourceIds`. Les références inconnues, listes mal formées ou invalides ne
provoquent pas de report. Sans liste, la restitution reste immédiate. Les
sources déclarées nécessaires à la réponse restent immédiates. Le prompt impose
également de ne jamais différer une demande explicite ni promettre qu'un
complément différé est déjà joint. Cette distinction sémantique dépend encore
de la déclaration du LLM, ce n'est pas une garantie déterministe. Ne pas
confondre cette politique avec un nouveau droit d'accès.

Pour éviter toute régression legacy, les candidats qui portent une projection
`medias` sont conservés en restitution immédiate. Cette restriction est dans la
projection de compatibilité, pas dans le sélecteur générique. Le mécanisme peut
publier tout type de source structurée autorisée (y compris fiches imbriquées et
fichiers). La migration de l'illustration photos/liens legacy reste à faire.
Aucune modification de la récupération, du budget nominal ni du nombre
nominal d'appels IA. L'ordre est immédiats puis compléments.

## Persistance et publication

Le bloc interne `source_enrichment` v1 contient un état `pending`, `configId` et
une liste bornée de `{id, modelKey, digest}`. L'empreinte SHA-256 couvre la
projection structurée exacte (y compris références internes), pas le binaire.
Aucune valeur métier en attente, URL temporaire ni instruction de rendu n'est
stockée dans ce bloc. Le parseur valide le marqueur. Le DTO masque ce bloc et
expose uniquement `message.sourceEnrichment`.

POST `/api/chat/sources`, avec conversationId et messageId uniquement, utilise
la garde d'accès aux conversations et une limite de requêtes. Le client ne
choisit ni les références, ni les droits. Le cas d'usage revalide l'organisation,
le chatbot, la conversation, le rôle assistant et la configuration courante sans
cache. Un changement de version de configuration annule le plan entier. Le
backend relit les fiches exactes via le port de récupération scopé, vérifie la
sélection courante, re-projette les champs avec la même politique et compare
l'empreinte. Une fiche supprimée, hors portée ou dont la projection a changé est
écartée. Aucun remplacement par une nouvelle fiche ; aucune nouvelle recherche
de pertinence ni appel IA. Ce sont de nouvelles lectures ciblées de sécurité.
Les ressources internes continuent d'être résolues et signées par le lot 04 ;
leur accès est revalidé lors de la lecture, pas leur contenu binaire lors de la
publication.

Le repository effectue un compare-and-swap du marqueur exact dans les blocs
JSONB existants. Il préserve tous les blocs immédiats, le texte et les médias.
Le UPDATE vérifie l'organisation, la conversation, le lien actif et non expiré,
la non-suspension, et pour une publication non vide la version du chatbot,
le mode IA/non-archivé, les données brutes des fiches, leur portée courante et
les versions des modèles lus. Ces instantanés ne sont que des paramètres SQL,
non des données persistées ou exposées. Toute évolution concurrente détectée
fait échouer le CAS : relecture ou nouvel appel, sans exposer de projection non
persistée. Les versions de tous les modèles chargés sont contrôlées de manière
conservatrice ; une évolution sans rapport peut déclencher une nouvelle lecture.
La portée SQL reprend la sémantique du port `listForModelRuntime` ; une future
évolution de cette sémantique doit maintenir le même invariant aux deux endroits.
Le test d'intégration doit valider l'atomicité réelle PostgreSQL.

Cycle de vie : absence d'état (non demandé), `pending`, `completed` ou `empty`.
Un échec transitoire laisse `pending` pour permettre une reprise. Le CAS est
idempotent en écriture ; deux clients peuvent répéter des lectures, jamais
ajouter deux fois les mêmes sources. Il n'y a pas de worker autonome ni de
verrou de traitement coûteux : l'opération est une publication déterministe.
Les états terminaux ne sont pas recalculés. Les sources publiées sont des
instantanés historiques comme les autres sources ; les liens internes restent
revalidés à l'accès. Les données déjà communiquées ne sont pas purgées.

## Host / SDK / compatibilité

Ajout optionnel `sourceEnrichment?: "pending" | "completed" | "empty"` au
contrat public. Le Host et les DTO d'historique, OTP, SSE et polling transmettent
cet état. Le Host initie la publication après l'affichage du texte (ou reprend
un plan persisté à la réouverture), avec trois tentatives bornées et abandon à
la fermeture. Un résultat terminal actualise le même message ; un événement
pending retardé ne doit pas rétablir un état terminal. Le texte n'est pas
réécrit. Les tentatives réseau ne bloquent pas l'interface de chat ; après
épuisement, un état pending persiste et sera repris à une nouvelle ouverture.
Le bus temps réel notifie les autres clients connectés ; le Host à l'origine de
l'appel reçoit également le résultat HTTP. Les clients de polling qui ne
connaissent pas un ancien message ne reçoivent pas nécessairement ses mises à
jour par curseur de création ; la reprise via l'historique est requise.
Le template consomme le contexte, ne pilote pas le endpoint. Aucun changement de
Starter, Puzzle, des scaffolds ni des templates externes.

## Non-régressions et changements intentionnels

- Aucun changement par défaut, aucune migration de configuration ou SQL.
- Collecte, hybride, réponse directe, ancien `mediaPending` et sélection 02.B
  conservés ; option active seulement sur des compléments explicitement retenus.
- Aucune liste vide ou erreur IA ne provoque une restitution implicite de toutes
  les fiches. Une source nécessaire est immédiate même si l'IA tente de la différer.
- Aucun droit dérivé d'un champ parent, d'une valeur inventée ou d'un MIME.
- Les sources et ressources v1/v2, y compris imbriquées, restent compatibles.
- Un changement de configuration ou de projection après sélection peut supprimer
  un complément : comportement volontaire de sécurité. Les clients non opt-in
  ne reçoivent pas de plan nouveau. La projection média legacy reste immédiate.
- Les sources internes en attente ne sont jamais envoyées avant publication.

## Validation attendue

- Tests unitaires `tests/source-enrichment.test.ts` : contrat, compatibilité,
  éligibilité, masquage, course simulée, révocation, modification, échec.
- Tests PostgreSQL `tests/integration/message-blocks.test.ts` : CAS, gardes et
  préservation des autres blocs. Ajouter recette HTTP avec session interne/OTP,
  changement de configuration, changement de portée, et plusieurs clients.
- Vérifier en navigateur pleine page/widget : réponse visible, compléments,
  réouverture pending, SSE retardé, perte réseau, ancien client, aucune source.
- `npm run check:full` avant intégration. Le lanceur local n'est pas la CI.

## Hors périmètre du premier incrément 05.A (historique)

Recherche sémantique facultative après réponse, planification par modèle des
sources nécessaires et complémentaires, politique de déclenchement sur demande
ou automatique, décision robuste sur les demandes explicites, réintégration
native de l'illustration des médias historiques, état d'échec terminal/expiration
et worker autonome si nécessaire, gestion exhaustive des mises à jour par
polling historique, mesures réelles de latence et observabilité globale.
Les choix de 05.A ne doivent pas être présentés comme la fin du lot 05.


## Complément 05.B — Recherche facultative après réponse

### Décision et périmètre

Sur la branche de référence `41f0d2172d4a8818574de9fa60e015c46c5a3ae5`,
05.A est conservé. Un réglage indépendant `retrievalTiming?: "immediate" | "deferred"`
permet d'autoriser la recherche après réponse, uniquement si le modèle est activé,
sa politique `fieldUsage` explicite comporte un champ restituable et
`restitutionTiming` vaut `deferred`. L'absence de ce réglage conserve exactement
le chemin 05.A. L'UI indique la différence entre publication et recherche. Aucun
modèle ni configuration existante n'est migré automatiquement.

Le plan est construit avec l'analyseur d'intention existant : aucune nouvelle
orchestration métier parallèle. Quand le client a opté pour `deferSources` et
qu'au moins un modèle le permet, le routeur peut déclarer `explicitResourceRequest`
et `deferredModelKeys`. Le backend valide une intention informative, `needsSources`,
une confiance >= 0,90, un plan non fallback, une déclaration explicite `false`
pour la demande de ressource, une liste unique de 1 à 3 modèles éligibles et
au moins un modèle activé non différé. Toute valeur absente, ambiguë, non valide
ou hors périmètre interdit le report. Les demandes de listes, fiches, ressources,
recommandations et références à des messages précédents doivent rester synchrones.
Cette qualification reste sémantique et dépend du LLM ; le seuil ne garantit pas
une classification correcte. Réserver l'option à des modèles réellement
facultatifs, jamais à des données nécessaires pour établir une réponse.

Sur la mission inform à source unique, l'analyseur était normalement évité :
l'opt-in 05.B introduit cet appel, sans changer le routage nominal si l'analyse
n'autorise pas le report. En hybride, l'analyseur existant est réutilisé. Le
parcours de collecte, la collecte active, le parcours sans mission et les clients
non opt-in ne déclenchent pas de recherche 05.B. Sur un parcours avec option 05.B
mais sans autorisation de report de l'analyseur, la publication 05.A est également
maintenue immédiate pour ce tour. Si le contexte principal est vide ou dégradé,
le plan complet est rejoué synchroniquement, y compris la récupération des
modèles facultatifs ; aucune publication 05.A n'est alors reportée. Ce repli peut
répéter une recherche. Les références locales restent uniques dans le nouveau plan.

### Exécution et compatibilité

`executeUnifiedDataSources` accepte un filtre serveur optionnel de clés de modèles ;
les définitions de sous-fiches restent chargées. Le filtre ne remplace jamais les
politiques et portées. La génération principale ignore les modèles reportés et
n'annonce pas un complément comme joint ni ne conclut à l'absence de données
non consultées. La réponse et ses sources immédiates sont persistées en premier.

Le bloc interne `source_enrichment` v1 accepte désormais une section `search`
contenant les clés autorisées, la question du visiteur (maximum 4 000 caractères,
déjà persistée dans la conversation), une date d'expiration (5 min depuis la
planification) et, après réservation, un identifiant de claim aléatoire. Les
références 05.A peuvent cohabiter dans le même plan ; la liste `refs` peut être
vide seulement si `search` est valide. Aucun contenu de fiche, prompt système,
jeton d'accès ou résultat de recherche n'est ajouté au marqueur. Le DTO masque
la section `search` comme le reste du bloc. Les anciens marqueurs restent lisibles.
Une ancienne version du serveur ne sait pas traiter ces nouveaux plans ; déployer
les instances homogènement avant d'activer l'option. Aucun SQL de migration.

Le même endpoint POST `/api/chat/sources` exécute la tâche. Aucun paramètre de
recherche ni politique n'est accepté du client. Le repository réserve le marqueur
exact par un UPDATE JSONB conditionnel avant tout appel IA : organisation, lien,
configuration courante, conversation IA non archivée et date d'expiration sont
contrôlés. Le claim est durable, exclusif et non renouvelable. Un concurrent reçoit
`pending` sans appel IA ; après expiration, un appel consomme le plan sans résultat.
Pas de reprise automatique d'un claim après crash (privilégier l'absence de double
consommation plutôt que l'exécution au moins une fois). Une requête fournisseur
déjà partie peut se terminer après expiration ; aucun résultat tardif n'est
publié, et le wrapper refuse de démarrer de nouvelles complétions après échéance.
Le claim empêche les doublons pour un même plan, pas les retries internes du
fournisseur ni les appels distincts de récupération et de sélection.

Le backend vérifie aussi le quota courant du lien avant la recherche, résout le
fournisseur via l'usage `selection` et réutilise la récupération générique (index,
search, hybrid). La sélection finale réutilise le validateur du lot 02 ; le texte
éventuel produit par cette complétion est ignoré. Une sélection vide ou invalide
ne publie pas toutes les fiches. Les opérations de sélection et leur usage sont
tracés ; la recherche 05.B peut coûter des appels IA additionnels. Les valeurs
présentées proviennent des projections backend, jamais du texte généré. Les
références nouvelles et 05.A sont dédupliquées par modèle et fiche, limitées à
50 sources au total par message, et revalidées selon le même chemin de publication
que 05.A (digest, configuration, politique, portée, versions, CAS). Une course
sur les gardes lors de l'écriture peut terminer le plan sans sources ; aucune
recherche n'est relancée. En cas d'expiration ou de révocation de la configuration,
le complément entier (y compris les références 05.A combinées) est abandonné.
Un échec de lecture après réservation laisse le marqueur en attente jusqu'à son
expiration. Les sources déjà publiques et le texte ne sont jamais modifiés.

Le contrat SDK public reste identique : `pending` masque aussi bien l'attente
que la réservation ; `empty` inclut désormais expiration, échec sans complément
ou révocation. Le Host espace et borne ses reprises, respecte Retry-After (429),
actualise le même message et peut bénéficier du SSE. La tâche reste déclenchée
par le Host, sans worker autonome : la fermeture du client avant démarrage peut
empêcher la recherche ; après expiration elle sera abandonnée lors d'une reprise.
Les templates externes ne changent pas. Les nouveaux compléments sont uniquement
`message.sources`, sans synthèse tardive de `medias` ou de citations historiques.
Le mécanisme natif est générique et permet de configurer une illustration via
n'importe quel modèle éligible ; l'ancien mode `mediaPending` non unifié et son
endpoint sont inchangés. Aucune migration automatique de l'illustration legacy.

### Non-régressions intentionnelles et validation

- Opt-in 05.B absent : récupération et publication 05.A inchangées. Pas de
  nouvelle consommation IA nominale pour les configurations existantes.
- Aucun élargissement des autorisations, ni récupération autonome des enfants,
  ni modification des lots 01 à 04 ou du contrat public de restitution.
- Recherche complémentaire véritablement après réponse (et non simple attente
  d'affichage), sous réserve de la planification ; amélioration de latence non
  mesurée et non garantie en raison de l'analyseur supplémentaire et du repli.
- Échéance, limite de trois modèles et seuil de confiance sont des choix
  conservateurs à challenger. Le plafond de quota reste un contrôle préalable,
  pas une réservation atomique globale du budget tokens.
- Les tests ciblés couvrent l'analyseur, les cas explicites, anciens clients,
  contexte principal vide, réservation concurrente simulée, expiration et
  révocation. Le test PostgreSQL de concurrence réelle est fourni et doit être
  exécuté en CI ; vérifier aussi en navigateur le SSE, les reconnexions et les
  quotas. Pas de validation réelle de fournisseur IA ni de mesure de latence.
- Le déclenchement autonome sur serveur, les métriques de latence et coût
  exhaustives, la supervision des tâches expirées et la migration des anciens
  templates restent à traiter selon les lots 06/07. Le mécanisme d'illustration
  historique n'est pas retiré dans ce lot.
