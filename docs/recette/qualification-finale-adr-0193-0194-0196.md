# Qualification finale locale ciblée — ADR-0193 / 0194 / 0196

Base exacte : `0b494275a3a7d8a90c5b0844de3fe38e42d4cd39`, branche `review/adr-0196`.

**Résultats consolidés (2026-12-25) :** base de qualification `3621ab03`, harnais Immersive final `7f7ae972`. Les 11 scénarios (05, 09–15, 17, 18, 18b) sont **PASS** en consolidation de plusieurs exécutions (phases complètes et rejeux ciblés), et non d’un run unique. La preuve 15 reste celle obtenue sous `3621ab03` ; le remplacement final du timeout par `data-onirtech-ready="1"` a été vérifié en syntaxe/lint ciblés mais n’a pas été rejoué. Voir le tableau détaillé et les réserves dans les ADR-0193, ADR-0194 et ADR-0196.
Ce kit réutilise M07, **ne modifie aucun code produit**, aucune migration SQL, aucune version SDK ou Starter. Il ne valide pas à lui seul un déploiement.

## Périmètre et critères

| ID historique | Preuve requise |
|---|---|
| 05 | Véritable promotion du zéro dans l'UI déjà montée : contrat +1, badge « À revalider » sans reload, clic Revalider, réponse 200, version/empreintes SQL, badge compatible et reload. |
| 09 | Vrai chat Search V2 Alice ET Bob : journal de planification de leur conversation, bonne fiche source et marqueur dans texte final, aucun marqueur de l'autre. |
| 10, 11 | Assistant OFF, Starter et Immersive, Alice/Bob : vrai appel réponse au fournisseur autorisé, aucune carte business_view ni marqueur privé. Liens distincts de ON. |
| 12, 14 | Assistant ON : Alice/Bob, paramètre categorie=B, carte de l'attachement exact, ligne B et total 200, texte final correspondant, ni A ni autre compte. |
| 13, 15 | Starter 1.14.0 / Immersive 4.48.0 : cartes réellement visibles pour Alice puis Bob, réouverture des conversations créées par 12/14 ; pas de deuxième chat IA. |
| 17 | URL signée obtenue du vrai chat, clic dans iframe d'organisation, action Host, popup même ressource, HTTP 200 et SHA256 des octets PNG. |
| 18 | Réutilise exactement cette URL ; Alice 200 et SHA256, Bob/anonyme refusés sur les deux nœuds, logout réel, ancien cookie refusé sur les deux nœuds. |
| 18b | Complément expiration naturelle (TTL de production 1 h) : même URL du chat expirée 404 ; nouveau login Alice et nouvelle projection du même message, URL fraîche 200 avec mêmes octets. Pas de changement d'horloge, de TTL, de signature ni d'expiration simulée. |

#1–4, #6–8, #16, #19 restent des acquis historiques (INDEX legacy contrôlé manuellement après correction). Ne rejouer que si régression démontrée. #10–11 sont rejoués pour contrôler le contraste OFF/ON. PostgreSQL Search V2 repository, bundle, RLS, SDK, M01–M05 ADR-0197 : ne pas refaire le cycle complet. Réserve ADR-0197 BFCache public/natif non démontré et assertion standalone du commit 0b494275 non rejouée : indépendante de ce kit, ne pas annoncer sa résolution.

Le kit vise 11 tours nominaux : 2 V2, 4 OFF, 4 ON, 1 ressource ; les appels internes (intent, plan, sélection, réponse, repair) sont supplémentaires. Un worker, retries Playwright=0, pas de relance automatique globale. Pas de données métier réelles envoyées au fournisseur.

## Préparation isolée par l'agent exécutant

