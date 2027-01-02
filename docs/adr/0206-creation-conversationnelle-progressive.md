# ADR-0206 — Création conversationnelle progressive de projets

- **Statut** — Mise en œuvre progressive. L1 à L3 qualifiés localement, consolidation L4 en qualification
- **Date** — 2027-01-01
- **Périmètre** — Création assistée par IA sur `/projets/nouveau`
- **Continuité** — Complète [ADR-0198](./0198-composition-creation-projets-ia.md) en conservant le contrat commun de création et d’import.

## 1. Objectif et contexte

Un entrepreneur peut décrire son activité en français ou en malagasy, choisir une présentation et créer un premier projet dès que ses besoins essentiels sont satisfaits. Il peut personnaliser le reste plus tard. Un site, un assistant et un outil de suivi peuvent coexister dans un même projet.

Un mécanicien demande une vitrine. L’absence de logo facultatif ne retarde pas sa création. S’il demande aussi des devis, il faut une voie de collecte opérationnelle et une destination valide, ou son accord explicite pour différer les devis.

Le cas A2DM illustre la limite actuelle. Le moteur déclarait la galerie liée. Le modèle source était bien `formations`, mais le template Natural World 1.3.0 attendait une collection `items`. La résolution du plan a refusé la liaison et l’utilisateur a reçu un message générique de vérification native.

## 2. Décision

Reprendre la conversation guidée de l’ancien constructeur de chatbot et les mécanismes de révision, validation et création du moteur actuel. Construire le projet par modifications ciblées d’un brouillon serveur. Deux questions guident chaque décision.

1. Quels composants d’ONIR-CMS permettent de satisfaire le besoin et pourquoi les utiliser ?
2. Quels réglages faut-il renseigner pour que ces composants fonctionnent ensemble ?

Les catégories métier historiques comme `lead_capture` et `data_collection` restent lisibles pour les anciens parcours. Dans le nouveau parcours, leur présence ne décide plus à elle seule de la compatibilité ni de la complétude. La preuve repose sur les composants configurés et leurs liens effectifs. Le serveur conserve les contraintes techniques du manifeste, du SDK et de l’exécution native.

## 3. Organisation de la discussion

Les étapes servent de repères. Une étape déjà renseignée ne déclenche aucune question. Une réponse peut renseigner plusieurs étapes ou revenir sur un choix antérieur.

| Étape | Décision recherchée | Exemple d’interaction |
|---|---|---|
| Mon besoin | Résultat, destinataires, usages indispensables | « Voulez-vous aussi recevoir des demandes de devis ? » |
| Présentation | Rendu natif si adapté, ou template et version | Cartes avec aperçu, usages possibles, limites et disponibilité |
| Données | Éléments à présenter, conserver ou réutiliser | « Quelles informations faut-il demander pour un devis ? » |
| Fonctionnement | Collecte, réponses, calculs ou automatisations | « Une demande doit-elle être validée avant de devenir une inscription ? » |
| Accès | Public, équipe ou comptes individuels | « Qui peut consulter les demandes reçues ? » |
| Récapitulatif | Solution, ressources à créer ou réutiliser, compromis | « Créer mon projet » ou « Continuer à personnaliser » |

Le LLM pose une question courte à la fois sur un point qui change la solution. Il propose des réponses rapides et accepte le texte libre. Il ne redemande pas une information acquise et n’invente ni prix, ni coordonnées, ni règles métier. Les options facultatives sont proposées sans imposer une réponse. L’utilisateur peut modifier ses choix à tout moment.

### Choix du template dans le fil

1. Le serveur liste les rendus autorisés selon les surfaces, l’identification, les droits, les versions et les contraintes déjà établies. Conserver la pagination et le regroupement des versions des ADR-0199 et 0200.
2. Le LLM peut expliquer la pertinence des candidats génériques ou spécialisés à partir de leurs descriptions, paramètres et contrats synthétisés. Parcourir le catalogue ne demande aucun appel IA.
3. Distinguer installé et utilisable, disponible à installer, connu sans package et incompatible. L’installation nécessite une action explicite et autorisée. Proposer le rendu natif quand il convient, sans imposer Starter.
4. Au choix, le serveur recharge le manifeste exact, conserve son identité, sa version et son empreinte, puis expose les paramètres statiques et les contrats dynamiques utiles. Un libellé de champ ne prouve pas une fonction d’exécution.
5. Si une exigence est impossible, proposer une alternative vérifiée, un autre rendu, une reformulation ou l’abandon. Remplacer un formulaire explicitement demandé par une collecte conversationnelle exige l’accord de l’utilisateur.
6. En cas de changement de template, conserver les informations métier, recalculer les paramètres et liaisons affectés, montrer les différences et invalider le plan devenu obsolète.

