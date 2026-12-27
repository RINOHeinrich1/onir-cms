# Contrat commun de composition — UI05-B1 (ADR-0198)

## Statut et limites

Ce lot introduit un contrat exécutable **hors parcours produit** : aucun endpoint ne
l'accepte encore. Le résultat du parseur est soit invalide, soit
`requires_resolution`. Il ne peut jamais être `ready`, ne crée aucune ressource,
ne contacte aucun fournisseur IA et ne décide d'aucune autorisation. Aucun import
V1, runtime, formulaire, catalogue, compteur ou mécanisme RLS n'est remplacé.

L'IA, l'import de solutions préparées par des contributeurs et, progressivement,
la création manuelle doivent produire le même `ProjectSpec`. Ils ne feront pas
chacun leurs propres choix de provisioning.

## Frontières

| Objet | Rôle | Statut UI05-B1 |
|---|---|---|
| `ProjectBrief` | Besoin et préférences ; orientation, capacités et ressources à examiner. Aucun droit déduit. | Type TypeScript, pas de persistence ni parseur public |
| `ProjectSpec` | Graphe portable versionné, configuration déclarative uniquement. | Schéma et validation exécutables |
| `onir.project-bundle` v1 | Enveloppe JSON contenant `spec` version 1. Indépendante de `onir.chatbot-bundle` v1. | Schéma et parseur ; pas d'API/ZIP |
| `ProjectResolutionPlan` | Résolution autorisée côté serveur, snapshot et empreintes des dépendances, choix/installation, état de catalogue et révision. | Types uniquement ; aucun plan ready généré |
| `ProjectProvisioningResult` | Résultat idempotent de création, état initial inactif. | Types uniquement ; pas de provisioner |

Le schéma JSON Schema Draft 2020-12 est assemblé à partir du bundle historique
et du DSL natif, sans changement de leur définition. Une empreinte testée fixe
la version. Export autonome pour les développeurs (sans réseau ni DB) :

```sh
node --import tsx scripts/print-project-bundle-schema.ts > project-bundle-v1.schema.json
```

Entrées serveur pures dans `src/infrastructure/project-bundle/parse-project-bundle.ts` :
`parseProjectBundle(text)` et `adaptChatbotBundleV1(text)`. Le résultat contient
le document inchangé et gelé, un SHA256 canonique du Spec, des diagnostics
(`blocking` = information absente à traiter avant tout provisioning ;
`resolution_required` = vérification/choix local requis). Une résolution future
doit recalculer l'empreinte, valider le graphe contre le catalogue autorisé et
vérifier les révisions ; elle ne doit pas faire confiance à un hash fourni
par l'IA. Les diagnostics ne contiennent ni valeurs d'entrée ni noms de clés
dynamiques arbitraires.

## Couverture et politiques

| Élément | Représentation UI05-B1 | À faire avant création réelle |
|---|---|---|
| Projet, orientation, page/widget, paramètres et thème | Contrat historique commun étendu ; orientation n'est ni un type de lien ni un droit | Résoudre capacités/paramètres du manifeste et autorisations natives |
| Template | Référence éditeur/clé/version, empreinte éventuelle, asset éventuel. Le Spec ne contient jamais un statut d'installation | Projection catalogue tenant-aware, santé, droits, vérification manifeste/package, décision explicite d'installation |
| Modèles, champs, statuts, portées, versions, fiches, données prédéfinies | Définitions et références historiques ; politique owner/shared, valeurs par défaut natives, retrieval historique et réglages planificateur Search V2 | Matérialisation native, contrôle exact des versions et des valeurs par défaut, pas de conversion owner vers shared |
| Owner | Structure owner déclarable ; export de lignes owner refusé dans le nouveau contrat | Résolution des droits et règles de création ; pas de transfert de propriétaires/ACL |
| Sources unifiées | Sélection de références, politique de champ native | Résolution tenant-aware, vérification des cibles et champs exposés |
| Sources natives historiques | `project.legacySources` explicite (flags, fiches, connaissances, médias, modelSources) ou état inconnu. Ressources externes sous références typées | Aucune source réelle créée/rattachée implicitement ; choix des ressources locales, vérification des modes et restrictions |
| Comptes inscrits | `registration` explicite (approbation, 2FA, référence profil) ; conservée même pour un canal dormant ; profil standard non owner pour page registered | Exclusivité du profil, validation modèle et modes par services ADR-0197 ; pas de compte/session importé |
| Vues métier | DSL v1 natif, scope épinglé par référence modèle/version, paramètres et version de contrat, visualisation déclarative | Construire le vrai catalogue sémantique et lancer `validateBusinessViewPlan`, simulation sûre, nouveau hash et validation native de visualisation (types/résultat) |
| Attachements locaux | Surfaces page/widget/chat, enabled, sources de paramètres, valeurs par défaut, colonnes et TTL ; contrôles ADR-0194/0196 réutilisés | Résoudre, calculer empreintes et revalider dans transaction native |
| Attachements externes | Référence et empreintes exactes, cible locale obligatoire | Vérifier contrat, sémantique, politique et autorisations, jamais créer une vue vide |
| Bindings | fiche_model, disabled, unbound, business_view vers attachement déclaré ou externe | Publication/compatibilité native ; validation des paramètres runtime et du contrat |
| Confidentialité, quotas, webhooks, assets | Champs communs historiques, slots de secrets et références d'assets ; demandes d'activation préservées mais non exécutées | Autorisations, intégrité des octets, résolution des slots, protections SSRF, Webhooks/activation séparés |

