# ADR-0198 — Composition, création et portabilité des projets assistées par IA

- Statut : **Proposé — conception à valider, aucune implémentation revendiquée**.
- Base auditée : `bcf390bc93374b5e3b78521c6cc9490fab7adb6f` (UI01–UI04).
- Complète ADR-0175, 0193, 0194, 0196, 0197, 0048 et 0065. Les contrats et protections existants restent applicables.

## 1. Décision métier

Un projet est un ensemble de ressources configurées sur le socle ONIR-CMS : interfaces, données, traitements métier, accès et capacités IA. Assistant IA, site dynamique et suivi d'activité sont des orientations de création, non trois types techniques ni trois moteurs. Les missions conversationnelles historiques inform/collect/hybrid restent des propriétés de l'assistant, non du projet entier. Les ressources natives (lien/configuration, modèles, vues, templates, bindings) restent la source de vérité. Aucun renommage global, migration de masse ni duplication des données. Une orientation n'accorde aucun droit.

Créer un projet ne signifie pas générer du code arbitraire : le moteur compose des capacités effectivement disponibles. L'absence de conversation visible ne prouve pas la désactivation de l'API chat ; le lot A doit qualifier cette distinction avant de proposer un mode sans assistant. Pas de génération automatique de JS/SQL hors moteurs natifs, ni jeu/vidéo, ni connecteur MCP à ce stade.

## 2. Catalogue et disponibilité : trois dimensions indépendantes

Le catalogue organisation existant expose installed, available, owned via getOrganizationVisualTemplateCatalog et listAvailableForOrganization. Il faut le réutiliser, pas stocker une deuxième vérité d'installation.