## 4. Brouillon et responsabilités

| Élément | Rôle |
|---|---|
| `ProjectBrief` et révisions | Besoin, décisions, questions ouvertes et concessions explicitement acceptées |
| Brouillon technique progressif | Configuration partielle, origine des valeurs, dépendances et diagnostics par composant |
| `ProjectSpec` | Configuration complète conforme au contrat existant `onir.project-bundle` v1 |
| `ProjectResolutionPlan` | Opérations natives, choix encore nécessaires, confirmation et exécution |

Le brouillon est interne, persistant et versionné. Aucun nouveau format d’échange ni `ProjectBlueprint` indépendant. Le chargement de l’état persistant permet de reprendre même si le journal technique est incomplet.

### À chaque intervention

1. Charger la dernière révision dans l’organisation et vérifier l’acteur, les droits, la version attendue et l’identité de l’action. Un double envoi retrouve le même résultat. En cas de modification concurrente, préserver la réponse et proposer une actualisation.
2. Appliquer directement une option connue ou demander au LLM une réponse, des suggestions et les seules modifications pertinentes. Transmettre uniquement le contexte nécessaire. Réutiliser les ressources existantes uniquement sur choix de l’utilisateur et dans ses droits.
3. Accepter uniquement des opérations métier typées et autorisées, par exemple renseigner un paramètre déclaré, proposer un modèle ou relier une source. Rejeter les chemins arbitraires, les identifiants locaux inventés, le SQL libre et les changements de droits. Aucune interprétation des demandes métier par expressions régulières.
4. Le serveur complète les valeurs déterministes, valide les composants modifiés et revérifie leurs dépendants. Conserver les parties valides et expliquer les informations manquantes. Une proposition invalide ne remplace pas la dernière configuration valide.
5. Enregistrer de manière cohérente la révision, le brouillon, les décisions et le tour de conversation. Invalider les confirmations affectées. Aucun projet, modèle ou webhook métier n’est créé pendant cet échange.
6. Actualiser le panneau droit et les actions disponibles. Demander le prérequis manquant le plus utile ou permettre immédiatement la revue finale.

### Conditions de préparation par composant

| Composant | Vérification attendue |
|---|---|
| Présentation | Paramètres obligatoires satisfaits par des valeurs valides ou des défauts natifs, version et surface compatibles |
| Modèles de fiches | Champs, statuts, relations, versions et propriété validés, création ou réemploi explicites |
| Sources et collecte | Distinguer la consultation d’une source de l’écriture dans une fiche. Vérifier le moyen de saisie, la destination et les accès |
| Assistant | Mission, comportement, routage autorisé et sources nécessaires à la mission |
| Liaison dynamique | Correspondance compilée contre le contrat exact, avec champs, types, conditions et limites |
| Vue métier | Plan DSL compilable, paramètres autorisés et attachement adapté au consommateur |
| Sécurité | Identification, droits de lecture et écriture, profil et protections exigées, sans réduction implicite |
| Webhooks et déclencheurs | Événement et correspondances configurables, secrets traités séparément, activation explicite après création |

Pour A2DM, le serveur peut déduire `items` si cette propriété est l’unique collection racine admissible du contrat `gallery`. Il conserve la source `formations` et compile toute la correspondance avec `compileFicheMapping`. En cas d’ambiguïté, limiter les propositions aux destinations admissibles. Une liaison existante mais invalide ne suffit jamais. Cette déduction concerne la préparation IA et ne modifie pas silencieusement un fichier importé.

## 5. Quand proposer la création ?

- **À compléter** — Une information indispensable manque ou un composant requis est invalide. Le panneau indique quoi corriger et offre une action ciblée.
- **Prêt à vérifier** — Tous les usages demandés sont représentés ou explicitement différés. Les composants requis et leurs liens ont passé les contrôles disponibles. L’utilisateur peut ouvrir le récapitulatif sans compléter les options facultatives.
- **Prêt à créer** — Le serveur a assemblé le `ProjectSpec` sans génération globale, résolu les dépendances, obtenu les choix nécessaires et préparé un plan confirmable. L’action finale reste explicite.