- Checkout propre du commit de base, Node 22.24+ (Node 22 testé pour les kits précédents), dépendances du lockfile. Ne pas utiliser un .env partagé, ni une configuration réelle de préprod. Le runner refuse les fichiers .env, .env.local, .env.production et .env.production.local.
- Créer une instance PostgreSQL **jetable** sur loopback port 55462, base exacte `onir_qualification_finale_test`. Migrations 0001→0178 via propriétaire local. Provisionner le rôle login `onir_app` non propriétaire / NOSUPERUSER / NOBYPASSRLS, avec droits runtime déjà prévus par les migrations. Ne pas modifier le modèle RLS ni donner les droits propriétaire. Ne pas restaurer des données ou credentials de production. Vérifier les 4 tables RLS via préflight.
- Trois instances Valkey dédiées loopback (par exemple 16380/16381/16382), caches séparés et sync commun. Ports Next 3310/3311 libres. Le runner démarre/arrête ses propres deux nœuds et reconfigure le flag OFF puis ON, sans opérateur externe. Il n'efface aucun DB/Valkey/stockage. Stockage disk commun, jamais S3.
- Préparer les clés/secret applicatifs **locaux** persistants pour ce run (SESSION_SECRET, AI_PROVIDER_KEY, LINK_TOKEN_KEY ; CONFIG_MASTER_KEY seulement si nécessaire à cette installation locale). Les deux nœuds et la reprise expiry doivent partager les mêmes valeurs. Aucune clé ne doit apparaître dans les commandes journalisées, stdout, fichiers livrés ou Git.
- Créer via la voie normale un fournisseur **réel**, dédié à la recette locale, clé autorisée et budget adapté ; tester sa connectivité réelle, modèle enabled et last_test_ok=true. Choix explicite M07_PROVIDER_ID + M07_PROVIDER_MODEL, DeepSeek deepseek-flash si disponible/fiable. Ne pas simuler last_test_ok, ne pas copier un provider préprod, ne pas changer de fournisseur en silence. Si indisponible : UI indépendante quand même, groupes IA BLOCKED. L'agent déclare le fournisseur/modèle et le coût/usage agrégé s'il est disponible, pas les identifiants sensibles.
- Préparer les templates réels depuis le dépôt, sans publication : depuis la racine, `node template-kit/bin/onirtech-template.mjs validate template-kit/template`, `node template-kit/bin/onirtech-template.mjs pack template-kit/template`, idem `template-kit/template-immersive` (validate/pack ; si validate exige intégrité actualisée, pack puis validate). Installer les archives produites dans release/ via **vrai HTTP POST /api/visual-templates/import** (fichier multipart) sur un nœud local temporaire, avec importateur super-admin local et PLATFORM_DATABASE_URL limité à cette opération. Vérifier import 201 et que les versions plateforme sont Starter 1.14.0, Immersive 4.48.0. Utiliser le stockage media qui sera partagé par le runner. Stopper ce nœud, révoquer sa session et désactiver son privilège avant la recette. Pas de modification du manifest Immersive ni de simulation de carte. L'absence de template ne bloque pas la preuve HTTP assistant, mais bloque la preuve UI correspondante.
- Le runner de qualification utilise PLATFORM_DATABASE_URL et MIGRATION_DATABASE_URL = runtime DATABASE_URL (aucun owner dans les process Next). Fixture distincte, autorisée uniquement sur la base jetable. Les comptes publics sont créés en base avec mot de passe haché et cookie obtenu par vrai HTTP login ; cookie ensuite installé dans le contexte Chromium pour isoler M07 des flux de connexion ADR-0197 déjà prouvés. Sessions backoffice de fixture SQL comme dans M07, non superadmin. Cela n'est pas une nouvelle recette d'inscription/login.

## Exécution

Variables d'exemple (remplacer les chaînes de connexion par les valeurs locales via gestionnaire de secrets, ne pas commiter ni activer set -x).

```bash
export M07_LOCAL_CONFIRM=onir-final-local-only
export M07_LOCAL_WORKDIR="$(mktemp -d /tmp/onir-final-XXXXXXXX)"
chmod 700 "$M07_LOCAL_WORKDIR"
mkdir -m 700 "$M07_LOCAL_WORKDIR/media"
# Réutiliser ce MEDIA_DIR pour le nœud importateur temporaire, puis le stopper.
export MEDIA_DIR="$M07_LOCAL_WORKDIR/media" STORAGE_DRIVER=disk REPLICA_COUNT=1
# DATABASE_URL=postgres://onir_app:...@127.0.0.1:55462/onir_qualification_finale_test
# M07_LOCAL_DATABASE_URL=postgres://owner:...@127.0.0.1:55462/onir_qualification_finale_test
# SESSION_SECRET, AI_PROVIDER_KEY, LINK_TOKEN_KEY : valeurs dédiées locales
export M07_LOCAL_CACHE_1=redis://127.0.0.1:16380
export M07_LOCAL_CACHE_2=redis://127.0.0.1:16381
export VALKEY_URL=redis://127.0.0.1:16382
# Si fournisseur réel disponible et autorisé :
export M07_LOCAL_ALLOW_REAL_AI=yes
# export M07_PROVIDER_ID=... M07_PROVIDER_MODEL=deepseek-flash
# Si indisponible, laisser ces trois variables non définies.
M07_LOCAL_CONFIRM=onir-final-local-only node scripts/qualification-finale-selftest.mjs
npm run typecheck
# Lint ciblé sur fichiers modifiés (formatage du harnais uniquement, pas du produit).
# Installer Chromium Playwright si absent ; Chromium réel, pas de mocks réseau.
npx playwright install chromium
# Build local avec rôle runtime et environnement local avant import/recette.
export PLATFORM_DATABASE_URL="$DATABASE_URL" MIGRATION_DATABASE_URL="$DATABASE_URL"
export APP_URL=http://127.0.0.1:3310 PUBLIC_LINK_BASE_URL=http://127.0.0.1:3310
export ONIR_FICHE_OWNERSHIP=true
npm run build
bash scripts/run-qualification-finale-local.sh preflight
# Après import des deux templates avec le nœud temporaire arrêté :
bash scripts/run-qualification-finale-local.sh run
# Pour expiration réelle, au choix :
# A) définir M07_LOCAL_EXPIRY=wait AVANT « run » (attente restante <= 1 h).
# B) après écoulement du TTL, reprendre avec EXACTEMENT même DB, secrets, cache, workdir :
bash scripts/run-qualification-finale-local.sh expiry
# Ou M07_LOCAL_EXPIRY=wait bash ... expiry si TTL non écoulé.
bash scripts/run-qualification-finale-local.sh report
```