Restrictions délibérées : aucun SQL, relation SQL locale, code exécutable ajouté
au contrat, UUID cible dans les champs d'identité portable, secret en tant que
valeur de slot, session, compteur consommé ou résultat privé réel. Le DSL reprend
la convention `model:<key>` de `portableBusinessViewPlan` ; les jointures ne
sont pas portables tant que le catalogue natif de relations ne le permet pas.
Les valeurs libres (contenus, paramètres et textes métier) doivent toujours
être traitées comme non fiables : un schéma ne peut reconnaître un secret
dissimulé dans un texte libre. Les tests de simulation ne transportent pas
d'identité actor/system ; le futur résolveur fournit les valeurs fictives.
Les noms de références sont opaques et ne sont **jamais** résolus comme
UUID locaux simplement parce qu'ils ressemblent à un UUID.

Le parseur contrôle la forme, la cohérence du graphe commun, des références,
des politiques de sécurité et des attachements. Il ne valide PAS la sémantique
SQL complète d'une vue sur un catalogue cible, la compatibilité effective
d'un template, l'existence des ressources ou l'autorité d'un utilisateur.
Les nouveaux champs ne sont pas déclarés opérationnels avant intégration.
L'exemple `docs/examples/project-bundle-registered-owner-view-v1.json` est
fictif : contrat valide mais **pas** un bundle importable aujourd'hui et
aucune compatibilité du template ou résultat de simulation n'y est revendiqué.

## Adaptation historique, sans perte silencieuse

- La validation V1 réelle précède toute adaptation ; la garde UI05-A1
  `registered_bundle_v1_unsupported` reste obligatoire, même canal dormant.
  Aucun accès ancien n'est élargi.
- Les exemples historiques valides sont préservés (configuration, ressources,
  records, quotas demandés, activation demandée, webhooks). Les protections
  non exprimables (registration, ownership, sources) sont `legacy_unknown`
  avec diagnostics bloquants. Les réglages retrieval des versions historiques
  sont aussi inconnus. Le V1 peut avoir omis les politiques de valeurs par défaut
  ou budgets de planification : le rapport d'export historique n'est pas une
  preuve de complétude du nouveau contrat.
- Une vue historique reste une dépendance externe avec les quatre empreintes/
  version d'origine, pas une définition inventée.
- Les anciens endpoints V1 restent inchangés, y compris les refus A1, le ZIP,
  l'idempotence et la création inactive. Aucun envoi automatique de ce nouvel
  objet aux routes historiques.
- Un nouveau Spec doit déclarer explicitement ses politiques plutôt que copier
  les états inconnus. L'absence de valeur n'est jamais un accord de désactivation
  de sécurité.

## Catalogue et usage IA

Le modèle recommandé peut être connu mais non installé, voire sans package.
Le Spec demande une identité/version ; `ProjectTemplateResolution` représente
trois dimensions séparées : connaissance (manifeste vérifié, descriptif ou
non résolu), disponibilité (installé, disponible, connu sans package,
indisponible ou non résolu) et compatibilité (compatible, incompatible ou
inconnue). Un template installé mais incompatible reste installé sans
être sélectionnable. L'IA ne renseigne ni installation effective ni droit d'installer.
Un modèle connu sans version précise reste une préférence du Brief jusqu'à
résolution. Aucun contournement des droits actuels.

L’orientation site/suivi ne désactive pas implicitement l’assistant : le contrat
conserve la configuration native de l’assistant ; les surfaces de vue et
les capacités d’affichage du template doivent être vérifiées. Aucun nouveau
bouton ou flag runtime assistant OFF n’est inventé par ce lot.

Le compteur IA existant est **inchangé**, pas d'appel IA dans ce lot. La
qualification des phases par fournisseur réel, le marquage usage estimé/
inconnu et la réconciliation idempotente restent des portes de qualification
avant raccordement de la création IA. Pas de second compteur ni coût estimé
présenté comme mesuré.

## Après ce lot

Le contrat est le préalable commun ; le catalogue et ses autorisations, la
résolution des ressources/sources, le raccordement des vues, des comptes et
des modèles owner, puis le provisioner unique et le moteur IA doivent être
implémentés/qualifiés par lots. La création manuelle et les imports actuels
restent utilisables entre ces étapes. Pas de publication, déploiement ou
rejeu M01–M05 dans ce lot.
