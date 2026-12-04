# ADR 0153 — Publication différée des sources conversationnelles (lot 05.A)

- Statut : Proposé, implémentation à challenger.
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

## Hors périmètre / suite 05.B

Recherche sémantique facultative après réponse, planification par modèle des
sources nécessaires et complémentaires, politique de déclenchement sur demande
ou automatique, décision robuste sur les demandes explicites, réintégration
native de l'illustration des médias historiques, état d'échec terminal/expiration
et worker autonome si nécessaire, gestion exhaustive des mises à jour par
polling historique, mesures réelles de latence et observabilité globale.
Les choix de 05.A ne doivent pas être présentés comme la fin du lot 05.