Un résultat `spec_valid` ne suffit jamais à annoncer un projet créable. Un blocage de résolution doit indiquer le composant, la règle, la conséquence et la prochaine action. Un conflit de droits ou de ressources appelle une nouvelle vérification serveur. Seule une erreur de proposition corrigeable justifie une réparation IA ciblée.

Après confirmation, réutiliser le reçu lié au plan, la réautorisation, la transaction, l’idempotence et la compensation des fichiers. Les droits, versions et quotas peuvent évoluer entre deux étapes. En cas de changement, conserver le brouillon, expliquer la différence et redemander les seuls choix concernés. Le projet créé reste inactif.

## 6. Interface et observabilité

Sur ordinateur, la discussion occupe la zone principale. Le panneau rétractable de droite reprend le résumé de l’ancien assistant et la charte du backoffice. La sélection du template se fait dans le fil. Sur mobile, « Mon projet » ouvre ce même panneau sans perdre la réponse en cours.

**Un onglet par étape** reprend les six rubriques de la section 3. Chaque onglet montre les valeurs déjà renseignées, leur origine, les éléments manquants et une action de modification. Les rubriques inutilisées restent discrètes. Les états « Configuré », « À compléter », « En préparation », « Facultatif » et « À corriger » restent lisibles sans couleur. Les onglets sont accessibles au clavier et leur consultation ne déclenche aucun appel IA. L’accès au récapitulatif reste visible dès que les conditions minimales sont réunies.

Un septième onglet **Journal** reprend la timeline existante. Chaque traitement indique son objectif, le résultat obtenu, les erreurs et reprises éventuelles, la durée et les tokens connus. Relier les événements à la révision et au tour concernés. Les diagnostics de résolution restent consultables après rechargement. Ne jamais afficher de secrets, de données privées d’un autre projet ni de raisonnement interne du modèle.

Conserver la comptabilité D1 et les ADR-0201 à 0205. Chaque appel et correction est comptabilisé. Un choix déterministe ou une reprise sans appel ne consomme aucun token. Les plafonds de correction automatique s’appliquent au cycle courant. Les quotas financiers restent applicables. Toute relance manuelle payante est signalée avant son exécution.

## 7. Intégration dans le moteur existant

| Zone du dépôt | Adaptation prévue |
|---|---|
| `ChatbotBuilderDialog.tsx`, `chatbot-builder.ts`, `chatbot-builder-prompt.ts` | Reprendre le dialogue, les suggestions et la détection des prérequis. Ne pas réintroduire les sources historiques ni le choix Starter par défaut |
| `ProjectCreationWizard.tsx`, `ProjectTimeline.tsx`, `project-stream.ts` | Présenter le fil et les onglets à partir de l’état serveur et du flux existant |
| `project-creation-orchestrator.ts`, `project-creation-revisions.ts` | Autoriser les modifications progressives, y compris hors réponse à une question existante. Conserver la sélection de rendu avant composition |
| `frame-project-brief.ts`, `spec-template-context.ts` | Exploiter les intentions et les contrats techniques accessibles au moment utile |
| `spec-workspace.ts`, ports de révision et de génération | Distinguer le brouillon utilisateur durable du candidat temporaire d’autocorrection. Préserver les anciennes sessions |
| `generate-project-spec.ts`, `spec-coverage.ts`, `preview-bindings.ts` | Extraire l’assemblage déterministe, partager les compilateurs natifs et exposer les diagnostics exploitables |
| `execute-project-ai-attempt.ts`, `commit-final-plan.ts` | Maintenir les chemins communs de comptabilisation et de création |

Le domaine définit les règles de préparation, l’application orchestre les échanges et les adaptateurs gèrent le LLM, PostgreSQL et l’interface. L’import externe conserve ses permissions propres et rejoint le même chemin de résolution du projet complet. La création manuelle reste accessible.

## 8. Transition et critères de livraison

Le parcours précédent reste accessible pendant la transition. Aucune migration forcée des anciens brouillons. Une fonctionnalité encore indisponible est signalée avant de promettre la solution.

