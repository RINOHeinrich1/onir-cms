import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "vitest";
import type { Actor } from "@/application/actor";
import type { FicheModelImportEntry } from "@/application/ports/fiche-collecte-repository";
import { exportFicheModel } from "@/application/use-cases/fiches-collecte/export-fiche-model";
import { importFicheModel } from "@/application/use-cases/fiches-collecte/import-fiche-model";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { exportedModel } from "@/domain/fiche-model-bundle";

const actor: Actor = { id: "actor", organizationId: "org", role: "admin", isSuperAdmin: false };
const fixture = () =>
  JSON.parse(readFileSync("docs/examples/immersive-library-album.fiche-model-bundle.json", "utf8"));
function deps(existing: FicheCollecte[] = []) {
  const calls: FicheModelImportEntry[][] = [];
  return {
    calls,
    fiches: {
      list: async () => existing,
      createBundle: async (org: string, entries: FicheModelImportEntry[], user: string) => {
        assert.equal(org, actor.organizationId);
        assert.equal(user, actor.id);
        calls.push(entries);
        return [];
      },
    },
  };
}
it("importe un bundle réel dans une seule opération atomique, enfants en premier", async () => {
  const bundle = fixture();
  bundle.models.reverse();
  const d = deps();
  await importFicheModel(d, actor, bundle, true);
  assert.equal(d.calls.length, 0);
  await importFicheModel(d, actor, bundle);
  assert.equal(d.calls.length, 1);
  assert.deepEqual(
    d.calls[0]?.map((entry) => entry.input.key),
    ["pages", "livres"],
  );
});
it("refuse les cycles, les modèles manquants et les clés non canoniques sans écriture", async () => {
  const d = deps();
  const cyclic = fixture();
  cyclic.models[0].fields.push({
    name: "livre",
    label: "Livre",
    type: "fiche",
    ficheKey: "livres",
    required: false,
  });
  await assert.rejects(importFicheModel(d, actor, cyclic, true), /Cycle/);
  const incomplete = fixture();
  incomplete.models.shift();
  await assert.rejects(importFicheModel(d, actor, incomplete), /Sous-modèle manquant/);
  const nonCanonical = fixture();
  nonCanonical.models[0].key = " pages ";
  await assert.rejects(importFicheModel(d, actor, nonCanonical), /canonique/);
  assert.equal(d.calls.length, 0);
});
it("n'élargit pas les portées restreintes ou absentes à l'import et à l'export", async () => {
  const bundle = fixture();
  bundle.models[0].defaultScopeMode = "restricted";
  delete bundle.models[1].defaultScopeMode;
  const d = deps();
  const preview = await importFicheModel(d, actor, bundle, true);
  assert.equal(preview.warnings.length, 2);
  await importFicheModel(d, actor, bundle);
  assert.deepEqual(
    d.calls[0]?.map((entry) => entry.defaultScopeMode),
    ["none", "none"],
  );
  const model = {
    ...bundle.models[0],
    id: "model",
    organizationId: "org",
    version: 1,
    scopeMode: "restricted",
    defaultScopeMode: "global",
    createdBy: null,
    createdAt: "",
    updatedAt: "",
  } as FicheCollecte;
  assert.equal(exportedModel(model).defaultScopeMode, "none");
  const exported = await exportFicheModel(
    { fiches: { list: async () => [model], findById: async () => model } },
    actor,
    model.id,
  );
  assert.equal(exported.models[0]?.defaultScopeMode, "none");
  assert.equal(exported.warnings?.length, 1);
});
it("refuse un conflit avant d'appeler le writer", async () => {
  const bundle = fixture();
  const d = deps([{ key: "pages" } as FicheCollecte]);
  assert.equal(
    (await importFicheModel(d, actor, bundle, true)).models.some((m) => m.exists),
    true,
  );
  await assert.rejects(importFicheModel(d, actor, bundle), /déjà existant/);
  assert.equal(d.calls.length, 0);
});
