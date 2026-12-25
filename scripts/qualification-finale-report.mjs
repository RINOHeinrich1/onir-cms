import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Deliberately whitelist just the outstanding assertions. Missing/skip is BLOCKED,
// not a PASS and not proof of an application defect. Never print raw error text.
const expected = [
  ["05", "ui", "UI — revalidation après promotion, même si le panneau promotion a échoué"],
  ["09", "off", "Chat réel v2 — isolation Alice/Bob dans source et texte"],
  ["10", "off", "Assistant starter — flag OFF, aucun résultat ni fuite"],
  ["11", "off", "Assistant immersive — flag OFF, aucun résultat ni fuite"],
  ["12", "on", "Assistant starter — flag ON, filtre B, vraie source et texte sans fuite"],
  ["13", "on", "Template starter — source conversationnelle publiée réellement visible"],
  ["14", "on", "Assistant immersive — flag ON, filtre B, vraie source et texte sans fuite"],
  ["15", "on", "Template immersive — source conversationnelle publiée réellement visible"],
  ["17", "on", "Ressource — navigation Chromium iframe via action Host"],
  ["18", "on", "Ressource privée réelle — iframe, octets, rejeu et révocation deux nœuds"],
  ["18b", "expiry", "Ressource privée — expiration naturelle de l’URL du chat, session valide"],
];
const work = process.argv[2];
if (!work) throw new Error("Private run directory required");
const results = new Map();
for (const phase of ["ui", "off", "on", "expiry"]) {
  const path = join(work, "report-" + phase + ".json");
  if (!existsSync(path)) continue;
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    continue;
  }
  function visit(s) {
    for (const spec of s.specs ?? [])
      for (const t of spec.tests ?? []) {
        const r = t.results?.at(-1);
        const key = phase + "|" + spec.title;
        const status =
          !r || ["skipped", "interrupted"].includes(r.status)
            ? "BLOCKED"
            : (r.errors ?? []).some((e) => /\bBLOCKED\b/.test(e.message ?? ""))
              ? "BLOCKED"
              : t.status === "expected" && r.status === "passed"
                ? "PASS"
                : "FAIL";
        results.set(key, results.has(key) ? "FAIL" : status);
      }
    for (const child of s.suites ?? []) visit(child);
  }
  for (const s of doc.suites ?? []) visit(s);
}
console.log("ADR-0193/0194/0196 — qualification locale, preuves ciblées");
const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
for (const [id, phase, title] of expected) {
  const status = results.get(phase + "|" + title) ?? "BLOCKED";
  counts[status]++;
  console.log(`#${id} ${status} [${phase}] ${title}`);
}
console.log(
  `TOTAL ${expected.length} — PASS ${counts.PASS} / FAIL ${counts.FAIL} / BLOCKED ${counts.BLOCKED}`,
);
console.log(
  "Un FAIL brut nécessite diagnostic (produit/fournisseur/harness), sans conversion automatique en PASS.",
);
if (counts.PASS !== expected.length) process.exitCode = 1;