1. **Connaissance** : fiche de catalogue autorisée (identité éditeur, clé, version précise, manifeste vérifié ou métadonnées non qualifiées, usages, surfaces, capacités, modes d'identification, aperçu facultatif, provenance). Une fiche de catalogue non importée est descriptive ; sa compatibilité n'est pas certifiée. Les métadonnées de recommandation sont séparées des autorisations runtime et des capacités du manifeste. Elles sont administrables/versionnées ; une extension facultative du manifeste pourra être proposée aux contributeurs sans invalider les packages existants. Aucun catalogue généré librement par le LLM.
2. **Disponibilité organisation** : installé/assigné à l'organisation, disponible sur la plateforme mais non installé dans cette organisation, connu mais nécessitant import/activation plateforme, ou indisponible (désactivé, droit insuffisant, version absente). Une ressource privée d'un autre tenant n'est jamais visible, même sous forme de métadonnée.
3. **Compatibilité effective** : version, état de santé (unknown n'est pas une preuve de fonctionnement), host protocol, surfaces, identification, capacités, paramètres et contrats exacts. Revalider avant création. Un template désactivé/incompatible ne devient pas utilisable grâce à un score IA.

Exemples d'états UI :
- Installé : sélectionnable si compatible ; version exacte épinglée.
- Disponible — à installer : recommandable ; installation explicite via le cas d'usage natif, `visualtemplates:install`, audit et organisation active ; aucune installation implicite au nom de l'IA.
- Connu — package à fournir : recommandable si provenance et visibilité autorisées, statut indicatif ; import natif ou intervention plateforme nécessaire. Aucun package inventé, aucun téléchargement/exécution automatique de code ni réseau externe déclenché par la proposition.
- Indisponible : diagnostic si l'acteur est autorisé à connaître la ressource ; jamais sélectionnable.

Le serveur construit puis filtre le catalogue, l'IA classe un ensemble compact de références validées, le serveur vérifie le résultat. Ne pas limiter la recommandation aux seuls installés. Présenter le meilleur adéquat même à installer et une alternative installée si réellement compatible. Si aucun modèle compatible n'est disponible, conserver le brouillon et expliquer le prérequis sans prétendre que Starter remplit le besoin. Une sélection non installée reste une dépendance non résolue, pas un lien actif. Les permissions d'installation et d'import ne sont jamais confondues avec links:create.

La résolution portable utilise publisherId/key/version/empreinte de manifeste, plus provenance et hash du package si joint ; un UUID local n'est utilisable qu'après résolution dans l'organisation. Ne pas substituer silencieusement une version récente ou un package homonyme. Installation concurrente, retrait, identité ou santé modifiée invalident le plan de résolution. Les anciens templates sans usage déclaré restent utilisables manuellement, non certifiés pour un usage spécifique. Les contenus/templates/docs externes sont des données non fiables, jamais des instructions système.

## 3. Un contrat de composition commun

Séparer quatre objets, dont les noms sont proposés (le schéma exécutable sera stabilisé après inventaire) :

- `ProjectBrief` : besoin, audience, orientation, capacités souhaitées, ressources que l'utilisateur possède et choix exprimés. État de brouillon versionné.
- `ProjectSpec` : graphe de configuration portable et déclaratif (références locales stables, dépendances et politiques demandées). C'est le contrat sémantique commun de l'IA, de l'import et progressivement de la création manuelle.
- `ProjectResolutionPlan` : résolution propre à l'organisation et à l'acteur, versions effectives, réemploi/création, installations explicites, assets, diagnostics/blocages, aperçu des droits/accès, hash canonique du Spec, empreintes de validation, révisions. Les UUID cibles et décisions locales restent hors document portable.
- `ProjectProvisioningResult` : résultat par référence, diagnostics, état durable, identifiants autorisés et révision de plan. Aucun secret ni résultat privé d'une autre organisation.

Le ProjectSpec porte : métadonnées/orientation, instance projet, présentation (page/widget, templates et paramètres), modèles/versionnements/portées/propriété, données prédéfinies facultatives, sources conversationnelles et configuration de l'assistant, vues métier déclaratives/versions/contrats, attachements consommateurs et bindings, accès et profil, paramètres runtime, confidentialité, quotas de configuration, assets, webhooks désactivés à reconfigurer. Le schéma exact est construit à partir des types natifs et des validateurs : ne pas accepter un champ que l'exécuteur ignore. Les identités d'acteurs, sessions, secrets, compteurs consommés et jetons d'accès ne font pas partie de ce contrat.

Une vue peut arriver dans le brief sous forme de question. Le moteur IA natif prépare un DSL et le simulateur/compilateur existant qualifie son calcul ; le Spec prêt à créer doit porter une définition validable/versionnée ou une dépendance explicite vers une vue à résoudre. La validation/import d'un Spec déjà complet et la création déterministe n'appellent pas un LLM. Une étape de génération manquante est identifiée et déclenchée séparément et facturée.

### Format durable, compatibilité

Proposition : ajouter une enveloppe versionnée `onir.project-bundle` v1 autour du ProjectSpec et des assets portables, avec adaptateur explicite depuis `onir.chatbot-bundle` v1 vers le même graphe/interpréteur. Ne pas créer un deuxième moteur d'import, ni changer rétroactivement la signification du schéma historique. Les endpoints, JSON, ZIP et skill existants restent compatibles. Les exports v1 ne doivent jamais être présentés comme complets pour des fonctionnalités qu'ils ne savent pas représenter ; soit projection explicitement partielle autorisée et sûre, soit blocage explicite. Aucune réduction silencieuse d'une politique d'accès. Le contrat portable ne transporte pas les UUID locaux, le coût consommé, les sorties IA historiques ou les secrets. Un bundle tiers est non fiable ; schéma strict, limites, vérification des assets et autorisations natives avant tout effet.

Le lot A produit un schéma de conception et fixtures, pas une API fictive publiée. Dans le lot suivant, conserver les services natifs existants en adaptant progressivement leur composition ; le parcours manuel UI04 ne doit pas être réécrit d'un coup. Une solution préconçue est un Spec/bundle réutilisable, distinct d'un template visuel.

### 3.1. UI05-B1 — première implémentation du contrat commun

Après l’audit UI05-A et le refus fail-closed UI05-A1 (base `135c13f6`), le
contrat est anticipé avant la qualification du catalogue et du moteur IA.
Le schéma versionné exécutable, son parseur et l’adaptateur V1 sont introduits
hors parcours ; aucune route ne sait provisionner ce nouveau format.
Le parseur retourne uniquement invalide ou `requires_resolution`, avec
diagnostics explicites. Le V1 registered demeure refusé ; les politiques
perdues par le format historique restent inconnues et bloquantes, jamais
recréées par défaut. Les états d’installation appartiennent au résolveur
autorisé, et la consommation IA demeure inchangée.

Voir [Contrat commun v1](../project-bundle-contract-v1.md) pour le schéma,
les exemples, la couverture et les limites. Ce sous-lot ne clôture ni
le catalogue UI05-B ni le résolveur/planificateur UI05-C ni les livrables
de provisioning/portabilité UI05-D/E.

## 4. Inventaire de couverture du bundle historique (audit statique)

Le contrat exécutable est `src/domain/chatbot-bundle/schema-v1.json` ; l'ADR-0175 décrit l'intention initiale et ne suffit pas comme preuve d'implémentation.

| Domaine | Couverture v1 constatée | Exigence du nouveau contrat |
|---|---|---|
| Configuration conversationnelle, page/widget, modes d'identification | Champs présents et matérialisés | Préserver ; orientation et capacités effectives en plus |
| Templates, versions, paramètres, thème, assets/packages | Références et assets présents ; résolution/import natifs | Préserver ; catalogue non installé et choix explicite |
| Modèles de fiches, versions, composition, scope/defaultScope, retrieval/Search V2 | Schéma les représente ; vérifier exhaustivement versions et valeurs des champs par round-trip | Préserver sans perte ; pas de création automatique des index/données fictives hors services existants |
| Fiches prédéfinies et sources | Sélection et références opaques ; export de fiches personnelles, conversationnelles ou archivées refusé par export-record-data | Garder données d'exploitation hors portabilité ; exemples synthétiques explicites |
| Confidentialité, quotas de configuration, préférence IA, webhooks | Représentés ; slots de secrets et résolution, activation webhook non automatique | Préserver les garde-fous et choix de réemploi ; jamais secrets/consommation transférés |
| Bindings fiche_model | Mapping/conditions/limites ; masque des défauts cible | Préserver et revalider contre manifeste exact |
| Bindings business_view | Référence d'attachement + version/hash de contrat, sémantique et politique ; businessViewTargets requis et vérifié | Portabilité autonome des définitions/versions, paramètres runtime, attachements template ET assistant, et surfaces/exposition ; recompiler, revalider, recréer les empreintes natives |
| Modèles owner (ADR-0196) | Non représentés : export-configuration-graph refuse explicitement ownershipPolicy=owner | Porter la politique de structure sans transférer propriétaires ni données privées ; refus si non supporté, aucune conversion owner→shared |
| Mode registered et ADR-0197 | identificationMode=registered présent ; registrationRequiresApproval, registrationTwoFactorRequired et profileModelId absents du schéma/export/write | Porter approbation, 2FA projet, référence de modèle de profil, revalider et conserver la politique AVANT activation. Ne pas transférer comptes, préférence personnelle 2FA, sessions, mots de passe, codes, historique, profil individuel |
| Autres fonctionnalités depuis ADR récentes | Couverture non exhaustivement certifiée (ex. valeurs par défaut/auto-génération de champs, droits et réglages spécifiques) | Inventaire champ par champ depuis les types/fixtures et matrice portable/à résoudre/hors contrat/bloqué ; ne pas revendiquer 100 % avant les preuves |

Alerte à qualifier avant ouverture du nouveau flux : le schéma admet registered, mais l'export et la matérialisation ne portent pas les réglages de sécurité/profil et la DB possède des défauts false/null. Il y a donc un risque de perte de politique sur un round-trip ; ceci est un constat statique et non un exploit ou un FAIL E2E déjà reproduit. Reproduire sur base jetable un original registered avec approbation + 2FA + profil, vérifier la cible, et si perte confirmée, ajouter un correctif ciblé (refus sûr du v1 non représentable ou projection contrôlée explicite, sans affaiblir la sécurité). Ne pas autoriser silencieusement un import moins protecteur. Même obligation pour dépendances views/owner. Pas de transfert des secrets ou de données d'exploitation sous prétexte d'exhaustivité.

### UI05-A1 — garde transitoire V1
Le round-trip de UI05-A a confirmé la perte silencieuse d'approbation, de 2FA obligatoire et de profil. Le garde temporaire refuse les exports V1 (JSON et archive) contenant un mode `registered` sur un canal actif ou désactivé, un mode historique `registered` ou une politique de compte/profil non représentable. Il refuse aussi les documents V1 entrants contenant un canal `registered` après validation syntaxique, avant résolution des dépendances ; le commit recalcule ce plan et le writer réapplique le refus. Diagnostic public fixe : `registered_bundle_v1_unsupported`. Le schéma historique reste inchangé (un document valide selon le schéma peut être interdit opérationnellement). Aucun changement de compte, session, politique, projet existant, activation ou format portable ; le rejeu strict d'un résultat déjà commité reste une lecture idempotente et ne crée aucun projet. Les projets déjà importés avant le garde nécessitent une revue administrative séparée, sans correction automatique ni diminution de sécurité. Retirer le garde uniquement lorsque le nouveau contrat portable préserve et vérifie ces politiques avant activation. La création manuelle et les comptes inscrits à l'exécution ne sont pas désactivés.

## 5. Architecture d'exécution

Brief → inventaire autorisé → sélection/recommandation → Spec → résolution/validation → validation explicite de l'utilisateur → provisionnement déterministe → contrôle final → publication éventuelle séparée.

Utiliser preview-import, inspect-*, materialize-chatbot, provisioning-writer et import-commit-transaction comme fondations. Le moteur existant dispose d'un préflight, transaction PostgreSQL SERIALIZABLE, hash de plan, résultats idempotents. Extraire des services communs au besoin, sans réutilisation aveugle ni appels HTTP internes en chaîne. Le moteur IA actuel crée le lien puis certaines données séparément : le nouveau flux complexe ne doit pas laisser public un projet incomplet.

- Ordre de dépendances topologique, détection cycles/ref manquante, capacités et versions validées, imports actifs et droits recontrôlés au commit.
- Distinguer structure réutilisée et créée ; ne pas modifier une ressource existante sur collision. Une décision explicite est nécessaire pour un réemploi ayant des conséquences de portée/visibilité.
- Écritures DB atomiques quand partage de transaction possible. Assets, installation préalable et appels fournisseur ne sont pas supposés transactionnels avec PostgreSQL : staging/compensation ou état de reprise explicite, nettoyage limité aux ressources propres et sans usage. Réutiliser une installation préexistante sans la supprimer en rollback.
- Brouillon/plan persistant, clé idempotente et empreinte du plan liées à organisation + acteur + session. Rejeu, deux onglets, concurrence et perte de réponse ne créent pas de doublon. Une modification du Spec invalide l'approbation précédente.
- Droits natifs cumulatifs, RLS, périmètre tenant et ownership, politique de session, paramètres réservés actor/system exclusivement serveur. Un binding doit être explicitement compatible/validé ; aucun accès par défaut élargi. Les secrets et URLs signées ne vont ni dans le prompt ni dans un bundle.
- Prévisualiser et vérifier les canaux. Pas de publication automatique ni d'activation d'un projet incomplet ; toute activation explicite après validation de la sécurité. L'installation préalable est autorisée/auditée séparément et visible dans le résultat de reprise.

## 6. Consommation IA : continuité impérative

Le contrôle actuel est organisationnel : manage-chatbot-builder, generate-chatbot-ai-draft et generate-chatbot-template-params passent par pgAiClientFactory, forTarget(..., "assistant"), puis instrumentClient. Le recorder vérifie les quotas avant l'appel, et recordUsage écrit ai_usage_events et incrémente les budgets/allocations modèle et cluster applicables transactionnellement. Les vues métier utilisent déjà le client instrumenté et usageOperation. callStructuredAi réessaie avec budgets de sortie 4k/8k/12k : les tentatives consommées ne deviennent pas gratuites en cas de JSON invalide.

Règles :
1. Chaque appel effectif du nouveau moteur, cadrage, ranking IA, planification, génération de contenu, personnalisation et création/correction de vues passe par le chemin instrumenté. Pas de client HTTP direct, pas de second débit en parallèle du recorder. Conserver la résolution fournisseur/modèle/cluster selon les usages existants, RBAC et quotas. La catégorie de routage `assistant` peut être conservée au départ ; usageOperation identifie la phase (proposition : project_creation.brief, .plan, .template_params, etc.) ; les vues métier gardent leurs opérations existantes.
2. Imputer au budget organisation avant même que le projet ait un ID. Distinguer consommation de conception et quota d'utilisation futur du lien ; pas de refacturation rétroactive en attachant un link_id. Corrélation serveur session/phase/tentative (extension de métadonnées à concevoir si nécessaire, sans créer un registre comptable concurrent).
3. Les totaux fournisseur font foi quand reçus (prompt, completion, total incluant raisonnement selon le fournisseur). Ne pas ajouter le raisonnement une deuxième fois. Préserver l'estimation existante si usage absent et distinguer estimé/mesuré lorsque possible. En cas de timeout/annulation sans usage retourné, le coût est inconnu, pas démontré nul ; preuve/diagnostic et réconciliation si disponible. Aucun secret ou texte privé dans la télémétrie.
4. Limite par session, par phase et nombre de tentatives, budget restant contrôlé avant chaque appel applicatif et borne de sortie ; pas de nouvelle boucle illimitée, reprise explicite si limite atteinte, garder le brouillon. Ne pas modifier les quotas organisation historiques (contrôle souple avant appel ; dépassement concurrent possible) ni les confondre avec une garantie stricte de plafond. Évaluer le cas des retries transport et d'une réservation stricte séparément ; le moteur ne contourne jamais le quota.
5. Validation structurale, tri déterministe, installation, import d'un Spec valide, reprise et confirmation sans regénération ne coûtent pas de tokens IA. Cache de résultats validés au sein de la session avec empreinte d'entrée/version/de droits, jamais partagé entre tenants. Un cache hit sans appel ne débite rien. Si une modification n'affecte que la présentation, ne pas regénérer modèles/vues.
6. Vérifier l'absence de double débit lors de retries d'enregistrement et de replay métier. Le recorder actuel loggue un échec de persistance puis continue ; c'est une faiblesse préexistante à qualifier. Le nouveau flux doit distinguer décompte enregistré et incertain, rendre l'incertitude visible au contrôle administratif et définir réconciliation idempotente avant qualification ; ne pas ignorer un appel possiblement facturé. Une opération réellement réémise au fournisseur est une nouvelle consommation. L'échec ou l'abandon de création n'annule pas les tokens déjà consommés. Aucun coût monétaire inventé. Les dépenses d'un agent externe hors ONIR-CMS ne sont pas imputées au CMS par le seul import de son bundle.

## 7. UX

Un besoin en langage naturel ; uniquement les questions qui modifient un choix métier ou sécurité. Montrer quelques modèles compatibles avec badges Installé / À installer / Package nécessaire. Confirmation explicite d'une installation ou résolution par un acteur autorisé. Une alternative installée si disponible. Résumé clair des données à utiliser/créer, accès, fonctionnalités, prérequis et consommation IA observée/estimation si disponible, sans exposer les noms de types internes. Configuration avancée repliée. Éviter tutoriels longs et design surchargé.

## 8. Lots, dépendances et preuves

| Lot | Livrable et gate |
|---|---|
| UI05-A (conception) | ADR + inventaire champ par champ et catalogue; exemples de Spec/plan, matrice de couverture/diagnostics, inventaire des fonctions/permissions. Reproduction ciblée du risque registered et owner/view sur v1 ; compteur baseline par phase et retries. Autorisation distincte avant correctif applicatif ou extension de schéma. |
| UI05-B1 (socle contractuel anticipé) | Schéma strict, adaptateur V1, fixtures et tests purs ; statut requires_resolution uniquement. Aucun provisioner ni API. |
| UI05-B (catalogue) | Projection installés/disponibles/connus et compatibilité, métadonnées, version + hashes, sélection identique manuelle/IA. E2E installé, non installé autorisé/refusé, connu sans package, version désactivée, template privé d'un autre tenant invisible. |
| UI05-C (contrat et plan) | Schéma strict versionné et adaptateur V1, fixtures valides/invalides, résolveur et planificateur avec usage instrumenté ; tests compatibilité, injection, faux ID, quota/retry et annulation, pas d'écriture pendant génération. |
| UI05-D (provisionnement) | Réutilisation import natif ; transactions/staging, idempotence, perte de réponse, rollback, droits et activation séparée. Qualification avant/après sur échec injecté, deux nœuds, ressources partagées intactes. |
| UI05-E (expressivité et portabilité) | Vues métier et attachements, ownership structure, approbation/2FA/profil, bindings paramétrés, export/import aller-retour entre tenants, refus des pertes de sécurité ; paramètres réservés, historiques et comptes exclus. |
| UI05-F (UX) | Cadrage bref, recommandation/installation, plan et validation, reprise, aperçu ; capture 1440/390 clair/sombre ; UI01–04 préservées. |
| UI05-G (solutions) | Bundles réutilisables, documentation/skills, exemples pour agents externes, compatibilité v1 et diagnostics des dépendances manquantes. Pas de MCP, pas de publication npm sans autorisation. |
| UI05-H (qualification) | Trois orientations réelles, templates Starter, Immersive, template site dynamique et dashboard réels à préparer ; deux tenants et Alice/Bob, mode inscrit/interne/public, données et runtime réellement éprouvés, suivi du quota/compteur multi-phases, round-trip et échecs. |

Critères transversaux : pas de PASS par déduction ; preuve du nombre d'appels, événements et delta budgets/allocations (exemple n appels instrumentés, n usages connus, somme exacte), absence de doubles enregistrements, modèle/cluster exacts ; quota saturé avant appel → zéro appel ; reprise sans appel → zéro delta. Fournisseur réel autorisé pour une preuve finale, mocks uniquement pour branches d'erreur déterministes. Réserve BFCache public/natif ADR-0197 et S3/DNS/préprod non clôturées par ces travaux.

## 9. Non-objectifs et décisions ouvertes

Pas de refactoring global du domaine chatbot, nouveau runtime arbitraire, génération de code template, publication, déploiement ou changement de droits. Avant lot B : valider gouvernance du catalogue connu hors plateforme, schéma/compatibilité du ProjectSpec et stratégie de persistance des brouillons. Avant lot C : fixer plafond de session/phase (configurable, distinct du budget organisation), stratégie de corrélation et réconciliation sans second débit et format du diagnostic d'usage incertain. Les chiffres de budgets et choix commerciaux ne sont pas fixés par cette ADR. Avant lot E : établir matrice exhaustive et décider le mode d'adaptation des vues/ownership/registered sans perte. Aucun contrat proposé n'est déclaré implémenté ou qualifié.

### UI05-B2 — référentiel de recommandation et précontrôle

Décision : garder le format manifeste v1, ajouter le bloc facultatif
`recommendation` (généraliste multi-usages par défaut de conception, spécialisation
explicite possible ; absence de métadonnées jamais assimilée à une certification).
Les libellés ne sont ni capacités, ni restrictions métier ni droits. La migration
0179 fournit un registre public plateforme append-only pour les versions connues
sans package. Les imports/assignations existants restent les sources de vérité
locales. Les entrées séparément décrivent connaissance/disponibilité/compatibilité
et permissions. Conformément à l’ADR-0103, une version non testée
(`unknown`) reste sélectionnable si les contrôles du projet passent. Ce
statut ne certifie aucun rendu. Les critères restent obligatoires, les
versions désactivées ou en erreur et les manifestes invalides restent exclus.
La reprise d’un cadrage confirmé recalcule les options sans appel IA, sans
modifier la révision. Aucun statut de santé n’est réécrit. Le précontrôle n'est pas le résolveur final et ne consomme aucun token.
Voir [contrat et API](../project-template-catalog.md). Aucun changement du moteur
IA, de la sécurité bundle V1, des parcours manuels ou des compteurs.

### UI05-C1 — Aperçu déterministe des dépendances (avant plan exécutable)

Implémentation limitée à une pré-résolution en lecture seule, commune au futur
import de projet et au futur moteur IA. Entrée HTTP authentifiée :
`POST /api/project-bundles/resolve`, JSON `onir.project-bundle` v1 (pas le bundle
chatbot historique ; l'adaptateur B1 reste distinct), 5 Mio maximum.
L'organisation et l'acteur proviennent exclusivement de la session. Droits
natifs de création/lecture et lecture des ressources requis ; l'installation
reste une permission indépendante. Aucun endpoint d'installation, d'appel IA
ou de provisioning n'est appelé par ce flux.

- Catalogue : identité exacte éditeur/clé/version, empreinte facultative
  pour lever une ambiguïté de package réel. Jamais de remplacement silencieux
  par une autre version. Un descripteur connu sans package reste une dépendance
  non résolue ; indisponibilité, santé et compatibilité sont indépendantes.
  Les capacités descriptives (généraliste ou spécialisé) ne sont pas des
  restrictions métier : seuls les contrats techniques vérifiés servent à
  ce préflight. Paramètres déclarés, surfaces, modes d'identification,
  position du widget et existence/provider du binding sont contrôlés contre
  le manifeste exact, y compris pour les canaux dormants. Une compatibilité
  positive est limitée à ce périmètre ; elle ne valide ni les octets du package
  ni la publication effective des données.
- Modèles : validation native de la définition, lecture par clé dans le
  tenant, comparaison structure/politique/retrieval et versions historiques.
  Un doublon structurel n'est pas une autorisation de réutilisation de données.
  Une collision exige une décision ; aucun changement de portée, aucune
  conversion owner/shared, aucun rapprochement par numéro de version étranger.
  Un historique sans retrieval vérifiable demeure à résoudre.
- Inventaire dans la même transaction PostgreSQL REPEATABLE READ READ ONLY,
  contexte tenant transactionnel, sans cache modèle. Les valeurs locales de
  rattachement ne sont pas remises au client. Les assets ne sont pas récupérés
  ni téléchargés ; une référence à un asset n'est pas la preuve de ses octets.
- Sortie `ProjectResolutionPreview` stateless (revision 1, jamais une révision
  persistante), `stage=dependency_preview`, `readyToProvision=false`, statut
  `blocked` ou `choices_required`. `previewHash` est une empreinte déterministe
  des observations liées à l'acteur et au tenant, pas un MAC, une preuve de
  consentement, un reçu de commit ni un `planHash`. Un futur commit devra
  relire les faits et produire son propre reçu périssable. Réponse no-store.
- Résolution des sources, privacy, secrets, ressources, validation du plan
  DSL/attachements/paramètres réservés, schéma registered/profil, validation
  native complète de configuration et de routing IA, puis provisioning sont
  encore à réaliser. Diagnostics explicites ; C1 ne produit **jamais**
  de plan prêt. A1 (refus registered bundle historique) reste en vigueur.

Le garde de l'assignation initiale des templates plateforme refuse désormais
une connexion dont les lectures organisations sont filtrées par RLS (y compris
fallback de configuration au rôle runtime) ; l'import utilise sa compensation
existante. Aucun changement de privilège ou de politique RLS.

Ce lot sans IA n'implémente ni budget par phase/session, ni corrélation de
consommation : les décisions de comptage de §9 restent à arrêter avant le
planificateur IA. Le prochain lot de résolution native ne doit pas déclarer
un projet prêt tant que ces dépendances fonctionnelles et politiques n'ont
pas été validées. Pas de changement du parcours existant, de publication npm,
ni de qualification préproduction dans C1.

### UI05-C2-A — Configuration native, accès et confidentialité (préflight)

C2 est subdivisé : A configuration et accès ; B propriété, modèles et sources ;
C vues métier, attachements et bindings ; D webhooks, secrets, assets, routing
et consolidation. C2-A étend le même aperçu C1 sans créer de projet, installer
de package, appeler un fournisseur IA ou introduire de nouvelle migration.

- Réutilisation des validateurs natifs de libellé, expiration (date future),
  quotas et combinaisons de canaux. Une normalisation qui modifierait
  l'intention portable reste à confirmer ; elle n'est pas appliquée au Spec.
  Contrôle de l'identification même sur canal dormant, interdiction du widget
  sans manifeste compatible, du widget avec assistant interne actif selon
  la règle native, et de la confidentialité sur widget. Les références
  locales connues dans le thème sont refusées. La publication/activation
  et la matérialisation complète des paramètres restent à confirmer.
- Le mode registered conserve explicitement approbation, 2FA et référence
  de modèle de profil, même si le canal est dormant. Une politique historique
  inconnue ne devient jamais false. Le profil nécessite une propriété shared
  et respecte l'exclusivité ADR-0140 : une structure identique déjà affectée
  à un autre projet n'est pas réutilisable telle quelle, même si celui-ci
  est inactif. Proposition de création, réutilisation à confirmer, collision
  et occupation sont distinctes. Aucun transfert, conversion owner/shared,
  ajout d'ACL ou duplication de données/comptes n'est effectué.
- Pour cette exclusivité, le lecteur dédié exécute seulement SELECT EXISTS
  sur chat_links avec organization_id et profile_model_id, dans le snapshot
  tenant. Ne pas utiliser la liste native des projets dont la lecture peut
  réinitialiser une période de quota expirée. Aucun identifiant local de
  projet/modèle, compte, session ou contenu de fiche n'est remis au client.
- Confidentialité : validation native et contrainte d'URL portable héritée
  du bundle V1 (aucune récupération réseau). Une référence null reste null,
  sans sélection d'une politique locale par défaut. Une politique active
  identique est candidate à réutilisation explicite ; l'absence est candidate
  à création selon les droits ; un conflit de contenu/état bloque et ne
  modifie pas la politique locale. Un lien relatif exige une décision
  explicite ; aucune politique inactive ne peut être rattachée. Lecture
  limitée au tenant et soumise à confidentialites:read.
- La règle native d'exposition des statuts des fiches de recherche est
  contrôlée pour les sources legacy explicitement déclarées ; la sélection
  et les ACL des sources sont à traiter en B. La validation des modèles et
  manifests C1 reste en place.

La sortie ajoute access (nativeFields, channelPolicy, registration, profile,
privacy) ; checked ne signifie pas que les assets, le package, les droits
sur les données ou le provisioning sont validés. Les observations locales
sont incluses dans previewHash sans exposer leurs valeurs privées. Le
snapshot et son empreinte ne réservent ni le profil ni une politique :
une future confirmation devra recontrôler concurrence et droits. Toujours
stage=dependency_preview, readyToProvision=false, jamais planHash.
Les lots B/C/D, le compteur IA et la qualification finale restent ouverts.

### UI05-C2-B — Modèles, propriété, sources et sélections (préflight)

Ce lot prolonge C2-A et le snapshot C1 sur la même route authentifiée.
Il ne matérialise aucun ID local de fiche/donnée et n'exécute aucune recherche.

- Le modèle portable distingue propriété (shared/owner/legacy_unknown),
  portée et portée par défaut. Les modes incompatibles avec leurs liens
  sont bloqués. restricted sans self ne devient jamais global. Une
  création reste candidate et son éventuelle exposition globale exige
  confirmation. Même si la structure d'un modèle local est identique,
  réutiliser sa portée globale exige un examen d'exposition ; une portée
  restreinte nécessite une résolution explicite du nouveau self et des ACL.
  Aucune modification des ACL existantes, aucune duplication de comptes
  ou de données. Le futur provisioner doit recontrôler les droits et
  décider explicitement de la portée de chaque ressource.
- Le modèle owner est racine (règle native et SQL ADR-0196) ; aucun
  sous-modèle individuel dans une définition courante/historique ou un
  snapshot. Le champ système owner_id ne devient pas un champ collecté.
  Les collectes individuelles et les sources owner activées exigent une
  page registered (sans widget actif) ; le futur runtime doit toujours
  vérifier l'identité de l'acteur de l'application. Aucun mapping statique
  de fiches owner, aucun export/recréation de ces lignes privées. Le mode
  all d'une source owner ne signifie jamais toutes les fiches du tenant.
- Retrieval : précontrôle avec le parseur natif, les types de champs
  autorisés par la persistance et, pour V2/V3/V4, ceux du lecteur runtime.
  Aucun remplacement silencieux d'un mode avancé ; les valeurs
  normalisées et les index implicites exigent une revue. Une définition
  d'index legacy vide peut utiliser l'index natif généré : l'aperçu le
  signale au lieu de prétendre conserver un index vide. L'historique
  sans retrieval indépendant vérifiable demeure non résolu, même si
  sa structure est identique et son numéro correspond. La composition
  de snapshots et leur référence source doivent rester cohérentes.
- Le chat actuel utilise exclusivement les sources unifiées
  config.informationSources.dataSources. C2-B décrit pour chaque source
  son activation, mode all/selected, références portables et les champs
  autorisés pour contexte/restitution d'après la politique native
  (un enfant n'a jamais plus de droits que son parent). Une sélection
  vide ou un index sans champs autorisés reste vide. Ces chemins ne
  constituent pas une autorisation d'accès ou de publication effective.
  Les collisions de modèle nécessitent un choix ; pas de substitution
  implicite par clé ni de publication de données. Les sélections de
  fiches livrées archivées, non visibles ou non portables sont bloquées.
- Les sources Search V2/V3/V4 actives avec une sélection exploitable
  nécessitent une surface publique et le pilote activé pour l'organisation
  par le serveur (mêmes flags que le chat, jamais une valeur du bundle).
  Le lecteur avancé natif est single-claim par tour : plusieurs sources
  avancées exploitables exigent une décision de composition avant
  qualification. Ce contrôle n'est pas une preuve de fonctionnement
  du fournisseur, de la pertinence des résultats, du standalone,
  ni de l'exécution effective du runtime.
- Une fiche livrée est candidate à création explicitement confirmée
  (droit links:import_data, politique et version, choix exposition et
  archive). Une référence de fiche externe ne porte qu'une référence
  opaque et un modèle ; elle exige un mapping local et une réutilisation
  de modèle autorisée. Même une référence de forme UUID n'est jamais
  utilisée comme identifiant de base. Aucune lecture des fiches, données,
  comptes ou contenu privé. Pas d'heuristique par email/nom/clé de fiche.
  Les futures décisions de mapping doivent être séparées du bundle,
  validées en snapshot tenant et recontrôlées au provisioning.
- Les anciens flags, fiches, connaissances, médias et modelSources
  restent distincts : validation de forme native, références/types et
  portées, revues de statuts fixes (aucune conversion vers les sources
  unifiées), pas de fallback. Une sourceResource de type connaissance
  ou media est un emplacement à résoudre explicitement ; le contrat ne
  contient aucun identifiant local de cible. Legacy inconnu reste
  bloquant ; il ne se transforme pas en une sélection all ou activée.

La réponse conserve les décisions C1 et l'accès C2-A, ajoute policy aux
modèles et sources (intentions de sélection, états et dépendances de données).
Les observations ACL existantes participent à previewHash sans exposer
leurs identifiants. Une référence opaque déjà présente dans le Spec peut
être rendue au demandeur telle quelle, jamais résolue comme un ID.
Toujours readyToProvision=false et aucun planHash. Les compteurs, données,
sources et droits sont inchangés. Les choix explicites de mapping,
matérialisation, vues/attachements/bindings (C2-C), secrets/assets/routing
(C2-D), plan autorisant, provisioning et moteur IA restent à traiter.
Aucune migration, publication ou modification des parcours existants ;
le seul partage avec la persistance native de retrieval est l'extraction
du contrôle déjà existant des types de champs, sans changer son comportement.

### UI05-C2-C — Vues métier, attachements et bindings (préflight)

Même aperçu non autorisant, mêmes ressources natives. Le résolveur n'exécute
aucun calcul, ne requête ni les fiches ni les vues/attachements d'un autre
projet et ne publie rien. viewGraph expose des états, les colonnes/types
issus du compilateur et les références portables, jamais un SQL, les valeurs
des paramètres, des identifiants locaux ou des empreintes de publication.

- Le catalogue sémantique est extrait du chargeur natif sans changement de
  comportement : mêmes types, opérateurs, métadonnée owner_id et limites.
  Compilation SQL **en mémoire uniquement** avec identités portables
  synthétiques et versions de simulation, jamais utilisables par un
  exécuteur. Version historique différente de la structure courante,
  collision ou référence non résolue → choix/mapping requis ; pas de
  substitution. Le contrat source est une provenance, pas la version validée
  de la cible. Une vue déclarée n'est pas réutilisée par similarité de titre.
  Les variables de test ordinaires ne sont pas des valeurs par défaut ; pour
  les paramètres réservés, le préflight utilise un contexte serveur
  synthétique déterministe, ni la session ni les identifiants du demandeur.
  Une contrainte de test incompatible avec cet échantillon reste à vérifier.
- Correction native ciblée : les alias de sortie d'un plan agrégé comprennent
  ses champs groupBy puis ses métriques. Le contrôle des colonnes exposées
  omettait les premiers : preuve rouge sur la base, test correctif et
  compilation réelle de la forme groupement + métrique. Aucun changement de
  SQL, du moteur DSL, des schémas de paramètres ou des autorisations runtime.
- Les visualisations sont vérifiées avec le validateur natif sur colonnes et
  types compilés et une cardinalité hypothétique adaptée au type ; aucune
  donnée simulée n'est présentée comme résultat. Cardinalité, pertinence,
  données, exécution et revalidation sur les IDs réels restent obligatoires.
- Attachements : validation native des surfaces, bindings de paramètres,
  valeurs par défaut, colonnes et TTL ; unicité par vue/projet. Les vues
  owner exigent registered sur page/chat et aucune surface widget active ;
  le contrôle porte sur l'ensemble du catalogue, y compris les modèles non
  utilisés dans le SELECT. L'exécution native conserve son contrôle de
  session et son contournement du cache pour owner. Les attachements
  désactivés ne sont jamais présentés comme publiables. Chat ON uniquement
  quand ONIR_BUSINESS_VIEW_CHAT=true, possibilité de surface publique et
  paramètres disponibles à vérifier ; pas d'activation de feature flag.
- Les paramètres consommateurs sont évalués via sources serveur et
  résolveur de paramètres natifs sur échantillons, sans fournir
  actor/system depuis runtime/template/assistant. Un template n'est pas
  autorisé à fournir un paramètre qui n'existe pas dans la vue ou n'est pas
  lié à runtime ; types scalaires vérifiés. Les sources réservées doivent
  être réellement disponibles selon la surface (pas actorId dans le
  template/chat, conversationId seulement chat, appUserId registered).
  Paramètres dynamiques, contraintes, valeurs explicites null, résultat et
  schéma de données doivent encore être vérifiés au runtime ; un test
  DSL ne devient jamais un fallback. Aucun résultat de test ou valeur
  résolue n'est retourné par cet aperçu.
- Binding fiche_model : projection de références modèles/sous-modèles vers
  identités synthétiques, compilateurs natifs mapping/conditions, contrôle
  d'ownership et d'exposition. Aucun listing ou lecture de fiches, aucun
  chargement de ressources ou de liens signés. Sous-modèle owner interdit.
  Binding business_view : fournisseur et contrat du manifeste exact,
  attachement déclaré compatible, surface et paramètres ; publication
  reste à effectuer sur une nouvelle vue et un attachement de ce projet,
  avec empreintes natives calculées alors. Une déclaration externe issue
  de V1 ne représente qu'une politique/hash portable, pas une autorisation :
  elle exige un mapping/recréation explicite lié au nouveau projet.
- Les défauts publiés des templates du tenant sont observés par **version
  réellement résolue** dans le même snapshot RLS, uniquement métadonnées
  (identité/révision et empreinte interne). Pas de lecture des définitions,
  mappings, fiches, données ou attachements existants. Un binding omis ou
  unbound ne doit jamais adopter un défaut implicitement : pour fiche_model
  proposer un masque explicite (droits natifs de publication requis) ; pour
  business_view le publisher natif ne sait pas masquer/désactiver un défaut
  de template, donc blocage si défaut présent sans override déclaré.
  L'empreinte change si le défaut propre à l'organisation change. Les
  empreintes des défauts ne sont pas retournées. Aucun nouvel accès,
  modification de publication ou résolution locale par UUID opaque.
- readyToProvision=false, aucun planHash, aucune installation, création,
  consommation IA, accès aux résultats, migration, changement RBAC/RLS,
  publication SDK ou déploiement. C2-D reste séparé : webhooks, secrets,
  assets, routing et consolidation ; le provisioning demeure ultérieur.

### UI05-C2-D — Dépendances opérationnelles et fin du préflight C2

Le même aperçu JSON enrichit `operational` (assets, webhooks, secrets,
ai, capacity, storage). Il ne constitue toujours pas un plan applicable.
Les références sont portables ; les ressources réelles seront sélectionnées
et vérifiées dans la future résolution autorisante. Aucun identifiant local
de fournisseur, de cluster, de package ou de secret n'est renvoyé.

- Assets : réutilisation des positions typées et des règles natives V1
  de tailles, formats, extensions de l'instance et droits. Le poids déclaré
  d'une ressource utilisée n'est compté qu'une fois par ref, sans présumer
  une déduplication de contenu. Les déclarations inutilisées nécessitent une
  décision. Limites ZIP natives et budget séparé des packages ; le ZIP
  déclaré ne prouve ni ses octets, ni son manifeste, ni sa taille décompressée.
  Une version de catalogue exacte non déclarée incompatible peut être
  candidate à réutilisation après revue, jamais installée automatiquement.
  Autrement il faut les octets et le droit d'upload, distinct du droit
  d'installation. Les chemins de transport ne sont jamais ouverts ; aucune
  recherche par digest, téléchargement, stockage ou vérification physique.
- Webhooks : validation de forme et des mappings/déclencheurs natifs sur
  tous les modèles ciblés ; droits natifs distincts de création du projet.
  Les littéraux sensibles doivent devenir des slots ; tous les littéraux
  HTTP et la portée globale restent à examiner. Refus des adresses
  manifestement privées, des liens signés/locaux, des règles réseau non
  sûres (HTTP, redirection, TLS non vérifié, réseau privé). Les slots
  ne sont ni des identifiants de coffre ni des secrets ; les valeurs
  devront être fournies localement, jamais via le bundle ou l'IA. Aucun
  DNS, appel, test webhook, lecture de valeurs, déchiffrement ou livraison.
  `enabledRequested` est une intention séparée : une création future
  ne peut se faire que désactivée, puis activation explicitement autorisée
  après résolution native complète, revue de l'exposition owner et du réseau.
  Les contrôles DNS/TLS/SSRF réels restent ceux de l'émetteur natif.
- IA : le choix du modèle de réponse du projet est distinct de la route
  `assistant` de l'organisation (création assistée). Le préflight interroge
  une projection sans secret des modèles directement accessibles et des
  defaults serveur response/assistant. Un grant de cluster ne donne pas
  de droit direct sur ses membres (ADR-0077). Préférence requise indisponible
  = blocage, optionnelle = choix explicite d'alternative ; plusieurs candidats
  = choix, aucun fallback silencieux. Une préférence pouvant supplanter le
  défaut d'usage response exige une revue. Héritage non configuré reste non
  qualifié, même si une variable d'environnement pourrait être utilisée
  au runtime. Aucun test de fournisseur, aucune vérification de disponibilité
  réelle réseau, de clé API ou de solde, aucune lecture de budgets/allocations
  qui pourrait réinitialiser une période. Les routes extraction/selection/
  summary et l'ensemble des usages natifs devront être traités explicitement
  au raccordement final ; pas de qualification globale de l'IA par cet aperçu.
- Capacité : lecture native des compteurs de projets, quota de stockage
  observé via l'agrégat natif RLS. Uniquement les tailles déclarées/visibles,
  jamais le contenu des fiches ; l'agrégat peut sous-estimer des métadonnées
  owner non visibles dans ce snapshot. `minimum_review` n'est donc pas
  un accord de quota. Réestimer les octets effectivement présents, les
  données owner, l'expansion des packages et les limites dans le futur
  provisioning, avec contrôle de concurrence. Aucune réservation.
- Les observations internes du routage et de capacité contribuent à
  l'empreinte informative sans exposer de détails privés. La modification
  d'un droit natif peut changer la décision ; aucun hash n'autorise une
  écriture. Toutes les réserves de C1/C2-A/B/C restent valides.
  `readyToProvision=false`, pas de `planHash`, zéro création,
  installation, activation, envoi réseau ou consommation IA. Aucune migration,
  modification de RBAC/RLS, Skill ou SDK. Le lot ultérieur devra traiter
  l'établissement d'un plan résolu explicite, sa revalidation et son
  application ; C2-D ne fournit ni provisioner, ni nouveau moteur IA,
  ni import complet du contrat commun.

### UI05-C3-A — Contrat de décisions locales et brouillon déterministe

Base C2-D : f4f0f3ed. C3 est subdivisé : A (intentions explicites), B
(résolution et contrôles natifs des cibles réelles), C (plan confirmé,
revalidation et reçu signé). A ne délivre pas de plan autorisant l'écriture.
Le type distinct `ProjectDecisionDraft` ne se substitue pas au futur
`ProjectResolutionPlan` prêt à provisionner. Le format portable v1 reste
strictement inchangé. Les actions locales ne font pas partie du Spec ni
de la réponse générée par l'IA.

- `POST /api/project-bundles/plan` : enveloppe JSON stricte à trois
  propriétés possibles `bundle`, `choices` (tableau obligatoire), et
  `basisHash` (obligatoire si choix non vides). Taille totale 5 Mio,
  mêmes bornes de complexité du bundle que B1 ; 10 000 choix maximum.
  Acteur/organisation/rôle viennent de la session ; mêmes droits et même
  snapshot PostgreSQL en lecture seule que `/resolve`. Aucune observation
  ni identité cible fournie par le client. Le parseur C2 valide toujours
  le bundle. Le résultat comprend l'aperçu C2 inchangé et `draft`,
  jamais le document interne, un secret, un ID local de dépendance,
  un résultat métier ou un exécuteur. Cache-Control no-store.
- Décisions distinguées par sujet typé et clé stable (hash canonique de
  la nature + ref portable, et surface/contrat pour bindings). Ne jamais
  confondre deux objets portant la même ref dans deux types de dépendance.
  Les sujets sont dans un ordre déterministe de présentation, pas un ordre
  d'exécution ou un graphe matériel ; les relations restent dans le Spec
  lié à son empreinte. C3-B reconstituera le graphe réel.
- `automatic` : intention structurelle sans choix supplémentaire (création
  inactive, politique d'accès intacte, historique candidat d'un modèle
  nouveau, source désactivée/sélection vide, attachement désactivé,
  binding réellement non lié). Aucune autorisation de création.
  `choice_required` : intention de création/réemploi/installation,
  publication/masque, exposition des sources ou réponse IA à décider,
  uniquement proposée sur les états C2 pertinents. `selected` enregistre
  une intention offerte, pas la validation d'une ressource. Une seule
  option candidate peut être présentée comme une décision groupable, jamais
  implicitement cochée. La confirmation UX de ces intentions n'est
  pas encore le reçu du plan confirmé.
- `resolution_required` : ambiguïtés et mappings, références opaques,
  collision modèle/version manquante d'un modèle existant, template connu
  sans package, assets à fournir/vérifier, secrets,
  préférence IA indisponible optionnelle ou multiple, capacité/stockage
  à recontrôler. Aucun choix arbitraire de valeur/cible, remplacement,
  suppression, activation, affaiblissement de politique ou omission dans
  C3-A. Réutilisation de package exact conditionnée à une intention de
  template candidate ; compatibilité éventuellement en attente des octets,
  jamais preuve native. Les états C2 `blocked` et diagnostics bloquants
  dominent tout le brouillon. Une observation locale peut présenter les
  intentions des autres ressources mais aucune soumission de choix non
  vide n'est acceptée tant que le brouillon est bloqué.
- Les politiques d'accès (dont registered, approbation, 2FA/profil), les
  données, limites et paramètres du Spec ne sont jamais modifiés par des
  choix. Projet et webhooks seulement candidats à une création respective
  inactive/désactivée ; demande d'activation conservée mais traitée hors
  provisioning. L'IA de réponse est distincte de l'IA de création : seule
  la préférence de réponse exacte ou l'héritage explicitement observé
  peuvent être proposés. Les autres usages et leur comptage sont ultérieurs.
- `basisHash` couvre le Spec hashé, l'empreinte C2 fraîche, le contexte
  acteur/rôle/organisation, les propositions et les politiques d'activation.
  Recalcul serveur à chaque requête, même sans choix. Un changement entraîne
  HTTP 409 `decision_basis_changed` sans report silencieux des intentions.
  Le futur UI pourra proposer une revue groupée après actualisation.
  Les choix forment une soumission **complète** (pas un patch fusionné) :
  refus des doublons, sujets inconnus, actions non offertes, actions sur
  des sujets automatiques ou non résolus ; 400. Une soumission vide
  sous le même basis réinitialise les intentions. L'ordre des choix en
  entrée n'affecte pas le `draftHash` canonique ; ordre des propositions
  conservé. Un hash est informatif et falsifiable par construction,
  ni jeton de session, ni reçu, ni réservation. Le brouillon est stateless,
  la persistance/reprise dans l'UI n'est pas introduite dans A.
- Tous les diagnostics C2 sont restituées sans suppression, même après
  choix complet. Statuts uniquement blocked/choices_required/
  resolution_required ; jamais ready, `readyToProvision=false` sur les
  deux projections, aucun planHash, proof, expiresAt. Le quota de stockage
  reste un minimum non autorisant et le budget IA n'est pas consulté ou
  réinitialisé. C3-B devra résoudre les cibles, permissions, versions,
  octets, mappings, compilation et réserves natives ; C3-C réutilisera
  le principe natif du reçu borné à la session, avec séparation de domaine
  par rapport à V1 et revalidation. Aucune migration, écriture métier,
  installation, accès réseau, consommation IA, modification du Skill/SDK,
  publication npm ou déploiement.

### UI05-C3-B1 — Identification des cibles structurelles

Base C3-A : f2816ee5. C3-B distingue B1 (structure), B2 (données et
graphe fonctionnel), B3 (octets, intégrations, secrets, IA et capacités
réelles). C3-C reste le seul futur lot autorisant un plan signé ; D
matérialisera transactionnellement le même contrat portable. B1 ne
prévoit ni persistance, ni exécution, ni migration.

- Nouvelle projection POST `/api/project-bundles/plan/structure`. Même
  enveloppe stricte `{bundle,choices,basisHash?}`, mêmes droits et mêmes
  refus 400/409 que C3-A. Recompose le brouillon depuis UN snapshot
  serveur RLS, sans accepter de preview, cible native ou hash structurel
  client. `/resolve` et `/plan` conservent leurs formes et diagnostics ;
  les empreintes des templates incluent désormais aussi l'identité
  d'assignation, propriétaire et métadonnées entry/integrity/protocole.
  Un ancien basis concernant ces cibles doit donc être rafraîchi.
- Réponse publique `{ok:true,preview,draft,structure}` avec
  `structureVersion:1`, `stage:"structural_resolution"`, empreintes
  basis/draft/structural et éléments corrélés aux clés de décision C3-A.
  `targets_identified` signifie uniquement que les cinq familles
  structurelles sont identifiées ; les décisions fonctionnelles et
  opérationnelles peuvent encore être manquantes. Les autres statuts
  sont blocked/choices_required/resolution_required. Les éléments
  identifiés distinguent existing_target, installation_candidate,
  creation_candidate et profile_assignment_candidate. Aucun ready,
  aucun planHash/reçu, readyToProvision=false systématique.
  Les identités locales et le Spec restent internes. Aucun UUID de
  création ni numéro historique futur inventé ou réservé.
- Le serveur épingle, si explicitement sélectionné, le template de même
  éditeur/clé/version/manifeste, visible dans l'organisation, activé et
  sans erreur de santé connue. Réemploi installé et demande future d'installation restent
  distincts ; droit visualtemplates:install obligatoire pour cette
  dernière. Le catalogue descriptif sans package, une ambiguïté ou
  une erreur de santé ne donne aucune cible. L'identification est celle des
  métadonnées vérifiées (pas preuve de présence des octets). Assets de
  paramètres, package et contrôle physique restent B3.
- Un modèle nouveau conserve clé, propriété, scope et defaultScope
  déclarés (self uniquement symbolique, aucune extension d'un modèle
  local). Normalisation ou retrieval par défaut non explicitement
  représentés restent en revue ; l'utilisateur devra préciser sa
  déclaration. Un modèle existant doit être structurellement identique,
  même politique et retrieval, avec version courante exacte. Aucune
  écriture de sa définition, histoire, propriété ou ACL. Un réemploi
  C3-A ne constitue PAS un consentement à étendre le modèle ou le scope
  par défaut : les réemplois restreints restent
  model_existing_acl_decision_required jusqu'à une décision explicite
  dédiée ou une autre spécification. Aucun contournement par le profil.
  La création future ne doit pas appeler le writer V1 en supposant qu'il
  conserve un scope global : ce writer force un confinement restreint.
  Les enfants explicites doivent également avoir une cible ou un
  candidat identifié.
- Une version historique est résolue par correspondance unique de
  définition et parent exact. Le numéro exporté n'est jamais un numéro
  local autorisant un lookup. On conserve l'ID de ligne/numéro/horodatage
  réel en interne ; une version nouvelle reste symbolique. Absence,
  ambiguïté, alias de deux refs vers une même version, incohérence avec
  le parent ou retrieval historique non représentable ne sont jamais
  corrigés par un choix arbitraire. Le repository historique ne stocke
  pas de retrieval indépendant ; `model_version_definition_only`
  signifie précisément une définition seulement, pas une preuve de
  retrieval historique. Si le Spec en déclare un explicitement, même
  pour un nouveau modèle, la résolution demeure incomplète. Aucun
  ajout à l'histoire d'un modèle réemployé.
- Confidentialité : exactitude native et identité locale seulement,
  aucune substitution par titre, modification de texte ou réactivation.
  Politique nouvelle identifiée par intention, sans ID. Le reader
  natif de confidentialité est filtré par organisation (et vérification
  d'organisation dans C2), sans introduire de nouvelle RLS. Profil :
  choix distinct, modèle shared et cible structurelle identifiée,
  absence d'affectation dans cette organisation, y compris projet
  inactif. Préservation stricte de registered/approbation/2FA, y compris
  canaux dormants. L'exclusivité devra être reverrouillée/revalidée
  au commit ; aucune création ni réservation de profil en B1.
- `structuralHash` sépare son domaine et couvre le draft frais (lui-même
  lié à l'acteur, rôle, organisation et Spec) ainsi que la projection
  et les cibles privées canoniques. Ordre des choix non autoritaire.
  Il reste un hash comparatif, ni MAC, ni reçu, ni capacité, ni
  autorisation. Aucune route d'écriture. B2/B3 doivent vérifier le
  graphe de consommation et les autres dépendances réelles ; C3-C
  et le provisioner devront tout reconstituer dans leur contexte de
  sécurité. Aucun accès aux données métier, aux secrets ou au réseau
  supplémentaire, aucun débit IA, aucun changement de RBAC/RLS ou SDK.

### UI05-C3-B2 — Résolution des candidats fonctionnels

Base C3-B1 : b0f6244c. Une identité structurelle ne suffit pas à
rendre un projet fonctionnel : la version historique d'une fiche
n'est pas nécessairement la version active du catalogue de calcul,
un binding n'est pas une publication et un identifiant portable
n'est jamais une autorisation de lire une fiche locale.

- POST `/api/project-bundles/plan/functional` : même enveloppe stricte
  `{bundle,choices,basisHash?}`, mêmes droits/400/409/no-store.
  Réponse publique `{ok:true,preview,draft,structure,functional}`.
  Le serveur recompose C2/C3-A/B1 depuis un seul snapshot RLS. Les
  métadonnées des defaults de binding, déjà lues et empreintées par
  C2-C, restent privées et sont réutilisées sans seconde lecture.
  `/resolve`, `/plan`, `/plan/structure` restent inchangés.
- Projection `functionalVersion:1`, stage functional_resolution,
  éléments de décision corrélés aux clés C3-A (configuration :
  élément automatique distinct). Empreinte functionalHash séparée,
  dépendant de structuralHash, des états/codes et de leur ordre
  canonique ; elle n'est ni une preuve, ni un reçu, ni un hash de
  commit. Statuts blocked/choices_required/resolution_required/
  candidates_checked. Ce dernier atteste seulement des candidats
  structurels et fonctionnels de ce lot, pas des décisions
  opérationnelles B3. Un projet spécifique sans rattachement local
  d’utilisateur, ou des champs projet à normaliser, restent en revue.
  Toujours readyToProvision=false ; aucun
  planHash, proof, expiresAt, ID cible, SQL ou valeur métier ajouté.
- Fiches livrées : validation native des données et statuts sur la
  définition exacte sélectionnée (courante, historique ou snapshot
  exporté avec origine résolue), composition via le résolveur natif
  sur un adaptateur en mémoire. Les marqueurs d'assets sont projetés
  en URL inerte, validation de forme uniquement. Une normalisation
  qui changerait les valeurs, même un trim/une omission, reste en
  revue ; aucune réécriture silencieuse, aucune lecture de fiches
  existantes. Les fiches archivées et refs externes restent en
  attente d'une décision/mapping explicites, pas de consentement
  inventé. Un snapshot sans origine reste sans origine.
- Sources unifiées : cible courante sélectionnée, références de
  fiches livrées vérifiées et sélectionnées, projection avec clés
  natives et refs de lignes symboliques. Validation native des
  chemins/politiques, sans élargir selected vide vers all, ni
  réactiver une source désactivée, ni lever un plafond de champ
  parent. La configuration doit repasser la validation native
  avec cette projection. Les sources historiques sont préservées
  comme intentions, pas réactivées ni substituées au runtime
  unifié. Les refs de connaissances/médias, sélecteurs historiques
  globaux sans inventaire défini et modèles de sources legacy
  non résolus restent en revue, sans lookup externe.
- Vues métier : recompilation native des plans sur les identités
  courantes exactes des modèles sélectionnés ; substitution des
  seules références DSL source/champ, jamais des valeurs de
  test, littérales ou paramètres. Une version historique identique
  en définition mais distincte en identité de version ne peut
  servir de version courante. Sur les nouveaux modèles, identités
  et version de simulation restent symboliques (pas d'UUID ou
  numéro réservé) et recompile obligatoire sur les cibles finales.
  Protection owner/registered, paramètres actor/system uniquement
  issus du serveur de simulation, colonnes et visualisation
  vérifiées comme en C2-C. Aucun SQL métier exécuté ; aucune
  cardinalité, donnée ou publication revendiquée.
- Attachements et bindings : vue sélectionnée et compilée, politique
  native et consommateur chat vérifiés, désactivation préservée.
  Mapping fiche/conditions compilés sur les cibles courantes et
  contrat du manifeste exact ; binding business_view exige
  attachement sélectionné et actif, paramètres et contrat natifs.
  Default fiche global non adopté : masque candidat explicite.
  Default business_view non masquable demeure bloquant ; un lien
  laissé unbound ne doit pas hériter d'un nouvel attachement.
  Les publications et tests runtime sur des ressources créées
  restent à faire ; attachements externes sans mapping restent
  non résolus.
- B2 n'ajoute pas les opérations de mapping externe/extension ACL
  aux choix C3-A. Ces décisions devront être explicites avant
  un plan autorisant leur matérialisation, ou le Spec devra être
  adapté. B3 traitera octets, intégrations, secrets, routes IA
  et capacité ; C3-C le reçu et la revalidation ; D l'écriture
  native et atomique. Aucune activation, aucun appel IA ni débit,
  migration, modification des droits/RLS, Skill/SDK, publication
  ou déploiement.

### UI05-C3-B3 — Preuves opérationnelles des candidats

Base : d92791d7. Une métadonnée de catalogue, un SHA déclaré, un slot
de secret ou un modèle IA visible ne prouvent pas qu'un candidat est
utilisable. B3 termine la **vérification des candidats opérationnels**,
sans créer de deuxième moteur d'importation ni de provisioning.

- POST `/api/project-bundles/plan/operational`, mêmes droits
  (`links:create`, `project:read/write`), enveloppe JSON stricte
  `{bundle,choices,basisHash?}`, mêmes protections de tenant et 400/409,
  réponse no-store. Recompose C1–B2, ajoute
  `{operationalVersion:1,stage:"operational_resolution",status,
  readyToProvision:false,basisHash,draftHash,structuralHash,
  functionalHash,operationalHash,items}`. Projection publique explicite :
  refs portables, états, codes, actions, empreintes de comparaison ;
  aucun ID natif, stockage interne, secret, valeur métier, SQL, reçu ou
  autorisation de commit. Les anciens endpoints gardent leur projection
  et leurs empreintes ; les nouvelles observations sont liées à
  operationalHash, pas à une preuve signée.
- ZIP projet : profil borné du codec natif, manifeste `project.json`
  (pas `chatbot.json`), chemins `assets/` ou `templates/` selon
  type, inventaire exact, UTF-8 strict, CRC, tailles, SHA256, aucune
  extraction ni téléchargement externe. Le transport binaire natif
  (4 octets BE longueur JSON, JSON choices/basisHash, ZIP) est soumis
  au flag existant `BUNDLE_ARCHIVE_IMPORT_ENABLED=1`, à ses protections
  d'en-têtes et au permis PostgreSQL borné (un par tenant, deux globaux).
  Aucun secret dans les métadonnées. JSON seul ne valide aucun fichier
  fourni ; tous les fichiers non-package de l'archive sont requis.
- Templates : pour les deux surfaces au plus, la version exacte
  visible, saine, assignée ou installable est relue via le lecteur
  natif de package (mêmes contraintes de portée, chemin, tailles,
  inventaire, intégrité des entrées/Skills). Réutilisation des mêmes
  faits privés dans le snapshot RLS ; aucune assignation écrite.
  Un candidat local non vérifié physiquement reste en résolution.
  Une archive entrante est validée séparément ; si elle accompagne un
  package exact local, le manifeste normalisé et l'inventaire de toutes
  les autres entrées doivent correspondre. La compression ou la
  sérialisation JSON brute peuvent différer. Un réemploi local explicitement
  choisi sans ZIP entrant atteste les octets locaux, **pas** l'identité
  octet-à-octet du ZIP source. Une archive valide inconnue ne donne ni
  trust officiel, ni installation implicite, ni nouveau template :
  un package non catalogué doit encore être importé par le parcours
  autorisé ou faire l'objet d'une future résolution explicite.
- Assets : vérification réelle taille/SHA, MIME natif (formats opaques
  seulement selon l'autorisation native), consommateur sélectionné
  vérifié par B1/B2 et C2, comptage logique une fois par ref utilisée ;
  aucune écriture, aucun lien signé, pas de déduplication inter-tenant.
  Le dépôt des octets est une preuve de transport, pas le consentement
  final de création. Un fichier manquant, invalide ou un consommateur
  non résolu reste en échec/résolution ; la fiche/paramètre n'est
  jamais matérialisé. C3-C devra lier les références et preuves de
  contenu au reçu et C3-D revérifier les octets reçus.
- Webhooks : recalcul du mapping natif sur les snapshots des modèles
  effectivement sélectionnés, configuration B2 vérifiée, règles
  statiques C2-D préservées. Aucun endpoint consulté, DNS, envoi,
  déchiffrement ou secret lu. Seul le candidat **désactivé** est
  accepté ; la demande d'activation n'est pas une activation.
  Les slots utilisés par ces candidats ont l'état
  `value_required_at_commit` : la déclaration est cohérente mais la
  valeur n'a pas été fournie ni testée. Les slots inutilisés ou les
  cibles externes restent en résolution. La valeur doit être fournie
  hors bundle à la future transaction sécurisée, validée et chiffrée
  par le moteur natif ; une activation séparée doit conserver ses
  validations réseau et métier.
- IA : le grant direct unique est un fait privé ; aucun membre de
  cluster n'est converti en grant direct. Un défaut d'usage response
  différent (modèle/cluster) ne peut pas être écrasé implicitement par
  une préférence ; il reste en résolution. L'héritage d'une route
  configurée vérifiée autorise seulement un candidat de routage.
  L'assistant organisationnel reste une capacité distincte, non une
  préférence projet. Aucun fournisseur construit/contacté, aucune
  lecture des credentials/budgets/allocations/événements, aucun reset,
  aucune consommation de tokens. Le fonctionnement du fournisseur,
  les droits et quotas effectifs seront vérifiés dans leurs circuits
  natifs ultérieurs ; pas de garantie de disponibilité IA.
- Capacité : observation du nombre de projets et du maximum natif,
  sans réservation. Stockage : agrégat logique natif RLS, comparaison
  entière exacte des octets réellement vérifiés à la limite observée,
  uniquement borne inférieure (fiches owner invisibles possibles).
  Aucune allocation : les contrôles autoritatifs/concurrents et le
  stockage réel sont à refaire au provisioning, jamais déduits de B3.
- `candidates_checked` n'est pas un statut ready. Les slots à fournir
  au commit sont explicitement différés ; toute autre décision
  non résolue (mapping externe, ACL, normalisation, import de package
  inconnu, etc.) conserve resolution_required ou blocked. C3-C doit
  reconstruire toutes les décisions et observations, ne jamais
  accepter un operationalHash comme autorité, puis produire un reçu
  borné et signé après confirmation explicite ; C3-D doit revérifier
  les invariants et réaliser la transaction inactive avec compensation
  des ressources. Aucun de ces lots n'est implémenté par B3.

#### C3-C — plan final et confirmation explicite

- Nouveau `/api/project-bundles/plan/final` JSON/ZIP : reconstruction des
  observations C1–C3-B3, avec la même frontière snapshot RLS read-only et
  les mêmes vérifications natives. Une matrice fermée opérations/états
  couvre exactement les sujets déclarés et les bindings effectifs ;
  toute décision sans preuve, preuve non consommée ou action non reconnue
  bloque la confirmation. Pas de mapping/ACL/package implicite.
- Deux demandes : revue `confirmation_required`, sans reçu, puis nouvelle
  soumission avec `confirmPlanHash` et le bundle/choix/basisHash identiques.
  Le hash canonique lie le Spec, les empreintes des phases, les cibles
  privées via les empreintes natives, les octets et le contexte authentifié
  incluant la session. Réautorisation de la session/acteur/rôle avant et
  après l'inspection, et avant émission. Toute divergence empêche la signature.
- Reçu détaché HMAC-SHA256, TTL 10 minutes, domaine propre au projet ;
  compatibilité exacte du reçu historique chatbot V1. Le plan affiché contient
  uniquement références portables et intentions, y compris mode d'accès,
  approbation, 2FA, référence profil, création inactive et webhooks désactivés.
  Slots nécessaires explicitement listés : le reçu conditionnel ne vaut pas
  ready. Aucune valeur de slot n'est acceptée dans C3-C.
- La confirmation ne valide pas une perte silencieuse : rapport d'export avec
  warning/omission ou incomplet sans placeholder explicite reste non résolu.
  Les placeholders déclarés (par exemple assets/slots) doivent être couverts
  exactement par les preuves B3. Aucun assouplissement du refus V1 registered.
- C3-D non démarré : le reçu est une attestation du plan examiné, pas une
  réservation ni une transaction. Il faudra reconstruire et comparer le plan,
  vérifier le reçu et la session, refaire les gardes concurrents (notamment
  stockage, capacité, exclusivité profil, droits/ACL), fournir les slots,
  vérifier les octets et créer uniquement des ressources inactives avec
  compensation. Aucune écriture métier, installation, activation, envoi réseau
  ou appel/débit IA en C3-C. Aucun SDK/migration requis.


#### C3-D1 — socle transactionnel et séparation des journaux idempotents

- Le journal V1 `chatbot_bundle_import_results` reste inchangé et réservé à
  l'import chatbot historique (MAC et résultat V1 préservés). Le socle projet
  utilise désormais le journal dédié `project_final_plan_commits` introduit par
  la migration 0180 : PK `(organization_id, actor_id, idempotency_key)`,
  `UNIQUE (organization_id, plan_hash)`, `session_id` et parcours serveur
  `route` explicites, RLS tenant et privilèges runtime `SELECT/INSERT`
  uniquement. Le journal ne contient ni bundle brut, ni secret, ni reçu ; le
  résultat est allowlisté et borné. Aucune FK vers le projet, la session ou
  l'acteur : la suppression d'un projet ou la révocation d'une session ne
  supprime pas l'historique idempotent.
- Le contrat interne de commit est strict (`bundle`, `choices`, `basisHash`,
  `planHash`, reçu C3-C, clé d'idempotence, slots attendus) et refuse toute
  identité, permission, opération ou cible imposée par le client. Le MAC est
  séparé cryptographiquement de V1 et couvre le parcours serveur, la session,
  le plan et les empreintes recalculées des octets réellement fournis
  (référence, taille, SHA-256) dans un ordre canonique ; aucun digest déclaré
  par le client n'est autoritaire.
- La frontière transactionnelle mutualise les primitives V1 : transaction
  SERIALIZABLE, verrou organisation, RLS tenant, verrou natif session/user,
  réautorisation acteur/rôle/membership, reconstruction du plan avec les
  lecteurs de la même transaction et sans connexion imbriquée, vérification
  du reçu/TTL/planHash exact et revalidation avant COMMIT. La matrice de
  permissions est fermée : chaque action du plan possède une règle native
  explicite, toute action inconnue est refusée, et un bundle externe exige
  `links:import` même sur le futur parcours IA (jamais contourné par
  `links:create`).
- Même clé/même requête rejoue le résultat en lecture seule après contrôles ;
  une requête, session, route, octets ou slots différents donnent 409 sans
  matérialisation ; un même plan avec une autre clé est refusé par le journal
  et par la contrainte SQL unique. Un reçu expiré n'autorise aucune nouvelle
  création. Aucun endpoint public de commit, aucune matérialisation métier,
  aucune activation, installation, stockage ou IA dans ce lot ; C3-D2/D3
  restent nécessaires pour le materializer réel et la transaction complète.

#### C3-D2 — matérialiseur PostgreSQL réel dans la transaction D1

- Le matérialiseur réel `materializeProjectFinalPlanInTransaction`
  (`src/infrastructure/project-bundle/materialize-project-final-plan.ts`) est
  désormais le matérialiseur par défaut de `commitFinalProjectPlan` ; un test
  interne peut encore injecter un matérialiseur isolé via `options.materialize`.
  Il reçoit exclusivement le `PoolClient` de la transaction SERIALIZABLE D1 et
  n'ouvre aucune connexion, transaction imbriquée ou appel HTTP.
- Préflight fermé avant toute écriture : toute opération inconnue est refusée ;
  les opérations physiques (`import_verified_asset`, `reuse_template_package`,
  `recheck_storage_capacity`), tout asset déclaré, package de template ou
  marqueur `$asset` sont refusés explicitement jusqu'à C3-D3. Les modèles,
  versions historiques, records, vues, attachements, bindings, template,
  confidentialité, profil, enregistrement, webhooks et slots de secrets ne sont
  matérialisés qu'à partir du plan reconstruit dans la transaction, jamais d'un
  identifiant client.
- Couverture explicite des actions du plan :
  - `create_project_inactive` : `insertBundleLinkInTransaction` crée le lien
    inactif, les canaux natifs sont résolus par `resolveLinkChannels`, puis
    `registration_requires_approval`, `registration_two_factor_required` et
    `profile_model_id` sont écrits explicitement ; `preserve_access_policy`
    n'écrit aucun droit supplémentaire.
  - `reuse_template` / `install_template` : verrouillage natif par
    `structuralWriter.lockTemplate` et lecture de la version native ; installation
    via `installVisualTemplateForOrganization` uniquement pour l'action
    d'installation.
  - `create_model` / `create_model_version` : validation
    `validateFicheCollecte`, écriture par `structuralWriter.createModel` (portée
    projet confinée `restricted/self` ou `none`, jamais d'extension ACL) et
    historique par `createHistoricalVersion`.
  - `reuse_model` / `reuse_model_version` : verrouillage `lockModel`/`lockVersion`
    et contrôles d'identité/version/portée/politique ; aucune mutation de la
    ressource réutilisée.
  - `create_privacy_policy` / `reuse_privacy_policy` : `createPrivacy` ou
    `lockPrivacy` sans modification de la politique réutilisée.
  - `assign_profile` : profil partagé uniquement, exclusivité native vérifiée
    dans la transaction ; `create_project_inactive` refuse un projet actif.
  - `create_record` : modèle natif rechargé, snapshot portable remappé sur les
    identifiants natifs, validation `validateTemplateData` et insertion
    `insertFicheInTransaction` avec portée confinée au projet ou `none`.
  - `preserve_legacy_sources` / `preserve_source_disabled` /
    `preserve_empty_selection` / `expose_declared_source` : configuration
    reconstruite avec les clés/identifiants natifs, sources legacy explicites et
    aucune source globale implicite ; toute sélection legacy non représentable
    est refusée, jamais ignorée.
  - `create_view` : recompilation `compileBusinessViewPlan` sur le catalogue
    natif après remappage `model:<key>` → UUID et `create` de la vue native.
  - `create_attachment` / `preserve_attachment_disabled` :
    `validateAttachmentConfiguration` puis `upsert` natif avec les hashes de
    contrat natifs de la vue.
  - `publish_binding` / `mask_default_binding` / `leave_binding_unbound` :
    publication/unmask explicite via `publishTemplateBusinessViewBinding` ou
    `publishTemplateFicheBinding` avec les identifiants natifs ; `leave_binding_unbound`
    vérifie l'absence de défaut global ; un masque de défaut `business_view`
    reste refusé car le publisher natif ne le supporte pas.
  - `create_webhook_disabled` : `resolvePortableWebhookConfig` vérifie le schéma
    et substitue les slots approuvés, `insertWebhookEndpointInTransaction`
    persiste un endpoint désactivé chiffré ; aucun envoi réseau.
  - `inherit_response_route` / `assign_preferred_model` : route héritée ou
    cible directe résolue par les repositories IA natifs, vérifiée par
    `assertAssignableProvider`, sans appel fournisseur ni événement d'usage.
  - `defer_secret_value` : vérification de la présence exacte des slots déjà
    contrôlés par le commit ; aucune valeur secrète n'est copiée dans le journal
    ou les warnings.
  - `recheck_project_capacity` : recomptage réel des projets sous verrou
    d'organisation avant toute écriture ; capacité organisation refusée par
    l'erreur native.
  - `materialize_configuration` : `parseChatbotConfigForPersistence`,
    vérification tool de recherche et `insertBundleConfigInTransaction`.
- La transaction unique garantit le rollback complet en cas d'échec précoce,
  tardif (publication de binding) ou d'audit ; le rejeu reste en lecture seule et
  n'écrit aucune ressource, aucun secret ni aucun warning. Une concurrence sur
  le même plan sérialise et un seul commit aboutit.
- Tests PostgreSQL réels (`tests/integration/project-final-commit-d2.test.ts`) :
  projet riche registered/owner/profil/2FA/approbation, record, vue,
  attachement, bindings, config, IA préférée ; refus physique sans écriture ;
  webhook désactivé + secret différé sans réseau ni IA ; rollback tardif ;
  concurrence et rejeu. Les tests D1 restent verts. Le décompte unitaire D1
  diminué d'un test (2306 contre 2307) s'explique par la suppression du test
  obsolète `projectPlanHashColumn` (ancien encodage 64 hex du journal V1),
  remplacé par les assertions MAC/route/octets/permissions ; il ne faut pas le
  réintroduire. Aucun endpoint public, activation, D3, C3-C2 ni déploiement
  dans ce lot.

#### C3-D3 — ressources physiques, quota exact et récupération durable

- Migration `0181_project_final_plan_archives.sql` : journaux dédiés
  `project_final_plan_archive_operations` / `project_final_plan_archive_objects`
  (RLS tenant, privilèges runtime explicites), séparés du journal V1 0135 et du
  journal de commit projet 0180. L'inventaire contient uniquement clé, namespace,
  MIME, taille, SHA-256, état et précontrôle d'absence ; aucun bundle, secret,
  reçu ou octet. Les primitives transactionnelles sont mutualisées dans
  `archive-operation-journal-core.ts` (le wrapper V1 conserve ses exports et ses
  tables). La fonction `organization_storage_usage_exact()` (SECURITY DEFINER,
  portée `app.organization_id`) calcule l'agrégat logique réel, y compris les
  fiches owner invisibles au snapshot RLS.
- Opérations physiques supportées dans la transaction de provisioning :
  - Préflight court (REPEATABLE READ, verrou organisation SHARE, aucune écriture
    métier, libéré avant tout PUT) : reconstruction/réautorisation du plan,
    vérification du reçu et des actions, recalcul SHA-256/taille des octets
    fournis, préparation des objets via `PreparedMediaStorage.prepare` de
    `mediaStorage(org)` (aucun second stockage), vérification exacte des packages
    locaux réutilisés (`templatePackageReader`/`projectPackageEvidenceReader`),
    comparaison des octets fournis au package local, contrôle préalable du quota
    exact avec les octets entrants. Toute dépendance non résolue, tout package
    inconnu ou toute installation implicite est refusée avant PUT.
  - Inventaire durable et claim de fence dans une transaction séparée avant le
    premier PUT ; verrou consultatif de session par opération pour prouver la
    mort du writer au recovery ; transitions `attempted` (commit avant PUT),
    PUT `prepare/putPrepared`, relecture stricte octets/taille/SHA-256, puis
    `verified` (commit après vérification), enfin `commit_pending`. Les verrous
    métier PostgreSQL ne sont jamais conservés pendant les transferts.
  - Commit final SERIALIZABLE : reconstruction complète et réautorisation du
    plan, verrouillage du journal physique (`lockProjectArchiveForCommit`),
    matérialisation PostgreSQL D2 + création native des lignes
    `fiche_resources` / `template_param_assets`, remplacement récursif des
    marqueurs `$asset` par la clé de ressource native ou l'URL native
    `/api/template-param-assets/<id>`, validation `validateTemplateData` et
    `validateDataResources`, contrôle final du quota exact (incluant owner),
    puis insertion atomique du journal 0180, audit et passage
    `markProjectArchiveCommitted` dans la même transaction. Le journal physique
    n'est marqué `committed` que si la ligne `project_final_plan_commits`
    correspondante (organisation, acteur, session, route, clé, MAC, plan,
    projet) existe dans la transaction.
  - Packages de template : seule la réutilisation d'un package local exact
    installé/visible est supportée (`reuse_template_package`) ; aucun upload,
    stockage ou installation implicite de package inconnu. Les octets fournis
    s'ils existent doivent être égaux au package local (manifeste + inventaire).
  - Échec PUT, rollback PostgreSQL ou échec d'audit après matérialisation :
    rollback SQL et compensation des seuls objets créés par l'opération
    (`cleanup_pending` → suppression idempotente → `cleaned`), jamais des
    objets `planned` (jamais PUT), préexistants, réutilisés ou d'un autre
    tenant ; un objet déjà présent au précontrôle interrompt l'opération sans
    écrasement ni suppression.
- Récupération durable (`project-final-plan-archive.ts`) : `recoverProjectFinalPlanArchive`
  et `recoverProjectFinalPlanArchives` reprennent les états non terminaux. Le
  verrou consultatif prouve que le writer précédent n'est plus vivant avant de
  prendre la fence (epoch+1) ; sans writer vivant, un état `prepared` /
  `commit_pending` passe en `cleanup_pending` et la compensation reprend objet
  par objet. Avant toute suppression, la présence du résultat réel dans
  `project_final_plan_commits` est vérifiée : si le COMMIT a réussi, aucun
  fichier n'est supprimé et le journal est réparé en `committed` ; un COMMIT
  incertain/dont la réponse est perdue n'est donc jamais compensé avant preuve,
  et le rejeu idempotent retourne le résultat stocké sans nouveau fichier ni
  doublon.
- Cache : l'invalidation post-commit est mutualisée avec V1 dans
  `commit-cache-invalidation.ts` (`invalidateImportCommitCache`, préfixes
  `link-config` et `model-meta`). Elle n'est appelée qu'après COMMIT/rejeu
  réussi, jamais avant ou pendant une transaction qui échoue ; une erreur
  d'invalidation est avalée et ne transforme pas un commit réussi en échec.
- Tests PostgreSQL réels (`tests/integration/project-final-commit-d3.test.ts`) :
  import effectif des deux types d'assets avec contrôle des octets et
  remplacement `$asset` ; package local exact et refus d'un package local
  altéré ; quota exact avec fiche owner masquée par RLS ; concurrence de quota
  (un seul survivant, aucun fichier fantôme) ; panne PUT, rollback natif tardif,
  panne d'audit ; interruption réelle par processus tué (SIGKILL) pendant le
  premier PUT puis reprise ; COMMIT réussi avec réponse perdue puis rejeu ;
  compensation interrompue puis reprise ; collision/préexistence sans
  écrasement/suppression ; reprise après échec nettoyé ; isolation A/B/C et
  Alice/Bob ; cache partagé réel à deux nœuds Valkey (invalidation après commit,
  aucune invalidation sur rollback, panne cache non bloquante). Non-régression
  ciblée : journals/compensation V1, quota de stockage et import V1.
- Limites restantes assumées : aucun endpoint public de commit/récupération n'est
  exposé (la récupération est un service interne/exécutable privilégié, pas un
  worker déployé) ; les packages inconnus et l'upload/installation de package
  restent refusés ; les sources legacy non représentables restent refusées ;
  aucune activation, aucun appel IA, aucune publication ni déploiement. La
  qualification disque est PASS ; aucune cible S3 locale/MinIO n'est disponible
  dans l'environnement de test, donc S3 reste BLOCKED (aucun PASS S3 déclaré
  sans exécution réelle). Aucune migration de données n'est requise au-delà de
  l'application de 0181 ; D1/D2 restent inchangés et verts.

##### Finalisation C3-D3 — frontière préflight, destination et worker

- Frontière préflight : la transaction REPEATABLE READ et son `PoolClient`
  sont intégralement clôturés (COMMIT/ROLLBACK puis release) avant toute
  création/claim du journal physique et avant le premier PUT. Le verrou métier
  organisation SHARE n'est donc jamais conservé pendant les transferts ; le
  fence et le verrou consultatif de session restent actifs pendant le PUT et le
  commit final. Le verrou consultatif utilise une connexion dédiée hors du pool
  borné de l'appelant (avec repli sur le pool si aucune configuration de
  connexion n'est disponible), évitant la famine/blocage d'un pool `max=1`.
- Libération sur toutes les sorties : la compensation d'un échec de commit
  final n'est exécutée qu'après release du `PoolClient` final, et le verrou
  consultatif est libéré dans un `finally` englobant, y compris lorsque
  l'acquisition de la connexion du commit final échoue. Un pool borné sous
  concurrence ne reste pas bloqué.
- Destination du recovery : `storage_location_id` est vérifié avant toute
  transition `cleanup_pending`/`cleaned` et avant toute suppression d'objet.
  Une destination différente ou inconnue (comparée à la destination courante
  normalisée) bloque le nettoyage avec résultat `blocked_destination`, sans
  suppression de fichier ni perte de l'inventaire ; une fois la destination
  correcte rétablie, la reprise nettoie normalement. La compensation synchrone
  applique la même garde.
- Worker : migration `0182_project_final_plan_archive_recovery.sql` ajoutant la
  fonction bornée `project_final_plan_archive_recovery_candidates(integer)`
  (SECURITY DEFINER, max 50, uniquement organisation/opération/état, aucun
  secret). Le worker existant (`infrastructure/webhooks/worker.ts`, démarré par
  `instrumentation.ts`) exécute à chaque tick borné la récupération via
  `runProjectArchiveRecoveryWorkerOnce` (limite par défaut 20, budget 10 s,
  recherche multi-tenant sécurisée, reprise idempotente des états non terminaux,
  respect du fence/advisory lock donc compatible multi-nœuds). Les logs sont
  limités aux compteurs et métadonnées d'erreur expurgées (nom/code), sans
  secret, bundle, plan, clé ou donnée tenant. Le SIGKILL est ainsi rattrapé
  automatiquement par le worker périodique sans appel manuel à la fonction de
  recovery. Aucun nouvel endpoint public.
- Tests ajoutés (intégration PostgreSQL D3, 18 tests au total) : PUT suspendu
  avec verrou organisation obtenu par un second client pendant le transfert ;
  échec d'acquisition de la connexion finale sans fuite du verrou consultatif ;
  pool borné `max=1` avec deux commits concurrents sans blocage permanent ;
  mauvaise destination sans suppression ni passage `cleaned` puis reprise ;
  SIGKILL réel suivi d'une récupération automatique par le worker existant.
  S3 reste BLOCKED (aucune cible locale/MinIO exécutée).

##### Qualification S3 locale C3-D3 — SeaweedFS 4.50

- La mention précédente « S3 BLOCKED » est levée pour le périmètre qualifié :
  le driver S3 natif d'ONIR-CMS (`s3MediaStorage` / `mediaStorage()` avec
  `STORAGE_DRIVER=s3`) a été exécuté réellement contre une instance SeaweedFS
  locale jetable **4.50** (`chrislusf/seaweedfs:4.50`, même version majeure/
  digest que le service SeaweedFS utilisé par la préproduction), avec sa
  passerelle S3 native, un bucket dédié et des identifiants locaux temporaires.
  Aucun accès en écriture à la préproduction, aucun déploiement.
- Qualification exécutée (`tests/integration/project-final-commit-d3-s3.test.ts`,
  6 scénarios, garde loopback + bucket dédié + base jetable) : import réel
  d'assets fiche et paramètre template dans S3 avec vérification SHA-256 via
  `GetObject` et le driver natif ; rollback PostgreSQL sur échec d'audit avec
  suppression compensatoire des objets distants ; PUT S3 au résultat incertain
  (écriture distante réussie puis erreur) nettoyé sans orphelin ; SIGKILL réel
  pendant la phase PUT S3 puis récupération automatique par le worker existant
  sans appel manuel à la fonction de recovery et sans orphelin ; absence de
  suppression après COMMIT réussi (y compris réponse COMMIT perdue, rejeu
  idempotent et passage du worker) ; concurrence sur le même plan avec un seul
  commit survivant et exactement les objets du projet gagnant ; isolation
  tenant A/B/C sur les clés `orgs/<organisation>/…` et les ressources fiche ;
  destination incorrecte bloquant nettoyage/suppression puis reprise après
  rétablissement de `storage_location_id`. Les tests D3 existants sont réutilisés
  via les mêmes fixtures/scénarios et le helper d'interruption partagé
  (`d3-interrupt-child.ts`, mode `s3`). Aucune anomalie de production n'a été
  démontrée : aucun code de production n'a été modifié pour cette qualification.
- Limite de qualification : ce PASS couvre SeaweedFS 4.50 local avec le driver
  S3 `@aws-sdk/client-s3` en `forcePathStyle` ; il ne constitue pas une
  qualification générique d'AWS S3 ou d'un autre fournisseur S3 non exécuté.

### UI05-D1 — contrat d'exécution IA comptabilisée (composition de projets)

- Service commun : `executeProjectAiAttempt` / `reconcileProjectAiAttempt`
  (`application/use-cases/ai/execute-project-ai-attempt.ts`), utilisable par les
  futures phases de composition, avec point d'entrée pool
  `executeProjectAiAttemptWithPool` (`infrastructure/ai/project-ai-execution.ts`).
  Il réutilise `pgAiClientFactory`, `instrumentClient`, le recorder
  organisationnel (`createOrganizationAiUsageRecorder`), les quotas natifs et
  les tables existantes `ai_usage_events` / `organization_ai_budgets` /
  `organization_ai_allocations`. Aucun second registre comptable : migration
  `0183_project_ai_usage_accounting.sql` étend uniquement `ai_usage_events`
  (corrélation, qualité, état, raison expurgée, dates).
- Corrélation serveur obligatoire : `actor.id`/`actor.organizationId`,
  `sessionId`, `phase` (métier, ex. `project_creation.brief`), `attemptKey`
  idempotent (UUID serveur ; généré si absent) et `attempt_number` séquentiel
  par organisation/session/phase. Aucune entrée de prompt, de secret, de contenu
  utilisateur ni de clé fournisseur n'est persistée en télémétrie ; les erreurs
  sont réduites à des codes courts (`timeout`, `invalid_json`,
  `accounting_failed`, `in_flight`…).
- Cycle d'une tentative : avant tout HTTP, la ligne `ai_usage_events` est
  inscrite durablement en `usage_quality='unknown'`, `accounting_state='uncertain'`
  (raison `in_flight`), tokens à 0. Un crash laisse donc l'incertitude
  persistée. Le quota organisationnel natif (budget + allocations, contrôle
  souple) est vérifié avant création de la tentative et du client. L'appel
  utilise `singleAttempt: true` : un seul envoi HTTP, aucun retry transport ni
  compatibilité `max_tokens`. Une réémission explicite doit fournir une nouvelle
  `attemptKey` (nouvel `attempt_number`, nouvelle consommation) ; la même
  `attemptKey` ne rappelle jamais le fournisseur et ne débite rien.
- Qualité d'usage : `measured` quand les trois totaux fournisseur sont présents
  (le total fournisseur fait foi, y compris raisonnement, sans double ajout),
  `estimated` sinon (estimation locale existante `openai-client`), `unknown`
  quand aucun usage n'est reçu (timeout, annulation, JSON HTTP invalide,
  réponse vide sans usage, interruption). Les tokens inconnus sont persistés à
  0 et ne débitent pas ; ils restent visibles (`accounting_state='uncertain'`,
  `listUncertainProjectAiAttempts`).
- Finalisation/réconciliation : `finalizeAttempt` et `reconcileAttempt`
  verrouillent la ligne de tentative et mettent à jour tokens/qualité/état
  puis budget et allocations (modèle + cluster) dans la même transaction
  PostgreSQL ; le delta est calculé par différence avec l'ancien total, donc
  rejouer la finalisation ou la réconciliation (même usage, ou COMMIT dont la
  réponse est perdue) ne produit aucun double débit. Un échec DB rollback
  l'ensemble et laisse la tentative `uncertain`. `reconcileProjectAiAttempt`
  n'appelle jamais de fournisseur IA ; `unknown` reste sans débit tant qu'une
  consommation mesurée/estimée n'est pas fournie. Une tentative déjà
  `recorded`/`reconciled` renvoie `already_recorded` au rejeu ; une tentative
  `uncertain` renvoie `uncertain` sans appel.
- Limites configurables (distinctes des quotas organisationnels) : session
  (`maxAttempts`, `maxTotalTokens`) et phase (`maxAttempts`, `maxTotalTokens`,
  `maxOutputTokens`) avec défauts et surcharges par appel/dépendances
  (`resolveProjectAiExecutionLimits`). Avant chaque appel : plafonds de
  tentatives session/phase, budget restant session/phase (refus si épuisé) et
  borne de sortie `maxTokens` transmise au fournisseur = minimum(demande,
  `maxOutputTokens` phase, reste session, reste phase). Un plafond atteint
  lève `AiQuotaExceededError` avant tout nouvel appel et sans nouvelle tentative.
- Réserves finales D3 rappelées au contrat : la qualification S3 est limitée à
  SeaweedFS 4.50 local réellement exécuté (AWS S3/autres fournisseurs non
  qualifiés, BLOCKED) ; la récupération physique est un service interne
  raccordé au worker existant sans endpoint public ; les packages inconnus et
  les sources legacy non représentables restent refusés ; aucune activation,
  aucun appel IA de provisioning, aucune publication ni déploiement. D1
  n'implémente ni générateur `ProjectSpec`, ni UI, ni endpoint public IA.
- Tests (`tests/integration/project-ai-execution-d1.test.ts`, PostgreSQL réel
  + fournisseur HTTP déterministe local) : usage mesuré (avec raisonnement non
  ajouté), estimé, timeout, JSON HTTP invalide ; singleAttempt 503 sans retry
  puis réémission avec tentative distincte et débit distinct ; même tentative
  sans nouvel appel/débit ; échec du recorder avec rollback puis réconciliation
  idempotente ; perte de réponse COMMIT avec réconciliation sans double débit ;
  tentative interrompue reprise/réconciliée sans appel ; plafonds session,
  phase, tokens et sortie ; quota natif atteint sans appel ; isolation
  inter-organisations ; totaux exacts journal = budget = allocations
  modèle/cluster. Aucune qualification fournisseur réel externe n'a été
  exécutée (pas d'accès autorisé fourni) ; le fournisseur déterministe local
  sert uniquement aux branches d'erreur.

#### Finalisation UI05-D1 — idempotence contextualisée, période comptable et DeepSeek réel

- **A — Rejeu contextualisé** : avant le contrôle de quota, le service relit
  la tentative par `attempt_id` et vérifie strictement organisation, acteur,
  session, phase et cible résolue (providerId/model/clusterId). Le même triplet
  contexte donne un rejeu exact : `already_recorded` ou `uncertain`, aucun appel
  fournisseur, aucun débit, même si le quota natif est désormais épuisé. Toute
  réutilisation de la clé avec un autre acteur, une autre session, une autre
  phase ou une autre cible est refusée (`ConflictError` 409) avant tout appel ;
  `beginAttempt` applique la même garde en cas de course concurrente.
- **B — Période comptable** : migration `0184_project_ai_accounting_period.sql`
  ajoute `ai_usage_events.accounting_period_started_at`, copié depuis
  `organization_ai_budgets.token_period_started_at` (substitution SQL pour
  préserver la précision PostgreSQL) au début de la tentative, après application
  d'un éventuel reset automatique. Finalisation et réconciliation calculent le
  delta de tokens et ne l'appliquent au budget et aux allocations natives que si
  la période de la tentative est encore exactement la période courante
  (`IS NOT DISTINCT FROM` sous verrou budget). Correction dans la même période :
  journal et compteurs corrigés par delta exact, jamais par double ajout.
  Correction après reset manuel ou renouvellement automatique : la ligne
  historique est corrigée (`accounting_state='reconciled'`, tokens/qualité), les
  compteurs et allocations de la nouvelle période restent inchangés ; la
  réconciliation reste idempotente. Les plafonds en tokens (session, phase,
  quotas organisationnels) sont explicitement des **contrôles souples**, pas une
  réservation stricte : un appel concurrent déjà parti peut dépasser un plafond ;
  aucune garantie de plafond strict n'est annoncée.
- **C — Qualification DeepSeek réelle** : accès DeepSeek de préproduction
  réutilisé uniquement pour la recette locale (`tests/integration/project-ai-execution-d1-deepseek.test.ts`,
  garde DB locale jetable `onir_ui05_d1_deepseek_test`, activée par variables
  d'environnement non archivées ; aucune écriture PostgreSQL préproduction,
  aucune clé dans les logs/archives). Fournisseur réel DeepSeek configuré via
  `pgAiClientFactory`/service `executeProjectAiAttemptWithPool` et recorder
  natif local : modèle cible `deepseek-flash` effectivement envoyé et retourné,
  deux appels réels avec données synthétiques uniquement ; consommations
  mesurées `161` puis `122` tokens (prompt+completion, total fournisseur),
  événements locaux 2, somme journal `283` = budget `283` = allocation modèle
  `283` ; rejeu exact de la première tentative = `already_recorded`, zéro appel
  HTTP supplémentaire, zéro débit ; second appel avec sortie texte non-JSON
  synthétique (`JSON.parse` échoue) toujours comptabilisé `measured`/`recorded`
  car consommé (`122`). Aucune clé n'apparaît dans les sorties ou les preuves
  archivées ; aucune donnée réelle n'a été envoyée.
- **Réserves D3 conservées** : (1) un PUT distant tardif/réponse perdue après un
  nettoyage peut rester un cas d'objet orphelin résiduel tant que le protocole
  de compensation ne peut pas prouver l'absence d'un PUT en vol après coup ; (2)
  le worker de récupération, borné en nombre de candidats, peut voir son lot
  monopolisé par des opérations bloquées (destination incorrecte, etc.) et
  retarder les autres tant qu'elles ne sont pas résolues.

### UI05-D2 — cadrage intelligent et recommandations de templates

- Contrat strict : `domain/project-bundle/brief-framing.ts` réutilise le
  `ProjectBrief` de `contracts.ts`, ajoute l'enum des trois orientations
  (`assistant`, `website`, `business-monitoring`, hybrides possibles), une
  liste fermée de capacités produit ONIR-CMS, la séparation explicite
  `intentions` / `assumptions` / `openQuestions` (chaque question doit déclarer
  `affects = project|data|security` et une justification, maximum 5),
  `unsupportedPromises`, `feasibility`, `criteria` (`CatalogCriteria`) et
  `preferredTemplate`. `parseProjectFramingOutput` rejette toute clé
  inconnue, capacité hors liste, orientation incohérente, référence existante
  inventée, préférence de template non visible, question cosmétique et
  contrat/paramètre absent de l'inventaire autorisé. `feasibility` :
  `supported|partial|unsupported` ; unsupported impose
  `unsupportedPromises` et `orientations=[]`, et produit `status=refused` sans
  recommandations (promesses irréalisables refusées). Les sorties IA ne sont
  jamais interprétées comme des instructions.
- Inventaire autorisé (lecture seule) : `project-framing-inventory.ts` utilise
  `listProjectTemplateCatalog` / `projectTemplateCatalog` via
  `ProjectTemplateCatalogReader`, `pgFicheCollecteRepository.list` et
  `pgBusinessViewRepository.list`. L'IA ne reçoit que des métadonnées bornées :
  identités/noms/descriptions/`technical`/recommandation/état des templates
  visibles, libellés/types de champs des modèles (sans instructions ni
  données), titres/statuts de vues (sans question, plan ni SQL). Aucun secret,
  aucune donnée privée de fiche, aucun package, aucun UUID interne de template,
  aucune ressource d'un autre tenant. Les refs autorisées (`template:…`,
  `model:…`, `view:…`) sont dérivées de cet inventaire ; toute référence
  inventée est refusée. Les permissions requises sont contrôlées avant accès
  (`links:create`, `project:read`, `project:write`, `ai:read`,
  `visualtemplates:list`, `fiches_collecte:list`).
- Recommandations : `listProjectTemplateCatalog(reader, actor, criteria)` +
  `projectTemplateCatalog` valident de façon serveur capacités, surfaces,
  identification, paramètres, contrats, version/host protocol et santé à
  partir des manifestes vérifiés (aucune capacité déduite d'une description ou
  d'une métadonnée `recommendation`). `rankProjectTemplateRecommendations`
  classe de façon déterministe : `installed_compatible` (sélectionnable),
  `available_install_required` (installation explicite requise, jamais
  automatique), `known_without_package` (descriptif non sélectionnable) et
  `incompatible_or_unavailable` (diagnostics conservés). La pertinence réelle
  (orientations et métadonnées spécialisées useCases/industries/audiences/
  keywords recoupées avec la demande/brief) prime ; à pertinence égale,
  installé compatible avant disponible, puis connu, puis incompatible. Les
  métadonnées spécialisées améliorent le classement mais leur absence
  n'exclut pas un template générique ; aucun choix par défaut vers Starter
  n'est codé, `preferredTemplate` n'est qu'un léger indice de départage et ne
  force jamais un incompatible.
- Consommation IA : tous les appels passent par `executeProjectAiAttempt`
  (phase `project_creation.brief`, `singleAttempt`, corrélation serveur,
  tentative comptabilisée). Un appel par défaut (`maxAttempts=1`) ; les retries
  sont bornés à 3 et ne concernent que les sorties invalides/échecs à
  consommation connue (`recorded`), chaque tentative ayant sa propre clé et son
  propre débit ; une tentative incertaine n'est jamais réessayée
  automatiquement. Le classement est purement technique sans appel IA
  supplémentaire. Migration `0185_project_brief_framings.sql` : brouillons
  validés persistés par `(organisation, acteur, session, request_hash)` avec
  RLS tenant ; une reprise du même cadrage retourne le résultat validé
  (`replayed=true`) sans aucun appel IA ni débit, y compris après épuisement
  du quota. Aucune création de projet, installation de template, activation,
  lien, fiche, vue ou binding n'est effectuée par le cadrage.
- Tests réels (`tests/integration/project-brief-framing.test.ts`,
  PostgreSQL + fournisseur HTTP déterministe) : assistant interne et public,
  site dynamique + hybride, suivi d'activité avec contrat `business_view`,
  demande hors capacités ONIR-CMS refusée, classement spécialisé/générique et
  installé/available/known/version désactivée, inventaire filtré
  (privé/tenant/secret fiche/instructions/view question exclus), injection et
  référence inventée rejetées, permissions insuffisantes rejetées avant
  appel, consommation exacte (journal = budget = allocation), reprise sans
  débit, retries bornés en tentatives distinctes, comptages métier inchangés
  (zéro création/installation/activation), parser strict.
- Qualification DeepSeek réelle autorisée
  (`tests/integration/project-brief-framing-deepseek.test.ts`, données
  synthétiques, DB locale jetable, accès préprod réutilisé sans aucune écriture
  préprod ni clé dans logs/archives) : 2 appels HTTP réels au total lors de la
  mise au point (1 tentative initiale tronquée à 2400 tokens de sortie, puis
  1 appel final validé), modèle `deepseek-flash` ; appel final mesuré
  `1437` prompt + `3052` completion = `4489` tokens, événement unique
  `measured/recorded`, budget = allocation = journal `4489` ; résultat validé
  `needs_confirmation`, orientation `assistant`, 1 recommandation du template
  installé visible ; rejeu du même cadrage = `replayed=true`, aucun appel HTTP
  supplémentaire, aucun débit. Aucune clé dans les preuves/archives.
- Réserves D3 conservées sans changement : PUT distant tardif après nettoyage
  (objet orphelin résiduel possible si PUT en vol après compensation) et
  monopolisation des candidats bornés du worker de récupération par opérations
  bloquées.

#### Finalisation UI05-D2 — réservation durable, consommation cumulée et priorité des options utilisables

- **A — Idempotence du cadrage** : migration
  `0186_project_brief_framing_reservation.sql` étend
  `project_brief_framings` (`state = reserved|completed|failed`, `attempts_used`,
  `attempt_ids`, `failure_code`, `result` nullable, `UPDATE` runtime).
  `frameProjectBrief` acquiert une réservation durable
  `(organisation, acteur, session, request_hash)` AVANT tout appel IA, dans une
  transaction courte libérée avant l'appel (aucun verrou métier tenu pendant
  l'IA). Deux demandes identiques concurrentes : une seule gagne la réservation
  et émet l'appel ; l'autre attend de façon bornée (`waitTimeoutMs`, 3 s par
  défaut) le résultat canonique persisté (`replayed=true`) sans second appel.
  Les identités des tentatives D1 sont déterministes (`sha256` → UUID) par
  contexte et index de tentative, durables dans `attempt_ids`, et réutilisées
  comme `attemptKey` D1 ; aucun second registre comptable. Une interruption
  laisse `reserved` : aucune réémission automatique ; après expiration d'attente
  le service renvoie une incertitude explicite. Un échec canonique est persisté
  `failed` + `failure_code` et rejoué sans appel. Une perte de réponse du COMMIT
  de persistance est résolue en relisant le résultat réellement persisté
  (canonique) avant toute conclusion ; si le résultat existe il est retourné,
  sinon `persist_uncertain` empêche toute réémission automatique.
- **B — Consommation cumulée** : le résultat expose
  `ai.totalTokens` = somme des tokens connus de TOUTES les tentatives de
  l'exécution (ex. retry 30 + 50 = 80, et non 50), `ai.unknownAttempts` =
  nombre de tentatives à consommation inconnue/incertaine, `ai.attemptCount` et
  `ai.attempts[]` (identité D1, qualité, tokens, état comptable). Aucun second
  débit : chaque tentative reste unique dans `ai_usage_events` / budget /
  allocations D1.
- **C — Recommandations** : le classement sépare les tiers : d'abord les
  options compatibles réellement utilisables (`installed_compatible`
  sélectionnable, `available_install_required` avec `installationAllowed=true`),
  classées par pertinence avec installé prioritaire à pertinence égale ; puis
  séparément `requires_permission` (template disponible mais droit
  d'installation manquant, `installationAllowed=false`, non sélectionnable),
  `known_without_package` et `incompatible_or_unavailable`. Un template
  disponible sans droit d'installation ne peut jamais rendre `status=ready` ;
  de nombreuses recommandations incompatibles ne masquent jamais une option
  installée compatible (tier prioritaire, limite 12 en préservant les premiers
  tiers). Aucune installation automatique.
- **D — Optimisation IA** : métadonnées d'inventaire réduites en toute sécurité
  (descriptions template 240 car., modèle 160 car., champs modèle max 8,
  `technical` compact sans tableaux vides, `recommendation`/santé omises si
  absentes/ok). Le prompt système strict est conservé dans sa forme complète :
  une version compacte a été testée en qualification réelle et a produit une
  sortie non conforme (retour arrière pour préserver le contrat strict).
  `maxTokens` reste à 8000 : une borne 2400 avait tronqué la sortie DeepSeek
  (raisonnement 1861) et provoqué un appel supplémentaire ; aucune réduction
  arbitraire n'est faite. Réglages natifs de raisonnement examinés :
  `ai_providers.reasoning_profile` (`auto|none|…`) et
  `ai_model.reasoning_mode` (`auto|enabled|disabled`), déjà résolus/appliqués
  par `pgAiClientFactory`/`openai-client` selon `aiCapabilitiesFor` ; pour le
  preset `deepseek`, les capacités natives déclarent `reasoningControl=none` /
  pas de toggle, donc aucun paramètre non supporté n'est inventé.
- **Mesure réelle de tous les appels de qualification (calibration comprise)** :
  6 appels HTTP réels DeepSeek `deepseek-flash` sur données synthétiques, locale
  uniquement, sans écriture préprod : (1) calibration tronquée à 2400 tokens de
  sortie (prompt non journalisé, completion 2400), (2) pré-final 1437+3052=4489,
  (3) prompt compact rejeté 1035+3417=4452, (4) retour prompt complet rejeté
  1417+889=2306, (5) debug validation rejeté 1417+2456=3873, (6) appel final
  qualifié 1447+3386=4833 (journal=budget=allocation=4833, `unknownAttempts=0`,
  rejeu `replayed=true` sans nouvel appel ni débit). Somme connue des appels
  2 à 6 = 19953 tokens, plus 2400 completion du premier (prompt non journalisé),
  soit au moins 22353 tokens observés ; aucun secret dans logs/archives.
- **Tests ajoutés** : concurrence identique → 1 appel HTTP, résultat canonique
  commun, identités `attempt_ids` = tentative D1 ; interruption simulée
  `reserved` puis rejeu → aucun nouvel appel/débit ; perte de réponse COMMIT de
  persistance → canonical récupéré sans doublon ; cumul 30+50=80 ;
  `requires_permission` pour acteur sans droit d'installation (cadrage jamais
  prêt) ; 18 recommandations incompatibles sans masquer l'option installée
  compatible ; régression D1/D2. Réserves D3 inchangées (PUT distant tardif
  après nettoyage, monopolisation des candidats du worker).

### UI05-D3 — génération du ProjectSpec (internal engine)

- Entrées serveur : cadrage D2 persisté (`project_brief_framings`, lu par
  `inspect` ou dernier complété de la session/acteur/organisation — jamais
  fourni par le client), confirmations explicites (`answers` pour chaque
  question ouverte, `assumptions` acceptées, décisions `security`
  approbation/2FA si `registered`/profil), et template sélectionné confirmé
  (identité éditeur/clé/version exacte). Un cadrage absent/refusé, des
  confirmations incomplètes ou une sélection non confirmée produisent un
  résultat `blocked` explicite sans appel IA. Le template est revérifié côté
  serveur : permission, visibilité tenant, disponibilité (installé ou
  disponible avec droit d'installation), version désactivée/santé, package
  vérifié, manifeste revalidé (`validatedCatalogManifest`), contrats/params,
  et cohérence avec le cadrage (staleness si la technique du template a changé).
- Composition : un seul appel IA structuré par défaut (phase
  `project_creation.spec`, `executeProjectAiAttempt`, `singleAttempt`,
  réservation durable `project_spec_generations` migration 0187, identités D1
  déterministes, concurrence = un seul appel, reprise sans double appel/débit,
  perte de réponse COMMIT résolue par canonical persisté, retries bornés 1–3
  uniquement sur sorties invalides/échecs à consommation connue). Le brouillon
  IA strict (`spec-generation.ts`) n'est pas un second contrat portable : il
  est assemblé dans l'unique contrat `onir.project-bundle` v1 (`ProjectSpec`).
  Sont générés : métadonnées/project config/canaux, template épinglé avec
  `manifestSha256`, paramètres template validés par schéma natif
  (`validateTemplateParamValues`/`resolveTemplateParams`, clés inconnues
  refusées), modèles validés `validateFicheCollecte` + retrieval index/Search V2
  validé (`parseRetrieval`/`searchV2FieldsValid`, version déclarée), sources
  `informationSources.dataSources.models` (fieldUsage limité aux champs réels),
  fiches de collecte de configuration pour mission collect/hybrid, vues métier
  DSL déclaratives (source `model:<key>`, pas de joins/SQL/UUID), attachements
  et bindings `business_view` uniquement sur contrats déclarés du template
  sélectionné, registration explicite avec profil `shared` requis pour
  registered/owner, approbation/2FA confirmées, confidentialité optionnelle
  active, legacy sources explicitement désactivées, `activationRequested=false`,
  aucun secret/webhook/record réel/asset inventé, aucun code arbitraire. Les
  modèles owner sont conservés owner (jamais rétrogradés shared) et exigent une
  page registered + profil shared. Aucun template Starter n'est imposé.
- Validation/résolution : le bundle assemblé passe `parseProjectBundle`
  (schéma + validateurs sémantiques/ACL/DSL/attachements) puis
  `previewProjectResolution` C1–C3. Le résultat distingue
  `specValid=true` (`status=spec_valid`) de `resolved=false` /
  `readyToProvision=false`, expose `resolutionStatus` (`blocked` ou
  `choices_required`), `previewHash`, `specHash` et les diagnostics natifs
  (dépendances manquantes, mappings de modèles/vues, incompatibilités, décisions
  restantes) sans les masquer. Un brouillon DSL invalide, une référence
  modèle/contrat/paramètre inventée ou une sortie non conforme est rejeté avant
  persistance (aucune création métier, installation ou activation).
- Tests PostgreSQL réel (`project-spec-generation-d3.test.ts`), pool runtime
  `onir_app` NOBYPASSRLS vérifié, fournisseur HTTP déterministe : assistant
  interne/public, site dynamique avec données/vue DSL/attachement/binding,
  suivi d'activité avec vue métier, hybride représentable, registered/owner
  (approbation/2FA/profil shared/confidentialité conservés, confirmations
  manquantes bloquantes), template inconnu/incompatible/désactivé/sans droit
  d'installation, permissions insuffisantes, cadrage absent/refusé, DSL
  invalide, références inventées, isolation tenant/session, concurrence
  (1 appel), reprise/réservation interrompue, perte de réponse COMMIT,
  consommation cumulée des tentatives, zéro création métier/installation/
  activation. Non-régression D1/D2 et suite unitaire complète.
- Qualification DeepSeek réelle locale autorisée (données synthétiques, aucune
  écriture préprod, aucune clé dans logs/archives) : cadrage D2 obtenu par
  fournisseur local déterministe, puis bascule de la route `assistant` vers
  DeepSeek réel pour LA génération D3. Appel final qualifié : `deepseek-flash`,
  `prompt=1231`, `completion=1325`, total provider `2556` tokens mesurés,
  `measured/recorded`, budget/allocation = `2556`, bundle parse/validé,
  rejeu `replayed=true` sans second appel HTTP ni débit. Calibration comprise :
  7 appels réels D3 au total (6 calibration + 1 final), complétion cumulée
  observée `14413` tokens (prompts des appels de calibration antérieurs non
  journalisés après reset DB ; appels 3 et final prompts 1211+1231=2442
  connus), soit au moins `16855` tokens observés ; clé absente des preuves.
- Limites assumées D3 : générateur de brouillon ProjectSpec interne (pas
  d'endpoint public, pas de générateur UI/D4), pas d'assets physiques/webhooks/
  secrets/records métier inventés, vues métier nécessitant les mappings natifs
  signalés par les résolveurs, templates disponibles nécessitant une
  installation explicite ultérieure (aucune installation automatique), aucun
  plan/reçu de provisioning ni activation. Réserves S3 conservées : PUT
  distant tardif après nettoyage et monopolisation des candidats du worker de
  récupération.

### UI05-D3-FINAL — décisions structurées, bindings fiche_model et couverture

- **A — Décisions utilisateur** : `confirmations.decisions` structuré
  (`surface`, `identificationMode`, `ownershipPolicy`, `profileModelKey`)
  complète les réponses/hypothèses/sécurité. Toute réponse qui touche l'accès,
  l'identification, les canaux ou la propriété (mots-clés normalisés) exige la
  décision structurée correspondante, sinon `structured_decision_required`
  (recadrage). Une décision différente des critères de cadrage impose
  `reframing_required` ; une réponse contradictoire avec la décision
  structurée ou la sécurité confirmée (approbation/2FA) produit
  `framing_decision_contradiction`/`security_decision_contradiction`. Une
  capacité `registered_users` avec identification non registered exige aussi un
  recadrage. Les rétrogradations registered→anonymous ou owner→shared sont
  impossibles : les canaux/critères sont liés, le modèle owner reste owner, le
  profil confirmé reste shared et `decision_ownership_contradiction` /
  `decision_profile_contradiction` bloquent toute incohérence avec le brouillon.
  Approbation, 2FA et profil confirmés sont conservés dans la registration.
- **B — Bindings fiche_model** : le brouillon D3 accepte `ficheBindings`
  (`contractKey` provider `fiche_model` uniquement, surface active, `modelKey`
  généré, mapping portable validé récursivement — `field`/`meta`/`constant`/
  `object`/`array`, refs `modelRef`/`modelVersionRef` uniquement sur les
  modèles générés, `conditions`, `maxRows`) et l'assemble en binding natif
  `mode='fiche_model'` avec `modelRef/modelVersionRef/mapping`. Les validateurs
  natifs existants (`parseProjectBundle`, `validate-bundle` mapping,
  `compileFicheMapping` via `previewProjectResolution`) valident champs,
  contrat, schéma, conditions et provider. Aucune vue métier n'est créée pour
  contourner un contrat `fiche_model` ; un template déclarant un contrat
  `products` fiche_model est qualifié avec mapping produits réel (nom/prix) et
  zéro businessView/attachment.
- **C — Couverture fonctionnelle** : le résultat expose `specValid` (schéma +
  validateurs) séparément de `coverage` (`complete`, `blocking`, `warnings`,
  `capabilities[]`, `mandatoryContracts[]`, `decisions[]`). Sont vérifiés :
  capacités demandées (assistant/public_chat/website/data_collection/
  business_models/business_views/activity_monitoring/knowledge/registered_users
  couvertes par template/contrats/modèles/sources/profil/sécurité ; media/
  webhooks/notifications non représentés = `capability_not_covered`),
  contrats obligatoires du template (`mandatory_contract_unbound` si non lié),
  décisions structurées (`decision_ownership_*`, `decision_profile_*`). Une
  spec schéma-valide mais à couverture incomplète retourne `status=blocked`,
  `specValid=true`, `bundle` conservé, `coverage.complete=false` et les lacunes
  dans `diagnostics` (aucun abandon silencieux). Les omissions de sécurité et
  dépendances obligatoires sont bloquantes ; `resolved=false` et
  `readyToProvision=false` restent distincts.
- **D — Preuves** : tests D3 (10 tests, PostgreSQL réel runtime `onir_app`
  NOBYPASSRLS, fournisseur HTTP déterministe) ajoutent rouge/vert : décision
  structurée requise, contradiction de réponse, recadrage sur changement
  d'identification, contradiction owner/shared sans downgrade silencieux,
  binding fiche_model catalogue produits + contrat obligatoire non lié
  bloquant, capacité non représentée bloquante, en plus des scénarios D3
  existants (assistants, site, vues, registered/owner, template, isolation,
  concurrence, reprise, comptabilité). Qualification DeepSeek réelle finale
  locale synthétique : 1 appel réel `deepseek-flash` pour D3, prompt 1378 +
  completion 2596 = 3974 tokens mesurés, journal=budget/allocation=3974,
  rejeu sans appel/débit. Cumul D3 réel total (calibration antérieure incluse) :
  8 appels réels, complétions cumulées 17009 tokens, prompts connus 3820,
  minimum observé 20829 tokens (5 prompts de calibration antérieurs non
  journalisés après reset DB) ; aucune clé dans logs/archives.
- Réserves S3 conservées : PUT distant tardif après nettoyage et monopolisation
  des candidats du worker de récupération. Limites D3 inchangées : pas
  d'assets physiques/webhooks/secrets/records métier générés, média/webhooks/
  notifications signalés non couverts et bloquants, vues nécessitant mappings
  natifs signalés par les résolveurs, aucune installation/activation/plan/reçu/
  endpoint public/D4.

#### UI05-D3-DECISIONS-FIX — révision autoritaire, décisions structurées et suppression des heuristiques

- **A — Interprétation sans heuristique** : les heuristiques sémantiques/regex
  `confirmationsBlocked` de D3 sont supprimées. La compréhension des réponses
  libres (français/malagasy, négations, ambiguïtés) passe exclusivement par le
  LLM via D1 (`executeProjectAiAttempt`, phase `project_creation.answer`,
  tentative comptabilisée, clé de tentative dérivée du hash de réponse). Le
  serveur ne déduit jamais une décision depuis des mots-clés ; seul le LLM
  propose des `ProjectDecision` structurées, validées strictement contre les
  `resourceIntents` et fusionnées sans contradiction. Une réponse ambiguë peut
  produire `decisions=[]` et une question de suivi structurée à options
  `{id,label,decisions[]}` ; une réponse tardive dont la révision attendue est
  devenue obsolète est refusée en conflit sans écraser la révision plus récente
  (CAS PostgreSQL), tout en conservant le coût D1 de l'appel.
- **B — Contrat D2 décisions/resources** : le cadrage expose
  `resourceIntents` (refs logiques stables de type `model` ou
  `business_view`) et `decisions` (union discriminée fermée :
  `set_identification_mode` ciblée `surface page|widget`,
  `set_model_ownership` ciblée `modelRef`, `set_registration_policy`
  `approvalRequired`/`twoFactorRequired`, `set_profile_model` ciblée
  `modelRef`). Toute ref inconnue, cible invalide, opération supplémentaire,
  clé inconnue, doublon de cible ou contradiction est refusé. Les options de
  question sont structurées ; une sélection serveur
  (`selectProjectCreationOption`) envoie uniquement `questionId`/`optionId` +
  révision attendue, applique les décisions déjà persistées, recalcule
  critères effectifs et recommandations, invalide l'ancienne révision et crée
  une nouvelle révision proposée **sans aucun appel IA**.
- **C — Révisions autoritaires** : migration
  `0188_project_creation_revisions.sql` (`project_creation_revisions`, RLS
  tenant, privilèges runtime explicites, unicité du numéro de révision par
  session, unicité de la révision confirmée courante, unicité du hash de
  réponse). Chaque révision persiste cadrage effectif, `resourceIntents`,
  décisions, critères, recommandations, inventaire, provenance
  (`framing|structured_selection|free_text_answer|confirmation`), empreinte
  canonique et `source_answer_hash`. `frameProjectBrief` crée une révision
  proposée au lieu de figer les confirmations dans le parseur ; la confirmation
  exige une révision courante proposée, aucune question ouverte, toutes les
  propriétés des modèles déclarés (`decision.ownership_missing` sinon), et les
  protections registered/owner complètes (identification, registration policy,
  profil shared). Un rejeu de réponse libre identique (même hash) retourne la
  révision déjà produite (`replayed=true`) sans nouvel appel IA ; une révision
  obsolète sans rejeu exact est refusée. Les anciens cadrages stockés sans
  `resourceIntents`/`decisions`/révision sont rejetés (recadrage requis, aucune
  conversion heuristique).
- **D — D3 consomme la révision confirmée** : `GenerateProjectSpecInput` prend
  `revisionId` (plus de `framingRequestHash` ni de `confirmations` libres) ;
  `generateProjectSpec` charge côté serveur la révision confirmée courante via
  `ProjectCreationRevisionStore.getConfirmedCurrent(org, acteur, session,
  revisionId)` et refuse toute autre (`confirmed_revision_required`). Le hash
  de génération intègre id/numéro/digest de révision ; le prompt et l'assemblage
  utilisent critères effectifs, `resourceIntents` et décisions confirmées.
  L'identification de chaque canal provient de la décision ciblée ; les
  politiques d'approbation/2FA et le profil proviennent de leur décision
  confirmée. Le contrôle global `hasOwner` est supprimé : un projet peut
  mélanger plusieurs modèles `shared` et `owner` (ex. produits shared,
  commandes owner) tant que page registered + registration policy + profil
  shared sont confirmées. Chaque cible/valeur est vérifiée exactement dans la
  spec : propriété par `modelRef` (`decision_model_target_missing` /
  `decision_ownership_contradiction`), profil ciblé, et ressources générées
  exactement limitées aux `resourceIntents` confirmés (`resource_intent_not_covered`,
  `model_not_confirmed`, `business_view_not_confirmed`). Un brouillon
  contradictoire reste intact (aucune rétrogradation owner→shared) et produit
  `specValid=true`, `bundle` conservé, `status=blocked`, `coverage.complete=false`.
  Un changement d'identification/sécurité (ex. registered) recalculé par une
  nouvelle révision confirmée revalide le template chez D3
  (`selected_template_incompatible` si le template ne couvre plus le mode).
- **E — Couverture conservée** : capacités demandées, contrats obligatoires,
  ressources confirmées et décisions sont vérifiés ; une spec schéma-valide
  mais incomplète reste bloquante avec bundle conservé ; `resolved=false` et
  `readyToProvision=false` restent distincts ; le format portable
  `onir.project-bundle` v1, les résolveurs et `parseProjectBundle` sont
  inchangés. Approbation/2FA/profil/confidentialité restent exactement les
  valeurs confirmées ; toute modification de sécurité exige une nouvelle
  révision confirmée.
- **F — Tests et limites** : nouveaux tests PostgreSQL réels (runtime
  `onir_app` NOBYPASSRLS, fournisseur HTTP déterministe) : sélection
  structurée sans IA + invalidation/obsolescence + revalidation template ;
  réponses libres françaises et malagasy via LLM + ambiguïté avec question de
  suivi structurée + rejeu idempotent + conflit d'une réponse IA tardive avec
  coût comptabilisé ; vérification exacte multi-owner/shared sans `hasOwner`
  global, contradiction de propriété sans downgrade, cible/ressource manquante.
  Les tests D2 (13) et D3 (12) et D1 sont exécutés sur PostgreSQL réel ; aucune
  nouvelle qualification DeepSeek réelle n'est effectuée pour ce correctif, le
  test réel existant est adapté au contrat révision confirmée et reste gated.
  Limites inchangées : pas d'endpoint public, pas de création effective, pas de
  D4, pas d'extension générale de couverture, pas de publication/déploiement.
  Réserves S3 conservées : PUT distant tardif après nettoyage et monopolisation
  des candidats du worker de récupération.

### UI05-D3-COVERAGE-PREPARATION — clarifications complètes, cycle de vie et matrice capacités

- **A — Clarifications libres sur le contrat complet** : la réponse libre (FR/MG) ne se
  limite plus à `{decisions, followUp}` ni aux quatre opérations de décision. Le LLM produit
  une nouvelle proposition **complète** `ProjectFramingDraft` (`brief` + `framing`),
  réutilisant strictement `parseProjectFramingOutput` et l'inventaire autorisé. Il peut faire
  évoluer le brief (objectif, audience, capacités, ressources existantes, template préféré),
  les intentions, les `resourceIntents` (ajout/mise à jour de ressource et champs métier dans
  label/description), les critères, les décisions et les questions de suivi. Aucune
  heuristique sémantique n'est réintroduite. Un diff déterministe
  (`projectFramingChanges`) est persisté dans `provenance.changes` et exposé dans
  `ProjectFramingResult.changes` : tout ajout/modification/suppression d'un besoin, d'une
  ressource, d'un critère ou d'une décision est explicitement présenté avec `before/after`,
  marqué `previouslyConfirmed` lorsque la révision parente était confirmée, et doit être
  reconfirmé par une nouvelle révision. La révision parente et son historique sont conservés
  (`status=superseded`), jamais réécrits ; le parent est référencé (`parent_revision_id`) et
  la réponse conserve sa provenance D1 (`free_text_answer`, hash de réponse, coût).
- **B — Cycle de vie des révisions** :
  - Première révision : création avec `expectedRevision=null` acceptée uniquement en
    l'absence de révision courante (sauf rejeu du même `framingRequestHash`) ;
  - Recadrage : `frameProjectBrief` exige `expectedRevision` explicite, vérifie la révision
    courante avant l'IA et applique le CAS en persistance ; `origin=reframing`, parent et
    diff persistés ; une seconde demande avec une révision attendue obsolète est refusée
    (`ConflictError`), sans écraser la révision gagnante ;
  - Résultat D3 : `ProjectSpecGenerationResult.revision` associe `id`, `revisionNumber`,
    `canonicalDigest` et `current`. La révision est revérifiée avant de compléter/retourner un
    résultat ; si une révision plus récente l'a remplacée pendant l'IA, le résultat est
    conservé comme historique mais marqué `status=blocked`, `revision.current=false`, avec
    diagnostic `revision_not_current` — jamais présenté comme courant. Une génération avec un
    ancien `revisionId` est bloquée (`confirmed_revision_required`) avant tout appel IA ;
  - `unsupported` : refusé à la confirmation (`ValidationError`) et à la génération
    (`framing_refused`), sans appel IA ;
  - `partial` : confirmation uniquement avec acceptation explicite et exacte des
    fonctionnalités différées (`acceptedDeferred`, libellés `requested` correspondant à
    `unsupportedPromises`) ; acceptation persistée dans la révision
    (`0189_project_creation_revision_lifecycle.sql`, `deferred_accepted`). D3 refuse un
    cadrage partial non accepté (`deferred_features_not_accepted`) et expose les
    fonctionnalités acceptées en avertissements de couverture
    (`deferred_feature_accepted`) sans omission silencieuse. Les résultats D3 et la
    comptabilisation D1 historiques restent conservés.
- **C — Matrice exhaustive** : `docs/audits/UI05-D3-COVERAGE-MATRIX.md` documente, pour
  chaque capacité native ONIR-CMS (templates/paramètres/confidentialité/projet/canaux/
  identification/registered/owner/modèles/versions/données/assets/bindings fiche_model et
  business_view/vues/attachements/connaissances/médias/webhooks/notifications/IA/quotas/
  import-export/réutilisation/matérialisation), sa représentation `ProjectSpec`, la
  génération directe D3, la réutilisation de ressource existante, la validation/résolution
  native, la matérialisation effective, l'import/export, les limites/preuves et l'extension
  nécessaire. Elle distingue explicitement le contrat représentable de ce que le moteur sait
  réellement composer/matérialiser et sert d'arbitrage UI05-E/D4 ; aucune extension générale
  des capacités n'est implémentée dans ce lot.
- **D — Tests et limites** : tests PostgreSQL réels runtime `onir_app` NOBYPASSRLS et
  fournisseur HTTP déterministe : évolution complète FR/MG (champs métier, ressource,
  fonctionnalité, diff/provenance, confirmation), première révision unique + recadrage CAS +
  historique, unsupported confirm/génération refusés, partial acceptation exacte/persistée +
  warning D3 + partial non accepté bloqué, métadonnées de révision D3 et résultat obsolète
  pendant l'IA jamais présenté comme courant, en plus de la non-régression D1/D2/D3. Aucun
  nouvel appel DeepSeek réel n'est nécessaire ; le test réel existant reste gated. Aucun D4,
  aucune extension générale de couverture, aucune création effective, aucun endpoint public,
  aucune publication ni déploiement. Réserves S3 conservées : PUT distant tardif après
  nettoyage et monopolisation des candidats du worker de récupération.

### UI05-R1 — finalisation du moteur de composition (cadrage → provisioning)

- **Inventaire et réutilisation** : `loadProjectAuthorizedInventory` expose des
  références opaques (`res_<kind>_<hash>`) pour modèles, versions, vues,
  connaissances (modèle `connaissances`) et médias (modèles `photos`/`liens`),
  avec métadonnées bornées (champs, statuts, retrieval, ownership/scope,
  versions). Les définitions natives complètes restent côté serveur. D3 accepte
  `reuse: [{resourceRef, kind, key, role?}]` ; `resolveProjectDraftResources`
  charge la définition native, préserve ownership/scope/ACL, réécrit les alias
  logiques dans sources/vues/bindings/relations, refuse toute collision ou
  duplication et refuse explicitement la réutilisation de vue native. Le LLM ne
  réinvente pas une ressource existante.
- **Composition D3 étendue** (contrat interne, portable `onir.project-bundle` v1
  inchangé) : statuts natifs, relations `fiche`/`tableau_de_fiches` avec
  `subFiches` cohérents, retrieval explicite ou défaut natif résolu serveur,
  versions initiales sans retrieval dans l'historique (aligné résolveur),
  sources `dataSources.models` (y compris modèles connaissances/photos/liens
  réutilisés), vues DSL avec paramètres dynamiques/runtimeDefaults/joins
  déclaratifs/orderBy/limit/visualisation, `project.channels` page+widget
  (activation, thème, widgetConfig), `project.templateParams`, `project.ai`
  (`inherit` ou `preferred` preset/modèle/required), confidentialité et
  registration/owner/profile existants. Les secrets, fichiers physiques et
  données métier réelles ne sont jamais inventés par le LLM ; les quotas ne sont
  pas composés (permissions/décisions utilisateur).
- **Adaptateur matérialisation** : correction de
  `materialize-project-final-plan.ts` pour valider les paramètres d'attachement
  à partir des définitions compilées de la vue (`view.definition`) et préserver
  les paramètres du plan de vue ; la chaîne native
  (`resolveProjectFinalPlan` → plan/reçu → `commitFinalProjectPlan` →
  `materializeProjectFinalPlanInTransaction`) crée réellement les projets
  inactifs, modèles, vues, attachements et bindings.
- **Qualification locale réelle** :
  `tests/integration/project-r1-scenarios.test.ts` exécute S1 Boutique,
  S2 Assistant d'entreprise, S3 Observabilité et S4 Projet hybride jusqu'au
  provisioning PostgreSQL réel (runtime `onir_app` NOBYPASSRLS, fournisseur IA
  déterministe) et vérifie les ressources/configurations créées, la
  réutilisation sans doublon, les bindings/vues, la sécurité owner/registered et
  la conservation des données natives. Aucun nouvel appel DeepSeek réel.
  Non-régression D1/D2/D3, unitaires, lint, typecheck et build.
- **Différé / limites** : webhooks désactivés + slots de secrets, assets et
  données synthétiques facultatives, réutilisation de vue native, sources
  legacy hors `dataSources.models`, notifications/générateur de templates/UI
  publique/D4/publication/déploiement restent hors R1 et documentés dans
  `docs/audits/UI05-D3-COVERAGE-MATRIX.md` et
  `docs/audits/UI05-R1-PASSATION.md` pour arbitrage produit. Réserves S3
  conservées (PUT distant tardif après nettoyage, monopolisation des candidats
  du worker de récupération), traitées séparément.

### UI05-R2 — intégration complète du moteur de création IA (backoffice + orchestration)

- **Orchestration applicative** : `src/application/use-cases/project-creation/project-creation-orchestrator.ts`
  expose `createProjectCreation`, `getProjectCreation`, `answerProjectCreation`,
  `selectProjectCreation`, `confirmProjectCreation`, `composeProjectCreation`,
  `resolveProjectCreation`, `commitProjectCreation`. Ports :
  `ProjectCreationFlowStore` ; adaptateur : `pgProjectCreationFlowStore`
  (migration `0190_project_creations.sql`) ; wiring :
  `src/infrastructure/project-creation/container.ts`. Les fonctions existantes
  D2/D3/C3 sont réutilisées sans reconstruction ; la session de composition est
  `flow.id` (UUID serveur) et reste distincte de la session d'authentification.
- **Cycle de vie persistant** : `project_creations` persiste demande, statut,
  révision (id/numéro/digest), génération canonique, rendu (natif/template),
  template sélectionné, base/plan de résolution, choix, clé d'idempotence de
  commit et projet créé. Toutes les requêtes sont tenant/acteur-scopées (RLS +
  filtres). Création idempotente par clé `Idempotency-Key` (ou hash de demande),
  reprise après réponse perdue/reload via GET, rejeu de réponse libre D1 et CAS
  de révision existants. Un double clic de commit réutilise la même clé
  d'idempotence serveur et ne crée jamais un second projet.
- **Rendu natif ou template** : `generateProjectSpec` accepte l'absence de
  `selectedTemplate` (rendu natif ONIR-CMS sans faux template/manifeste) ; le
  rendu natif est explicitement proposé par l'orchestrateur lorsque les canaux
  le permettent (page, sans contrat de template, capacités compatibles) ;
  widget sans template reste refusé (`widget_template_required`). D2 continue
  d'exposer les recommandations avec leurs états distincts (installé,
  installation autorisée, permission requise, package absent, incompatible) ;
  aucune installation implicite, aucun Starter imposé.
- **API backoffice** : routes fines sous `/api/project-creations`
  (`POST/GET`, `[id] GET`, `answers`, `select`, `confirm-revision`, `compose`,
  `resolve`, `commit`) ; authentification `requireUser`, permissions
  `links:create`/`project:read`/`project:write`, contrôle cross-site, corps
  borné, erreurs assainies. Le navigateur ne fournit jamais de bundle, de
  provenance ni de plan : résolution et commit reconstruisent le bundle depuis
  la génération canonique persistée et la révision confirmée courante.
- **Droits distincts IA/import** : `commitFinalProjectPlan` utilise
  explicitement `bundle_import` (externe ⇒ `links:import`) ou `ai_creation`
  interne (pas de `links:import`) ; le parcours R2 utilise `ai_creation`.
  Matrice RBAC inchangée ; politiques RLS inchangées.
- **Réutilisation et provenance serveur** : D3 expose
  `reusedResources` (ref opaque, alias, ref portable, identité native, clé,
  version, empreinte, intention `reuse`). L'orchestrateur persiste ces faits
  dans `project_creation_reuse_provenance` (distinct du bundle portable).
  `revalidateCommitFacts` est exécuté DANS la transaction sérialisable du
  commit (hook `revalidateCommit`) : révision confirmée courante + digest +
  génération + chaque ressource native (existence, clé, version, empreinte
  définition/retrieval/ownership/scope/ACL) sont revérifiés ; toute
  suppression/remplacement/modification provoque un conflit explicite, sans
  fallback reuse→create ni extension ACL.
- **Confirmation et création** : le plan final est reconstruit depuis la
  génération persistée ; la confirmation native reste liée au contexte
  authentifié et au plan exact ; le projet est créé inactif, l'activation reste
  explicite par les mécanismes existants. L'interface `/projets/nouveau`
  (composant `ProjectCreationWizard`) remplace l'entrée « Créer avec l'IA »
  depuis `/liens` et `AssistantWidget` ; parcours en 3 étapes A/B/C, réponses
  libres/choix FR-MG, options de templates et rendu natif, acceptation
  explicite des fonctionnalités différées, choix restants, récapitulatif du
  plan réel, confirmation explicite et accès configuration/test/activation ;
  aucune règle métier/JSON/DSL/hash/diagnostic interne dans React.
- **Qualification** : tests PostgreSQL réels orchestrateur (assistant simple
  rendu natif jusqu'à création, garde de réutilisation modifiée sans fallback)
  ajoutés à `tests/integration/project-r1-scenarios.test.ts` ; non-régression
  D1/D2/D3/R1, tests unitaires, lint, typecheck, build. La recette Chromium
  complète et les captures desktop/mobile clair/sombre restent à exécuter dans
  l'environnement Next+PostgreSQL jetable (voir rapport R2 : BLOCKED
  environnemental, non livré comme PASS).
- **Limites conservées** : pas de R3/R4, pas de capacités différées R1
  fictives (webhooks/secrets/assets/vues natives réutilisées/notifications),
  pas de publication npm ni déploiement ; réserves S3 et BFCache conservées.

### R2 — Continuité transactionnelle du parcours (correctif b25d40ca)

Le parcours applicatif possède une version opaque serveur (migration 0191).
Le navigateur confirme la version réellement revue, sans fournir de bundle ou
de plan autoritaire. Les mutations utilisent un CAS; le commit reverrouille
cette version, le plan, la révision et l'intégralité des preuves de
réutilisation. Le résultat du parcours est finalisé dans la transaction
du journal natif, supprimant la fenêtre où le projet pouvait exister sans
résultat de parcours. La reprise est actor/tenant-scopée et la confirmation
reste liée à la session authentifiée courante. Le contrat portable v1,
les droits natifs et les protections C3 restent inchangés. Voir la passation
UI05-R2 pour les preuves et les limites de qualification.

### UI05-R3 — Export/import portable (projecteur natif courant)

- Export `POST /api/links/[id]/export/project` : projection `onir.project-bundle`
  v1 depuis snapshot natif `REPEATABLE READ READ ONLY` tenant
  (`withBundleReadSnapshot`, repositories transactionnels), sans dépendance aux
  tables R2 (`project_creations`/`project_spec_generations`). Réutilise les
  projecteurs historiques avec options explicites (`allowOwner`/`allowRegistered`)
  sans modifier le refus V1 registered ; empreinte manifeste native ; vues,
  attachements et bindings lus par identifiants/scope natifs rattachés au lien.
- Import `POST /api/project-bundles/commit` : `route="bundle_import"` forcée,
  plan/reçu via `/api/project-bundles/plan/final`, aucune activation automatique.
- Guide agent externe : `docs/project-bundle-v1-format.md`.
- Qualifié sur PostgreSQL réel : export natif puis import dans un second tenant
  pour S1/S2/S3/S4 (hors tables R2), export d'un projet importé et d'une vue
  modifiée après création. Limites restantes : records/assets/packages, UI
  import/export projet et projets strictement manuels non couverts séparément.
  Réserves S3/BFCache conservées.

## R4 — finalisation de la portabilité `onir.project-bundle` v1

- **Projection d’export native complète** : `readProjectBundleExport` réutilise
  les primitives natives V1 sans créer de second moteur. Options explicites :
  `includeRecords` + `selections` (fiches `shared` uniquement), `includeAssets`
  (présentation), `includeRecordAssets` (`fiche_resource`), `includeTemplatePackages`
  (archive), préférence IA et webhooks en slots. Les sources legacy reflètent
  l’état natif courant et les identités de templates utilisent l’identité native
  exacte. Toute omission est annoncée en diagnostic ; les sélections legacy non
  résolvables sont refusées, jamais désactivées silencieusement.
- **Transport ZIP projet** : `POST /api/links/[id]/export/project` accepte
  `transport: "archive"` et produit un ZIP nu `project.json` + assets vérifiés.
  `POST /api/project-bundles/commit` accepte l’enveloppe binaire (métadonnées
  commit + ZIP) et transmet les octets vérifiés au provisioner existant
  (`commitFinalProjectPlan` + `supplied`), avec le même journal physique,
  rollback, compensation stockage et idempotence. Aucun pipeline parallèle.
- **UI entrepreneur** : export depuis `/liens/[id]/exporter` avec format projet
  portable (structure seule par défaut, options données/assets/packages) ;
  import `/liens/importer` avec détection automatique du contrat projet et
  compatibilité historique V1 ; wizard IA pointant vers la réutilisation.
- **Agents externes et documentation** : contrat et archive documentés,
  schéma public `/api/project-bundles/schema`, exemples valides site / assistant
  / suivi métier, skill `onirtech-project-bundle` (`/project-bundles/SKILL.md`).
- **Sécurité préservée** : `links:import` obligatoire pour tout bundle externe,
  droits natifs par opération, RLS, confirmation liée session/plan, Webhooks et
  projet créés inactifs, aucun téléchargement/installation implicite, refus
  explicite de toute perte de politique `registered`/`owner`.

### Création IA · Visuels et revue des choix

Pour un site vitrine, demander un logo ou une bannière ne doit ni imposer une ancienne photothèque ni créer un modèle de données. Un visuel fixe utilise un paramètre déclaré du modèle visuel. Une image variable relève des champs des fiches et des contrats de données effectivement liés. La préparation ne produit aucun fichier.

- Le cadrage initial et les réponses libres utilisent la même liste de capacités composables. L’adaptateur des anciennes valeurs structurées transforme `media` en indication de présentation et retire le critère technique homonyme du seul cadrage IA. Il conserve les exigences explicites de paramètres, contrats, modèles et accès. Le SDK, le catalogue partagé et les imports conservent leurs capacités natives.
- Les webhooks et notifications automatiques ne sont pas composés par ce parcours. Les demandes mixtes nécessitent une acceptation explicite des fonctions différées. Une demande entièrement irréalisable reste refusée. Aucune détection par mots-clés.
- Un ancien parcours concerné propose « Actualiser mon cadrage ». La sélection vérifie le propriétaire, l’état et la révision. Une nouvelle proposition conserve les décisions et invalide l’ancienne composition. Aucun appel IA à cette étape. L’utilisateur confirme à nouveau les limites, choisit le rendu et lance la composition tarifée selon les règles habituelles.
- Le récapitulatif du parcours IA reprend seulement le modèle déjà installé et choisi à version identique, la route de réponse héritée et les sources historiques exactement inactives, quand le serveur propose l’action unique correspondante. Les choix restent complets pour la reconstruction du plan. Une installation, une exposition de données ou une configuration spécifique restent explicites. La création inactive requiert toujours une confirmation.
- Le champ obligatoire `legacySources` du format projet v1 reste renseigné. Aucun changement du format d’échange, des données existantes ou des autorisations d’import.

Tests de référence dans `tests/project-creation-capabilities.test.ts`, `tests/project-ai-summary.test.ts`, `tests/project-final-plan.test.ts` et les suites PostgreSQL R1 et D3.

### UI05 — stabilisation de la création IA (A2DM, missions A→D)

Décisions et preuves acquises sur la base `b476d61c` (commits `6cf4720c`,
`bc31a71c`, `532c6b11`, `ccaabaf6`, correctif `b6c38895`) :

- Le contrat envoyé au modèle (`spec-instructions.ts`) est dérivé des constantes
  natives et d'un exemple validé par le parseur réel ; les clés de statut sont
  `^[a-z0-9_]+$` avec exactement un `isDefault: true`, jamais de remplacement
  silencieux de `default`. Les erreurs de statuts exposent code/path/cause
  structurés tout en conservant les messages publics existants.
- `parseProjectSpecGenerationDraft` sépare modèles déclarés/valides/invalides/
  ambigus et produit des diagnostics `root`/`dependent` avec chemins JSON réels ;
  un modèle non déclaré reste bloquant et une seconde erreur indépendante n'est
  pas effacée. La réparation ne transmet que les causes racines réparables.
- Le contexte IA du template projette la version sélectionnée exacte : contrats
  autorisés (fournisseur, version, inputs, collection, champs requis/types,
  structure imbriquée) et paramètres récursifs bornés, sans valeur de fiche ni
  référence locale privée. Aucune troncature JSON : dépassement = diagnostic
  explicite avant appel. Les défauts de paramètres restent appliqués côté
  serveur ; un paramètre omis conserve le rendu initial.
- La couverture (`spec-coverage.ts`) exige le formulaire natif `modelForm` pour
  `lead_capture`/`data_collection` (une capacité `data` seule ne prouve pas la
  collecte), fournit une preuve par capacité (surface, ressources, contrats) et
  sépare les causes réparables par brouillon des insuffisances de template ou
  choix locaux. Un écart de template ne déclenche aucun nouvel appel IA.
- Un espace de travail privé versionné et borné (`spec-workspace.ts`) conserve
  le meilleur candidat admissible selon un classement déterministe
  (admissibilité, décisions protégées, étapes, causes, non-régression), sans
  jamais accepter un JSON malformé ni un secret. Le formulaire de correction
  reçoit un objet structuré complet (ou une cible ciblée), jamais l'extrait
  tronqué à 12 000 caractères ; `boundedRepairExcerpt` reste limité à la
  présentation expurgée.
- La migration additive `0196_project_spec_recovery.sql` ajoute l'état de
  travail privé, la version, la dernière activité, l'exécution propriétaire, le
  tour, le résultat précédent et la corrélation des tentatives (run/attempt/
  occurred_at, unicité d'exécution+séquence). RLS et privilèges `onir_app`
  restent inchangés ; aucune réécriture des lignes historiques. L'application
  précédente tolère le schéma 0196 (colonnes additives/defaults) ; la nouvelle
  application exige la migration avant déploiement.
- Le brouillon privé est supprimé lors d'une finalisation `spec_valid`,
  conservé pour une reprise explicite sur échec/blocage, jamais admis dans le
  plan ou le commit avant validation complète. Un résultat conforme ou déjà
  utilisé pour créer un projet n'est jamais rouvert.
- La réparation ciblée (`spec-repair.ts`, `repair-project-spec.ts`) n'accepte
  qu'une commande interne typée (`replace_model_statuses`, `add_fiche_binding`)
  sur une copie du candidat, avec contrôle strict des clés, doublons, clés
  dangereuses, cible et modifications non sollicitées ; les valeurs de sécurité,
  d'accès, d'installation ou de politique ne sont jamais modifiables par ce
  chemin.
- La politique d'arrêt pure (`spec-retry-policy.ts`) distingue acceptation,
  réparation ciblée, choix utilisateur, absence de progrès, budget, troncature
  explicite et incertitude. Un motif de longueur fournisseur n'est jamais
  complété ni régénéré intégralement automatiquement ; un plafond sans motif
  avec JSON invalide est signalé « troncature possible » ; un JSON valide au
  plafond avec fin normale est validé sans appel supplémentaire ; quota,
  permission, révision périmée, sélection ou débit incertain n'entraînent aucun
  appel supplémentaire. Les ADR-0203 et 0204 fixent le maximum par cycle manuel
  (3, 5 ou 8 essais). La composition conserve sa limite de sortie de 12 000
  tokens sauf configuration explicite. Les quotas de tokens restent cumulatifs.
- L'export de journal n'expose plus de brouillon privé, d'extrait brut, de
  prompt/instruction, de jeton ou d'identifiant de session d'authentification ;
  les usages D1 sont corrélés par identifiants (jamais par proximité horaire),
  avec distinction des usages sans diagnostic détaillé, des corrélations
  historiques inconnues et de la troncature d'export (`eventsIncomplete` calculé
  après limite).

Réserves maintenues : Natural World 1.3.0 réel non testé localement (fixtures
synthétiques explicitement étiquetées), administration non représentée =
non prouvée, fournisseur externe/coûts monétaires réels non mesurés, recette
visuelle navigateur et validation préproduction réservées à Rino. Détail et
comparatif mesuré dans [CREATION-IA-A2DM.md](../audits/CREATION-IA-A2DM.md).
