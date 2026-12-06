import assert from "node:assert/strict";
import { it } from "vitest";
import { resolveTemplateFicheBinding } from "@/application/use-cases/visual-templates/resolve-template-fiche-binding";
import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";

const scope = {
  organizationId: "org",
  templateVersionId: "version",
  contractKey: "library",
  linkId: "link",
  surface: "page",
} as const;
const def = { ...scope, linkId: null, surface: null } as const;
const fiche: TemplateFicheBinding = {
  ...def,
  id: "fiche",
  mode: "fiche_model",
  modelId: "model",
  modelVersion: 1,
  mapping: {},
  maxRows: 1,
  revision: 1,
};
function deps(input: { override?: TemplateFicheBinding; fallback?: TemplateFicheBinding }) {
  return {
    fiches: {
      findPublished: async (s: TemplateFicheBindingScope) =>
        (s.linkId ? input.override : input.fallback) ?? null,
      listPublished: async () => [],
      upsert: async () => {
        throw new Error("upsert non utilisé");
      },
    },
  };
}
it("surcharge fiche prioritaire, désactivation sans fallback", async () => {
  assert.equal(
    (
      await resolveTemplateFicheBinding(
        deps({ override: { ...scope, id: "off", revision: 1, mode: "disabled" }, fallback: fiche }),
        scope,
      )
    ).provider,
    "disabled",
  );
  assert.equal(
    (await resolveTemplateFicheBinding(deps({ override: { ...fiche, ...scope } }), scope)).provider,
    "fiche_model",
  );
});
it("défaut fiche puis unbound", async () => {
  assert.equal(
    (await resolveTemplateFicheBinding(deps({ fallback: fiche }), scope)).provider,
    "fiche_model",
  );
  assert.equal((await resolveTemplateFicheBinding(deps({}), scope)).provider, "unbound");
});
it("ne se replie pas si une surcharge est invalide", async () => {
  await assert.rejects(
    resolveTemplateFicheBinding(
      deps({ override: { ...fiche, ...scope, surface: "widget" as const } }),
      scope,
    ),
    (e) => e instanceof TemplateFicheError && e.code === "DATA_UNAUTHORIZED",
  );
});
