# M07 — dernière recette fonctionnelle préproduction, kit Playwright

Base source examinée : archive Git au commit **0c413c5757b9a1189b605e5b6d72a94d35393bdb**. Le code applicatif déployé attendu est **dce6d38bacd8e2d39b7b0f52dbcf3d77ab07e350** sur les deux nœuds. Le changement 0c413c57 est documentaire.

Kit proposé : 19 scénarios Playwright réellement enregistrés, préparation des fixtures automatisée, rapport synthétique. Syntaxe TypeScript des trois fichiers et chargement Playwright vérifiés hors réseau ; **aucun scénario métier préprod n'a été lancé par l'auteur de ce kit**. Le premier run valide aussi la compatibilité des fixtures avec le véritable schéma et la configuration IA. Les adaptations de fixtures sont permises si nécessaires, pas la suppression d'assertions.

## 1. Mise en place (une fois)

Décompresser l'archive dans un dossier temporaire et copier le **contenu** de m07-kit à la racine du checkout onir-cms. Aucun fichier applicatif existant n'est remplacé. Le kit utilise les dépendances npm déjà déclarées par le dépôt : pg, fflate, tsx, @playwright/test, Chromium. Node 22+ ; utiliser npm ci uniquement si les dépendances ne sont pas déjà présentes. Utiliser le Chromium de Playwright ou M07_CHROMIUM_PATH (chemin du binaire autorisé).

Préparer les variables ci-dessous avec les accès préprod déjà fournis. Ne jamais les mettre dans Git, le rapport, l'historique shell ou les arguments de ligne de commande. Charger depuis un fichier local chmod 600 ou le mécanisme de secrets existant, sans set -x.

    export M07_PREPROD_CONFIRM=onir-preprod-5436-only
    export M07_BASE_URL=https://preprod-cms.onirtech.com
    export M07_FIXTURE_FILE=/tmp/onir-m07-recette.json
    # M07_BASIC_USER / M07_BASIC_PASSWORD : Basic Auth NGINX autorisé.
    # M07_PREPROD_DATABASE_URL : URL owner/migration préprod déjà autorisée
    #   postgres://...@127.0.0.1:5436/onir_cms (jamais production).
    export M07_NODE_PROBE=yes

Le rôle owner est utilisé strictement pour créer et lire les fixtures dans des organisations neuves, pas pour les tests de fonctionnement. Les requêtes de recette passent par le serveur déployé avec son rôle onir_app ; la RLS n'est jamais neutralisée. Le kit refuse une autre origine HTTP, un autre port ou une autre base. Les appels directs 3200/3201 sur localhost servent seulement à démontrer la révocation distribuée sur les deux nœuds autorisés. L'accès HTTPS normal utilise Basic Auth, pas de contournement.

Si besoin, visualiser les fournisseurs testés sans secrets :

    bash scripts/run-m07-preprod.sh providers

Par défaut le kit choisit un provider dont last_test_ok=true, modèle par défaut actif, priorité DeepSeek. Si choix différent nécessaire, définir M07_PROVIDER_ID et M07_PROVIDER_MODEL (les deux ensemble). Privilégier un modèle réel capable de réponse structurée. Aucun appel IA mocké. Les grants natifs sont créés uniquement pour l'organisation de recette ; aucune clé du fournisseur n'est copiée. Un modèle qui ne suit pas les instructions peut faire échouer le scénario : diagnostiquer la sélection des sources, la planification et la génération séparément ; ne pas affaiblir les assertions.

Créer les fixtures :

    bash scripts/run-m07-preprod.sh seed

Ce script crée deux organisations, trois utilisateurs backoffice, sessions de test réelles (fixtures SQL, pas de mot de passe fonctionnel), utilisateurs inscrits distincts par projet et sessions valides, modèles et fiches, vues et snapshots, attachements, projets avec paramètres et grants, liens aux véritables versions Starter/Immersive si installées, petit template privé iframe et upload réel d'un PNG. Les données ont des marqueurs uniques. Les groupes de création continuent indépendamment. Le manifest JSON local privé contient les IDs et les cookies de recette ; ne jamais le commiter, publier ni afficher. Un exit 2 signifie qu'une partie des fixtures a échoué ; lancer les groupes indépendants et corriger les fixtures manquantes. L'exit 1 est une erreur du pré-vol général. Ne pas remplacer/effacer automatiquement un manifest existant.

