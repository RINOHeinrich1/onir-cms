---
name: onirtech-chatbot-bundle
description: Générer un chatbot ONIR-CMS portable V1 (configuration, modèles, collectes, données, bindings et webhooks) au format JSON ou archive .onir-chatbot. Ne pas confondre avec le skill de création de templates visuels.
---
# Générer un chatbot ONIR-CMS

## Sources contractuelles
Sur l'instance ONIR-CMS cible, charger `GET /api/chatbot-bundles/schema` (JSON Schema Draft 2020-12, format `onir.chatbot-bundle`, formatVersion 1). Lire les exemples `/chatbot-bundles/chatbot-bundle-inform-v1.json` et `/chatbot-bundles/chatbot-bundle-hotel-v1.json`. Le second est un exemple fictif hybride avec collecte et webhook ; le template Starter de version exacte indiqué doit être installé ou le document adapté explicitement au catalogue réel. Les paramètres du template ne sont pas universels.

Pour une interface personnalisée, demander à l'utilisateur le catalogue authentifié de SON organisation (`GET /api/chatbot-bundles/templates`, session native). Utiliser l'identité exacte `publisherId`, `key`, `version`, `manifestSha256` et le manifeste retourné : `params`, capacité widget, modes d'identification, contrats de données et mappings. Ne jamais inventer un paramètre ou une version. Si le catalogue n'est pas accessible, demander un manifeste autorisé à l'utilisateur ou choisir le rendu natif sans template. Ne jamais demander le cookie de session ou un token d'administration dans le prompt. Un catalogue n'est pas une autorisation d'importation.

## Construction
**Limite de portabilité V1 (UI05-A1)** : les projets avec comptes inscrits (`registered`), même sur un canal désactivé, sont temporairement refusés à l'import/export : V1 ne représente pas les politiques d'approbation, de 2FA obligatoire et de profil. Ne générez pas de bundle V1 inscrit, ne remplacez pas ce mode par un mode moins protecteur. Si nécessaire, proposez une création manuelle sécurisée jusqu'au contrat de projet complet. Le diagnostic serveur est `registered_bundle_v1_unsupported`.

1. Décrire la mission (inform, collect ou hybrid selon le schéma), le comportement, les canaux, l'identification et les quotas. L'activation est toujours différée. Utiliser `ai.mode: inherit` sauf préférence explicitement demandée et résolue dans le tenant cible.
2. Déclarer chaque dépendance avec une ref portable stable, et les définitions natives des modèles, versions, snapshots et collectes. Une clé de collecte peut être différente d'une clé de modèle. Utiliser uniquement les types de champs du schéma ; respecter les références typées et les sous-snapshots. Ne pas inventer UUID, ID de tenant, ID de fournisseur, ID de modèle/version locale, clé de stockage, token, URL signée ou identifiant de conversation/prospect.
3. Préserver les sélections explicites (`selected` avec `recordRefs`, y compris une liste vide) et les `fieldUsage`. Ne jamais élargir une sélection à `all` pour résoudre un conflit. Les données livrées sont optionnelles et fictives dans les exemples. Respecter les portées et les politiques de confidentialité. Ne pas inclure de données de clients réels.
4. Si des webhooks sont utiles, déclarer les déclencheurs et mappings sur les véritables clés de collecte et champs. Utiliser HTTPS, TLS vérifié, pas de redirections ni réseau privé. Remplacer les authentifications et valeurs sensibles par les références de slots définies dans le schéma ; déclarer chaque slot dans `dependencies.secrets`. Les valeurs sont saisies séparément par l'utilisateur dans ONIR-CMS. Ne jamais écrire un secret réel dans le JSON, les textes, les URL, les exemples, les prompts ou les logs. Les webhooks seront importés désactivés. Aucun appel réseau de validation.
5. Utiliser le schéma exact, valider localement avec Draft 2020-12 et formats sans coercition ni suppression de propriétés ; une réussite structurelle ne remplace pas le parseur sémantique de l'instance. Produire un fichier JSON V1, pas l'enveloppe API, ni du code exécutable.
6. Un template privé ne peut être utilisé que par le canal `page` ou le canal `widget`. Une archive contient au plus deux packages de template, un par canal. Tout template privé déclaré doit être référencé par `chatbot.channels.page.templateRef` ou `chatbot.channels.widget.templateRef`. Ne pas déclarer de template inutilisé.
7. Le canal `page` peut utiliser le rendu natif avec `templateRef: null`. Le canal `widget` ne le peut pas : si `widget.enabled` vaut `true`, `widget.templateRef` doit référencer un template visuel compatible, déclarant `ui.widget` et la capacité `messages`. Sinon mettre `widget.enabled: false`. Un widget standard exige aussi `identificationMode: "anonymous"` et `privacyRef: null`; il ne peut pas porter de politique de confidentialité.

## Archive autonome `.onir-chatbot`
Utiliser ce format seulement si l'utilisateur demande explicitement une archive physique et si toutes les ressources sont disponibles. Sinon produire le JSON V1.

Le fichier `.onir-chatbot` livré à l'utilisateur est un **ZIP nu**. L'interface
d'import ajoute elle-même l'enveloppe de transport HTTP
(`4 octets BE + JSON options + ZIP`). Ne pas livrer cette enveloppe : cela
produirait un double emballage.

Le ZIP contient obligatoirement :

- `chatbot.json` : le bundle V1 complet, à la racine ;
- chaque asset déclaré dans `dependencies.assets`, exactement à son `archivePath` :
  - `assets/<fileName>` pour `fiche_resource` et `template_param` ;
  - `templates/<fileName>` pour `template_package`.

Contraintes :

- aucun fichier supplémentaire dans le ZIP ;
- `sizeBytes` et `sha256` doivent correspondre aux octets réels ;
- les packages de template sont des ZIP valides, au maximum deux ;
- un `$asset` ne s'utilise que dans un champ `image` ou `file` d'un record et
  référence un asset `fiche_resource` ; le serveur le convertit en clé de
  ressource interne puis en URL signée au rendu. Ne jamais y mettre une URL,
  une clé de stockage ou un identifiant local ;
- aucun secret réel, aucune URL signée, aucun ID local ;
- l'archive est un ZIP nu : l'enveloppe binaire est ajoutée par l'interface ONIR-CMS, pas par l'agent.

## Importation
Dans le dashboard : Assistants IA > Importer. Prévisualiser, résoudre les choix explicites (réemploi/renommage, confidentialité, IA, exposition, sélection et omission), renouveler la prévisualisation après chaque modification, puis renseigner les slots séparément et confirmer. Les conflits indépendants restent bloquants. Ne pas contourner les droits ou désactiver une validation pour faire passer le document.

Les API `/api/links/import/preview` et `/api/links/import` nécessitent une session native. Elles ne sont pas des API publiques pour un agent externe ; la preuve de confirmation est temporaire, liée à la session et au plan, jamais une autorisation. Un commit ambigu doit être rejoué avec la même demande exacte et la même clé d'idempotence, pas une nouvelle intention. Ne pas automatiser la confirmation ou l'activation sans décision utilisateur. Le JSON et l'archive `.onir-chatbot` s'importent via la même interface. Pour une archive, livrer un ZIP nu et vérifier les `archivePath`, tailles et SHA avant remise du fichier.

## Sortie attendue
Rendre le JSON V1 ou le fichier `.onir-chatbot` demandé, un résumé des dépendances/permissions nécessaires et des valeurs de slots à fournir (noms uniquement). Signaler les hypothèses et tout contrôle non exécuté. Ne pas affirmer qu'un import ou un test conversationnel a réussi sans résultat réel.
