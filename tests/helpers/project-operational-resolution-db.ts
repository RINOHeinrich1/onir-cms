import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { makeOperationalDbFixture } from "./project-operational-db";
import { b3Fixture, packageFixture, sha } from "./project-operational-resolution";

/** Real native catalogue metadata and real disk files. No provider, no import
 * authorization assertion: this fixture specifically exercises B3 evidence. */
export async function makeB3DbFixture(pool: Pool, a: string, b: string, c: string, dir: string) {
  const prior = await makeOperationalDbFixture(pool, a, b, c);
  const key: string = prior.body.spec.dependencies.templates[0].key;
  const pack = packageFixture(key);
  const templateId = prior.privateValues[0];
  const versionId = prior.privateValues[1];
  await pool.query("UPDATE visual_template_versions SET manifest=$2 WHERE id=$1", [
    versionId,
    JSON.stringify(pack.row.manifest),
  ]);
  await prior.grant();
  // Remove only the test fixture's response default. The separate assistant
  // route stays a cluster and must not be used by the project preference.
  await pool.query(
    "DELETE FROM organization_ai_usage_defaults WHERE organization_id=$1 AND usage='response'",
    [a],
  );
  await mkdir(dir, { recursive: true });
  let entryPath = "";
  const storageKeys: string[] = [];
  for (const [path, bytes] of pack.files) {
    const storageKey = `${randomUUID()}.${path.endsWith(".json") ? "json" : "js"}`;
    storageKeys.push(storageKey);
    await writeFile(join(dir, storageKey), bytes, { flag: "wx" });
    await pool.query(
      "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES ($1,$2,$3,$4,$5,$6)",
      [versionId, path, storageKey, sha(bytes), bytes.length, mimeByExtension(path)],
    );
    if (path === "index.js") entryPath = join(dir, storageKey);
  }
  if (!entryPath) throw Error("missing entry fixture");
  return {
    ...prior,
    bundle: b3Fixture(key, true),
    pack,
    templateId,
    versionId,
    entryPath,
    privateValues: [...prior.privateValues, ...storageKeys, "PRIVATE_FILENAME_B3"],
    corrupt: () => writeFile(entryPath, Buffer.from("broken"), { flag: "w" }),
    restore: () =>
      writeFile(entryPath, pack.files.get("index.js") ?? Buffer.alloc(0), { flag: "w" }),
    setPrivate: () =>
      pool.query("UPDATE visual_templates SET owner_organization_id=$2 WHERE id=$1", [
        templateId,
        a,
      ]),
  };
}
