import { getPool } from "@/infrastructure/db/pool";

async function main(): Promise<void> {
  const pool = getPool();
  const orgs = await pool.query<{ id: string }>("SELECT id FROM organizations ORDER BY id LIMIT 2");
  if (orgs.rows.length < 2) {
    console.log(JSON.stringify({ ok: false, reason: "Deux organisations requises pour le POC" }));
    process.exit(1);
  }
  const [orgA, orgB] = [orgs.rows[0]!.id, orgs.rows[1]!.id];
  const client = await pool.connect();
  const results: Record<string, unknown> = {};
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE onir_app");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [orgA]);

    const selectA = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM fiches WHERE organization_id = $1",
      [orgA],
    );
    const selectB = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM fiches WHERE organization_id = $1",
      [orgB],
    );
    results.selectOrgA = selectA.rows[0]?.count;
    results.selectOrgBWithOrgAContext = selectB.rows[0]?.count;

    const updateB = await client.query("UPDATE fiches SET data = data WHERE organization_id = $1", [
      orgB,
    ]);
    results.updateOrgBWithOrgAContext = updateB.rowCount;
    const deleteB = await client.query("DELETE FROM fiches WHERE organization_id = $1", [orgB]);
    results.deleteOrgBWithOrgAContext = deleteB.rowCount;
    let insertBlocked = false;
    try {
      await client.query(
        `INSERT INTO business_views (organization_id, title, question, plan, compiled_sql, plan_hash, sql_hash, compiler_version)
         VALUES ($1, 'rls-poc', 'rls-poc', '{}'::jsonb, 'SELECT 1', 'p', 's', '0')`,
        [orgB],
      );
    } catch (error) {
      insertBlocked =
        typeof error === "object" && error !== null && "code" in error && error.code === "42501";
    }
    results.insertOrgBWithOrgAContextBlocked = insertBlocked;
    await client.query("ROLLBACK");

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE onir_app");
    await client.query("SELECT set_config('app.organization_id', '', true)");
    const noContext = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM fiches",
    );
    results.noContextSelect = noContext.rows[0]?.count;
    await client.query("ROLLBACK");

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE onir_app");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [orgB]);
    const selectBAllowed = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM fiches",
    );
    results.selectOrgBWithOrgBContext = selectBAllowed.rows[0]?.count;
    await client.query("ROLLBACK");

    const ok =
      results.selectOrgBWithOrgAContext === 0 &&
      results.updateOrgBWithOrgAContext === 0 &&
      results.deleteOrgBWithOrgAContext === 0 &&
      results.insertOrgBWithOrgAContextBlocked === true &&
      results.noContextSelect === 0;
    console.log(JSON.stringify({ ok, orgA, orgB, results }, null, 2));
    process.exit(ok ? 0 : 1);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(error);
    process.exit(1);
  } finally {
    client.release();
  }
}
void main();
