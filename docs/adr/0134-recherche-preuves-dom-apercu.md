# 0134. Recherche intelligente de preuves dans le DOM de l’aperçu

- **Statut** : Proposé
- **Date** : 2026-12-02
- **Référence** : ADR-0128, ADR-0131, ADR-0133.
- **Complète** : ADR-0133.

## Contexte

L’agent doit vérifier qu’une modification déclarative a réellement produit un
effet dans l’aperçu.

Deux approches existent :

1. un contrat d’identité de rendu, où chaque entité expose un identifiant DOM
   stable ;
2. une recherche d’évidence dans le DOM réel de l’aperçu, sans modifier le
   template.

L’approche 1 est fiable quand elle est disponible, mais elle suppose une
coopération du template.

L’approche 2 est utile pour les anciens templates et les rendus partiellement
structurés. Elle ne doit pas être un simple `querySelector` arbitraire : elle
doit fonctionner comme une recherche d’agent.

## Décision

Ajouter une couche générique de **recherche d’évidence DOM** dans l’aperçu.

Cette couche est un fallback et un enrichissement de la validation. Elle ne
remplace pas le diff des valeurs ni le contrat d’identité.

## Principe

```text
diff des variables
→ extraction des traces exploitables
→ recherche dans le DOM
→ candidats
→ contexte parent/enfant
→ reranking LLM si ambiguïté
→ vérification DOM
→ statut de confiance
```

Cette approche s’inspire des agents de code : ils ne devinent pas le fichier,
ils cherchent, lisent le contexte et confirment.

## Sources de traces

À partir du diff, produire des traces :

```text
valeur exacte
valeur normalisée
couleur hexadécimale / RGB
unité numérique
identifiant
texte
URL
attribut
propriété CSS
```

Exemples :

```text
global_theme.background : #f2efe8
→ #f2efe8
→ rgb(242, 239, 232)
→ background-color

block.title : "Communauté"
→ Communauté
→ communauté

action.target : https://facebook.com
→ facebook.com
```

## Stratégies de recherche

Ordre de priorité :

1. ID de configuration dans le DOM ;
2. `data-onir-id` / `data-id` / `data-*` ;
3. attribut exact ;
4. texte exact ;
5. valeur de style calculé ;
6. texte normalisé ;
7. contexte structurel parent/enfant.

L’ID reste le meilleur ancrage.  
La recherche textuelle est le fallback.

## Index DOM

Construire un index ciblé, pas un dump complet systématique :

```ts
type DomEvidence = {
  path: string;
  tag: string;
  id: string | null;
  attributes: Record<string, string>;
  text: string;
  styles: Record<string, string>;
  parentPath: string | null;
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
};
```

L’index doit parcourir :

- `document` de l’iframe ;
- Shadow DOM ouvert ;
- éléments ;
- attributs ;
- nœuds texte ;
- styles calculés pertinents ;
- variables CSS utiles.

Les styles calculés doivent être lus avec `getComputedStyle`, pas seulement
via `outerHTML`.

## Candidats multiples

Si la recherche retourne plusieurs résultats :

```text
querySelectorAll / TreeWalker
→ candidats
→ contexte de chaque candidat
→ reranking LLM
```

Chaque candidat envoyé au LLM contient :

```text
chemin DOM
tag
id
attributs
texte
styles
parent
enfants proches
```

Le LLM choisit un candidat parmi ceux fournis.  
Il ne fabrique pas une preuve et ne fournit pas de sélecteur CSS arbitraire.

## Développement du contexte

Pour chaque candidat :

```text
parent
grand-parent
frères et sœurs
enfants
texte environnant
```

C’est l’équivalent de lire le fichier autour de la ligne trouvée dans un agent
de code.

## Vérification

La présence seule ne suffit pas.

Vérifier :

```text
existe
visible
unique ou contextualisé
texte attendu
attributs attendus
styles calculés attendus
rapport avec la cible
diff avant / après
```

## Statuts de confiance

```text
verified   : ID fiable ou preuve DOM forte
probable   : plusieurs signaux concordants
ambiguous  : plusieurs candidats ou contexte incertain
not_found  : aucune trace exploitable
```

