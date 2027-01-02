"use client";

import type { TemplateUsecase } from "@/domain/entities/visual-template";
import type { TemplateEditorManifest } from "@/domain/template-editor";
import {
  mergeTemplateParams,
  type TemplateParamSchema,
  type TemplateParamValues,
} from "@/domain/template-params";
import { latestTemplateVersion } from "@/domain/template-version";
import type { WidgetDisplay } from "@/domain/widget";
import type { ProjectOrientation } from "./project-orientation";
import type { VisualTemplateOption } from "./types";

export function usecaseForOrientation(
  orientation: ProjectOrientation | null,
): TemplateUsecase | null {
  if (orientation === "website") return "website";
  if (orientation === "assistant") return "ai_assistant";
  if (orientation === "business-monitoring") return "observability";
  return null;
}

export function filterTemplatesForUsecase(
  templates: VisualTemplateOption[],
  usecase: TemplateUsecase | null,
): VisualTemplateOption[] {
  if (usecase === null) return templates;
  return templates
    .map((template) => ({
      ...template,
      versions: template.versions.filter((entry) => entry.supportedUsecase.includes(usecase)),
    }))
    .filter((template) => template.versions.length > 0);
}

/** Décompose la sélection "templateId@version" du menu. */
export function parseVisualTemplateSelection(value: string): {
  id: string | null;
  version: string | null;
} {
  if (value === "") return { id: null, version: null };
  const at = value.lastIndexOf("@");
  if (at < 0) return { id: null, version: null };
  return { id: value.slice(0, at), version: value.slice(at + 1) };
}

/** Schéma des variables de la version sélectionnée (vide si aucune). */
export function paramsSchemaForSelection(
  templates: VisualTemplateOption[],
  selection: string,
): TemplateParamSchema[] {
  const { id, version } = parseVisualTemplateSelection(selection);
  if (id === null || version === null) return [];
  const template = templates.find((item) => item.id === id);
  return template?.versions.find((entry) => entry.version === version)?.params ?? [];
}

/** Valeurs initiales : les défauts déclarés par le template. */
export function mergeParamsForSelection(
  templates: VisualTemplateOption[],
  previousSelection: string,
  nextSelection: string,
  previousValues: TemplateParamValues,
): TemplateParamValues {
  return mergeTemplateParams(
    paramsSchemaForSelection(templates, previousSelection),
    paramsSchemaForSelection(templates, nextSelection),
    previousValues,
  ).values;
}

/** Zones/bindings de la version sélectionnée. */
export function editorForSelection(
  templates: VisualTemplateOption[],
  selection: string,
): TemplateEditorManifest | null {
  const { id, version } = parseVisualTemplateSelection(selection);
  if (id === null || version === null) return null;
  const template = templates.find((item) => item.id === id);
  return template?.versions.find((entry) => entry.version === version)?.editor ?? null;
}

/** Shadow DOM de la version sélectionnée (pour autoriser ou non l’inspection). */
export function shadowDomForSelection(
  templates: VisualTemplateOption[],
  selection: string,
): "open" | "closed" | "none" | null {
  const { id, version } = parseVisualTemplateSelection(selection);
  if (id === null || version === null) return null;
  const template = templates.find((item) => item.id === id);
  return template?.versions.find((entry) => entry.version === version)?.shadowDom ?? null;
}

export function defaultsForSchema(schema: TemplateParamSchema[]): TemplateParamValues {
  const values: TemplateParamValues = {};
  for (const param of schema) {
    values[param.key] = JSON.parse(JSON.stringify(param.default)) as TemplateParamValues[string];
  }
  return values;
}

/**
 * Sélection initiale du wizard manuel : dernière version installée de Starter.
 * Retourne null si Starter n'est pas installé/assigné à l'organisation.
 */
export function defaultStarterSelection(
  templates: VisualTemplateOption[],
  usecase: TemplateUsecase | null = null,
): { visualTemplate: string; params: TemplateParamValues } | null {
  const starter = templates.find((template) => template.key.toLowerCase() === "starter");
  if (starter === undefined) return null;
  const latest = latestTemplateVersion(
    starter.versions.filter(
      (entry) =>
        !entry.disabled &&
        entry.healthStatus !== "error" &&
        (usecase === null || entry.supportedUsecase.includes(usecase)),
    ),
  );
  if (latest === null) return null;
  return {
    visualTemplate: `${starter.id}@${latest.version}`,
    params: defaultsForSchema(latest.params),
  };
}

/** Encode un objet en base64url (paramètre `?params=` de l'aperçu). */
export function encodeParamsOverride(values: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(values));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Réglages widget de la version sélectionnée (null si non compatible). */
export function widgetDisplayForSelection(
  templates: VisualTemplateOption[],
  selection: string,
): WidgetDisplay | null {
  const { id, version } = parseVisualTemplateSelection(selection);
  if (id === null || version === null) return null;
  const template = templates.find((item) => item.id === id);
  return template?.versions.find((entry) => entry.version === version)?.widget ?? null;
}
export function selectedTemplateVersion(
  templates: VisualTemplateOption[],
  selection: string,
): VisualTemplateOption["versions"][number] | null {
  if (selection === "") return null;
  const parsed = parseVisualTemplateSelection(selection);
  return (
    templates
      .find((item) => item.id === parsed.id)
      ?.versions.find((entry) => entry.version === parsed.version) ?? null
  );
}

export function templateVersionSupportsAi(
  version: Pick<
    VisualTemplateOption["versions"][number],
    "supportedUsecase" | "capabilities"
  > | null,
): boolean {
  return (
    version !== null &&
    version.supportedUsecase.includes("ai_assistant") &&
    version.capabilities.includes("messages")
  );
}
