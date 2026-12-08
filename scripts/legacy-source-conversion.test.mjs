import assert from "node:assert/strict";
import { test } from "node:test";
import { planLegacySourceConfig } from "./legacy-source-conversion.mjs";

const field = (name, type = "text") => ({ name, type });
const model = (key, fields) => ({ key, fields, scope_mode: "global", chat_link_ids: [] });
const models = [
  model("connaissances", [field("titre"), field("contenu", "textarea")]),
  model("photos", [field("libelle"), field("description"), field("fichier", "file")]),
  model("liens", [field("libelle"), field("description"), field("url", "url")]),
  model("produits", [field("nom"), field("prix", "number"), field("document", "file")]),
];
const record = (
  id,
  legacy_id,
  model_key,
  scope_mode = "global",
  chat_link_ids = [],
  archivee = false,
) => ({ id, legacy_id, model_key, scope_mode, chat_link_ids, archivee });
const records = [
  record("k1", "old-k1", "connaissances"),
  record("k2", null, "connaissances", "restricted", ["link"]),
  record("k3", null, "connaissances", "restricted", ["other"]),
  record("k4", null, "connaissances", "global", [], true),
  record("p1", "old-p1", "photos"),
  record("l1", "old-l1", "liens"),
  record("a1", null, "produits"),
];
const base = {
  id: "config",
  mission: "inform",
  chat_link_id: "link",
  link_sources: { connaissances: true, phototheque: true, lien: true },
  data_selection: { mode: "all" },
  information_sources: {
    connaissances: { enabled: true, selection: { mode: "all", ids: [] } },
    medias: { enabled: false },
    fiches: { enabled: false },
  },
};
const run = (patch = {}, policies = {}) =>
  planLegacySourceConfig({ ...base, ...patch }, models, records, policies);
const source = (plan, key) => plan.informationSources.dataSources.models[key];

