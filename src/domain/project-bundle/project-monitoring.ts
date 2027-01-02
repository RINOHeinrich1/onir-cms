import {
  parameterSourceAllowed,
  reservedParameterKind,
} from "@/domain/business-views/parameter-contract";
import { validateBusinessViewParameterValue } from "@/domain/business-views/validation";
import type { ProjectBundle, ProjectSpec } from "./contracts";

export const DESTINATION_SLOT = "transfer-destination";
const HOOK = "transfer-validation";
const numericOps = ["sum", "avg", "min", "max"] as const;
const safe = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(name) &&
  !["__proto__", "prototype", "constructor"].includes(name);
const record = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw);
const exact = (raw: Record<string, unknown>, keys: string[]) =>
  Object.keys(raw).length === keys.length && keys.every((k) => Object.hasOwn(raw, k));

export function eligibleCollections(spec: ProjectSpec, requested?: string) {
  return spec.project.config.fiches.flatMap((f) => {
    const m = spec.dependencies.models.find((m) => m.ref === f.sourceModelRef);
    if (
      !m ||
      m.ownershipPolicy !== "shared" ||
      (requested && m.ref !== requested) ||
      m.definition.key !== f.key ||
      spec.project.registration.kind !== "explicit" ||
      spec.project.registration.profileModelRef === m.ref
    )
      return [];
    const fields = f.fields
      .filter(
        (field) =>
          safe(field.name) &&
          ["text", "textarea", "number", "select", "date", "email", "boolean", "phone"].includes(
            field.type,
          ) &&
          m.definition.fields.some(
            (other) => other.name === field.name && other.type === field.type,
          ),
      )
      .map((field) => ({ key: field.name, label: field.label }));
    return fields.length ? [{ key: f.key, label: m.definition.label, fields }] : [];
  });
}

export function monitoringSummary(spec: ProjectSpec, canTransfer: boolean, requested?: string) {
  const hook = spec.webhooks.find((h) => h.ref === HOOK);
  const indicators = spec.businessViews.map((v) => {
    const a = spec.attachments.find(
      (a) => a.kind === "declared" && a.viewRef === v.ref && a.enabled,
    );
    const active = a?.kind === "declared" ? a : null;
    const body = v.plan.plan;
    const parameters = (body.parameters ?? []).flatMap((p) => {
      if (
        !active ||
        !safe(p.name) ||
        reservedParameterKind(p.name) ||
        p.sensitive ||
        p.mapping ||
        !parameterSourceAllowed(p, "runtime") ||
        !active.parameterBindings.some((x) => x.parameter === p.name && x.source === "runtime") ||
        !["number", "integer", "string", "enum", "date", "boolean"].includes(p.type)
      )
        return [];
      const val = active.runtimeDefaults[p.name] ?? v.plan.runtimeDefaults?.[p.name];
      return [
        {
          key: p.name,
          label: p.label ?? p.name,
          type: p.type,
          options: p.options ?? [],
          value:
            typeof val === "string" || typeof val === "number" || typeof val === "boolean"
              ? String(val)
              : "",
        },
      ];
    });
    const metrics = (body.metrics ?? []).map((m) => ({
      alias: m.alias,
      op: m.op,
      field: m.arg?.kind === "field" ? m.arg.field : null,
      editable:
        !!active &&
        body.metrics?.length === 1 &&
        !body.having?.length &&
        m.arg?.kind === "field" &&
        numericOps.some((op) => op === m.op),
    }));
    return {
      ref: v.ref,
      title: v.title,
      question: v.question,
      surfaces: active?.surfaces ?? [],
      metrics,
      parameters,
      columns: active?.exposedColumns ?? [],
    };
  });
  const collections = canTransfer ? eligibleCollections(spec, requested) : [];
  return {
    indicators,
    collections,
    transferRequired: !!requested,
    transfer: hook
      ? {
          key: hook.ficheKey,
          fields: Array.isArray(hook.fieldMappings)
            ? hook.fieldMappings.flatMap((m) =>
                record(m) && typeof m.field === "string" ? [m.field] : [],
              )
            : [],
        }
      : null,
  };
}
export type MonitoringSummary = ReturnType<typeof monitoringSummary>;

