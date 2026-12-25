# ADR-0197 — Espace compte autonome des utilisateurs inscrits

**Statut :** Accepté (règles validées ; implémentation et recette par lots M01–M05).
**Date :** 2026-12-24.

## Contexte

Les applications ONIR-CMS peuvent identifier des utilisateurs inscrits (ADR-0177),
avec des comptes scopés par application (ADR-0180) et un parcours explicite
(ADR-0181). Les templates contrôlent la présentation (ADR-0019/0024). Le cœur
possède déjà les credentials, les sessions, l'inscription, la vérification email,
les modèles de profil et la 2FA obligatoire du projet. Il ne propose pas encore
un espace de compte autonome complet.

La déconnexion doit être une opération réelle, et non le simple masquage d'une
conversation. Un utilisateur doit pouvoir gérer son profil et sa sécurité dans
l'application, sans accès backoffice.

## Décisions

### 1. Périmètre et autorité

- Le principal reste l'utilisateur inscrit authentifié, scopié par
  `organizationId + linkId + appUserId`. Chaque nouvelle opération publique
  dérive ces identifiants de la session vérifiée pour le lien et refuse les
  inscriptions inactives, expirées et révoquées. Aucun identifiant fourni par
  le template, l'IA ou un formulaire ne définit le principal.
- Les comptes internes ONIR-CMS (`users`), les contacts, l'OTP visiteur et les
  visiteurs anonymes sont hors périmètre. Aucun changement de leur
  authentification, ni de la politique des fiches de l'ADR-0196.
- Les sessions et mutations sensibles ne sont pas cachées dans les caches de
  données partagés. Pas de token, mot de passe, hash ou code OTP dans le contexte
  template, les journaux, les traces, les ressources eager ou les audits.

### 2. Déconnexion et état public (M01)

- Le contexte v1 reçoit facultativement
  `state.account = { mode: "registered", authenticated: boolean }` sur la page
  publique registered. C'est uniquement un indicateur d'affichage.
- Un template déclarant la capacité additive `account` rend au minimum un
  contrôle de déconnexion lorsqu'un utilisateur est authentifié. En l'absence
  de cette capacité (anciennes versions incluses), l'hôte rend un contrôle de
  secours. L'interface native et le standalone doivent permettre la déconnexion.
- `logoutAppUser()` révoque la session courante côté serveur et efface le cookie.
  En attendant la confirmation, le runtime privé et ses transports sont
  démontés. En cas d'échec, la vue privée reste masquée et une relance explicite
  est possible ; aucune fausse confirmation. Après succès, rechargement complet
  du contexte public. L'historique serveur reste intact.
- Les autres onglets de même origine sont invités à recharger par un signal
  local sans données privées ; les pages restaurées par le cache de navigation
  repassent par le serveur. Ceci ne remplace jamais la révocation serveur.
- Les aperçus et harness simulent l'opération sans créer/révoquer de vrais comptes.
  Les résultats des actions auth du SDK ne relayent pas le token HTTP brut.
- Cette étape ne modifie pas les API historiques de connexion pour les
  consommateurs HTTP externes. Le SDK ne doit pas présenter ce token comme API.

### 3. Profil personnel (M02)

- API propre à `app-auth` de lecture et modification du profil courant,
  distincte de l'API backoffice `app-users/[id]`. Une session valide est requise.
- Le serveur résout le modèle de profil configuré pour ce lien et le vérifie
  dans l'organisation. Le formulaire est dynamique, sans identifiant de modèle
  imposé par le client. Le profil minimal (nom/prénom + email de connexion)
  fonctionne même pour les anciens liens sans modèle.
- Nom et prénom modifiables ; email de connexion en lecture seule. Pas de
  mutation d'identité technique, d'organisation, de rattachement, de rôle, de
  statut d'inscription, de credentials ou de politique de sécurité via le
  profil.
- Les champs canoniques `nom`, `prenom`, `email` du modèle sont représentés
  une seule fois. Lors de l’écriture, leurs valeurs sont synchronisées avec
  le compte si le modèle les déclare avec des types texte compatibles ;
  l’email vérifié reste l’autorité. Les définitions incompatibles sont refusées.
