import { getMigrationPool } from "@/infrastructure/db/pool";

async function main(): Promise<void> {
  const password = process.env.PLATFORM_ADMIN_PASSWORD;
  if (!password || !/^[A-Za-z0-9_.@#%+=:-]{16,200}$/.test(password)) {
    throw new Error("PLATFORM_ADMIN_PASSWORD requis (16 caractères minimum, caractères sûrs)");
  }
  const pool = getMigrationPool();
  await pool.query(
    `ALTER ROLE onir_platform_admin LOGIN PASSWORD '${password.replace(/'/g, "''")}'`,
  );
  console.log("Rôle onir_platform_admin : LOGIN configuré (mot de passe non journalisé).");
  await pool.end();
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