| Livraison | Démonstration attendue |
|---|---|
| L1 — Conversation et présentation | Garage Rino choisit son template, voit ses paramètres évoluer, reprend après rechargement et crée une vitrine sans logo facultatif. Un assistant simple peut utiliser le rendu natif. Une demande de devis non satisfaite reste visible et empêche une création silencieusement réduite |
| L2 — Applications dynamiques | A2DM présente ses formations dans la galerie et recueille une demande dans la fiche prévue. Changer de template conserve les données métier et signale les liaisons à revoir |
| L3 — Suivi et automatisation | Un responsable consulte un indicateur calculé sur ses fiches. Les intégrations proposées correspondent à des déclencheurs réellement pris en charge et restent désactivées à la création |
| L4 — Consolidation | Reprendre un ancien parcours, réexporter et réimporter un projet, vérifier la non-régression des permissions et des protections, puis retirer les règles devenues redondantes après preuve de parité |

À chaque livraison, vérifier localement le domaine, les API et PostgreSQL avec un fournisseur déterministe, y compris concurrence, reprise, coûts et isolation. La première livraison doit permettre une validation produit par Rino avant de généraliser le parcours. La grande recette navigateur est regroupée en consolidation. Les déploiements font l’objet de décisions séparées.

## 9. Conséquences

La conversation peut multiplier les appels si chaque clic est confié au LLM. Les actions structurées restent traitées par le serveur et le contexte envoyé est borné aux composants concernés. La modification tardive d’un choix impose de suivre ses dépendances. En contrepartie, l’utilisateur peut corriger une liaison sans perdre les autres réglages ni repayer une génération complète.

## 10. Guide des questions par orientation

Cette grille guide le dialogue et les scénarios de recette. Elle ne constitue ni un script imposé ni une nouvelle liste de capacités à valider. Une information indispensable déjà fournie ne justifie aucune question. Le moteur réunit les besoins communs d'un projet hybride sans les demander deux fois. Un choix sensible ou une concession exige un accord explicite.

### Assistant IA

| Niveau | Informations à obtenir | Exemple de question |
|---|---|---|
| Indispensable | Mission, public, information, collecte ou combinaison | « Que doit pouvoir faire votre assistant pour vos clients ? » |
| Si information | Contenus autorisés et données existantes à réutiliser | « Sur quelles informations peut-il s’appuyer pour répondre ? » |
| Si collecte | Objectif, champs nécessaires et destination | « Pour une demande de devis, le nom, le téléphone et le véhicule suffisent-ils ? » |
| Si accès restreint ou intégration | Compte, visibilité individuelle, emplacement du widget | « Chaque client doit-il retrouver uniquement ses propres demandes ? » |
| Facultatif | Nom, ton, langues préférées, apparence, consignes supplémentaires et alertes disponibles | « Souhaitez-vous personnaliser son accueil ? » |

### Site web ou application dynamique

| Niveau | Informations à obtenir | Exemple de question |
|---|---|---|
| Indispensable | Objectif, audience, actions des visiteurs et choix du rendu | « Vos visiteurs doivent-ils simplement consulter vos prestations ou aussi demander un devis ? » |
| Selon la présentation | Textes ou éléments indispensables sans valeur utilisable par défaut | « Quel nom afficher en haut de la page ? » |
| Si contenu évolutif | Catalogue existant ou nouveau, structure, relations et mise à jour | « Voulez-vous pouvoir ajouter régulièrement de nouvelles formations ? » |
| Si interaction | Informations à transmettre, moyen disponible, accès et visibilité | « La demande est-elle ouverte à tous ou réservée aux clients inscrits ? » |
| Facultatif | Assistant, logo, couleurs, photos, équipe, suivi et intégrations | « Souhaitez-vous ajouter vos réalisations maintenant ou plus tard ? » |

### Suivi et exploitation intelligente

| Niveau | Informations à obtenir | Exemple de question |
|---|---|---|
| Indispensable | Activité, question métier, données disponibles ou à créer, destinataires et restitution | « Quelle décision souhaitez-vous prendre grâce à ce suivi ? » |
| Si données à construire | Saisie, champs, statuts, périmètre d'accès | « Qui renseigne les ventes et qui peut les consulter ? » |
| Si calcul ambigu | Définition, exclusions et période | « Le chiffre d’affaires doit-il inclure les factures émises ou seulement les paiements reçus ? » |
| Si affichage visuel | Présentation et contrat de données compatibles | « Préférez-vous consulter les résultats dans un tableau ou un graphique ? » |
| Facultatif | Comparaisons, questions par chat, personnalisation et alertes disponibles | « Souhaitez-vous comparer avec le mois précédent ? » |

