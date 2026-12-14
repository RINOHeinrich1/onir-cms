import type { Metadata } from "next";

export const metadata: Metadata = { title: "Skill Chatbot Bundle — ONIR CMS" };
export default function ChatbotBundleDocs() {
  return (
    <section className="doc">
      <div className="page-head">
        <div>
          <span className="eyebrow">Pour les agents IA</span>
          <h1 className="text-title">Créer un assistant IA portable</h1>
        </div>
      </div>
      <p>
        Chatbot Bundle V1 permet de générer et d’échanger une configuration JSON avec ses
        dépendances portables. Ce skill ne crée pas de template visuel.
      </p>
      <h2>Contrat et exemples</h2>
      <ul>
        <li>
          <a href="/chatbot-bundles/SKILL.md" download>
            Skill onirtech-chatbot-bundle (Markdown)
          </a>
        </li>
        <li>
          <a href="/api/chatbot-bundles/schema">JSON Schema V1</a>
        </li>
        <li>
          <a href="/chatbot-bundles/chatbot-bundle-inform-v1.json" download>
            Assistant inform fictif (rendu natif)
          </a>
        </li>
        <li>
          <a href="/chatbot-bundles/chatbot-bundle-hotel-v1.json" download>
            Assistant hôtelier hybride fictif (template Starter à résoudre)
          </a>
        </li>
        <li>
          <a href="/api/chatbot-bundles/templates">
            Catalogue de manifestes installés (session requise)
          </a>
        </li>
      </ul>
      <h2>Importer depuis le dashboard</h2>
      <p>
        Ouvrez Assistants IA, choisissez Importer, fournissez le JSON puis résolvez le plan. Les
        données sont facultatives ; les secrets sont saisis séparément. L’assistant et les webhooks
        importés restent désactivés jusqu’à décision explicite.
      </p>
      <p>
        Les références de templates, fichiers et données ne sont pas une archive autonome. Le JSON
        ne transporte pas les packages ou fichiers binaires.
      </p>
    </section>
  );
}
