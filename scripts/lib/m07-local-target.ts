import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const localQualification = process.env.M07_LOCAL_CONFIRM === "onir-final-local-only";
export const localOrigins = ["http://127.0.0.1:3310", "http://127.0.0.1:3311"] as const;
export const localDatabaseName = "onir_qualification_finale_test";

export function localDb(value: string | undefined, runtime = false): URL {
  const url = new URL(value ?? "postgres://invalid");
  assert(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.port === "55462" &&
      url.pathname === "/" + localDatabaseName &&
      !url.search &&
      !url.hash,
    "Refusing database outside dedicated loopback 55462 / onir_qualification_finale_test",
  );
  if (runtime) assert.equal(url.username, "onir_app", "Runtime must use onir_app");
  else assert.notEqual(url.username, "onir_app", "Fixture connection must be separate");
  return url;
}

export function localTarget() {
  assert(localQualification, "Explicit local qualification confirmation required");
  assert(!process.env.M07_PREPROD_CONFIRM, "Refusing mixed local/preprod configuration");
  assert.equal(process.env.M07_BASE_URL, localOrigins[0]);
  assert.equal(process.env.STORAGE_DRIVER, "disk");
  assert.equal(process.env.REPLICA_COUNT, "1", "Two local processes share disk; no S3 claim");
  const work = process.env.M07_LOCAL_WORKDIR ?? "";
  assert(
    /^\/tmp\/onir-final-[A-Za-z0-9._-]+$/.test(work),
    "Dedicated private /tmp directory required",
  );
  assert.equal(realpathSync(work), work, "No symlink work directory");
  assert.equal(statSync(work).mode & 0o077, 0, "Work directory must be private");
  assert.equal(process.env.MEDIA_DIR, resolve(work, "media"));
  assert.equal(
    realpathSync(resolve(work, "media")),
    resolve(work, "media"),
    "No symlink media directory",
  );
  assert.equal(process.env.M07_FIXTURE_FILE, resolve(work, "fixture.json"));
  const owner = localDb(process.env.M07_LOCAL_DATABASE_URL);
  const runtime = localDb(process.env.DATABASE_URL, true);
  return { work, owner, runtime };
}
