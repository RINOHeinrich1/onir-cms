import type { Metadata } from "next";

export const metadata: Metadata = { title: "Projet portable — ONIR CMS" };

export default function ProjectBundleDocs() {
  return (
    <section className="doc">
      <div className="page-head">
        <div>
          <span className="eyebrow">Import / export</span>
          <h1 className="text-title">Réutiliser un projet ONIR-CMS</h1>
        </div>
      </div>
      <p>
        Un projet portable (<code>onir.project-bundle</code> v1) regroupe la configuration complète
        d’une solution : interfaces (références de templates visuels), modèles de données, sources,
        vues métier, canaux, accès, préférence IA et quotas. Le projet importé est toujours créé
        inactif et les webhooks restent désactivés jusqu’à votre décision.
      </p>
      <h2>Depuis le dashboard</h2>
      <ol>
        <li>
          <strong>Exporter</strong> : ouvrez la fiche d’un projet, choisissez « Projet portable »
          puis JSON ou archive. Par défaut, la structure seule est exportée : aucune fiche privée,
          aucun compte, aucune conversation ni secret n’est inclus. Les fiches partagées
          explicitement sélectionnées, les assets et les packages de modèles visuels sont des
          options explicites.
        </li>
        <li>
          <strong>Importer</strong> : ouvrez « Importer un projet » puis fournissez le JSON ou
          l’archive projet. La détection automatique accepte aussi l’ancien bundle assistant (
          <code>.onir-chatbot</code>) pour compatibilité.
        </li>
        <li>
          Vérifiez le projet identifié, les ressources réutilisées ou créées, les dépendances
          manquantes et les choix éventuels. Confirmez la création : le projet reste inactif et
          s’ouvre dans votre backoffice.
        </li>
      </ol>
      <h2>Ressources développeur et agents</h2>
      <ul>
        <li>
          <a href="/project-bundles/SKILL.md" download>
            Skill onirtech-project-bundle (Markdown)
          </a>
        </li>
        <li>
          <a href="/api/project-bundles/schema">JSON Schema du projet portable</a>
        </li>
        <li>
          <a href="/project-bundles/project-bundle-website-catalogue-v1.json" download>
            Exemple site dynamique (boutique fictive)
          </a>
        </li>
        <li>
          <a href="/project-bundles/project-bundle-assistant-v1.json" download>
            Exemple assistant d’entreprise (connaissances fictives)
          </a>
        </li>
        <li>
          <a href="/project-bundles/project-bundle-business-monitoring-v1.json" download>
            Exemple suivi métier (vue et attachement)
          </a>
        </li>
      </ul>
      <p>
        L’ancien format assistant <code>onir.chatbot-bundle</code> v1 reste documenté dans le{" "}
        <a href="/documentation/chatbot-bundle">skill historique</a> et continue d’être importable
        et exportable.
      </p>
    </section>
  );
}