- Validation des données effectives fusionnées, types et contraintes du modèle,
  y compris chaîne vide, zéro, booléen et absence. Un objet vide ne court-circuite
  pas les champs obligatoires. Respect du versionnement ADR-0180 : version du
  modèle et concurrence vérifiées au moment de l'écriture. Refuser une
  incompatibilité sans écraser les données. Préserver les champs historiques
  non édités et les champs non supportés par le formulaire ; aucune migration
  destructive, aucun transfert implicite de données entre modèles distincts.
- Les fichiers et les champs sans éditeur fiable sont en lecture seule dans la
  première version ; une ressource privée n'est jamais exposée en URL publique.
  Le serveur retourne un DTO minimal et les champs autorisés, pas la ligne SQL.
- Le SDK expose les résultats et erreurs de consultation/édition, y compris
  dans les iframes via messages corrélés ; l'hôte vérifie la source de l'iframe,
  le manifeste, le contexte et les types. Aucun profil chargé globalement ou
  transmis à un template non déclaré. Les templates disposent d'un rendu libre,
  avec un écran natif de secours pour les anciennes versions.
- Capacité additive `accountProfile` distincte de `account` (déconnexion),
  pour garantir le fallback profil également avec Starter 1.11.0.
  `state.account.profileAvailable`, `openAccountProfile()`,
  `loadAccountProfile()`, `updateAccountProfile(patch)` sont les nouveaux
  éléments de contrat. L’API fournit une révision opaque exigée à l’écriture.
  Les sous-fiches non éditables sont préservées : vérification de présence
  et de structure, pas de réécriture récursive. Sans modèle, seules les
  informations de base sont modifiables. Starter 1.12.0 est un candidat non
  publié ; les versions précédentes restent immuables.

### 4. Mot de passe (M03)

- Opération dédiée pour l'utilisateur courant : mot de passe courant obligatoire,
  validation de la nouvelle valeur via la politique existante, limitation des
  tentatives, aucune modification de l'email de connexion.
- Vérification, écriture du hash et révocation de toutes les sessions pour le
  compte de cette application, invalidation des challenges d'authentification
  en cours. Cohérence atomique. Un login ayant lu l'ancien hash ou un challenge
  créé avec l'ancien état ne doit pas produire de session après la mutation :
  verrouillage/version de credentials vérifiée au point de création de session
  et lors de la consommation de challenge. Pas de révocation des autres
  applications, même si les emails sont identiques.
- M03 : migration additive `0177_app_user_credential_version.sql`.
  La version entière, initialement 1, reste serveur uniquement. Toute rotation
  de hash avance la version et révoque les sessions/challenges du triplet dans
  la même transaction, y compris via le repository historique. Le verrou du
  credential précède le verrou de session et les créations/consommations
  vérifient la version réellement validée. Les sessions existantes sont
  conservées à l'installation ; les challenges pré-migration de login 2FA
  sans preuve de version sont invalidés (reconnexion requise). Les
  vérifications email anciennes sont rattachées seulement au credential
  correspondant encore non vérifié. Déployer tous les nœuds de manière
  coordonnée : ne pas autoriser les écritures d'authentification par un
  ancien processus après introduction de la rotation.
- Le changement personnel impose l'ancien mot de passe et la politique
  existante. Cinq erreurs verrouillent le changement pour 15 minutes en DB
  sur le compte de l'application (compteur distinct du login, partagé entre
  nœuds). La validation et le rollback ne laissent pas de demi-rotation.
- Capacité additive `accountSecurity`, `state.account.securityAvailable` et
  `actions.openAccountSecurity()` sans paramètre. Le formulaire de sécurité
  est toujours rendu par l’hôte, y compris lorsque le template est
  web-component : pas de nouvelle action transmettant un mot de passe.
  Les versions précédentes bénéficient d'un bouton hôte, le candidat Starter
  1.13.0 n'est pas publié. En cas de réponse ambiguë, le runtime privé est
  démonté et une reconnexion est exigée, sans annoncer un changement réussi.
  Le réglage personnel et le repli SMTP de M04 ne sont pas modifiés ici.