// Every command changes one component. Identifiers, paths, scopes, SQL and permissions
// cannot be supplied by the browser. A fresh native preview must follow this edit.
export function adjustMonitoring(
  bundle: ProjectBundle,
  raw: unknown,
  canTransfer: boolean,
  requested?: string,
): ProjectBundle | null {
  if (!record(raw)) return null;
  const { spec } = bundle;
  const summary = monitoringSummary(spec, canTransfer, requested);
  if (raw.kind === "transfer" || raw.kind === "remove_transfer") {
    if (
      !canTransfer ||
      spec.webhooks.some((h) => h.ref !== HOOK) ||
      spec.dependencies.secrets.some((s) => s.ref !== DESTINATION_SLOT)
    )
      return null;
    if (raw.kind === "remove_transfer") {
      if (requested || !summary.transfer || !exact(raw, ["kind"])) return null;
      return {
        ...bundle,
        spec: { ...spec, webhooks: [], dependencies: { ...spec.dependencies, secrets: [] } },
      };
    }
    const source = summary.collections.find((f) => f.key === raw.key);
    const names = raw.fields;
    if (
      !exact(raw, ["kind", "key", "fields"]) ||
      !source ||
      !Array.isArray(names) ||
      !names.length ||
      names.length > 32 ||
      new Set(names).size !== names.length ||
      names.some((k) => !source.fields.some((f) => f.key === k))
    )
      return null;
    const fieldMappings = source.fields
      .filter((f) => names.includes(f.key))
      .map((f) => ({
        source: "field",
        field: f.key,
        target: f.key,
        required: false,
        fileMode: "signed_url",
      }));
    return {
      ...bundle,
      spec: {
        ...spec,
        dependencies: {
          ...spec.dependencies,
          secrets: [{ ref: DESTINATION_SLOT, label: "Adresse HTTPS de destination" }],
        },
        webhooks: [
          {
            ref: HOOK,
            ficheKey: source.key,
            name: "Transmission après validation",
            description: "Envoi des champs choisis après validation de la fiche.",
            enabledRequested: false,
            httpMethod: "POST",
            urlRef: DESTINATION_SLOT,
            headers: [],
            queryParams: [],
            bodyMode: "json",
            bodyTemplate: "",
            fieldMappings,
            triggers: [{ eventType: "fiche.validated", fieldKey: null, fieldKeys: null }],
            auth: { type: "none" },
            timeoutMs: 10000,
            maxAttempts: 3,
            retryBackoffMs: 30000,
            followRedirects: false,
            tlsVerify: true,
            allowInsecureHttp: false,
            allowPrivateNetwork: false,
          },
        ],
      },
    };
  }
  const view = spec.businessViews.find((v) => v.ref === raw.ref);
  const info = summary.indicators.find((v) => v.ref === raw.ref);
  if (!view || !info) return null;
  if (raw.kind === "default" && exact(raw, ["kind", "ref", "key", "value"])) {
    const param = view.plan.plan.parameters?.find((p) => p.name === raw.key);
    if (
      !param ||
      !info.parameters.some((p) => p.key === param.name) ||
      raw.value === null ||
      !validateBusinessViewParameterValue(param, raw.value)
    )
      return null;
    return {
      ...bundle,
      spec: {
        ...spec,
        attachments: spec.attachments.map((a) =>
          a.kind === "declared" && a.enabled && a.viewRef === view.ref
            ? { ...a, runtimeDefaults: { ...a.runtimeDefaults, [param.name]: raw.value } }
            : a,
        ),
      },
    };
  }
  if (raw.kind === "metric" && exact(raw, ["kind", "ref", "op", "title", "question"])) {
    const op = numericOps.find((x) => x === raw.op);
    const metric = view.plan.plan.metrics?.[0];
    if (
      !op ||
      !metric ||
      !info.metrics[0]?.editable ||
      typeof raw.title !== "string" ||
      typeof raw.question !== "string"
    )
      return null;
    const title = raw.title.trim(),
      question = raw.question.trim();
    if (
      !title ||
      title.length > 100 ||
      !question ||
      question.length > 500 ||
      (metric.op !== op && (view.title === title || view.question === question))
    )
      return null;
    const changed = {
      ...view,
      title,
      question,
      plan: { ...view.plan, plan: { ...view.plan.plan, metrics: [{ ...metric, op }] } },
    };
    return {
      ...bundle,
      spec: { ...spec, businessViews: spec.businessViews.map((v) => (v === view ? changed : v)) },
    };
  }
  return null;
}
