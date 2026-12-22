import {
  type BusinessViewParameterDefinition,
  computeParameterContractHashes,
  type ParameterRuntimeDefaults,
} from "@/domain/business-views/parameter-contract";
import { getMigrationPool } from "@/infrastructure/db/pool";

type Row = { id: string; organization_id: string; plan: unknown; runtime_defaults: unknown };
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function extractDefinitions(plan: unknown): BusinessViewParameterDefinition[] {
  const envelope = asRecord(plan);
  const body = asRecord(envelope.plan ?? plan);
  const raw = body.parameters;
  return Array.isArray(raw) ? (raw as BusinessViewParameterDefinition[]) : [];
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const pool = getMigrationPool();
  const { rows } = await pool.query<Row>(
    `SELECT id, organization_id, plan, runtime_defaults FROM business_views
      WHERE parameter_contract_version IS NULL ORDER BY created_at ASC`,
  );
  let processed = 0;
  for (const row of rows) {
    const definitions = extractDefinitions(row.plan);
    const defaults = asRecord(row.runtime_defaults) as ParameterRuntimeDefaults;
    const hashes = computeParameterContractHashes(definitions, defaults);
    const contract = { definitions, runtimeDefaults: defaults };
    if (dryRun) {
      console.log(`[dry-run] ${row.id}: ${definitions.length} paramètre(s), version 1`);
      processed += 1;
      continue;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO business_view_parameter_contracts
           (business_view_id, organization_id, version, contract, contract_hash, semantic_hash)
         VALUES ($1, $2, 1, $3::jsonb, $4, $5)
         ON CONFLICT (business_view_id, version) DO NOTHING`,
        [
          row.id,
          row.organization_id,
          JSON.stringify(contract),
          hashes.contractHash,
          hashes.semanticHash,
        ],
      );
      await client.query(
        `UPDATE business_views
            SET parameter_contract_version = 1,
                parameter_contract_hash = $2,
                parameter_semantic_hash = $3,
                updated_at = updated_at
          WHERE id = $1 AND parameter_contract_version IS NULL`,
        [row.id, hashes.contractHash, hashes.semanticHash],
      );
      await client.query("COMMIT");
      processed += 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  console.log(
    `${dryRun ? "[dry-run] " : ""}Vues traitées: ${processed}; testVariables non transférées.`,
  );
  await pool.end();
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