- Déconnexion de l'interface et nouvelle authentification ; réutiliser M01
  pour ne conserver aucune ancienne donnée. Aucune réinitialisation de mot de
  passe sans session (récupération du compte hors périmètre).

### 5. Préférence 2FA email (M04)

- Ajouter la préférence de sécurité par credentials d'application, default false
  pour les comptes existants. La préférence utilisateur ne remplace pas la
  politique du lien : 2FA effective = 2FA imposée par le projet OU préférence
  personnelle. Lorsque le projet l'impose, le réglage utilisateur est verrouillé,
  et la préférence personnelle existante est conservée.
- Décision produit validée : passage de la politique du projet de false à true =
  **révocation immédiate de toutes les sessions des utilisateurs inscrits de
  cette application**, sans toucher à une autre application. Avertissement et
  confirmation explicite dans le backoffice. Désactiver l'obligation ne modifie
  ni les préférences personnelles ni les sessions encore valides. Une édition
  sans changement de la politique ne déclenche pas de déconnexion.
  La politique de sécurité seule est éditable sur un lien historique sans
  modèle de profil ; les règles d'activation registered et de modification du
  modèle/approbation restent inchangées.
- Migration 0178 : préférence false, challenge de modification lié à la session
  authentifiée et à la version des credentials. Pour les liens déjà obligatoires,
  les sessions pré-M04 ne portent pas de preuve MFA fiable (ancien repli SMTP) :
  révocation ciblée unique et nouvelle connexion ; aucune modification des
  identités, mots de passe, profils ou historiques. Les liens optionnels et les
  vérifications email de comptes non vérifiés sont conservés.
- L'écriture du lien et la révocation sont atomiques. Le trigger avance la
  version des credentials vérifiés du lien ; le trigger 0177 invalide leurs
  anciennes sessions/challenges. Les producteurs de sessions/challenges
  verrouillent le lien avant les credentials et recontrôlent l'obligation
  effective ; une preuve de mot de passe ancienne ne suffit jamais à créer
  une session sous une nouvelle politique obligatoire.
- Activation/désactivation volontaire : session active, mot de passe courant,
  email vérifié, confirmation par challenge email distinct des codes de login et
  de vérification email. Challenge attaché à l'organisation/lien/utilisateur,
  à l'opération et à l'état de credentials ; durée et tentatives bornées,
  renvoi limité et invalidation des anciens codes, consommation atomique sans
  rejeu. Code à six chiffres, TTL 10 min, 5 essais par code, au plus 5
  émissions de changement personnel par fenêtre glissante de 15 min et
  délai minimal de 30 secondes entre émissions ; mêmes bornes par type
  d'authentification sur les renvois login/email (nouvelle connexion peut
  émettre immédiatement dans la limite de 5). Réutiliser le compteur M03
  pour la vérification du mot de passe actuel. Le renvoi remplace le challenge
  et son code, garde la preuve de réauthentification seulement dans le scope
  de la session/credential courant. La confirmation SMTP d'envoi est
  persistée après l'envoi réussi, sans transaction ouverte pendant l'I/O.
  Aucun code non délivré selon le serveur n'est consommable.
  Recontrôler la politique du projet à la confirmation ; aucune
  désactivation si obligatoire. Révoquer les sessions et challenges de login
  après changement de politique personnelle, puis imposer une reconnexion.