`ambiguous` doit déclencher :

```text
reranking LLM
puis validation utilisateur si nécessaire
```

`not_found` ne doit pas produire un faux succès.

## Garanties et interdictions

- Aucun sélecteur CSS fourni par l’utilisateur ou le LLM n’est exécuté.
- Le `querySelector` reste dans le code de confiance.
- La recherche est en lecture seule.
- Aucune modification du template n’est requise.
- Le Shadow DOM fermé et les iframes cross-origin sont des cas non supportés.
- Une recherche DOM n’est jamais une preuve absolue.
- Un résultat ambigu ne doit pas être marqué `satisfied` sans confirmation.

## Couplage

Cette couche ne doit pas contenir :

```text
onirtech-template-puzzle
data-onirtech-ready
header
main
```

Elle utilise uniquement des APIs DOM génériques :

```text
document
element
shadowRoot ouvert
querySelectorAll
TreeWalker
getComputedStyle
```

L’accès à la racine de l’iframe reste fourni par un adapter ou un accès
générique à la prévisualisation.

## Intégration

### Application

- `PreviewEvidenceSearch` : recherche et classement ;
- `DomEvidenceIndex` : index DOM ciblé ;
- `PreviewCandidate` : candidat et preuves ;
- `PreviewEvidenceOutcome` : statut de confiance.

### Vérification

Le vérificateur reçoit :

- diff ;
- traces ;
- candidats ;
- contexte ;
- styles calculés ;
- statut de confiance.

### UI

Afficher :

- cible ;
- candidats ;
- raison du choix ;
- chemin DOM ;
- extrait de contexte ;
- statut `verified` / `probable` / `ambiguous` / `not_found`.

## Tests attendus

- ID unique trouvé ;
- ID absent ;
- texte unique ;
- texte multiple → candidats → reranking ;
- couleur CSS calculée ;
- valeur normalisée ;
- Shadow DOM ouvert ;
- Shadow DOM fermé ;
- iframe inaccessible ;
- aucun faux succès sur `ambiguous` ;
- aucun sélecteur arbitraire exécuté ;
- aucune dépendance à un nom de composant template.

## Conséquences

### Positives

- Fonctionne sans modification du template ;
- améliore la vérification des anciens templates ;
- exploite les traces réelles du rendu ;
- gère les cas ambigus avec contexte ;
- reste générique et sans couplage alpha.

### Points de vigilance

- Coût de l’index DOM si mal ciblé ;
- faux positifs textuels ;
- styles non présents dans le HTML brut ;
- Shadow DOM fermé ;
- iframe cross-origin ;
- nécessité de normaliser les valeurs ;
- nécessité de conserver une validation utilisateur sur les cas ambigus.

## Conclusion

```text
Le diff dit ce qui devait changer.
L’ID dit où regarder en priorité.
La recherche DOM retrouve les traces.
Le contexte confirme le candidat.
Le LLM arbitre les ambiguïtés.
L’utilisateur valide les cas incertains.
```

Cette approche est une recherche d’évidence, pas une preuve absolue. Elle est
générique, exploitable sans modification de template, et suffisamment structurée
pour être fiable lorsque le DOM de l’aperçu est accessible.

## Amendement — filtrage des ancêtres et contraintes de cible

### Ancêtre ≠ second candidat

Un ancêtre qui contient la même preuve qu’un descendant ne doit pas être
conservé comme candidat concurrent.

Exemple :

```html
<section class="hero">
  <div class="hero-copy">
    <h1>Perf alpha test</h1>
  </div>
</section>
```

Avec une recherche textuelle naïve :

```text
h1
div.hero-copy
section.hero
```

Les trois contiennent le même texte.

Décision :

```text
h1 → candidat
div.hero-copy → contexte
section.hero → contexte
```

Règle :

- même preuve et relation ancêtre/descendant → garder le descendant comme
  candidat ;
- conserver les ancêtres comme contexte ;
- ne pas produire une fausse ambiguïté.

### Le contexte parent reste obligatoire

Les ancêtres sont indispensables pour certains objectifs :

```text
le fond doit couvrir la section
le bouton doit être aligné à droite
le contenu ne doit pas déborder
le header doit rester visible
```

