import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const EXCLUDED = new Set([
  "src/infrastructure/db/fiche-repository.ts",
  "src/infrastructure/db/fiche-collecte-repository.ts",
  "src/infrastructure/db/business-views/business-view-repository.ts",
]);
const root = process.cwd();
const hits: string[] = [];
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "migrations") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry)) continue;
    const rel = relative(root, path);
    if (EXCLUDED.has(rel)) continue;
    const content = readFileSync(path, "utf8");
    const tableSql =
      /(?:FROM|INTO|UPDATE|DELETE FROM)\s+(?:fiches|fiche_collectes|business_views)\b/i.test(
        content,
      );
    if (tableSql && /\bpool\.query\b/.test(content)) {
      hits.push(rel);
    }
  }
}
walk(join(root, "src"));
console.log(
  JSON.stringify({ excludedRepositories: [...EXCLUDED], directAccessFiles: hits }, null, 2),
);
process.exit(hits.length === 0 ? 0 : 1);
