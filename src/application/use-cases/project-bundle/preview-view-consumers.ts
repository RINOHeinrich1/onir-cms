import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import { parameterSourceAllowed } from "@/domain/business-views/parameter-contract";
import type { BusinessViewSurface } from "@/domain/business-views/runtime-attachment";
import { declaredInputs, serverSources } from "@/domain/business-views/runtime-context";
import { resolveRuntimeParameters } from "@/domain/business-views/runtime-parameters";
import type { DataInputType, TemplateDataContract } from "@/domain/data-contracts";
import type { TemplateManifest } from "@/domain/entities/visual-template";
import type {
  DeclaredViewAttachment,
  ProjectBusinessView,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";
import { resolveTemplateParams } from "@/domain/template-params";
import { ownerSurfaceAllowed } from "./preview-model-policy";

const fakeId = "00000000-0000-4000-8000-000000000001";
function inputTypeCompatible(type: DataInputType, parameter: BusinessViewParameterDefinition) {
  switch (type) {
    case "string":
      return ["string", "date", "datetime", "enum"].includes(parameter.type);
    case "integer":
      return ["integer", "number"].includes(parameter.type);
    default:
      return type === parameter.type;
  }
}

/** Validate a prospective public/chat consumer without executing it. Test
 * values are only the portable DSL fixtures or synthetic server values.
 * Runtime still validates real values, optional omissions and permissions. */
export function inspectViewConsumer(input: {
  spec: ProjectSpec;
  view: ProjectBusinessView;
  attachment: DeclaredViewAttachment;
  surface: BusinessViewSurface;
  template?: { contract: TemplateDataContract; manifest: TemplateManifest };
}): "checked" | "mapping_required" | "blocked" {
  const { spec, view, attachment, surface, template } = input;
  const defs = view.plan.plan.parameters ?? [];
  const bound = (name: string, source: Parameters<typeof parameterSourceAllowed>[1]) =>
    attachment.parameterBindings.some((b) => b.parameter === name && b.source === source);
  const context = serverSources(
    defs,
    {
      organizationId: fakeId,
      linkId: fakeId,
      ...(ownerSurfaceAllowed(spec, surface) ? { appUserId: fakeId } : {}),
      ...(surface === "chat" ? { conversationId: fakeId } : {}),
    },
    new Date("2030-01-15T00:00:00.000Z"),
  );
  if (
    defs.some((d) => d.allowedSources?.includes("actor") && !Object.hasOwn(context.actor, d.name))
  )
    return "blocked";
  for (const [source, values] of Object.entries(context)) {
    if (Object.keys(values).some((name) => !bound(name, source as "actor" | "system")))
      return "blocked";
  }
  const runtime: Record<string, unknown> = Object.create(null);
  const settings: Record<string, unknown> = Object.create(null);
  const assistant: Record<string, unknown> = Object.create(null);
  if (template) {
    const { contract, manifest } = template;
    for (const entry of contract.inputs) {
      const d = defs.find((x) => x.name === entry.key);
      if (
        !d ||
        !bound(d.name, "runtime") ||
        !parameterSourceAllowed(d, "runtime") ||
        !inputTypeCompatible(entry.type, d)
      )
        return "blocked";
      if (Object.hasOwn(view.plan.testVariables, d.name))
        runtime[d.name] = view.plan.testVariables[d.name];
    }
    if (!declaredInputs(contract.inputs, runtime)) return "mapping_required";
    const channel = spec.project.channels[surface === "widget" ? "widget" : "page"];
    const values = resolveTemplateParams(manifest.params, channel.params);
    for (const b of attachment.parameterBindings) {
      if (b.source !== "template" || !Object.hasOwn(values, b.parameter)) continue;
      const raw = channel.params[b.parameter];
      if (raw && typeof raw === "object" && Object.hasOwn(raw, "$asset")) return "mapping_required";
      settings[b.parameter] = values[b.parameter];
    }
  } else if (surface === "chat") {
    for (const d of defs) {
      if (
        !d.sensitive &&
        bound(d.name, "assistant") &&
        !d.allowedSources?.some((s) => s === "actor" || s === "system") &&
        Object.hasOwn(view.plan.testVariables, d.name)
      )
        assistant[d.name] = view.plan.testVariables[d.name];
    }
  } else {
    // No manifest consumer: backoffice/public invocation is not qualified here.
    return "mapping_required";
  }
  const result = resolveRuntimeParameters({
    definitions: defs,
    runtimeDefaultsView: view.plan.runtimeDefaults ?? {},
    runtimeDefaultsAttachment: attachment.runtimeDefaults,
    sources: { ...context, runtime, template: settings, assistant },
  });
  return result.ok
    ? "checked"
    : result.errors.every((e) => e.code === "MISSING_PARAMETER")
      ? "mapping_required"
      : "blocked";
}