Dans ces cas, il faut conserver :

- parents ;
- bounding boxes ;
- styles calculés ;
- overflow ;
- position ;
- relations de contenance.

Le parent peut devenir la cible réelle si l’objectif ou la propriété le
désigne.

### Contrainte de cible

Un candidat ne doit pas être retenu uniquement parce qu’une valeur ou un texte
correspond.

Exemple incorrect :

```text
Objectif : header en vert
Candidat trouvé : button
Raison : le bouton a une valeur verte
```

Le bouton peut hériter d’une couleur du thème sans être la cible du header.

Un candidat doit satisfaire des contraintes de cible :

```text
1. entité explicite : block / page / region / action
2. ID explicite
3. scope collection / chemin
4. type ou rôle attendu
5. appartenance à une région ou à un ancêtre attendu
6. propriété ou style ciblé
7. géométrie pertinente
```

Le texte ou la valeur n’est qu’un signal secondaire.

### Règles de rejet

Un candidat peut être rejeté si :

- il est hors du scope déclaré ;
- il n’appartient pas à la région cible ;
- son type ne correspond pas à la cible ;
- il correspond à une valeur héritée mais pas à la propriété cible ;
- il est visuellement hors de la zone concernée ;
- il ne touche pas la propriété ou l’entité attendue.

### Statuts

```text
verified   : cible + preuve + contexte compatibles
probable   : cible plausible + preuve forte
ambiguous  : plusieurs cibles possibles
not_found  : aucune cible compatible
```

Un candidat hors scope ne doit jamais être `verified`.

## Limites techniques connues — non traitées dans cette itération

Les points suivants sont identifiés mais volontairement laissés hors du
périmètre immédiat.

### 1. Contraintes de cible non encore appliquées

Un candidat peut encore être retenu sur une simple correspondance de valeur ou
de texte, sans vérifier suffisamment :

- l’entité cible ;
- la région attendue ;
- l’ancêtre attendu ;
- le type ou le rôle de l’élément ;
- la propriété réellement concernée ;
- la géométrie.

Exemple connu :

```text
Objectif : header en vert
Candidat : button vert
```

Le bouton ne doit pas être considéré comme une preuve du header simplement
parce qu’il partage la valeur verte.

### 2. Déduplication des ancêtres non encore appliquée

Un texte unique peut apparaître sur plusieurs niveaux :

```text
h1
div.hero-copy
section.hero
```

La règle “garder le descendant, conserver les ancêtres comme contexte” est
documentée mais pas encore implémentée dans le classement.

Conséquence actuelle :

```text
un seul contenu
→ plusieurs candidats
→ ambiguous
```

### 3. Cible structurée absente des objectifs

Les objectifs ne portent pas encore systématiquement :

```ts
target: {
  entity: "region" | "block" | "page" | "action";
  id?: string;
  scope?: string[];
  property?: string;
}
```

Sans cette cible, la recherche sait trouver des correspondances mais ne peut pas
toujours distinguer la bonne cible du bon voisin.

### 4. Styles et géométrie partiellement exploités

Les styles calculés sont lus pour les propriétés demandées, mais les contrôles
suivants ne sont pas encore intégrés :

- couverture d’une section par un fond ;
- overflow ;
- position ;
- alignement ;
- contraste ;
- bounding box relative ;
- pseudo-éléments.

### 5. Cache et budget d’index non finalisés

La collecte possède des limites de nœuds et de durée, mais pas encore :

- cache par révision ;
- cache par `stateHash` ;
- index incrémental ;
- budget mémoire explicite.

### 6. Compatibilité anciens templates partielle

Le fallback de readiness et le parcours DOM générique sont en place, mais les
tests réels sur plusieurs anciens templates ne sont pas encore systématiques.

## Décision de séquencement

Ces limites ne bloquent pas l’intégration du Lot 4 et du Lot 5.

Elles sont différées jusqu’après la stabilisation de la recherche d’évidence
ADR-0134, afin d’éviter de mélanger :

- recherche DOM ;
- contraintes de cible ;
- géométrie visuelle ;
- optimisation de performance.
