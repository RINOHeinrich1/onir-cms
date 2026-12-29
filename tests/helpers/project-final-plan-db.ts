import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";

/** Additional materialization counters (besides the existing B3 fixture
 * counters) and exact physical bytes. Only callable in the guarded recipe. */
export async function finalPlanSideEffects(pool: Pool, dir: string) {
  const { rows } = await pool.query(`SELECT
    (SELECT count(*) FROM fiche_collecte_versions) AS histories,
    (SELECT count(*) FROM fiche_chat_links) AS record_acl,
    (SELECT count(*) FROM confidentialites) AS privacy,
    (SELECT count(*) FROM business_views) AS views,
    (SELECT count(*) FROM business_view_parameter_contracts) AS contracts,
    (SELECT count(*) FROM business_view_attachments) AS attachments,
    (SELECT count(*) FROM business_view_executions) AS executions,
    (SELECT count(*) FROM template_business_view_bindings) AS bv_bindings,
    (SELECT count(*) FROM template_fiche_data_bindings) AS fiche_bindings,
    (SELECT count(*) FROM runtime_business_view_audits) AS audits,
    (SELECT count(*) FROM app_users) AS accounts,
    (SELECT count(*) FROM app_user_sessions) AS account_sessions,
    (SELECT count(*) FROM chat_links WHERE actif) AS active_projects`);
  const files = [];
  for (const name of (await readdir(dir)).sort()) {
    // Fixture disk must contain only regular native package files. A stray
    // file/directory, altered content or missing file changes this evidence.
    const bytes = await readFile(join(dir, name));
    files.push({
      name,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  return { counts: rows[0], files };
}