Les sessions sont créées directement en base par la préparation, pas par un faux serveur ni un mock ; la connexion via formulaire n'est pas retestée dans ce kit (ancien scénario acquis). Le kit teste l'accès réel de ces sessions depuis Chromium et les API.

## 2. Flags — deux phases, pas de modification d'infrastructure dans le kit

Avant toute modification relever uniquement les valeurs effectives des flags des deux nœuds, version d'image, et rôle runtime. Conserver la configuration initiale (y compris absent vs false). Utiliser le mécanisme préprod de déploiement déjà autorisé. Ne pas modifier l'environnement de production.

Pour toute la recette mettre temporairement **sur les deux nœuds** :
- ONIR_FICHE_OWNERSHIP=true
- ONIR_SEARCH_V2_ENABLED=1
- ONIR_SEARCH_V2_ORGANIZATIONS : conserver les éventuels IDs déjà présents et ajouter l'ID de l'organisation A affiché par seed.
- ONIR_BUSINESS_VIEW_CHAT=false pour la phase OFF.
- Optionnel : ONIR_DATA_SOURCE_TRACE=1 pour le diagnostic ciblé. Ne pas remonter les prompts ou données d'autres organisations dans le rapport.

Le script ne change pas ces flags automatiquement. En préprod, ONIR_BUSINESS_VIEW_CHAT et ONIR_FICHE_OWNERSHIP sont globaux, donc vérifier l'impact sur les autres projets et planifier une fenêtre de recette si nécessaire. Si autorisation insuffisante, exécuter les tests indépendants possibles, marquer le groupe interdit BLOCKED et indiquer l'opération exacte manquante. Pas de production.

Après ajustement, confirmer les deux révisions et healthchecks. Pas besoin de refaire le backup, les migrations ou l'audit 0175.

## 3. Exécuter les trois groupes

    bash scripts/run-m07-preprod.sh ui
    bash scripts/run-m07-preprod.sh off

Puis régler ONIR_BUSINESS_VIEW_CHAT=true sur **les deux** nœuds, garder les autres flags précédents, contrôler leur configuration effective, puis :

    bash scripts/run-m07-preprod.sh on

Agents : exécuter les groupes indépendamment, même si une commande retourne non zéro. Ne pas chaîner les trois groupes avec &&. Un groupe n'efface pas les preuves antérieures. Les scénarios hors phase sont volontairement ignorés. Les tests sont sans retries, exécutés avec un worker afin de ne pas atteindre les limites de concurrence du fournisseur. Les sondes de nœuds sont explicitement autorisées, sans reverse proxy alternatif.

Le rapport JSON de chaque phase est dans /tmp/onir-m07-report-ui.json, -off.json, -on.json. Ces rapports sont privés ; ils peuvent contenir des détails d'erreur ou URL de test. Produire la synthèse sans secrets :

    node scripts/m07-report.mjs

Pour reproduire un scénario précis : ajouter --grep 'fragment du titre' après ui/off/on. Attention : certaines mutations sont volontaires (promotion, revalidation, révocation). Après réussite, refaire le scénario avec un nouveau lot de fixtures (nouveau manifest) ou corriger la préparation de ce scénario ; ne pas réutiliser un utilisateur révoqué ni supprimer une version publiée pour simuler un état initial. L'échec attendu de la promotion UI n'empêche ni les autres tests ni sa réexécution après correction : la revalidation utilise une vue indépendante.

## 4. Ce que les tests prouvent

