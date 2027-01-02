# Catalogue de recommandations — ADR-0198, UI05-B2

Le besoin exprimé par l'utilisateur et les capacités réelles d'un template sont
deux choses différentes. ONIR-CMS privilégie les interfaces généralistes,
paramétrables et réutilisables. Un template spécialisé reste possible. Aucun
secteur, type de projet ni libellé marketing ne constitue une autorisation ou
une preuve de compatibilité.

## Manifeste (extension optionnelle du format v1)

```json
{
  "recommendation": {
    "scope": "generalist",
    "orientations": ["assistant", "website", "business-monitoring"],
    "useCases": ["Catalogue de produits", "Espace client"],
    "audiences": ["Clients", "Collaborateurs"],
    "keywords": ["Catalogue", "Consultation"]
  }
}
```

- `scope`: `generalist` ou `specialized`. Pour `specialized`, préciser au moins
  un usage (`useCases`) ou secteur (`industries`).
- Orientations, usages, secteurs, publics, mots-clés sont facultatifs. Plusieurs
  orientations et secteurs sont possibles. Les libellés restent indicatifs.
- Chaque liste textuelle : au plus 12 libellés distincts (casse ignorée), de 1 à
  120 caractères, sans espaces périphériques ni caractères de contrôle ASCII.
  Les trois orientations sont des valeurs distinctes et fermées. Pas de champ
  supplémentaire, URL de package, instructions IA ou capacités inventées.
- En l'absence de `recommendation`, aucun défaut n'est inventé : le manifeste,
  son empreinte et les parcours manuels historiques ne changent pas.
- La compatibilité technique s'appuie exclusivement sur le manifeste importé :
  `compatibility.hostProtocol`, `ui`, `capabilities`, `identificationModes`,
  `params`, `data.contracts`. Les valeurs des paramètres, les schémas/inputs,
  les droits et bindings locaux seront vérifiés par le futur résolveur.

Le SDK **dans ce dépôt** conserve les champs optionnels dans `defineManifest`,
et les deux CLI valident et empaquettent les métadonnées. Les versions npm
déjà publiées ne sont pas modifiées par ce lot. Pour une ancienne version du
SDK, on peut ajouter le bloc JSON au manifeste produit (avant validate/pack),
sans le supposer accepté par son helper TypeScript. Ne pas modifier le
scaffold pour dépendre d'une API npm non publiée.

## `supportedUsecase` (ADR-0209)

Champ optionnel du manifeste, distinct de `recommendation.orientations` : tableau
non vide de 1 à 3 valeurs fermées et distinctes `website`, `ai_assistant`,
`observability`. Absent, il est normalisé à `["ai_assistant"]` à la validation et
à la lecture ; aucun fallback vers `recommendation.orientations`. Il est
descriptif et sert uniquement de filtre de proposition en création manuelle
(`website` → `website`, `assistant` → `ai_assistant`, `business-monitoring` →
`observability`) ; la compatibilité technique reste portée par les contrats
natifs. La duplicité temporaire avec `recommendation.orientations` est assumée,
la création par IA n'est pas modifiée et le nettoyage de l'ancien bloc reste une
dette ultérieure. Un manifeste legacy sans `supportedUsecase` reste valide.

## Quatre dimensions séparées

| Dimension | Source de vérité |
|---|---|
| Connaissance | Manifeste importé/validé, descripteur uniquement, ou manifeste non résolu |
| Disponibilité | Assignation organisation, package plateforme importé non assigné, descripteur sans package, indisponible |
| Compatibilité | Précontrôle technique de la version exacte, santé persistée, critères explicites |
| Autorisations | Session active et RBAC existant : list / install / create distincts |