test("already unified, including an intentionally empty map, is untouched", () => {
  assert.equal(run({ information_sources: { dataSources: { models: {} } } }).status, "unified");
});
test("explicit selected-empty is preserved and previous adapter access is reported", () => {
  const plan = run({
    information_sources: {
      ...base.information_sources,
      connaissances: { enabled: true, selection: { mode: "selected", ids: [] } },
    },
  });
  assert.equal(plan.status, "ready");
  assert.deepEqual(source(plan, "connaissances").ficheIds, []);
  assert.equal(source(plan, "connaissances").mode, "selected");
  assert.deepEqual(plan.counts.connaissances, {
    scopeEligible: 2,
    historicalAdapterEligible: 2,
    selectedEligible: 0,
    selectedIds: 0,
  });
  assert.ok(plan.warnings.includes("selected_empty_now_excludes_all:connaissances"));
});
test("canonical aliases deduplicate without adding restricted records", () => {
  const plan = run({
    information_sources: {
      ...base.information_sources,
      connaissances: { enabled: true, selection: { mode: "selected", ids: ["k1", "old-k1"] } },
    },
  });
  assert.deepEqual(source(plan, "connaissances").ficheIds, ["k1"]);
  assert.equal(plan.counts.connaissances.selectedEligible, 1);
});
test("all preserves scope and excludes archived or other-link rows", () => {
  const plan = run();
  assert.equal(plan.status, "ready");
  assert.equal(plan.counts.connaissances.selectedEligible, 2);
  assert.deepEqual(source(plan, "connaissances").fieldUsage, {
    titre: "context",
    contenu: "context",
  });
  assert.equal(source(plan, "photos"), undefined);
});
test("media IDs are split by model and old aliases are resolved", () => {
  const plan = run({
    information_sources: {
      ...base.information_sources,
      medias: {
        enabled: true,
        types: ["photo", "lien"],
        access: "on_demand",
        selection: { mode: "selected", ids: ["old-p1", "old-l1"] },
      },
    },
  });
  assert.deepEqual(source(plan, "photos").ficheIds, ["p1"]);
  assert.deepEqual(source(plan, "liens").ficheIds, ["l1"]);
  assert.equal(source(plan, "photos").fieldUsage.fichier, "context_and_source");
  assert.equal(Object.hasOwn(source(plan, "photos"), "retrievalTiming"), false);
});
test("illustration respects both stored restrictions and the link flags", () => {
  const plan = run({
    link_sources: { ...base.link_sources, lien: false },
    data_selection: { mode: "selected", mediaIds: [] },
    information_sources: {
      ...base.information_sources,
      medias: {
        enabled: true,
        types: ["photo", "lien"],
        access: "illustration",
        selection: { mode: "all", ids: [] },
      },
    },
  });
  assert.equal(source(plan, "liens"), undefined);
  assert.equal(source(plan, "photos").mode, "selected");
  assert.deepEqual(source(plan, "photos").ficheIds, []);
  assert.ok(plan.warnings.includes("illustration_selection_differs:photos"));
});
test("old search tools need explicit root field policies and do not recreate unknown models", () => {
  const information_sources = {
    ...base.information_sources,
    fiches: {
      enabled: true,
      ficheTypes: ["produits", "unknown"],
      statusMode: "hidden_fixed",
      fixedStatusKeys: [],
      sortMode: "fair_rotation",
    },
  };
  const blocked = run({ information_sources });
  assert.equal(blocked.status, "blocked");
  assert.ok(blocked.blockers.includes("review_tool_fields:produits"));
  assert.ok(blocked.warnings.includes("unknown_tool_model_ignored:unknown"));
  assert.equal(
    run({ information_sources }, { produits: { document: "context_and_source" } }).status,
    "blocked",
  );
  const approved = run(
    { information_sources },
    { produits: { nom: "context_and_source", prix: "context" } },
  );
  assert.equal(approved.status, "ready");
  assert.deepEqual(source(approved, "produits").fieldUsage, {
    nom: "context_and_source",
    prix: "context",
  });
});
test("tool overlap cannot broaden a selected knowledge model", () => {
  const plan = run(
    {
      information_sources: {
        ...base.information_sources,
        connaissances: { enabled: true, selection: { mode: "selected", ids: [] } },
        fiches: { enabled: true, ficheTypes: ["connaissances"] },
      },
    },
    { connaissances: { titre: "context_and_source" } },
  );
  assert.equal(source(plan, "connaissances").mode, "selected");
  assert.deepEqual(source(plan, "connaissances").ficheIds, []);
  assert.ok(plan.warnings.includes("tool_overlap_preserves_existing_source:connaissances"));
});
test("non-default status/rotation and missing IDs block writes", () => {
  const plan = run(
    {
      information_sources: {
        ...base.information_sources,
        connaissances: { enabled: true, selection: { mode: "selected", ids: ["missing"] } },
        fiches: { enabled: true, ficheTypes: ["produits"], fixedStatusKeys: ["approved"] },
      },
    },
    { produits: {} },
  );
  assert.equal(plan.status, "blocked");
  assert.ok(plan.blockers.includes("non_default_legacy_tool_policy"));
  assert.ok(plan.blockers.includes("unresolved_selected_id:connaissances"));
});
test("collect mission never gains information models", () => {
  const plan = run({ mission: "collect" });
  assert.equal(plan.status, "ready");
  assert.deepEqual(Object.keys(plan.informationSources.dataSources.models), []);
});
test("fallback uses link flags and the legacy data_selection, not mission defaults", () => {
  const plan = run({
    mission: null,
    information_sources: null,
    link_sources: { connaissances: true, phototheque: false, lien: false },
    data_selection: { mode: "selected", connaissanceIds: ["old-k1"] },
  });
  assert.equal(plan.status, "ready");
  assert.deepEqual(source(plan, "connaissances").ficheIds, ["k1"]);
  assert.equal(source(plan, "photos"), undefined);
});
test("a mission with missing information sources cannot silently change routing", () => {
  assert.ok(
    run({ information_sources: null }).blockers.includes(
      "missing_information_sources_with_mission",
    ),
  );
});
test("IDs selected for one media model do not count as an empty historical selection in the other", () => {
  const plan = run({
    information_sources: {
      ...base.information_sources,
      medias: {
        enabled: true,
        types: ["photo", "lien"],
        access: "on_demand",
        selection: { mode: "selected", ids: ["old-p1"] },
      },
    },
  });
  assert.equal(plan.counts.liens.historicalAdapterEligible, 0);
  assert.equal(plan.counts.liens.selectedEligible, 0);
  assert.deepEqual(source(plan, "liens").ficheIds, []);
});

test("materialization is explicit per approved config and never becomes all", () => {
  const selectedEmpty = {
    ...base.information_sources,
    connaissances: { enabled: true, selection: { mode: "selected", ids: [] } },
  };
  const notApproved = run({ information_sources: selectedEmpty });
  assert.deepEqual(source(notApproved, "connaissances").ficheIds, []);
  const approved = planLegacySourceConfig(
    { ...base, information_sources: selectedEmpty },
    models,
    records,
    {},
    { materializeEmpty: { connaissances: true } },
  );
  assert.equal(approved.status, "ready");
  assert.equal(source(approved, "connaissances").mode, "selected");
  assert.deepEqual(source(approved, "connaissances").ficheIds, ["k1", "k2"]);
  assert.equal(source(approved, "connaissances").mode === "all", false);
  assert.ok(approved.warnings.includes("selected_empty_materialized:connaissances"));
  assert.ok(!approved.warnings.includes("selected_empty_now_excludes_all:connaissances"));
});
