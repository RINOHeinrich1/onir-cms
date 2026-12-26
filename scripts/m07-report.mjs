import { existsSync, readFileSync } from "node:fs";

const phases = ["ui", "off", "on"];
const all = new Map();
let incomplete = false;
for (const phase of phases) {
  const path = process.argv[2 + phases.indexOf(phase)] ?? "/tmp/onir-m07-report-" + phase + ".json";
  if (!existsSync(path)) {
    console.log("BLOCKED phase", phase, "report missing");
    incomplete = true;
    continue;
  }
  const doc = JSON.parse(readFileSync(path, "utf8"));
  function visit(s) {
    for (const spec of s.specs ?? [])
      for (const t of spec.tests ?? []) {
        if (t.status === "skipped" || t.results?.every((r) => r.status === "skipped")) continue;
        const result = t.results?.at(-1);
        const blocked = (result?.errors ?? []).some((e) => (e.message ?? "").includes("BLOCKED"));
        const status = blocked
          ? "BLOCKED"
          : t.status === "expected" && result?.status === "passed"
            ? "PASS"
            : "FAIL";
        all.set(spec.title, { phase, status });
      }
    for (const sub of s.suites ?? []) visit(sub);
  }
  for (const s of doc.suites ?? []) visit(s);
}
for (const [title, r] of all) console.log(r.status, r.phase, title);
const count = (s) => [...all.values()].filter((r) => r.status === s).length;
console.log(
  "TOTAL",
  all.size,
  "PASS",
  count("PASS"),
  "FAIL",
  count("FAIL"),
  "BLOCKED",
  count("BLOCKED"),
);
if (incomplete || all.size !== 19 || count("PASS") !== 19) process.exitCode = 1;
