import assert from "node:assert/strict";
import { it } from "vitest";
import { resolveTemplateFicheBinding } from "@/application/use-cases/visual-templates/resolve-template-fiche-binding";
import type { TemplateDataBinding } from "@/domain/template-data";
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
const sql: TemplateDataBinding = {
  id: "sql",
  organizationId: scope.organizationId,
  templateVersionId: scope.templateVersionId,
  contractKey: scope.contractKey,
  provider: "sql",
  enabled: true,
  name: "SQL",
  isDefault: true,
  queryText: "",
  rootPath: "",
  rootKey: "",
  children: [],
  queryInputs: [],
  invalidateOn: "none",
  cacheTtlSeconds: 0,
  maxRows: 1,
  revision: 1,
};
function deps(input: {
  override?: TemplateFicheBinding;
  fallback?: TemplateFicheBinding;
  selection?: string;
  sql?: TemplateDataBinding | null;
  defaultSql?: TemplateDataBinding;
}) {
  return {
    fiches: {
      findPublished: async (s: TemplateFicheBindingScope) =>
        (s.linkId ? input.override : input.fallback) ?? null,
      listPublished: async () => [],
      upsert: async () => {
        throw new Error("upsert non utilisé");
      },
    },
    links: {
      list: async () => (input.selection ? { library: input.selection } : {}),
      replace: async () => {},
    },
    sql: {
      findById: async () => input.sql ?? null,
      findDefault: async () => input.defaultSql ?? null,
    },
  };
}
it("surcharge fiche prioritaire, désactivation sans fallback", async () => {
  assert.equal(
    (
      await resolveTemplateFicheBinding(
        deps({
          override: { ...scope, id: "off", revision: 1, mode: "disabled" },
          fallback: fiche,
          selection: sql.id,
          sql,
        }),
        scope,
      )
    ).provider,
    "disabled",
  );
  assert.equal(
    (
      await resolveTemplateFicheBinding(
        deps({ override: { ...fiche, ...scope }, selection: sql.id, sql }),
        scope,
      )
    ).provider,
    "fiche_model",
  );
});
it("surcharge SQL historique avant défaut fiche", async () => {
  assert.equal(
    (await resolveTemplateFicheBinding(deps({ selection: sql.id, sql, fallback: fiche }), scope))
      .provider,
    "sql",
  );
});
it("défaut fiche avant défaut SQL, puis SQL et unbound", async () => {
  assert.equal(
    (await resolveTemplateFicheBinding(deps({ fallback: fiche, defaultSql: sql }), scope)).provider,
    "fiche_model",
  );
  assert.equal(
    (await resolveTemplateFicheBinding(deps({ defaultSql: sql }), scope)).provider,
    "sql",
  );
  assert.equal((await resolveTemplateFicheBinding(deps({}), scope)).provider, "unbound");
});
it("ne se replie pas si une surcharge est invalide", async () => {
  for (const input of [
    { selection: "absente", fallback: fiche },
    { selection: sql.id, sql: { ...sql, templateVersionId: "autre" }, fallback: fiche },
    { override: { ...fiche, ...scope, surface: "widget" as const }, defaultSql: sql },
  ])
    await assert.rejects(
      resolveTemplateFicheBinding(deps(input), scope),
      (e) => e instanceof TemplateFicheError && e.code === "DATA_UNAUTHORIZED",
    );
});