Un élément facultatif explicitement demandé devient un engagement à satisfaire ou à différer avec accord. La sélection du rendu se fait dans le fil. Ne proposer que les alternatives prises en charge. Une description complète peut conduire directement au choix visuel et à la revue, sans autre question de découverte.

Repères UX à mesurer avant création, hors confirmation finale : 2 à 4 questions pour un assistant simple, 2 à 5 pour une vitrine, 4 à 8 pour une application dynamique ou un suivi. Pour un projet hybride, évaluer selon le besoin. Ces chiffres ne sont ni des minima, ni des plafonds, ni des budgets de tentatives IA.

## 11. Première intégration L1 et limites

Sur le parcours guidé, les réponses et les choix utilisent les opérations existantes de révision. La provenance JSON de la révision conserve les 24 derniers échanges de cadrage, le rendu choisi pendant le cadrage et les textes statiques simples explicitement enregistrés. La sélection et l’édition structurées ne demandent pas d’appel IA. Les textes sont validés contre le manifeste et ont priorité à l’assemblage pour la version choisie. Un autre template ne reprend pas ces valeurs. Ces informations internes sont exclues de l’export du journal technique.

Le mode classique reste accessible par `?mode=classic`. La composition finale utilise encore le générateur existant. L1 ne réalise pas la composition incrémentale de tous les types de ressources, le transfert automatique des champs entre templates, la correction du mapping A2DM ou la restitution intégrale du journal après rechargement. Les tests de recette distinguent le dialogue, l’état de préparation, la résolution et la création effective.

## 12. L2 — Afficher les formations et recevoir les inscriptions

Pour A2DM, la question « Quelles formations faut-il afficher ? » définit une lecture. La question « Où enregistrer les demandes d’inscription ? » définit une écriture. La revue distingue les données affichées et les fiches destinataires. Elle réutilise le choix de destination existant quand il reste à trancher. Aucun nom de champ, mot du dialogue ou ordre dans une liste ne permet au serveur de deviner une destination.

### Liaison de données

Le modèle de fiches `formations` est la source. Le contrat `gallery` de la version choisie définit le format attendu. Si son unique collection racine d’objets est `items`, le serveur complète ou rectifie cette clé dans la proposition IA, sans renommer le modèle. Avec plusieurs collections, aucune n’est choisie automatiquement. Le compilateur natif conserve le dernier mot sur les champs, types, conditions, accès et limites. Cette déduction ne s’applique jamais à un fichier importé.

La couverture tient compte des diagnostics de compilation de la prévisualisation native avant de déclarer une liaison valide. Deux diagnostics du même échec donnent une seule cible de réparation. Pour un modèle défini dans le brouillon, une correction IA ciblée peut remplacer la correspondance, sans changer le modèle, la surface, le contrat, les conditions ou le nombre maximal de lignes. Elle suit le budget et la comptabilité existants. Un refus d’accès ne se corrige pas par IA.

### Reprendre une préparation

Sur une préparation de statut `spec_valid`, « Revérifier le plan sans appel IA » peut reprendre une ancienne liaison erronée de la même révision confirmée. Le serveur lit la génération du parcours. Le navigateur ne soumet ni identifiant de génération, ni définition de fiche, ni correspondance. La correction suit la validation du bundle et la prévisualisation native. Si elle modifie la spécification, elle produit une génération dérivée distincte sans écraser la source. Une nouvelle revue est nécessaire avant la création.

Changer de présentation depuis une préparation valide conserve les définitions, sources, vues, collecte et protections si les contrats correspondent par clé, version et fournisseur et si la nouvelle présentation accepte ces liaisons. Ses paramètres sont ceux du nouveau modèle et ses éventuels textes confirmés. En cas d’incompatibilité, conserver la préparation précédente. Aucun transfert automatique entre des contrats de sens différent, aucune installation, publication ou activation implicite.

### Limites et recette

La correction déterministe de la collection ne garantit pas à elle seule la conformité des champs. Le plan final conserve ses vérifications et ses choix. L2 ne propose pas d’éditeur universel de liaisons, ne bascule pas automatiquement un projet natif en projet avec template et ne transforme pas une préparation bloquée en préparation valide par simple changement de statut.

