import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Indiquez le répertoire de sortie.");
const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
const organization = process.argv.includes("--organization");
const sources = (await read("renderers.mjs")).replaceAll("export function ", "function ");
const component = await read("element.js");
for (const mode of ["table", "graph"]) {
  const id = "vue-ventes-" + mode + (organization ? "-org" : "");
  const element = "onirtech-template-" + id;
  const entry = "(() => {\n" + sources + "\n" + component
    .replaceAll("__ELEMENT__", element).replaceAll("__MODE__", mode) + "\n})();\n";
  const manifest = {
    schemaVersion: 1, kind: "template", id, version: "1.0.0",
    name: mode === "table" ? "Ventes par catégorie · Tableau" : "Ventes par catégorie · Graphique",
    description: "Exemple de vue métier avec filtre facultatif.",
    publisher: { id: "exemples", name: "Exemples", trustLevel: organization ? "community" : "verified" },
    compatibility: { hostProtocol: "onirtech.template-host.v1" },
    ui: { mode: organization ? "iframe" : "web-component", element, entry: "./index.js", shadowDom: "open",
      integrity: "sha256-" + createHash("sha256").update(entry).digest("base64") },
    capabilities: ["data"], network: [],
    data: { contracts: [{ key: "ventes", label: "Ventes", description: "Vue métier Ventes par catégorie", provider: "business_view",
      version: 1, loading: "lazy", inputs: [{ key: "categorie", type: "string", required: false }],
      schema: { type: "object", additionalProperties: true, required: ["columns", "rowCount", "truncated", "emptyResult", "resolvedParameters", "executedAt", "contractVersion"], properties: {
        columns: { type: "array", items: { type: "object", additionalProperties: true, required: ["key", "type"], properties: { key: { type: "string" }, label: { type: "string" }, type: { type: "string" } } } },
        rowCount: { type: "integer" }, truncated: { type: "boolean" }, emptyResult: { type: "boolean" },
        resolvedParameters: { type: "object", additionalProperties: true },
        executedAt: { type: "string" }, contractVersion: { type: "integer" },
      } } }] },
  };
  const fixture = {
    columns: [
      { key: "categorie", label: "Catégorie", type: "string" },
      { key: "total", label: "Total", type: "number" },
    ],
    rows: [["Boissons", 120], ["Pâtisserie", 75], ["Épicerie", 40]],
    rowCount: 3, truncated: false, emptyResult: false,
    resolvedParameters: {}, executedAt: "2026-01-01T00:00:00.000Z", contractVersion: 1,
  };
  const path = join(root, id);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "index.js"), entry);
  await writeFile(join(path, "onirtech.template.json"), JSON.stringify(manifest, null, 2) + "\n");
  await writeFile(join(path, "harness-data.json"), JSON.stringify({ ventes: fixture }, null, 2) + "\n");
}