| Phase | Scénarios | Assertion métier essentielle |
|---|---|---|
| ui | 7 | Les valeurs typées restent exactes après saisie et sauvegarde ; un 409 empêche l'écrasement ; promotion réelle + nouvelle version ; revalidation réelle via UI ; RBAC ; changement incompatible refusé sans empreinte écrasée. |
| off | 4 | Chat réel legacy + Search V2 (source et texte positifs Alice/Bob, aucune donnée de l'autre ; preuve de planification via journal usage IA), aucune carte business_view lorsque flag désactivé. |
| on | 8 | Assistant ON vrai filtre B, sources et texte, rendu conversationnel Starter/Immersive réellement installé, Host iframe eager/lazy, ouverture de média réelle, octets SHA-256, refus de rejeu et révocation inter-nœuds. |

Points importants :

- L'assertion de version incompatible utilise une publication contrôlée de snapshot calculé par les fonctions métier réelles, en transaction dans une vue neuve. Au HEAD examiné, on n'a pas identifié de route pour éditer/publier le plan d'une vue existante avec un changement de type. Le scénario garantit le refus par le runtime/revalidation HTTP ; il **ne prouve pas** un parcours produit de publication de changement incompatible via interface. Signaler cette distinction, ne pas ajouter une nouvelle fonction d'édition.
- Starter/Immersive : teste la consommation conversationnelle réelle des cartes ; pas de nouveau dashboard, pas d'ajout de consommation directe. Si une version n'existe pas réellement en préprod, marquer BLOCKED, sans écraser une version publiée.
- Les deux templates A/B, SSE, bundle/rollback, cache et RLS déjà qualifiés par kits antérieurs ne sont pas rejoués inutilement.
- Le test resource utilise une vraie image uploadée par l'API, et exige une URL signée réellement produite dans la conversation. Aucune URL signée forgée avec des secrets et aucune réponse storage simulée.
- Le test Chat V2 contrôle un événement search_v2_plan dans le journal IA du tenant de recette (et aucune nouvelle planification V2 dans le test legacy). Si le provider ne remonte pas de consommation, utiliser les traces Search V2 du serveur et le documenter ; un simple rendu de réponse n'est pas la preuve du chemin V2.
- L'état "flag OFF" et "flag ON" n'est prouvé que si les flags réellement vus par les deux processus Next concordent ET les contrôles positifs/négatifs sont passés. Le kit ne peut pas prouver un flag serveur en lisant sa propre variable locale.

## 5. Défaut probable repéré dans le code, à traiter seulement si reproduit

Dans src/components/business-views/BusinessViewDetail.tsx, BusinessViewDefaultsPromotionPanel est importé mais jamais rendu. La page src/app/(dashboard)/donnees/vues-metier/[id]/page.tsx transmet testVariables mais ne passe pas runtimeDefaults ni parameterContractVersion à BusinessViewDetail. Le test UI exige le bouton, la promotion de la valeur numérique zéro et l'affichage de la nouvelle version ; une promotion uniquement en API ne le fait pas passer. Correction minimale si confirmé : passer ces deux champs à la page/composant, typer la version et monter le panneau déjà existant. Ne créer aucune nouvelle fonctionnalité. Rejouer ensuite les tests UI concernés.

## 6. Nettoyage et fin de recette

Restaurer exactement les flags initiaux sur les deux nœuds, vérifier leur santé. Ne pas laisser les nouveaux flags globaux activés après la recette.

Après conservation des preuves non sensibles, utiliser uniquement le nettoyage borné aux deux organisations et aux trois utilisateurs précisément identifiés dans le manifest. Le script refuse les identités ou appartenances inattendues ; aucune suppression historique, aucune désactivation de contrainte. Pour le storage, charger la **configuration réelle préprod** sur la machine qui a accès à ses fichiers/objets (pas un stockage local vide). Confirmer explicitement le run et le storage :

    # M07_CLEANUP_CONFIRM = nonce affiché par seed
    export M07_STORAGE_MATCH=preprod-confirmed
    bash scripts/run-m07-preprod.sh cleanup

En cas de blocage FK ou moyen de stockage inaccessible, ne pas désactiver de contraintes ni effacer globalement ; rapporter les ressources exactes restantes et conserver le manifest privé. Une fois le nettoyage confirmé, supprimer le manifest privé et les logs sensibles selon les règles existantes.

## 7. Retour minimal exigé

1. Synthèse des 19 scénarios, preuves de flags/nœuds et résultats PASS / FAIL / BLOCKED (pas de PASS par déduction).
2. Corrections uniquement sur anomalies reproduites, fichiers et tests rejoués. Typecheck/build si code changé.
3. Verdict séparé ADR-0193 / 0194 / 0196 ; qualification SDK 0.5.0 et générateur 0.2.0, sans publication.
4. HEAD/commit/archive si changements, état restauration flags/nettoyage. Si blocage : opération précise manquante, pas « fixtures à créer » après simple inspection.

Ne pas reprendre maintenant la remise en cohérence historique PostgreSQL. C'est une dette isolée, documentée, sauf si elle empêche directement un scénario de recette.