Tester la projection d’une formation synthétique et l’absence d’un champ privé dans le résultat, la conservation de la fiche de demande, une reprise rejouée sans appel fournisseur et un changement de présentation compatible. La fixture A2DM synthétique et la qualification du véritable template Natural World 1.3.0 sont deux preuves distinctes. Vérifier séparément le formulaire depuis le navigateur en recette finale.

## 13. L3 — Suivre les ventes et transmettre une demande validée

### Décision métier

Un responsable peut demander « Quel est le panier moyen par client sur mes ventes payées ? ». Le moteur prépare une vue métier sur les fiches de vente. Le récapitulatif indique la question, le calcul, les colonnes exposées et les surfaces prévues. Les valeurs réelles sont calculées par le moteur de vues lors de l’utilisation du projet. La préparation ne lit aucune vente pour l’envoyer au LLM.

Le responsable peut aussi demander de transmettre une fiche validée à un autre service. Un changement de moyenne ou un franchissement de seuil ne déclenche aucun envoi. Les alertes sur seuil, notifications et intégrations non prises en charge restent à différer explicitement.

### Dialogue et modifications ciblées

- Le cadrage peut indiquer `framing.transferModelRef` pour une collecte explicitement demandée et un modèle partagé identifié. Le profil et les fiches privées sont exclus. Les anciens cadrages sans ce champ restent valides.
- Pour ajuster un indicateur simple, le responsable peut modifier le total, la moyenne, le minimum ou le maximum sur le même champ. Une modification du calcul impose une nouvelle question et un nouveau titre. Les filtres modifiables correspondent aux paramètres runtime simples autorisés par la vue et son attachement. Les paramètres réservés à l’acteur ou au système ne sont jamais proposés.
- Le serveur reprend la préparation courante, applique une commande structurée, valide le contrat commun et relance les vérifications natives. Une nouvelle préparation invalide le plan précédent. En cas de refus, le projet préparé est conservé. Aucun appel IA pour ces ajustements.
- Le parcours propose une seule transmission après validation de fiche (`fiche.validated`). Le créateur habilité choisit explicitement les champs simples à transmettre. Si le cadrage l’exige, la revue attend ce choix. Une transmission facultative peut être retirée.
- La destination HTTPS publique est saisie hors conversation à la confirmation, sans authentification ni paramètres de requête. Ne jamais y placer de secret. Le bundle contient une référence, la destination est fournie au serveur à la création. Les contrôles réseau natifs restent applicables à l’envoi. Le projet est créé inactif et le webhook désactivé. Leur activation relève de décisions séparées.

### Repères et preuves à produire

Le domaine `project-monitoring.ts` borne les commandes. `generate-project-spec.ts` reprend le mécanisme de préparation dérivée de L2. L’orchestrateur conserve les contrôles de révision et de confirmation. `MonitoringEditor.tsx` présente les choix dans le parcours existant. Le contrat portable reste `onir.project-bundle` v1.

Vérifier dans `tests/integration/project-r1-scenarios.test.ts` que deux ventes payées de 42 et 58 donnent 50 après passage du total à la moyenne, que le filtre exclut les ventes hors sélection et que les ajustements ne rappellent pas le fournisseur. Vérifier séparément la création d’un webhook désactivé avec le seul champ choisi, le refus d’une destination illicite et d’une modification obsolète. La preuve PostgreSQL et la recette de l’interface sont distinctes.

## 14. L4 — Reprendre, comprendre et transmettre un projet

### Parcours de reprise

Une personne revient sur un ancien projet préparé. Si la session ou les ressources ont changé, le serveur abandonne l’ancienne confirmation, conserve la préparation et signale la nécessité de vérifier à nouveau le plan. Les modes guidé et classique présentent cette action sans appel fournisseur. Une revue ne signe aucun reçu. Le créateur confirme de nouveau avant toute création.

La revue lit les diagnostics bloquants de la résolution native avant la projection publique du plan. Par exemple, une liaison de galerie incompatible renvoie une explication sur les champs et la présentation. Le serveur ne publie ni les identifiants de ses cibles, ni les valeurs du diagnostic. En l’absence de correspondance connue, il conseille de vérifier les ressources et les accès sans inventer la cause.

### Journal et coût

