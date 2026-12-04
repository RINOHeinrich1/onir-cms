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

export default function ConversationSourcesPage() {
  return (
    <section className="doc">
      <h1 className="text-title">Sources conversationnelles</h1>
      <p>
        Un message peut transporter du texte naturel et des sources structurées. Le moteur
        sélectionne les données autorisées ; le template décide de leur rendu.
      </p>
      <h2>Contrat v1</h2>
      <p>
        Avec la capacité <code>messages</code>, lire <code>message.sources ?? []</code>. Chaque
        source conserve son identifiant, son modèle et ses champs typés. Exemple de fragment de
        message :
      </p>
      <DocCode>{EXAMPLE}</DocCode>
      <p>
        Le type détermine le rendu, pas la clé du modèle. Une image peut appartenir à n’importe
        quelle fiche. Les valeurs peuvent être des chaînes, nombres, booléens, null ou listes de
        chaînes.
      </p>
      <h2>Configuration et accès</h2>
      <p>
        Dans les sources de données du chatbot, les champs restituables doivent être sélectionnés
        explicitement. Les autres champs peuvent contribuer au contexte IA sans être transmis comme
        données structurées au template ; cela ne garantit pas leur absence du texte généré. Le Host
        résout les références des images internes ; ne jamais reconstruire une URL de stockage.
      </p>
      <p>
        Les URL signées des images internes expirent et sont revalidées lors de leur accès. Les URL
        externes ne sont pas protégées par cette révocation.
      </p>
      <h2>Rendu et compatibilité</h2>
      <p>
        Le template rend chaque champ selon son type. Préserver les groupes par fiche, accepter les
        listes de ressources, prévoir un repli textuel pour les types inconnus et ne jamais injecter
        de HTML brut. Appliquer le même contrat en pleine page et dans le widget.
      </p>
      <p>
        Les propriétés historiques medias, knowledge et blocks restent disponibles via des
        adaptateurs. Un template natif évite la double présentation des mêmes ressources.
      </p>
      <h2>Limites de cette version</h2>
      <p>
        Le contrat générique est synchrone. L’illustration différée générique, les fiches imbriquées
        et les fichiers internes autres que les images ne sont pas encore pris en charge. Les
        anciens templates doivent être adaptés pour exploiter sources. Les types SDK de cette
        branche nécessitent une publication avant utilisation externe.
      </p>
      <p>
        Voir également le <a href="/documentation/skill">skill SDK</a> et le{" "}
        <a href="/documentation/host">contrat du Host</a>.
      </p>
    </section>
  );
}