Le runner arrête les nœuds même si une phase échoue. Il refuse un manifeste existant en mode run. Expiry et report reprennent la même recette sans appel IA, sans nouveau setup et sans relancer les contrôles acquis. Si l'attente de 1h n'est pas réalisable, laisser #18b BLOCKED (TTL non écoulé), consigner explicitement la limite ; ne pas laisser une base inutilement si aucune reprise planifiée. Les phases UI/OFF/ON peuvent continuer malgré un groupe fixture bloqué, sous réserve d'un manifeste exploitable. Exit code non nul si une preuve manque.

## Diagnostic avant toute correction

1. Dans les logs privés node, corréler uniquement les IDs de conversation de la recette ; `ONIR_DATA_SOURCE_TRACE=1` est activé. Résumer les stages routing → models → repository → retrieval → context → final_selection (et final_selection_used si présent), statut/code/count/stratégie et première divergence. Ne pas copier la question, système, réponse brute, contenu ni jetons. L'absence d'une étape dans une branche est « non observée », pas une réussite inventée.
2. Usage IA : preuve du journal par conversation `chat_link_ai_usage` et de la hausse du journal org/provider/model `ai_usage_events` pour chat_reply (ce dernier n'a pas toujours conversation_id). Pour #09 la planification doit appartenir à la conversation réelle. Un modèle testé en connectivité n'est pas une preuve de bonne sortie structurée.
3. Distinguer FAIL produit, FAIL harness, BLOCKED fournisseur/environnement. Le rapport automatique n'infère pas cette distinction depuis un seul message d'erreur : confirmer par preuve causale (ex. invalid_response du provider, absence de creds). Une absence de données ou de carte ne prouve pas l'absence de fuite. Pas de passage en PASS sur base de logs partiels. Rejouer seulement la preuve affectée après un correctif ciblé justifié ; ne pas ajouter d'autres fonctionnalités ni affaiblir une assertion.
4. Si correction produit nécessaire : fournir cause/repro avant-après, patch minimal et tests de non-régression affectés. Sinon livrer uniquement le kit + résultats, pas un patch produit.

## Livraison et nettoyage

Rapport concis PASS/FAIL/BLOCKED par ID, versions réelles, preuve conditionnelle (statuts, compteurs, booléens, SHA256 des octets), verdict par ADR, limites : pas de S3/DNS/préprod, pas de Search V3/V4, pas de publication SDK/Starter/npm, pas de déploiement. Rapport JSON Playwright brut, logs Next, manifest fixture, turn-*.json, chat-resource.json et expiry.json **privés**, jamais transférés (cookies, secrets et URL signées possibles). Fournir uniquement synthèse expurgée. Préciser typecheck/lint/selftest exécutés ou non. Commit Git, archive du dépôt et SHA256 à joindre au retour.

Après dernière preuve (ou après décision d'abandonner expiry) supprimer uniquement la DB jetable nommée, arrêter les trois Valkey dédiés, supprimer les fichiers dédiés du seul workdir (y compris les secrets), confirmer arrêt des deux nœuds. Ne jamais utiliser cleanup M07 préprod sur ce run. Si reprise expiry planifiée, conserver temporairement la base et répertoire privés et l'indiquer, puis tout supprimer après le contrôle. Pas de commande de destruction automatique dans le kit.
