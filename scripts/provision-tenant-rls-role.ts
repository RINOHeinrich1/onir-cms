import { ensureAppSecretsLoaded } from "@/infrastructure/config/app-secrets";
import { getPool } from "@/infrastructure/db/pool";

async function main(): Promise<void> {
  const password = process.env.TENANT_APP_PASSWORD;
  if (!password || password.length < 16) {
    throw new Error("TENANT_APP_PASSWORD requis (16 caractères minimum)");
  }
  const pool = getPool();
  await pool.query("ALTER ROLE onir_app LOGIN PASSWORD $1", [password]);
  console.log("Rôle onir_app : LOGIN configuré (mot de passe non journalisé).");
  process.exit(0);
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
