import type { Metadata } from "next";
import { DocCode } from "@/components/documentation/DocCode";

export const metadata: Metadata = { title: "Sources conversationnelles — ONIR CMS" };

const EXAMPLE = `{
  "content": "Voici la fiche du produit.",
  "sources": [{
    "id": "fiche-produit-001",
    "modelKey": "produits",
    "label": "Produits",
    "fields": [
      { "key": "nom", "label": "Nom", "type": "text", "value": "Chaise Oslo" },
      { "key": "prix", "label": "Prix", "type": "number", "value": 150000, "unit": "Ar" },
      { "key": "photo", "label": "Photo", "type": "image", "value": "https://example.com/chaise.webp" }
    ]
  }]
}`;

const NESTED_EXAMPLE = `{
  "key": "variantes", "label": "Variantes", "type": "tableau_de_fiches",
  "value": [{
    "modelKey": "variante", "label": "Variante",
    "fields": [
      { "key": "couleur", "label": "Couleur", "type": "text", "value": "Rouge" },
      { "key": "photo", "label": "Photo", "type": "image", "value": "https://example.com/rouge.png" }
    ]
  }]
}`;

export default function ConversationSourcesPage() {
  return (
    <section className="doc">
      <h1 className="text-title">Sources conversationnelles</h1>
      <p>
        Un message peut transporter du texte naturel et des sources structurées. Le moteur
        sélectionne les données autorisées ; le template décide de leur rendu.
      </p>
      <h2>Contrat v1/v2</h2>
      <p>
        Avec la capacité <code>messages</code>, lire <code>message.sources ?? []</code>. Chaque
        source conserve son identifiant, son modèle et ses champs typés. Exemple de fragment de
        message :
      </p>
      <DocCode>{EXAMPLE}</DocCode>
      <p>
        Le type détermine le rendu, pas la clé du modèle. Une image peut appartenir à n’importe
        quelle fiche. Les valeurs peuvent être des chaînes, nombres, booléens, null ou listes de
        chaînes, ou des sous-fiches composées.
      </p>
      <h2>Fiches imbriquées</h2>
      <p>
        Un champ <code>fiche</code> contient un objet avec <code>modelKey</code>, <code>label</code>{" "}
        et <code>fields</code>. Un champ <code>tableau_de_fiches</code> contient une liste de ces
        objets. Les objets enfants appartiennent à la fiche racine et n’ont pas d’identité
        d’instance propre. Exemple de champ :
      </p>
      <DocCode>{NESTED_EXAMPLE}</DocCode>
      <p>
        Rendre récursivement les champs selon leur type ; conserver le regroupement et l’ordre des
        lignes. Les valeurs imbriquées sont limitées à trois niveaux, 40 champs par objet et 20
        lignes par collection, avec un budget par source. Les descendants ne sont pas encore
        indexables. Les messages historiques v1 restent lisibles ; le bloc interne v2 est masqué.
      </p>
      <p>
        La politique explicite utilise des chemins comme <code>variantes.couleur</code>. Chaque
        descendant doit être autorisé explicitement ; le parent limite ses droits. Les nouveaux
        descendants et les descendants des anciennes configurations ne sont pas exposés par défaut.
      </p>
      <h2>Configuration et accès</h2>
      <p>
        Dans les sources de données du chatbot, une politique explicite par champ peut être définie
        avec <code>fieldUsage</code> : <code>excluded</code> (exclu de la récupération, du contexte
        et de la restitution), <code>context</code> (information), ou{" "}
        <code>context_and_source</code> (information et restitution). Les champs non déclarés dans
        une politique explicite sont exclus. Sans cette politique, le réglage historique{" "}
        <code>publicFields</code> reste applicable. Les informations utilisées en contexte peuvent
        être reformulées dans le texte : Information n’est pas confidentiel. L’activation explicite
        exclut les anciens champs non publics. Les champs non indexables sont ignorés par la
        récupération et la galerie historique indépendante est désactivée pour les modèles migrés.
        Les ressources internes compatibles (y compris imbriquées) sont résolues par le backend. Les
        URL externes ne sont pas révocables par ONIR-CMS. Les anciennes réponses ne sont pas
        purgées. Ne jamais reconstruire une URL de stockage.
      </p>
      <p>
        Les URL signées internes expirent et sont revalidées lors de leur accès. Les URL externes ne
        sont pas protégées par cette révocation.
      </p>
      <p>
        La récupération utilise la stratégie déclarée par le modèle. À défaut de configuration
        exploitable, elle utilise ses champs réellement indexables, sans supposer un nom de champ
        particulier. Si aucun index autorisé et exploitable ne subsiste, aucune sélection n’est
        effectuée. Le template ne doit pas essayer de compenser cette absence de résultat.
      </p>
      <h2>Ressources internes et fichiers</h2>
      <p>
        Les champs <code>image</code> et <code>file</code> peuvent contenir des ressources dans une
        fiche ou une sous-fiche autorisée. Les nouveaux imports prennent en charge PNG, JPEG, WebP,
        GIF, AVIF, PDF, DOCX, TXT UTF-8, MP3, WAV, Ogg, MP4 et WebM, dans la limite de 10 Mio. Les
        formats et limites autorisés sont déclarés par champ. Une valeur de type
        <code>file</code> fournit une URL ou une liste d’URL et éventuellement un MIME indicatif.
        Les documents internes sont proposés au téléchargement ; un lien de repli reste nécessaire
        pour les formats inconnus. Pour une liste hétérogène, le MIME commun peut être absent.
        Prévoir un état indisponible si une URL a expiré, si une ligne a changé ou si les droits ont
        été révoqués. Ne pas déduire qu’un contenu binaire a été inspecté par l’IA.
      </p>
      <p>
        Les formats personnalisés importés en interne sont transportés comme fichiers opaques (
        <code>application/octet-stream</code>). Chaque URL signée porte une extension déclarée (
        <code>extension=glb</code> par exemple), non une attestation du format. Un template peut
        télécharger les octets via <code>fetch(url, &#123; credentials: "omit" &#125;)</code> et les
        interpréter avec son propre moteur de rendu. En iframe, le manifeste doit autoriser
        l’origine publique du CMS dans <code>network</code>. Le téléchargement forcé en navigation
        directe protège le transport ; il n’impose pas la représentation. Prévoir un repli et
        valider les octets avant toute interprétation.
      </p>
      <h2>Sélection finale des sources</h2>
      <p>
        Les données récupérées pour comprendre une demande ne sont pas nécessairement présentées.
        L’IA choisit les références à restituer lors de la génération ; le backend valide ce choix
        et fournit les valeurs originales. Une liste de sources vide est normale, même si des
        informations ont alimenté la réponse. Le template ne doit ni rechercher les fiches
        manquantes ni déduire les sources à partir du texte.
      </p>
      <h2>Rendu et compatibilité</h2>
      <p>
        Le template rend chaque champ selon son type. Préserver les groupes par fiche, accepter les
        listes de ressources, prévoir un repli textuel pour les types inconnus et ne jamais injecter
        de HTML brut. Appliquer le même contrat en pleine page et dans le widget.
      </p>
      <p>
        Les propriétés historiques medias, knowledge et blocks restent disponibles via des
        adaptateurs. Un template natif évite la double présentation des mêmes ressources. La galerie
        historique <code>resources.media</code> n’est plus alimentée, quelle que soit la politique.
        Pour les données hors conversation, utiliser les contrats de données liés aux fiches ; pour
        les réponses, utiliser les ressources associées au message.
      </p>
      <h2>Publication complémentaire différée</h2>
      <p>
        Pour un modèle disposant d’une politique explicite, le réglage{" "}
        <code>restitutionTiming</code>
        peut autoriser une publication différée. Le Host affiche le texte et les sources immédiates,
        puis complète le même message. La propriété optionnelle{" "}
        <code>message.sourceEnrichment</code>
        vaut <code>pending</code>, <code>completed</code> ou <code>empty</code>. Son absence
        signifie qu’aucun traitement complémentaire n’est planifié. Une source nécessaire à la
        réponse reste immédiate. Le complément facultatif peut être choisi lors de la génération ou
        recherché après la réponse si le modèle autorise aussi la récupération différée.
      </p>
      <p>
        Le Host prend en charge la requête et la reprise de l’état. Le template rend l’état courant
        de chaque message et peut indiquer une recherche complémentaire en attente. Il ne doit pas
        déclencher une nouvelle récupération ni créer un deuxième message. Une mise à jour peut
        ajouter des sources, ou se terminer sans résultat. Le texte initial reste disponible.
      </p>
      <p>
        Le Host fusionne les snapshots par identifiant et ne rétablit pas un état en attente après
        un état terminal. Utiliser le snapshot courant sans fusionner les listes de sources côté
        template. Le mock SDK permet de tester les trois états et leur absence.
      </p>
      <h2>Limites de cette version</h2>
      <p>
        Le réglage optionnel <code>retrievalTiming</code> autorise une recherche facultative après
        réponse. Les demandes explicites ou ambiguës restent synchrones selon l’analyse d’intention.
        Un complément peut expirer ou ne produire aucun résultat ; cette recherche peut consommer
        des appels IA supplémentaires. Les clients sans opt-in et les configurations historiques
        restent synchrones par défaut. Le streaming de gros fichiers n’est pas pris en charge. Les
        ressources externes restent hors du contrôle du backend. Les anciens templates doivent être
        adaptés pour exploiter sources. Les types SDK de cette branche nécessitent une publication
        avant utilisation externe.
      </p>
      <p>
        Voir également le <a href="/documentation/skill">skill SDK</a> et le{" "}
        <a href="/documentation/host">contrat du Host</a>.
      </p>
    </section>
  );
}