Un descripteur ne contient pas de package, d'UUID local, d'empreinte de manifeste
ou de capacité technique attestée. Un template privé ne devient jamais une
entrée plateforme. Les versions désactivées restent lues pour expliquer leur
état (pas de sélection). L'assignation porte sur le template, pas sur une
validation implicite de toutes ses versions. Sans critères, la compatibilité reste inconnue.
Avec critères, `healthStatus=unknown` signifie « non testé ». Le diagnostic
`version_health_unknown` est informatif. Le choix reste explicite, sous réserve
des droits et des contrôles de compatibilité. Une erreur de santé reste bloquante.
L'état `verified_manifest` signifie que la forme du manifeste stocké, l'identité
et les colonnes d'import sont cohérentes, **pas** que les assets ont été
retéléchargés, exécutés, ni qu'une instance de projet a été validée. Un état
`compatible` signifie seulement que les critères fournis sont satisfaits
par le manifeste et la santé persistée ; il ne certifie pas le rendu.

L'existant reste intact : nouvel import plateforme assigné selon la politique
actuelle ; import privé réservé à l'organisation ; nouvelle version ne
réinstalle pas un template désinstallé. Aucune découverte externe automatique.

## Registre plateforme connu sans package

Migration additive 0179 : registre global de descripteurs destinés à être
publiques pour les organisations autorisées à consulter les templates.
Historique append-only par (publisherId, key, version), auteur et date.
Le rôle runtime lit ; le rôle plateforme publie via le superadmin et ne peut
ni mettre à jour ni supprimer une révision. Aucun descripteur privé, ni secret,
ni contenu client ne doit y être enregistré. Pas d'URL de téléchargement.
Ce lot fournit l'API d'administration, pas un écran de gestion.

- `GET /api/visual-templates/catalog-descriptors` : superadmin, dernières
  révisions, y compris les retraits.
- `POST /api/visual-templates/catalog-descriptors` : superadmin, pool plateforme
  explicitement configuré, création/révision/retrait, concurrence par CAS
  `expectedRevision`. Une publication initiale utilise 0 ; pour réviser ou
  retirer, relire la révision actuelle et la fournir. 201 succès, 409 conflit,
  400 données invalides, 403 rôle insuffisant. Retrait via `active:false` sans
  effacer l'historique.

```json
{
  "publisherId": "onirtech",
  "key": "interface-future",
  "version": "1.0.0",
  "name": "Interface personnalisable",
  "description": "Assistant et espace client",
  "expectedRevision": 0,
  "active": true,
  "recommendation": {"scope":"generalist","orientations":["assistant","website"]}
}
```

Le package plateforme réellement importé pour cette identité exacte supplante
le descripteur, même s'il est en erreur/désactivé. Aucun remplacement silencieux
par une autre version ; une collision d'éditeur est bloquante.

## Lecture par organisation (aucun appel IA)

- `GET /api/organization/visual-templates/recommendations` : inventaire, pas de
  critères, compatibilité non certifiée.
- `POST /api/organization/visual-templates/recommendations` : lecture avec
  précontrôle technique (pas de mutation). Permission `visualtemplates:list`.
  Organisation uniquement issue de la session ; aucun ID tenant dans le body.

```json
{
  "surface": "page",
  "identificationMode": "registered",
  "requiredCapabilities": ["messages", "data"],
  "requiredParams": [{"key":"title","type":"string"}],
  "requiredContracts": [{"key":"sales","version":1,"provider":"business_view"}]
}
```

Réponse `{entries:[...]}`, statuts conformes au contrat UI05-B1,
`selectable` (précontrôle installé + compatible + droit de création),
`installationAllowed` (package disponible, pas d'incompatibilité démontrée,
droit d'installer), diagnostics, provenance, métadonnées et identité de version.
Les entrées sans manifeste ont `technical:null`.
Les critères sont fermés, bornés et comparés exactement ; aucun accès aux
sources privées, données métier, paramètres réservés ou secrets. Si une version
n'annonce pas un mode d'identification, la recommandation est conservatrice :
les fallbacks natifs existants restent possibles dans les parcours manuels.

## Hors lot

Pas de classement LLM ni heuristique, pas de modification des écrans du
catalogue/installateur, pas de choix automatique, pas de résolveur, aucune
création de projet et aucun appel/token IA. Les anciennes règles d'import
V1, y compris le refus registered, sont inchangées. Ne pas présenter UI05-B2
comme la qualification du moteur de création. Le risque historique sur les
routes publiques d'assets/frames (audit UI05-A) est distinct, non corrigé ici.
Qualification PostgreSQL et HTTP sur environnement jetable avant acceptation.
