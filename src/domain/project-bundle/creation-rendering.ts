import type { ProjectTemplateCatalogEntry } from "@/domain/project-template-catalog";
import type { ProjectFramingDraft } from "./brief-framing";
import { canonicalCapabilities, isCollectionCapability } from "./creation-capabilities";
import { effectiveCriteria } from "./creation-decisions";

export function isCollection(capability: string) {
  return isCollectionCapability(capability);
}

export const renderingMessages = {
  website_template_required: "Choisissez un modèle visuel pour votre site web.",
  page_surface_required: "Un site nécessite une page.",
  template_missing_messages: "Ce rendu ne propose pas de conversation.",
  public_identification_or_messages_unsupported:
    "Le chat public exige une conversation et un accès anonyme, par contact ou par code.",
  template_form_missing:
    "Ce rendu ne propose pas le formulaire requis. Choisissez un modèle avec formulaire.",
  bound_business_view_missing: "Ce rendu ne permet pas de restituer la vue demandée.",
  knowledge_template_or_source_missing:
    "Ce rendu ne prend pas en charge les connaissances demandées.",
  registered_profile_or_security_missing:
    "Un espace membre exige une page avec inscription, profil partagé et politique de sécurité.",
  native_criteria_missing:
    "Ce besoin requiert des fonctions ou paramètres propres à un modèle visuel.",
  native_page_only: "Le rendu natif est réservé à une page.",
  required_capability_missing: "Une capacité technique explicitement demandée est absente.",
} as const;

type RenderingSupport = {
  capabilities: readonly string[];
  contracts: readonly { provider?: string }[];
};
export function nativeSupport(): RenderingSupport {
  return { capabilities: ["messages"], contracts: [] };
}

// Aucun texte libre ni nom de champ ne détermine un chemin de collecte.
// Une demande explicite de formulaire ou de restitution visuelle reste impérative.
export function renderingPolicy(
  input: ProjectFramingDraft,
  support: RenderingSupport | null,
  chatViewsEnabled = false,
) {
  const criteria = effectiveCriteria(input.framing.criteria, input.framing.decisions);
  const { capabilities, contracts } = support ?? nativeSupport();
  const requested = input.brief.requestedCapabilities;
  const messages = capabilities.includes("messages");
  const conversation =
    messages && (requested.includes("assistant") || requested.includes("public_chat"));
  const form = capabilities.includes("modelForm");
  const chatCollection = conversation && !criteria.requiredCapabilities.includes("modelForm");
  const visualView =
    capabilities.includes("data") && contracts.some((c) => c.provider === "business_view");
  const chatView =
    conversation &&
    chatViewsEnabled &&
    !criteria.requiredContracts.some((c) => c.provider === "business_view");
  type Issue = keyof typeof renderingMessages;
  function reason(capability: string): Issue | null {
    if (isCollection(capability)) return form || chatCollection ? null : "template_form_missing";
    switch (capability) {
      case "assistant":
        return messages ? null : "template_missing_messages";
      case "public_chat":
        return messages && ["anonymous", "contact", "otp"].includes(criteria.identificationMode)
          ? null
          : "public_identification_or_messages_unsupported";
      case "website":
        return support === null
          ? "website_template_required"
          : criteria.surface === "page"
            ? null
            : "page_surface_required";
      case "activity_monitoring":
      case "business_views":
        return visualView || chatView ? null : "bound_business_view_missing";
      case "knowledge":
        return capabilities.includes("knowledge") ? null : "knowledge_template_or_source_missing";
      case "registered_users":
        return criteria.surface === "page" && criteria.identificationMode === "registered"
          ? null
          : "registered_profile_or_security_missing";
      default:
        return null;
    }
  }
  const issues = new Set<Issue>();
  if (support === null) {
    if (criteria.surface !== "page") issues.add("native_page_only");
    if (criteria.requiredContracts.length || criteria.requiredParams?.length)
      issues.add("native_criteria_missing");
  }
  for (const capability of canonicalCapabilities(requested)) {
    const issue = reason(capability);
    if (issue) issues.add(issue);
  }
  if (criteria.requiredCapabilities.some((c) => !capabilities.includes(c)))
    issues.add(
      criteria.requiredCapabilities.includes("modelForm") && !form
        ? "template_form_missing"
        : "required_capability_missing",
    );
  return { issues: [...issues], reason, form, chatCollection, visualView, chatView, criteria };
}

export function qualifyRenderings(
  entries: readonly ProjectTemplateCatalogEntry[],
  input: ProjectFramingDraft,
  chatViewsEnabled = false,
) {
  return entries.map((entry) => {
    if (!entry.technical) return entry;
    const { issues } = renderingPolicy(input, entry.technical, chatViewsEnabled);
    return issues.length === 0
      ? entry
      : {
          ...entry,
          compatibility: "incompatible" as const,
          selectable: false,
          diagnostics: [...entry.diagnostics, ...issues],
        };
  });
}

export function renderingMessage(code: string): string | undefined {
  return Object.hasOwn(renderingMessages, code)
    ? renderingMessages[code as keyof typeof renderingMessages]
    : undefined;
}
