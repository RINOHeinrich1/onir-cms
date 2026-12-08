import { createHash } from "node:crypto";

const own = (object, key) => Object.hasOwn(object, key);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ids = (value) =>
  Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === "string" && id !== ""))]
    : [];
export const configRef = (id) => createHash("sha256").update(id).digest("hex").slice(0, 16);
const builtins = {
  connaissances: { titre: "context", contenu: "context" },
  photos: {
    libelle: "context_and_source",
    description: "context_and_source",
    fichier: "context_and_source",
  },
  liens: {
    libelle: "context_and_source",
    description: "context_and_source",
    url: "context_and_source",
  },
};
const toolFieldTypes = new Set([
  "text",
  "textarea",
  "select",
  "multi",
  "url",
  "email",
  "number",
  "date",
]);
const usages = new Set(["excluded", "context", "context_and_source"]);

function selection(raw, key, legacy = false) {
  const selected = raw?.mode === "selected";
  return {
    mode: selected ? "selected" : "all",
    ids: selected
      ? ids(
          legacy
            ? [
                ...ids(raw?.[key === "connaissances" ? "connaissanceIds" : "mediaIds"]),
                ...ids(raw?.ficheIds),
              ]
            : raw?.ids,
        )
      : [],
  };
}

function canonicalSelection(sel, records, key) {
  if (sel.mode === "all") return { mode: "all", ficheIds: [] };
  const wanted = new Set(sel.ids);
  return {
    mode: "selected",
    ficheIds: records
      .filter((f) => f.model_key === key && (wanted.has(f.id) || wanted.has(f.legacy_id)))
      .map((f) => f.id)
      .sort(),
  };
}

function intersect(a, b) {
  if (a.mode === "all") return b;
  if (b.mode === "all") return a;
  const allowed = new Set(b.ficheIds);
  return { mode: "selected", ficheIds: a.ficheIds.filter((id) => allowed.has(id)) };
}

function visible(f, model, linkId) {
  return (
    !f.archivee &&
    (f.scope_mode === "global" ||
      (f.scope_mode === "inherit" &&
        (model.scope_mode === "global" || model.chat_link_ids?.includes(linkId))) ||
      (f.scope_mode === "restricted" && f.chat_link_ids?.includes(linkId)))
  );
}

function validSelection(raw, legacy = false) {
  if (raw == null) return true;
  if (!object(raw) || (raw.mode !== undefined && raw.mode !== "all" && raw.mode !== "selected"))
    return false;
  const keys = legacy ? ["connaissanceIds", "mediaIds", "ficheIds"] : ["ids"];
  return keys.every(
    (key) =>
      raw[key] === undefined ||
      (Array.isArray(raw[key]) && raw[key].every((id) => typeof id === "string" && id !== "")),
  );
}