- **Évolution ciblée de l'ADR-0177 § 2FA obligatoire :** un transport SMTP
  indisponible ne désactive plus automatiquement une 2FA exigée (par projet ou
  par l'utilisateur). Le login échoue explicitement et ne crée aucune session.
  Ne pas permettre l'activation d'une protection personnelle sans vérification
  email effective. Afficher l'indisponibilité et le besoin de restauration du
  transport côté administration ; aucun code de secours ou désactivation
  automatique n'est introduit. Le backoffice distingue configuration absente,
  dernier test/envoi échoué et configuration présente (pas une garantie de disponibilité).
- Compléter la route manquante de renvoi auth OTP et la médiation SDK ; aucun
  challenge consommé, hors scope ou lié à des credentials obsolètes ne doit
  permettre d'obtenir une nouvelle session. Les états pending/disabled/expired
  restent distincts et ne peuvent pas accéder aux opérations de compte.

### 6. Contrat et confiance des templates (M01–M05)

Le contrat est additif : anciennes versions acceptées, pas de réécriture de
versions publiées. Les actions existantes gardent leur signature documentée.
`account` déclare le rendu des contrôles de compte, jamais une autorisation.
Le serveur conserve toutes les vérifications, notamment en mode iframe.
Les capacités réelles sont annoncées par l'hôte, pas déduites du manifeste seul.

Les formulaires de sécurité (mots de passe et codes de changement de 2FA) d'un
template non fiable sont rendus par l'hôte, dans sa propre origine et hors du
document iframe. Les actions du SDK peuvent demander l'ouverture de ces
formulaires et observer leur résultat non sensible ; elles ne transmettent
pas de secrets à un iframe tiers. Les web-components de confiance utilisent
les actions médiées par l'hôte. Cette règle ne constitue pas un changement du
parcours d'inscription historique ; la confiance des templates reste régie
par ADR-0019. Aucun résultat de profil/sécurité privé dans les aperçus publics.

SDK source, hôte, générateur et harness cohérents ; templates de référence
Starter et interface native ; Immersive non étendu au mode registered dans
ce chantier. Maintenir les anciennes versions installées et ne publier
qu'après recette. La documentation/skill SDK décrit les actions réellement
disponibles, jamais une API non implémentée comme utilisable.

## Qualification

| Lot | Critères de validation (en plus des tests ciblés/typecheck/build) |
| --- | --- |
| M01 | Login + reload, logout réseau refusé puis succès, cookie révoqué sur deux nœuds, Alice → Bob sans contenu ancien, historique conservé, fallback natif et templates anciens, standalone et iframe, aperçu sans API réelle. |
| M02 | Modèles différents par application, édition fidèle et validation des champs requis, legacy sans modèle, session et scope étrangers refusés, sauvegarde concurrente/version obsolète refusée. |
| M03 | Mauvais/ancien mot de passe refusé, nouveau accepté, toutes sessions/challenges anciens révoqués sur deux nœuds, concurrence login/changement, aucun effet sur un autre compte. |
| M04 | Matrice projet/préférence, confirmation et renvoi sécurisés, refus replay/expiration/cross-org, panne SMTP sans bypass, login email 2FA réel, activation projet et révocation collective atomiques, absence de fuite inter-applications. |
| M05 | Contrat SDK/Host, web-component/iframe, fallback, harness 3 stacks, Starter pack/import, docs/skill/changelog, non-régression contact/OTP/anonyme et ADR-0196. |

La recette se déroule d'abord avec PostgreSQL isolé et rôle runtime non owner
sans BYPASSRLS, puis sur deux nœuds de préproduction autorisée avec des
fixtures dédiées et jetables. Aucun déploiement production ni publication npm
automatique. Indiquer explicitement les validations non exécutées.

Pour la première passe M01, `scripts/run-account-m01-local.sh` prépare et
exécute les trois variantes Starter 1.11.0, Starter historique 1.10.2 et
natif sur une base jetable (voir
[recette locale M01](../../README-ADR0197-M01-RECETTE.md)).
Au HEAD `f121e0c3`, le retour de recette locale M01 confirme les trois variantes
(ci-dessus), le refus du cookie révoqué sur les deux nœuds, le changement
Alice/Bob et la conservation de l’historique.
Le kit M02 réutilise cette infrastructure (voir
[recette locale M02](../../README-ADR0197-M02-RECETTE.md)).
Au HEAD `52b73f14`, le retour de recette locale M02 confirme les trois variantes,
la concurrence, l’isolation, le modèle legacy et la non-régression M01.
Recette M03 : [README dédié](../../README-ADR0197-M03-RECETTE.md).
Au HEAD `5cf1ff05`, le retour de recette locale M03 confirme PostgreSQL,
rotation/rollback, deux nœuds, les trois variantes réelles et le rejeu M01/M02 ;
lint séparé non exécuté. M04 : [README dédié](../../README-ADR0197-M04-RECETTE.md),
candidat Starter 1.14.0, qualification non acquise à la livraison du patch.
Au HEAD fourni `532a0f6d`, rapport M04 : 55 tests ciblés, 12 tests PG,
SDK 74/74 et Starter 20/20, trois variantes Chromium et rejeux M01–M03 sur
0178 PASS. Lint séparé et surfaces transversales non exécutés. L'audit du
runner précise que le même email inter-applications était prouvé en PG et
que le renvoi UI login M04 était spécifique au candidat 1.14.0.

M05 : [recette dédiée](../../README-ADR0197-M05-RECETTE.md). En standalone,
tout runtime registered vérifie réellement la session avant de restaurer
le contexte, sans réécrire les versions de templates. Un iframe
d'organisation utilise le portail registered de confiance pour login/
inscription (pas de méthode credentials implémentée dans le bridge) et
les actions de compte médiées après connexion. Une demande de logout iframe
démonte immédiatement le contexte ; sa promesse ne simule pas un succès.
Aperçu registered explicitement simulé, sans ressources eager réelles ni
inputs de sécurité ; harness en loopback, compte fictif et état remis à zéro.
Qualification M05 non acquise à la livraison : assembler/edge local sans
publication, trois stacks SDK, régression owner et contrôles BFCache réels.
Pas de nouvelle migration ; le flag ADR-0196 reste inchangé. Préproduction,
S3/domaine réel, activation ou publication exigent autorisation séparée.


### Résultats BFCache M05 (complément)

Le Chromium headless shell par défaut de Playwright ne restaure pas les pages
depuis le BFCache : `pageshow.persisted` reste `false` même sur une page HTML
triviale, avec `notRestoredReasons.reason = "masked"`. `ignoreDefaultArgs:
["--disable-back-forward-cache"]` ne suffit pas dans ce mode. La recette
BFCache utilise donc le Chromium complet (`channel: "chromium"`) avec cette
option retirée, sans simulation de `pageshow.persisted`.

Résultats réellement observés sur les artefacts standalone enregistrés
(`runtime standalone` réel, session authentifiée, historique marqueur) :

- Starter candidat 1.14.0 : `pageshow.persisted = true` ;
- Starter historique 1.10.2 : `pageshow.persisted = true` ;
- iframe d'organisation synthétique : `pageshow.persisted = true`.

L'assertion `BFCache réel requis sur le standalone registered` est désormais
obligatoire dans `tests/e2e/registered-account-m05.spec.ts` pour ces trois
variantes standalone ; la variante native n'expose pas de standalone et reste
skippée. Après révocation serveur, les scénarios vérifient que le contenu
privé reste masqué, que la reconnexion est exigée et que l'ancien cookie est
refusé sur les deux nœuds.

Pages publiques `/l/<token>` : `pageshow.persisted = false` reste observé avec
le Chromium complet ; la navigation arrière reste sûre (contenu privé masqué,
formulaire de reconnexion, cookie refusé), mais la restauration BFCache réelle
n'est pas revendiquée sur cette surface. Les raisons précises de
non-restauration (`PerformanceNavigationTiming.notRestoredReasons`) n'ont pas
été collectées dans cette passe ; elles restent à instrumenter avant toute
conclusion sur la cause (SSE, cache, cookies ou autre raison Chromium).

## Hors périmètre

Changement d'email de connexion, récupération de mot de passe, authentificateur
TOTP/WebAuthn, gestion multi-appareils détaillée, suppression du compte,
extension à Immersive, nouvelles stratégies de récupération métier.

## Relations

Complète [ADR-0177](0177-mode-identification-utilisateur-inscrit.md),
[ADR-0180](0180-isolation-app-users-par-application.md),
[ADR-0181](0181-parcours-authentification-utilisateur-inscrit-etats-explicites.md)
et [ADR-0024](0024-sdk-javascript-templates.md). La règle SMTP du § 5 ci-dessus
remplace uniquement le repli sans 2FA de l'ADR-0177. Les ADR acceptées restent
immuables ; cette décision est normative pour leurs nouvelles dispositions.
