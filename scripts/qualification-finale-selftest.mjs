import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localDb, localTarget } from "./lib/m07-local-target.ts";

const work = mkdtempSync("/tmp/onir-final-selftest-");
chmodSync(work, 0o700);
mkdirSync(join(work, "media"), { mode: 0o700 });
try {
  const owner = "postgres://owner:dummy@127.0.0.1:55462/onir_qualification_finale_test";
  const runtime = "postgres://onir_app:dummy@127.0.0.1:55462/onir_qualification_finale_test";
  assert.equal(localDb(owner).pathname, "/onir_qualification_finale_test");
  assert.equal(localDb(runtime, true).username, "onir_app");
  for (const bad of [
    owner.replace("55462", "5436"),
    owner.replace("onir_qualification_finale_test", "onir_cms"),
    owner.replace("127.0.0.1", "example.test"),
    owner + "?host=remote",
    runtime,
  ])
    assert.throws(() => localDb(bad));
  assert.throws(() => localDb(owner, true));
  Object.assign(process.env, {
    M07_BASE_URL: "http://127.0.0.1:3310",
    STORAGE_DRIVER: "disk",
    REPLICA_COUNT: "1",
    M07_LOCAL_WORKDIR: work,
    MEDIA_DIR: join(work, "media"),
    M07_FIXTURE_FILE: join(work, "fixture.json"),
    M07_LOCAL_DATABASE_URL: owner,
    DATABASE_URL: runtime,
  });
  assert.equal(localTarget().work, work);
  process.env.M07_PREPROD_CONFIRM = "onir-preprod-5436-only";
  assert.throws(() => localTarget());
  delete process.env.M07_PREPROD_CONFIRM;
  process.env.STORAGE_DRIVER = "s3";
  assert.throws(() => localTarget());
  process.env.STORAGE_DRIVER = "disk";
  process.env.M07_BASE_URL = "https://preprod-cms.onirtech.com";
  assert.throws(() => localTarget());
  console.log("PASS local destination guard selftest (no DB or HTTP)");

  const report = () =>
    spawnSync(process.execPath, ["scripts/qualification-finale-report.mjs", work], {
      encoding: "utf8",
    });
  let result = report();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /PASS 0 \/ FAIL 0 \/ BLOCKED 11/);
  const title = "UI — revalidation après promotion, même si le panneau promotion a échoué";
  const put = (t) =>
    writeFileSync(
      join(work, "report-ui.json"),
      JSON.stringify({ suites: [{ specs: [{ title, tests: [t] }] }] }),
    );
  put({ status: "expected", results: [{ status: "passed" }] });
  result = report();
  assert.match(result.stdout, /#05 PASS/);
  assert.match(result.stdout, /PASS 1 \/ FAIL 0 \/ BLOCKED 10/);
  put({
    status: "unexpected",
    results: [{ status: "failed", errors: [{ message: "BLOCKED fake secret-marker" }] }],
  });
  result = report();
  assert.match(result.stdout, /#05 BLOCKED/);
  assert.doesNotMatch(result.stdout, /secret-marker/);
  put({
    status: "unexpected",
    results: [{ status: "failed", errors: [{ message: "fake secret-marker" }] }],
  });
  result = report();
  assert.match(result.stdout, /#05 FAIL/);
  assert.doesNotMatch(result.stdout, /secret-marker/);
  console.log("PASS report classification selftest (synthetic JSON, no qualification evidence)");
} finally {
  rmSync(work, { recursive: true, force: true });
}
