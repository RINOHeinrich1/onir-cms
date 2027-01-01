import type { TemplateManifest } from "@/domain/entities/visual-template";
import {
  resolveTemplateParams,
  type TemplateParamSchema,
  validateTemplateParamValues,
} from "@/domain/template-params";
import type { ProjectBundle, ProjectResolutionDiagnostic } from "./contracts";
import type { ProjectSpecCoverage, ProjectSpecGenerationResult } from "./spec-generation";

type Binding = ProjectBundle["spec"]["bindings"][number];
type Contract = TemplateManifest["dataContracts"][number];

export function rootCollections(contract: Contract): string[] {
  if (
    (contract.provider ?? "fiche_model") !== "fiche_model" ||
    contract.schema.type !== "object" ||
    contract.inputs.length !== 0
  )
    return [];
  return Object.entries(contract.schema.properties ?? {})
    .filter(
      ([key, node]) =>
        key.length > 0 &&
        key.length <= 64 &&
        !["__proto__", "constructor", "prototype"].includes(key) &&
        node.type === "array" &&
        node.items?.type === "object",
    )
    .map(([key]) => key);
}

// Only for server-generated proposals. Imported bundles keep their original mapping.
export function alignGeneratedBinding(binding: Binding, manifest: TemplateManifest): Binding {
  if (binding.mode !== "fiche_model" || binding.templateRef !== "template-main") return binding;
  const mapping = alignGeneratedMapping(
    binding.mapping,
    binding.contractKey,
    manifest.dataContracts,
  );
  return mapping === binding.mapping ? binding : { ...binding, mapping };
}

export function alignGeneratedMapping(
  raw: unknown,
  contractKey: string,
  contracts: readonly Contract[],
): unknown {
  const matches = contracts.filter((c) => c.key === contractKey);
  if (matches.length !== 1 || !matches[0] || !raw || typeof raw !== "object" || Array.isArray(raw))
    return raw;
  const destinations = rootCollections(matches[0]);
  const mapping = raw as Record<string, unknown>;
  if (
    destinations.length !== 1 ||
    mapping.collection === destinations[0] ||
    (Object.hasOwn(mapping, "collection") && typeof mapping.collection !== "string")
  )
    return raw;
  return { ...mapping, collection: destinations[0] };
}

export function checkDynamicCoverage(
  coverage: ProjectSpecCoverage,
  bundle: ProjectBundle,
  diagnostics: readonly Pick<ProjectResolutionDiagnostic, "code" | "path">[],
): ProjectSpecCoverage {
  const invalid = new Set<string>();
  const blocking = [...coverage.blocking];
  let index = 0;
  for (const [i, b] of bundle.spec.bindings.entries()) {
    if (b.mode !== "fiche_model") continue;
    const ordinal = index++;
    const path = `/spec/bindings/${i}`;
    const issues = diagnostics.filter((d) => d.path === path);
    if (
      !issues.some(
        (d) =>
          d.code === "binding_fiche_compile_failed" || d.code === "binding_fiche_mapping_invalid",
      )
    )
      continue;
    invalid.add(b.contractKey);
    blocking.push({
      code: issues.some((d) => d.code === "binding_fiche_mapping_invalid")
        ? "binding_fiche_mapping_invalid"
        : "binding_fiche_unavailable",
      path: `/ficheBindings/${ordinal}/mapping`,
      blocking: true,
    });
  }
  if (!invalid.size) return coverage;
  return {
    ...coverage,
    complete: false,
    blocking,
    mandatoryContracts: coverage.mandatoryContracts.map((c) =>
      c.provider === "fiche_model" && invalid.has(c.key) ? { ...c, bound: false, via: null } : c,
    ),
    evidence: (coverage.evidence ?? []).map((e) => ({
      ...e,
      contracts: e.contracts.filter(
        (k) => ![...invalid].some((key) => k.startsWith("fiche_model:" + key + "@")),
      ),
    })),
  };
}

type Selection = NonNullable<ProjectSpecGenerationResult["selectedTemplate"]>;

// Reuse only the same data ports. Never match on titles, positions, or model names.
export function adaptPresentation(
  saved: ProjectSpecGenerationResult,
  manifest: TemplateManifest,
  target: Selection,
  overrides: Record<string, string> | undefined,
) {
  const bundle = saved.bundle;
  const before = saved.selectedTemplate;
  if (
    !bundle ||
    !before ||
    !target.manifestSha256 ||
    !saved.specValid ||
    saved.status !== "spec_valid" ||
    !saved.coverage.complete ||
    saved.coverage.blocking.length
  )
    return null;
  const { spec } = bundle;
  const old = spec.dependencies.templates[0];
  if (
    spec.dependencies.templates.length !== 1 ||
    !old ||
    old.ref !== "template-main" ||
    old.publisherId !== before.publisherId ||
    old.key !== before.key ||
    old.version !== before.version ||
    old.manifestSha256 !== before.manifestSha256 ||
    target.publisherId !== manifest.publisher.id ||
    target.key !== manifest.id ||
    target.version !== manifest.version
  )
    return null;
  const same =
    before.publisherId === target.publisherId &&
    before.key === target.key &&
    before.version === target.version;
  if (same && before.manifestSha256 !== target.manifestSha256) return null;
  const contracts = manifest.dataContracts;
  if (
    contracts.length !== saved.coverage.mandatoryContracts.length ||
    contracts.some(
      (c) =>
        !saved.coverage.mandatoryContracts.some(
          (old) =>
            old.bound &&
            old.key === c.key &&
            old.version === c.version &&
            old.provider === (c.provider ?? "fiche_model"),
        ),
    ) ||
    spec.bindings.some(
      (b) =>
        b.templateRef !== old.ref ||
        !contracts.some((c) => c.key === b.contractKey && (c.provider ?? "fiche_model") === b.mode),
    )
  )
    return null;
  const schema = [...manifest.params] as TemplateParamSchema[];
  if (!same && validateTemplateParamValues(schema, overrides ?? {}).length) return null;
  const channel = (name: "page" | "widget") => {
    const current = spec.project.channels[name];
    return !current.enabled || same
      ? current
      : { ...current, params: resolveTemplateParams(schema, overrides ?? {}) };
  };
  const next: ProjectBundle = {
    ...bundle,
    spec: {
      ...spec,
      project: { ...spec.project, channels: { page: channel("page"), widget: channel("widget") } },
      dependencies: {
        ...spec.dependencies,
        templates: [{ ref: old.ref, ...target, manifestSha256: target.manifestSha256 }],
      },
      bindings: spec.bindings.map((b) => alignGeneratedBinding(b, manifest)),
    },
  };
  return next;
}
