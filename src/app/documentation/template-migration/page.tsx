import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { DocCode } from "@/components/documentation/DocCode";

export const metadata: Metadata = {
  title: "Adapter un template existant — ONIR CMS",
};

const PROMPT_PATH = "docs/skills/onirtech-template-sdk/MIGRATION-PROMPT.md";
const PROMPT = readFileSync(join(process.cwd(), PROMPT_PATH), "utf8");

export default function TemplateMigrationPage() {
  return (
    <section className="doc">
      <div className="page-head">
        <div>
          <span className="eyebrow">Pour les agents IA</span>
          <h1 className="text-title">Adapter un ancien template</h1>
        </div>
      </div>
      <p>
        Ce prompt accompagne la migration d’un template existant vers les sources conversationnelles
        et les contrats de données unifiés. Il reste séparé du skill de développement courant pour
        ne charger les consignes de migration que lorsque nécessaire.
      </p>
      <p>
        Transmettez à votre agent le dépôt du template, sa version actuellement installée et le{" "}
        <a href="/documentation/skill">skill SDK</a>. Le prompt ne demande aucune modification du
        CMS ni aucun déploiement automatique.
      </p>
      <h2 id="prompt">Prompt de migration à copier</h2>
      <p className="hint">
        Fichier source : <code>{PROMPT_PATH}</code>.
      </p>
      <DocCode>{PROMPT}</DocCode>
      <h2 id="references">Références</h2>
      <ul>
        <li>
          <a href="/documentation/skill">Skill SDK</a> — contrat courant.
        </li>
        <li>
          <a href="/documentation/conversation-sources">Sources conversationnelles</a> — rendu typé.
        </li>
        <li>
          <a href="/documentation/templates-visuels">Contrat des templates</a> — manifeste et
          données.
        </li>
      </ul>
    </section>
  );
}