Dans Journal, « Afficher l’historique du parcours » consulte les événements conservés en base par pages de 100, les plus récents en premier. La reprise reste possible après renouvellement de session pour le même acteur dans la même organisation avec les droits requis. Les simples relectures sont exclues de la liste. Une tentative ancienne sans événement détaillé ne peut être reconstruite.

Les montants mesurés et estimés et le nombre de tentatives de coût inconnu viennent du journal comptable D1 de ce parcours. Ils sont indépendants des 24 dernières opérations de la page, des événements manquants et de la pagination. Le téléchargement JSON existant reste distinct. Aucune destination ni sortie IA brute dans la consultation simplifiée.

### Compatibilité et tests de sortie

Le contrôle de présentation décide déjà si un rendu natif accepte les contrats demandés et si la surface autorise les inscriptions. La couverture réutilise ses critères et vérifie ensuite les ressources réelles, notamment le profil partagé et la politique confirmée. Les deux anciens noms de collecte désignent toujours la même destination. Les diagnostics historiques restent lisibles. Aucun changement de format portable, de droits ou de schéma SQL.

- Reprendre A2DM sans appel IA, préserver le modèle de demande et la projection limitée de la galerie. La fixture synthétique ne qualifie pas le manifeste réel Natural World.
- Reprendre un plan après changement de session. Refuser l’ancien jeton et conserver la préparation. Comparer les consommations du cadrage et de la composition aux totaux D1. Vérifier les refus hors acteur, organisation et permissions.
- Pour la transmission de L3, exporter le projet, importer dans une autre organisation avec une destination fournie séparément puis réexporter. Les deux adresses restent absentes des fichiers. La cible et le webhook restent inactifs et les champs sélectionnés sont conservés.
- Rejouer les protections des fiches privées, de l’inscription, des paramètres réservés et de la transaction idempotente. La recette globale par le responsable produit reste distincte des contrôles automatiques. Ne déclarer la clôture qu’après les preuves correspondantes.

## 15. Backoffice central et collecte unique — note V1

### Rôles d’administration et de propriété

L’administration centrale d’ONIR-CMS (backoffice) gère les fiches et modèles pour l’équipe autorisée. Elle ne nécessite ni compte visiteur public ni modèle `owner`. L’espace public ou visiteur consulte et collecte sans propriété individuelle. Un espace individuel `owner` n’est proposé que si l’utilisateur demande que chaque personne possède ses propres fiches.

Règle métier : « Un catalogue administré par l’entreprise dans le backoffice reste `shared` et peut être affiché publiquement ; ne propose `owner` que sur demande explicite de données propres à chaque utilisateur. » Un site public n’impose donc jamais `owner` + `registered` + profil par défaut.

### Collecte fonctionnelle unique

`lead_capture` et `data_collection` désignent une seule et même intention fonctionnelle de collecte. La forme canonique interne est `data_collection` ; `lead_capture` reste un alias legacy lisible dans les briefs et révisions déjà enregistrés. Le serveur n’émet qu’une seule obligation, un seul diagnostic de couverture et une seule preuve, avec la même destination. Le canal est choisi une seule fois : formulaire natif `modelForm` pour un formulaire visuel explicitement demandé, conversation `messages` avec `assistant`/`public_chat` sans `modelForm` pour une collecte conversationnelle.

### Note d’implémentation V1 et limites

V1 met en œuvre la source de vérité des décisions structurées (T1), le backoffice central et la collecte unifiée (T4) ainsi que le référentiel de complétude serveur et les actions compréhensibles (T2). `criteria` et le `ProjectSpec` sont des projections vérifiées ; les contradictions sont détectées dès la proposition, la sélection, la réponse libre et la confirmation. Les anciennes révisions restent lisibles via le fallback de lecture sans réécriture ni migration SQL.

Limites : T3 (réponses libres en patchs ciblés), T5 (extension des décisions métier) et T6 (qualification globale) ne sont pas commencés. Le contrat `onir.project-bundle` v1, les droits/RLS, `registered`/`owner`/2FA, la comptabilité D1, l’idempotence et le pipeline de commit restent inchangés. Matrice d’audit couverte par V1 : I01, I03, I04, I05, I06, I08, I11, I12, I13, I14 traités dans leur périmètre V1 ; ADR-0206 n’est pas déclaré entièrement implémenté.
