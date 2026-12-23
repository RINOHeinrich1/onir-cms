import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Indiquez le répertoire de sortie.");
const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
const sources = (await read("renderers.mjs")).replaceAll("export function ", "function ");
const component = await read("element.js");
for (const mode of ["table", "graph"]) {
  const id = "vue-ventes-" + mode;
  const element = "onirtech-template-" + id;
  const entry = "(() => {\n" + sources + "\n" + component
    .replaceAll("__ELEMENT__", element).replaceAll("__MODE__", mode) + "\n})();\n";
  const manifest = {
    schemaVersion: 1, kind: "template", id, version: "1.0.0",
    name: mode === "table" ? "Ventes par catégorie · Tableau" : "Ventes par catégorie · Graphique",
    description: "Exemple de vue métier avec filtre facultatif.",
    publisher: { id: "exemples", name: "Exemples", trustLevel: "community" },
    compatibility: { hostProtocol: "onirtech.template-host.v1" },
    ui: { mode: "iframe", element, entry: "./index.js", shadowDom: "open",
      integrity: "sha256-" + createHash("sha256").update(entry).digest("base64") },
    capabilities: ["data"], network: [],
    data: { contracts: [{ key: "ventes", label: "Ventes", provider: "business_view",
      version: 1, loading: "lazy", inputs: [{ key: "categorie", type: "string", required: false }],
      schema: { type: "object", properties: { rowCount: { type: "integer" } },
        required: ["rowCount"], additionalProperties: true } }] },
  };
  const path = join(root, id);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "index.js"), entry);
  await writeFile(join(path, "onirtech.template.json"), JSON.stringify(manifest, null, 2) + "\n");
}