/** One-time migration planner; never reads fiche values or changes a scope. */
export function planLegacySourceConfig(
  row,
  models,
  records,
  reviewedToolFields = {},
  options = {},
) {
  const info = row.information_sources;
  const ref = configRef(row.id);
  if (object(info?.dataSources?.models)) return { ref, status: "unified" };
  const blockers = [];
  const warnings = [];
  const counts = Object.create(null);
  const toolFieldsForReview = Object.create(null);
  const sources = Object.create(null);
  const materializeEmpty = options.materializeEmpty ?? {};
  const catalog = new Map(models.map((model) => [model.key, model]));
  const missionRoute = row.mission != null && object(info);
  const flags = row.link_sources ?? {};
  const flag = (key) => flags[key] !== false;
  if (info != null && !object(info)) blockers.push("invalid_information_sources");
  if (info?.dataSources != null) blockers.push("invalid_unified_configuration");
  if (row.link_sources != null && !object(row.link_sources)) blockers.push("invalid_link_sources");
  if (
    ["connaissances", "phototheque", "lien"].some(
      (key) => flags[key] !== undefined && typeof flags[key] !== "boolean",
    )
  )
    blockers.push("invalid_link_source_flag");
  if (info?.modelSources != null) blockers.push("historical_modelSources_requires_explicit_review");
  if (row.mission != null && !["collect", "inform", "hybrid"].includes(row.mission))
    blockers.push("invalid_mission");
  if (row.mission != null && info == null)
    blockers.push("missing_information_sources_with_mission");
  if (
    !validSelection(row.data_selection, true) ||
    !validSelection(info?.connaissances?.selection) ||
    !validSelection(info?.medias?.selection)
  )
    blockers.push("invalid_selection");
  const knowledge = info?.connaissances ?? {};
  const media = info?.medias ?? {};
  const collectOnly = missionRoute && row.mission === "collect";
  if (collectOnly && (knowledge.enabled || media.enabled || info?.fiches?.enabled))
    warnings.push("collect_mission_ignores_information_sources");
  const mediaTypes = Array.isArray(media.types) ? media.types : ["photo", "lien"];
  const mediaAccess = media.access ?? "on_demand";
  if (media.enabled && !["illustration", "on_demand"].includes(mediaAccess))
    blockers.push("invalid_media_access");
  if (
    media.enabled &&
    ((media.types !== undefined && !Array.isArray(media.types)) ||
      mediaTypes.some((type) => !["photo", "lien"].includes(type)))
  )
    blockers.push("invalid_media_types");
  if (missionRoute && media.enabled && mediaTypes.length === 0)
    blockers.push("enabled_media_without_type");
  const active = {
    connaissances:
      !collectOnly && (missionRoute ? knowledge.enabled === true : flag("connaissances")),
    photos:
      !collectOnly &&
      (missionRoute
        ? media.enabled === true &&
          mediaTypes.includes("photo") &&
          (mediaAccess !== "illustration" || flag("phototheque"))
        : flag("phototheque")),
    liens:
      !collectOnly &&
      (missionRoute
        ? media.enabled === true &&
          mediaTypes.includes("lien") &&
          (mediaAccess !== "illustration" || flag("lien"))
        : flag("lien")),
  };
  for (const key of Object.keys(builtins)) {
    if (!active[key]) continue;
    const model = catalog.get(key);
    if (!model) {
      blockers.push(`missing_model:${key}`);
      continue;
    }
    const sel = missionRoute
      ? selection(key === "connaissances" ? knowledge.selection : media.selection, key)
      : selection(row.data_selection, key, true);
    let canonical = canonicalSelection(sel, records, key);
    let adapterSelection = canonical;
    let adapterInput = sel;
    const legacyEligible = records.filter(
      (f) => f.model_key === key && visible(f, model, row.chat_link_id),
    );
    let materializedEmpty = false;
    if (sel.mode === "selected" && sel.ids.length === 0 && materializeEmpty[key] === true) {
      canonical = {
        mode: "selected",
        ficheIds: [...new Set(legacyEligible.map((f) => f.id))].sort(),
      };
      materializedEmpty = true;
      warnings.push(`selected_empty_materialized:${key}`);
    }
    // The current historical illustration endpoint also reads data_selection.
    // Keep the more restrictive of the stored source selection and that selection.
    if (missionRoute && key !== "connaissances" && mediaAccess === "illustration") {
      const endpointInput = selection(row.data_selection, key, true);
      const endpoint = canonicalSelection(endpointInput, records, key);
      if (JSON.stringify(endpoint) !== JSON.stringify(canonical))
        warnings.push(`illustration_selection_differs:${key}`);
      adapterSelection = endpoint;
      adapterInput = endpointInput;
      canonical = intersect(canonical, endpoint);
    }
    const fields = new Map((model.fields ?? []).map((field) => [field.name, field.type]));
    const compatible = (name) =>
      name === "fichier"
        ? ["file", "image"].includes(fields.get(name))
        : name === "url"
          ? fields.get(name) === "url"
          : ["text", "textarea"].includes(fields.get(name));
    const fieldUsage = Object.fromEntries(
      Object.entries(builtins[key]).filter(([name]) => compatible(name)),
    );
    if (Object.keys(fieldUsage).length !== Object.keys(builtins[key]).length)
      blockers.push(`builtin_fields_missing:${key}`);
    sources[key] = {
      enabled: true,
      ...canonical,
      fieldUsage,
      retrievalTiming: "immediate",
      restitutionTiming: "immediate",
    };
    const selected = new Set(canonical.ficheIds);
    const after =
      canonical.mode === "all"
        ? legacyEligible.length
        : legacyEligible.filter((f) => selected.has(f.id)).length;
    const adapterIds = new Set(adapterSelection.ficheIds);
    const adapterCount =
      adapterInput.mode === "all" || adapterInput.ids.length === 0
        ? legacyEligible.length
        : legacyEligible.filter((f) => adapterIds.has(f.id)).length;
    counts[key] = {
      scopeEligible: legacyEligible.length,
      historicalAdapterEligible: adapterCount,
      selectedEligible: after,
      selectedIds: selected.size,
    };
    if (after < adapterCount) warnings.push(`historical_adapter_scope_reduced:${key}`);
    if (canonical.ficheIds.length > 2000) blockers.push(`too_many_selected_ids:${key}`);
    if (
      canonical.mode === "selected" &&
      canonical.ficheIds.length === 0 &&
      adapterCount > 0 &&
      !materializedEmpty
    )
      warnings.push(`selected_empty_now_excludes_all:${key}`);
    if (
      sel.mode === "selected" &&
      sel.ids.some((id) => !records.some((f) => f.id === id || f.legacy_id === id))
    )
      blockers.push(`unresolved_selected_id:${key}`);
    if (
      key === "connaissances" &&
      sel.mode === "selected" &&
      sel.ids.some(
        (id) => !records.some((f) => f.model_key === key && (f.id === id || f.legacy_id === id)),
      )
    )
      warnings.push(`selected_id_other_model:${key}`);
    if (key !== "connaissances")
      warnings.push(
        `media_${missionRoute ? mediaAccess : "legacy"}_becomes_generic_immediate:${key}`,
      );
  }
  if (knowledge.enabled && knowledge.maxEntries !== undefined && knowledge.maxEntries !== 40)
    warnings.push("knowledge_maxEntries_replaced_by_model_retrieval");
  if (media.enabled) warnings.push("media_maxResults_replaced_by_model_retrieval");
  const tool = missionRoute ? info?.fiches : row.search_tool;
  if (!collectOnly && tool?.enabled === true) {
    if (
      !Array.isArray(tool.ficheTypes) ||
      tool.ficheTypes.some((key) => typeof key !== "string" || key === "")
    )
      blockers.push("invalid_tool_model_keys");
    if (
      (tool.fixedStatusKeys?.length ?? 0) > 0 ||
      (tool.statusMode !== undefined && tool.statusMode !== "hidden_fixed") ||
      (tool.sortMode !== undefined && tool.sortMode !== "fair_rotation")
    )
      blockers.push("non_default_legacy_tool_policy");
    warnings.push("legacy_tool_rotation_count_pagination_replaced_by_generic_retrieval");
    for (const key of ids(tool.ficheTypes)) {
      const model = catalog.get(key);
      if (!model) {
        warnings.push(`unknown_tool_model_ignored:${key}`);
        continue;
      }
      const allowed = new Set(
        (model.fields ?? []).filter((f) => toolFieldTypes.has(f.type)).map((f) => f.name),
      );
      // Do not infer publication rights from an arbitrary model schema. The operator
      // must approve a root scalar policy explicitly, including an empty policy.
      toolFieldsForReview[key] = [...allowed].sort();
      const policy = own(reviewedToolFields, key) ? reviewedToolFields[key] : undefined;
      if (
        !object(policy) ||
        Object.keys(policy).length > 2000 ||
        Object.entries(policy).some(
          ([name, usage]) => name.length > 120 || !allowed.has(name) || !usages.has(usage),
        )
      ) {
        blockers.push(`review_tool_fields:${key}`);
        continue;
      }
      if (own(sources, key)) {
        // A historical tool may have exposed more rows than a selected source.
        // Never turn a selected source into all or add new fields by union.
        warnings.push(`tool_overlap_preserves_existing_source:${key}`);
        continue;
      }
      sources[key] = {
        enabled: true,
        mode: "all",
        ficheIds: [],
        fieldUsage: policy,
        retrievalTiming: "immediate",
        restitutionTiming: "immediate",
      };
      counts[key] = {
        scopeEligible: records.filter(
          (f) => f.model_key === key && visible(f, model, row.chat_link_id),
        ).length,
        activeModelRows: records.filter((f) => f.model_key === key && !f.archivee).length,
      };
    }
  }
  if (
    missionRoute &&
    ["inform", "hybrid"].includes(row.mission) &&
    Object.keys(sources).length === 0
  )
    blockers.push("information_mission_without_enabled_model");
  return {
    ref,
    status: blockers.length ? "blocked" : "ready",
    warnings: [...new Set(warnings)],
    blockers: [...new Set(blockers)],
    counts,
    toolFieldsForReview,
    // Preserve the other historical JSON properties for rollback/08.B; runtime
    // uses dataSources when present. Never change mission, snapshot ID or version.
    informationSources: { ...(info ?? {}), dataSources: { models: sources } },
  };
}
