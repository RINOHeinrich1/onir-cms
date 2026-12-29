import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { Actor } from "@/application/actor";
import type { Session } from "@/application/ports/session-repository";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { mediaStorage } from "@/infrastructure/storage";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";

async function main() {
  const configPath = process.argv[2];
  if (!configPath) process.exit(2);
  const config = JSON.parse(await readFile(configPath, "utf8")) as {
    databaseUrl: string;
    mediaDir: string;
    actor: Actor;
    session: Session;
    rawInput: unknown;
    supplied: { ref: string; data: string }[];
    storageKind?: "disk" | "s3";
  };
  const base = config.storageKind === "s3" ? mediaStorage() : diskMediaStorage(config.mediaDir);
  let killed = false;
  const storage = {
    ...base,
    async putPrepared(object: Parameters<typeof base.putPrepared>[0], data: Buffer): Promise<void> {
      if (!killed) {
        killed = true;
        await base.putPrepared(object, data);
        // Simulate a real hard interruption after the first PUT bytes were
        // written, before the process can verify or commit anything.
        process.kill(process.pid, "SIGKILL");
      }
      return base.putPrepared(object, data);
    },
  };
  const pool = new Pool({
    connectionString: config.databaseUrl,
    options: "-c role=onir_app",
    max: 4,
  });
  try {
    await commitFinalProjectPlan(pool, config.actor, config.session, config.rawInput, {
      route: "bundle_import",
      supplied: new Map(
        config.supplied.map((entry) => [entry.ref, Buffer.from(entry.data, "base64")]),
      ),
      storage,
    });
  } finally {
    await pool.end().catch(() => undefined);
  }
}
void main().catch(() => process.exit(2));
